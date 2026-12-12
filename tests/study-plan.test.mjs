import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadCourse } from '../lib/course.mjs';
import { projectProgress } from '../lib/progress-state.mjs';
import { buildStudyPlan, defaultStudyMinutes, senseiSessionDurations, studyDurations } from '../lib/study-plan.mjs';

const course = loadCourse(new URL('../public/course.json', import.meta.url));
const diagnosticIds = new Set(course.diagnostic.map(question => question.id));
const lessonIds = new Map(course.lessons.flatMap(lesson => lesson.exercises.map(question => [question.id, lesson.id])));
const finalLesson = course.lessons.at(-1);
const nextDueAt = '2026-12-11T00:00:00.000Z';

function progress(rows = []) {
  return projectProgress(course, diagnosticIds, lessonIds, rows.map(([question, mode, correct]) => ({
    exercise_id: question.id, mode, correct,
  })));
}

function diagnose(...results) {
  return results.map((correct, index) => [course.diagnostic[index], 'diagnostic', correct]);
}

function memory(due, fresh, future) {
  return { supported: true, newCardAllowance: 20, summary: { due, new: fresh, future, nextDueAt: future ? nextDueAt : null } };
}

test('Недоступная выбранная тема сохраняет повторения и не подменяется вводной диагностикой', () => {
  const entryNotice = { kind: 'entry-check-exhausted', selectedLevel: 'N1', reason: 'Нет свежей пробы.' };
  for (const mode of ['manual', 'today', 'session']) {
    for (const due of [0, 3]) {
      const plan = buildStudyPlan({ course, mode, state: progress(), minutes: 20, memory: memory(due, 0, 0), entryNotice });
      assert.deepEqual(plan.steps.map(step => step.kind), due ? ['cards'] : []);
      assert.equal(plan.ending.selectedLevel, 'N1');
      assert.equal(plan.ending.reason, entryNotice.reason);
      assert.equal(plan.nextLesson, undefined);
    }
  }
});

test('варианты длительности и длительность по умолчанию', () => {
  assert.deepEqual(studyDurations, [10, 20, 30, 60, 90, 120]);
  assert.equal(defaultStudyMinutes, 60);
  assert.equal(buildStudyPlan({ course, state: progress() }).minutes, defaultStudyMinutes);
});

test('незавершённая входная диагностика откладывает решение об уроках и разбор ошибок', () => {
  const initial = buildStudyPlan({ course, state: progress(), minutes: 10 });
  assert.deepEqual(initial.steps.map(step => step.kind), ['diagnostic']);
  assert.equal(initial.usedMinutes, 6);
  const partial = buildStudyPlan({ course, state: progress(diagnose(false)), minutes: 10 });
  assert.deepEqual(partial.steps.map(step => step.kind), ['diagnostic']);
  assert.equal(partial.usedMinutes, 4);
  assert.match(partial.steps[0].reason, /пересчитается/u);
  assert.deepEqual(partial.deferred, { errors: 1, cards: 0 });
});

test('диагностика рекомендует первый пробел или финальную сцену', () => {
  const gap = buildStudyPlan({ course, state: progress(diagnose(true, false, false)), minutes: 20 });
  assert.deepEqual(gap.steps.map(step => step.kind), ['errors', 'lesson', 'lesson']);
  assert.equal(gap.steps[1].lessonId, course.lessons[1].id);
  assert.match(gap.steps[1].reason, /первый пробел/u);
  const allCorrect = buildStudyPlan({ course, state: progress(diagnose(true, true, true)), minutes: 60 });
  assert.deepEqual(allCorrect.steps.map(step => step.lessonId), [finalLesson.id]);
  assert.match(allCorrect.steps[0].reason, /финальной сцене/u);
});

test('начатый урок получает приоритет перед рекомендацией и не требует входной диагностики', () => {
  const rows = [[finalLesson.exercises[0], 'lesson', true]];
  for (const diagnostic of [[], diagnose(false, true, true)]) {
    const plan = buildStudyPlan({ course, state: progress([...diagnostic, ...rows]), minutes: 20 });
    assert.ok(plan.steps.every(step => step.kind !== 'diagnostic'));
    const lessons = plan.steps.filter(step => step.kind === 'lesson');
    assert.equal(lessons[0].lessonId, finalLesson.id);
    assert.equal(lessons[0].resume, true);
    assert.match(lessons[0].reason, /сохранённого шага/u);
  }
});

test('во все бюджеты укладываются ограничения очередей и хотя бы один посильный урок', () => {
  const rows = course.lessons.flatMap(lesson => lesson.exercises.map(question => [question, 'lesson', false]));
  const state = progress(rows);
  for (const minutes of studyDurations) {
    const plan = buildStudyPlan({ course, state, memory: memory(3, 5, 50), minutes });
    assert.equal(plan.version, 1);
    assert.equal(plan.minutes, minutes);
    assert.equal(plan.usedMinutes, plan.steps.reduce((sum, step) => sum + step.minutes, 0));
    assert.equal(plan.remainingMinutes + plan.usedMinutes, minutes);
    assert.ok(plan.remainingMinutes >= 0);
    assert.equal(plan.steps.find(step => step.kind === 'lesson').lessonId, finalLesson.id);
    const errors = plan.steps.find(step => step.kind === 'errors');
    const cards = plan.steps.find(step => step.kind === 'cards');
    assert.equal(errors.minutes, errors.limit * 2);
    assert.equal(plan.deferred.errors + errors.limit, state.pending.length);
    assert.equal(plan.deferred.cards + (cards?.limit ?? 0), 8);
    if (cards) assert.equal(cards.minutes, cards.limit);
    assert.equal(plan.nextDueAt, nextDueAt);
  }
  const shortest = buildStudyPlan({ course, state, memory: memory(3, 5, 50), minutes: 10 });
  assert.deepEqual(shortest.steps.map(step => step.kind), ['errors', 'cards', 'lesson']);
  assert.match(shortest.steps[1].reason, /наступившим сроком/u);
  assert.doesNotMatch(shortest.steps[1].reason, /новые/u);
  assert.deepEqual(shortest.deferred, { errors: 8, cards: 7 });
});

test('исправления и повтор карточек обновляют план, будущие карточки показываются только сроком', () => {
  const question = course.lessons[0].exercises[0];
  const failed = [[question, 'lesson', false]];
  const before = buildStudyPlan({ course, state: progress(failed), memory: memory(0, 0, 0), minutes: 20 });
  assert.equal(before.steps[0].kind, 'errors');
  const repaired = progress([...failed, [question, 'review', true]]);
  const after = buildStudyPlan({ course, state: repaired, memory: memory(0, 1, 0), minutes: 20 });
  assert.equal(after.steps[0].kind, 'cards');
  assert.equal(after.steps[0].limit, 1);
  assert.match(after.steps[0].reason, /новые карточки/u);
  const reviewed = buildStudyPlan({ course, state: repaired, memory: memory(0, 0, 1), minutes: 20 });
  assert.ok(reviewed.steps.every(step => step.kind === 'lesson'));
  assert.deepEqual(reviewed.deferred, { errors: 0, cards: 0 });
  assert.equal(reviewed.nextDueAt, nextDueAt);
});

test('при пройденных уроках и отсутствии памяти свободные минуты сохраняются', () => {
  const state = progress(course.lessons.flatMap(lesson => lesson.exercises.map(question => [question, 'lesson', true])));
  const plan = buildStudyPlan({ course, state, memory: null, minutes: 120 });
  assert.deepEqual(plan, {
    version: 1, minutes: 120, usedMinutes: 0, remainingMinutes: 120,
    steps: [], deferred: { errors: 0, cards: 0 }, nextDueAt: null,
  });
  assert.deepEqual(buildStudyPlan({ course, state, memory: null, minutes: 120 }), plan);
});

test('дополнительный шаблон появляется после обязательных шагов и новых карточек', () => {
  const state = progress([
    ...diagnose(true, true, true),
    ...course.lessons.flatMap(lesson => lesson.exercises.map(question => [question, 'lesson', true])),
  ]);
  const recoveryStep = { kind: 'recovery-practice', action: 'variation', blockId: 'practice-variant',
    title: 'Встреча', reason: 'Дополнительная практика' };
  const options = { course, state, recoveryStep, minutes: 20, mode: 'today' };
  const empty = buildStudyPlan(options);
  assert.deepEqual(empty.steps, []);
  assert.deepEqual(empty.ending, { status: 'practice', nextAt: null, step: { ...recoveryStep, minutes: 2 } });
  assert.equal(buildStudyPlan({ ...options, reviewOnly: true }).ending.status, 'waiting');
  assert.equal(buildStudyPlan({ ...options, memory: memory(0, 3, 0) }).ending.step.kind, 'new-cards');
  assert.deepEqual(buildStudyPlan({ ...options, transfers: [{ status: 'due' }] }).steps.map(step => step.kind), ['transfers']);
  const unfinished = buildStudyPlan({ ...options, state: progress(diagnose(true, true, true)) });
  assert.ok(unfinished.steps.some(step => step.kind === 'lesson'));
  assert.equal(unfinished.ending, undefined);
});

test('Начатая цепочка N4 следует после обязательных ошибок и сроков', () => {
  const active = course.lessons[0].exercises[0];
  const state = progress([[active, 'lesson', false]]);
  const recoveryStep = { kind: 'recovery-practice', action: 'resume', blockId: 'n4-writing',
    title: 'Планы', reason: 'Продолжите тему с этого задания.' };
  const input = { course, state, recoveryStep, minutes: 10, memory: memory(1, 20, 0), transfers: [{ status: 'due' }] };
  for (const mode of ['today', 'session']) {
    const plan = buildStudyPlan({ ...input, mode });
    assert.deepEqual(plan.steps.map(step => step.kind), ['errors', 'cards', 'transfers', 'recovery-practice']);
    assert.deepEqual(plan.steps.at(-1), { ...recoveryStep, minutes: 2 });
  }
  assert.equal(buildStudyPlan({ ...input, transfers: undefined }).steps.at(-1).blockId, recoveryStep.blockId);
  const defer = buildStudyPlan({ ...input, mode: 'session', minutes: 4 });
  assert.equal(defer.nextRecovery.blockId, recoveryStep.blockId);
  const review = buildStudyPlan({ ...input, mode: 'session', reviewOnly: true });
  assert.ok(review.steps.every(step => step.kind !== 'recovery-practice'));
  assert.equal(review.nextRecovery, undefined);
});

test('Сегодня ставит ошибки и наступившие сроки перед переносом и уроком', () => {
  const [intro, cafe] = course.lessons;
  const rows = intro.exercises.map(question => [question, 'lesson', true]);
  rows.push([cafe.exercises[0], 'lesson', false]);
  const state = progress(rows);
  const transfers = [{ status: 'due' }, { status: 'waiting', dueAt: nextDueAt }];
  const full = buildStudyPlan({ course, state, memory: memory(4, 20, 1), minutes: 20, mode: 'today', transfers });
  assert.deepEqual(full.steps.map(step => step.kind), ['errors', 'cards', 'transfers', 'lesson']);
  assert.equal(full.steps[1].limit, 4);
  assert.deepEqual(full.transfers, { due: 1, nextDueAt });

  const short = buildStudyPlan({ course, state, memory: memory(10, 0, 0), minutes: 10, mode: 'today', transfers });
  assert.deepEqual(short.steps.map(step => step.kind), ['errors', 'cards']);
  assert.deepEqual(short.nextLesson, { id: cafe.id, title: cafe.title });
  assert.deepEqual(short.deferred, { errors: 0, cards: 2, transfers: 1 });
  assert.equal(short.remainingMinutes, 0);

  const manual = buildStudyPlan({ course, state, memory: memory(10, 0, 0), minutes: 10, transfers });
  assert.equal(manual.steps.at(-1).lessonId, cafe.id);
});

test('Сегодня предлагает начальные упражнения и учитывает уже наступивший срок карточки', () => {
  const plan = buildStudyPlan({ course, state: progress(), memory: memory(1, 8, 0), minutes: 10,
    mode: 'today', beginnerFoundations: 2 });
  assert.deepEqual(plan.steps.map(({ kind, minutes }) => [kind, minutes]), [['cards', 1], ['foundations', 4]]);
});

test('Сегодня ставит один ответ по восстановлению после ошибок, карточек и переносов', () => {
  const state = progress(diagnose(false));
  const transfers = [{ status: 'due' }, { status: 'due' }, { status: 'waiting', dueAt: nextDueAt }];
  const recoveryStep = {
    kind: 'recovery-check', action: 'recheck', skillId: 'grammar', topicId: 'meeting-plans', level: 'N5',
    title: 'Время и место встречи', reason: 'Проверьте навык в новой ситуации.',
  };
  const input = { course, state, memory: memory(2, 8, 1), minutes: 10, mode: 'today', transfers, recoveryStep };
  const plan = buildStudyPlan(input);
  assert.deepEqual(plan.steps.map(({ kind, minutes }) => [kind, minutes]), [
    ['errors', 2], ['cards', 2], ['transfers', 4], ['recovery-check', 2],
  ]);
  assert.deepEqual(plan.steps.at(-1), { ...recoveryStep, minutes: 2 });
  assert.equal(plan.remainingMinutes, 0);
  assert.equal(plan.nextRecovery, undefined);
  assert.equal(plan.nextLesson, undefined);

  const short = buildStudyPlan({ ...input, memory: memory(3, 8, 1) });
  assert.deepEqual(short.steps.map(({ kind, limit }) => [kind, limit]), [
    ['errors', 1], ['cards', 3], ['transfers', 2],
  ]);
  assert.equal(short.remainingMinutes, 1);
  assert.deepEqual(short.nextRecovery, recoveryStep);
  assert.equal(short.nextLesson, undefined);
});

test('Все режимы согласуют практику по навыку, а сохранённый урок доступен для продолжения', () => {
  const [lesson] = course.lessons;
  const state = progress();
  const recoveryStep = {
    kind: 'recovery-practice', blockId: 'practice-n5-time', title: 'Практика времени',
    reason: 'Закрепите тему перед проверкой.',
  };
  const input = { course, state, minutes: 20 };
  const started = { ...input, state: progress([[lesson.exercises[0], 'lesson', true]]) };
  for (const mode of [undefined, 'today', 'session']) {
    const plan = buildStudyPlan({ ...input, mode, recoveryStep });
    assert.deepEqual(plan.steps, [{ ...recoveryStep, minutes: 2 }]);
    assert.equal(plan.remainingMinutes, 18);
    const continuation = buildStudyPlan({ ...started, mode, recoveryStep }).steps[0];
    assert.deepEqual([continuation.kind, continuation.lessonId, continuation.resume], ['lesson', lesson.id, true]);
  }
});

test('После идеальной диагностики план пропускает завершённый пошаговый урок', () => {
  const final = course.lessons.at(-1);
  const state = { ...progress(diagnose(true, true, true)), completed: [final.id] };
  for (const mode of [undefined, 'today', 'session']) {
    const { steps } = buildStudyPlan({ course, state, minutes: 60, mode });
    assert.deepEqual(steps.map(step => step.lessonId), course.lessons.slice(0, -1).map(lesson => lesson.id));
  }
});

test('Исправленный диагностический пробел не назначает завершённую тему повторно', () => {
  for (const [index, question] of course.diagnostic.entries()) {
    const lesson = course.lessons[index];
    const rows = diagnose(...course.diagnostic.map(item => item !== question));
    for (const answered of [false, true]) {
      const state = { ...progress(answered ? [...rows, [question, 'review', true]] : rows), completed: [lesson.id] };
      for (const mode of [undefined, 'today', 'session']) {
        const { steps } = buildStudyPlan({ course, state, minutes: 60, mode });
        assert.ok(!steps.some(step => step.lessonId === lesson.id));
        assert.ok(steps.some(step => step.kind === 'lesson'));
        assert.equal(state.diagnostics[question.id], false);
      }
    }
  }
});

function session(minutes, options = {}) {
  return buildStudyPlan({ course, state: progress(), minutes, mode: 'session', ...options });
}

test('занятие Sensei принимает оставшиеся минуты и не завышает бюджет', () => {
  assert.deepEqual(senseiSessionDurations, [5, ...studyDurations]);
  assert.ok(Object.isFrozen(senseiSessionDurations));
  assert.deepEqual(session(0, { memory: memory(10, 4, 0) }).steps, []);
  assert.deepEqual(session(1).steps, []);
  assert.deepEqual(session(1, { memory: memory(3, 5, 0) }).steps.map(({ kind, limit }) => [kind, limit]), [['cards', 1]]);
  for (const invalid of [-1, 1.5, '5', 121, NaN, undefined]) {
    const result = session(invalid);
    assert.equal(result.minutes, 0);
    assert.equal(result.usedMinutes, 0);
  }
  const [intro, cafe] = course.lessons;
  const state = progress([[intro.exercises[0], 'lesson', false], [cafe.exercises[0], 'lesson', false]]);
  const transfers = [{ status: 'due' }, { status: 'due' }, { status: 'waiting', dueAt: nextDueAt }];
  for (let minutes = 0; minutes <= 120; minutes++) {
    const result = session(minutes, { state, memory: memory(3, 20, 1), transfers });
    assert.equal(result.minutes, minutes);
    assert.equal(result.usedMinutes + result.remainingMinutes, minutes);
    assert.equal(result.usedMinutes, result.steps.reduce((sum, step) => sum + step.minutes, 0));
    assert.ok([result.usedMinutes, result.remainingMinutes].every(value => Number.isInteger(value) && value >= 0));
    assert.ok(result.steps.every(step => Number.isInteger(step.minutes) && step.minutes > 0));
  }
});

test('короткое занятие сохраняет порядок очередей «Сегодня» и не добавляет новые карточки', () => {
  const [intro, cafe] = course.lessons;
  const state = progress([[intro.exercises[0], 'lesson', false], [cafe.exercises[0], 'lesson', false]]);
  const transfers = [{ status: 'due' }, { status: 'due' }, { status: 'waiting', dueAt: nextDueAt }];
  const result = session(10, { state, memory: memory(3, 20, 1), transfers });
  assert.deepEqual(result.steps.map(({ kind, limit, minutes }) => [kind, limit, minutes]), [
    ['errors', 2, 4], ['cards', 3, 3], ['transfers', 1, 2],
  ]);
  assert.deepEqual(result.deferred, { errors: 0, cards: 0, transfers: 1 });
  assert.deepEqual(result.transfers, { due: 2, nextDueAt });
  assert.equal(result.remainingMinutes, 1);
  assert.deepEqual(result.nextLesson, { id: cafe.id, title: cafe.title });
});

test('диагностика и кана ограничены количеством доступных заданий по две минуты', () => {
  const initial = session(5);
  assert.deepEqual(initial.steps.map(({ kind, limit, minutes }) => [kind, limit, minutes]), [['diagnostic', 2, 4]]);
  assert.equal(initial.remainingMinutes, 1);
  const partial = session(8, { state: progress(diagnose(true, true)) });
  assert.deepEqual(partial.steps.map(({ kind, limit, minutes }) => [kind, limit, minutes]), [['diagnostic', 1, 2]]);
  const foundations = (minutes, beginnerFoundations) => session(minutes, { beginnerFoundations }).steps[0];
  assert.equal(foundations(5, 10).kind, 'foundations');
  assert.equal(foundations(5, 10).limit, 2);
  assert.equal(foundations(5, 10).minutes, 4);
  assert.equal(foundations(120, 10).limit, 3);
  assert.equal(foundations(120, 10).minutes, 6);
  assert.equal(foundations(120, 1).limit, 1);
  assert.equal(foundations(120, 1).minutes, 2);
  assert.deepEqual(session(1, { beginnerFoundations: 4 }).steps, []);
  const today = buildStudyPlan({ course, state: progress(), memory: memory(5, 0, 0), minutes: 10, mode: 'today' });
  assert.equal(today.steps.at(-1).minutes, 5);
  assert.equal(Object.hasOwn(today.steps.at(-1), 'limit'), false);
  assert.equal(buildStudyPlan({ course, state: progress(), minutes: 5 }).minutes, defaultStudyMinutes);
});

test('одно задание берётся только из начатого обычного урока без решённых и ошибочных', () => {
  const [intro, cafe, meeting] = course.lessons;
  const [solved, pending, untouched] = cafe.exercises;
  const state = progress([[solved, 'lesson', true], [pending, 'lesson', false]]);
  const short = session(5, { state });
  assert.deepEqual(short.steps.map(({ kind, minutes }) => [kind, minutes]), [['errors', 2], ['exercise', 2]]);
  assert.deepEqual(short.steps[1], { kind: 'exercise', lessonId: cafe.id, exerciseId: untouched.id, title: cafe.title,
    minutes: 2, reason: 'В оставшееся время можно выполнить одно задание из начатого урока.' });
  assert.deepEqual(short.nextLesson, { id: cafe.id, title: cafe.title });

  const attemptedAll = progress([[solved, 'lesson', true], [pending, 'lesson', false], [untouched, 'lesson', true]]);
  assert.deepEqual(session(5, { state: attemptedAll }).steps.map(step => step.kind), ['errors']);
  const lessonsNotStarted = session(5, { state: progress(diagnose(false, true, true)) });
  assert.deepEqual(lessonsNotStarted.steps.map(step => step.kind), ['errors']);
  assert.equal(lessonsNotStarted.nextLesson.id, intro.id);

  const guided = session(6, { state: progress([[meeting.exercises[0], 'lesson', true]]), guidedLessonIds: [meeting.id] });
  assert.deepEqual(guided.steps, []);
  assert.equal(guided.nextLesson.id, meeting.id);
  const roomForOneLesson = session(10, { state: progress([[intro.exercises[0], 'lesson', true]]) });
  assert.deepEqual(roomForOneLesson.steps.map(step => [step.kind, step.lessonId]), [['lesson', intro.id]]);
  assert.equal(roomForOneLesson.nextLesson.id, cafe.id);
});

test('новые карточки после обязательной работы остаются добровольными и учитывают лимит', () => {
  const state = progress(course.lessons.flatMap(lesson => lesson.exercises.map(question => [question, 'lesson', true])));
  const input = { course, state, memory: { ...memory(0, 20, 1), newCardAllowance: 2 }, minutes: 20 };
  for (const mode of ['today', 'session']) {
    const plan = buildStudyPlan({ ...input, mode });
    assert.deepEqual(plan.steps, []);
    assert.equal(plan.usedMinutes, 0);
    assert.deepEqual([plan.ending.status, plan.ending.step.kind, plan.ending.step.limit, plan.ending.nextAt],
      ['practice', 'new-cards', 2, nextDueAt]);
    assert.equal(buildStudyPlan({ ...input, mode, memory: memory(0, 20, 1) }).ending.step.limit, 3);
    assert.equal(buildStudyPlan({ ...input, mode, memory: { ...input.memory, newCardAllowance: 0 } }).ending.status, 'limit');
    assert.equal(buildStudyPlan({ ...input, mode, memory: memory(0, 0, 1) }).ending.status, 'waiting');
    assert.equal(buildStudyPlan({ ...input, mode, memory: memory(0, 0, 0) }).ending.status, 'material');
  }
  assert.equal(buildStudyPlan({ ...input, mode: 'session', reviewOnly: true }).ending.status, 'waiting');
  assert.equal(buildStudyPlan({ ...input, mode: 'session', minutes: 1 }).ending.step.limit, 1);
});

test('большая задолженность оставляет место для переноса и учебного шага в смешанном занятии', () => {
  const recoveryStep = { kind: 'recovery-check', skillId: 'grammar', title: 'Проверка', reason: 'Следующий навык.' };
  const options = { memory: memory(120, 4, 1), recoveryStep, transfers: [{ status: 'due' }] };
  for (const minutes of [5, 20, 60]) {
    const plan = session(minutes, options);
    assert.equal(plan.heavyQueue, true);
    assert.deepEqual(plan.steps.map(({ kind, minutes }) => [kind, minutes]),
      [['cards', minutes - 4], ['transfers', 2], ['recovery-check', 2]]);
    assert.equal(plan.deferred.cards, 124 - minutes);
    assert.deepEqual(plan.review, { errors: 0, cards: 120, transfers: 1 });
    const only = session(minutes, { ...options, reviewOnly: true });
    assert.deepEqual(only.steps.map(({ kind, minutes }) => [kind, minutes]), [['cards', minutes - 2], ['transfers', 2]]);
    assert.equal(only.deferred.cards, 122 - minutes);
  }
  assert.deepEqual(session(5, { ...options, memory: memory(0, 0, 0) }).steps.map(step => step.kind),
    ['transfers', 'recovery-check']);
});
