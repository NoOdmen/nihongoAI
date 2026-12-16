import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import test from 'node:test';
import { loadLearningContent } from '../lib/learning-content.mjs';
import { applyRecoveryAction, recoveryProbeEligibility, recoveryView, supportsKanaFollowUps } from '../lib/recovery-flow.mjs';
import { assignVoiceDelayedPair, getVoiceDelayedStatus, isVoiceDelayedQuestion, isVoiceDelayedScope,
  voiceDelayedPurpose } from '../lib/recovery-voice-delayed.mjs';

const firstCorrectAt = '2026-01-02T03:04:05.123Z';
const dueAt = '2026-01-05T03:04:05.123Z';
const due = new Date(dueAt);
const early = new Date(+due - 1);
const lessons = [
  { topicId: 'n5-wishes-and-purpose', lesson: 13, level: 'N5' },
  { topicId: 'n4-requests-help-and-actions', lesson: 14, level: 'N4' },
];
const skills = ['listening', 'speaking'];
const scopes = lessons.flatMap(lesson => skills.map(skillId => ({ ...lesson, skillId })));

function probe(scope, id, extra) {
  const { topicId, skillId, level } = scope;
  const spoken = skillId === 'speaking';
  return {
    id, topicId, skillId, level, prompt: 'Условие ' + id, ja: '',
    answers: ['正解'], explanation: 'Разбор ' + id, source: { sourceId: 'original-voice-questions' },
    ...(spoken ? { kind: 'input', spoken: true, missed: ['逆'] } : {
      kind: 'choice', options: ['正解', '逆'],
      audio: { url: '/audio/' + id + '.mp3', durationMs: 2000, label: 'Аудио', transcript: '非公開' },
    }),
    ...extra,
  };
}

function fixture() {
  const topics = new Map(lessons.map(({ topicId: id, level }) =>
    [id, { id, title: 'Тема ' + id, level, prerequisites: [], skillIds: skills }]));
  const probes = scopes.flatMap(scope => {
    const prefix = scope.skillId === 'listening' ? 'listen' : 'speak';
    const stem = prefix + '-minna-' + scope.lesson;
    return [
      ...[1, 2, 3, 4].map(position => probe(scope, stem + '-late-0' + position, { independentOnly: true })),
      probe(scope, stem + '-ordinary-01'), probe(scope, stem + '-ordinary-02'),
    ];
  });
  return { version: 'recovery-v48', topics, questions: new Map(probes.map(item => [item.id, item])) };
}

const eligibility = (scope, extra) => ({ ...scope, firstCorrectAt, now: due, ...extra });
const advance = (bank, state) => applyRecoveryAction(bank, state, { skillId: state.skillId, action: 'advance' }, due);
const start = (bank, scope, assignment, saved, now = due) => applyRecoveryAction(bank, saved,
  { ...scope, action: 'start', ...(assignment && { purpose: voiceDelayedPurpose }) },
  now, undefined, undefined, undefined, undefined, assignment);
const answer = (bank, state, correct) => applyRecoveryAction(bank, state, {
  skillId: state.skillId, exerciseId: state.exerciseId,
  ...(state.skillId === 'speaking' ? { action: 'speak' } : { action: 'answer', answer: correct ? '正解' : '逆' }),
}, due, undefined, correct);

test('Отсрочка каждого навыка начинается от собственной даты, граница ровно 72 часа', () => {
  const bank = fixture();
  for (const scope of scopes) {
    const { skillId, level, topicId } = scope;
    assert.ok(isVoiceDelayedScope(skillId, level, topicId));
    assert.equal(isVoiceDelayedScope('reading', level, topicId), false);
    for (const firstCorrectAt of [null, '2026', 'invalid']) {
      assert.deepEqual(getVoiceDelayedStatus(bank, eligibility(scope, { firstCorrectAt })),
        { status: 'locked', dueAt: null });
    }
    const options = eligibility(scope, { now: early });
    assert.deepEqual(getVoiceDelayedStatus(bank, options), { status: 'waiting', dueAt });
    assert.equal(assignVoiceDelayedPair(bank, options), null);
    const ready = eligibility(scope);
    assert.deepEqual(getVoiceDelayedStatus(bank, ready), { status: 'due', dueAt });
    const assigned = assignVoiceDelayedPair(bank, ready);
    assert.deepEqual(assigned.questionIds.map(id => id.slice(-2)), ['01', '02']);
    assert.equal(start(bank, scope, assigned, undefined, early), null);
    assert.equal(start(bank, scope, { ...assigned, skillId: 'reading' }), null);
    assert.equal(start(bank, scope, { ...assigned, questionIds: [assigned.questionIds[1], assigned.questionIds[0]] }), null);
    assert.equal(start(bank, scope, assigned).state.exerciseId, assigned.questionIds[0]);
  }
});

test('Незачёт выдаёт вторую пару, шаги резерва не объединяются, зачёт закрывает выдачу', () => {
  const bank = fixture();
  const scope = scopes[0];
  const options = eligibility(scope);
  const first = assignVoiceDelayedPair(bank, options);
  const active = { ...first, status: 'active' };
  assert.deepEqual(getVoiceDelayedStatus(bank, { ...options, pastPairs: [active] }), { status: 'active', dueAt });
  assert.equal(assignVoiceDelayedPair(bank, { ...options, pastPairs: [active] }), null);
  const failed = { ...first, status: 'failed' };
  const retry = assignVoiceDelayedPair(bank, { ...options, pastPairs: [active, failed] });
  assert.deepEqual(retry.questionIds.map(id => id.slice(-2)), ['03', '04']);
  const retryFailed = { ...retry, status: 'failed' };
  assert.deepEqual(getVoiceDelayedStatus(bank, { ...options, pastPairs: [failed, retryFailed] }),
    { status: 'exhausted', dueAt });
  assert.equal(assignVoiceDelayedPair(bank, { ...options, pastPairs: [failed, { ...retry, status: 'passed' }] }), null);
  assert.deepEqual(getVoiceDelayedStatus(bank, { ...options, pastPairs: [{ ...first, status: 'passed' }] }),
    { status: 'complete', dueAt });
  const otherScope = eligibility(scopes[2], { pastPairs: [active, failed] });
  assert.deepEqual(getVoiceDelayedStatus(bank, otherScope), { status: 'due', dueAt });
  bank.questions.delete(retry.questionIds[0]);
  assert.deepEqual(getVoiceDelayedStatus(bank, options), { status: 'locked', dueAt: null });
});

test('Обычный старт и продолжение держат резерв вне отбора и не вытесняются отложенным стартом', () => {
  const bank = fixture();
  for (const question of bank.questions.values()) {
    if (isVoiceDelayedQuestion(question)) {
      assert.deepEqual(recoveryProbeEligibility(question, [], [], due, true), { eligible: false });
    }
  }
  for (const scope of scopes) {
    const { skillId, level, topicId } = scope;
    const assigned = assignVoiceDelayedPair(bank, eligibility(scope));
    for (const target of [{ skillId, level }, { skillId, level, topicId }]) {
      const state = start(bank, target).state;
      assert.match(state.exerciseId, /-ordinary-01$/u);
      assert.equal(start(bank, scope, assigned, state), null);
      assert.match(advance(bank, answer(bank, state, true).state).state.exerciseId, /-ordinary-02$/u);
    }
    assert.equal(applyRecoveryAction(bank, null, { ...scope, action: 'start', purpose: voiceDelayedPurpose }, due), null);
  }
});

test('Оценки пары изолированы, включая пропуск и сбой распознавания, разборы закрыты', () => {
  const bank = fixture();
  for (const [scope, wrongAnswer] of [[scopes[0], 'incorrect'], [scopes[1], 'skipped'], [scopes[3], null]]) {
    const { skillId } = scope;
    const assigned = assignVoiceDelayedPair(bank, eligibility(scope));
    const state = start(bank, scope, assigned).state;
    assert.equal(start({ ...bank, version: 'recovery-v49' }, scope, undefined, state), null);
    const rejected = applyRecoveryAction(bank, state, {
      skillId, exerciseId: assigned.questionIds[1], action: 'skip',
    }, due);
    assert.equal(rejected, null);
    const feedback = answer(bank, state, true).state;
    const view = recoveryView(bank, feedback, skillId, undefined, due);
    assert.equal(view.purpose, voiceDelayedPurpose);
    assert.deepEqual(view.progress, { answered: 1, limit: 2 });
    assert.deepEqual(feedback.evidence, []);
    assert.equal(view.feedback.status, 'correct');
    for (const field of ['answers', 'source', 'explanation', 'expected', 'transcript', 'assessment', 'reviewAnswer']) {
      assert.equal(Object.hasOwn(view.feedback, field), false);
    }
    assert.equal(view.question.audio?.transcript, undefined);
    const second = advance(bank, JSON.parse(JSON.stringify(feedback))).state;
    assert.equal(second.exerciseId, assigned.questionIds[1]);
    if (skillId === 'speaking') assert.equal(answer(bank, second, null), null);
    const outcome = wrongAnswer === 'skipped' ? applyRecoveryAction(bank, second, {
      skillId, exerciseId: second.exerciseId, action: 'skip', skipReason: 'recognition',
    }, due) : answer(bank, second, wrongAnswer === null);
    const { state: complete, summary } = advance(bank, outcome.state);
    assert.equal(summary.voiceDelayedOutcome, wrongAnswer === null ? 'passed' : 'failed');
    assert.equal(summary.purpose, voiceDelayedPurpose);
    assert.equal(summary.highestSupportedLevel, null);
    assert.deepEqual(summary.attempts.map(item => item.status), ['correct', wrongAnswer ?? 'correct']);
    assert.deepEqual(summary.recommendedBlocks, []);
    assert.deepEqual(complete.evidence, []);
    assert.equal(recoveryView(bank, complete, skillId, undefined, due).result.voiceDelayedOutcome, summary.voiceDelayedOutcome);
    assert.equal(start(bank, scope, assigned, complete), null);
    assert.match(start(bank, scope, undefined, complete).state.exerciseId, /-ordinary-01$/u);
  }
});

test('Архивные голосовые редакции сохраняют продолжение без позднего резерва', () => {
  const { recoveryEditions } = loadLearningContent(resolve(import.meta.dirname, '..'));
  for (const version of ['recovery-v31', 'recovery-v47']) {
    const bank = recoveryEditions.get(version);
    for (const scope of scopes) {
      assert.deepEqual(getVoiceDelayedStatus(bank, eligibility(scope)), { status: 'locked', dueAt: null });
      const state = start(bank, scope).state;
      const reservedBank = fixture();
      const assigned = assignVoiceDelayedPair(reservedBank, eligibility(scope));
      assert.equal(start(reservedBank, scope, assigned, state), null);
      const resumed = JSON.parse(JSON.stringify(state));
      const view = recoveryView(bank, resumed, scope.skillId, undefined, due);
      assert.equal(view.question.id, state.exerciseId);
      const probe = bank.questions.get(state.exerciseId);
      const outcome = applyRecoveryAction(bank, resumed, {
        skillId: scope.skillId, exerciseId: state.exerciseId,
        ...(scope.skillId === 'listening' ? { action: 'answer', answer: probe.answers[0] } : { action: 'speak' }),
      }, due, undefined, true);
      assert.equal(outcome.state.feedback.expected, probe.answers[0]);
      assert.equal(outcome.state.evidence.length, 1);
      assert.ok(advance(bank, outcome.state));
    }
  }
  assert.ok(supportsKanaFollowUps('recovery-v47'));
  assert.ok(supportsKanaFollowUps('recovery-v48'));
});
