import assert from 'node:assert/strict';
import test from 'node:test';
import { applyRecoveryAction, recoveryView } from '../lib/recovery-flow.mjs';

const skillId = 'grammar';
const topicId = 'meeting';
const at = new Date('2026-01-03T03:04:05.000Z');
const target = { id: topicId, title: 'Встреча', level: 'N4' };
const topicStart = { action: 'start', topicId, level: target.level };

function fixture() {
  const topics = new Map([
    ['basic', { id: 'basic', title: 'Основа', level: 'N5', prerequisites: [], skillIds: [skillId] }],
    [topicId, { ...target, prerequisites: ['basic'], skillIds: [skillId, 'writing'] }],
    ['other', { id: 'other', title: 'Другая тема', level: 'N4', prerequisites: [], skillIds: [skillId] }],
  ]);
  const questions = new Map([
    ['basic-a', 'basic', skillId],
    ['basic-b', 'basic', skillId],
    ['other-a', 'other', skillId],
    ['target-a', topicId, skillId],
    ['target-b', topicId, skillId],
    ['target-c', topicId, skillId],
    ['writing-a', topicId, 'writing'],
  ].map(([id, topic, skill]) => [id, {
    id, topicId: topic, skillId: skill, level: topics.get(topic).level,
    kind: 'input', prompt: id, ja: '日本語', answers: ['正解'], explanation: id,
  }]));
  const bank = { version: 'topic-bank-v1', topics, questions };
  const run = (saved, input) => applyRecoveryAction(bank, saved, { skillId, ...input }, at, 'N5');
  const view = saved => recoveryView(bank, saved, skillId, 'N5');
  const answer = (saved, value = '正解') =>
    run(saved, { action: 'answer', exerciseId: saved.exerciseId, answer: value }).state;
  const advance = saved => run(saved, { action: 'advance' }).state;
  return { bank, run, view, answer, advance };
}

test('точечная проверка не уходит на соседнюю тему или предпосылку после ошибки', () => {
  const { run, view, answer, advance } = fixture();
  let state = run(null, topicStart).state;
  assert.equal(state.targetTopicId, topicId);
  assert.equal(view(state).question.id, 'target-a');
  assert.deepEqual(view(state).progress, { answered: 0, limit: 2 });
  assert.deepEqual(view(state).targetTopic, target);
  state = advance(answer(state, '誤り'));
  assert.equal(view(state).question.id, 'target-b');
  assert.equal(view(state).question.practice, false);
  state = advance(answer(state));
  assert.equal(state.step, 'complete');
  assert.deepEqual(view(state).targetTopic, target);
  assert.deepEqual(state.result.targetTopic, target);
  assert.equal(state.result.finishReason, 'limit');
  assert.deepEqual(state.evidence.map(item => [item.exerciseId, item.topicCheck]),
    [['target-a', true], ['target-b', true]]);
});

test('при одной свежей пробе лимит равен одному, исчерпание и несовпадающий уровень блокируют запуск', () => {
  const { run, view, answer, advance } = fixture();
  const saved = run(null, topicStart).state;
  saved.step = 'complete';
  saved.seenIds = ['target-a', 'target-b'];
  assert.equal(run(saved, { ...topicStart, level: 'N5' }), null);
  assert.equal(run(saved, { ...topicStart, skillId: 'kanji' }), null);
  const state = run(saved, topicStart).state;
  assert.equal(view(state).question.id, 'target-c');
  assert.deepEqual(view(state).progress, { answered: 0, limit: 1 });
  const completed = advance(answer(state));
  assert.equal(run(completed, topicStart), null);
  assert.equal(run(null, { ...topicStart, topicId: 'missing' }), null);
});

test('два верных ответа на одну тему сохраняются как её доказательства без широкой оценки', () => {
  const { bank, run, view, answer, advance } = fixture();
  let state = run(null, topicStart).state;
  state = advance(answer(state));
  state = advance(answer(state));
  assert.equal(state.result.highestSupportedLevel, null);
  assert.deepEqual(state.result.evidenceBands, []);
  assert.equal(view(state).nextStartLevel, 'N5');

  const general = run(state, { action: 'start' }).state;
  assert.equal(general.requestedLevel, 'N5');
  assert.equal(general.targetTopicId, undefined);
  assert.equal(general.evidence.every(item => item.topicCheck === true), true);
  const second = advance(answer(general));
  const finishedGeneral = advance(run(second, { action: 'skip', exerciseId: second.exerciseId }).state);
  assert.equal(finishedGeneral.result.highestSupportedLevel, null);
  assert.deepEqual(finishedGeneral.result.evidenceBands, [{ level: 'N5', correct: 1, incorrect: 0 }]);

  const afterUpgrade = applyRecoveryAction({ ...bank, version: 'topic-bank-v2' }, state,
    { skillId, action: 'start' }, at, 'N5').state;
  assert.equal(afterUpgrade.requestedLevel, 'N5');
  assert.deepEqual(afterUpgrade.evidence, state.evidence);
});
