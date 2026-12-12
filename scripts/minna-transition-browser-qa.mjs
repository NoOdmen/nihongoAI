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
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-minna-transition-'));
const build = join(workspace, 'release');
const dataDir = join(workspace, 'profile');
const lesson13 = 'n5-wishes-and-purpose';
const purpose = 'n4-entry';
const homePath = 'study-plan?mode=today&home=1';
const recoveryPanel = page => page.locator('#recovery-workspace .recovery-panel');
const practicePanel = page => page.locator('#recovery-practice-workspace');
const submitCheck = page => recoveryPanel(page).locator('[data-recovery-form="answer"] button[type="submit"]');
const practicePath = id => 'recovery-practice?block=' + encodeURIComponent(id);
const practiceHash = id => '#/recovery-practice/' + encodeURIComponent(id) + '?from=course';
const checkQuery = ({ skillId, level, topicId, purpose }) => new URLSearchParams({
  level, topic: topicId, ...(purpose ? { purpose } : {}),
});
const checkPath = scope => 'recovery?skill=' + encodeURIComponent(scope.skillId) + '&' + checkQuery(scope);
const checkHash = scope => '#/recovery/' + encodeURIComponent(scope.skillId) + '?' + checkQuery(scope);
const errors = [];
let server, browser;

async function api(path, body) {
  const response = await fetch(server.url + '/api/' + path, body && {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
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
  const context = await browser.newContext({ viewport, serviceWorkers: 'block' });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.stack ?? error.message));
  return page;
}

async function homeAction(page, href) {
  const url = server.url + '/#/';
  if (page.url() === url) await page.reload();
  else await page.goto(url);
  const action = page.locator('#home-next-step a[href="' + href + '"]');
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

async function fillAnswer(area, question) {
  const answer = question.answers[0];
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

async function completePracticeInBrowser(page, block) {
  const panel = practicePanel(page);
  await assertText(panel.locator('#recovery-practice-title'), block.title);
  await panel.locator('[data-practice-action="start"]').click();
  await assertText(panel.locator('#recovery-practice-prompt'), block.exercise.prompt);
  await fillAnswer(panel, block.exercise);
  const saved = waitForPost(page, practicePath(block.id));
  await panel.locator('[data-recovery-practice-answer] button[type="submit"]').click();
  const response = await saved;
  assert.equal(response.status(), 200);
  assert.equal((await response.json()).feedback.status, 'correct');
  await assertText(panel.locator('.feedback-title'), 'Верно');
}

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  const { foundationsRoute, recoveryBank, recoveryPractice, recoveryTransfers } = loadLearningContent(build);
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
  for (const block of earlierBlocks) {
    const { steps: [step] } = await api('study-plan?mode=today');
    assert.deepEqual([step?.kind, step?.action, step?.blockId], ['recovery-practice', 'course', block.id]);
    await completePracticeByApi(block, profileId);
  }

  const { steps: [lessonStep] } = await api(homePath);
  assert.deepEqual([lessonStep.kind, lessonStep.action, lessonStep.topicId, lessonStep.blockId],
    ['recovery-practice', 'course', lesson13, lessonBlocks[0].id]);
  await (await homeAction(desktop, practiceHash(lessonStep.blockId))).click();
  await completePracticeInBrowser(desktop, lessonBlocks[0]);
  for (const block of lessonBlocks.slice(1)) {
    const { steps: [step] } = await api(homePath);
    assert.deepEqual([step?.kind, step?.topicId, step?.blockId], ['recovery-practice', lesson13, block.id]);
    await completePracticeByApi(block, profileId);
  }
  console.log('Урок I/2 13 открывается с главной и предлагает обязательные блоки по порядку.');

  const { steps: [entryReading] } = await api(homePath);
  assert.deepEqual([entryReading.kind, entryReading.action, entryReading.skillId, entryReading.level, entryReading.purpose],
    ['recovery-check', 'start', 'reading', 'N5', purpose]);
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
  const startN4 = await homeAction(desktop, practiceHash(n4Step.blockId));
  assert.match(await startN4.innerText(), /Начать N4/u);
  await startN4.click();
  const n4Block = recoveryPractice.blocks.get(n4Step.blockId);
  await completePracticeInBrowser(desktop, n4Block);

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
  assert.deepEqual(errors, []);
  console.log('Входные пробы открывают N4. Самостоятельная проба N4 отличается от практики и возобновляется на телефоне по адресу пробы.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
}
