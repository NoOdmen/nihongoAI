import { entryGuard } from './fixtures/plan.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { loadCourse } from '../lib/course.mjs';
import { loadSourceRegistry } from '../lib/source-registry.mjs';
import { verifyCourseAssessment } from '../lib/course-assessment.mjs';
import { loadCourseCoverage } from '../lib/course-coverage.mjs';
import { loadRecoveryEditions } from '../lib/recovery-editions.mjs';
import { recoveryPracticeKey } from '../lib/recovery-practice.mjs';
import { loadRecoveryTransfers } from '../lib/recovery-transfer.mjs';
import { coursePracticeRoute } from '../lib/recovery-next-step.mjs';
import { courseTopicPosition, minnaCoursePositions } from '../lib/minna-sequence.mjs';
import { studyEnding, studyStep } from '../public/sensei-session.js';
import { practiceTopics } from '../public/practice-topics.js';
import { launch } from '../scripts/qa-server.mjs';
import { bindAttempt } from './fixtures/attempt.mjs';
import { practiceBinding } from './fixtures/recovery-practice.mjs';

const root = resolve(import.meta.dirname, '..');
const knowledge = join(root, 'knowledge');
const course = loadCourse(join(root, 'public/course.json'));
const registry = loadSourceRegistry(join(knowledge, 'sources.json'));
const coverage = loadCourseCoverage(join(knowledge, 'coverage.json'), course, verifyCourseAssessment(course, registry));
const { current: bank, practice } = loadRecoveryEditions(knowledge, coverage, registry);
const checks = loadRecoveryTransfers(knowledge, registry, bank, practice).byTopic;
const practicePages = new Map(practiceTopics.map(({ topicId, page }) => [topicId, page]));
const wishesTopic = 'n5-wishes-and-purpose';
const obligationsTopic = 'n4-negative-requests-and-obligations';

function coursePracticeHref(step) {
  return '#/recovery-practice/' + step.blockId + '?from=course';
}

function assertPreparationLink(step) {
  const [path, query] = studyStep(step, course).href.split('?');
  assert.equal(path, '#/lesson-preparation/' + step.topicId);
  const origin = coursePracticeHref(step);
  assert.equal(new URLSearchParams(query).get('origin'), origin);
  return origin;
}

async function completeKanaFoundations(api, profileId) {
  const base = JSON.parse(await readFile(join(knowledge, 'foundations.json'), 'utf8'));
  const reading = JSON.parse(await readFile(join(knowledge, 'foundations-reading.json'), 'utf8'));
  const path = 'foundations?route=kana';
  const { attemptContext, version } = await api(path);
  for (const unit of [...base.units.slice(0, 2), ...reading.units, ...base.units.slice(2)]) {
    for (const item of unit.probeId ? [unit.exercises[0]] : unit.exercises) {
      await api(path, { profileId, version, attemptContext, attemptRevision: 0, exerciseId: item.id,
        requestId: randomUUID(), answer: item.answers[0] });
    }
  }
  assert.equal((await api(path)).remaining, 0);
}

test('После письменности можно начать основную цель без обязательных старых сцен', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'nihongo-intro-'));
  const server = await launch(root, dir);
  t.after(async () => {
    await server.stop();
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  async function api(path, body) {
    const response = await fetch(server.url + '/api/' + path, body && {
      method: path === 'learning-entry' ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const data = await response.json();
    assert.equal(response.status, 200, JSON.stringify(data).slice(0, 150));
    return data;
  }
  const { profileId } = await api('session');
  await api('learning-entry', { ...await entryGuard(server), profileId, path: 'beginner', previousLevel: null });
  await completeKanaFoundations(api, profileId);
  const lateTopic = 'n4-plain-forms-and-plans';
  const later = practice.byTopicSkill.get(lateTopic + ':writing');
  const view = await api('recovery-practice?block=' + later.id);
  const accepted = await api('recovery-practice', {
    profileId, requestId: randomUUID(), blockId: later.id, version: later.version, exerciseId: later.exercise.id,
    answer: '日本語を勉強します。', ...practiceBinding(view),
  });
  assert.equal(accepted.feedback.status, 'review');
  for (const plan of ['study-plan?mode=today&home=1', 'study-plan?mode=today', 'study-plan', 'sensei-session']) {
    const first = (await api(plan)).steps[0];
    assert.equal(first.topicId, 'n5-nominal-identity');
    assert.equal(first.action, 'course');
  }
  assert.deepEqual((await api('progress/export')).attempts, []);
});

test('Сохранённая практика позднего урока оставляет добавленные этапы раннего урока по выбору', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'nihongo-later-practice-'));
  const server = await launch(root, dir);
  t.after(async () => {
    await server.stop();
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  async function api(path, body, method = 'POST') {
    const response = await fetch(server.url + '/api/' + path, body && {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const data = await response.json();
    assert.equal(response.status, 200, JSON.stringify(data).slice(0, 250));
    return data;
  }

  const { profileId } = await api('session');
  await api('learning-entry', { ...await entryGuard(server), profileId, path: 'beginner', previousLevel: null }, 'PUT');
  await completeKanaFoundations(api, profileId);
  const topicId = 'n5-nominal-identity';
  const grammar = practice.byTopicSkill.get(recoveryPracticeKey(topicId, 'grammar'));
  const reading = practice.byTopicSkill.get(recoveryPracticeKey(topicId, 'reading'));
  const preparationPath = 'lesson-preparation?topic=' + topicId;
  const plans = () => Promise.all(['study-plan?mode=today&home=1', 'study-plan?mode=today', 'sensei-session'].map(path => api(path)));
  const links = plans => plans.map(plan => studyStep(plan.steps[0], course).href);
  const practiceAction = (page, view, action, extra = {}) => api(page, {
    profileId, version: view.version, revision: view.revision, attemptContext: view.attemptContext,
    action, requestId: randomUUID(), ...extra,
  });
  const later = await api('requests');
  assert.equal(later.revision, 0);
  assert.ok(later.actions.includes('start'));
  const before = await plans();
  for (const plan of before) {
    assert.equal(plan.steps[0].blockId, grammar.id);
    assert.deepEqual(plan.steps[0].preparation, { phase: 'words', action: 'start' });
    assertPreparationLink(plan.steps[0]);
  }
  const words = await api(preparationPath);
  const origin = coursePracticeHref({ blockId: grammar.id });
  const wordsInProgress = await practiceAction('lesson-preparation', words, 'next', {
    topicId, itemId: words.itemId, origin,
  });
  assert.equal(wordsInProgress.phase, 'words');
  for (const plan of await plans()) assert.deepEqual(plan.steps[0].preparation, { phase: 'words', action: 'resume' });

  const question = await practiceAction('requests', later, 'start');
  assert.equal(question.question.id, 'requests-intro-01');
  const lateAnswer = await practiceAction('requests', question, 'answer', {
    questionId: question.question.id, answer: 'Посмотреть на зелёный знак.',
  });
  assert.equal(lateAnswer.feedback.status, 'correct');
  const afterWords = await plans();
  const kanji = await practiceAction('lesson-preparation', wordsInProgress, 'skip-phase', {
    topicId, itemId: wordsInProgress.itemId, origin,
  });
  assert.equal(kanji.phase, 'kanji');
  const after = await plans();
  for (const plan of after) {
    assert.equal(plan.steps[0].blockId, grammar.id);
    assert.ok(plan.preparations.some(item => item.topicId === topicId && item.phase === 'kanji'));
  }
  assert.deepEqual(await api(preparationPath), kanji);
  assert.equal((await api('identity')).stats.answered, 0);
  assert.deepEqual((await api('progress/export')).recoveryPractice?.attempts ?? [], []);

  const grammarView = await api('recovery-practice?block=' + grammar.id);
  const accepted = await api('recovery-practice', {
    profileId, requestId: randomUUID(), blockId: grammar.id, version: grammar.version,
    exerciseId: grammar.exercise.id, answer: grammar.exercise.answers[0], ...practiceBinding(grammarView),
  });
  assert.equal(accepted.feedback.status, 'correct');
  assert.equal(accepted.route.next.id, reading.id);
  const next = await plans();
  for (const plan of next) {
    assert.equal(plan.steps[0].blockId, reading.id);
    assert.equal(plan.identity.action, 'start');
  }
  assert.deepEqual(await api('requests'), lateAnswer);
  assert.deepEqual((await api('progress/export')).recoveryPractice.attempts.map(item => item.blockId), [grammar.id]);
  assert.deepEqual({
    grammarFromWords: links(afterWords), grammarFromKanji: links(after),
    reading: links(next), feedbackStep: accepted.route.next.step,
  }, {
    grammarFromWords: afterWords.map(() => origin), grammarFromKanji: after.map(() => origin),
    reading: next.map(() => coursePracticeHref({ blockId: reading.id })),
    feedbackStep: undefined,
  });
});

test('После вводного курса план следует Minna до открытого пробела или входных проб N4', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'nihongo-continuation-'));
  let server = await launch(root, dir);
  t.after(async () => {
    await server.stop();
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  async function send(path, body, method = 'POST') {
    return fetch(server.url + '/api/' + path, body ? {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    } : undefined);
  }
  async function request(...args) {
    const response = await send(...args);
    const data = await response.json();
    assert.equal(response.status, 200, JSON.stringify(data).slice(0, 250));
    return data;
  }
  const todayStep = async () => (await request('study-plan?mode=today')).steps[0];
  const preparationView = topicId => request('lesson-preparation?' + new URLSearchParams({ topic: topicId }));
  const preparationAction = (view, action, origin) => request('lesson-preparation', {
    topicId: view.topicId, profileId: view.profileId, attemptContext: view.attemptContext,
    version: view.version, revision: view.revision, requestId: randomUUID(), itemId: view.itemId, action, origin,
  });
  async function courseEvidence() {
    const { attempts, recovery, recoveryPractice, recoveryTransfers } = await request('progress/export');
    return { attempts, recovery, recoveryPractice, recoveryTransfers };
  }
  async function completePractice(page, step) {
    const expected = { page, action: 'start', phase: 'intro' };
    assert.deepEqual(step.practice, expected);
    const afterMedia = step.kind === 'course-final';
    const assertStep = async (action, phase, testing = false) => {
      const current = await todayStep();
      if (afterMedia) {
        if (!action) return assert.notEqual(current.topicId, step.topicId);
        assert.equal(current.kind, 'course-final');
        assert.equal(current.topicId, step.topicId);
      }
      assert.equal(current.blockId, step.blockId);
      assert.deepEqual(current.practice, action ? { page, action, phase, ...(afterMedia && testing && { testing: true }) } : undefined);
    };
    const before = await courseEvidence();
    const items = (await Promise.all(['start', 'core', 'application', 'assessment'].map(async name =>
      JSON.parse(await readFile(join(knowledge, page + '-' + name + '.json'), 'utf8')).items))).flat();
    const bank = new Map(items.map(item => [item.id, item]));
    let view = await request(page);
    const act = async (action, details) => {
      const { attemptContext, profileId, version, revision } = view;
      view = await request(page, { profileId, attemptContext, version, revision, requestId: randomUUID(), action, ...details });
    };
    const seen = new Set();
    for (const phase of ['start', 'test']) {
      await act(phase);
      await assertStep('resume', 'question', phase === 'test');
      while (view.step === 'question') {
        const item = bank.get(view.question.id);
        assert.ok(!seen.has(item.id));
        seen.add(item.id);
        assert.equal(item.section === 'final', phase === 'test');
        if (item.kind === 'speak') await act('reveal');
        else await act('answer', { questionId: item.id, answer: item.answers[0] });
        if (phase === 'test') {
          assert.equal(view.help, undefined);
          assert.equal(view.feedback, undefined);
        } else {
          assert.equal(view.step, 'feedback');
          if (seen.size === 1) await assertStep('resume', 'feedback');
          await act('next');
        }
      }
      assert.equal(view.step, 'summary');
      assert.equal(view.stats.mastered, false);
      if (phase === 'start') {
        assert.equal(seen.size, 24);
        // В самостоятельной тренировке тест доступен сразу. В курсе сначала идут
        // оставшиеся учебные блоки. Уже открытую форму по-прежнему можно продолжить.
        assert.ok(view.actions.includes('test'));
        if (afterMedia) await assertStep('test', 'summary');
        else {
          assert.equal(step.skillId, 'reading');
          await assertStep();
        }
      }
    }
    assert.equal(view.stats.finalPassed, true);
    assert.ok(view.dueAt);
    assert.equal(seen.size, 33);
    // Waiting for the delayed check must not hold back the original reading lesson.
    await assertStep();
    assert.deepEqual(await courseEvidence(), before);
  }

  async function skipPreparation(step) {
    const { preparation, ...grammar } = step;
    assert.equal(grammar.kind, 'recovery-practice');
    assert.equal(grammar.skillId, 'grammar');
    assert.deepEqual(preparation, { phase: 'words', action: 'start' });
    assert.deepEqual((await request('sensei-session')).steps[0], step);
    const origin = assertPreparationLink(step);
    const before = await courseEvidence();
    const entry = await preparationView(grammar.topicId);
    assert.equal(entry.step, 'study');
    assert.deepEqual(await todayStep(), step);

    const page = practicePages.get(grammar.topicId);
    const words = await preparationAction(entry, 'next', page ? '#/' + page + '?session=20&remaining=7' : origin);
    assert.equal(words.phase, 'words');
    const wordsStep = await todayStep();
    assert.deepEqual(wordsStep, { ...grammar, preparation: { phase: 'words', action: 'resume' } });
    assert.equal(assertPreparationLink(wordsStep), origin);

    const kanji = await preparationAction(words, 'skip-phase', origin);
    assert.equal(kanji.phase, 'kanji');
    const kanjiStep = await todayStep();
    assert.deepEqual(kanjiStep, { ...grammar, preparation: { phase: 'kanji', action: 'resume' } });
    assert.equal(assertPreparationLink(kanjiStep), origin);

    const summary = await preparationAction(kanji, 'skip-phase', origin);
    assert.deepEqual([summary.phase, summary.step], ['complete', 'summary']);
    assert.equal(summary.stats.answered, 0);
    assert.equal(summary.stats.correct, 0);
    assert.ok(summary.stats.skipped > 0);
    assert.deepEqual(await todayStep(), grammar);
    assert.deepEqual((await request('sensei-session')).steps[0], grammar);
    assert.equal(studyStep(grammar, course).href, origin);
    assert.deepEqual(await courseEvidence(), before);
    return grammar;
  }
  const { profileId } = await request('session');
  await request('learning-entry', { ...await entryGuard(server), profileId, path: 'beginner', previousLevel: null }, 'PUT');
  const foundations = JSON.parse(await readFile(join(knowledge, 'foundations.json'), 'utf8'));
  assert.equal((await request('study-plan?mode=today')).steps[0].kind, 'foundations');
  const earlyPath = 'recovery?skill=reading&level=N5&purpose=n4-entry&topic=';
  const earlyTopic = 'n5-actions-and-invitations';
  const early = await request(earlyPath + earlyTopic);
  assert.equal(early.target.entryStatus, 'entry-check-changed');
  const earlyStart = { profileId, skillId: 'reading', attemptContext: early.attemptContext,
    version: early.startVersion, revision: early.startRevision, requestId: randomUUID(), action: 'start',
    topicId: earlyTopic, level: 'N5', purpose: 'n4-entry' };
  assert.equal((await send(earlyPath + earlyTopic, earlyStart)).status, 409);
  const legacy = 'n5-message-and-dialogue';
  assert.equal((await request(earlyPath + legacy)).target.entryStatus, 'entry-check-changed');
  assert.equal((await send(earlyPath + legacy, { ...earlyStart, topicId: legacy })).status, 400);
  const { attemptContext } = await request('foundations');
  for (const unit of foundations.units) for (const item of unit.exercises) {
    await request('foundations', { profileId, attemptContext, attemptRevision: 0, version: foundations.version, requestId: randomUUID(),
      exerciseId: item.id, answer: item.answers[0] });
  }
  for (const lesson of course.lessons) for (const item of lesson.exercises) {
    await request('attempts', await bindAttempt(server.url, { requestId: randomUUID(),
      mode: 'lesson', exerciseId: item.id, answer: item.answers[0] }));
  }
  const positions = minnaCoursePositions();
  const n4Position = positions.findIndex(position => position.topicIds.includes('n4-requests-help-and-actions'));
  assert.ok(n4Position > 0);
  const positionsBeforeN4 = positions.slice(0, n4Position);
  const opening = positionsBeforeN4.findIndex(position => !position.topicIds.length);
  const preceding = opening < 0 ? positionsBeforeN4 : positionsBeforeN4.slice(0, opening);
  const targets = preceding.flatMap(position => position.topicIds.map(id => bank.topics.get(id)));
  assert.ok(targets.length > 0);
  assert.equal(targets[0].id, 'n5-nominal-identity');
  assert.ok(targets.some(topic => topic.id === wishesTopic));
  const order = new Set();
  const remaining = new Set(targets.flatMap(topic => coursePracticeRoute({
    topic, written: checks.get(topic.id).requiredBlocks, byTopicSkill: practice.byTopicSkill, voiceAvailable: false,
  }).steps.map(item => item.id)));
  const finished = new Set(course.lessons.map(item => item.id));
  const originalCount = remaining.size;
  let previous;
  while (remaining.size) {
    const step = await todayStep();
    assert.equal(step.action, 'course');
    assert.ok(remaining.delete(step.blockId), step.blockId);
    assert.equal(courseTopicPosition(step.topicId)?.kind, 'goal');
    order.add(step.topicId);
    if (previous?.route.next) assert.equal(previous.route.next.id, step.blockId);
    if (practicePages.has(step.topicId) && step.skillId === 'reading') {
      await completePractice(practicePages.get(step.topicId), step);
    }
    else assert.equal(step.practice, undefined);
    const path = 'recovery-practice?block=' + step.blockId;
    if (step.topicId === wishesTopic && step.skillId === 'grammar') {
      const before = await courseEvidence();
      await request('learning-entry', { ...await entryGuard(server), profileId, path: 'returning', previousLevel: 'N5',
        target: { topicId: wishesTopic, skillId: 'grammar' } }, 'PUT');
      const selected = (await request('study-plan?mode=today')).steps.find(item => item.selected);
      assert.equal(selected?.kind, 'recovery-check');
      assert.equal(selected.topicId, wishesTopic);
      assert.equal(selected.skillId, 'grammar');
      assert.equal(selected.preparation, undefined);
      await request('learning-entry', { ...await entryGuard(server), profileId, path: 'beginner', previousLevel: null }, 'PUT');
      assert.deepEqual(await courseEvidence(), before);
      assert.deepEqual(await todayStep(), step);
    }
    if (practicePages.has(step.topicId) && step.skillId === 'grammar') {
      await skipPreparation(step);
    } else {
      assert.equal(step.preparation, undefined);
    }
    let open = await request(path);
    const item = practice.blocks.get(step.blockId);
    const body = { profileId, requestId: randomUUID(), blockId: item.id, version: item.version,
      exerciseId: item.exercise.id, answer: item.exercise.answers[0], ...practiceBinding(open) };
    if (!previous) {
      assert.equal((await request('study-plan')).steps.find(s => s.action === 'course').blockId, step.blockId);
      assert.equal((await send('recovery-practice', { ...body, attemptContext: undefined })).status, 409);
      const competing = { ...body, requestId: randomUUID() };
      const pair = await Promise.all([send('recovery-practice', body), send('recovery-practice', competing)]);
      assert.deepEqual(pair.map(response => response.status).sort(), [200, 409]);
      if (pair[1].ok) body.requestId = competing.requestId;
      assert.deepEqual(await request('recovery-practice', body), await pair.find(r => r.ok).json());
      await server.stop();
      server = await launch(root, dir);
      assert.equal((await send('recovery-practice', body)).status, 409);
      open = await request(path);
      assert.equal(open.feedback.status, 'correct');
      previous = open;
    } else {
      previous = await request('recovery-practice', body);
    }
    assert.equal(previous.feedback.status, 'correct');
    const written = checks.get(step.topicId).requiredBlocks;
    assert.deepEqual(previous.delayedCheck.requiredSkills, written.map(item => item.skillId));
    if (previous.delayedCheck.status === 'waiting') {
      finished.add(step.topicId);
    }
  }
  assert.equal(finished.size, course.lessons.length + targets.length);
  assert.deepEqual([...order], targets.map(topic => topic.id));
  assert.equal((await request('progress/export')).recoveryPractice.attempts.length, originalCount);
  t.diagnostic('Тем ' + targets.length + ', блоков ' + originalCount);

  if (opening >= 0) {
    for (const path of ['study-plan?mode=today&home=1', 'study-plan?mode=today', 'study-plan', 'sensei-session']) {
      const plan = await request(path);
      assert.deepEqual(plan.ending.minna, {
        edition: 2, volume: 'I', lesson: positionsBeforeN4[opening].lesson, title: positionsBeforeN4[opening].title,
      });
      assert.equal(plan.ending.status, 'course-gap');
      assert.equal(studyEnding(plan.ending, course).href, '#/coverage');
      assert.ok(plan.steps.every(step => ['errors', 'cards', 'transfers'].includes(step.kind)));
      assert.equal(plan.nextRecovery, undefined);
      assert.equal(plan.nextLesson, undefined);
    }
    const manualTopic = 'n4-requests-help-and-actions';
    const before = await request('progress/export');
    const manual = await request('recovery?skill=grammar&level=N4&topic=' + manualTopic);
    assert.equal(manual.target.id, manualTopic);
    assert.ok(manual.target.remaining > 0);
    const target = { topicId: manualTopic, skillId: 'grammar' };
    await request('learning-entry', {
      ...await entryGuard(server), profileId, path: 'returning', previousLevel: 'N4', target,
    }, 'PUT');
    const planned = (await request('study-plan?mode=today')).steps.find(step => step.selected);
    assert.deepEqual([planned.kind, planned.topicId, planned.skillId], ['recovery-check', manualTopic, 'grammar']);
    const after = await request('progress/export');
    for (const key of ['attempts', 'recovery', 'recoveryPractice']) assert.deepEqual(after[key], before[key]);
    return;
  }

  const topicId = 'n5-actions-and-invitations';
  const level = 'N5';
  const purpose = 'n4-entry';
  const planPaths = ['study-plan?mode=today&home=1', 'study-plan?mode=today', 'study-plan', 'sensei-session'];
  const plans = () => Promise.all(planPaths.map(path => request(path)));
  const assertPlan = async (kind, skillId, action, expectedPurpose = purpose) => {
    const snapshots = await plans();
    const suggestions = snapshots.map(plan => plan.steps.find(step =>
      step.kind === 'recovery-check' || step.kind === 'recovery-practice' || step.kind === 'course-final') ?? plan.nextRecovery);
    for (const step of suggestions) {
      assert.equal(step?.kind, kind);
      assert.equal(step.skillId, skillId);
      assert.equal(step.action, action);
      assert.equal(step.purpose, expectedPurpose ?? undefined);
      if (action !== 'course' || skillId !== 'grammar') assert.equal(step.preparation, undefined);
    }
    assert.deepEqual(suggestions, suggestions.map(() => suggestions[0]));
    assert.equal(snapshots[0].stateRevision, snapshots[0].homeSnapshot.stateRevision);
    return suggestions[0];
  };
  const path = (skill, scoped) => 'recovery?' + new URLSearchParams({
    skill, level, topic: topicId, ...(scoped ? { purpose } : {}),
  });
  const act = (view, action, fields = {}, scoped = true) => request(path(view.skillId, scoped), {
    profileId, skillId: view.skillId, attemptContext: view.attemptContext,
    version: action === 'start' ? view.startVersion : view.version,
    revision: action === 'start' ? view.startRevision : view.revision,
    requestId: randomUUID(), action, ...fields,
  });
  const openCheck = (view, scoped = true) => act(view, 'start', { topicId, level, ...(scoped ? { purpose } : {}) }, scoped);
  const answerCheck = (view, answer, scoped = true) => act(view, 'answer', { exerciseId: view.question.id, answer }, scoped);
  const correct = view => bank.questions.get(view.question.id).answers[0];

  assert.equal((await request('recovery')).voice.transcription, false);
  const first = await assertPlan('recovery-check', 'reading', 'start');
  assert.equal(first.topicId, topicId);
  assert.equal(studyStep(first, course).href, '#/recovery/reading?' + new URLSearchParams({ level, topic: topicId, purpose }));
  // Two voluntary full answers cannot substitute for a later assigned writing check.
  const ordinary = await request(path('writing', false));
  assert.equal(ordinary.target.remaining, 4);
  let writing = await openCheck(ordinary, false);
  assert.equal(writing.progress.limit, 2);
  for (let count = 0; count < 2; count++) {
    assert.equal(writing.question.ja, '');
    writing = await act(await answerCheck(writing, correct(writing), false), 'advance', {}, false);
  }
  assert.equal(writing.step, 'complete');
  assert.equal(writing.purpose, undefined);
  assert.equal((await request(path('writing', false))).target.remaining, 2);
  assert.equal((await request(path('writing', true))).target.remaining, 4);

  for (const skill of ['reading', 'listening']) {
    await assertPlan('recovery-check', skill, 'start');
    let active = await openCheck(await request(path(skill, true)));
    assert.equal(active.question.practice, false);
    assert.equal(active.progress.limit, 1);
    await assertPlan('recovery-check', skill, 'resume');
    active = await answerCheck(active, correct(active));
    assert.equal(active.feedback.status, 'correct');
    if (skill === 'reading') {
      // The next skill cannot start until this feedback has been acknowledged.
      const stale = await request(path('listening', true));
      assert.equal(stale.target.entryStatus, 'entry-check-changed');
      const response = await send(path('listening', true), {
        profileId, skillId: 'listening', attemptContext: stale.attemptContext, version: stale.startVersion,
        revision: stale.startRevision, requestId: randomUUID(), action: 'start', topicId, level, purpose,
      });
      assert.equal(response.status, 409);
    }
    assert.equal((await act(active, 'advance')).step, 'complete');
  }
  await assertPlan('recovery-check', 'writing', 'start');
  writing = await openCheck(await request(path('writing', true)));
  assert.equal(writing.question.id, 'recovery-n5-invitation-writing-invite-tennis');
  assert.equal(writing.question.ja, '');
  const failed = await answerCheck(writing, 'おはようございます。');
  assert.equal(failed.feedback.status, 'incorrect');
  await assertPlan('recovery-check', 'writing', 'resume');
  assert.equal((await act(failed, 'advance')).step, 'complete');
  const practiceStep = await assertPlan('recovery-practice', 'writing');
  assert.match(studyStep(practiceStep, course).href, /[?&]purpose=n4-entry$/u);
  const repair = practice.blocks.get(practiceStep.blockId);
  assert.equal(repair.topicId, topicId);
  const preview = await request(path('writing', true));
  assert.equal(preview.target.entryStatus, 'recovery-practice');
  const skippedPractice = await send(path('writing', true), {
    profileId, skillId: 'writing', attemptContext: preview.attemptContext, version: preview.startVersion,
    revision: preview.startRevision, requestId: randomUUID(), action: 'start', topicId, level, purpose,
  });
  assert.equal(skippedPractice.status, 409);

  const block = await request('recovery-practice?block=' + repair.id);
  const fixed = await request('recovery-practice', {
    profileId, requestId: randomUUID(), blockId: repair.id, version: repair.version, exerciseId: repair.exercise.id,
    answer: repair.exercise.answers[0], ...practiceBinding(block),
  });
  assert.equal(fixed.feedback.status, 'correct');
  assert.ok(fixed.feedback.createdAt > failed.feedback.at);
  const recheck = await assertPlan('recovery-check', 'writing', 'recheck');
  await server.stop();
  server = await launch(root, dir);
  assert.deepEqual(await assertPlan('recovery-check', 'writing', 'recheck'), recheck);
  writing = await openCheck(await request(path('writing', true)));
  assert.equal(writing.question.id, 'recovery-n5-invitation-writing-agree-to-rest');
  assert.equal(writing.question.practice, false);
  assert.equal(writing.question.ja, '');
  assert.ok(!writing.question.prompt.includes(correct(writing).replace(/[。？?]$/u, '')));
  const passed = await answerCheck(writing, correct(writing));
  assert.equal(passed.feedback.status, 'correct');
  await assertPlan('recovery-check', 'writing', 'resume');
  assert.equal((await act(passed, 'advance')).step, 'complete');

  const next = await assertPlan('recovery-practice', 'grammar', 'course');
  assert.equal(next.topicId, 'n4-requests-help-and-actions');
  assert.equal(next.level, 'N4');
  assert.match(next.reason, /Пройдены входные пробы чтения, аудирования и письма/u);
  const grammar14 = await skipPreparation(next);
  assert.deepEqual(studyStep(grammar14, course), {
    href: coursePracticeHref(grammar14), label: 'Начать N4',
  });
  const review = await request('sensei-session?review=1');
  assert.ok(review.steps.every(step => step.purpose !== purpose));
  assert.ok(review.steps.every(step => step.preparation === undefined));
  const isN5Practice = attempt => bank.topics.get(practice.blocks.get(attempt.blockId).topicId).level === 'N5';
  const beforeN4 = await request('progress/export');
  assert.ok(beforeN4.recoveryPractice.attempts.every(isN5Practice));
  const solveN4 = async blockId => {
    const item = practice.blocks.get(blockId);
    const view = await request('recovery-practice?block=' + blockId);
    const accepted = await request('recovery-practice', {
      profileId, requestId: randomUUID(), blockId, version: item.version, exerciseId: item.exercise.id,
      answer: item.exercise.answers[0], ...practiceBinding(view),
    });
    assert.equal(accepted.feedback.status, 'correct');
    return accepted;
  };
  await solveN4(grammar14.blockId);
  const n4Reading = await assertPlan('recovery-practice', 'reading', 'course', null);
  assert.equal(n4Reading.topicId, next.topicId);
  assert.equal(n4Reading.level, 'N4');
  await completePractice('requests', n4Reading);
  const afterN4 = await request('progress/export');
  assert.deepEqual(afterN4.recoveryPractice.attempts.filter(isN5Practice), beforeN4.recoveryPractice.attempts);
  assert.deepEqual(afterN4.recovery, beforeN4.recovery);
  const routeN4 = coursePracticeRoute({ topic: bank.topics.get(next.topicId), voiceAvailable: false,
    written: checks.get(next.topicId).requiredBlocks, byTopicSkill: practice.byTopicSkill }).steps;
  const listening14 = practice.byTopicSkill.get(recoveryPracticeKey(next.topicId, 'listening'));
  assert.equal(routeN4.at(-1).id, listening14.id);
  for (const item of routeN4.slice(1, -1)) await solveN4(item.id);
  const beforeFallback = await courseEvidence();
  const media = await request('recovery-practice?block=' + listening14.id);
  assert.equal(media.feedback, null);
  assert.deepEqual(await courseEvidence(), beforeFallback);
  await solveN4(listening14.id);
  const nextTopic = await assertPlan('recovery-practice', 'grammar', 'course', null);
  assert.equal(nextTopic.topicId, 'n4-permission-and-state');
  assert.equal(media.route.skip.id, nextTopic.blockId);
  assert.deepEqual(media.route.skip.step.preparation, nextTopic.preparation);
  assert.equal(assertPreparationLink(media.route.skip.step), coursePracticeHref(nextTopic));

  const textFallbackTopic = 'n4-goals-and-efforts';
  const causesTopic = 'n4-causes-and-reactions';
  const legacyCausesTopic = 'n4-reasons-and-short-story';
  const secondVolumeExtension = ['n4-resulting-states-and-mishaps', 'n4-preparations-and-arrangements',
    'n4-intentions-and-schedules', 'n4-advice-and-probability', 'n4-signs-and-messages', 'n4-instructions-and-order',
    'n4-conditions-and-advice', textFallbackTopic, 'n4-passive-events',
    'n4-actions-as-topics', causesTopic, 'n4-indirect-questions-and-trials',
    'n4-polite-gifts-and-help', 'n4-purpose-and-use', 'n4-appearances-and-returns',
    'n4-excess-ease-and-change', 'n4-contingencies-and-setbacks', 'n4-stages-and-expectations',
    'n4-reports-and-clues', 'n4-instructions-and-permission', 'n4-respectful-actions', 'n4-humble-messages'];
  for (const topicId of ['n4-permission-and-state', 'n4-sequences-and-descriptions', obligationsTopic, 'n4-abilities-and-hobbies',
    'n4-experience-and-changes', 'n4-plain-conversation', 'n4-opinions-and-quotes', 'n4-noun-modifiers',
    'n4-time-and-results', 'n4-favors-and-gifts', 'n4-conditional-plans',
    'n4-explanations-and-help', 'n4-potential-and-perception', 'n4-habits-and-reasons', ...secondVolumeExtension]) {
    if (topicId === causesTopic) {
      const legacy = practice.byTopicSkill.get(recoveryPracticeKey(legacyCausesTopic, 'grammar'));
      await solveN4(legacy.id);
    }
    const steps = coursePracticeRoute({ topic: bank.topics.get(topicId), voiceAvailable: false,
      written: checks.get(topicId).requiredBlocks, byTopicSkill: practice.byTopicSkill }).steps;
    assert.equal(steps[0].skillId, 'grammar');
    for (const block of steps) {
      const offered = await assertPlan('recovery-practice', block.skillId, 'course', null);
      assert.equal(offered.topicId, topicId);
      assert.equal(offered.blockId, block.id);
      if (block.skillId === 'grammar' && topicId !== obligationsTopic) {
        const grammar = await skipPreparation(offered);
        assert.equal(studyStep(grammar, course).label, 'Продолжить курс');
      }
      if (block.skillId === 'grammar' && topicId === obligationsTopic) {
        assert.deepEqual(offered.preparation, { phase: 'words', action: 'start' });
        const origin = assertPreparationLink(offered);
        const savedPreparation = await preparationAction(await preparationView(topicId), 'next', origin);
        const resumed = await assertPlan('recovery-practice', 'grammar', 'course', null);
        assert.deepEqual(resumed.preparation, { phase: 'words', action: 'resume' });

        const opened = await request('recovery-practice?block=' + block.id);
        const { exercise, version } = practice.blocks.get(block.id);
        const answer = exercise.options.find(option => !exercise.answers.includes(option));
        const attempted = await request('recovery-practice', {
          profileId, blockId: block.id, version, exerciseId: exercise.id,
          requestId: randomUUID(), answer, ...practiceBinding(opened),
        });
        assert.equal(attempted.feedback.status, 'incorrect');
        const kept = await assertPlan('recovery-practice', 'grammar', 'course', null);
        assert.equal(kept.blockId, block.id);
        assert.equal(kept.preparation, undefined);
        assert.equal(studyStep(kept, course).href, origin);
        assert.deepEqual((await request('recovery-practice?block=' + block.id)).feedback, attempted.feedback);
        assert.deepEqual(await preparationView(topicId), savedPreparation);
      }
      if (block.skillId === 'reading' && secondVolumeExtension.includes(topicId)) {
        // Новые банки проходят отдельную приёмку. Здесь проверяем выход к тому же блоку курса.
        const page = practicePages.get(topicId);
        assert.ok(page, topicId);
        assert.deepEqual(offered.practice, { page, action: 'start', phase: 'intro' });
        assert.equal(studyStep(offered, course).courseHref, coursePracticeHref(offered));
      } else if (block.skillId === 'reading' && practicePages.has(topicId)) {
        await completePractice(practicePages.get(topicId), offered);
      }
      if (topicId === textFallbackTopic && block.skillId === 'listening') {
        const page = practicePages.get(topicId);
        const path = 'recovery-practice?block=' + block.id;
        const before = await courseEvidence();
        const media = await request(path);
        assert.equal(media.feedback, null);
        assert.equal(media.route.final.topicId, topicId);
        assert.equal(studyStep(media.route.final, course).href, '#/' + page + '?course=final-text');
        const view = await request(page + '?course=final-text');
        assert.equal(view.courseFinalTextAvailable, true);
        const { profileId, version, revision, attemptContext } = view;
        const command = { profileId, version, revision, attemptContext, action: 'continue-course-final-text',
          requestId: randomUUID(), courseFinal: 'final-text' };
        const skipped = await request(page, command);
        assert.deepEqual(await request(page, command), skipped);
        assert.equal(skipped.revision, view.revision + 1);
        assert.deepEqual(skipped.stats, view.stats);
        assert.equal(skipped.question, undefined);
        assert.equal(skipped.courseFinalTextAvailable, undefined);
        assert.equal((await request(path)).feedback, null);
        assert.deepEqual(await courseEvidence(), before);
      } else {
        await solveN4(block.id);
      }
    }
    if (secondVolumeExtension.includes(topicId)) {
      // Обход практики после грамматики не должен незаметно закрывать проверку после аудирования.
      const offered = await assertPlan('course-final', undefined, 'course', null);
      const page = practicePages.get(topicId);
      assert.equal(offered.topicId, topicId);
      assert.equal(studyStep(offered, course).href, '#/' + page + '?course=final');
      if (topicId === secondVolumeExtension[0]) {
        await server.stop();
        server = await launch(root, dir);
        assert.deepEqual(await assertPlan('course-final', undefined, 'course', null), offered);
        await completePractice(page, offered);
      } else {
        const before = await courseEvidence();
        const view = await request(page + '?course=final');
        assert.equal(view.canDeclineCourseFinal, true);
        const { profileId, version, revision, attemptContext } = view;
        const skip = { profileId, version, revision, attemptContext, action: 'decline-course-final',
          requestId: randomUUID(), courseFinal: 'final' };
        const skipped = await request(page, skip);
        assert.deepEqual(await request(page, skip), skipped);
        assert.equal(skipped.stats.answered, 0);
        assert.equal(skipped.stats.finalPassed, false);
        assert.equal(skipped.stats.mastered, false);
        assert.equal(skipped.question, undefined);
        assert.equal(skipped.dueAt, view.dueAt);
        if (topicId === secondVolumeExtension[1]) {
          await server.stop();
          server = await launch(root, dir);
          const reopened = await request(page + '?course=final');
          assert.equal(reopened.revision, skipped.revision);
          assert.deepEqual(reopened.stats, skipped.stats);
          assert.equal(reopened.canDeclineCourseFinal, undefined);
          assert.equal((await send(page, skip)).status, 409);
          const next = await assertPlan('recovery-practice', 'grammar', 'course', null);
          assert.equal(next.topicId, secondVolumeExtension[2]);
          // В обычном плане перед курсом могут стоять новые карточки.
          for (const path of planPaths.filter(path => path !== 'study-plan')) {
            assert.deepEqual((await request(path)).steps[0], next, path);
          }
        }
        assert.deepEqual(await courseEvidence(), before);
      }
    }
  }
  for (const plan of await plans()) {
    assert.notEqual(plan.ending?.status, 'course-gap');
    assert.notEqual(plan.nextRecovery?.kind, 'course-gap');
    assert.ok(!plan.ending?.minna || plan.ending.minna.lesson <= 50);
  }
  const oldPlans = await request('recovery?skill=grammar&level=N4&topic=n4-plain-forms-and-plans');
  assert.equal(oldPlans.target.id, 'n4-plain-forms-and-plans');
  assert.ok(oldPlans.target.remaining > 0);
  const oldCauses = await request('recovery?skill=grammar&level=N4&topic=' + legacyCausesTopic);
  assert.equal(oldCauses.target.id, legacyCausesTopic);
  assert.ok(oldCauses.target.remaining > 0);
  const reportedSpeech = await request('recovery?skill=writing&level=N3&topic=n3-reported-speech');
  assert.equal(reportedSpeech.target.id, 'n3-reported-speech');
  assert.ok(reportedSpeech.target.remaining > 0);
  const complexConditions = await request('recovery?skill=writing&level=N3&topic=n3-conditions-and-assumptions');
  assert.equal(complexConditions.target.id, 'n3-conditions-and-assumptions');
  assert.ok(complexConditions.target.remaining > 0);
  assert.deepEqual((await request('progress/export')).recovery, beforeN4.recovery);

  // Later independent errors in the same topic supersede the earlier correct result.
  let readingPreview = await request(path('reading', false));
  assert.equal(readingPreview.target.remaining, 3);
  while (readingPreview.target.remaining > 0) {
    let active = await openCheck(readingPreview, false);
    while (active.step === 'question') {
      const question = bank.questions.get(active.question.id);
      const wrong = question.options.find(option => !question.answers.includes(option));
      const feedback = await answerCheck(active, wrong, false);
      assert.equal(feedback.feedback.status, 'incorrect');
      active = await act(feedback, 'advance', {}, false);
    }
    readingPreview = await request(path('reading', false));
  }
  // Both entry questions survived all voluntary checks.
  for (const remaining of [2, 1]) {
    const extraRepair = await assertPlan('recovery-practice', 'reading');
    await solveN4(extraRepair.blockId);
    const finalCheck = await request(path('reading', true));
    assert.equal(finalCheck.target.remaining, remaining);
    const finalQuestion = await openCheck(finalCheck);
    assert.match(finalQuestion.question.id, /^recovery-minna-entry-reading-/u);
    const item = bank.questions.get(finalQuestion.question.id);
    const missed = await answerCheck(finalQuestion, item.options.find(option => !item.answers.includes(option)));
    assert.equal(missed.feedback.status, 'incorrect');
    assert.equal((await act(missed, 'advance')).step, 'complete');
  }
  const initialProblem = course.diagnostic[0];
  await request('attempts', await bindAttempt(server.url, { requestId: randomUUID(), mode: 'diagnostic',
    exerciseId: initialProblem.id, answer: initialProblem.options.find(option => !initialProblem.answers.includes(option)),
  }));
  for (const plan of await plans()) {
    assert.ok(plan.steps.some(step => step.kind === 'errors'));
    assert.ok(plan.steps.every(step => step.kind !== 'recovery-check' && step.kind !== 'recovery-practice'));
    assert.equal(plan.ending.status, 'entry-check-exhausted');
    assert.match(plan.ending.reason, /Осталось подтвердить чтение короткого сообщения/u);
    assert.equal(studyEnding(plan.ending, course).href, '#/coverage?level=N4');
  }
});
