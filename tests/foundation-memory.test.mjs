import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { openProgress } from '../lib/progress.mjs';
import { progressSchemaVersion } from '../lib/schema.mjs';

const course = {
  version: 'test-v1',
  diagnostic: [{ id: 'diagnostic-first' }],
  lessons: [{ id: 'first', title: 'Пробный урок', exercises: [{ id: 'task-first' }], points: [], examples: [] }],
  cards: [{ id: 'card-first', lessonId: 'first', exerciseId: 'task-first', prompt: '猫', answer: 'кошка' }],
};
const requestId = number => `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`;
const time = seconds => new Date(Date.UTC(2026, 2, 1, 10, 0, seconds));

function workspace(t) {
  const directory = mkdtempSync(join(tmpdir(), 'nihongo-foundation-memory-'));
  t.after(() => rmSync(directory, { recursive: true, force: true, maxRetries: 3 }));
  return directory;
}

function open(path) {
  const progress = openProgress(path, course);
  return { ...progress, [Symbol.dispose]: () => progress.close() };
}

test('основы хранят точные повторы, первые успешные решения по версиям и экспорт без текста ответов', t => {
  const directory = workspace(t);
  const path = join(directory, 'progress.sqlite');
  using primary = open(path);
  using peer = open(path);
  using other = open(join(directory, 'other.sqlite'));
  const version = 'foundations-v1';
  const missing = { requestId: requestId(1), contentVersion: version, exerciseId: 'kana-a',
    answer: 'закрытый текст ответа', correct: false };
  const solvedFirst = { requestId: requestId(2), contentVersion: version, exerciseId: 'kana-i',
    answer: 'い', correct: true };
  for (const invalid of [
    { requestId: 'bad-id' }, { exerciseId: 'Kana-a' }, { contentVersion: '' }, { answer: ' ' }, { answer: '\u0000' },
    { answer: '\uD800' }, { answer: 'あ'.repeat(241) }, { correct: 1 },
  ]) {
    assert.equal(primary.recordFoundationAttempt({ ...missing, ...invalid }, time(0)), false);
  }
  assert.equal(primary.recordFoundationAttempt(missing, new Date(NaN)), false);
  assert.deepEqual(primary.foundationProgress(version), []);
  assert.deepEqual(primary.foundationProgress(null), []);
  assert.equal(Object.hasOwn(primary.exportHistory(), 'foundations'), false);

  assert.equal(primary.recordFoundationAttempt(missing, time(3)), true);
  assert.equal(peer.recordFoundationAttempt(missing, time(4)), true);
  for (const different of [
    { answer: missing.answer + ' ' }, { correct: true }, { exerciseId: 'kana-i' }, { contentVersion: 'foundations-v2' },
  ]) {
    assert.equal(peer.recordFoundationAttempt({ ...missing, ...different }, time(5)), false);
  }
  assert.deepEqual(primary.foundationProgress(version), []);
  assert.equal(peer.recordFoundationAttempt(solvedFirst, time(10)), true);
  assert.equal(primary.recordFoundationAttempt({ ...solvedFirst, requestId: requestId(3), exerciseId: 'kana-a' }, time(1)), true);
  assert.equal(primary.recordFoundationAttempt({ ...solvedFirst, requestId: requestId(4) }, time(2)), true);
  assert.equal(peer.recordFoundationAttempt({ ...solvedFirst, requestId: requestId(5), contentVersion: 'foundations-v2' },
    time(11)), true);
  assert.deepEqual(primary.foundationProgress(version), ['kana-i', 'kana-a']);
  assert.deepEqual(primary.foundationProgress('foundations-v2'), ['kana-i']);
  assert.deepEqual(other.foundationProgress(version), []);
  assert.equal(other.recordFoundationAttempt({ ...missing, answer: 'あ', correct: true }, time(11)), true);
  assert.deepEqual(other.foundationProgress(version), ['kana-a']);

  using reopened = open(path);
  assert.deepEqual(reopened.foundationProgress(version), ['kana-i', 'kana-a']);
  const exported = reopened.exportHistory();
  assert.equal(exported.attempts.length, 0);
  assert.equal(exported.memory.reviews.length, 0);
  assert.deepEqual(exported.foundations.attempts.map(({ sequence }) => sequence), [1, 2, 3, 4, 5]);
  assert.deepEqual(exported.foundations.attempts[0], {
    sequence: 1, id: missing.requestId, exerciseId: missing.exerciseId, contentVersion: version,
    correct: false, createdAt: time(3).toISOString(),
  });
  assert.ok(exported.foundations.attempts.every(attempt => !Object.hasOwn(attempt, 'answer')));
  assert.doesNotMatch(JSON.stringify(exported), /закрытый текст ответа/u);
});

test('миграция v12 оставляет историю основ пустой и сохраняет старые попытки, выбор входа и FSRS', t => {
  const path = join(workspace(t), 'progress.sqlite');
  let before;
  const id = requestId(1);
  {
    using profile = open(path);
    profile.setLearningEntry({ path: 'returning', previousLevel: 'N5' });
    assert.equal(profile.record({ requestId: id, exerciseId: 'task-first', mode: 'lesson', correct: true }), true);
    const now = new Date(Date.now() + 60_000);
    const { id: cardId, contentVersion, revision } = profile.listCards(now).cards[0];
    assert.ok(profile.reviewCard({ requestId: 'first-review', cardId, contentVersion, revision, rating: 'good' }, now));
    before = profile.exportHistory();
  }
  {
    using v12 = new DatabaseSync(path);
    v12.exec(`
      DROP TABLE sensei_listening_preferences;
      DROP TABLE sensei_preferences;
      DROP TABLE sensei_conversation_hints;
      DROP TABLE sensei_conversation_practice_attempts;
      DROP TABLE sensei_conversation_attempts;
      DROP TABLE sensei_conversation_sessions;
      DROP TABLE sensei_cafe_attempts;
      DROP TABLE recovery_practice_attempts;
      DROP TABLE recovery_events;
      DROP TABLE lesson_route_events;
      DROP TABLE lesson_route_preferences;
      DROP TABLE transfer_attempts;
      DROP TABLE foundation_attempts;
      ALTER TABLE attempts DROP COLUMN active_answer_ms;
      PRAGMA user_version = 12;
    `);
  }
  using migrated = open(path);
  using db = new DatabaseSync(path);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, progressSchemaVersion);
  assert.deepEqual(migrated.foundationProgress('foundations-v1'), []);
  assert.deepEqual(migrated.exportHistory(), before);
  const input = { requestId: id, exerciseId: 'kana-a', contentVersion: 'foundations-v1', answer: 'あ', correct: true };
  db.exec(`CREATE TRIGGER reject_foundation BEFORE INSERT ON foundation_attempts
    BEGIN SELECT RAISE(ABORT, 'synthetic attempt error'); END;`);
  assert.throws(() => migrated.recordFoundationAttempt(input, time(1)), /synthetic attempt error/u);
  assert.deepEqual(migrated.exportHistory(), before);
  db.exec('DROP TRIGGER reject_foundation');
  assert.equal(migrated.recordFoundationAttempt(input, time(2)), true);
  assert.deepEqual(migrated.foundationProgress('foundations-v1'), ['kana-a']);
  const { foundations, ...other } = migrated.exportHistory();
  assert.equal(foundations.attempts[0].id, id);
  assert.deepEqual(other, before);
});
