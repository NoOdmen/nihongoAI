import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { openAnswerDrafts } from '../lib/answer-drafts.mjs';
import { courseFinalStep, textCourseFinal } from '../lib/course-practice.mjs';
import { minnaCoursePositions, courseTopicPosition } from '../lib/minna-sequence.mjs';
import { coursePracticeRoute, selectCourseContinuation } from '../lib/recovery-next-step.mjs';
import { migrateProgress } from '../lib/schema.mjs';
import { buildStudyPlan } from '../lib/study-plan.mjs';
import { createPracticeEngine, hasFreshFinal } from '../lib/wishes.mjs';
import { createTutorExerciseGate } from '../lib/tutor-hybrid.mjs';
import { openWishesProgress } from '../lib/wishes-progress.mjs';
import { studyStep, preparationOrigin, practiceResumeHref, readSenseiBudget, recordSenseiWork, senseiBalance } from '../public/sensei-session.js';
import { practiceTopicById } from '../public/practice-topics.js';

const topicId = 'n4-permission-and-state';
const nextTopicId = 'n4-sequences-and-descriptions';
const topic = practiceTopicById(topicId);
const course = { lessons: [], diagnostic: [] };
const state = { attempted: [], pending: [], solved: [], completed: [], diagnostics: {} };
const example = 'practice-n4-minna-15-';
const bank = new Map(['start', 'core', 'application', 'assessment'].flatMap(section =>
  JSON.parse(readFileSync(new URL('../knowledge/permission-' + section + '.json', import.meta.url), 'utf8')).items
    .map(item => [item.id, item])));
const engine = { ...createPracticeEngine(topicId, {}), bank, page: topic.page, version: topic.version };

const server = readFileSync(new URL('../server.mjs', import.meta.url), 'utf8');
const functions = ['practiceReturnFor', 'currentCourseFinal', 'localWishes', 'coursePracticeFor', 'furthestCourseWork', 'activeRecoveryCourseStep'];
function setup(database, voiceAvailable = false) {
  migrateProgress(database);
  const recordStore = openWishesProgress(database, openAnswerDrafts(database));
  const profileId = database.prepare('SELECT id FROM profile_metadata WHERE singleton = 1').get().id;
  const topics = new Map([topicId, nextTopicId].map(id => [id, { id, level: 'N4', title: id }]));
  const byTopicSkill = new Map();
  for (const id of topics.keys()) {
    for (const skillId of ['grammar', 'reading', 'writing', 'listening', 'speaking']) {
      const blockPrefix = practiceTopicById(id).blockPrefix;
      byTopicSkill.set(id + ':' + skillId, { id: blockPrefix + '-' + skillId, skillId, topicId: id, title: skillId });
    }
  }
  const blocks = new Map([...byTopicSkill.values()].map(block => [block.id, block]));
  const passed = new Set(['grammar', 'reading', 'writing', 'listening'].map(skill => example + skill));
  const attempts = [];
  const entry = { path: 'beginner' };
  class RequestError extends Error {
    constructor(status, text, code) { super(text); Object.assign(this, { status, code }); }
  }
  const deepLessons = new Map([[topicId, engine]]);
  const scope = {
    tutorExerciseGate: createTutorExerciseGate(deepLessons, id => recordStore.get(id)?.state),
    URL, RequestError, courseTopicPosition, courseFinalStep, textCourseFinal, selectCourseContinuation, hasFreshFinal,
    deepLessons, recoverySkills: new Map(),
    recoveryBank: { topics }, recoveryPractice: { blocks }, recoveryVariants: { byId: new Map() },
    coursePositions: minnaCoursePositions().slice(14, 16), remainingBeginnerFoundations: () => 0,
    currentN4EntryCheck: () => assert.fail('Входные пробы предшествуют этому срезу'),
    recoveryCourseRoute(topic, writtenOnly) {
      const written = ['grammar', 'reading', 'writing'].map(skill => byTopicSkill.get(topic.id + ':' + skill));
      return coursePracticeRoute({ topic, written, byTopicSkill, voiceAvailable, writtenOnly });
    },
    progress: {
      wishes: { get: recordStore.get,
        record: (input, transition, id, draft) =>
          recordStore.record(input, (saved, now) => structuredClone(transition(saved, now)), id, draft) },
      recoveryPracticeProgress: {
        passed: block => passed.has(block.id),
        latest: id => passed.has(id) ? { status: 'correct' } : undefined,
        revision: () => 0,
        exportHistory: () => ({ attempts }),
      },
      snapshot: () => state, learningEntry: () => entry, profileId: () => profileId, readSnapshot: read => read(),
    },
    readJson: async ({ input }) => input,
    practiceContext: () => 'current-context',
    isUuid: value => typeof value === 'string' && value.length === 36,
    isCardRevision: Number.isSafeInteger,
    isCardKey: value => typeof value === 'string',
    isCardText: (value, limit) => typeof value === 'string' && value.length <= limit,
    validateDraftReceipt: () => {},
    URLSearchParams, practiceResumeHref, readSenseiBudget,
    practiceDraftBinding: (id, exerciseId, version) => ({ mode: 'guided', version, exerciseId: id + ':' + exerciseId }),
    isPracticeInput: (engine, state, id) => engine.bank.get(id)?.kind === 'input' && state?.id === id && state.step === 'question',
  };
  runInNewContext(functions.map(name => {
    const start = server.search(new RegExp('^(?:async )?function ' + name + '\\(', 'mu'));
    assert.ok(start >= 0);
    return server.slice(start, server.indexOf('\n}', start) + 2);
  }).join('\n'), scope, { filename: 'server.mjs' });
  const get = mode => scope.localWishes({ method: 'GET', url: '/api/permission' + (mode ? '?course=' + mode : '') }, topicId);
  const payload = (view, action, extra = {}) => ({ profileId, attemptContext: view.attemptContext, version: view.version,
    revision: view.revision, requestId: randomUUID(), action, ...extra });
  const post = input => scope.localWishes({ method: 'POST', input }, topicId);
  const act = (view, action, extra) => post(payload(view, action, extra));
  const recommendation = () => scope.activeRecoveryCourseStep(state, entry);
  return { get, payload, post, act, recommendation, passed, attempts, entry, saved: () => recordStore.get(topicId) };
}

test('После медиа план подхватывает практику и ту же свежую форму на другом экране', async () => {
  using database = new DatabaseSync(':memory:');
  const game = setup(database, true);
  assert.equal(game.recommendation().skillId, 'speaking');
  game.passed.add(example + 'speaking');
  const step = game.recommendation();
  assert.equal(step.kind, 'course-final');
  for (const mode of [undefined, 'today', 'session']) {
    const selected = buildStudyPlan({ course, state, minutes: 20, mode, automaticCourse: true, recoveryStep: step }).steps[0];
    assert.equal(studyStep(selected, course).href, '#/permission?course=final');
  }
  const act = (view, action, extra) => game.act(view, action, { courseFinal: 'final', ...extra });
  const respond = view => view.question.kind === 'speak' ? act(view, 'reveal') :
    act(view, 'answer', { questionId: view.question.id, answer: bank.get(view.question.id).answers[0] });
  let view = await act(await game.get('final'), 'start');
  while (view.step !== 'summary') {
    view = await (view.step === 'question' ? respond(view) : act(view, 'next'));
  }
  assert.equal(game.recommendation().practice.action, 'test');
  view = await act(view, 'test');
  const issued = view.question.id;
  assert.equal((await game.get('final')).question.id, issued);
  assert.equal(studyStep(game.recommendation(), course).label, 'Продолжить итоговую проверку');
  const seen = new Set();
  const run = Date.now() + '-' + randomUUID();
  const resume = remaining => practiceResumeHref('permission', '#/permission?course=final', () => false,
    { duration: 20, start: 17, remaining, run });
  let lost;
  while (view.step === 'question') {
    assert.equal(view.question.section, 'final');
    assert.ok(!seen.has(view.question.id));
    seen.add(view.question.id);
    assert.equal(view.feedback, undefined);
    assert.equal(view.help, undefined);
    assert.equal(view.corrections, undefined);
    if (seen.size < 8) view = await respond(view);
    else {
      const command = game.payload(view, 'answer', { courseFinal: 'final', questionId: view.question.id,
        answer: bank.get(view.question.id).answers[0], returnHref: resume(seen.size === 8 ? 5 : 3) });
      lost ??= command;
      view = await game.post(command);
      if (seen.size === 8) assert.equal(studyStep(game.recommendation(), course).href, resume(5));
    }
  }
  assert.equal(seen.size, 9);
  assert.equal(view.returnHref, resume(3));
  assert.equal(view.canDeclineCourseFinal, undefined);
  const retry = await game.post(lost);
  assert.equal(retry.revision, view.revision);
  assert.equal(retry.returnHref, resume(3));
  assert.equal((await game.get()).returnHref, undefined);
  assert.equal(view.stats.finalPassed, true);
  const stored = game.saved().state;
  assert.equal(Date.parse(stored.dueAt) - Date.parse(stored.lastAt), 72 * 60 * 60 * 1000);
  assert.equal(game.recommendation().topicId, nextTopicId);
  assert.ok(engine.view(bank, stored, new Date(stored.dueAt)).actions.includes('delayed'));
});

test('Отказ в SQLite не выдаёт заданий и не мешает добровольному возврату', async () => {
  using database = new DatabaseSync(':memory:');
  const game = setup(database);
  const view = await game.get('final');
  assert.equal(view.canDeclineCourseFinal, true);
  const decline = game.payload(view, 'decline-course-final', { courseFinal: 'final' });
  const after = await game.post(decline);
  assert.deepEqual(after, await game.post(decline));
  assert.equal(after.canDeclineCourseFinal, undefined);
  assert.deepEqual(game.saved().state.seen, []);
  assert.deepEqual(game.saved().state.runs, []);
  assert.equal(after.stats.answered, 0);
  assert.equal(after.stats.finalPassed, false);
  assert.equal(after.dueAt, undefined);
  assert.equal(game.recommendation().topicId, nextTopicId);
  const reopened = openWishesProgress(database).get(topicId);
  assert.equal(reopened.revision, 1);
  assert.equal(reopened.state.courseFinalDeclined, engine.version);
  await assert.rejects(() => game.post({ ...decline, requestId: randomUUID() }), { status: 409 });
  const manual = await game.get();
  assert.equal(manual.canDeclineCourseFinal, undefined);
  assert.equal((await game.act(manual, 'start')).step, 'question');
  assert.equal(game.recommendation().topicId, nextTopicId);
});

test('Явный текстовый путь сохраняет этап без зачёта медиа и не списывает время при переходе', async () => {
  using database = new DatabaseSync(':memory:');
  const game = setup(database, true);
  assert.equal(game.recommendation().skillId, 'speaking');
  assert.equal((await game.get('final')).canDeclineCourseFinal, undefined);
  const offered = await game.get('final-text');
  assert.equal(offered.canDeclineCourseFinal, true);
  assert.equal(offered.courseFinalTextAvailable, true);
  const command = game.payload(offered, 'continue-course-final-text', { courseFinal: 'final-text' });
  const saved = await game.post(command);
  assert.deepEqual(saved, await game.post(command));
  assert.equal(saved.step, 'intro');
  assert.equal(saved.question, undefined);
  assert.equal(saved.stats.answered, 0);
  assert.equal((await game.get('final')).canDeclineCourseFinal, true);
  assert.equal(game.saved().state.courseFinalMediaSkipped, engine.version);
  assert.equal(game.passed.has(example + 'speaking'), false);
  assert.equal(game.recommendation().kind, 'course-final');
  const budget = { duration: 20, remaining: 8, run: '1760000000000-' + randomUUID(), start: 8,
    step: randomUUID(), cost: 2, item: 0 };
  const link = studyStep({ ...game.recommendation(), textOnly: true }, course, { ...budget, step: undefined });
  const params = new URLSearchParams(link.href.split('?')[1]);
  assert.equal(params.get('course'), 'final-text');
  assert.equal(params.get('remaining'), '8');
  assert.equal(params.get('run'), budget.run);
  assert.equal(params.has('step'), false);
  assert.equal(preparationOrigin(link.href, () => false, undefined, 'permission'), link.href);
  assert.equal(practiceResumeHref('permission', link.href, () => false), link.href);
  const assigned = studyStep(game.recommendation(), course, budget);
  assert.equal(new URLSearchParams(assigned.href.split('?')[1]).get('step'), budget.step);
  assert.equal(senseiBalance('profile', budget).remaining, 8);
  recordSenseiWork('profile', budget, 'first');
  recordSenseiWork('profile', budget, 'duplicate');
  assert.equal(senseiBalance('profile', budget).remaining, 6);
});

test('Поздний старый ответ удерживает следующий урок, а чужой или устаревший отказ не применяется', async () => {
  using database = new DatabaseSync(':memory:');
  const game = setup(database);
  const view = await game.get('final');
  game.attempts.push({ blockId: practiceTopicById(nextTopicId).blockPrefix + '-grammar' });
  assert.equal(game.recommendation().topicId, nextTopicId);
  await assert.rejects(() => game.act(view, 'decline-course-final', { courseFinal: 'final' }), { status: 409 });
  await assert.rejects(() => game.act(view, 'decline-course-final', { courseFinal: 'final', profileId: 'other' }), { status: 409 });
  assert.equal(game.saved().state, null);
});

test('Две использованные формы не блокируют новый урок и не выдаются снова', () => {
  const target = { ...topic, id: topicId, title: topic.title };
  const current = (extra, actions = ['more', 'review']) => ({ page: topic.page, failedFinal: true, canRetryFinal: true,
    freshFinal: true, view: { step: 'summary', actions, version: topic.version, stats: { finalPassed: false } }, ...extra });
  assert.equal(courseFinalStep(target, current({})).practice.action, 'more');
  assert.equal(courseFinalStep(target, current({ freshFinal: false, canRetryFinal: false })), undefined);
  assert.equal(courseFinalStep(target, current({ declined: true })), undefined);
  const active = current({ activeFinal: true, freshFinal: false });
  active.view = { ...active.view, step: 'question', actions: ['answer', 'skip'] };
  assert.equal(courseFinalStep(target, active).practice.testing, true);
});

test('Старое состояние только со словами и кандзи сохраняет доступ к первому итогу', async () => {
  using database = new DatabaseSync(':memory:');
  const game = setup(database);
  const view = await game.get();
  const old = { preparation: { phase: 'complete', step: 'summary' } };
  openWishesProgress(database).record(game.payload(view, 'fixture'), () => old, topicId);
  assert.equal(game.recommendation().kind, 'course-final');
  assert.equal((await game.get('final')).canDeclineCourseFinal, true);
});

test('После пройденного говорения текстовый выход разрешён при пропущенном аудировании этой темы', async () => {
  using database = new DatabaseSync(':memory:');
  const game = setup(database, true);
  game.passed.delete(example + 'listening');
  game.passed.add(example + 'speaking');
  assert.equal(game.recommendation().skillId, 'listening');
  const offered = await game.get('final-text');
  assert.equal(offered.canDeclineCourseFinal, true);
  await game.act(offered, 'continue-course-final-text', { courseFinal: 'final-text' });
  assert.equal(game.recommendation().kind, 'course-final');
  assert.equal(game.passed.has(example + 'listening'), false);
  assert.equal(textCourseFinal({ kind: 'recovery-practice', skillId: 'listening', topicId: nextTopicId },
    game.recommendation(), topicId), undefined);
});
