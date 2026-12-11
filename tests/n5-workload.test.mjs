import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildN5Workload } from '../lib/n5-workload.mjs';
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
const probes = ['grammar', 'listening', 'speaking', 'writing'].flatMap(skillId =>
  [1, 2].map(n => ({ id: skillId + '-' + n, topicId, skillId, level: 'N5' })));
const blocks = new Map(['grammar', 'listening', 'speaking'].map(skillId => [
  recoveryPracticeKey(topicId, skillId), { id: 'block-' + skillId, title: 'Практика ' + skillId },
]));
const wrongAt = '2026-12-11T12:00:00.000Z';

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
    cards: { count: 4, samples: 0, days: 0, estimate: null },
    audio: 1, speaking: 0, unavailable: 2,
  });
});
