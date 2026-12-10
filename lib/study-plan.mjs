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

export function buildStudyPlan({ course, state, memory, minutes = defaultStudyMinutes,
  mode, transfers, beginnerFoundations = 0 }) {
  if (!studyDurations.includes(minutes)) minutes = defaultStudyMinutes;
  const steps = [];
  let remainingMinutes = minutes;
  const summary = memory?.summary;
  const today = mode === 'today';
  const deferred = { errors: state.pending.length, cards: (summary?.due ?? 0) + (today ? 0 : (summary?.new ?? 0)) };
  const due = transfers?.filter(item => item.status === 'due').length ?? 0;
  const nextTransferAt = transfers?.filter(item => item.status === 'waiting').map(item => item.dueAt).sort()[0] ?? null;
  let nextLesson;

  function addStep(step) {
    steps.push(step);
    remainingMinutes -= step.minutes;
  }

  const unanswered = course.diagnostic.filter(question => !Object.hasOwn(state.diagnostics, question.id)).length;
  const beforeFirstLesson = !state.lastLesson && state.attempted.length === 0;
  const beginWithFoundations = today && beginnerFoundations > 0 && beforeFirstLesson;
  const needsDiagnosis = unanswered > 0 && beforeFirstLesson && !beginWithFoundations;
  const diagnosticStep = () => ({
    kind: 'diagnostic',
    minutes: Math.min(unanswered * minutesPerQuestion, remainingMinutes),
    title: 'Входная диагностика',
    reason: 'Ответьте на оставшиеся вопросы. После диагностики план пересчитается по вашим ответам.',
  });
  if (needsDiagnosis && !today) {
    addStep(diagnosticStep());
  } else {
    const lessons = lessonChoices(course, state, unanswered === 0);
    const firstLesson = lessons.find(({ lesson }) => lesson.minutes <= remainingMinutes);
    const reservedMinutes = today ? 0 : firstLesson?.lesson.minutes ?? 0;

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

    if (due) {
      const limit = Math.min(due, Math.floor((remainingMinutes - reservedMinutes) / minutesPerQuestion));
      if (limit > 0) {
        addStep({ kind: 'transfers', minutes: limit * minutesPerQuestion, title: 'Отложенная проверка',
          reason: 'Примените знакомую конструкцию в новой ситуации.', limit });
      }
      deferred.transfers = due - limit;
    }

    if (needsDiagnosis) {
      if (remainingMinutes >= minutesPerQuestion) addStep(diagnosticStep());
    } else if (beginWithFoundations) {
      if (remainingMinutes >= minutesPerQuestion) {
        addStep({ kind: 'foundations', minutes: Math.min(6, beginnerFoundations * minutesPerQuestion, remainingMinutes),
          title: 'Кана и первые фразы', reason: 'Начните со знаков каны и коротких фраз для знакомства.' });
      }
    } else {
      for (const { lesson, reason } of lessons) {
        if (lesson.minutes > remainingMinutes) continue;
        addStep({ kind: 'lesson', minutes: lesson.minutes, title: lesson.title, reason, lessonId: lesson.id });
      }
    }
    if (today && lessons.length && !steps.some(step => ['lesson', 'foundations', 'diagnostic'].includes(step.kind))) {
      const { id, title } = lessons[0].lesson;
      nextLesson = { id, title };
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
    ...(due || nextTransferAt ? { transfers: { due, nextDueAt: nextTransferAt } } : {}),
    ...(nextLesson ? { nextLesson } : {}),
  };
}
