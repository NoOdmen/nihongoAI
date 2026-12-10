export const studyDurations = Object.freeze([10, 20, 30, 60, 90, 120]);
export const defaultStudyMinutes = 60;

const minutesPerQuestion = 2;
const minutesPerCard = 1;

function lessonChoices(course, state, diagnosisComplete) {
  const completed = new Set(state.completed);
  const unfinished = course.lessons.filter(lesson => !completed.has(lesson.id));
  const attempted = new Set(state.attempted);
  const started = unfinished.find(lesson => lesson.id === state.lastLesson) ??
    unfinished.find(lesson => lesson.exercises.some(exercise => attempted.has(exercise.id)));
  const nextLesson = lesson => ({ lesson, reason: 'Это следующая незавершённая тема маршрута.' });

  if (started) {
    return [
      { lesson: started, reason: 'Вы уже начали этот урок. Продолжите с оставшихся упражнений.' },
      ...unfinished.filter(lesson => lesson !== started).map(nextLesson),
    ];
  }
  if (state.lastLesson || attempted.size || !diagnosisComplete) return unfinished.map(nextLesson);

  const gap = course.diagnostic.findIndex(question => state.diagnostics[question.id] === false);
  if (gap === -1) {
    return [{ lesson: course.lessons.at(-1), reason: 'Все ответы в диагностике верны. Проверьте знания в финальной сцене.' }];
  }
  return course.lessons.slice(gap).map((lesson, index) => index === 0
    ? { lesson, reason: 'Диагностика выявила первый пробел в этой теме.' }
    : nextLesson(lesson));
}

function cardReason(dueCards, limit) {
  if (!dueCards) return 'Изучите новые карточки по пройденным упражнениям.';
  if (limit <= dueCards) return 'Повторите карточки с наступившим сроком.';
  return 'Повторите карточки с наступившим сроком и изучите новые.';
}

export function buildStudyPlan({ course, state, memory, minutes = defaultStudyMinutes }) {
  if (!studyDurations.includes(minutes)) minutes = defaultStudyMinutes;
  const steps = [];
  let remainingMinutes = minutes;
  const summary = memory?.summary;
  const deferred = { errors: state.pending.length, cards: (summary?.due ?? 0) + (summary?.new ?? 0) };

  function addStep(step) {
    steps.push(step);
    remainingMinutes -= step.minutes;
  }

  const unanswered = course.diagnostic.filter(question => !Object.hasOwn(state.diagnostics, question.id)).length;
  if (unanswered && !state.lastLesson && state.attempted.length === 0) {
    addStep({
      kind: 'diagnostic',
      minutes: Math.min(unanswered * minutesPerQuestion, remainingMinutes),
      title: 'Входная диагностика',
      reason: 'Ответьте на оставшиеся вопросы. После диагностики план пересчитается по вашим ответам.',
    });
  } else {
    const lessons = lessonChoices(course, state, unanswered === 0);
    const firstLesson = lessons.find(({ lesson }) => lesson.minutes <= remainingMinutes);
    const reservedMinutes = firstLesson?.lesson.minutes ?? 0;

    for (const { kind, cost, title } of [
      { kind: 'errors', cost: minutesPerQuestion, title: 'Разбор ошибок' },
      { kind: 'cards', cost: minutesPerCard, title: 'Карточки' },
    ]) {
      const limit = Math.min(deferred[kind], Math.floor((remainingMinutes - reservedMinutes) / cost));
      if (!limit) continue;
      const reason = kind === 'errors'
        ? 'Повторите задания, в которых пока остались ошибки.'
        : cardReason(summary.due, limit);
      addStep({ kind, minutes: limit * cost, title, reason, limit });
      deferred[kind] -= limit;
    }

    for (const { lesson, reason } of lessons) {
      if (lesson.minutes > remainingMinutes) continue;
      addStep({ kind: 'lesson', minutes: lesson.minutes, title: lesson.title, reason, lessonId: lesson.id });
    }
  }

  return {
    version: 1,
    minutes,
    usedMinutes: minutes - remainingMinutes,
    remainingMinutes,
    steps,
    deferred,
    nextDueAt: summary?.nextDueAt ?? null,
  };
}
