import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { assessmentContentHash } from '../lib/course-assessment.mjs';
import {
  gradeSenseiComprehension, gradeSenseiDictation, loadSenseiComprehension, loadSenseiDictation, loadSenseiListening,
  verifySenseiComprehension, verifySenseiDictation, verifySenseiListening,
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
