import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { assessmentContentHash } from '../lib/course-assessment.mjs';
import {
  gradeSenseiComprehension, gradeSenseiDictation, gradeSenseiRetell, loadSenseiColloquial, loadSenseiComprehension,
  loadSenseiDictation, loadSenseiListening, loadSenseiListeningTranslations, loadSenseiNoise, loadSenseiRetell, verifySenseiColloquial,
  verifySenseiComprehension, verifySenseiDictation, verifySenseiListening, verifySenseiListeningTranslations,
  verifySenseiNoise, verifySenseiRetell,
} from '../lib/sensei-listening.mjs';
import { validateSourceRegistry } from '../lib/source-registry.mjs';

const cafe = { id: 'tea-order', opening: { ja: 'いらっしゃいませ。' }, closing: { ja: 'はい、かしこまりました。' } };
const sha256 = contents => createHash('sha256').update(contents).digest('hex');
const version = 'sensei-listening-v1';

function register(raw) {
  const bank = raw.version.replace(/-v\d+$/u, '');
  const rights = { status: 'approved', evidence: 'Авторские материалы для теста.', study: true, assessment: true, redistribution: true };
  return validateSourceRegistry({
    formatVersion: 1,
    sources: [{
      id: 'nihongoai-' + bank,
      title: 'Аудирование в чайной', owner: 'NihongoAI', format: 'json',
      editions: [{
        version: raw.version, locator: 'knowledge/' + bank + '.json',
        rights, sha256: assessmentContentHash(raw),
        chapters: [{
          id: bank === 'sensei-listening' ? 'cafe-listening' : bank, title: 'Чайная', status: 'reviewed',
          fragments: raw.items.map((item, index) => ({
            id: item.id, status: 'verified', sha256: assessmentContentHash(item),
            position: { kind: 'json-pointer', pointer: '/items/' + index },
          })),
        }],
      }],
    }],
  });
}

async function dictationFixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'nihongo-sensei-dictation-'));
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 3 }));
  const filename = join(directory, 'sensei-dictation.json');
  const id = 'sensei-dictation-01';
  const file = id + '.mp3';
  const bytes = Buffer.from('synthetic MP3 bytes for dictation');
  const raw = { version: 'sensei-dictation-v1', items: [{ id, prompt: 'Запишите фразу на японском.',
    audio: { file, durationMs: 1800, sha256: sha256(bytes), transcript: 'コーヒーをください。', label: 'Диктант' },
    accepted: ['コーヒーをください。', 'こーひーをください'], explanation: 'Частица を ставится после названия напитка.',
  }] };
  await writeFile(join(directory, file), bytes);
  await writeFile(filename, '\uFEFF' + JSON.stringify(raw));
  return { filename, mediaDir: directory, raw, bytes };
}

test('диктант нормализует NFKC и пунктуацию, но принимает только зарегистрированные варианты', async t => {
  const { filename, mediaDir, raw, bytes } = await dictationFixture(t);
  const dictation = loadSenseiDictation(filename, register(raw), mediaDir);
  const [item] = dictation.items;
  assert.equal(dictation.version, raw.version);
  assert.deepEqual(dictation.assets, new Map([[item.audio.file, bytes]]));
  assert.equal(item.source.sourceId, 'nihongoai-sensei-dictation');
  assert.deepEqual(item.source.position, { kind: 'json-pointer', pointer: '/items/0' });
  for (const answer of [' 「ｺｰﾋｰ　をください｡」 ', 'コーヒーをください!', 'こーひー を ください！？']) {
    assert.equal(gradeSenseiDictation(item, answer), true);
  }
  for (const answer of ['コーヒをください。', 'コーヒーください。', '紅茶をください。', 'コーヒーをくださいextra']) {
    assert.equal(gradeSenseiDictation(item, answer), false);
  }
  for (const answer of [' ', '！？', 'Coffee, please.', 'кофе', 'あ\u0000', 'あ\n', 'あ\u202e', 'あ\u200b', 'あ\u0085',
    'あ\ud800', 'あ'.repeat(241), null]) {
    assert.equal(gradeSenseiDictation(item, answer), null);
  }
  assert.equal(gradeSenseiDictation(item, 'あ'.repeat(240)), false);
});

test('диктант отклоняет несовместимую расшифровку, дубли вариантов и повреждённое аудио', async t => {
  const { mediaDir, raw } = await dictationFixture(t);
  for (const [change, reason] of [
    [copy => { copy.items[0].accepted = ['紅茶をください。']; }, /соответствие расшифровке/u],
    [copy => { copy.items[0].accepted.push('　ｺｰﾋｰをください｡'); }, /соответствие расшифровке/u],
    [copy => { copy.items[0].accepted.push('coffee'); }, /соответствие расшифровке/u],
    [copy => { copy.items[0].audio.file = '../sensei-dictation-01.mp3'; }, /имя файла/u],
    [copy => { copy.items[0].audio.sha256 = '0'.repeat(64); }, /Контрольная сумма аудио/u],
  ]) {
    const copy = structuredClone(raw);
    change(copy);
    assert.throws(() => verifySenseiDictation(copy, register(copy), mediaDir), reason);
  }
  const registry = register(raw);
  registry.sources[0].editions[0].chapters[0].fragments[0].position.pointer = '/items/9';
  assert.throws(() => verifySenseiDictation(raw, registry, mediaDir), /зарегистрированным фрагментом/u);
});

async function comprehensionFixture(t) {
  const mediaDir = await mkdtemp(join(tmpdir(), 'nihongo-sensei-comprehension-'));
  t.after(() => rm(mediaDir, { recursive: true, force: true, maxRetries: 3 }));
  const filename = join(mediaDir, 'sensei-comprehension.json');
  const files = new Map();
  const items = Array.from({ length: 6 }, (_, index) => {
    const id = 'sensei-comprehension-0' + (index + 1);
    const file = id + '.mp3';
    const bytes = Buffer.from('synthetic MP3 bytes for ' + id);
    files.set(file, bytes);
    return { id, prompt: 'Что заказал посетитель?', audio: { file, durationMs: 2000, sha256: sha256(bytes),
      transcript: '緑茶を二杯ください。', label: 'Послушать фразу' },
      accepted: ['две чашки зелёного чая', 'два зелёных чая', '2'], misconceptions: ['одна чашка зелёного чая'],
      expected: 'Две чашки зелёного чая.', translation: 'Две чашки зелёного чая, пожалуйста.',
      explanation: '二杯 означает две чашки.' };
  });
  const raw = { version: 'sensei-comprehension-v1', items };
  await Promise.all([...files].map(([file, bytes]) => writeFile(join(mediaDir, file), bytes)));
  await writeFile(filename, JSON.stringify(raw));
  return { filename, mediaDir, raw, files };
}

test('Открытая оценка сравнивает целые фразы и различает самопроверку и невалидный ввод', async t => {
  const { filename, mediaDir, raw, files } = await comprehensionFixture(t);
  const bank = loadSenseiComprehension(filename, register(raw), mediaDir);
  const [item] = bank.items;
  assert.equal(bank.version, raw.version);
  assert.deepEqual(bank.assets, files);
  assert.equal(item.source.sourceId, 'nihongoai-sensei-comprehension');
  assert.equal(item.source.position.pointer, '/items/0');
  for (const answer of ['　ДВЕ ЧАШКИ—ЗЕЛЕНОГО ЧАЯ!', 'два   зелёных чая.', '２']) {
    assert.equal(gradeSenseiComprehension(item, answer), true);
  }
  assert.equal(gradeSenseiComprehension(item, 'ОДНА чашка: зеленого чая.'), false);
  for (const answer of ['зелёный чай', 'Он заказал две чашки зелёного чая', 'одна чашка зелёного чая, затем ещё одна',
    '茶を二杯', 'Two cups of green tea', '3']) {
    assert.equal(gradeSenseiComprehension(item, answer), null);
  }
  for (const answer of ['！…', '', '　', '😀', 'чай\u202e', 'чай\n', 'чай\u0000', 'чай\ud800', 'а'.repeat(241), 2]) {
    assert.equal(gradeSenseiComprehension(item, answer), undefined);
  }
});

test('Манифест понимания речи отклоняет пересечения списка, негодные ключи и неподтверждённое аудио', async t => {
  const { mediaDir, raw } = await comprehensionFixture(t);
  for (const [change, reason] of [
    [copy => { copy.items = []; }, /число заданий/u],
    [copy => { copy.items[0].id = copy.items[1].id; }, /Некорректное задание/u],
    [copy => { copy.items[0].accepted = []; }, /число проверенных ответов/u],
    [copy => { copy.items[0].accepted = Array(25).fill('ответ'); }, /число проверенных ответов/u],
    [copy => { copy.items[0].misconceptions = Array(25).fill('ошибка'); }, /число проверенных ответов/u],
    [copy => { copy.items[0].misconceptions.push('ДВЕ чашки — зеленого чая!'); }, /Пересекаются списки/u],
    [copy => { copy.items[0].accepted.push('ДВЕ чашки — зеленого чая!'); }, /формулировки ответов/u],
    [copy => { copy.items[0].misconceptions.push('...'); }, /формулировки ответов/u],
    [copy => { copy.items[0].expected = 'Две чашки кофе'; }, /Ожидаемый ответ/u],
    [copy => { copy.items[0].audio.file = '../sensei-comprehension-01.mp3'; }, /имя файла/u],
    [copy => { copy.items[0].audio.sha256 = '0'.repeat(64); }, /Контрольная сумма аудио/u],
  ]) {
    const copy = structuredClone(raw);
    change(copy);
    const registry = copy.items[0]?.id === copy.items[1]?.id ? register(raw) : register(copy);
    assert.throws(() => verifySenseiComprehension(copy, registry, mediaDir), reason);
  }
  const registry = register(raw);
  registry.sources[0].editions[0].chapters[0].fragments[0].position.pointer = '/items/8';
  assert.throws(() => verifySenseiComprehension(raw, registry, mediaDir), /зарегистрированным фрагментом/u);
});

async function retellFixture(t) {
  const mediaDir = await mkdtemp(join(tmpdir(), 'nihongo-sensei-retell-'));
  t.after(() => rm(mediaDir, { recursive: true, force: true, maxRetries: 3 }));
  const filename = join(mediaDir, 'sensei-retell.json');
  const files = new Map();
  function audio(name, transcript) {
    const file = name + '.mp3';
    const bytes = Buffer.from('synthetic MP3 bytes for ' + name);
    files.set(file, bytes);
    return { file, durationMs: 1800, sha256: sha256(bytes), transcript, label: 'Послушать запись' };
  }
  const id = 'sensei-retell-01';
  const first = 'Посетитель заказал горячий чёрный чай.';
  const second = 'Он заберёт пирожное с собой.';
  const wrongFirst = 'Посетитель заказал холодный чёрный чай.';
  const wrongSecond = 'Он съест пирожное здесь.';
  const [firstJa, secondJa] = ['温かい紅茶を頼みました。', 'ケーキは持ち帰ります。'];
  const raw = { version: 'sensei-retell-v1', items: [{ id, prompt: 'Перескажите две детали по-русски.',
    audio: audio(id, firstJa + ' ' + secondJa), expected: first + ' ' + second, translation: first + ' ' + second,
    explanation: 'Назовите напиток и что посетитель сделает с пирожным.',
    criteria: [
      { id: 'detail-1', label: 'Напиток', expected: first, accepted: [first, 'Посетитель попросил горячий чёрный чай.'],
        misconceptions: [wrongFirst], audio: audio(id + '-detail-1', firstJa) },
      { id: 'detail-2', label: 'Пирожное', expected: second, accepted: [second],
        misconceptions: [wrongSecond, 'Он заберёт 0,5 пирожного с собой.'], audio: audio(id + '-detail-2', secondJa) },
    ],
  }] };
  await Promise.all([...files].map(([file, bytes]) => writeFile(join(mediaDir, file), bytes)));
  await writeFile(filename, JSON.stringify(raw));
  return { filename, mediaDir, raw, files, first, second, wrongFirst, wrongSecond };
}

test('Пересказ оценивает целые утверждения и отмечает каждую деталь отдельно', async t => {
  const { filename, mediaDir, raw, files, first, second, wrongFirst, wrongSecond } = await retellFixture(t);
  const bank = loadSenseiRetell(filename, register(raw), mediaDir);
  const [item] = bank.items;
  assert.equal(bank.version, raw.version);
  assert.deepEqual(bank.assets, files);
  assert.equal(item.source.sourceId, 'nihongoai-sensei-retell');
  assert.equal(item.source.position.pointer, '/items/0');
  assert.deepEqual(item.criteria.map(detail => detail.id), ['detail-1', 'detail-2']);
  const both = { correct: true, criteria: ['matched', 'matched'] };
  for (const answer of [first + ' ' + second, second + '\n' + first, first.slice(0, -1) + '; ' + second,
    'Посетитель попросил горячий чёрный чай\r\nОН ЗАБЕРЕТ ПИРОЖНОЕ С СОБОЙ!']) {
    assert.deepEqual(gradeSenseiRetell(item, answer), both);
  }
  assert.deepEqual(gradeSenseiRetell(item, wrongFirst + ' ' + second), { correct: false, criteria: ['different', 'matched'] });
  assert.deepEqual(gradeSenseiRetell(item, wrongSecond + ' ' + wrongFirst), { correct: false, criteria: ['different', 'different'] });
  assert.deepEqual(gradeSenseiRetell(item, first + ' Он заберет 0.5 пирожного с собой.'),
    { correct: false, criteria: ['matched', 'different'] });
  for (const [answer, criteria] of [
    [first, ['matched', 'review']],
    [wrongFirst, ['different', 'review']],
    ['В кафе выбрали горячий напиток.', ['review', 'review']],
    [first + ' ' + wrongFirst + ' ' + second, ['review', 'matched']],
    [first + ' ' + second + ' Заказ ещё может измениться.', ['matched', 'matched']],
    [first.slice(0, -1) + ', кажется. ' + second, ['review', 'matched']],
    ['Это был вопрос: ' + first + ' ' + second, ['review', 'matched']],
    ['Это был вопрос:\n' + first + ' ' + second, ['review', 'matched']],
    ['Неверно, что ' + first + ' ' + second, ['review', 'matched']],
    [first.slice(0, -1) + '? ' + second, ['review', 'matched']],
    [first.slice(0, -1) + '… ' + second, ['review', 'matched']],
    [first.slice(0, -1) + ': ' + second, ['review', 'review']],
  ]) {
    assert.deepEqual(gradeSenseiRetell(item, answer), { correct: null, criteria }, answer);
  }
  for (const answer of ['', '!?\n　', '😀', 'реплика\rреплика', 'чай\u202e', 'чай\u0000', 'чай\ud800', 'а'.repeat(241), 2]) {
    assert.equal(gradeSenseiRetell(item, answer), undefined);
  }
});

test('Загрузка пересказа отклоняет пересечения критериев, неполный пример и неверные фрагменты', async t => {
  const { mediaDir, raw } = await retellFixture(t);
  for (const [change, reason] of [
    [copy => { copy.items[0].criteria.pop(); }, /Некорректное задание/u],
    [copy => { copy.items[0].criteria.reverse(); }, /Некорректная деталь/u],
    [copy => { copy.items[0].criteria[1].misconceptions.push('Посетитель заказал горячий черный чай!'); }, /Пересекаются списки/u],
    [copy => { copy.items[0].criteria[0].misconceptions.push('Посетитель заказал горячий черный чай!'); }, /Пересекаются списки/u],
    [copy => { copy.items[0].expected = copy.items[0].criteria[0].expected; }, /обе проверенные детали/u],
    [copy => { copy.items[0].criteria[0].expected = 'Был выбран кофе.'; }, /отсутствует в ключах детали/u],
    [copy => { copy.items[0].criteria[0].audio.file = '../sensei-retell-01-detail-1.mp3'; }, /имя файла/u],
    [copy => { copy.items[0].criteria[0].audio.sha256 = '0'.repeat(64); }, /Контрольная сумма аудио/u],
  ]) {
    const copy = structuredClone(raw);
    change(copy);
    assert.throws(() => verifySenseiRetell(copy, register(copy), mediaDir), reason);
  }
});

async function colloquialFixture(t) {
  const mediaDir = await mkdtemp(join(tmpdir(), 'nihongo-sensei-colloquial-'));
  t.after(() => rm(mediaDir, { recursive: true, force: true, maxRetries: 3 }));
  const filename = join(mediaDir, 'sensei-colloquial.json');
  const files = new Map();
  function audio(name, transcript) {
    const file = name + '.mp3';
    const bytes = Buffer.from('synthetic MP3 bytes for ' + name);
    files.set(file, bytes);
    return { file, durationMs: 1800, sha256: sha256(bytes), transcript, label: 'Послушать запись' };
  }
  const id = 'sensei-colloquial-01';
  const raw = { version: 'sensei-colloquial-v1', items: [{ id, prompt: 'Что делает собеседник?',
    audio: audio(id, '今、店の前で待ってるよ。'),
    options: [{ id: 'variant-1', label: 'Уже уходит' }, { id: 'variant-2', label: 'Ждёт перед магазином' }],
    answerId: 'variant-2', translation: 'Я сейчас жду перед магазином.',
    explanation: 'В разговорной речи звук い может опускаться.',
    form: { short: 'てる', full: 'ている', audio: audio(id + '-full', '今、店の前で待っているよ。') },
  }] };
  await Promise.all([...files].map(([file, bytes]) => writeFile(join(mediaDir, file), bytes)));
  await writeFile(filename, JSON.stringify(raw));
  return { filename, mediaDir, raw, files };
}

test('Банк разговорных форм проверяет единственную замену и обе записи', async t => {
  const { filename, mediaDir, raw, files } = await colloquialFixture(t);
  const bank = loadSenseiColloquial(filename, register(raw), mediaDir);
  const [item] = bank.items;
  assert.equal(bank.version, raw.version);
  assert.deepEqual(bank.assets, files);
  assert.equal(item.source.sourceId, 'nihongoai-sensei-colloquial');
  assert.equal(item.source.position.pointer, '/items/0');
  assert.equal(item.answerId, 'variant-2');
  assert.deepEqual(item.options, raw.items[0].options);
  assert.deepEqual(item.form, { short: 'てる', full: 'ている',
    audio: { ...raw.items[0].form.audio, url: '/audio/sensei-colloquial-01-full.mp3' } });
});

test('Банк разговорных форм отклоняет неоднозначную замену, неверные варианты и повреждённую запись', async t => {
  const { mediaDir, raw } = await colloquialFixture(t);
  for (const [change, reason] of [
    [copy => { copy.items[0].id = 'sensei-colloquial-02'; }, /Некорректное задание/u],
    [copy => { copy.items[0].options[0].id = 'variant-2'; }, /Повтор/u],
    [copy => { copy.items[0].options[0].label = '  Ждёт перед магазином  '; }, /Повтор/u],
    [copy => { copy.items[0].answerId = 'unknown'; }, /отсутствующий ключ/u],
    [copy => { copy.items[0].form.full = 'てる。'; }, /разные разговорную/u],
    [copy => { copy.items[0].form.short = 'じゃ'; }, /ровно одной заменой/u],
    [copy => { copy.items[0].form.audio.transcript = '今、駅の前で待っているよ。'; }, /ровно одной заменой/u],
    [copy => {
      copy.items[0].audio.transcript = '待ってるよ、待ってるよ。';
      copy.items[0].form.audio.transcript = '待っているよ、待ってるよ。';
    }, /ровно одной заменой/u],
    [copy => { copy.items[0].form.audio.file = '../sensei-colloquial-01-full.mp3'; }, /имя файла/u],
    [copy => { copy.items[0].form.audio.sha256 = copy.items[0].audio.sha256; }, /отдельная запись/u],
    [copy => { copy.items[0].form.audio.sha256 = '0'.repeat(64); }, /Контрольная сумма аудио/u],
  ]) {
    const copy = structuredClone(raw);
    change(copy);
    assert.throws(() => verifySenseiColloquial(copy, register(copy), mediaDir), reason);
  }
  const registry = register(raw);
  registry.sources[0].editions[0].chapters[0].fragments[0].sha256 = '0'.repeat(64);
  assert.throws(() => verifySenseiColloquial(raw, registry, mediaDir), /зарегистрированным фрагментом/u);
});

async function noiseFixture(t) {
  const mediaDir = await mkdtemp(join(tmpdir(), 'nihongo-sensei-noise-'));
  t.after(() => rm(mediaDir, { recursive: true, force: true, maxRetries: 3 }));
  const filename = join(mediaDir, 'sensei-noise.json');
  const id = 'sensei-noise-01';
  const files = new Map();
  function audio(name, label) {
    const file = name + '.mp3';
    const bytes = Buffer.from('synthetic MP3 bytes for ' + name);
    files.set(file, bytes);
    return { file, label, durationMs: 1800, sha256: sha256(bytes), transcript: 'お水はセルフサービスです。' };
  }
  const raw = { version: 'sensei-noise-v1', items: [{ id, prompt: 'Как здесь можно получить воду?',
    audio: audio(id, 'Запись с фоновым шумом'),
    options: [{ id: 'variant-1', label: 'Попросить официанта принести воду' },
      { id: 'variant-2', label: 'Налить воду самостоятельно' }],
    answerId: 'variant-2', translation: 'Воду здесь наливают самостоятельно.',
    explanation: 'セルフサービス означает самообслуживание.', noise: { kind: 'cafe', snrDb: 12.5 },
    cleanAudio: audio(id + '-clean', 'Запись без фонового шума'),
  }] };
  await Promise.all([...files].map(([file, bytes]) => writeFile(join(mediaDir, file), bytes)));
  await writeFile(filename, JSON.stringify(raw));
  return { filename, mediaDir, raw, files };
}

test('Банк заданий с шумом сверяет обе записи и допускает только известные фоны в заданном интервале', async t => {
  const { filename, mediaDir, raw, files } = await noiseFixture(t);
  const bank = loadSenseiNoise(filename, register(raw), mediaDir);
  const [item] = bank.items;
  assert.equal(bank.version, raw.version);
  assert.deepEqual(bank.assets, files);
  assert.equal(item.source.sourceId, 'nihongoai-sensei-noise');
  assert.equal(item.source.position.pointer, '/items/0');
  assert.equal(item.answerId, raw.items[0].answerId);
  assert.deepEqual(item.noise, raw.items[0].noise);
  assert.deepEqual(item.cleanAudio, { ...raw.items[0].cleanAudio, url: '/audio/sensei-noise-01-clean.mp3' });

  for (const noise of [{ kind: 'station', snrDb: 10 }, { kind: 'street', snrDb: 18 }]) {
    const copy = structuredClone(raw);
    copy.items[0].noise = noise;
    assert.deepEqual(verifySenseiNoise(copy, register(copy), mediaDir).items[0].noise, noise);
  }
});

test('Банк заданий с шумом отклоняет несовпадающие записи, параметры шума, повреждённые подписи и варианты', async t => {
  const { mediaDir, raw } = await noiseFixture(t);
  for (const [change, reason] of [
    [copy => { copy.items = []; }, /число заданий/u],
    [copy => { copy.items[0].id = 'sensei-noise-02'; }, /Некорректное задание/u],
    [copy => { copy.items[0].options[0].label = 'Налить воду самостоятельно'; }, /Повтор/u],
    [copy => { copy.items[0].answerId = 'unknown'; }, /отсутствующий ключ/u],
    [copy => { copy.items[0].noise.kind = 'music'; }, /вид или уровень/u],
    ...[9.9, 18.1, '12', null, Infinity, NaN].map(snrDb => [copy => { copy.items[0].noise.snrDb = snrDb; }, /вид или уровень/u]),
    [copy => { copy.items[0].cleanAudio.transcript = 'お茶はセルフサービスです。'; }, /должны совпадать/u],
    [copy => { copy.items[0].cleanAudio.durationMs += 1; }, /должны совпадать/u],
    [copy => { copy.items[0].cleanAudio.file = '../sensei-noise-01-clean.mp3'; }, /имя файла/u],
    [copy => { copy.items[0].cleanAudio.sha256 = copy.items[0].audio.sha256; }, /отдельная запись/u],
    [copy => { copy.items[0].cleanAudio.sha256 = '0'.repeat(64); }, /Контрольная сумма аудио/u],
  ]) {
    const copy = structuredClone(raw);
    change(copy);
    assert.throws(() => verifySenseiNoise(copy, register(copy), mediaDir), reason);
  }
  const registry = register(raw);
  registry.sources[0].editions[0].sha256 = '0'.repeat(64);
  assert.throws(() => verifySenseiNoise(raw, registry, mediaDir), /манифеста фонового шума/u);
});

function translationFixture() {
  const raw = { version: 'sensei-listening-translations-v1', items: [
    { id: 'cafe-listening-01', version: 'sensei-listening-v1', transcript: '緑茶をください。',
      translation: 'Дайте, пожалуйста, зелёный чай.' },
    { id: 'sensei-dictation-01', version: 'sensei-dictation-v1', transcript: 'コーヒーをください。',
      translation: 'Дайте, пожалуйста, кофе.', explanation: 'Частица を ставится после названия напитка.' },
  ] };
  const banks = raw.items.map(({ id, version, transcript }) => ({ version, items: [{ id, audio: { transcript } }] }));
  return { raw, banks };
}

test('переводы связываются с исходной версией и точной расшифровкой обоих банков', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'nihongo-listening-translations-'));
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 3 }));
  const filename = join(directory, 'sensei-listening-translations.json');
  const { raw, banks } = translationFixture();
  await writeFile(filename, '\uFEFF' + JSON.stringify(raw));
  const translations = loadSenseiListeningTranslations(filename, banks, register(raw));
  assert.deepEqual(translations, new Map(raw.items.map(({ id, version, translation, explanation }) =>
    [version, new Map([[id, { translation, ...(explanation === undefined ? {} : { explanation }) }]])])));
  assert.equal(Object.hasOwn(banks[0].items[0], 'translation'), false);

  raw.items[0].explanation = 'Подписанная заметка не заменяет прежний разбор выбора.';
  assert.deepEqual(verifySenseiListeningTranslations(raw, banks, register(raw)).get(raw.items[0].version).get(raw.items[0].id),
    { translation: raw.items[0].translation });
});

test('пакет переводов отклоняет пропуски, повтор, чужие ссылки и неверную подпись', () => {
  const { raw, banks } = translationFixture();
  for (const [changes, reason] of [
    [copy => { copy.items.pop(); }, /покрывать все задания/u],
    [copy => { copy.items[1].version = 'sensei-listening-v1'; }, /точную версию/u],
    [copy => { copy.items[1].id = 'sensei-retell-01'; }, /точную версию/u],
    [copy => { copy.items[0].transcript = '緑茶をください'; }, /точную версию/u],
    [copy => { copy.items[1].translation = 'Coffee, please.'; }, /русский перевод/u],
    [copy => { copy.items[1].translation = 'Кофе\u202e'; }, /русский перевод/u],
    [copy => { delete copy.items[1].explanation; }, /отдельное пояснение/u],
    [copy => { copy.items[1].explanation = 'Частица を\u202e отмечает объект.'; }, /отдельное пояснение/u],
    [copy => { copy.items[1].explanation = '«Дайте, пожалуйста, кофе!» Частица を отмечает объект.'; }, /без полного перевода/u],
  ]) {
    const copy = structuredClone(raw);
    changes(copy);
    assert.throws(() => verifySenseiListeningTranslations(copy, banks, register(copy)), reason);
  }
  assert.throws(() => verifySenseiListeningTranslations({ ...raw, items: [raw.items[0], raw.items[0]] }, banks, register(raw)), /Повтор перевода/u);
  const changedFragment = register(raw);
  changedFragment.sources[0].editions[0].chapters[0].fragments[1].sha256 = '0'.repeat(64);
  assert.throws(() => verifySenseiListeningTranslations(raw, banks, changedFragment), /зарегистрированным фрагментом/u);
  const changedEdition = register(raw);
  changedEdition.sources[0].editions[0].sha256 = '0'.repeat(64);
  assert.throws(() => verifySenseiListeningTranslations(raw, banks, changedEdition), /сумма пакета переводов/u);
});

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'nihongo-sensei-listening-'));
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 3 }));
  const mediaDir = join(directory, 'audio');
  await mkdir(mediaDir);
  const files = new Map();
  function audio(file, transcript, label) {
    const bytes = Buffer.from('synthetic MP3 bytes for ' + file);
    files.set(file, bytes);
    return { file, durationMs: 1200, sha256: sha256(bytes), transcript, label };
  }
  const raw = {
    version,
    sceneId: cafe.id,
    opening: audio('cafe-opening.mp3', cafe.opening.ja, 'Послушать приветствие'),
    closing: audio('cafe-closing.mp3', cafe.closing.ja, 'Послушать подтверждение'),
    items: ['01', '02'].map(number => {
      const id = 'cafe-listening-' + number;
      return {
        id, prompt: 'Что заказал посетитель?',
        audio: audio(id + '.mp3', '緑茶をください。', 'Послушать заказ ' + number),
        options: [{ id: 'green-tea', label: 'Зелёный чай' }, { id: 'coffee', label: 'Кофе' }],
        answerId: 'green-tea', explanation: '緑茶 означает «зелёный чай».',
      };
    }),
  };
  await Promise.all([...files].map(([file, bytes]) => writeFile(join(mediaDir, file), bytes)));
  const filename = join(directory, 'sensei-listening.json');
  await writeFile(filename, '\uFEFF' + JSON.stringify(raw));
  return { filename, mediaDir, raw, files, registry: register(raw) };
}

test('загрузчик сверяет байты и возвращает точные ссылки на клипы и оценочные фрагменты', async t => {
  const { filename, mediaDir, raw, files, registry } = await fixture(t);
  const listening = loadSenseiListening(filename, cafe, registry, mediaDir);
  assert.equal(listening.version, version);
  assert.deepEqual(listening.opening, { ...raw.opening, url: '/audio/cafe-opening.mp3' });
  assert.deepEqual(listening.closing, { ...raw.closing, url: '/audio/cafe-closing.mp3' });
  assert.deepEqual(listening.items[0].audio, { ...raw.items[0].audio, url: '/audio/cafe-listening-01.mp3' });
  assert.deepEqual(listening.items[0].options, raw.items[0].options);
  assert.equal(listening.items[0].answerId, raw.items[0].answerId);
  assert.equal(listening.items[0].explanation, raw.items[0].explanation);
  assert.deepEqual(listening.items[1].source, {
    sourceId: 'nihongoai-sensei-listening', version, chapterId: 'cafe-listening',
    fragmentId: 'cafe-listening-02', position: { kind: 'json-pointer', pointer: '/items/1' }, title: 'Аудирование в чайной',
  });
  assert.deepEqual(listening.assets, files);
});

test('имена, длительности, базовые реплики и варианты проверяются до открытия аудио', async t => {
  const { raw, registry, mediaDir } = await fixture(t);
  for (const [change, reason] of [
    [copy => { copy.opening.file = '../cafe-opening.mp3'; }, /имя файла/u],
    [copy => { copy.items[0].audio.file = 'cafe-listening-02.mp3'; }, /имя файла/u],
    [copy => { copy.items[0].audio.sha256 = 'abc'; }, /SHA-256/u],
    [copy => { copy.closing.durationMs = 0; }, /длительность/u],
    [copy => { copy.closing.durationMs = 15000.5; }, /длительность/u],
    [copy => { copy.items[0].audio.transcript = 'Only English'; }, /японскую расшифровку/u],
    [copy => { copy.closing.transcript = 'ありがとうございます。'; }, /должны совпадать/u],
    [copy => { copy.opening.label = ''; }, /подпись/u],
    [copy => { copy.items.pop(); }, /число заданий/u],
    [copy => { copy.items[0].answerId = 'absent'; }, /ключ/u],
    [copy => { copy.items[0].options[1].id = copy.items[0].options[0].id; }, /Повтор/u],
    [copy => { copy.items[0].options[1].label = '  Зелёный   чай '; }, /Повтор/u],
    [copy => { copy.items[1].id = copy.items[0].id; }, /идентификатора/u],
  ]) {
    const copy = structuredClone(raw);
    change(copy);
    assert.throws(() => verifySenseiListening(copy, cafe, registry, mediaDir), reason);
  }
  assert.throws(() => verifySenseiListening(raw, { ...cafe, id: 'another-cafe' }, registry, mediaDir), /сцену/u);
});

test('для использования аудио нужны все три права и точные подписи издания и фрагмента', async t => {
  const { raw, registry, mediaDir } = await fixture(t);
  for (const permission of ['study', 'assessment', 'redistribution']) {
    const copy = structuredClone(registry);
    copy.sources[0].editions[0].rights[permission] = false;
    assert.throws(() => verifySenseiListening(raw, cafe, copy, mediaDir), /Нет допуска/u);
  }
  for (const [change, reason] of [
    [edition => { edition.locator = 'knowledge/other.json'; }, /ожидаемому пути/u],
    [edition => { edition.chapters[0].fragments[1].position.pointer = '/items/0'; }, /зарегистрированным фрагментом/u],
    [edition => { edition.chapters[0].fragments[0].sha256 = 'a'.repeat(64); }, /зарегистрированным фрагментом/u],
    [edition => { edition.chapters[0].status = 'quarantined'; }, /Нет допуска/u],
    [edition => { edition.sha256 = 'b'.repeat(64); }, /манифеста/u],
  ]) {
    const copy = structuredClone(registry);
    change(copy.sources[0].editions[0]);
    assert.throws(() => verifySenseiListening(raw, cafe, copy, mediaDir), reason);
  }
});

test('изменённый, пустой, слишком большой и отсутствующий файл не попадают в выдачу', async t => {
  const { raw, registry, mediaDir, files } = await fixture(t);
  const path = join(mediaDir, raw.closing.file);
  await writeFile(path, 'different file');
  assert.throws(() => verifySenseiListening(raw, cafe, registry, mediaDir), /Контрольная сумма аудио/u);
  await writeFile(path, Buffer.alloc(0));
  assert.throws(() => verifySenseiListening(raw, cafe, registry, mediaDir), /Размер аудио за допустимыми пределами/u);
  await writeFile(path, Buffer.alloc(256 * 1024 + 1));
  assert.throws(() => verifySenseiListening(raw, cafe, registry, mediaDir), /Размер аудио за допустимыми пределами/u);
  await rm(path);
  assert.throws(() => verifySenseiListening(raw, cafe, registry, mediaDir), /Нет обычного файла аудио/u);
  await mkdir(path);
  assert.throws(() => verifySenseiListening(raw, cafe, registry, mediaDir), /Нет обычного файла аудио/u);
  await rm(path, { recursive: true });
  await writeFile(path, files.get(raw.closing.file));
  assert.deepEqual(verifySenseiListening(raw, cafe, registry, mediaDir).assets, files);
});
