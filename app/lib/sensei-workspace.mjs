import { defaultStudyMinutes, studyDurations } from './study-plan.mjs';

const cafeLesson = '#/lesson/cafe-order';
const meetingLesson = '#/lesson/meeting-plans';
const sceneActions = [
  { role: 'conversation', id: 'standard', scene: 'cafe', href: cafeLesson + '?conversation=1',
    ready: 'Заказать чай с собой', resume: 'Продолжить заказ чая', repeat: 'Повторить заказ чая' },
  { role: 'conversation', id: 'free', scene: 'cafe', href: cafeLesson + '?conversation=free',
    ready: 'Свободный заказ в кафе', resume: 'Продолжить свободный заказ', repeat: 'Повторить свободный заказ' },
  { role: 'conversation', id: 'meeting', scene: 'meeting', href: meetingLesson + '?conversation=meeting',
    ready: 'Встреча у станции', resume: 'Продолжить встречу', repeat: 'Повторить встречу' },
  { role: 'assessment', id: 'check-cafe', scene: 'cafe', href: cafeLesson + '?conversation=check-cafe',
    ready: 'Проверка общения в кафе', resume: 'Продолжить проверку в кафе', repeat: 'Повторить проверку в кафе' },
  { role: 'assessment', id: 'check-meeting', scene: 'meeting', href: meetingLesson + '?conversation=check-meeting',
    ready: 'Проверка общения у станции', resume: 'Продолжить проверку у станции', repeat: 'Повторить проверку у станции' },
];
const previousLevels = new Set(['unknown', 'N5', 'N4', 'N3', 'N2', 'N1']);
const scenePreferences = new Set(['any', 'cafe', 'meeting']);

function action(id, href, label, status = 'ready') {
  return { id, href, label, status };
}

function conversationAction(definition, cursor) {
  const { id, href, ready, resume, repeat } = definition;
  if (cursor?.status === 'active') return action(id, href, resume, 'active');
  if (cursor?.status === 'completed') return action(id, href, repeat, 'completed');
  return action(id, href, ready);
}

function recommendScene(role, scene) {
  const preferredIds = new Set(sceneActions.filter(item => scene === 'any' || item.scene === scene).map(item => item.id));
  const candidates = role.actions.filter(item => preferredIds.has(item.id));
  const selected = candidates.find(item => item.status === 'active') ??
    candidates.find(item => item.status === 'ready') ?? candidates[0];
  if (selected.status === 'active') {
    return { roleId: role.id, actionId: selected.id, reason: 'Здесь сохранилась незавершённая сессия.' };
  }
  const reason = role.id === 'assessment'
    ? 'Вы выбрали проверку общения без подсказок.'
    : 'Вы выбрали практику общения с Sensei.';
  return { roleId: role.id, actionId: selected.id, reason };
}

export function buildSenseiWorkspace({ preferences, learningEntry, state, course, studyMinutes, foundationPending,
  conversations = {}, repairPending = false }) {
  const { lessons } = course;
  const completed = new Set(state.completed);
  const savedLesson = lessons.find(lesson => lesson.id === state.lastLesson && !completed.has(lesson.id)) ??
    lessons.find(({ id }) => {
      const guide = state.guide?.[id];
      return !completed.has(id) && guide?.step && guide.step !== 'intro' && !guide.completedAt;
    });
  const learningPath = ['beginner', 'returning'].includes(learningEntry?.path) ? learningEntry.path : null;
  const previousLevel = learningPath === 'returning' && previousLevels.has(learningEntry.previousLevel)
    ? learningEntry.previousLevel : null;
  const profile = {
    learningPath, previousLevel,
    minutes: studyDurations.includes(studyMinutes) ? studyMinutes : defaultStudyMinutes,
    completedLessons: lessons.filter(lesson => completed.has(lesson.id)).length,
    totalLessons: lessons.length,
    pendingErrors: new Set(state.pending).size,
  };
  const roles = [
    { id: 'lesson', actions: [
      action('foundations', '#/foundations', 'Кана и первые фразы',
        learningPath === 'beginner' && foundationPending === false ? 'completed' : 'ready'),
      ...(savedLesson ? [action('current-lesson', '#/lesson/' + encodeURIComponent(savedLesson.id),
        'Продолжить урок «' + savedLesson.title + '»', 'active')] : []),
      action('today', '#/today', 'Открыть план на сегодня'),
    ] },
    ...['conversation', 'assessment'].map(id => ({
      id, actions: sceneActions.filter(item => item.role === id).map(item => conversationAction(item, conversations[item.id])),
    })),
    { id: 'listening', actions: [
      action('listening-check', '#/recovery/listening', 'Диагностика аудирования'),
      action('cafe-listening', cafeLesson + '?dialogue=1', 'Аудирование в диалоге кафе'),
      action('colloquial', cafeLesson + '?dialogue=1&listen=colloquial', 'Разговорные сокращения'),
      action('noise', cafeLesson + '?dialogue=1&listen=noise', 'С фоновым шумом'),
      action('dictation', cafeLesson + '?dialogue=1&listen=dictation', 'Диктант по-японски'),
      action('comprehension', cafeLesson + '?dialogue=1&listen=comprehension', 'Ответить своими словами'),
      action('retell', cafeLesson + '?dialogue=1&listen=retell', 'Краткий пересказ'),
    ] },
    { id: 'pronunciation', actions: [action('phonetics', '#/phonetics', 'Практика произношения')] },
    { id: 'review', actions: [action('repair-errors', '#/sensei/review', 'Разобрать ошибки с Sensei'),
      action('repeat', '#/review', 'Открыть повторения')] },
  ];
  const selectedRole = roles.find(role => role.id === preferences?.focus) ?? roles[0];
  const focus = selectedRole.id;
  const scene = scenePreferences.has(preferences?.scene) ? preferences.scene : 'any';
  return {
    preferences: { focus, scene, revision: preferences?.revision ?? 0, updatedAt: preferences?.updatedAt ?? null },
    profile, roles,
    recommendation: recommend(selectedRole, scene, { profile, savedLesson, foundationPending, repairPending }),
  };
}

function recommend(role, scene, { profile, savedLesson, foundationPending, repairPending }) {
  switch (role.id) {
    case 'conversation':
    case 'assessment':
      return recommendScene(role, scene);
    case 'lesson':
      if (profile.learningPath === 'beginner' && foundationPending) return { roleId: role.id, actionId: 'foundations',
        reason: 'Вы выбрали маршрут для начинающих. Ещё остались задания по кане и первым фразам.' };
      if (savedLesson) return { roleId: role.id, actionId: 'current-lesson', reason: 'У вас есть незавершённый урок.' };
      return { roleId: role.id, actionId: 'today', reason: 'На экране «Сегодня» собран ваш план занятий.' };
    case 'listening':
      return { roleId: role.id, actionId: 'listening-check', reason: 'Здесь собраны доступные диагностические задания на понимание речи на слух.' };
    case 'pronunciation':
      return { roleId: role.id, actionId: 'phonetics', reason: 'Здесь можно слушать образцы и практиковать произношение.' };
    case 'review':
      if (repairPending) return { roleId: role.id, actionId: 'repair-errors',
        reason: 'Есть ошибки из уроков. Можно разобрать их с Sensei и повторить ответ.' };
      return { roleId: role.id, actionId: 'repeat', reason: profile.pendingErrors
        ? 'В очереди повторения остались задания с ошибками.'
        : 'Откройте очередь, чтобы посмотреть доступные повторения.' };
  }
}
