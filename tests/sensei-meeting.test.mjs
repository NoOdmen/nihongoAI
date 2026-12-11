import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { interpretSenseiMeeting, loadSenseiMeeting, meetingVersion, senseiMeetingContext, verifySenseiMeeting } from '../lib/sensei-meeting.mjs';
import { loadSourceRegistry } from '../lib/source-registry.mjs';

const project = join(import.meta.dirname, '..');
const knowledge = join(project, 'knowledge');
const mediaDir = join(project, 'public', 'audio');
const file = join(knowledge, 'sensei-meeting.json');
const registry = loadSourceRegistry(join(knowledge, 'sources.json'));
const raw = JSON.parse(readFileSync(file, 'utf8'));

function accepts(step, answer, facts) {
  const result = interpretSenseiMeeting(step, answer);
  assert.equal(result?.outcome, 'accepted', answer);
  assert.deepEqual(result.facts, facts, answer);
  assert.ok(result.explanation);
}

function ungraded(step, answer, outcome = 'review') {
  const result = interpretSenseiMeeting(step, answer);
  assert.equal(result?.outcome, outcome, answer);
  assert.equal('facts' in result, false, answer);
  return result;
}

test('сцена содержит три авторских шага, завершение и восемь проверенных MP3', () => {
  const scene = loadSenseiMeeting(file, registry, mediaDir);
  assert.equal(scene.id, 'station-meeting');
  assert.equal(scene.title, 'Встреча у станции');
  assert.equal(scene.version, meetingVersion);
  assert.deepEqual(scene.steps.map(step => step.id), ['meeting-place', 'meeting-time', 'meeting-confirmation']);
  const lines = [...scene.steps.map(step => step.line), scene.closing];
  assert.equal(scene.assets.size, 8);
  assert.equal(new Set(lines.flatMap(line => [line.audio.sha256, line.alternateAudio.sha256])).size, 8);
  for (const line of lines) {
    for (const audio of [line.audio, line.alternateAudio]) {
      assert.equal(audio.transcript, line.ja);
      assert.equal(audio.url, '/audio/' + audio.file);
      assert.match(audio.label, /VOICEVOX Nemo/u);
      assert.ok(scene.assets.get(audio.file).length > 1000);
    }
  }
});

test('загрузчик проверяет реестр, последовательность, расшифровки и целостность аудио', async t => {
  function verify(sample, sources = registry, directory = mediaDir) {
    return verifySenseiMeeting(sample, sources, directory);
  }
  for (const [change, error] of [
    [copy => { copy.steps.reverse(); }, /Некорректный шаг/u],
    [copy => { copy.steps[0].line.alternateAudio.transcript = '東口で待ちます。'; }, /Расшифровка/u],
    [copy => { copy.closing.audio.label = 'Неизвестный источник'; }, /атрибуция/u],
    [copy => { copy.closing.alternateAudio.sha256 = copy.closing.audio.sha256; }, /разные записи/u],
    [copy => { copy.closing.audio.file = '../sensei-meeting-closing.mp3'; }, /имя файла/u],
    [copy => { copy.steps[0].line.ru = 'Иной перевод'; }, /зарегистрированным/u],
  ]) {
    const copy = structuredClone(raw);
    change(copy);
    assert.throws(() => verify(copy), error);
  }
  for (const [change, error] of [
    [edition => { edition.rights.redistribution = false; }, /Нет допуска/u],
    [edition => { edition.chapters[0].fragments[3].position.pointer = '/steps/0'; }, /зарегистрированным/u],
    [edition => { edition.sha256 = 'f'.repeat(64); }, /сумма выпуска/u],
  ]) {
    const copy = structuredClone(registry);
    change(copy.sources.find(source => source.id === 'nihongoai-sensei-meeting').editions[0]);
    assert.throws(() => verify(raw, copy), error);
  }
  const folder = await mkdtemp(join(tmpdir(), 'nihongo-sensei-meeting-'));
  t.after(() => rm(folder, { recursive: true, force: true, maxRetries: 3 }));
  await writeFile(join(folder, raw.steps[0].line.audio.file), 'changed');
  assert.throws(() => verify(raw, registry, folder), /Контрольная сумма аудио/u);
});

test('место и время выбираются естественной репликой, вместе или по отдельности', () => {
  for (const [answer, facts] of [
    ['駅の前で会いましょう。', { meetingPlace: 'station-front' }],
    ['東口でお願いします。', { meetingPlace: 'east-exit' }],
    ['東口。', { meetingPlace: 'east-exit' }],
    ['ひがしぐちがいいです。', { meetingPlace: 'east-exit' }],
    ['駅の前で午後四時に会いましょう。', { meetingPlace: 'station-front', meetingTime: 4 }],
    ['駅の前じゃなくて、東口でお願いします。', { meetingPlace: 'east-exit' }],
  ]) accepts('meeting-place', answer, facts);
  for (const [answer, facts] of [
    ['午後三時に会いましょう。', { meetingTime: 3 }],
    ['午後の四時に会いましょう。', { meetingTime: 4 }],
    ['十六時に会いましょう。', { meetingTime: 4 }],
    ['十五時にしましょう。', { meetingTime: 3 }],
    ['四時でお願いします。', { meetingTime: 4 }],
    ['　１６：００ で お願いします。', { meetingTime: 4 }],
    ['五時にしましょう。', { meetingTime: 5 }],
    ['午後三時から午後五時に変えてください。', { meetingTime: 5 }],
    ['東口で、午後五時に会いましょう。', { meetingPlace: 'east-exit', meetingTime: 5 }],
  ]) accepts('meeting-time', answer, facts);
  ungraded('meeting-place', '午後四時にしましょう。', 'retry');
  ungraded('meeting-time', '東口でお願いします。', 'retry');
});

test('последний шаг сохраняет исправленные детали только с явным подтверждением', () => {
  accepts('meeting-confirmation', 'はい、大丈夫です。', { meetingConfirmed: 'confirmed' });
  accepts('meeting-confirmation', 'はい、お願いします。', { meetingConfirmed: 'confirmed' });
  accepts('meeting-confirmation', 'はい、その場所と時間で大丈夫です。', { meetingConfirmed: 'confirmed' });
  accepts('meeting-confirmation', 'やっぱり午後五時にしましょう。それで大丈夫です。', {
    meetingTime: 5, meetingConfirmed: 'confirmed',
  });
  accepts('meeting-confirmation', 'やっぱり午後5時にしましょう それで大丈夫です', {
    meetingTime: 5, meetingConfirmed: 'confirmed',
  });
  accepts('meeting-confirmation', '十七時にしましょう それで大丈夫です', {
    meetingTime: 5, meetingConfirmed: 'confirmed',
  });
  ungraded('meeting-confirmation', 'やっぱり午後5時にしましょう それで大丈夫じゃないです');
  ungraded('meeting-confirmation', 'やっぱり午後5時にしましょう それで大丈夫ですか？');
  ungraded('meeting-confirmation', 'やっぱり午後5時にしましょう それで大丈夫ですけど別の日なら');
  accepts('meeting-confirmation', 'いいえ、やっぱり午後五時にしましょう。それで大丈夫です。', {
    meetingTime: 5, meetingConfirmed: 'confirmed',
  });
  accepts('meeting-confirmation', '東口で午後四時で大丈夫です。', {
    meetingPlace: 'east-exit', meetingTime: 4, meetingConfirmed: 'confirmed',
  });
  ungraded('meeting-confirmation', 'やっぱり午後五時にしましょう。', 'retry');
  ungraded('meeting-confirmation', 'はい、東口でお願いします。', 'retry');
  ungraded('meeting-confirmation', 'いいえ。', 'retry');
});

test('неизвестные места, противоречия и вопросы не меняют факты', () => {
  for (const [step, text] of [
    ['meeting-place', '西口で会いましょう。'],
    ['meeting-place', '東口か駅の前でお願いします。'],
    ['meeting-place', '駅の前で。東口で。'],
    ['meeting-place', '東口で会いません。'],
    ['meeting-time', '午前三時にしましょう。'],
    ['meeting-time', '午後四時ごろで。'],
    ['meeting-time', '午後四時で。午後五時でお願いします。'],
    ['meeting-time', '午後四時は無理です。'],
    ['meeting-confirmation', 'はい、いいえ。'],
    ['meeting-confirmation', '午後五時にします、いいえ、大丈夫です。'],
    ['meeting-confirmation', '東口なら大丈夫ですか？'],
  ]) ungraded(step, text);
  const east = ungraded('meeting-place', '東口はありますか？');
  assert.deepEqual(east.reply, {
    ja: '東口で待ち合わせることもできます。',
    ru: 'Можно договориться о встрече у восточного выхода.',
  });
  assert.match(ungraded('meeting-time', '午後四時に会えますか？').reply.ru, /в этой сцене/iu);
  assert.match(ungraded('meeting-time', '終電は何時ですか？').reply.ru, /нет сведений о реальной станции/u);
  for (const invalid of ['', ' ', null, 'В четыре', '駅\u0000', '前'.repeat(241)]) {
    assert.equal(interpretSenseiMeeting('meeting-place', invalid), null);
  }
  assert.equal(interpretSenseiMeeting('unknown', '東口で。'), null);
});

test('итоговый контекст показывает актуальные место, время и подтверждение', () => {
  let facts = {};
  for (const [step, answer] of [
    ['meeting-place', '駅の前で会いましょう。'],
    ['meeting-time', '午後四時に会いましょう。'],
    ['meeting-confirmation', 'やっぱり午後五時にしましょう。それで大丈夫です。'],
  ]) facts = { ...facts, ...interpretSenseiMeeting(step, answer).facts };
  assert.deepEqual(senseiMeetingContext(facts), [
    { stepId: 'meeting-place', label: 'Перед станцией' },
    { stepId: 'meeting-time', label: '17:00' },
    { stepId: 'meeting-confirmation', label: 'Встреча подтверждена' },
  ]);
  assert.deepEqual(senseiMeetingContext({ meetingPlace: 'east-exit', meetingTime: 3 }), [
    { stepId: 'meeting-place', label: 'У восточного выхода' },
    { stepId: 'meeting-time', label: '15:00' },
  ]);
  assert.deepEqual(senseiMeetingContext({ meetingPlace: 'west-exit', meetingTime: 11, meetingConfirmed: true }), []);
});
