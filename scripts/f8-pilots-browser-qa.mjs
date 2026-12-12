import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadLearningContent } from '../lib/learning-content.mjs';
import { recoveryPracticeKey } from '../lib/recovery-practice.mjs';
import { launch } from './qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const playwright = process.env.NIHONGO_PLAYWRIGHT_PATH;
const { chromium } = await import(playwright
  ? pathToFileURL(resolve(playwright, 'index.mjs')).href : 'playwright-core');
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-f8-pilots-browser-'));
const build = join(workspace, 'release');
const n5 = 'meeting-plans';
const n4 = 'n4-plain-forms-and-plans';
const lessonApi = 'lesson-route?lesson=' + n5 + '&part=main';
const homeApi = 'study-plan?mode=today&home=1';
const practiceHash = block => '#/recovery-practice/' + block.id;
const courseHash = block => practiceHash(block) + '?from=course';
const practiceApi = block => 'recovery-practice?block=' + block.id;
const errors = [];
let server, browser;

const button = (area, name) => area.getByRole('button', { name, exact: true });
const heading = (area, name) => area.getByRole('heading', { name, exact: true });
const link = (area, name) => area.getByRole('link', { name, exact: true });
const lesson = page => page.locator('#lesson-route');
const practice = page => page.locator('#recovery-practice-workspace');
const homeAction = (page, block) => page.locator('#home-next-step a[href="' + courseHash(block) + '"]');

async function api(page, path) {
  const response = await page.request.get(server.url + '/api/' + path);
  assert.equal(response.status(), 200, path);
  assert.equal(response.headers()['cache-control'], 'no-store');
  return response.json();
}

async function newPage(width, height) {
  const context = await browser.newContext({ viewport: { width, height }, serviceWorkers: 'block' });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.stack ?? error.message));
  return page;
}

async function refreshHome(page) {
  const loaded = page.waitForResponse(response => response.url().endsWith('/api/' + homeApi));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await (await loaded).finished();
  await page.waitForLoadState('networkidle');
}

async function mobileLayout(page, action, width) {
  assert.deepEqual(await page.evaluate(() => ({
    width: document.documentElement.clientWidth,
    fits: document.documentElement.scrollWidth <= document.documentElement.clientWidth,
  })), { width, fits: true });
  assert.equal(await action.isVisible(), true);
  assert.equal(await action.isEnabled(), true);
}

function lessonPosition(view) {
  const { profileId, lessonId, version, revision, step, content } = view;
  return { profileId, lessonId, version, revision, step, questionId: content.question?.id };
}

async function answer(area, exercise) {
  if (exercise.kind === 'choice') {
    await area.getByRole('radio', { name: exercise.answers[0], exact: true }).check();
  } else {
    await area.getByRole('textbox', { name: 'Ваш ответ', exact: true }).fill(exercise.answers[0]);
  }
  await button(area, 'Проверить ответ').click();
  await area.locator('.feedback').getByText('Верно', { exact: true }).waitFor();
}

async function completePractice(page, block, position) {
  const area = practice(page);
  await heading(area, block.title).waitFor();
  await area.getByText(new RegExp('Блок ' + position + ' из 4', 'u')).waitFor();
  await button(area, 'Попробовать').press('Enter');
  await area.getByText(block.exercise.prompt, { exact: true }).waitFor();
  await answer(area, block.exercise);
  const completed = await api(page, practiceApi(block));
  assert.equal(completed.feedback.status, 'correct');
  return completed;
}

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  const { lessonRoutes, recoveryBank, recoveryPractice } = loadLearningContent(build);
  const [firstWord, secondWord] = lessonRoutes.get(n5).words.checks;
  const [grammar, reading, writing] = ['grammar', 'reading', 'writing'].map(skill =>
    recoveryPractice.byTopicSkill.get(recoveryPracticeKey(n4, skill)));
  const listening = recoveryPractice.byTopicSkill.get(recoveryPracticeKey(n4, 'listening'));
  server = await launch(build, join(workspace, 'profile'));
  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true });
  const desktop = await newPage(1440, 900);
  const mobile = await newPage(320, 844);
  console.log('Chrome ' + browser.version() + ', два независимых контекста, общий временный профиль.');

  await desktop.goto(server.url + '/#/lesson/' + n5);
  await button(lesson(desktop), 'Начать урок').press('Enter');
  await heading(lesson(desktop), 'Новые слова').waitFor();
  await button(lesson(desktop), 'Проверить слова').press('Enter');
  await lesson(desktop).getByText('Задание 1 из 2', { exact: true }).waitFor();
  const firstPosition = lessonPosition(await api(desktop, lessonApi));
  const beforeHandoff = await api(desktop, 'progress/export');

  await mobile.goto(server.url + '/#/');
  const resume = mobile.locator('#home-next-step [href="#/lesson/meeting-plans?resume=1"]');
  await resume.waitFor();
  await mobileLayout(mobile, resume, 320);
  await resume.press('Enter');
  await lesson(mobile).getByText('Задание 1 из 2', { exact: true }).waitFor();
  assert.deepEqual(lessonPosition(await api(mobile, lessonApi)), firstPosition);
  assert.deepEqual(await api(mobile, 'progress/export'), beforeHandoff);
  await mobile.setViewportSize({ width: 390, height: 844 });
  await mobileLayout(mobile, button(lesson(mobile), 'Проверить ответ'), 390);
  await answer(lesson(mobile), firstWord);
  await button(lesson(mobile), 'Продолжить').press('Enter');
  await lesson(mobile).getByText('Задание 2 из 2', { exact: true }).waitFor();
  const secondPosition = lessonPosition(await api(mobile, lessonApi));
  assert.equal(firstPosition.questionId, firstWord.id);
  assert.equal(secondPosition.questionId, secondWord.id);
  assert.ok(secondPosition.revision > firstPosition.revision);
  const afterHandoff = await api(mobile, 'progress/export');

  await desktop.reload();
  await lesson(desktop).getByText('Задание 2 из 2', { exact: true }).waitFor();
  assert.deepEqual(lessonPosition(await api(desktop, lessonApi)), secondPosition);
  assert.deepEqual(await api(desktop, 'progress/export'), afterHandoff);
  console.log('N5: продолжение с главной, тот же снимок на 320 px, ответ на 390 px и новый шаг на ПК.');

  await desktop.goto(server.url + '/#/coverage?level=N4&topic=' + n4);
  await desktop.locator('[data-coverage-topic="' + n4 + '"] a[href="' + practiceHash(grammar) + '"]').press('Enter');
  const grammarResult = await completePractice(desktop, grammar, 1);
  assert.equal(grammarResult.delayedCheck.status, 'locked');
  const beforeReading = await api(desktop, 'progress/export');

  await desktop.goto(server.url + '/#/');
  await homeAction(desktop, reading).waitFor();
  const oldHome = await api(desktop, homeApi);
  const oldSession = await api(desktop, 'session');
  await mobile.setViewportSize({ width: 320, height: 844 });
  await mobile.goto(server.url + '/#/');
  const nextReading = homeAction(mobile, reading);
  await nextReading.waitFor();
  await mobileLayout(mobile, nextReading, 320);
  assert.deepEqual((await api(mobile, practiceApi(grammar))).feedback, grammarResult.feedback);
  assert.deepEqual(await api(mobile, 'progress/export'), beforeReading);
  await nextReading.press('Enter');
  await mobile.setViewportSize({ width: 390, height: 844 });
  await button(practice(mobile), 'Попробовать').waitFor();
  await mobileLayout(mobile, button(practice(mobile), 'Попробовать'), 390);
  const readingResult = await completePractice(mobile, reading, 2);
  assert.equal(readingResult.delayedCheck.status, 'locked');

  await refreshHome(desktop);
  const nextWriting = homeAction(desktop, writing);
  await nextWriting.waitFor();
  const currentHome = await api(desktop, homeApi);
  assert.ok(currentHome.homeSnapshot.stateRevision > oldHome.homeSnapshot.stateRevision);
  const homeUrl = url => url.href.endsWith('/api/' + homeApi);
  await desktop.route('**/api/session', route => route.fulfill({ json: oldSession }));
  await desktop.route(homeUrl, route => route.fulfill({ json: oldHome }));
  await refreshHome(desktop);
  assert.equal(await nextWriting.isVisible(), true);
  assert.equal(await homeAction(desktop, reading).count(), 0);
  await desktop.unroute('**/api/session');
  await desktop.unroute(homeUrl);
  assert.deepEqual((await api(desktop, practiceApi(reading))).feedback, readingResult.feedback);
  for (const [hash, selector] of [
    ['#/today', '#plan-steps [data-today-primary]'],
    ['#/plan', '#plan-steps a'],
    ['#/sensei/session', '[data-sensei-session-next]'],
  ]) {
    await mobile.goto(server.url + '/' + hash);
    const planned = mobile.locator(selector + '[href^="' + courseHash(writing) + '"]');
    await planned.waitFor();
    await mobileLayout(mobile, planned, 390);
  }
  await nextWriting.press('Enter');
  const writingResult = await completePractice(desktop, writing, 3);
  assert.equal(writingResult.delayedCheck.status, 'waiting');
  assert.equal(Date.parse(writingResult.delayedCheck.dueAt) - Date.parse(writingResult.feedback.createdAt),
    72 * 60 * 60 * 1000);
  const afterWriting = await api(desktop, 'progress/export');
  assert.deepEqual(afterWriting.lessonRoutes, afterHandoff.lessonRoutes);
  assert.deepEqual(afterWriting.memory, afterHandoff.memory);
  assert.deepEqual(afterWriting.recoveryPractice.attempts.map(({ blockId, status }) => [blockId, status]),
    [grammar, reading, writing].map(({ id }) => [id, 'correct']));
  assert.equal(writingResult.route.next.id, listening.id);
  assert.equal(writingResult.route.speakingPending, true);
  await link(practice(desktop), 'Проверить тему самостоятельно').waitFor();

  await mobile.goto(server.url + '/#/sensei/session?minutes=10');
  await mobile.locator('[data-sensei-session-next][href^="' + courseHash(listening) + '"]').press('Enter');
  await heading(practice(mobile), listening.title).waitFor();
  await practice(mobile).getByText(/Говорение по этой теме ещё предстоит проверить/u).waitFor();
  const media = url => url.pathname === listening.exercise.audio.url;
  await mobile.route(media, route => route.abort('failed'));
  await button(practice(mobile), 'Попробовать').press('Enter');
  await button(practice(mobile), 'Прослушать').press('Enter');
  await practice(mobile).getByText(/Не удалось воспроизвести запись/u).waitFor();
  assert.equal(await button(practice(mobile), 'Проверить ответ').isDisabled(), true);
  assert.equal(await link(practice(mobile), 'Перейти к практике чтения').getAttribute('href'), practiceHash(reading));
  await link(practice(mobile), 'Пропустить и открыть повторение').press('Enter');
  await link(mobile.locator('main'), 'Только повторение').waitFor();
  assert.equal(await link(mobile.locator('main'), 'Только повторение').getAttribute('aria-current'), 'true');
  assert.match(await mobile.locator('[data-sensei-budget]').innerText(), /Осталось 10 мин/u);
  assert.equal(await mobile.locator('[data-sensei-session-next][href*="' + listening.id + '"]').count(), 0);
  assert.deepEqual(await api(mobile, 'progress/export'), afterWriting);
  await mobile.unroute(media);

  assert.ok(desktop.url().endsWith(courseHash(writing)));
  const checkLink = link(practice(desktop), 'Проверить тему самостоятельно');
  assert.equal(await checkLink.evaluate(element => element.classList.contains('primary')), true);
  await checkLink.press('Enter');
  const fresh = desktop.locator('.recovery-panel');
  await button(fresh, 'Проверить эту тему').press('Enter');
  const freshApi = 'recovery?skill=writing';
  await fresh.locator('#recovery-prompt').waitFor();
  const current = await api(desktop, freshApi);
  assert.equal(current.targetTopic.id, n4);
  assert.equal(current.question.level, 'N4');
  assert.equal(current.question.practice, false);
  const checkPlan = (await api(desktop, homeApi)).steps[0];
  assert.deepEqual([checkPlan.kind, checkPlan.action, checkPlan.skillId], ['recovery-check', 'resume', 'writing']);
  assert.notEqual(current.question.prompt, writing.exercise.prompt);
  assert.equal(Object.hasOwn(current.question, 'answers'), false);

  await mobile.setViewportSize({ width: 320, height: 844 });
  await mobile.goto(desktop.url());
  const mobileFresh = mobile.locator('.recovery-panel');
  await mobileFresh.getByText(current.question.prompt, { exact: true }).waitFor();
  assert.equal((await api(mobile, freshApi)).question.id, current.question.id);
  await mobileLayout(mobile, button(mobileFresh, 'Проверить ответ'), 320);
  await answer(mobileFresh, recoveryBank.questions.get(current.question.id));
  await desktop.reload();
  await fresh.locator('.feedback').getByText('Верно', { exact: true }).waitFor();
  const confirmed = (await api(mobile, freshApi)).feedback;
  assert.ok(confirmed);
  assert.equal(confirmed.status, 'correct');
  assert.deepEqual((await api(desktop, freshApi)).feedback, confirmed);
  await button(fresh, 'Продолжить').press('Enter');
  await fresh.locator('#recovery-prompt').waitFor();
  const next = await api(desktop, freshApi);
  assert.equal(next.targetTopic.id, n4);
  assert.notEqual(next.question.id, current.question.id);
  assert.equal(next.question.practice, false);
  assert.deepEqual(errors, []);
  console.log('N4: цепочка через 320/390 px, поздний снимок, аудирование после письма, отказ звука без потери минут, независимые проверки.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
}
