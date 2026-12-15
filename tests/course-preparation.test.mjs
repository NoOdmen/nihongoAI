import assert from 'node:assert/strict';
import test from 'node:test';
import { hasRecoveryWorkBeforePreparation, withCoursePreparation } from '../lib/course-preparation.mjs';
import { courseTopicPosition, minnaCoursePositions } from '../lib/minna-sequence.mjs';
import { buildStudyPlan } from '../lib/study-plan.mjs';

const lesson14Topic = 'n4-requests-help-and-actions';
const blockId = 'practice-n4-minna-14-grammar';
const grammar = Object.freeze({
  kind: 'recovery-practice', action: 'course', purpose: 'n4-entry', blockId, topicId: lesson14Topic,
  level: 'N4', skillId: 'grammar', title: 'Грамматика', reason: 'Пройдены входные проверки.',
});

const words = { view: { phase: 'words', step: 'study' }, snapshot: null };
const resume = { view: { phase: 'kanji', step: 'feedback' }, snapshot: { round: 1 } };
const createOptions = overrides => ({
  automaticCourse: true, positionFor: courseTopicPosition, firstBlockFor: () => blockId,
  preparationFor: () => words, hasEarlierWork: () => false, ...overrides,
});

test('Ручные пробы смешанных тем не скрывают новый ввод и сохраняют историю других тем', () => {
  const isLater = id => courseTopicPosition(id)?.kind === 'goal' && courseTopicPosition(id).lesson >= 20;
  for (const targetTopicId of ['n4-plain-forms-and-plans', 'n3-reported-speech']) {
    for (const step of ['question', 'feedback']) {
      const state = { step, targetTopicId, practice: false, attempts: [{ topicId: targetTopicId, status: 'correct' }] };
      assert.equal(hasRecoveryWorkBeforePreparation([state], isLater), false);
      assert.equal(hasRecoveryWorkBeforePreparation([{ ...state, targetTopicId: undefined }], isLater), true);
      assert.equal(hasRecoveryWorkBeforePreparation([{ ...state, targetTopicId: 'n4-plain-conversation' }], isLater), true);
      const evidence = [{ topicId: 'n4-opinions-and-quotes', status: 'incorrect' }];
      assert.equal(hasRecoveryWorkBeforePreparation([{ ...state, evidence }], isLater), true);
    }
  }
});

test('Каждый урок Minna с колодой добавляет поля подготовки только к первому блоку', () => {
  const lessons = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22];
  const positions = minnaCoursePositions().filter(({ lesson }) => lessons.includes(lesson));
  assert.deepEqual(positions.map(({ lesson }) => lesson), lessons);
  for (const { lesson, topicIds: [topicId] } of positions) {
    const step = Object.freeze({ ...grammar, topicId, level: lesson <= 13 ? 'N5' : 'N4',
      ...(lesson !== 14 && { purpose: undefined }) });
    const options = createOptions({
      firstBlockFor: id => {
        assert.equal(id, topicId);
        return blockId;
      },
      hasEarlierWork: (id, number) => {
        assert.equal(id, topicId);
        assert.equal(number, lesson);
        return false;
      },
    });
    assert.deepEqual(withCoursePreparation(step, options), { ...step, preparation: { phase: 'words', action: 'start' } });
    assert.equal(step.preparation, undefined);
  }
  assert.deepEqual(withCoursePreparation(grammar, createOptions({ preparationFor: () => resume })),
    { ...grammar, preparation: { phase: 'kanji', action: 'resume' } });
});

test('Будущий урок подключается по позиции и наличию колоды', () => {
  const future = { ...grammar, topicId: 'future-minna-topic', blockId: 'future-grammar', purpose: undefined };
  const options = createOptions({
    positionFor: () => ({ lesson: 18, kind: 'goal' }),
    firstBlockFor: () => future.blockId,
  });
  assert.deepEqual(withCoursePreparation(future, options),
    { ...future, preparation: { phase: 'words', action: 'start' } });
  assert.equal(withCoursePreparation(future, { ...options, preparationFor: () => null }), future);
  for (const position of [{ lesson: 18, kind: 'application' }, { lesson: 0, kind: 'goal' }, { lesson: 18.5, kind: 'goal' }]) {
    assert.equal(withCoursePreparation(future, { ...options, positionFor: () => position }), future);
  }
  const earlier = { ...grammar, topicId: 'n5-past-descriptions-and-comparison', level: 'N5', purpose: undefined };
  assert.equal(withCoursePreparation(earlier, createOptions({ preparationFor: () => null })), earlier);
});

test('Ручной выбор, диагностика, перенос и последующие блоки сохраняют прежний шаг', () => {
  const unexpected = () => assert.fail('Подготовку для этого шага читать не нужно.');
  const options = createOptions({ preparationFor: unexpected });
  for (const step of [
    undefined,
    { ...grammar, kind: 'recovery-check', action: 'resume' },
    { ...grammar, kind: 'diagnostic' },
    { ...grammar, kind: 'transfers' },
    { ...grammar, kind: 'particle-practice' },
    { ...grammar, action: 'resume' },
    { ...grammar, action: 'variation' },
    { ...grammar, selected: true },
    { ...grammar, skillId: 'reading' },
    { ...grammar, topicId: 'n5-actions-and-invitations', action: undefined },
    { ...grammar, blockId: 'another-grammar-block' },
  ]) assert.equal(withCoursePreparation(step, options), step);
  assert.equal(withCoursePreparation(grammar, { ...options, automaticCourse: false }), grammar);
});

test('Итоги или пропуск возвращают к грамматике, повтор и старая редакция остаются по выбору', () => {
  for (const preparation of [
    null,
    { ...words, view: null },
    { view: { phase: 'complete', step: 'summary' }, snapshot: { round: 1 } },
    { ...resume, snapshot: { round: 2 } },
    { ...words, editionChanged: true },
    { ...resume, originBlockId: 'practice-n4-minna-14-writing' },
  ]) assert.equal(withCoursePreparation(grammar, createOptions({ preparationFor: () => preparation })), grammar);
  assert.equal(withCoursePreparation(grammar, createOptions({ hasEarlierWork: () => true })), grammar);
  assert.deepEqual(withCoursePreparation(grammar,
    createOptions({ preparationFor: () => ({ ...resume, originBlockId: blockId }) })),
  { ...grammar, preparation: { phase: 'kanji', action: 'resume' } });
});

test('Старая повторная практика и пропуск не вытесняют подготовку, а выданная проба и прежняя работа сохраняются', () => {
  const isLaterTopic = id => id === lesson14Topic;
  const earlier = { topicId: 'earlier-topic', status: 'correct' };
  const skipped = { topicId: lesson14Topic, status: 'skipped' };
  const oldPractice = { step: 'question', practice: true, evidence: [earlier], attempts: [skipped] };
  assert.equal(hasRecoveryWorkBeforePreparation([undefined, oldPractice], isLaterTopic), false);
  assert.equal(hasRecoveryWorkBeforePreparation([{ ...oldPractice, practice: false }], isLaterTopic), true);
  assert.equal(hasRecoveryWorkBeforePreparation([{ step: 'feedback' }], isLaterTopic), true);
  assert.equal(hasRecoveryWorkBeforePreparation([{ step: 'complete',
    evidence: [{ topicId: lesson14Topic, status: 'incorrect' }] }], isLaterTopic), true);
  assert.equal(hasRecoveryWorkBeforePreparation([{ step: 'complete',
    attempts: [{ topicId: lesson14Topic, status: 'review' }] }], isLaterTopic), true);
});

test('Учебный план сохраняет приоритет ошибок, карточек и переносов, а короткий сеанс переносит подготовку в nextRecovery', () => {
  const preparationStep = withCoursePreparation(grammar, createOptions());
  const input = {
    course: { lessons: [], diagnostic: [] },
    state: { attempted: [], pending: ['an-error'], solved: [], completed: [], diagnostics: {} },
    memory: { summary: { due: 2, new: 0 }, newCardAllowance: 0 },
    transfers: [{ status: 'due' }], automaticCourse: true, minutes: 20, mode: 'today',
  };
  const ordinary = buildStudyPlan({ ...input, recoveryStep: grammar });
  const prepared = buildStudyPlan({ ...input, recoveryStep: preparationStep });
  assert.deepEqual(ordinary.steps.map(({ kind }) => kind), ['errors', 'cards', 'transfers', 'recovery-practice']);
  assert.deepEqual(prepared.steps, [...ordinary.steps.slice(0, -1), { ...ordinary.steps.at(-1), preparation: preparationStep.preparation }]);
  assert.deepEqual(prepared.review, ordinary.review);

  const short = buildStudyPlan({ ...input, mode: 'session', minutes: 0, recoveryStep: preparationStep });
  assert.deepEqual(short.steps, []);
  assert.deepEqual(short.nextRecovery, preparationStep);
});
