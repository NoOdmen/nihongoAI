import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildN5Workload } from '../lib/n5-workload.mjs';
import { recoveryKanaTopicId } from '../lib/recovery-flow.mjs';
import { recoveryPracticeKey } from '../lib/recovery-practice.mjs';

const topicId = 'meeting';
const level = {
  id: 'N5',
  topics: [{ id: topicId, title: 'Встреча', skills: [
    { id: 'grammar', title: 'Грамматика' },
    { id: 'listening', title: 'Аудирование' },
    { id: 'speaking', title: 'Речь' },
    { id: 'writing', title: 'Письмо' },
    { id: 'kanji', title: 'Кандзи' },
  ] }],
};
const audioExercise = { kind: 'choice', audio: { url: '/audio/fixture.mp3', durationMs: 2000 } };
const probes = ['grammar', 'listening', 'speaking', 'writing'].flatMap(skillId =>
  [1, 2].map(n => ({ id: skillId + '-' + n, topicId, skillId, level: 'N5',
    ...(skillId === 'listening' ? audioExercise : {}), ...(skillId === 'speaking' ? { spoken: true } : {}) })));
const blocks = new Map(['grammar', 'listening', 'speaking'].map(skillId => [
  recoveryPracticeKey(topicId, skillId), { id: 'block-' + skillId, title: 'Практика ' + skillId,
    ...(skillId === 'listening' ? { exercise: audioExercise } : {}) },
]));
const wrongAt = '2026-12-11T12:00:00.000Z';
const unmeasured = count => ({ count, samples: 0, days: 0, estimate: null });

function answer(exerciseId, status = 'correct', extra = {}) {
  return { exerciseId, status, topicId, level: 'N5', practice: false, at: wrongAt, ...extra };
}

function report(options = {}) {
  return buildN5Workload({
    level,
    questions: probes.values(),
    practice: blocks,
    getEvidence: () => ({ evidence: [], reviewedIds: [] }),
    getPractice: () => null,
    voiceAvailable: true,
    dueCards: 0,
    pace: [],
    ...options,
  });
}

const skill = (result, id) => result.topics[0].skills.find(entry => entry.id === id);

test('две старые пробы не закрывают парные формы, пауза исключает их из текущей нагрузки', () => {
  const forms = ['a', 'b'].map((id, i) => ({ ...probes[0], id, pairedProbeId: i ? 'a' : 'b' }));
  const evidence = [answer('grammar-1'), answer('grammar-2')];
  const availableAt = '2026-12-12T12:00:00.000Z';
  const snapshot = at => report({
    questions: [...probes.slice(0, 2), ...forms], now: new Date(at),
    getEvidence: () => ({ evidence, reviewedIds: [], reveals: [wrongAt] }),
    probeEligibility: (question, evidence, reveals, now) => question.pairedProbeId && reveals.includes(wrongAt) &&
      now.toISOString() < availableAt ? { eligible: false, availableAt } : { eligible: true },
  });
  const waiting = snapshot(Date.parse(availableAt) - 1);
  assert.equal(skill(waiting, 'grammar').status, 'check');
  assert.equal(skill(waiting, 'grammar').freshProbes, 0);
  assert.equal(skill(waiting, 'grammar').availableAt, availableAt);
  assert.equal(waiting.workload.checks.count, 0);
  assert.equal(snapshot(availableAt).workload.checks.count, 2);
  evidence.push(answer('a', 'correct', { bankVersion: 'recovery-v27' }));
  assert.equal(snapshot(availableAt).workload.checks.count, 1);
  evidence.push(answer('b', 'correct', { bankVersion: 'recovery-v26' }));
  assert.equal(skill(snapshot(availableAt), 'grammar').forms.correct, 1);
  evidence.push(answer('b', 'correct', { bankVersion: 'recovery-v27' }));
  assert.equal(skill(snapshot(availableAt), 'grammar').status, 'confirmed');
});

function kanaWorkload(evidence, reveals = [], reviewedIds = []) {
  const topic = { id: recoveryKanaTopicId, title: 'Кана', skills: [{ id: 'kana', title: 'Кана' }] };
  const roles = [
    { roleId: 'read', pairedProbeId: 'type' },
    { roleId: 'type', pairedProbeId: 'read' },
  ];
  const relatedProbeIds = roles.flatMap(({ roleId }) => [roleId, roleId + '-repair', roleId + '-transfer']);
  const questions = roles.flatMap(role => {
    const { roleId } = role;
    const probe = { ...role, relatedProbeIds, topicId: topic.id, level: 'N5', skillId: 'kana',
      repairProbeId: roleId + '-repair' };
    return [{ ...probe, id: roleId }, { ...probe, id: probe.repairProbeId, kanaStage: 'repair' },
      { ...probe, id: roleId + '-transfer', kanaStage: 'transfer72h' }];
  });
  const practice = new Map([[recoveryPracticeKey(topic.id, 'kana'), { id: 'kana-practice', title: 'Практика каны' }]]);
  return at => report({ level: { id: 'N5', topics: [topic] }, questions, practice, now: new Date(at),
    getEvidence: () => ({ evidence, reveals, reviewedIds }) });
}

function kanaAnswer(exerciseId, at, status = 'correct', bankVersion = 'recovery-v28') {
  return answer(exerciseId, status, { topicId: recoveryKanaTopicId, at, bankVersion });
}

test('ранний v27 не засчитывает роль после показа v26, а новая самостоятельная проба восстанавливает зачёт', () => {
  const readAt = '2026-12-11T12:00:00.000Z';
  const typeAt = '2026-12-12T12:00:00.000Z';
  const repairAt = '2026-12-13T12:00:00.000Z';
  const evidence = [kanaAnswer('read', readAt, 'correct', 'recovery-v27'), kanaAnswer('type', typeAt)];
  const legacy = { exerciseId: 'type', bankVersion: 'recovery-v26', at: '2026-12-10T12:00:00.001Z' };
  const snapshot = kanaWorkload(evidence, [legacy]);
  const before = skill(snapshot(Date.parse(repairAt) - 1), 'kana');
  assert.deepEqual(before.forms, { correct: 1, total: 2 });
  assert.equal(before.status, 'check');
  assert.equal(before.availableAt, repairAt);
  assert.equal(before.freshProbes, 0);
  const spaced = kanaWorkload(evidence, [{ ...legacy, at: '2026-12-10T12:00:00.000Z' }]);
  assert.deepEqual(skill(spaced(repairAt), 'kana').forms, { correct: 2, total: 2 });
  assert.equal(skill(snapshot(repairAt), 'kana').freshProbes, 1);
  evidence.push(kanaAnswer('read-repair', repairAt));
  const after = skill(snapshot(repairAt), 'kana');
  assert.deepEqual(after.forms, { correct: 2, total: 2 });
  assert.equal(after.status, 'check');
  assert.equal(after.transferForms, 0);
  const firstTransferAt = '2026-12-15T12:00:00.000Z';
  evidence.push(kanaAnswer('type-transfer', firstTransferAt));
  assert.equal(skill(snapshot(firstTransferAt), 'kana').transferForms, 1);
  const lastTransferAt = '2026-12-16T12:00:00.000Z';
  evidence.push(kanaAnswer('read-transfer', lastTransferAt));
  const complete = skill(snapshot(lastTransferAt), 'kana');
  assert.equal(complete.transferForms, 2);
  assert.equal(complete.status, 'confirmed');
});

test('после ошибки готовая новая проба каны заменяет практику в нагрузке', () => {
  const dueAt = '2026-12-12T12:00:00.000Z';
  const evidence = [kanaAnswer('type', '2026-12-10T12:00:00.000Z'), kanaAnswer('read', wrongAt, 'incorrect')];
  const snapshot = kanaWorkload(evidence);
  const waiting = snapshot(Date.parse(dueAt) - 1);
  assert.equal(skill(waiting, 'kana').status, 'practice');
  assert.equal(skill(waiting, 'kana').availableAt, dueAt);
  assert.equal(waiting.workload.text.count, 1);
  const ready = snapshot(dueAt);
  assert.equal(skill(ready, 'kana').status, 'recheck');
  assert.equal(ready.workload.text.count, 0);
  assert.equal(ready.workload.checks.count, 1);
  const alreadyShown = kanaWorkload(evidence, [], ['read-repair'])(dueAt);
  assert.equal(skill(alreadyShown, 'kana').status, 'practice');
  assert.equal(alreadyShown.workload.checks.count, 0);
});

test('тематические проверки видны отдельно от проверок уроков и учитываются по теме', () => {
  const lessonId = 'meeting-lesson';
  const topics = [
    { ...level.topics[0], lessonId },
    { id: 'without-lesson', title: 'Без урока', skills: [] },
    { id: 'finished', title: 'Завершённая', skills: [] },
    { id: 'locked', title: 'Ещё недоступная', skills: [] },
    { id: 'unscheduled', title: 'Без проверки', skills: [] },
  ];
  const dueAt = '2026-12-14T12:00:00.000Z';
  const schedule = (exerciseId, title, status, extra = {}) => ({ exerciseId, title, status, dueAt, ...extra });
  const topicTransfers = new Map([
    ['meeting', schedule('meeting-recovery', 'Проверка темы встречи', 'waiting', { recoveryTransfer: {} })],
    ['without-lesson', schedule('standalone-recovery', 'Проверка без урока', 'due')],
    ['finished', schedule('finished-recovery', 'Завершённая проверка', 'complete')],
    ['locked', schedule('locked-recovery', 'Недоступная проверка', 'locked')],
    [lessonId, schedule('wrong-key', 'Ключ урока вместо темы', 'waiting')],
    ['other-level', schedule('other-recovery', 'Проверка другого уровня', 'due')],
  ]);
  const result = report({
    level: { ...level, topics },
    lessonWork: {
      course: { lessons: [{ id: lessonId, title: 'Урок встречи', exercises: [{ id: 'meeting-exercise' }] }] },
      lessonRoutes: new Map(),
      progress: { solved: [], attempted: [], completed: [] },
      guidedStates: new Map(),
      transfers: new Map([[lessonId, schedule('meeting-review', 'Проверка урока', 'due')]]),
      topicTransfers,
    },
    pace: [
      { kind: 'lesson', samples: 8, days: 3, estimate: { medianMs: 2000, lowerMs: 1500, upperMs: 2500 } },
      { kind: 'topicDelayed', samples: 5, days: 4, estimate: { medianMs: 3000, lowerMs: 2500, upperMs: 4000 } },
    ],
  });
  const [linked, standalone, finished, locked, unscheduled] = result.topics;
  assert.deepEqual(linked.transfer, { id: 'meeting-review', title: 'Проверка урока', status: 'due', dueAt, mode: 'ordinary' });
  assert.deepEqual(linked.topicTransfer, { id: 'meeting-recovery', title: 'Проверка темы встречи', status: 'waiting', dueAt, mode: 'recovery' });
  assert.equal(standalone.lesson, null);
  assert.equal(standalone.transfer, null);
  assert.deepEqual(standalone.topicTransfer, { id: 'standalone-recovery', title: 'Проверка без урока', status: 'due', dueAt, mode: 'recovery' });
  assert.equal(finished.topicTransfer.status, 'complete');
  assert.equal(locked.topicTransfer.status, 'locked');
  assert.equal(unscheduled.topicTransfer, null);
  assert.deepEqual(result.workload.lessons, {
    ordinary: { count: 1, samples: 8, days: 3, estimate: { medianMs: 2000, lowerMs: 1500, upperMs: 2500 } },
    guided: { count: 0, samples: 0, days: 0, estimate: null },
    delayed: { count: 0, samples: 0, days: 0, estimate: null },
    legacyDelayed: 1,
    topicDelayed: 2,
    topicDelayedTime: { count: 2, samples: 5, days: 4, estimate: { medianMs: 6000, lowerMs: 5000, upperMs: 8000 } },
  });
});

test('первая оценка отличает ещё не проверенные пары от пробелов покрытия', () => {
  const result = report({
    questions: [...probes, { id: 'old-kanji', topicId, level: 'N4', skillId: 'kanji' }].values(),
    dueCards: 6,
  });
  assert.deepEqual(result.summary, { confirmed: 0, check: 4, practice: 0, recheck: 0, uncovered: 1 });
  assert.deepEqual(skill(result, 'grammar'), {
    id: 'grammar', title: 'Грамматика', status: 'check', freshProbes: 2,
    practice: { id: 'block-grammar', title: 'Практика grammar', mode: 'text', available: true },
  });
  assert.deepEqual(skill(result, 'kanji'), {
    id: 'kanji', title: 'Кандзи', status: 'uncovered', freshProbes: 0, practice: null,
  });
  assert.deepEqual(result.workload, {
    text: { count: 0, samples: 0, days: 0, estimate: null },
    checks: { count: 4, samples: 0, days: 0, estimate: null },
    audioChecks: unmeasured(2), audioPractice: unmeasured(0),
    audioChecksTotal: unmeasured(2), audioPracticeTotal: unmeasured(0),
    speakingChecks: unmeasured(2), speakingPractice: unmeasured(0), unavailableSpeakingChecks: 0,
    cards: { count: 6, samples: 0, days: 0, estimate: null },
    audio: 0, speaking: 0, unavailable: 0,
  });
});

test('подтверждение требует два разных актуальных независимых ответа', () => {
  const answers = [
    answer('grammar-1'), answer('grammar-1'), answer('grammar-2', 'correct', { practice: true }),
    answer('grammar-2', 'skipped'), answer('grammar-2', 'correct', { topicId: 'another-topic' }),
    answer('grammar-2', 'correct', { level: 'N4' }), answer('old-grammar'),
    answer('listening-1'),
  ];
  const getEvidence = () => ({ evidence: answers, reviewedIds: [] });
  assert.equal(skill(report({ getEvidence }), 'grammar').status, 'check');
  assert.equal(skill(report({ getEvidence }), 'grammar').freshProbes, 1);
  const exposed = report({ getEvidence: () => ({ evidence: answers, reviewedIds: ['grammar-2'] }) });
  assert.equal(skill(exposed, 'grammar').status, 'check');
  assert.equal(skill(exposed, 'grammar').freshProbes, 0);
  answers.push(answer('grammar-2'));
  assert.equal(skill(report({ getEvidence }), 'grammar').status, 'confirmed');
  assert.equal(skill(report({ getEvidence }), 'grammar').freshProbes, 0);
  answers.push(answer('grammar-1', 'incorrect'));
  assert.equal(skill(report({ getEvidence }), 'grammar').status, 'practice');
  answers.push(answer('grammar-2'));
  assert.equal(skill(report({ getEvidence }), 'grammar').status, 'check');
});

test('подходящая практика закрывает очередь ошибок и оставляет повторную проверку', () => {
  const answers = [answer('grammar-1'), answer('grammar-2', 'incorrect')];
  const getEvidence = () => ({ evidence: answers, reviewedIds: [] });
  for (const practice of [
    { status: 'incorrect', createdAt: wrongAt },
    { status: 'correct', createdAt: '2026-12-11T11:59:59.999Z' },
  ]) {
    const result = report({ getEvidence, getPractice: () => practice });
    assert.equal(skill(result, 'grammar').status, 'practice');
    assert.equal(result.workload.text.count, 1);
  }
  const result = report({ getEvidence, getPractice: () => ({ status: 'correct', createdAt: wrongAt }) });
  assert.equal(skill(result, 'grammar').status, 'recheck');
  assert.equal(result.summary.recheck, 1);
  assert.equal(result.workload.text.count, 0);
});

test('нагрузка разделяет режимы и применяет только соответствующие замеры', () => {
  const secondTopic = { id: 'arrivals', title: 'Прибытие', skills: [{ id: 'grammar', title: 'Грамматика' }] };
  const second = { id: 'arrival-1', topicId: secondTopic.id, skillId: 'grammar', level: 'N5' };
  const options = {
    level: { ...level, topics: [...level.topics, secondTopic] },
    practice: new Map([...blocks, [recoveryPracticeKey(secondTopic.id, 'grammar'), {
      id: 'block-arrival', title: 'Практика прибытия',
    }]]),
    getEvidence: skillId => ({
      evidence: [answer(skillId + '-1', 'incorrect'), answer(second.id, 'incorrect', { topicId: secondTopic.id })],
      reviewedIds: [],
    }),
    dueCards: 4,
    pace: [
      { kind: 'skillPractice', samples: 6, days: 3, estimate: { medianMs: 2000, lowerMs: 1400, upperMs: 2600 } },
      { kind: 'cards', samples: 14, days: 6, estimate: { medianMs: 1000, lowerMs: 700, upperMs: 1100 } },
      { kind: 'lesson', samples: 2, days: 1, estimate: null },
    ],
  };
  const withVoice = report({ ...options, questions: [...probes, second] });
  assert.deepEqual(withVoice.workload, {
    text: { count: 2, samples: 6, days: 3, estimate: { medianMs: 4000, lowerMs: 2800, upperMs: 5200 } },
    checks: { count: 0, samples: 0, days: 0, estimate: null },
    audioChecks: unmeasured(0), audioPractice: unmeasured(1),
    audioChecksTotal: unmeasured(0), audioPracticeTotal: unmeasured(1),
    speakingChecks: unmeasured(0), speakingPractice: unmeasured(1), unavailableSpeakingChecks: 0,
    cards: { count: 4, samples: 14, days: 6, estimate: { medianMs: 4000, lowerMs: 2800, upperMs: 4400 } },
    audio: 1, speaking: 1, unavailable: 1,
  });
  const withoutVoice = report({ ...options, questions: [...probes, second], voiceAvailable: false,
    pace: [{ kind: 'skillPractice', samples: 3, days: 2, estimate: null }] });
  assert.deepEqual(skill(withoutVoice, 'listening').practice,
    { id: 'block-listening', title: 'Практика listening', mode: 'audio', available: true });
  assert.deepEqual(skill(withoutVoice, 'speaking').practice,
    { id: 'block-speaking', title: 'Практика speaking', mode: 'speaking', available: false });
  assert.deepEqual(withoutVoice.workload, {
    text: { count: 2, samples: 3, days: 2, estimate: null },
    checks: { count: 0, samples: 0, days: 0, estimate: null },
    audioChecks: unmeasured(0), audioPractice: unmeasured(1),
    audioChecksTotal: unmeasured(0), audioPracticeTotal: unmeasured(1),
    speakingChecks: unmeasured(0), speakingPractice: unmeasured(0), unavailableSpeakingChecks: 0,
    cards: { count: 4, samples: 0, days: 0, estimate: null },
    audio: 1, speaking: 0, unavailable: 2,
  });
});

test('остаток аудирования учитывает свежие действующие пробы и применяет раздельные замеры', () => {
  const extra = (id, fields = {}) => ({ ...probes.find(probe => probe.id === 'listening-1'), id, ...fields });
  const questions = [...probes, extra('listening-3'), extra('listening-4'),
    extra('listening-old', { level: 'N4' }), extra('listening-no-audio', { audio: null }),
    extra('listening-invalid', { audio: { ...audioExercise.audio, durationMs: 0 } })];
  const pace = [
    { kind: 'listeningCheck', samples: 8, days: 4, estimate: { medianMs: 5000, lowerMs: 4000, upperMs: 6000 } },
    { kind: 'listeningPractice', samples: 5, days: 3, estimate: { medianMs: 7000, lowerMs: 6000, upperMs: 8000 } },
    { kind: 'listeningCheckTotal', samples: 5, days: 3, estimate: { medianMs: 14000, lowerMs: 12000, upperMs: 17000 } },
    { kind: 'listeningPracticeTotal', samples: 3, days: 2, estimate: null },
  ];
  const evidence = [];
  const options = { questions, pace, getEvidence: () => ({ evidence, reviewedIds: ['listening-3'] }) };
  const fresh = report(options);
  assert.equal(skill(fresh, 'listening').freshProbes, 3);
  assert.deepEqual(fresh.workload.audioChecks, {
    count: 2, samples: 8, days: 4, estimate: { medianMs: 10000, lowerMs: 8000, upperMs: 12000 },
  });
  assert.deepEqual(fresh.workload.checks, unmeasured(4));
  assert.deepEqual(fresh.workload.audioChecksTotal, {
    count: 2, samples: 5, days: 3, estimate: { medianMs: 28000, lowerMs: 24000, upperMs: 34000 },
  });

  evidence.push(answer('listening-1'));
  const oneMore = report(options);
  assert.equal(skill(oneMore, 'listening').freshProbes, 2);
  assert.equal(oneMore.workload.audioChecks.count, 1);
  assert.equal(oneMore.workload.audioChecksTotal.count, 1);
  evidence.push(answer('listening-1', 'incorrect'));
  const practice = report(options);
  assert.equal(practice.workload.audio, 1);
  assert.deepEqual(practice.workload.audioChecks, { count: 0, samples: 8, days: 4, estimate: null });
  assert.deepEqual(practice.workload.audioPractice, {
    count: 1, samples: 5, days: 3, estimate: { medianMs: 7000, lowerMs: 6000, upperMs: 8000 },
  });
  assert.deepEqual(practice.workload.audioPracticeTotal, { count: 1, samples: 3, days: 2, estimate: null });
  const recheck = report({ ...options, getPractice: () => ({ status: 'correct', createdAt: wrongAt }) });
  assert.equal(skill(recheck, 'listening').status, 'recheck');
  assert.equal(recheck.workload.audioChecks.count, 2);
  assert.equal(recheck.workload.audioPractice.count, 0);

  const exhausted = report({ ...options, getPractice: () => ({ status: 'correct', createdAt: wrongAt }),
    getEvidence: () => ({ evidence, reviewedIds: ['listening-2', 'listening-3', 'listening-4'] }) });
  assert.equal(exhausted.workload.audioChecks.count, 0);
});

test('устные пробы учитывают доступность и текущий вопрос один раз', () => {
  const questions = [...probes,
    { id: 'not-spoken', topicId, skillId: 'speaking', level: 'N5' },
    { id: 'old-spoken', topicId, skillId: 'speaking', level: 'N4', spoken: true },
  ];
  const evidence = [answer('speaking-1')];
  const options = { questions, getEvidence: () => ({ evidence, reviewedIds: ['speaking-2'], activeExerciseId: 'speaking-2' }) };
  const available = report(options);
  assert.equal(skill(available, 'speaking').freshProbes, 0);
  assert.equal(skill(available, 'speaking').activeCheck, true);
  assert.equal(skill(available, 'speaking').checkAvailable, true);
  assert.deepEqual(available.workload.speakingChecks, unmeasured(1));
  const withoutReviewedActive = report({ ...options, getEvidence: () => ({ evidence, reviewedIds: [], activeExerciseId: 'speaking-2' }) });
  assert.deepEqual(withoutReviewedActive.workload.speakingChecks, unmeasured(1));

  const unavailable = report({ ...options, voiceAvailable: false });
  assert.equal(skill(unavailable, 'speaking').checkAvailable, false);
  assert.deepEqual(unavailable.workload.speakingChecks, unmeasured(0));
  assert.equal(unavailable.workload.unavailableSpeakingChecks, 1);
  assert.equal(unavailable.workload.unavailable, 0);

  const bothFresh = report({ questions, voiceAvailable: false });
  assert.equal(bothFresh.workload.unavailableSpeakingChecks, 2);
});

test('оценка длительности реплик опирается на выборки речевых проб и практики отдельно', () => {
  const pace = [
    { kind: 'speakingCheck', samples: 5, days: 3, estimate: { medianMs: 2000, lowerMs: 1500, upperMs: 3000 } },
    { kind: 'speakingPractice', samples: 2, days: 1, estimate: null },
  ];
  const initial = report({ pace });
  assert.deepEqual(initial.workload.speakingChecks, {
    count: 2, samples: 5, days: 3, estimate: { medianMs: 4000, lowerMs: 3000, upperMs: 6000 },
  });
  assert.deepEqual(initial.workload.checks, unmeasured(4));
  const practice = report({ pace, getEvidence: () => ({ evidence: [answer('speaking-2', 'incorrect')], reviewedIds: [] }) });
  assert.equal(practice.workload.speaking, 1);
  assert.deepEqual(practice.workload.speakingPractice, { count: 1, samples: 2, days: 1, estimate: null });
  assert.equal(practice.workload.speakingChecks.count, 0);
});
