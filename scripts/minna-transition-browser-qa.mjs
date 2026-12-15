import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadLearningContent } from '../lib/learning-content.mjs';
import { minnaCoursePositions } from '../lib/minna-sequence.mjs';
import { coursePracticeRoute, isN4EntryProbe } from '../lib/recovery-next-step.mjs';
import { launch } from './qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const playwright = process.env.NIHONGO_PLAYWRIGHT_PATH;
const { chromium } = await import(playwright
  ? pathToFileURL(resolve(playwright, 'index.mjs')).href : 'playwright-core');
const shared = process.argv[2] === '--shared-release';
if (shared && !process.argv[3]) throw Error('Укажите путь к общей сборке');
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-minna-transition-'));
const build = shared ? resolve(process.argv[3]) : join(workspace, 'release');
const dataDir = join(workspace, 'profile');
const lesson13 = 'n5-wishes-and-purpose';
const purpose = 'n4-entry';
const homePath = 'study-plan?mode=today&home=1';
const recoveryPanel = page => page.locator('#recovery-workspace .recovery-panel');
const practicePanel = page => page.locator('#recovery-practice-workspace');
const deepPracticePanel = page => page.locator('#wishes');
const preparationPanel = page => page.locator('#lesson-preparation');
const preparationAction = (page, action) => preparationPanel(page).locator(`[data-preparation-action="${action}"]`);
const submitCheck = page => recoveryPanel(page).locator('[data-recovery-form="answer"] button[type="submit"]');
const practicePath = id => 'recovery-practice?block=' + encodeURIComponent(id);
const practiceHash = id => '#/recovery-practice/' + encodeURIComponent(id) + '?from=course';
const preparationPath = topic => 'lesson-preparation?topic=' + encodeURIComponent(topic);
const preparationHash = step => '#/lesson-preparation/' + encodeURIComponent(step.topicId) +
  '?origin=' + encodeURIComponent(practiceHash(step.blockId));
const checkQuery = ({ skillId, level, topicId, purpose }) => new URLSearchParams({
  level, topic: topicId, ...(purpose ? { purpose } : {}),
});
const checkPath = scope => 'recovery?skill=' + encodeURIComponent(scope.skillId) + '&' + checkQuery(scope);
const checkHash = scope => '#/recovery/' + encodeURIComponent(scope.skillId) + '?' + checkQuery(scope);
const errors = [];
let server, browser;

async function api(path, body, method = 'POST') {
  const response = await fetch(server.url + '/api/' + path, body && {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const result = await response.json();
  assert.equal(response.status, 200, path + ' · ' + JSON.stringify(result).slice(0, 250));
  assert.equal(response.headers.get('cache-control'), 'no-store', path);
  return result;
}

function waitForPost(page, path, action) {
  return page.waitForResponse(response => {
    const request = response.request();
    return request.method() === 'POST' && response.url() === server.url + '/api/' + path &&
      (!action || request.postDataJSON().action === action);
  });
}

function waitForCheck(page, scope) {
  return page.waitForResponse(response => response.request().method() === 'GET' &&
    response.url() === server.url + '/api/' + checkPath(scope));
}

async function newPage(viewport) {
  const touch = viewport.width === 320;
  const context = await browser.newContext({ viewport, hasTouch: touch, isMobile: touch, serviceWorkers: 'block' });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.stack ?? error.message));
  return page;
}

async function homeAction(page, href) {
  const url = server.url + '/#/';
  if (page.url() === url) await page.reload();
  else await page.goto(url);
  const action = page.locator('#home-next-step a.button.primary[href="' + href + '"]');
  await action.waitFor();
  return action;
}

async function mobileLayout(page, action) {
  await action.scrollIntoViewIfNeeded();
  assert.deepEqual(await page.evaluate(() => ({
    width: document.documentElement.clientWidth,
    fits: document.documentElement.scrollWidth <= document.documentElement.clientWidth,
  })), { width: 320, fits: true });
  assert.equal(await action.isVisible(), true);
  assert.equal(await action.isEnabled(), true);
  const box = await action.boundingBox();
  assert.ok(box && box.width > 0 && box.height > 0 && box.x >= 0 && box.x + box.width <= 320 &&
    box.y < page.viewportSize().height && box.y + box.height > 0, 'Кнопка доступна в видимой области');
}

async function assertText(locator, expected) {
  await locator.waitFor();
  assert.equal(await locator.textContent(), expected);
}

async function activate(page, target) {
  if (page.viewportSize().width === 320) await target.tap();
  else await target.click();
}

async function openPreparation(page, step, surface = 'home') {
  const href = preparationHash(step);
  const touch = page.viewportSize().width === 320;
  let link;
  if (surface === 'today') {
    await page.goto(server.url + '/#/today');
    link = page.locator(`[data-today-primary][href="${href}"]`);
    await link.waitFor();
  } else {
    link = await homeAction(page, href);
  }
  const { phase, action } = step.preparation;
  const label = phase === 'kanji' ? 'кандзи' : 'слов';
  const name = action === 'resume' ? 'Продолжить изучение ' + label :
    phase === 'kanji' ? 'Изучить кандзи' : 'Изучить слова';
  await link.and(page.getByRole('link', { name, exact: true })).waitFor();
  if (touch) await mobileLayout(page, link);
  await activate(page, link);
  await preparationPanel(page).getByRole('heading', { name: phase === 'kanji' ? 'Кандзи' : 'Слова', exact: true }).waitFor();
  assert.equal(new URL(page.url()).hash, href);
}

async function pressPreparation(page, command, status = 200) {
  if (command === 'skip-phase') await activate(page, preparationAction(page, 'skip-phase'));
  const response = waitForPost(page, 'lesson-preparation', command);
  await activate(page, preparationAction(page, command === 'skip-phase' ? 'confirm-skip' : command));
  const saved = await response;
  assert.equal(saved.status(), status, command);
  await page.locator('#lesson-preparation[aria-busy="false"]').waitFor();
  return saved.json();
}

async function selectEntry({ path, previousLevel, target }) {
  const { profileId, attemptContext, learningEntry: previousEntry } = await api('session');
  return api('learning-entry', { profileId, attemptContext, previousEntry, path, previousLevel,
    ...(target ? { target } : {}) }, 'PUT');
}

async function assertPreparationStep(original, phase, action) {
  const { steps: [step] } = await api(homePath);
  assert.ok(step, original.blockId);
  const coordinates = ({ kind, skillId, blockId, topicId, level, purpose, action }) =>
    [kind, skillId, blockId, topicId, level, purpose, action];
  assert.deepEqual(coordinates(step), coordinates(original));
  assert.deepEqual(step.preparation, { phase, action });
  return step;
}

async function assertDeepPracticeStep(block, pageId, action, phase) {
  const { steps: [step] } = await api(homePath);
  assert.ok(step, block.id);
  assert.deepEqual([step.kind, step.action, step.blockId, step.skillId, step.topicId],
    ['recovery-practice', 'course', block.id, block.skillId, block.topicId]);
  assert.equal(step.preparation, undefined);
  assert.deepEqual(step.practice, { page: pageId, action, phase });
}

function originalPracticeLink(href, pageId, blockId) {
  const [path, query] = href.split('?');
  assert.equal(path, '#/' + pageId);
  const origin = new URLSearchParams(query).get('origin');
  assert.ok(origin, href);
  const [originPath, originQuery] = origin.split('?');
  const params = new URLSearchParams(originQuery);
  assert.equal(originPath, practiceHash(blockId).split('?')[0]);
  assert.equal(params.get('from'), 'course');
  return { origin, params };
}

async function fillAnswer(area, question, answer = question.answers[0]) {
  if (question.kind === 'choice') {
    await area.getByRole('radio', { name: answer, exact: true }).check();
  } else {
    await area.locator('[name="answer"]').fill(answer);
  }
}

function questionPosition(view) {
  return {
    profileId: view.profileId, version: view.version, revision: view.revision,
    step: view.step, questionId: view.question?.id,
  };
}

function assertIndependent(view, scope, bank) {
  assert.equal(view.step, 'question');
  assert.equal(view.targetTopic.id, scope.topicId);
  assert.equal(view.question.level, scope.level);
  assert.equal(view.question.practice, false);
  assert.equal(view.purpose, scope.purpose);
  assert.equal(Object.hasOwn(view.question, 'answers'), false);
  const question = bank.questions.get(view.question.id);
  assert.ok(question, view.question.id);
  return question;
}

function checkAction(scope, view, action, fields = {}) {
  const start = action === 'start';
  return api(checkPath(scope), {
    profileId: view.profileId, skillId: scope.skillId, attemptContext: view.attemptContext,
    version: start ? view.startVersion : view.version, revision: start ? view.startRevision : view.revision,
    requestId: randomUUID(), action, ...fields,
  });
}

async function completePracticeByApi(block, profileId) {
  const { attemptContext, attemptRevision } = await api(practicePath(block.id));
  const result = await api('recovery-practice', {
    profileId, requestId: randomUUID(), blockId: block.id, version: block.version, exerciseId: block.exercise.id,
    attemptContext, attemptRevision, answer: block.exercise.answers[0],
  });
  assert.equal(result.feedback.status, 'correct', block.id);
}

async function answerPracticeInBrowser(page, block, { answer, status = 'correct' } = {}) {
  const panel = practicePanel(page);
  await assertText(panel.locator('#recovery-practice-title'), block.title);
  await panel.locator('[data-practice-action="start"]').click();
  await assertText(panel.locator('#recovery-practice-prompt'), block.exercise.prompt);
  await fillAnswer(panel, block.exercise, answer);
  const saved = waitForPost(page, practicePath(block.id));
  await panel.locator('[data-recovery-practice-answer] button[type="submit"]').click();
  const response = await saved;
  assert.equal(response.status(), 200);
  const result = await response.json();
  assert.equal(result.feedback.status, status);
  if (status === 'correct') await assertText(panel.locator('.feedback-title'), 'Верно');
  else await panel.locator('.feedback.incorrect').waitFor();
  return result;
}

try {
  if (!shared) execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  const { foundationsRoute, recoveryBank, recoveryPractice, recoveryTransfers, practices } = loadLearningContent(build);
  const positions = minnaCoursePositions();
  const lessonIndex = positions.findIndex(({ topicIds }) => topicIds.includes(lesson13));
  assert.ok(lessonIndex > 0);
  const lessonPosition = positions[lessonIndex];
  assert.deepEqual([lessonPosition.volume, lessonPosition.edition, lessonPosition.lesson], ['I', 2, 13]);
  const nextPosition = positions.find(position => position.volume === 'I' && position.edition === 2 && position.lesson === 14);
  assert.equal(positions[lessonIndex + 1], nextPosition);
  const routeFor = topicId => coursePracticeRoute({
    topic: recoveryBank.topics.get(topicId), written: recoveryTransfers.byTopic.get(topicId).requiredBlocks,
    byTopicSkill: recoveryPractice.byTopicSkill, voiceAvailable: false,
  }).steps.map(({ id }) => recoveryPractice.blocks.get(id));
  const earlierBlocks = positions.slice(0, lessonIndex).flatMap(({ topicIds }) => topicIds.flatMap(routeFor));
  const lessonBlocks = routeFor(lesson13);
  assert.equal(lessonBlocks[0].skillId, 'grammar');

  server = await launch(build, dataDir);
  const { profileId } = await api('session');
  assert.equal((await api('recovery')).voice.transcription, false);
  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true });
  const desktop = await newPage({ width: 1440, height: 900 });
  const mobile = await newPage({ width: 320, height: 844 });
  console.log('Chrome ' + browser.version() + ', два независимых контекста и общий временный профиль SQLite.');

  await desktop.goto(server.url + '/#/');
  const entry = desktop.locator('#learning-entry');
  const beginner = entry.locator('#learning-entry-beginner');
  await beginner.waitFor();
  await entry.locator('#learning-entry-returning').waitFor();
  assert.equal(await entry.locator('select, input').count(), 0);
  const selected = desktop.waitForResponse(response => response.url() === server.url + '/api/learning-entry' &&
    response.request().method() === 'PUT');
  await beginner.click();
  const selection = await selected;
  assert.equal(selection.status(), 200);
  const { path, previousLevel, target } = selection.request().postDataJSON();
  assert.deepEqual({ path, previousLevel, target }, { path: 'beginner', previousLevel: null, target: undefined });

  const foundationsPath = 'foundations?route=kana';
  const base = await api(foundationsPath);
  for (const { probeId, exercises } of foundationsRoute.units) {
    for (const { id } of probeId ? exercises.filter(item => item.id === probeId) : exercises) {
      const { exercise } = foundationsRoute.questions.get(id);
      const saved = await api(foundationsPath, {
        profileId, attemptContext: base.attemptContext, attemptRevision: 0, version: base.version,
        exerciseId: id, requestId: randomUUID(), answer: exercise.answers[0],
      });
      assert.equal(saved.result.correct, true, id);
    }
  }
  assert.equal((await api(foundationsPath)).remaining, 0);
  async function declineAfterMedia(topicId) {
    const { steps: [step] } = await api(homePath);
    assert.deepEqual([step?.kind, step?.topicId], ['course-final', topicId]);
    const page = step.practice.page;
    const view = await api(page + '?course=final');
    assert.equal(view.canDeclineCourseFinal, true);
    const { attemptContext, revision, version } = view;
    const skipped = await api(page, { profileId, version, revision, attemptContext, requestId: randomUUID(),
      action: 'decline-course-final', courseFinal: 'final' });
    assert.equal(skipped.stats.finalPassed, false);
    assert.equal(skipped.stats.answered, 0);
  }
  for (const block of earlierBlocks) {
    const { steps: [step] } = await api('study-plan?mode=today');
    assert.deepEqual([step?.kind, step?.action, step?.blockId], ['recovery-practice', 'course', block.id]);
    await completePracticeByApi(block, profileId);
    if (block.id === routeFor(block.topicId).at(-1).id) await declineAfterMedia(block.topicId);
  }

  const { steps: [lessonStep] } = await api(homePath);
  assert.deepEqual([lessonStep.kind, lessonStep.action, lessonStep.topicId, lessonStep.blockId],
    ['recovery-practice', 'course', lesson13, lessonBlocks[0].id]);
  const lesson13Start = await assertPreparationStep(lessonStep, 'words', 'start');
  await openPreparation(desktop, lesson13Start);
  const lesson13Card = await pressPreparation(desktop, 'next');
  assert.equal(lesson13Card.position, 2);
  await assertPreparationStep(lessonStep, 'words', 'resume');

  // An older client can already have an answer saved at the ordinary practice URL.
  const grammar13 = lessonBlocks[0];
  const grammar13Href = practiceHash(grammar13.id);
  await desktop.goto(server.url + '/' + grammar13Href);
  const wrong = grammar13.exercise.options.find(option => !grammar13.exercise.answers.includes(option));
  assert.ok(wrong);
  const previous = await answerPracticeInBrowser(desktop, grammar13, { answer: wrong, status: 'incorrect' });
  const { steps: [legacyStep] } = await api(homePath);
  assert.equal(legacyStep.blockId, grammar13.id);
  assert.equal(legacyStep.preparation, undefined);
  const legacyLink = await homeAction(mobile, grammar13Href);
  await mobileLayout(mobile, legacyLink);
  await legacyLink.tap();
  await practicePanel(mobile).locator('.feedback.incorrect').waitFor();
  assert.equal(new URL(mobile.url()).hash, grammar13Href);
  const resumedPractice = await api(practicePath(grammar13.id));
  assert.equal(resumedPractice.attemptRevision, previous.attemptRevision);
  assert.deepEqual(resumedPractice.feedback, previous.feedback);
  await answerPracticeInBrowser(mobile, grammar13);
  await assertDeepPracticeStep(lessonBlocks[1], 'wishes', 'start', 'intro');
  for (const block of lessonBlocks.slice(1)) {
    const { steps: [step] } = await api(homePath);
    assert.deepEqual([step?.kind, step?.topicId, step?.blockId], ['recovery-practice', lesson13, block.id]);
    await completePracticeByApi(block, profileId);
  }
  console.log('Урок I/2 13 открывается с главной и предлагает обязательные блоки по порядку.');

  await declineAfterMedia(lesson13);
  const { steps: [entryReading] } = await api(homePath);
  assert.deepEqual([entryReading.kind, entryReading.action, entryReading.skillId, entryReading.level, entryReading.purpose],
    ['recovery-check', 'start', 'reading', 'N5', purpose]);
  assert.equal(entryReading.preparation, undefined);
  await (await homeAction(desktop, checkHash(entryReading))).click();
  const desktopPanel = recoveryPanel(desktop);
  await desktopPanel.locator('[data-recovery-form="target"] button[type="submit"]').click();
  await desktopPanel.locator('#recovery-prompt').waitFor();
  const initial = await api(checkPath(entryReading));
  const question = assertIndependent(initial, entryReading, recoveryBank);
  assert.ok(isN4EntryProbe(question));
  assert.equal((await api(homePath)).steps[0].action, 'resume');
  const beforeHandoff = await api('progress/export');

  const resume = await homeAction(mobile, checkHash(entryReading));
  await mobileLayout(mobile, resume);
  const resumed = waitForCheck(mobile, entryReading);
  await resume.click();
  const mobilePanel = recoveryPanel(mobile);
  await assertText(mobilePanel.locator('#recovery-prompt'), initial.question.prompt);
  const mobileView = await resumed;
  assert.equal(mobileView.status(), 200);
  assert.deepEqual(questionPosition(await mobileView.json()), questionPosition(initial));
  assert.deepEqual(await api('progress/export'), beforeHandoff);

  await fillAnswer(mobilePanel, question);
  await mobileLayout(mobile, submitCheck(mobile));
  const accepted = waitForPost(mobile, checkPath(entryReading), 'answer');
  await submitCheck(mobile).click();
  const answer = await accepted;
  assert.equal(answer.status(), 200);
  const feedbackView = await answer.json();
  assert.equal(feedbackView.feedback.status, 'correct');
  assert.equal(feedbackView.question.id, question.id);
  assert.equal(feedbackView.revision, initial.revision + 1);
  await assertText(mobilePanel.locator('.feedback-title'), 'Верно');
  const afterAnswer = await api('progress/export');

  await fillAnswer(desktopPanel, question);
  const rejected = waitForPost(desktop, checkPath(entryReading), 'answer');
  await submitCheck(desktop).click();
  const stale = await rejected;
  const acceptedBody = answer.request().postDataJSON();
  const staleBody = stale.request().postDataJSON();
  assert.equal(stale.status(), 409);
  assert.equal(staleBody.exerciseId, acceptedBody.exerciseId);
  assert.equal(staleBody.revision, acceptedBody.revision);
  assert.notEqual(staleBody.requestId, acceptedBody.requestId);
  await desktop.locator('#recovery-workspace #recovery-error').waitFor();

  assert.deepEqual(await api('progress/export'), afterAnswer);
  assert.deepEqual(afterAnswer.recovery.events.slice(0, -1), beforeHandoff.recovery.events);
  const [lastEvent] = afterAnswer.recovery.events.slice(-1);
  assert.equal(lastEvent.skillId, 'reading');
  assert.equal(lastEvent.revision, feedbackView.revision);
  assert.deepEqual(afterAnswer.recoveryPractice, beforeHandoff.recoveryPractice);

  const port = new URL(server.url).port;
  await server.stop();
  server = await launch(build, dataDir, port);
  await desktop.reload();
  await assertText(desktopPanel.locator('.feedback-title'), 'Верно');
  const restored = await api(checkPath(entryReading));
  assert.deepEqual(questionPosition(restored), questionPosition(feedbackView));
  assert.deepEqual(restored.feedback, feedbackView.feedback);
  assert.deepEqual(await api('progress/export'), afterAnswer);
  const advanced = waitForPost(desktop, checkPath(entryReading), 'advance');
  await desktopPanel.locator('[data-recovery-action="advance"]').click();
  const advance = await advanced;
  assert.equal(advance.status(), 200);
  assert.equal((await advance.json()).step, 'complete');
  const completed = await api('progress/export');
  const evidence = completed.recovery.sessions.flatMap(session => session.attempts)
    .filter(attempt => attempt.exerciseId === question.id && attempt.practice === false);
  assert.equal(evidence.length, 1);
  assert.equal(evidence[0].status, 'correct');
  console.log('ПК → 320 px → ПК: тот же вопрос, один зачёт, ответ из старого окна отклонён, разбор сохранён после перезапуска.');

  for (const skillId of ['listening', 'writing']) {
    const { steps: [scope] } = await api(homePath);
    assert.deepEqual([scope.kind, scope.action, scope.skillId, scope.purpose],
      ['recovery-check', 'start', skillId, purpose]);
    assert.equal(scope.preparation, undefined);
    const preview = await api(checkPath(scope));
    const active = await checkAction(scope, preview, 'start', { topicId: scope.topicId, level: scope.level, purpose });
    const exercise = assertIndependent(active, scope, recoveryBank);
    assert.ok(isN4EntryProbe(exercise));
    const feedback = await checkAction(scope, active, 'answer', { exerciseId: exercise.id, answer: exercise.answers[0] });
    assert.equal(feedback.feedback.status, 'correct');
    assert.equal((await checkAction(scope, feedback, 'advance')).step, 'complete');
  }

  const { steps: [n4Step] } = await api(homePath);
  assert.deepEqual([n4Step.kind, n4Step.action, n4Step.level, n4Step.purpose],
    ['recovery-practice', 'course', 'N4', purpose]);
  assert.ok(nextPosition.topicIds.includes(n4Step.topicId), n4Step.topicId);
  assert.equal(recoveryBank.topics.get(n4Step.topicId).level, 'N4');
  const n4Block = recoveryPractice.blocks.get(n4Step.blockId);
  assert.equal(n4Block.skillId, 'grammar');
  const grammarHref = practiceHash(n4Block.id);
  const grammarBefore = await api(practicePath(n4Block.id));
  const progressBefore = await api('progress/export');

  const wordsStart = await assertPreparationStep(n4Step, 'words', 'start');
  await openPreparation(desktop, wordsStart, 'today');
  const words = await pressPreparation(desktop, 'next');
  assert.deepEqual([words.phase, words.step, words.position], ['words', 'study', 2]);

  await selectEntry({ path: 'returning', previousLevel: 'N4', target: { topicId: n4Step.topicId, skillId: 'grammar' } });
  const { steps: [manual] } = await api(homePath);
  assert.deepEqual([manual.kind, manual.action, manual.topicId, manual.skillId, manual.preparation],
    ['recovery-check', 'start', n4Step.topicId, 'grammar', undefined]);
  await (await homeAction(mobile, checkHash(manual))).tap();
  await mobilePanel.locator('[data-recovery-form="target"] button[type="submit"]').waitFor();
  assert.equal(new URL(mobile.url()).hash, checkHash(manual));
  await selectEntry({ path: 'beginner', previousLevel: null });

  const wordsResume = await assertPreparationStep(n4Step, 'words', 'resume');
  await openPreparation(mobile, wordsResume);
  await preparationPanel(mobile).getByText(`Карточка ${words.position} из ${words.total}`, { exact: true }).waitFor();
  assert.deepEqual(await api(preparationPath(n4Step.topicId)), words);
  const kanji = await pressPreparation(mobile, 'skip-phase');
  assert.deepEqual([kanji.phase, kanji.step, kanji.position], ['kanji', 'study', 1]);
  assert.equal(kanji.stats.answered, 0);
  assert.equal(kanji.stats.correct, 0);
  assert.ok(kanji.stats.skipped > 0);

  // The desktop still has the word card and cannot advance the newly selected kanji phase.
  const stalePreparation = await pressPreparation(desktop, 'next', 409);
  assert.equal(stalePreparation.code, 'preparation_changed');
  await preparationPanel(desktop).getByRole('heading', { name: 'Кандзи', exact: true }).waitFor();
  assert.deepEqual(await api(preparationPath(n4Step.topicId)), kanji);
  const kanjiResume = await assertPreparationStep(n4Step, 'kanji', 'resume');
  await openPreparation(mobile, kanjiResume, 'today');
  const summary = await pressPreparation(mobile, 'skip-phase');
  assert.deepEqual([summary.phase, summary.step, summary.stats.correct, summary.stats.answered], ['complete', 'summary', 0, 0]);
  assert.ok(summary.stats.skipped > kanji.stats.skipped);
  const { steps: [afterPreparation] } = await api(homePath);
  assert.equal(afterPreparation.blockId, n4Block.id);
  assert.equal(afterPreparation.preparation, undefined);

  const next = preparationPanel(mobile).getByRole('link', { name: 'Перейти к грамматике', exact: true });
  assert.equal(await next.getAttribute('href'), grammarHref);
  await mobileLayout(mobile, next);
  await next.tap();
  await assertText(practicePanel(mobile).locator('#recovery-practice-title'), n4Block.title);
  assert.equal(new URL(mobile.url()).hash, grammarHref);
  await practicePanel(mobile).locator('[data-practice-action="start"]').waitFor();
  const grammarAfter = await api(practicePath(n4Block.id));
  assert.equal(grammarAfter.attemptRevision, grammarBefore.attemptRevision);
  assert.deepEqual(grammarAfter.feedback, grammarBefore.feedback);
  const progressAfter = await api('progress/export');
  for (const section of ['attempts', 'recovery', 'recoveryPractice']) {
    assert.deepEqual(progressAfter[section], progressBefore[section], section);
  }
  console.log('Урок 14 открыл слова и кандзи с дневного плана. ПК и экран 320 px продолжили те же карточки. Пропуски вернули в исходную грамматику без зачёта.');

  await (await homeAction(desktop, grammarHref)).click();
  await answerPracticeInBrowser(desktop, n4Block);

  const lesson14Blocks = routeFor(n4Step.topicId);
  const reading14 = lesson14Blocks[1];
  assert.equal(reading14.skillId, 'reading');
  await assertDeepPracticeStep(reading14, 'requests', 'start', 'intro');
  const readingHref = practiceHash(reading14.id);
  const readingBefore = await api(practicePath(reading14.id));
  assert.equal(readingBefore.feedback, null);
  const beforeDeepPractice = await api('progress/export');
  const deepHref = '#/requests?' + new URLSearchParams({ origin: readingHref });
  const grammarNext = practicePanel(desktop).locator('a.button.primary');
  assert.equal(await grammarNext.getAttribute('href'), deepHref);
  await practicePanel(desktop).locator('a.button.outline[href="' + readingHref + '"]').waitFor();
  await grammarNext.click();
  await deepPracticePanel(desktop).locator('[data-wishes-action="start"]').waitFor();
  assert.equal(new URL(desktop.url()).hash, deepHref);
  const startDeepPractice = await homeAction(desktop, deepHref);
  const alternateReading = desktop.locator('#home-next-step [data-course-practice-continue]');
  await alternateReading.waitFor();
  assert.equal(await alternateReading.getAttribute('href'), readingHref);
  await startDeepPractice.click();
  const startRequests = deepPracticePanel(desktop).locator('[data-wishes-action="start"]');
  await startRequests.waitFor();
  assert.equal(new URL(desktop.url()).hash, deepHref);
  await assertDeepPracticeStep(reading14, 'requests', 'start', 'intro');
  assert.deepEqual(await api('progress/export'), beforeDeepPractice);

  const issued = waitForPost(desktop, 'requests', 'start');
  await startRequests.click();
  const openRequests = await issued;
  assert.equal(openRequests.status(), 200);
  const pending = await openRequests.json();
  assert.equal(pending.step, 'question');
  assert.match(pending.question.id, /^requests-intro-/u);
  await assertText(deepPracticePanel(desktop).locator('#wishes-prompt'), pending.question.prompt);
  await assertDeepPracticeStep(reading14, 'requests', 'resume', 'question');
  const beforeDeepHandoff = await api('progress/export');
  for (const section of ['attempts', 'recovery', 'recoveryPractice', 'recoveryTransfers']) {
    assert.deepEqual(beforeDeepHandoff[section], beforeDeepPractice[section], section);
  }

  await mobile.goto(server.url + '/#/sensei/session?minutes=20&remaining=7');
  const resumeRequests = mobile.locator('[data-sensei-session-next][href^="#/requests?"]');
  await mobileLayout(mobile, resumeRequests);
  const sessionParams = new URLSearchParams(new URL(mobile.url()).hash.split('?')[1]);
  assert.deepEqual([sessionParams.get('minutes'), sessionParams.get('remaining')], ['20', '7']);
  assert.ok(sessionParams.get('run'));
  const deepResumeHref = await resumeRequests.getAttribute('href');
  const { origin, params: originBudget } = originalPracticeLink(deepResumeHref, 'requests', reading14.id);
  assert.deepEqual([originBudget.get('session'), originBudget.get('remaining'), originBudget.get('run')],
    ['20', '7', sessionParams.get('run')]);
  const deepParams = new URLSearchParams(deepResumeHref.split('?')[1]);
  for (const key of ['session', 'remaining', 'run', 'start']) assert.equal(deepParams.get(key), originBudget.get(key), key);
  for (const key of ['step', 'cost', 'item']) {
    assert.ok(originBudget.has(key), key);
    assert.equal(deepParams.has(key), false, key);
  }
  const resumedRequests = mobile.waitForResponse(response => response.request().method() === 'GET' &&
    response.url() === server.url + '/api/requests');
  await resumeRequests.tap();
  const requestsPanel = deepPracticePanel(mobile);
  await assertText(requestsPanel.locator('#wishes-prompt'), pending.question.prompt);
  assert.equal(new URL(mobile.url()).hash, deepResumeHref);
  const requestsOnMobile = await resumedRequests;
  assert.equal(requestsOnMobile.status(), 200);
  assert.deepEqual(questionPosition(await requestsOnMobile.json()), questionPosition(pending));

  const returnToReading = mobile.locator('[data-course-practice-continue]')
    .and(mobile.getByRole('link', { name: 'Продолжить курс', exact: true }));
  await mobileLayout(mobile, returnToReading);
  assert.equal(await returnToReading.getAttribute('href'), origin);
  await returnToReading.tap();
  await assertText(practicePanel(mobile).locator('#recovery-practice-title'), reading14.title);
  assert.equal(new URL(mobile.url()).hash, origin);
  const backToSession = mobile.locator('[data-sensei-session-back]');
  await backToSession.waitFor();
  const returnParams = new URLSearchParams((await backToSession.getAttribute('href')).split('?')[1]);
  assert.deepEqual([returnParams.get('minutes'), returnParams.get('remaining'), returnParams.get('run')],
    ['20', '7', sessionParams.get('run')]);
  await practicePanel(mobile).locator('[data-practice-action="start"]').tap();
  await assertText(practicePanel(mobile).locator('#recovery-practice-prompt'), reading14.exercise.prompt);
  assert.deepEqual(await api(practicePath(reading14.id)), readingBefore);
  assert.deepEqual(await api('progress/export'), beforeDeepHandoff);
  assert.deepEqual(questionPosition(await api('requests')), questionPosition(pending));
  console.log('После грамматики урока 14 очередь открыла #/requests. Телефон продолжил тот же вопрос. Возврат к чтению сохранил бюджет Sensei и не дал зачёта.');

  await desktop.goto(server.url + '/' + grammarHref);
  const n4Scope = { skillId: n4Step.skillId, level: n4Step.level, topicId: n4Step.topicId };
  await practicePanel(desktop).locator('a[href="' + checkHash(n4Scope) + '"]').click();
  await desktopPanel.locator('[data-recovery-form="target"] button[type="submit"]').click();
  await desktopPanel.locator('#recovery-prompt').waitFor();
  const freshN4 = await api(checkPath(n4Scope));
  const n4Question = assertIndependent(freshN4, n4Scope, recoveryBank);
  assert.notEqual(n4Question.id, n4Block.exercise.id);
  assert.notEqual(n4Question.prompt, n4Block.exercise.prompt);
  const beforeN4Handoff = await api('progress/export');
  const resumedN4 = waitForCheck(mobile, n4Scope);
  await mobile.goto(desktop.url());
  await assertText(mobilePanel.locator('#recovery-prompt'), freshN4.question.prompt);
  await mobileLayout(mobile, submitCheck(mobile));
  const mobileN4View = await resumedN4;
  assert.equal(mobileN4View.status(), 200);
  assert.deepEqual(questionPosition(await mobileN4View.json()), questionPosition(freshN4));
  assert.deepEqual(await api('progress/export'), beforeN4Handoff);
  console.log('Входные пробы открывают N4. Самостоятельная проба N4 отличается от практики и возобновляется на телефоне по адресу пробы.');

  // An open independent check takes priority over preparation on the next topic.
  let probe = freshN4;
  for (let index = 0; index < freshN4.progress.limit && probe.step === 'question'; index++) {
    const item = assertIndependent(probe, n4Scope, recoveryBank);
    const checked = await checkAction(n4Scope, probe, 'answer', { exerciseId: item.id, answer: item.answers[0] });
    assert.equal(checked.feedback.status, 'correct');
    probe = await checkAction(n4Scope, checked, 'advance');
  }
  assert.equal(probe.step, 'complete');

  const listening14 = lesson14Blocks.at(-1);
  assert.equal(listening14.skillId, 'listening');
  for (const block of lesson14Blocks.slice(1, -1)) {
    assert.ok(!block.exercise.audio && !block.exercise.spoken, block.id);
    await completePracticeByApi(block, profileId);
  }
  const [grammar15] = routeFor('n4-permission-and-state');
  assert.equal(grammar15.skillId, 'grammar');
  // A separate practice still in progress must not bypass the next lesson's preparation.
  assert.deepEqual(questionPosition(await api('requests')), questionPosition(pending));
  const { steps: [mediaStep] } = await api(homePath);
  assert.equal(mediaStep.blockId, listening14.id);
  assert.equal(mediaStep.practice, undefined);
  // При уже пройденном итоге сбой аудио не должен назначать его второй раз.
  let lesson = await api('requests');
  const bank = practices.get(listening14.topicId).bank;
  for (let count = 0; !lesson.stats.finalPassed && count < 90; count++) {
    const { attemptContext, revision, version, question, step } = lesson;
    const item = question && bank.get(question.id);
    const action = step === 'summary' ? 'test' : step === 'feedback' ? 'next' :
      item?.kind === 'speak' ? 'reveal' : 'answer';
    assert.ok(lesson.actions.includes(action), action);
    lesson = await api('requests', { profileId, version, revision, attemptContext, requestId: randomUUID(), action,
      ...(action === 'answer' && { questionId: item.id, answer: item.answers[0] }) });
  }
  assert.equal(lesson.stats.finalPassed, true);
  assert.equal(lesson.stats.mastered, false);
  assert.ok(lesson.dueAt);
  assert.equal((await api(homePath)).steps[0].blockId, listening14.id);
  const beforeMedia = await api('progress/export');
  const listeningView = await api(practicePath(listening14.id));
  const preparationBeforeMedia = await api(preparationPath(grammar15.topicId));
  assert.equal(listeningView.feedback, null);
  assert.equal(preparationBeforeMedia.revision, 0);

  await mobile.goto(server.url + '/#/sensei/session?minutes=20&remaining=7');
  const mediaLink = mobile.locator(`[data-sensei-session-next][href^="${practiceHash(listening14.id)}&"]`);
  await mediaLink.waitFor();
  await mobileLayout(mobile, mediaLink);
  await mediaLink.tap();
  const mediaPanel = practicePanel(mobile);
  await assertText(mediaPanel.locator('#recovery-practice-title'), listening14.title);
  const mediaBudget = new URLSearchParams(new URL(mobile.url()).hash.split('?')[1]);
  assert.deepEqual([mediaBudget.get('session'), mediaBudget.get('remaining')], ['20', '7']);
  assert.ok(mediaBudget.get('run') && mediaBudget.get('step'));
  await mediaPanel.locator('[data-practice-action="start"]').tap();
  await assertText(mediaPanel.locator('#recovery-practice-prompt'), listening14.exercise.prompt);

  const audioUrl = server.url + listeningView.block.exercise.audio.url;
  await mobile.route(audioUrl, route => route.abort());
  const failedAudio = mobile.waitForEvent('requestfailed', { predicate: request => request.url() === audioUrl });
  await mediaPanel.locator('[data-recovery-audio-action="play"]').tap();
  await failedAudio;
  await mediaPanel.getByText('Не удалось воспроизвести запись. Попробуйте ещё раз или пропустите задание.', { exact: true }).waitFor();
  assert.equal(await mediaPanel.locator('[data-recovery-practice-answer] button[type="submit"]').isDisabled(), true);
  assert.deepEqual(await api('progress/export'), beforeMedia);

  const skipMedia = mediaPanel.getByRole('link', { name: 'Пропустить · Изучить слова', exact: true });
  await mobileLayout(mobile, skipMedia);
  const nextHref = await skipMedia.getAttribute('href');
  const [nextPath, nextQuery] = nextHref.split('?');
  assert.equal(nextPath, '#/lesson-preparation/' + grammar15.topicId);
  const params = new URLSearchParams(nextQuery);
  assert.deepEqual([...params.keys()], ['origin']);
  const [originPath, originQuery] = params.get('origin').split('?');
  assert.equal(originPath, practiceHash(grammar15.id).split('?')[0]);
  assert.deepEqual(Object.fromEntries(new URLSearchParams(originQuery)), Object.fromEntries(mediaBudget));

  await skipMedia.tap();
  await preparationPanel(mobile).getByRole('heading', { name: 'Слова', exact: true }).waitFor();
  assert.equal(new URL(mobile.url()).hash, nextHref);
  const senseiBack = mobile.getByRole('link', { name: 'К занятию Sensei', exact: true });
  await mobileLayout(mobile, senseiBack);
  const [backPath, backQuery] = (await senseiBack.getAttribute('href')).split('?');
  const backBudget = new URLSearchParams(backQuery);
  assert.equal(backPath, '#/sensei/session');
  assert.deepEqual([backBudget.get('minutes'), backBudget.get('remaining'), backBudget.get('run')],
    ['20', '7', mediaBudget.get('run')]);
  assert.deepEqual(await api(preparationPath(grammar15.topicId)), preparationBeforeMedia);
  assert.deepEqual(await api('progress/export'), beforeMedia);
  await mobile.unroute(audioUrl);
  assert.deepEqual(errors, []);
  console.log('На 320 px сбой аудио в уроке 14 ведёт к словам урока 15. Остаток Sensei и история прогресса сохранены.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
}
