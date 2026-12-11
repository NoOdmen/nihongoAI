import assert from 'node:assert/strict';
import test from 'node:test';
import { buildN5Workload } from '../lib/n5-workload.mjs';

const ordinaryId = 'cafe';
const guidedId = 'meeting';
const level = { id: 'N5', topics: [
  { id: 'cafe-topic', title: 'Кафе', lessonId: ordinaryId, skills: [] },
  { id: 'meeting-topic', title: 'Встреча', lessonId: guidedId, skills: [] },
  { id: 'unlinked', title: 'Тема без урока', lessonId: null, skills: [] },
] };
const lesson = (id, length) => ({ id, title: 'Урок ' + id,
  exercises: Array.from({ length }, (_, i) => ({ id: id + '-' + i })) });
const course = { lessons: [lesson(ordinaryId, 3), lesson(guidedId, 2), lesson('unrelated', 5)] };
const checks = length => ({ checks: Array.from({ length }, (_, i) => ({ id: String(i) })) });
const lessonRoutes = new Map([[guidedId, { words: checks(2), kanji: checks(3), grammar: checks(2) }]]);
const schedule = (lessonId, status, lessonRoute = false) => ({
  lessonId, exerciseId: lessonId + '-transfer', title: 'Проверка ' + lessonId,
  status, dueAt: status === 'locked' ? null : '2026-12-11T12:00:00.000Z', ...(lessonRoute ? { lessonRoute } : {}),
});
const measured = kind => ({
  kind, samples: 7, days: 4, estimate: { medianMs: 2000, lowerMs: 1500, upperMs: 2500 },
});

function report(options = {}, pace = [], topics = level.topics) {
  return buildN5Workload({
    level: { ...level, topics }, questions: [], practice: new Map(), dueCards: 0, pace,
    lessonWork: {
      course, lessonRoutes, progress: { solved: [], attempted: [], completed: [], lastLesson: null },
      guidedStates: new Map(), transfers: new Map(), ...options,
    },
  });
}

test('карта N5 показывает только связанные уроки и считает оставшиеся обычные задания без повторов', () => {
  const duplicate = { ...level.topics[0], id: 'also-cafe' };
  const result = report({
    progress: { solved: ['cafe-0'], attempted: ['cafe-0', 'cafe-1'], completed: [], lastLesson: ordinaryId },
    transfers: new Map([['unrelated', schedule('unrelated', 'due')]]),
  }, [measured('lesson'), measured('guided')], [...level.topics, duplicate]);
  assert.deepEqual(result.topics[0].lesson,
    { id: ordinaryId, title: 'Урок cafe', mode: 'ordinary', status: 'started', remainingAnswers: 2 });
  assert.deepEqual(result.topics[1].lesson,
    { id: guidedId, title: 'Урок meeting', mode: 'guided', status: 'new', remainingAnswers: 8 });
  assert.equal(result.topics[2].lesson, null);
  assert.equal(result.topics[2].transfer, null);
  assert.equal(result.topics[3].lesson.id, ordinaryId);
  assert.deepEqual(result.workload.lessons, {
    ordinary: { count: 2, samples: 7, days: 4, estimate: { medianMs: 4000, lowerMs: 3000, upperMs: 5000 } },
    guided: { count: 8, samples: 7, days: 4, estimate: { medianMs: 16000, lowerMs: 12000, upperMs: 20000 } },
    delayed: { count: 0, samples: 0, days: 0, estimate: null },
    legacyDelayed: 0,
    topicDelayed: 0,
    topicDelayedTime: { count: 0, samples: 0, days: 0, estimate: null },
  });
});

test('пошаговый урок считает только оставшиеся ответы, сохраняя один для незаконченного закрепления', () => {
  for (const [step, index, feedback, remaining] of [
    ['words', 0, null, 8],
    ['words-check', 1, { status: 'incorrect' }, 6],
    ['kanji-check', 1, null, 5],
    ['grammar', 0, null, 3],
    ['grammar-check', 0, { status: 'correct' }, 2],
    ['reinforcement', 0, { status: 'incorrect' }, 1],
    ['complete', 0, { status: 'independent' }, 0],
  ]) {
    const result = report({ guidedStates: new Map([[guidedId, { step, index, feedback }]]) });
    const item = result.topics[1].lesson;
    assert.equal(item.mode, 'guided', step);
    assert.equal(item.status, step === 'complete' ? 'complete' : 'started');
    assert.equal(item.remainingAnswers, remaining, step);
  }
});

test('сохраняется начатая классика, а реально начатый маршрут имеет приоритет над классическим завершением', () => {
  const inProgress = { solved: ['meeting-0'], attempted: ['meeting-0'], completed: [], lastLesson: guidedId };
  const legacy = report({ progress: inProgress, guidedStates: new Map([[guidedId, { step: 'intro' }]]) });
  assert.equal(legacy.topics[1].lesson.mode, 'ordinary');
  assert.equal(legacy.topics[1].lesson.remainingAnswers, 1);
  const progress = { ...inProgress, solved: ['meeting-0', 'meeting-1'], completed: [guidedId] };
  const completed = report({ progress });
  assert.deepEqual(completed.topics[1].lesson,
    { id: guidedId, title: 'Урок meeting', mode: 'ordinary', status: 'complete', remainingAnswers: 0 });
  const guided = report({ progress, guidedStates: new Map([[guidedId, { step: 'reinforcement', index: 0 }]]) });
  assert.deepEqual(guided.topics[1].lesson,
    { id: guidedId, title: 'Урок meeting', mode: 'guided', status: 'started', remainingAnswers: 1 });
});

test('нагрузка отсрочки использует расписание, раздельные замеры и только связанные проверки', () => {
  const current = new Map([
    [guidedId, schedule(guidedId, 'waiting', true)],
    [ordinaryId, schedule(ordinaryId, 'due')],
  ]);
  const first = report({ transfers: current }, [measured('delayed')]);
  assert.deepEqual(first.topics[1].transfer, {
    id: 'meeting-transfer', title: 'Проверка meeting', mode: 'guided', status: 'waiting',
    dueAt: '2026-12-11T12:00:00.000Z',
  });
  assert.deepEqual(first.workload.lessons.delayed,
    { count: 1, samples: 7, days: 4, estimate: { medianMs: 2000, lowerMs: 1500, upperMs: 2500 } });
  assert.equal(first.workload.lessons.legacyDelayed, 1);
  current.set(guidedId, schedule(guidedId, 'complete', true));
  current.set(ordinaryId, schedule(ordinaryId, 'locked'));
  const second = report({ transfers: current }, [measured('delayed')]);
  assert.equal(second.topics[0].transfer.status, 'locked');
  assert.equal(second.topics[0].transfer.dueAt, null);
  assert.equal(second.topics[1].transfer.status, 'complete');
  assert.deepEqual(second.workload.lessons.delayed, { count: 0, samples: 7, days: 4, estimate: null });
  assert.equal(second.workload.lessons.legacyDelayed, 0);
});
