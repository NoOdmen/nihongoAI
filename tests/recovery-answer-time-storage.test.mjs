import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { openRecoveryProgress } from '../lib/recovery-progress.mjs';
import { migrateProgress } from '../lib/schema.mjs';

test('замер независимой пробы откатывается вместе с ответом и сохраняется один раз', () => {
  using database = new DatabaseSync(':memory:');
  migrateProgress(database);
  const store = openRecoveryProgress(database);
  const now = new Date('2026-01-03T03:04:05.000Z');
  const record = (request, update) => store.record('grammar', 'recovery-v1', request, update, now);
  const start = record({ requestId: randomUUID(), expectedRevision: 0, signature: 'start', activeAnswerMs: 111 },
    () => ({ state: { step: 'question', exerciseId: 'particle' } }));
  assert.equal(start.state.revision, 1);
  const request = { requestId: randomUUID(), expectedRevision: 1, signature: 'answer', activeAnswerMs: 2200 };
  const outcome = () => ({ state: {
    step: 'feedback', exerciseId: 'particle', feedback: { exerciseId: 'particle', practice: false, status: 'incorrect' },
  } });
  assert.equal(record({ ...request, activeAnswerMs: 0 }, outcome), null);
  database.exec("CREATE TRIGGER fail_timing BEFORE INSERT ON recovery_answer_times " +
    "BEGIN SELECT RAISE(ABORT, 'injected timing failure'); END;");
  assert.throws(() => record(request, outcome), /injected timing failure/u);
  assert.deepEqual(store.getLatest('grammar').state, start.state);
  database.exec('DROP TRIGGER fail_timing');
  const answer = record(request, outcome);
  assert.deepEqual(record({ ...request, activeAnswerMs: 3000 }, outcome), answer);
  assert.deepEqual(store.exportHistory().events.map(event => event.activeAnswerMs), [undefined, 2200]);
  assert.equal(Object.hasOwn(answer.state, 'activeAnswerMs'), false);

  const advance = (expectedRevision, exerciseId) =>
    record({ requestId: randomUUID(), expectedRevision, signature: 'advance' },
      () => ({ state: { step: 'question', exerciseId } }));
  const feedback = (expectedRevision, exerciseId, status, practice) =>
    record({ requestId: randomUUID(), expectedRevision, signature: 'answer', activeAnswerMs: 500 },
      () => ({ state: { step: 'feedback', exerciseId, feedback: { exerciseId, status, practice } } }));
  advance(2, 'new-particle');
  feedback(3, 'new-particle', 'skipped', false);
  advance(4, 'old-particle');
  feedback(5, 'old-particle', 'correct', true);
  assert.deepEqual(store.exportHistory().events.map(event => event.activeAnswerMs),
    [undefined, 2200, undefined, undefined, undefined, undefined]);
  assert.deepEqual(database.prepare('PRAGMA foreign_key_check').all(), []);
});
