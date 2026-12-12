import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { loadLearningContent } from '../lib/learning-content.mjs';
import { minnaCoursePositions } from '../lib/minna-sequence.mjs';
import { coursePracticeRoute, selectCourseContinuation, selectN4EntryCheck } from '../lib/recovery-next-step.mjs';
import { gradeRecoveryPractice, recoveryPracticeKey } from '../lib/recovery-practice.mjs';
import { openRecoveryTransferProgress } from '../lib/recovery-transfer-progress.mjs';

const root = resolve(import.meta.dirname, '..');
const content = loadLearningContent(root);
const { recoveryBank: bank, recoveryPractice: practice, recoveryTransfers: transfers, recoveryVariants: variants } = content;
const topicId = 'n5-wishes-and-purpose';
const topic = bank.topics.get(topicId);
const transfer = transfers.byTopic.get(topicId);
const positions = minnaCoursePositions().filter(position => position.lesson >= 13);
const startedAt = Date.parse('2026-12-13T04:00:00Z');

function measure(voiceAvailable, oneMistake) {
  const firstCorrect = new Map();
  const latest = new Map();
  const attempts = [];
  const getPractice = block => latest.get(block.id);
  const next = () => selectCourseContinuation({
    topics: bank.topics, positions, blocks: practice.blocks, latest: getPractice,
    passed: block => firstCorrect.has(block.id),
    getRoute: item => coursePracticeRoute({
      topic: item, voiceAvailable, written: transfers.byTopic.get(item.id)?.requiredBlocks, byTopicSkill: practice.byTopicSkill,
    }),
    getN4EntryCheck: () => selectN4EntryCheck({
      bank, practice: practice.byTopicSkill, getPractice,
      getProgress: () => ({ evidence: [], reviewedIds: new Set() }),
    }),
  });
  let step = next();
  for (; step?.topicId === topicId; step = next()) {
    assert.ok(attempts.length < 20, 'Маршрут не продвинулся');
    const exercise = practice.blocks.get(step.blockId).exercise;
    const mistake = oneMistake && attempts.length === 0;
    const answer = mistake ? exercise.options.find(option => !exercise.answers.includes(option)) : exercise.answers[0];
    const status = exercise.spoken ? 'correct' : gradeRecoveryPractice(exercise, answer);
    assert.equal(status, mistake ? 'incorrect' : 'correct');
    const createdAt = new Date(startedAt + attempts.length * 1000).toISOString();
    latest.set(step.blockId, { status, createdAt });
    if (status === 'correct' && !firstCorrect.has(step.blockId)) firstCorrect.set(step.blockId, { createdAt });
    attempts.push({ id: exercise.id, skillId: step.skillId, status });
  }

  // The actual transfer scheduler reads first-correct receipts from a stand-in for SQLite.
  const transferProgress = openRecoveryTransferProgress({
    prepare: sql => ({ get: sql.includes('FROM recovery_practice_attempts')
      ? id => firstCorrect.get(id) : () => undefined }),
  });
  const { dueAt } = transferProgress.status(transfer, new Date(startedAt));
  assert.ok(dueAt);
  return {
    voiceAvailable, oneMistake, distinct: new Set(attempts.map(({ id }) => id)).size,
    submissions: attempts.length, attempts,
    next: { kind: step?.kind, topicId: step?.topicId, skillId: step?.skillId, purpose: step?.purpose },
    delayedBefore: transferProgress.status(transfer, new Date(Date.parse(dueAt) - 1)),
    delayedAt: transferProgress.status(transfer, new Date(dueAt)),
  };
}

const probes = [...bank.questions.values()].filter(item => item.topicId === topicId);
const counts = topic.skillIds.map(skillId => {
  const block = practice.byTopicSkill.get(recoveryPracticeKey(topicId, skillId));
  return { skillId, practice: Number(Boolean(block)), variants: variants.byBase.get(block?.id)?.length ?? 0,
    independent: probes.filter(probe => probe.skillId === skillId).length };
});

console.log(JSON.stringify({
  version: bank.version, topicId, counts, delayed: {
    id: transfer.exercise.id, requires: transfer.requiredBlocks.map(({ skillId }) => skillId),
  },
  routes: [measure(false, false), measure(false, true), measure(true, false), measure(true, true)],
}, null, 2));
