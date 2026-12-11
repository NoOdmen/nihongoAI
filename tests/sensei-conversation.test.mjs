import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadCourse } from '../lib/course.mjs';
import { loadSenseiCafe } from '../lib/sensei-cafe.mjs';
import { gradeSenseiConversation, loadSenseiConversation, verifySenseiConversation } from '../lib/sensei-conversation.mjs';
import { loadSenseiListening } from '../lib/sensei-listening.mjs';
import { loadSourceRegistry } from '../lib/source-registry.mjs';

const root = join(import.meta.dirname, '..');
const mediaDir = join(root, 'public', 'audio');
const filename = join(root, 'knowledge', 'sensei-conversation.json');
const registry = loadSourceRegistry(join(root, 'knowledge', 'sources.json'));
const course = loadCourse(join(root, 'public', 'course.json'));
const cafe = loadSenseiCafe(join(root, 'knowledge', 'sensei-cafe.json'), course, registry);
const listening = loadSenseiListening(join(root, 'knowledge', 'sensei-listening.json'), cafe, registry, mediaDir);
const raw = JSON.parse(readFileSync(filename, 'utf8'));

test('три шага используют прежнее приветствие и подтверждение, новые реплики совпадают с аудио', () => {
  const scene = loadSenseiConversation(filename, cafe, listening, registry, mediaDir);
  assert.equal(scene.id, 'tea-followup');
  assert.equal(scene.version, 'sensei-conversation-v1');
  assert.deepEqual(scene.steps.map(step => step.id), ['order-tea', 'takeaway', 'no-sugar']);
  assert.deepEqual(scene.steps[0].line, { ...cafe.opening, audio: listening.opening });
  assert.deepEqual(scene.closing, { ...cafe.closing, audio: listening.closing });
  assert.equal(scene.steps[1].line.ja, '店内でお召し上がりですか、お持ち帰りですか。');
  assert.equal(scene.steps[2].line.ja, 'お砂糖はお付けしますか。');
  assert.deepEqual([...scene.assets.keys()], [
    'cafe-conversation-takeaway.mp3', 'cafe-conversation-no-sugar.mp3',
  ]);
  assert.ok(scene.steps.slice(1).every(step => step.line.audio.label.includes('VOICEVOX Nemo')));
});

test('оценка различает подходящий ответ, известную ошибку, разбор и невалидный ввод', () => {
  const [order, takeaway, sugar] = loadSenseiConversation(filename, cafe, listening, registry, mediaDir).steps;
  for (const [step, accepted, retry, review] of [
    [order, '  ｱｲｽﾃｨｰ を１杯 ください！ ', 'ホットティーをください。', '冷やしたダージリンをください。'],
    [takeaway, ' お 持ち帰りで お願いします。', 'ここで飲みます！', '外で飲みたいんですが。'],
    [sugar, 'いいえ、大丈夫です！', 'はい、お願いします', '甘くしないでいただけると助かります。'],
  ]) {
    assert.equal(gradeSenseiConversation(step, accepted), 'accepted');
    assert.equal(gradeSenseiConversation(step, retry), 'retry');
    assert.equal(gradeSenseiConversation(step, review), 'review');
    for (const invalid of ['', '！', 'no sugar', null, [], '茶\u0000', '茶'.repeat(241)]) {
      assert.equal(gradeSenseiConversation(step, invalid), null);
    }
  }
  assert.equal(gradeSenseiConversation(order, 'つめたいこうちゃをください。'), 'accepted');
  assert.equal(gradeSenseiConversation(takeaway, 'おもちかえりでおねがいします。'), 'accepted');
  assert.equal(gradeSenseiConversation(sugar, 'さとうはいりません。'), 'accepted');
});

test('загрузчик отклоняет неправильный порядок, раскрытые ответы и повреждённые подписи', () => {
  const run = (sample, sources = registry) => verifySenseiConversation(sample, cafe, listening, sources, mediaDir);
  for (const [modify, reason] of [
    [item => item.steps.reverse(), /ссылаться|порядок/u],
    [item => { item.steps[1].hint = '持ち帰りです。'; }, /раскрывает/u],
    [item => { item.steps[1].wrongAnswers.push(' 持ち帰りでお願いします！'); }, /пересекаются/u],
    [item => { item.steps[1].line.audio.transcript = 'もう一ついかがですか。'; }, /должна совпадать/u],
    [item => { item.steps[1].line.audio.file = '../cafe-conversation-takeaway.mp3'; }, /имя файла/u],
    [item => { item.title = 'Другая сцена'; }, /сумма выпуска/u],
    [item => { item.steps[1].instruction = 'Скажи, что останешься в кафе.'; }, /зарегистрированным фрагментом/u],
  ]) {
    const sample = structuredClone(raw);
    modify(sample);
    assert.throws(() => run(sample), reason);
  }
  for (const [modify, reason] of [
    [edition => { edition.rights.redistribution = false; }, /Нет допуска/u],
    [edition => { edition.chapters[0].fragments[1].position.pointer = '/steps/0'; }, /зарегистрированным фрагментом/u],
  ]) {
    const sources = structuredClone(registry);
    const edition = sources.sources.find(source => source.id === 'nihongoai-sensei-conversation').editions[0];
    modify(edition);
    assert.throws(() => run(raw, sources), reason);
  }
});

test('подмена байтов нового MP3 останавливает загрузку сцены', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'nihongo-sensei-conversation-test-'));
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 3 }));
  await writeFile(join(directory, 'cafe-conversation-takeaway.mp3'), 'changed bytes');
  assert.throws(() => verifySenseiConversation(raw, cafe, listening, registry, directory), /Контрольная сумма аудио/u);
});
