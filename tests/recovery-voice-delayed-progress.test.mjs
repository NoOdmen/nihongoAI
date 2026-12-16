import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { openRecoveryPracticeProgress } from '../lib/recovery-practice-progress.mjs';
import { openRecoveryProgress } from '../lib/recovery-progress.mjs';
import { migrateProgress } from '../lib/schema.mjs';

const topicId = 'n4-requests-help-and-actions';
const version = 'recovery-v48';
const now = new Date('2026-12-11T12:00:00.000Z');
const firstPair = ['speak-minna-14-late-01', 'speak-minna-14-late-02'];
const secondPair = ['speak-minna-14-late-03', 'speak-minna-14-late-04'];

function recordState(store, skillId, edition, state, summary = null) {
  const requestId = randomUUID();
  const expectedRevision = store.get(skillId, edition)?.revision ?? 0;
  assert.ok(store.record(skillId, edition, { requestId, expectedRevision, signature: requestId },
    () => ({ state, summary }), now));
}

function voiceState(voiceDelayedQuestionIds, step, outcome) {
  return {
    step,
    purpose: 'voice-delayed',
    targetTopicId: topicId,
    voiceDelayedQuestionIds,
    ...(outcome && { result: { voiceDelayedOutcome: outcome } }),
  };
}

test('Первая успешная попытка определяется по порядку записи и текущей редакции блока', () => {
  using database = new DatabaseSync(':memory:');
  migrateProgress(database);
  const store = openRecoveryPracticeProgress(database);
  const block = { id: 'practice-minna-speak-14-actions', version: 'recovery-minna-13-15-speaking-v2' };
  const oldBlock = { ...block, version: 'recovery-minna-13-15-speaking-v1' };
  const otherBlock = { ...block, id: 'practice-minna-listen-14-actions' };
  const record = (target, status, at) => assert.ok(store.record({
    requestId: randomUUID(), blockId: target.id, contentVersion: target.version, answer: '答え', status,
  }, at));

  assert.equal(store.firstCorrectAt(block), null);
  record(oldBlock, 'correct', now);
  record(otherBlock, 'correct', now);
  record(block, 'incorrect', now);
  record(block, 'review', now);
  assert.equal(store.firstCorrectAt(block), null);
  assert.equal(store.firstCorrectAt(oldBlock), now.toISOString());
  assert.equal(store.firstCorrectAt(null), null);
  assert.equal(store.firstCorrectAt({ ...block, version: '../invalid' }), null);

  const first = new Date('2026-12-12T12:00:00.000Z');
  record(block, 'correct', first);
  // A later SQLite event may carry an earlier wall-clock timestamp.
  record(block, 'correct', now);
  record(block, 'incorrect', now);
  assert.deepEqual(store.latest(block.id, block.version), { status: 'incorrect', createdAt: now.toISOString() });
  assert.equal(store.firstCorrectAt(block), first.toISOString());
  assert.equal(store.passed(block), true);
  assert.equal(openRecoveryPracticeProgress(database).firstCorrectAt(block), first.toISOString());
});

test('Отложенные пары переживают обычную сессию и сохраняют закрытие после пропуска', () => {
  using database = new DatabaseSync(':memory:');
  migrateProgress(database);
  const store = openRecoveryProgress(database);
  const pairs = () => store.voiceDelayedPairs('speaking', topicId);
  const speechPair = (questionIds, status) => ({ topicId, skillId: 'speaking', questionIds, status });

  assert.deepEqual(pairs(), []);
  recordState(store, 'speaking', version, voiceState(firstPair, 'question'));
  assert.deepEqual(pairs(), [speechPair(firstPair, 'active')]);
  const skipped = { exerciseId: firstPair[0], status: 'skipped' };
  recordState(store, 'speaking', version, { ...voiceState(firstPair, 'feedback'), feedback: skipped });
  assert.deepEqual(pairs(), [speechPair(firstPair, 'active')]);
  recordState(store, 'speaking', version, { ...voiceState(firstPair, 'complete', 'failed'), attempts: [skipped] });
  recordState(store, 'speaking', version, { step: 'question', targetTopicId: topicId });
  assert.deepEqual(pairs(), [speechPair(firstPair, 'failed')]);

  recordState(store, 'speaking', version, voiceState(secondPair, 'complete', 'failed'));
  const newEdition = 'recovery-v49';
  recordState(store, 'speaking', newEdition, voiceState(secondPair, 'question'));
  recordState(store, 'speaking', newEdition, voiceState(secondPair, 'complete', 'passed'));
  recordState(store, 'speaking', newEdition, voiceState(secondPair, 'question'));
  recordState(store, 'speaking', newEdition, voiceState(firstPair, 'question'));
  assert.deepEqual(pairs(), [speechPair(firstPair, 'failed'), speechPair(secondPair, 'passed')]);

  const reversed = [...secondPair].reverse();
  recordState(store, 'speaking', newEdition, voiceState(reversed, 'feedback'));
  recordState(store, 'speaking', newEdition, voiceState([firstPair[0], firstPair[0]], 'question'));
  recordState(store, 'speaking', newEdition, voiceState(['../invalid', secondPair[1]], 'complete', 'passed'));
  recordState(store, 'speaking', newEdition, voiceState([firstPair[0]], 'complete', 'passed'));
  recordState(store, 'speaking', newEdition, { ...voiceState(secondPair, 'question'), targetTopicId: 'other-topic' });
  recordState(store, 'speaking', newEdition, { ...voiceState(firstPair, 'question'), purpose: 'other-purpose' });
  const listenPair = ['listen-minna-14-late-01', 'listen-minna-14-late-02'];
  recordState(store, 'listening', newEdition, voiceState(listenPair, 'question'));

  const expected = [speechPair(reversed, 'active'), speechPair(firstPair, 'failed'), speechPair(secondPair, 'passed')];
  assert.deepEqual(pairs(), expected);
  assert.deepEqual(openRecoveryProgress(database).voiceDelayedPairs('speaking', topicId), expected);
  assert.deepEqual(store.voiceDelayedPairs('listening', topicId),
    [{ topicId, skillId: 'listening', questionIds: listenPair, status: 'active' }]);
  assert.deepEqual(store.voiceDelayedPairs('speaking', 'other-topic'), [
    { ...speechPair(secondPair, 'active'), topicId: 'other-topic' },
  ]);
  assert.deepEqual(store.voiceDelayedPairs('reading', topicId), []);
  assert.deepEqual(store.voiceDelayedPairs('speaking', null), []);
});

test('Итог отложенной пары сохраняется в журнале отдельно от обычных недавних оценок', () => {
  using database = new DatabaseSync(':memory:');
  migrateProgress(database);
  const store = openRecoveryProgress(database);
  const targetTopic = { id: topicId, title: 'Просьбы и помощь', level: 'N4' };
  const ordinary = { targetTopic, attempts: [{ exerciseId: 'speak-minna-14-curtains', status: 'correct', practice: false }] };
  const deferred = { targetTopic, voiceDelayedOutcome: 'passed',
    attempts: [{ exerciseId: firstPair[0], status: 'correct', practice: false }] };

  recordState(store, 'speaking', version, { step: 'complete' }, ordinary);
  recordState(store, 'speaking', version, voiceState(firstPair, 'complete', 'passed'), deferred);
  assert.deepEqual(store.getLatest('speaking').state.result, { voiceDelayedOutcome: 'passed' });
  assert.deepEqual(store.history('speaking', 1), [{ ...ordinary, version }]);
  assert.deepEqual(store.latestSummary('speaking', { targeted: true, requireIndependentAnswer: true }), { ...ordinary, version });
  assert.equal(store.latestSummary('speaking', { targeted: false }), null);
  assert.deepEqual(store.exportHistory().sessions, [
    { ...ordinary, skillId: 'speaking', version },
    { ...deferred, skillId: 'speaking', version },
  ]);
});
