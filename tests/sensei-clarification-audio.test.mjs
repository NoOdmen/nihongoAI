import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadSenseiClarificationAudio } from '../lib/sensei-clarification-audio.mjs';
import { interpretFreeOrder } from '../lib/sensei-free-order.mjs';
import { interpretSenseiMeeting } from '../lib/sensei-meeting.mjs';
import { loadSourceRegistry } from '../lib/source-registry.mjs';

const root = join(import.meta.dirname, '..');
const filename = join(root, 'knowledge', 'sensei-clarification-audio.json');
const mediaDir = join(root, 'public', 'audio');
const sourceId = 'nihongoai-sensei-clarification-audio';
const registry = loadSourceRegistry(join(root, 'knowledge', 'sources.json'));
const raw = JSON.parse(readFileSync(filename, 'utf8'));

const cafeQuestions = [
  ['cafe-menu', 'order-tea', '何がありますか。'],
  ['cafe-here', 'takeaway', 'ここで飲めますか？'],
  ['cafe-takeaway', 'takeaway', '持ち帰りにできますか？'],
  ['cafe-sugar', 'no-sugar', '砂糖なしにできますか？'],
  ['cafe-price', 'order-tea', 'ホットコーヒーはいくらですか？'],
  ['cafe-has-iced-tea', 'order-tea', 'アイスティーもありますか？'],
  ['cafe-has-hot-tea', 'order-tea', '温かい紅茶はありますか？'],
  ['cafe-has-iced-coffee', 'order-tea', '冷たいコーヒーはありますか？'],
  ['cafe-has-hot-coffee', 'order-tea', 'ホットコーヒーはありますか？'],
];
const meetingQuestions = [
  ['meeting-station-info', 'meeting-time', '終電は何時ですか？'],
  ['meeting-place-options', 'meeting-place', '場所はどこですか？'],
  ['meeting-east-exit', 'meeting-place', '東口はありますか？'],
  ['meeting-station-front', 'meeting-place', '駅の前で会えますか？'],
  ['meeting-time-options', 'meeting-time', '何時がいいですか？'],
];
const questions = [
  ...cafeQuestions.map(question => [interpretFreeOrder, ...question]),
  ...meetingQuestions.map(question => [interpretSenseiMeeting, ...question]),
];

test('все 14 вопросов дают прежний ответ без оценки и две озвучки из проверенного реестра', () => {
  const { lines, assets } = loadSenseiClarificationAudio(filename, registry, mediaDir);
  assert.deepEqual([...lines.keys()], questions.map(([, id]) => id));
  assert.equal(assets.size, 28);
  for (const [index, [interpret, id, step, question]] of questions.entries()) {
    const parsed = interpret(step, question);
    const { ja, ru, audio, alternateAudio } = lines.get(id);
    assert.equal(parsed.outcome, 'review', id);
    assert.equal(parsed.replyId, id);
    assert.deepEqual(parsed.reply, { ja, ru });
    assert.equal(Object.hasOwn(parsed, 'facts'), false);
    assert.deepEqual(Object.keys(lines.get(id)), ['ja', 'ru', 'audio', 'alternateAudio']);
    for (const [spec, registered] of [[audio, raw.lines[index].audio], [alternateAudio, raw.lines[index].alternateAudio]]) {
      assert.deepEqual(spec, { file: registered.file, url: '/audio/' + registered.file,
        durationMs: registered.durationMs, label: registered.label });
      assert.match(spec.label, /VOICEVOX Nemo/u);
      assert.equal(registered.transcript, parsed.reply.ja);
      assert.ok(assets.get(spec.file).length > 1000);
      assert.equal(createHash('sha256').update(assets.get(spec.file)).digest('hex'), registered.sha256);
    }
    assert.notEqual(raw.lines[index].audio.sha256, raw.lines[index].alternateAudio.sha256);
  }
  for (const parsed of [
    interpretFreeOrder('order-tea', '紅茶を落としました。'),
    interpretFreeOrder('order-tea', 'アイスティーをください。'),
    interpretSenseiMeeting('meeting-place', '公園で。'),
    interpretSenseiMeeting('meeting-place', '東口で。'),
  ]) {
    assert.equal(Object.hasOwn(parsed, 'replyId'), false);
    assert.equal(Object.hasOwn(parsed, 'reply'), false);
  }
});

test('пропуск, неправильный порядок, изменённый текст и некорректная запись отклоняются', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'nihongo-clarification-manifest-'));
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 3 }));
  const copyFilePath = join(directory, 'copy.json');
  for (const [change, reason] of [
    [copy => { copy.version = 'unknown'; }, /нужную версию/u],
    [copy => { copy.lines.pop(); }, /полный список/u],
    [copy => { [copy.lines[1], copy.lines[2]] = [copy.lines[2], copy.lines[1]]; }, /идентификатор реплики/u],
    [copy => { copy.lines[2].ja = 'こんにちは。'; }, /Текст расходится/u],
    [copy => { copy.lines[2].ru = 'Нельзя взять с собой.'; }, /Текст расходится/u],
    [copy => { copy.lines[3].alternateAudio.transcript = 'こんにちは。'; }, /расшифровка не совпадает/u],
    [copy => { copy.lines[3].alternateAudio.file = '../sensei-clarification-cafe-sugar.mp3'; }, /имя файла/u],
    [copy => { copy.lines[4].audio.durationMs = 15001; }, /длительность/u],
    [copy => { copy.lines[4].alternateAudio.label = 'Другой голос'; }, /кредит/u],
    [copy => { copy.lines[0].alternateAudio.sha256 = copy.lines[0].audio.sha256; }, /отдельная запись/u],
  ]) {
    const copy = structuredClone(raw);
    change(copy);
    await writeFile(copyFilePath, '\uFEFF' + JSON.stringify(copy), 'utf8');
    assert.throws(() => loadSenseiClarificationAudio(copyFilePath, registry, mediaDir), reason);
  }
});

test('сверяются права, позиция, хеш фрагмента и хеш выпуска', () => {
  for (const [change, reason] of [
    [edition => { edition.rights.study = false; }, /не допущена/u],
    [edition => { edition.rights.assessment = false; }, /не допущена/u],
    [edition => { edition.rights.redistribution = false; }, /не допущена/u],
    [edition => { edition.locator = 'knowledge/other.json'; }, /не допущена/u],
    [edition => { edition.chapters[0].fragments[1].position.pointer = '/lines/0'; }, /зарегистрированным фрагментом/u],
    [edition => { edition.chapters[0].fragments[1].sha256 = 'a'.repeat(64); }, /зарегистрированным фрагментом/u],
    [edition => { edition.sha256 = 'a'.repeat(64); }, /сумма выпуска/u],
  ]) {
    const sources = structuredClone(registry);
    const edition = sources.sources.find(source => source.id === sourceId).editions[0];
    change(edition);
    assert.throws(() => loadSenseiClarificationAudio(filename, sources, mediaDir), reason);
  }
});

test('отсутствие файла и подмена байтов каждого из двух голосов останавливают загрузку', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'nihongo-clarification-assets-'));
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 3 }));
  const { audio: { file: base }, alternateAudio: { file: alternate } } = raw.lines[0];
  await writeFile(join(directory, base), 'повреждённая основная запись');
  assert.throws(() => loadSenseiClarificationAudio(filename, registry, directory), /Контрольная сумма аудио/u);
  await copyFile(join(mediaDir, base), join(directory, base));
  assert.throws(() => loadSenseiClarificationAudio(filename, registry, directory), /Нет обычного файла аудио/u);
  await writeFile(join(directory, alternate), 'повреждённая дополнительная запись');
  assert.throws(() => loadSenseiClarificationAudio(filename, registry, directory), /Контрольная сумма аудио/u);
});
