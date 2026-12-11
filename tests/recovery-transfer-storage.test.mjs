import assert from 'node:assert/strict';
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
  exercise: { id: 'check-reference' },
  version: 'v1',
  requiredBlocks: [{ id: 'block-grammar', version: 'v1' }, { id: 'block-writing', version: 'v2' }],
};
const requestId = id => '00000000-0000-4000-8000-' + String(id).padStart(12, '0');
const practice = (store, id, index, at, status = 'correct', block = check.requiredBlocks[index]) =>
  store.record({ requestId: requestId(id), blockId: block.id, contentVersion: block.version, answer: '私のです', status }, new Date(at));
const attempt = (id, status, answer) => ({ requestId: requestId(id), status, answer });
const dueAt = '2026-03-30T01:00:00.000Z';

test('перенос учитывает историю v32 и открывается через 72 часа после первого завершения всех нужных версий', () => {
  using database = new DatabaseSync(':memory:');
  migrateProgress(database);
  database.exec('DROP TABLE recovery_transfer_attempts; PRAGMA user_version = 32;');
  const practiceStore = openRecoveryPracticeProgress(database);
  practice(practiceStore, 1, 0, '2026-03-26T01:00:00.000Z');
  practice(practiceStore, 2, 1, '2026-03-26T14:00:00.000Z', 'correct', { id: 'block-writing', version: 'v1' });
  practice(practiceStore, 3, 1, '2026-03-26T17:00:00.000Z', 'incorrect');
  const previous = practiceStore.exportHistory();
  migrateProgress(database);
  assert.equal(progressSchemaVersion, 33);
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
      assert.deepEqual(store.latestReview(check), { answer: review.answer, createdAt: reviewAt });
      assert.equal(store.latestReview(newCheck), null);
      assert.deepEqual(store.status(check, later), { status: 'due', dueAt, result: reviewed });
      assert.equal(store.record(check, { ...review, answer: '別の答えです' }, later), null);
      assert.equal(store.record(check, { ...review, status: 'independent' }, later), null);
      assert.equal(store.record(newCheck, review, later), null);
      assert.equal(store.record({ ...check, exercise: { id: 'another-exercise' } }, review, later), null);
      assert.deepEqual(store.record(check, independent, later), accepted);
      assert.equal(other.record(check, attempt(5, 'independent', independent.answer), later), null);
      assert.deepEqual(other.record(check, independent, new Date('2026-03-31')), accepted);
      assert.deepEqual(other.record(check, review, new Date('2026-03-31')), reviewed);
      assert.deepEqual(other.status(check, later), { status: 'complete', dueAt, result: accepted });
      assert.deepEqual(other.status(newCheck, later), { status: 'due', dueAt });
      assert.deepEqual(other.exportHistory(), { attempts: [
        { sequence: 1, id: review.requestId, topicId: check.topicId, exerciseId: check.exercise.id, version: 'v1', ...reviewed },
        { sequence: 2, id: independent.requestId, topicId: check.topicId, exerciseId: check.exercise.id, version: 'v1', ...accepted },
      ] });
      const stored = database.prepare('SELECT review_answer FROM recovery_transfer_attempts ORDER BY sequence').all();
      assert.deepEqual(stored.map(row => row.review_answer), [review.answer, null]);
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
