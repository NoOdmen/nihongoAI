import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadCourse } from '../lib/course.mjs';
import { projectProgress } from '../lib/progress-state.mjs';
import { buildStudyPlan, defaultStudyMinutes, studyDurations } from '../lib/study-plan.mjs';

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
  return { supported: true, summary: { due, new: fresh, future, nextDueAt: future ? nextDueAt : null } };
}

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
    assert.match(lessons[0].reason, /уже начали/u);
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
