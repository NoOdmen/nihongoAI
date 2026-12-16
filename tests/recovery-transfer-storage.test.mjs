import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { openRecoveryPracticeProgress } from '../lib/recovery-practice-progress.mjs';
import { openRecoveryTransferProgress } from '../lib/recovery-transfer-progress.mjs';
import { migrateProgress, progressSchemaVersion } from '../lib/schema.mjs';

const check = {
  topicId: 'n5-reference-and-possession',
  exercise: { id: 'check-reference', prompt: ' Чья вещь?\n持ち主のことを説明してください。 ' },
  version: 'v1',
  requiredBlocks: [{ id: 'block-grammar', version: 'v1' }, { id: 'block-writing', version: 'v2' }],
};
const requestId = id => '00000000-0000-4000-8000-' + String(id).padStart(12, '0');
const practice = (store, id, index, at, status = 'correct', block = check.requiredBlocks[index]) =>
  store.record({ requestId: requestId(id), blockId: block.id, contentVersion: block.version, answer: '私のです', status }, new Date(at));
const attempt = (id, status, answer) => ({ requestId: requestId(id), status, answer });
const dueAt = '2026-03-30T01:00:00.000Z';
const promptHash = check => createHash('sha256').update(check.exercise.prompt, 'utf8').digest('hex');

test('перенос учитывает историю v32 и открывается через 72 часа после первого завершения всех нужных версий', () => {
  using database = new DatabaseSync(':memory:');
  migrateProgress(database);
  database.exec('DROP TABLE recovery_transfer_answer_times; DROP TABLE recovery_transfer_attempts; PRAGMA user_version = 32;');
  const practiceStore = openRecoveryPracticeProgress(database);
  practice(practiceStore, 1, 0, '2026-03-26T01:00:00.000Z');
  practice(practiceStore, 2, 1, '2026-03-26T14:00:00.000Z', 'correct', { id: 'block-writing', version: 'v1' });
  practice(practiceStore, 3, 1, '2026-03-26T17:00:00.000Z', 'incorrect');
  const previous = practiceStore.exportHistory();
  migrateProgress(database);
  assert.equal(database.prepare('PRAGMA user_version').get().user_version, progressSchemaVersion);
  assert.deepEqual(practiceStore.exportHistory(), previous);

  const store = openRecoveryTransferProgress(database);
  assert.deepEqual(store.status(check, new Date(dueAt)), { status: 'locked', dueAt: null });
  assert.equal(store.record(check, attempt(6, 'independent', '私の傘です'), new Date(dueAt)), null);
  practice(practiceStore, 4, 1, '2026-03-27T01:00:00.000Z');
  practice(practiceStore, 5, 0, '2026-03-28T01:00:00.000Z');
  practice(practiceStore, 7, 1, '2026-03-29T04:00:00.000Z');
  const before = new Date(Date.parse(dueAt) - 1);
  assert.deepEqual(store.status(check, before), { status: 'waiting', dueAt });
  assert.equal(store.record(check, attempt(6, 'independent', '私の傘です'), before), null);
  assert.deepEqual(store.schedule([check, { ...check, requiredBlocks: [{ id: 'missing', version: 'v1' }] }], new Date(dueAt)),
    [{ status: 'due', dueAt }, { status: 'locked', dueAt: null }]);
  assert.equal(store.exportHistory(), null);
});

test('замеры v34 сохраняются вместе с обеими попытками и не обновляются при повторе', () => {
  using database = new DatabaseSync(':memory:');
  migrateProgress(database);
  database.exec('DROP TABLE recovery_transfer_answer_times; PRAGMA user_version = 33;');
  const practiceStore = openRecoveryPracticeProgress(database);
  practice(practiceStore, 1, 0, '2026-03-26T01:00:00.000Z');
  practice(practiceStore, 2, 1, '2026-03-27T01:00:00.000Z');
  const earlier = attempt(3, 'review', 'ナナさんのものです');
  database.prepare(`
    INSERT INTO recovery_transfer_attempts
      (request_id, topic_id, exercise_id, content_version, answer_sha256, status, review_answer, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(earlier.requestId, check.topicId, check.exercise.id, check.version,
    createHash('sha256').update(earlier.answer).digest('hex'), earlier.status, earlier.answer, dueAt);
  migrateProgress(database);
  const store = openRecoveryTransferProgress(database);
  const now = new Date('2026-03-31T12:00:00.000Z');
  assert.deepEqual(store.record(check, { ...earlier, activeAnswerMs: 2000 }, now), { status: 'review', createdAt: dueAt });
  const [legacy] = store.exportHistory().attempts;
  assert.equal(Object.hasOwn(legacy, 'activeAnswerMs'), false);
  assert.equal(Object.hasOwn(legacy, 'promptSha256'), false);
  assert.equal(legacy.promptEvidence, 'legacy');

  const review = { ...attempt(4, 'review', 'あれはナナさんのものだと思います'), activeAnswerMs: 1,
    prompt: 'Клиентская подмена', promptSha256: '0'.repeat(64) };
  const independent = { ...attempt(5, 'independent', 'あれはナナさんのです'), activeAnswerMs: 900000 };
  for (const activeAnswerMs of [0, -1, 900001, 1.5, '5', null]) {
    assert.equal(store.record(check, { ...review, activeAnswerMs }, now), null);
  }
  const withoutPrompt = { ...check, exercise: { id: check.exercise.id } };
  assert.equal(store.record(withoutPrompt, review, now), null);
  assert.equal(store.exportHistory().attempts.length, 1);
  assert.deepEqual(store.record(check, review, now), { status: 'review', createdAt: now.toISOString() });
  assert.deepEqual(store.record(check, { ...review, activeAnswerMs: 5000 }, now), { status: 'review', createdAt: now.toISOString() });

  const readRevision = () => database.prepare('SELECT revision FROM study_revision').get().revision;
  const beforeFailure = readRevision();
  database.exec(`
    CREATE TEMP TRIGGER fail_transfer_time BEFORE INSERT ON recovery_transfer_answer_times
    BEGIN SELECT RAISE(ABORT, 'fixture failure'); END;
  `);
  assert.throws(() => store.record(check, independent, now), /fixture failure/u);
  assert.equal(store.status(check, now).status, 'due');
  assert.equal(store.exportHistory().attempts.length, 2);
  assert.equal(readRevision(), beforeFailure);
  database.exec('DROP TRIGGER fail_transfer_time');
  assert.deepEqual(store.record(check, independent, now), { status: 'independent', createdAt: now.toISOString() });
  assert.deepEqual(store.record(check, { ...independent, activeAnswerMs: 5000 }, now),
    { status: 'independent', createdAt: now.toISOString() });
  assert.deepEqual(store.exportHistory().attempts.map(row => [row.status, row.activeAnswerMs, row.promptSha256]), [
    ['review', undefined, undefined], ['review', 1, promptHash(check)], ['independent', 900000, promptHash(check)],
  ]);
  assert.equal(readRevision(), beforeFailure + 1);
  const writeHash = database.prepare('UPDATE recovery_transfer_attempts SET prompt_sha256 = ?');
  for (const invalid of ['invalid', 'A'.repeat(64), 'g'.repeat(64), '0'.repeat(64) + '\0']) {
    assert.throws(() => writeHash.run(invalid), /CHECK constraint failed/u);
  }
  assert.deepEqual(database.prepare('PRAGMA foreign_key_check').all(), []);
});

test('разбор сохраняется приватно, а независимая попытка закрывает только свою версию', () => {
  const home = mkdtempSync(join(tmpdir(), 'nihongo-transfer-'));
  const databaseFile = join(home, 'progress.sqlite');
  const review = attempt(3, 'review', 'ナナさんのものです');
  const independent = attempt(4, 'independent', 'あれはナナさんのです');
  const reviewAt = '2026-03-30T08:00:00.000Z';
  const acceptedAt = '2026-03-30T09:00:00.000Z';
  const reviewed = { status: 'review', createdAt: reviewAt };
  const accepted = { status: 'independent', createdAt: acceptedAt };
  try {
    {
      using database = new DatabaseSync(databaseFile);
      migrateProgress(database);
      const practiceStore = openRecoveryPracticeProgress(database);
      practice(practiceStore, 1, 0, '2026-03-26T01:00:00.000Z');
      practice(practiceStore, 2, 1, '2026-03-27T01:00:00.000Z');
      const store = openRecoveryTransferProgress(database);
      assert.deepEqual(store.record(check, review, new Date(reviewAt)), reviewed);
    }
    {
      using database = new DatabaseSync(databaseFile);
      using otherDatabase = new DatabaseSync(databaseFile);
      const store = openRecoveryTransferProgress(database);
      const other = openRecoveryTransferProgress(otherDatabase);
      const later = new Date(acceptedAt);
      const newCheck = { ...check, version: 'v2' };
      const revisedPrompt = { ...check, exercise: { ...check.exercise, prompt: 'Кому принадлежит вещь?' } };
      assert.deepEqual(store.latestReview(check), { answer: review.answer, createdAt: reviewAt });
      assert.equal(store.latestReview(newCheck), null);
      assert.deepEqual(store.status(check, later), { status: 'due', dueAt, result: reviewed });
      assert.equal(store.record(check, { ...review, answer: '別の答えです' }, later), null);
      assert.equal(store.record(check, { ...review, status: 'independent' }, later), null);
      assert.equal(store.record(newCheck, review, later), null);
      assert.equal(store.record({ ...check, exercise: { id: 'another-exercise' } }, review, later), null);
      assert.deepEqual(store.record(revisedPrompt, independent, later), accepted);
      assert.equal(other.record(check, attempt(5, 'independent', independent.answer), later), null);
      assert.deepEqual(other.record(check, independent, new Date('2026-03-31')), accepted);
      assert.deepEqual(other.record(revisedPrompt, review, new Date('2026-03-31')), reviewed);
      assert.deepEqual(other.status(check, later), { status: 'complete', dueAt, result: accepted });
      assert.deepEqual(other.status(newCheck, later), { status: 'due', dueAt });
      assert.deepEqual(other.exportHistory(), { attempts: [
        { sequence: 1, id: review.requestId, topicId: check.topicId, exerciseId: check.exercise.id, version: 'v1',
          promptSha256: promptHash(check), ...reviewed },
        { sequence: 2, id: independent.requestId, topicId: check.topicId, exerciseId: check.exercise.id, version: 'v1',
          promptSha256: promptHash(revisedPrompt), ...accepted },
      ] });
      const stored = database.prepare('SELECT review_answer FROM recovery_transfer_attempts ORDER BY sequence').all();
      assert.deepEqual(stored.map(row => row.review_answer), [review.answer, null]);
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
