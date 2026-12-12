import assert from 'node:assert/strict';
import test from 'node:test';
import { selectRecoveryNextStep } from '../lib/recovery-next-step.mjs';
import { recoveryPracticeKey } from '../lib/recovery-practice.mjs';

const early = '2026-01-03T08:00:00.000Z';
const middle = '2026-01-04T08:00:00.000Z';
const late = '2026-01-05T08:00:00.000Z';

function fixture() {
  const skills = new Map([
    ['grammar', 'Грамматика'], ['writing', 'Письмо'], ['listening', 'Аудирование'],
    ['speaking', 'Речь'], ['kanji', 'Кандзи'],
  ]);
  const topics = new Map([
    ['first', { id: 'first', level: 'N5', title: 'Встреча', skillIds: ['grammar', 'writing'] }],
    ['second', { id: 'second', level: 'N4', title: 'Покупки', skillIds: ['grammar', 'listening', 'speaking'] }],
  ]);
  const questions = new Map();
  const practice = new Map();
  for (const topic of topics.values()) {
    for (const skillId of topic.skillIds) {
      const key = recoveryPracticeKey(topic.id, skillId);
      for (const sequence of [1, 2]) {
        const id = key + '-' + sequence;
        questions.set(id, { id, topicId: topic.id, level: topic.level, skillId });
      }
      practice.set(key, { id: key, title: topic.title, version: 'v2' });
    }
  }
  const snapshots = new Map([...skills.keys()].map(id => [id, {
    view: { step: 'intro' }, evidence: [], reviewedIds: new Set(), assessed: true,
  }]));
  const results = new Map();
  const getPractice = block => results.get(block.id + '/' + block.version) ?? null;
  const run = (voiceAvailable, getVariation) => selectRecoveryNextStep({
    bank: { topics, questions }, skills, getProgress: skill => snapshots.get(skill), practice, getPractice, voiceAvailable,
    getVariation,
  });
  const answer = (id, at, fields) => {
    const { skillId, topicId, level } = questions.get(id);
    snapshots.get(skillId).evidence.push({ exerciseId: id, topicId, level, status: 'incorrect', practice: false, at, ...fields });
  };
  return { run, answer, results, snapshots };
}

function action(step) {
  assert(step.reason.length > 0);
  const { reason, ...fields } = step;
  return fields;
}

test('resumes the freshest eligible check before suggesting practice and preserves only an actual target', () => {
  const { run, answer, snapshots } = fixture();
  answer('first:grammar-1', late);
  Object.assign(snapshots.get('grammar'), { view: { step: 'question', currentLevel: 'N4' }, latestAt: early });
  Object.assign(snapshots.get('listening'), { view: { step: 'feedback', targetTopic: {
    id: 'second', title: 'Покупки', level: 'N4',
  } }, latestAt: middle });
  Object.assign(snapshots.get('speaking'), { view: { step: 'question' }, latestAt: late });
  assert.deepEqual(action(run(false)), {
    kind: 'recovery-check', action: 'resume', skillId: 'listening', topicId: 'second', level: 'N4', title: 'Покупки',
  });
  assert.deepEqual(action(run(true)), { kind: 'recovery-check', action: 'resume', skillId: 'speaking', title: 'Речь' });
  snapshots.get('listening').view.step = 'complete';
  assert.deepEqual(action(run(false)), { kind: 'recovery-check', action: 'resume', skillId: 'grammar', title: 'Грамматика' });
});

test('chooses the newest gap using only matched current independent attempts and resolves a gap on a later correct answer', () => {
  const { run, answer } = fixture();
  answer('second:grammar-1', early);
  answer('first:writing-1', middle);
  answer('first:writing-2', late, { status: 'skipped' });
  answer('first:grammar-1', late, { practice: true });
  answer('first:grammar-2', late, { exerciseId: 'retired-id' });
  answer('second:grammar-2', late, { level: 'N5' });
  answer('first:grammar-2', late, { topicId: 'second', level: 'N4' });
  answer('first:grammar-2', late, { exerciseId: 'first:writing-2' });
  answer('second:speaking-1', late);
  assert.deepEqual(action(run(false)), { kind: 'recovery-practice', blockId: 'first:writing', title: 'Встреча' });
  answer('first:writing-2', late, { status: 'correct' });
  assert.deepEqual(action(run(false)), { kind: 'recovery-practice', blockId: 'second:grammar', title: 'Покупки' });
});

test('requires a success no earlier than the error and excludes used or reviewed probes', () => {
  const { run, answer, results, snapshots } = fixture();
  answer('first:writing-1', middle);
  answer('second:grammar-1', early);
  results.set('first:writing/v1', { status: 'correct', createdAt: late });
  assert.equal(run(false).blockId, 'first:writing');
  results.set('first:writing/v2', { status: 'correct', createdAt: early });
  assert.equal(run(false).blockId, 'first:writing');
  results.set('first:writing/v2', { status: 'correct', createdAt: middle });
  assert.deepEqual(action(run(false)), {
    kind: 'recovery-check', action: 'recheck', skillId: 'writing', topicId: 'first', level: 'N5', title: 'Встреча',
  });
  snapshots.get('writing').reviewedIds.add('first:writing-2');
  assert.equal(run(false).blockId, 'second:grammar');
});

test('falls back to the first generally unassessed eligible skill, then returns null', () => {
  const { run, snapshots } = fixture();
  for (const id of ['kanji', 'speaking', 'listening', 'writing']) snapshots.get(id).assessed = false;
  snapshots.get('writing').view.step = 'complete';
  assert.deepEqual(action(run(false)), { kind: 'recovery-check', action: 'start', skillId: 'writing', title: 'Письмо' });
  snapshots.get('writing').assessed = true;
  assert.equal(run(false).skillId, 'listening');
  snapshots.get('listening').assessed = true;
  assert.equal(run(false), null);
  assert.equal(run(true).skillId, 'speaking');
});

test('предлагает дополнительную практику только после статической и при отсутствии свежей пробы и других шагов', () => {
  const { run, answer, results, snapshots } = fixture();
  const extra = () => ({ id: 'authored-variant', title: 'Встреча' });
  answer('first:grammar-1', early);
  assert.equal(run(false, extra).blockId, 'first:grammar');
  results.set('first:grammar/v2', { status: 'correct', createdAt: middle });
  assert.equal(run(false, extra).action, 'recheck');
  snapshots.get('grammar').reviewedIds.add('first:grammar-2');
  assert.deepEqual(action(run(false, extra)), {
    kind: 'recovery-practice', action: 'variation', blockId: 'authored-variant', title: 'Встреча',
  });
  snapshots.get('writing').assessed = false;
  assert.equal(run(false, extra).action, 'start');
  snapshots.get('writing').assessed = true;
  assert.equal(run(false, () => undefined), null);
});
