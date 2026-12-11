import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadCourse } from '../lib/course.mjs';
import { buildSenseiWorkspace } from '../lib/sensei-workspace.mjs';

const course = loadCourse(fileURLToPath(new URL('../public/course.json', import.meta.url)));
const updatedAt = '2026-03-10T09:00:00.000Z';

function workspace(focus, { scene = 'any', ...overrides } = {}) {
  return buildSenseiWorkspace({
    preferences: { focus, scene, revision: 3, updatedAt },
    learningEntry: null,
    state: { completed: [], pending: [], lastLesson: null },
    course,
    studyMinutes: 20,
    foundationPending: false,
    conversations: {},
    ...overrides,
  });
}

function role(data, id) {
  return data.roles.find(item => item.id === id);
}

function suggested(data) {
  const { roleId, actionId, reason } = data.recommendation;
  assert.ok(reason);
  const action = role(data, roleId).actions.find(item => item.id === actionId);
  assert.ok(action);
  return action;
}

test('рабочее пространство содержит шесть существующих режимов и отобранные адреса', () => {
  const data = workspace('listening');
  assert.deepEqual(data.preferences, { focus: 'listening', scene: 'any', revision: 3, updatedAt });
  assert.deepEqual(data.roles.map(item => item.id), ['lesson', 'conversation', 'assessment', 'listening', 'pronunciation', 'review']);
  const actions = Object.fromEntries(data.roles.flatMap(item => item.actions.map(({ id, href }) => [id, href])));
  assert.deepEqual(actions, {
    foundations: '#/foundations',
    today: '#/today',
    standard: '#/lesson/cafe-order?conversation=1',
    free: '#/lesson/cafe-order?conversation=free',
    meeting: '#/lesson/meeting-plans?conversation=meeting',
    'check-cafe': '#/lesson/cafe-order?conversation=check-cafe',
    'check-meeting': '#/lesson/meeting-plans?conversation=check-meeting',
    'listening-check': '#/recovery/listening',
    'cafe-listening': '#/lesson/cafe-order?dialogue=1',
    colloquial: '#/lesson/cafe-order?dialogue=1&listen=colloquial',
    noise: '#/lesson/cafe-order?dialogue=1&listen=noise',
    dictation: '#/lesson/cafe-order?dialogue=1&listen=dictation',
    comprehension: '#/lesson/cafe-order?dialogue=1&listen=comprehension',
    retell: '#/lesson/cafe-order?dialogue=1&listen=retell',
    phonetics: '#/phonetics',
    'repair-errors': '#/sensei/review',
    repeat: '#/review',
  });
  assert.equal(suggested(data).id, 'listening-check');
  assert.match(data.recommendation.reason, /диагностические.*на слух/u);
  assert.equal(suggested(workspace('pronunciation')).id, 'phonetics');
  const review = workspace('review');
  assert.equal(suggested(review).status, 'ready');
  assert.equal(suggested(review).id, 'repeat');
  assert.match(review.recommendation.reason, /доступные повторения/u);
});

test('учебный маршрут использует только существующие кана, сохранённый урок и план', () => {
  const state = { completed: ['cafe-order', 'retired-lesson'], pending: ['question-1', 'question-1', 'question-2'],
    lastLesson: 'cafe-order', guide: {
      introductions: { step: 'intro' },
      'meeting-plans': { step: 'kanji', completedAt: null },
    } };
  const learningEntry = { path: 'returning', previousLevel: 'N3' };
  const returning = workspace('lesson', { state, learningEntry, foundationPending: true });
  assert.deepEqual(returning.profile, { learningPath: 'returning', previousLevel: 'N3', minutes: 20,
    completedLessons: 1, totalLessons: course.lessons.length, pendingErrors: 2 });
  assert.equal(suggested(returning).href, '#/lesson/meeting-plans');
  assert.equal(suggested(returning).status, 'active');
  assert.match(returning.recommendation.reason, /незавершённый урок/u);
  const beginner = workspace('lesson', { state, learningEntry: { path: 'beginner', previousLevel: null }, foundationPending: true });
  assert.equal(suggested(beginner).href, '#/foundations');
  assert.match(beginner.recommendation.reason, /остались задания по кане/u);
  assert.equal(suggested(workspace('lesson', { state: { ...state, guide: null, lastLesson: 'retired-lesson' } })).id, 'today');
  assert.equal(suggested(workspace('review', { state })).id, 'repeat');
  assert.match(workspace('review', { state }).recommendation.reason, /задания с ошибками/u);
});

test('предпочтение выбирает сцену и возобновление без смешивания курсоров', () => {
  const conversations = Object.freeze({
    standard: Object.freeze({ id: 'secret-standard', status: 'completed', stepIndex: 3 }),
    free: Object.freeze({ id: 'secret-free', status: 'active', stepIndex: 2 }),
    meeting: null,
    'check-cafe': Object.freeze({ id: 'secret-check-cafe', status: 'active', stepIndex: 1, draft: 'private draft',
      audio: 'private audio', outcome: 'private assessment outcome' }),
    'check-meeting': Object.freeze({ id: 'secret-check-meeting', status: 'completed', stepIndex: 3 }),
  });
  const any = workspace('conversation', { conversations });
  const meeting = workspace('conversation', { conversations, scene: 'meeting' });
  const cafeCheck = workspace('assessment', { conversations, scene: 'cafe' });
  const meetingCheck = workspace('assessment', { conversations, scene: 'meeting' });
  assert.deepEqual(role(any, 'conversation').actions.map(({ id, status }) => [id, status]),
    [['standard', 'completed'], ['free', 'active'], ['meeting', 'ready']]);
  assert.deepEqual(role(any, 'assessment').actions.map(({ id, status }) => [id, status]),
    [['check-cafe', 'active'], ['check-meeting', 'completed']]);
  assert.equal(suggested(any).id, 'free');
  assert.match(suggested(any).label, /^Продолжить/u);
  assert.match(any.recommendation.reason, /незавершённая сессия/u);
  assert.equal(suggested(meeting).id, 'meeting');
  assert.equal(suggested(cafeCheck).id, 'check-cafe');
  assert.equal(suggested(meetingCheck).id, 'check-meeting');
  assert.deepEqual(meetingCheck.roles, cafeCheck.roles);
  assert.deepEqual(workspace('conversation', { conversations }), any);
  for (const data of [any, meeting, cafeCheck, meetingCheck]) {
    assert.doesNotMatch(JSON.stringify(data), /secret-|private |stepIndex|outcome/u);
  }
});

test('рабочее пространство возвращает своё состояние после смены роли и не раскрывает поля входа', () => {
  const state = Object.freeze({ completed: Object.freeze([]), pending: Object.freeze([]), lastLesson: 'meeting-plans' });
  const preferences = Object.freeze({ focus: 'lesson', scene: 'any', revision: 4, updatedAt, secret: 'не копировать' });
  const before = workspace('lesson', { preferences, state });
  const after = workspace('assessment', { preferences: { focus: 'assessment', scene: 'meeting', revision: 5, updatedAt }, state });
  assert.equal(suggested(before).id, 'current-lesson');
  assert.equal(suggested(after).id, 'check-meeting');
  assert.equal(Object.hasOwn(before.preferences, 'secret'), false);
  assert.deepEqual(before.roles, after.roles);
  assert.equal(before.preferences.revision, 4);
  assert.equal(after.preferences.revision, 5);
  assert.deepEqual(workspace('lesson', { preferences, state }), before);
});
