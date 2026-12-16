export const studyDurations = Object.freeze([10, 20, 30, 60, 90, 120]);
export const senseiSessionDurations = Object.freeze([5, ...studyDurations]);
export const defaultStudyMinutes = 60;

const minutesPerQuestion = 2;
const minutesPerCard = 1;
const voluntaryBatch = 3;

function lessonChoices(course, state, diagnosisComplete) {
  const completed = new Set(state.completed);
  const unfinished = course.lessons.filter(lesson => !completed.has(lesson.id));
  const attempted = new Set(state.attempted);
  const started = unfinished.find(lesson => lesson.id === state.lastLesson) ??
    unfinished.find(lesson => lesson.exercises.some(exercise => attempted.has(exercise.id)));
  const nextLesson = lesson => ({ lesson, reason: 'Это следующая незавершённая тема маршрута.' });

  if (started) {
    return [
      { lesson: started, resume: true, reason: 'Продолжите с сохранённого шага урока.' },
      ...unfinished.filter(lesson => lesson !== started).map(nextLesson),
    ];
  }
  if (state.lastLesson || attempted.size || !diagnosisComplete) return unfinished.map(nextLesson);

  const gap = course.diagnostic.findIndex(question => state.diagnostics[question.id] === false);
  if (gap === -1) {
    const final = course.lessons.at(-1);
    return completed.has(final.id) ? unfinished.map(nextLesson)
      : [{ lesson: final, reason: 'Все ответы в диагностике верны. Проверьте знания в финальной сцене.' }];
  }
  const available = course.lessons.slice(gap).filter(lesson => !completed.has(lesson.id));
  if (!available.length) return unfinished.map(nextLesson);
  return available.map(lesson => lesson === course.lessons[gap]
    ? { lesson, reason: 'Диагностика выявила первый пробел в этой теме.' }
    : nextLesson(lesson));
}

function cardReason(dueCards, limit) {
  if (!dueCards) return 'Изучите новые карточки по пройденным упражнениям.';
  if (limit <= dueCards) return 'Повторите карточки с наступившим сроком.';
  return 'Повторите карточки с наступившим сроком и изучите новые.';
}

function remainingExercise(lesson, state, guidedLessonIds) {
  if (guidedLessonIds.includes(lesson.id)) return undefined;
  const started = state.lastLesson === lesson.id ||
    lesson.exercises.some(exercise => state.attempted.includes(exercise.id));
  if (!started) return undefined;
  const excluded = new Set([...state.solved, ...state.pending]);
  return lesson.exercises.find(exercise => !excluded.has(exercise.id));
}

export function buildStudyPlan({ course, state, memory, minutes,
  mode, transfers, beginnerFoundations = 0, guidedLessonIds = [], recoveryStep, entryNotice,
  automaticCourse = false, reviewOnly = false }) {
  const session = mode === 'session';
  const prioritizeReview = mode === 'today' || session;
  const reachedCourseEnd = recoveryStep?.atCourseEnd === true ||
    ['course-end', 'course-follow-up'].includes(entryNotice?.kind);
  const optionalPractice = recoveryStep?.action === 'variation' ? recoveryStep : null;
  if (optionalPractice) recoveryStep = undefined;
  const activeLesson = state.lastLesson && !state.completed.includes(state.lastLesson);
  const nextRecoveryStep = recoveryStep && (!activeLesson || automaticCourse || recoveryStep.action === 'resume' || recoveryStep.selected)
    ? recoveryStep : undefined;
  const protectedRecovery = nextRecoveryStep?.selected || nextRecoveryStep?.purpose === 'n4-entry' || nextRecoveryStep?.kind === 'course-final' ||
    nextRecoveryStep?.kind === 'recovery-practice' &&
    (nextRecoveryStep.action === 'course' || nextRecoveryStep.action === 'resume');
  if (session) {
    if (!Number.isInteger(minutes) || minutes < 0 || minutes > senseiSessionDurations.at(-1)) minutes = 0;
  } else if (!studyDurations.includes(minutes)) {
    minutes = defaultStudyMinutes;
  }
  const steps = [];
  let remainingMinutes = minutes;
  const summary = memory?.summary;
  const deferred = { errors: state.pending.length, cards: (summary?.due ?? 0) + (prioritizeReview ? 0 : (summary?.new ?? 0)) };
  const due = transfers?.filter(item => item.status === 'due').length ?? 0;
  const nextTransferAt = transfers?.filter(item => item.status === 'waiting').map(item => item.dueAt).sort()[0] ?? null;
  const review = { errors: state.pending.length, cards: summary?.due ?? 0, transfers: due };
  const reviewMinutes = review.errors * minutesPerQuestion + review.cards;
  const heavyQueue = reviewMinutes >= Math.max(20, minutes * 1.5);
  let nextLesson;
  let nextRecovery = nextRecoveryStep ? undefined : recoveryStep;

  function addStep(step) {
    steps.push(step);
    remainingMinutes -= step.minutes;
  }

  function addTransfers(limit) {
    if (limit > 0) {
      addStep({ kind: 'transfers', minutes: limit * minutesPerQuestion, title: 'Отложенная проверка',
        reason: 'Примените знакомую конструкцию в новой ситуации.', limit });
    }
    deferred.transfers = due - limit;
  }

  const unanswered = course.diagnostic.filter(question => !Object.hasOwn(state.diagnostics, question.id)).length;
  const beforeFirstLesson = !state.lastLesson && state.attempted.length === 0;
  const beginWithFoundations = beginnerFoundations > 0 && beforeFirstLesson;
  const needsDiagnosis = unanswered > 0 && beforeFirstLesson && !beginWithFoundations && !nextRecoveryStep &&
    !entryNotice && !automaticCourse;
  const diagnosticStep = limit => ({
    kind: 'diagnostic',
    minutes: limit === undefined ? Math.min(unanswered * minutesPerQuestion, remainingMinutes) : limit * minutesPerQuestion,
    title: 'Входная диагностика',
    reason: 'Ответьте на оставшиеся вопросы. После диагностики план пересчитается по вашим ответам.',
    ...(limit === undefined ? {} : { limit }),
  });
  if (needsDiagnosis && !prioritizeReview) {
    addStep(diagnosticStep());
  } else {
    const lessons = reviewOnly || nextRecoveryStep || beginWithFoundations || entryNotice || automaticCourse
      ? [] : lessonChoices(course, state, unanswered === 0);
    const lessonMinutes = lessons.find(({ lesson }) => lesson.minutes <= minutes)?.lesson.minutes ?? 0;
    const shortLessonMinutes = session && lessons[0] && remainingExercise(lessons[0].lesson, state, guidedLessonIds)
      ? minutesPerQuestion : 0;
    const practiceMinutes = nextRecoveryStep || beginWithFoundations || needsDiagnosis
      ? minutesPerQuestion : lessonMinutes || shortLessonMinutes;
    // Work on a repeated error before repeating the original prompt. Its ordinary
    // review stays in the queue until the learner actually answers it.
    const contrast = !reviewOnly && nextRecoveryStep?.kind === 'particle-practice';
    if (contrast && remainingMinutes >= minutesPerQuestion) {
      addStep({ ...nextRecoveryStep, minutes: minutesPerQuestion });
    } else if (contrast) nextRecovery = nextRecoveryStep;
    const balanceQueue = prioritizeReview && heavyQueue;
    const protectedPractice = balanceQueue && !reviewOnly && !contrast ? practiceMinutes : 0;
    if (reachedCourseEnd && due) addTransfers(Math.min(due, Math.floor(remainingMinutes / minutesPerQuestion)));
    const reservedMinutes = reachedCourseEnd ? Math.min(remainingMinutes, nextRecoveryStep ? minutesPerQuestion : 0) : prioritizeReview
      ? balanceQueue ? Math.min(remainingMinutes, protectedPractice + (due ? minutesPerQuestion : 0)) : 0
      : protectedRecovery ? minutesPerQuestion : lessonMinutes;

    for (const { kind, cost, title } of [
      { kind: 'errors', cost: minutesPerQuestion, title: 'Разбор ошибок' },
      { kind: 'cards', cost: minutesPerCard, title: 'Карточки' },
    ]) {
      const limit = Math.min(deferred[kind], Math.floor((remainingMinutes - reservedMinutes) / cost));
      if (!limit) continue;
      const reason = kind === 'errors'
        ? 'Повторите задания, в которых пока остались ошибки.'
        : cardReason(summary.due, limit);
      addStep({ kind, minutes: limit * cost, title, reason, limit,
        ...(kind === 'cards' && prioritizeReview ? { dueOnly: true } : {}) });
      deferred[kind] -= limit;
    }

    if (due && !reachedCourseEnd) {
      const afterTransfer = balanceQueue ? Math.min(protectedPractice, Math.max(0, reservedMinutes - minutesPerQuestion)) : reservedMinutes;
      addTransfers(Math.min(balanceQueue ? 1 : due, Math.floor((remainingMinutes - afterTransfer) / minutesPerQuestion)));
    }

    if (reviewOnly) {
      nextRecovery = undefined;
    } else if (nextRecoveryStep && !contrast) {
      if (remainingMinutes >= minutesPerQuestion) addStep({ ...nextRecoveryStep, minutes: minutesPerQuestion });
      else nextRecovery = nextRecoveryStep;
    } else if (needsDiagnosis) {
      if (remainingMinutes >= minutesPerQuestion) {
        const limit = session ? Math.min(unanswered, Math.floor(remainingMinutes / minutesPerQuestion)) : undefined;
        addStep(diagnosticStep(limit));
      }
    } else if (beginWithFoundations && !contrast) {
      if (remainingMinutes >= minutesPerQuestion) {
        const limit = Math.min(3, beginnerFoundations, Math.floor(remainingMinutes / minutesPerQuestion));
        addStep({ kind: 'foundations', minutes: limit * minutesPerQuestion, limit,
          title: 'Кана и первые фразы', reason: 'Начните со знаков каны и коротких фраз для знакомства.' });
      }
    } else {
      for (const { lesson, reason, resume } of lessons) {
        if (session && (remainingMinutes < minutesPerQuestion || lesson.minutes > remainingMinutes)) {
          nextLesson = { id: lesson.id, title: lesson.title };
          if (remainingMinutes >= minutesPerQuestion) {
            const exercise = remainingExercise(lesson, state, guidedLessonIds);
            if (exercise) addStep({
              kind: 'exercise', minutes: minutesPerQuestion, lessonId: lesson.id, exerciseId: exercise.id,
              title: lesson.title, reason: 'В оставшееся время можно выполнить одно задание из начатого урока.',
            });
          }
          break;
        }
        if (lesson.minutes > remainingMinutes) continue;
        addStep({ kind: 'lesson', minutes: lesson.minutes, title: lesson.title, reason, lessonId: lesson.id,
          ...(resume ? { resume } : {}) });
      }
    }
    if (prioritizeReview && !nextLesson && lessons.length &&
        !steps.some(step => ['lesson', 'foundations', 'diagnostic'].includes(step.kind))) {
      const { id, title } = lessons[0].lesson;
      nextLesson = { id, title };
    }
  }

  let ending;
  const nextAt = [summary?.nextDueAt, nextTransferAt].filter(Boolean).sort()[0] ?? null;
  if (!reviewOnly && entryNotice) {
    ending = { status: entryNotice.kind, reason: entryNotice.reason, nextAt,
      ...(entryNotice.selectedLevel && { selectedLevel: entryNotice.selectedLevel }),
      ...(entryNotice.minna && { minna: entryNotice.minna }) };
  } else if (prioritizeReview && !steps.length) {
    const pending = reviewMinutes || due || nextRecovery || nextLesson || (!reviewOnly && (beginWithFoundations || needsDiagnosis));
    const fresh = summary?.new ?? 0;
    const allowance = memory?.newCardAllowance ?? 0;
    const limit = Math.min(fresh, allowance, voluntaryBatch, remainingMinutes);
    if (pending || remainingMinutes === 0) ending = { status: 'time', nextAt };
    else if (!reviewOnly && limit) ending = { status: 'practice', nextAt,
      step: { kind: 'new-cards', title: 'Новые карточки', reason: 'Все обязательные задания выполнены. Можно начать знакомство с новой лексикой.',
        minutes: limit, limit } };
    else if (!reviewOnly && optionalPractice && remainingMinutes >= minutesPerQuestion) ending = {
      status: 'practice', nextAt, step: { ...optionalPractice, minutes: minutesPerQuestion },
    };
    else if (!reviewOnly && fresh && !allowance) ending = { status: 'limit', nextAt };
    else ending = { status: nextAt || reviewOnly ? 'waiting' : 'material', nextAt };
  }

  const optionalLimit = Math.min(summary?.new ?? 0, memory?.newCardAllowance ?? 0, voluntaryBatch, remainingMinutes);
  const optionalCards = prioritizeReview && !reviewOnly && nextRecoveryStep?.action === 'course' &&
    optionalLimit > 0 && !deferred.cards && !deferred.errors && !deferred.transfers
    ? { kind: 'new-cards', title: 'Новые карточки', limit: optionalLimit, minutes: optionalLimit } : null;
  return {
    ...(optionalCards ? { optionalCards } : {}),
    version: 1,
    minutes,
    usedMinutes: minutes - remainingMinutes,
    remainingMinutes,
    steps,
    deferred,
    nextDueAt: summary?.nextDueAt ?? null,
    ...(due || nextTransferAt ? { transfers: { due, nextDueAt: nextTransferAt } } : {}),
    ...(nextLesson ? { nextLesson } : {}),
    ...(nextRecovery ? { nextRecovery } : {}),
    ...(prioritizeReview ? { review, heavyQueue, nextAt } : {}),
    ...(ending ? { ending } : {}),
  };
}
