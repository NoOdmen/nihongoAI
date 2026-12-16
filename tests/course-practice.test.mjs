import assert from 'node:assert/strict';
import test from 'node:test';
import { withCoursePractice } from '../lib/course-practice.mjs';
import { buildStudyPlan } from '../lib/study-plan.mjs';

const lessons = [
  { topicId: 'n5-wishes-and-purpose', level: 'N5', base: 'practice-n5-wishes', page: 'wishes', version: 'wishes-v1' },
  { topicId: 'n4-requests-help-and-actions', level: 'N4', base: 'practice-n4-minna-14', page: 'requests', version: 'requests-v1' },
];

function boundary({ topicId, level, base, page, version }) {
  const step = Object.freeze({ kind: 'recovery-practice', action: 'course', blockId: base + '-reading',
    topicId, level, skillId: 'reading', title: 'Чтение', reason: 'Продолжите тему с этого задания.' });
  const grammar = { id: base + '-grammar', topicId, skillId: 'grammar', status: 'correct' };
  const progress = (phase, actions, extra = {}) => ({ page, view: { step: phase, actions, version,
    stats: { finalPassed: false, mastered: false }, ...extra } });
  const options = {
    automaticCourse: true,
    firstBlockFor: id => {
      assert.equal(id, topicId);
      return grammar.id;
    },
    previousBlockFor: (id, blockId) => {
      assert.equal(id, topicId);
      assert.equal(blockId, step.blockId);
      return grammar;
    },
    practiceFor: id => {
      assert.equal(id, topicId);
      return progress('intro', ['start']);
    },
    hasLaterWork: (id, blockId) => {
      assert.equal(id, topicId);
      assert.equal(blockId, step.blockId);
      return false;
    },
  };
  return { step, grammar, progress, options };
}

test('Оба урока предлагают углублённую практику поверх исходного блока чтения', () => {
  for (const lesson of lessons) {
    const { step, progress, options } = boundary(lesson);
    for (const [phase, actions, action, flags] of [
      ['intro', ['start'], 'start'],
      ['question', ['answer', 'help', 'skip'], 'resume'],
      ['feedback', ['next'], 'resume'],
      ['summary', ['more', 'review'], 'more', { failedFinal: true, canRetryFinal: true }],
      ['summary', ['review'], 'review', { failedFinal: true, canRetryFinal: true }],
      ['question', ['answer', 'skip'], 'resume', { activeFinal: true }],
      ['question', ['answer', 'skip'], 'resume', { failedFinal: true, canRetryFinal: false }],
    ]) {
      assert.deepEqual(withCoursePractice(step, { ...options, practiceFor: () => ({ ...progress(phase, actions), ...flags }) }),
        { ...step, practice: { page: lesson.page, action, phase } });
      assert.equal(step.practice, undefined);
    }
  }
});

test('Назначенные пробы, ручной шаг и последующая работа сохраняют приоритет', () => {
  const { step, grammar, options } = boundary(lessons[1]);
  const noPractice = () => assert.fail('Этот маршрут не должен читать состояние углублённой практики.');
  const guarded = { ...options, practiceFor: noPractice };
  for (const ordinary of [undefined, { ...step, kind: 'recovery-check' }, { ...step, action: 'resume' },
    { ...step, selected: true }, { ...step, purpose: 'n4-entry' }, { ...step, skillId: 'grammar' },
    { ...step, skillId: 'listening' }, { ...step, topicId: 'n4-permission-and-state' },
    { ...step, preparation: { phase: 'words', action: 'start' } }]) {
    assert.equal(withCoursePractice(ordinary, guarded), ordinary);
  }
  assert.equal(withCoursePractice(step, { ...guarded, automaticCourse: false }), step);
  assert.equal(withCoursePractice(step, { ...guarded, firstBlockFor: () => step.blockId }), step);
  assert.equal(withCoursePractice(step, { ...guarded, hasLaterWork: () => true }), step);
  for (const previous of [undefined, { ...grammar, status: 'incorrect' }, { ...grammar, status: 'review' },
    { ...grammar, skillId: 'reading' }, { ...grammar, topicId: lessons[0].topicId },
    { ...grammar, id: grammar.id + '-other' }]) {
    assert.equal(withCoursePractice(step, { ...guarded, previousBlockFor: () => previous }), step);
  }
  const writing = { ...step, skillId: 'writing', blockId: lessons[1].base + '-writing' };
  assert.equal(withCoursePractice(writing, { ...guarded, previousBlockFor: () => ({ ...grammar, id: step.blockId,
    skillId: step.skillId }) }), writing);
  assert.deepEqual(withCoursePractice(writing, { ...options, previousBlockFor: () => grammar, hasLaterWork: () => false }),
    { ...writing, practice: { page: 'requests', action: 'start', phase: 'intro' } });
});

test('Итоговый зачёт, отложенная проверка, исчерпание и прежняя редакция оставляют обычный шаг', () => {
  const { step, progress, options } = boundary(lessons[1]);
  const passedFinal = { finalPassed: true, mastered: false };
  for (const offRoute of [null, { page: 'requests', view: null }, { ...progress('intro', ['start']), page: 'wishes' },
    progress('intro', ['start'], { version: 'requests-v0' }), progress('intro', ['start'], { stats: undefined }),
    progress('question', ['answer', 'skip'], { stats: passedFinal }), progress('summary', ['more'], { stats: passedFinal }),
    progress('summary', ['delayed', 'more'], { stats: passedFinal }), progress('summary', ['review']),
    progress('summary', ['test'], { dueAt: '2026-01-03T00:00:00Z' }), progress('question', []),
    { ...progress('summary', ['more', 'review']), failedFinal: true, canRetryFinal: false },
    { ...progress('summary', []), failedFinal: true, canRetryFinal: true }]) {
    assert.equal(withCoursePractice(step, { ...options, practiceFor: () => offRoute }), step);
  }
});

test('Готовность итоговой проверки оставляет назначенное чтение', () => {
  for (const lesson of lessons) {
    const { step, progress, options } = boundary(lesson);
    const view = progress('summary', ['test', 'more', 'review'], { stats: { passed: true, finalPassed: false } });
    assert.equal(withCoursePractice(step, { ...options, practiceFor: () => ({ ...view, freshFinal: true }) }), step);
  }
});

test('До первой проверки незакрытая цель возвращает к свежим заданиям без вечного повтора', () => {
  for (const lesson of lessons) {
    const { step, progress, options } = boundary(lesson);
    const practiceFor = actions => () => progress('summary', actions, { stats: { passed: false, finalPassed: false } });
    const retry = withCoursePractice(step, { ...options, practiceFor: practiceFor(['more', 'review']) });
    assert.equal(retry.practice.action, 'more');
    assert.equal(withCoursePractice(step, { ...options, practiceFor: practiceFor(['review']) }), step);
  }
});

test('В плане сохраняются назначенные повторения, а короткий сеанс сохраняет цель чтения', () => {
  const { step, options } = boundary(lessons[1]);
  const decorated = withCoursePractice(step, options);
  const input = {
    course: { lessons: [], diagnostic: [] },
    state: { attempted: [], pending: ['an-error'], solved: [], completed: [], diagnostics: {} },
    memory: { summary: { due: 2, new: 0 }, newCardAllowance: 0 },
    transfers: [{ status: 'due' }], automaticCourse: true, minutes: 20, mode: 'today',
  };
  const ordinary = buildStudyPlan({ ...input, recoveryStep: step });
  const routed = buildStudyPlan({ ...input, recoveryStep: decorated });
  assert.deepEqual(ordinary.steps.map(({ kind }) => kind), ['errors', 'cards', 'transfers', 'recovery-practice']);
  assert.deepEqual(routed.steps, [...ordinary.steps.slice(0, -1), { ...ordinary.steps.at(-1), practice: decorated.practice }]);
  assert.deepEqual(routed.review, ordinary.review);
  const short = buildStudyPlan({ ...input, recoveryStep: decorated, mode: 'session', minutes: 0 });
  assert.deepEqual(short.steps, []);
  assert.deepEqual(short.nextRecovery, decorated);
});
