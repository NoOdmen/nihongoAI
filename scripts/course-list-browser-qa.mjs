import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { launch } from './qa-server.mjs';
import { practiceTopics } from '../public/practice-topics.js';
import { courseTopicPosition } from '../lib/minna-sequence.mjs';

const root = resolve(import.meta.dirname, '..');
const playwright = process.env.NIHONGO_PLAYWRIGHT_PATH;
const { chromium } = await import(playwright
  ? pathToFileURL(resolve(playwright, 'index.mjs')).href : 'playwright-core');
const shared = process.argv[2] === '--shared-release';
if (shared && !process.argv[3]) throw new Error('Укажите путь к общей сборке.');
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-course-list-browser-'));
const build = shared ? resolve(process.argv[3]) : join(workspace, 'release');
const identityBlock = 'practice-n5-identity-grammar';
const identityTopic = 'n5-nominal-identity';
const wishesBlock = 'practice-n5-wishes-grammar';
const wishesTopic = 'n5-wishes-and-purpose';
const grammarHref = id => '#/recovery-practice/' + id + '?from=course';
const preparationHref = '#/lesson-preparation/' + wishesTopic;
const diagnostic = { skillId: 'grammar', topicId: 'n4-requests-help-and-actions' };
const diagnosticQuery = new URLSearchParams({ level: 'N4', topic: diagnostic.topicId });
const diagnosticHref = '#/recovery/' + diagnostic.skillId + '?' + diagnosticQuery;
const diagnosticApi = 'recovery?' + new URLSearchParams({ skill: diagnostic.skillId, ...Object.fromEntries(diagnosticQuery) });
const guardedPaths = new Set(['/api/attempts', '/api/learning-entry', '/api/recovery',
  '/api/recovery-practice', '/api/lesson-preparation', '/api/wishes', '/api/identity']);
let server, browser;

async function api(path, method = 'GET', body) {
  const response = await fetch(server.url + '/api/' + path, { method, signal: AbortSignal.timeout(10000),
    ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
  assert.equal(response.status, 200, method + ' ' + path);
  return response.json();
}

async function startDiagnostic() {
  const { profileId, attemptContext, learningEntry: previousEntry } = await api('session');
  assert.equal(previousEntry, null);
  const preference = { path: 'returning', previousLevel: 'N4', target: diagnostic };
  const entry = await api('learning-entry', 'PUT', { profileId, attemptContext, previousEntry, ...preference });
  assert.deepEqual(entry.learningEntry, preference);
  const view = await api(diagnosticApi);
  const started = await api(diagnosticApi, 'POST', { profileId, action: 'start', requestId: randomUUID(),
    level: 'N4', ...diagnostic, attemptContext: view.attemptContext, version: view.startVersion, revision: view.startRevision });
  assert.equal(started.step, 'question');
  assert.ok(started.question?.id && started.question.prompt);
  return { preference, started };
}

async function snapshot() {
  const [session, history, wishes, preparation, grammar] = await Promise.all([
    api('session'), api('progress/export'), api('wishes'), api('lesson-preparation?topic=' + wishesTopic),
    api('recovery-practice?block=' + identityBlock),
  ]);
  assert.equal(wishes.step, 'intro');
  assert.equal(wishes.stats.answered, 0);
  assert.equal(preparation.stats.answered, 0);
  assert.equal(grammar.attemptRevision, 0);
  return { history, stateRevision: session.stateRevision, learningEntry: session.learningEntry,
    wishesRevision: wishes.revision, preparationRevision: preparation.revision };
}

async function assertWidth(page, width) {
  const layout = await page.evaluate(() => ({
    viewport: window.innerWidth, client: document.documentElement.clientWidth, content: document.documentElement.scrollWidth,
  }));
  assert.equal(layout.viewport, width);
  assert.ok(layout.content <= layout.client, JSON.stringify(layout));
}

const card = (page, lesson) => page.locator('[data-course-lesson="' + lesson + '"]');

async function courseList(page, width) {
  await page.getByRole('heading', { name: 'Уроки курса', level: 1, exact: true }).waitFor();
  assert.equal(new URL(page.url()).hash, '#/course');
  await card(page, 1).waitFor();
  await card(page, 13).waitFor();
  const cards = await page.locator('[data-course-lesson]').evaluateAll(nodes => nodes.map(node => ({
    lesson: Number(node.getAttribute('data-course-lesson')),
    links: Array.from(node.querySelectorAll('a'), link => [link.textContent.trim(), link.getAttribute('href')]),
  })));
  const lessons = cards.map(row => row.lesson);
  assert.deepEqual(lessons.slice(0, 46), Array.from({ length: 46 }, (_, index) => index + 1));
  for (const { page: practicePage, topicId, blockPrefix } of practiceTopics) {
    const { lesson } = courseTopicPosition(topicId);
    const origin = grammarHref(blockPrefix + '-grammar');
    assert.deepEqual(cards.find(row => row.lesson === lesson)?.links, [
      ['Слова и кандзи', '#/lesson-preparation/' + topicId + '?' + new URLSearchParams({ origin })],
      ['Грамматика', origin],
      ['Практика', '#/' + practicePage],
    ], 'Урок ' + lesson);
  }
  assert.ok(lessons.every(Number.isSafeInteger));
  assert.ok(lessons.every((lesson, index) => !index || lesson > lessons[index - 1]));
  const search = page.getByLabel('Номер урока или тема');
  for (const [query, lesson] of [['１', 1], ['Урок 13', 13], ['цена', 3]]) {
    await search.fill(query);
    assert.ok(await card(page, lesson).isVisible());
    if (lesson !== 3) assert.equal(await page.locator('[data-course-lesson]:visible').count(), 1);
  }
  await search.fill('несуществующая тема');
  await page.getByText(/Подходящих уроков пока нет/u).waitFor();
  await search.fill('');
  assert.equal(await page.locator('[data-course-lesson]:visible').count(), lessons.length);
  await assertWidth(page, width);
}

async function checkEntry(width, saved) {
  const touch = width === 320;
  const before = await snapshot();
  const context = await browser.newContext({ viewport: { width, height: 844 }, isMobile: touch, hasTouch: touch });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    const errors = [];
    const writes = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => {
      const url = new URL(request.url());
      if (url.origin === server.url && guardedPaths.has(url.pathname) && request.method() !== 'GET') {
        writes.push([request.method(), url.pathname]);
      }
    });
    const pick = link => touch ? link.tap() : link.click();
    const recommended = page.locator('#home-next-step a[href="' + diagnosticHref + '"]');
    await page.goto(server.url + '/#/');
    if (saved) await recommended.waitFor();
    await pick(page.getByRole('link', { name: 'Выбрать урок', exact: true }).and(page.locator('[href="#/course"]')));
    await courseList(page, width);
    const words = card(page, 1).getByRole('link', { name: 'Слова и кандзи' });
    const firstHref = '#/lesson-preparation/' + identityTopic + '?' + new URLSearchParams({ origin: grammarHref(identityBlock) });
    assert.equal(await words.getAttribute('href'), firstHref);
    await pick(words);
    await page.locator('#lesson-preparation').getByRole('heading', { name: 'Слова', exact: true }).waitFor();
    const listen = page.locator('#lesson-preparation .lesson-preparation-word .lesson-preparation-item > .lesson-sound-control [data-lesson-audio="word"]');
    await listen.waitFor();
    assert.equal(await listen.getAttribute('data-lesson-reading'), 'わたし');
    assert.equal(new URL(page.url()).hash, firstHref);
    await assertWidth(page, width);
    await page.goBack();
    await courseList(page, width);
    await pick(card(page, 1).locator('a[href="#/identity"]'));
    await page.locator('#wishes [data-wishes-action="start"]').waitFor();
    assert.equal(new URL(page.url()).hash, '#/identity');
    await assertWidth(page, width);
    await page.goBack();
    await courseList(page, width);
    await pick(card(page, 1).locator('a[href="' + grammarHref(identityBlock) + '"]'));
    await page.locator('#recovery-practice-workspace #recovery-practice-example').waitFor();
    await page.locator('#recovery-practice-workspace button.primary[data-practice-action="start"]').waitFor();
    assert.equal(new URL(page.url()).hash, grammarHref(identityBlock));
    await assertWidth(page, width);

    await page.goBack();
    await courseList(page, width);
    const preparation = card(page, 13).locator('a[href^="' + preparationHref + '?"]');
    const href = await preparation.getAttribute('href');
    assert.ok(href);
    assert.deepEqual([...new URLSearchParams(href.split('?')[1])], [['origin', grammarHref(wishesBlock)]]);
    await pick(preparation);
    await page.locator('#lesson-preparation').getByRole('heading', { name: 'Слова', exact: true }).waitFor();
    await page.locator('#lesson-preparation [data-preparation-action="next"]').waitFor();
    assert.equal(new URL(page.url()).hash, href);
    await assertWidth(page, width);

    await page.goBack();
    await courseList(page, width);
    await pick(card(page, 13).locator('a[href="#/wishes"]'));
    await page.locator('#wishes [data-wishes-action="start"]').waitFor();
    assert.equal(new URL(page.url()).hash, '#/wishes');
    await assertWidth(page, width);

    // Вход во второй том не должен завершать первый или сбрасывать диагностику.
    await page.goBack();
    await courseList(page, width);
    await page.getByLabel('Номер урока или тема').fill('26');
    const secondVolume = card(page, 26);
    await secondVolume.getByText('Урок 26 · Том II · N4', { exact: true }).waitFor();
    await pick(secondVolume.getByRole('link', { name: 'Слова и кандзи' }));
    await listen.waitFor();
    assert.equal(await listen.getAttribute('data-lesson-reading'), 'きげん');
    assert.equal(new URL(page.url()).hash, '#/lesson-preparation/n4-explanations-and-help?' +
      new URLSearchParams({ origin: grammarHref('practice-n4-minna-26-grammar') }));
    await assertWidth(page, width);

    await page.goto(server.url + '/#/coverage?level=N5');
    await page.getByRole('heading', { name: 'Карта программы', level: 1, exact: true }).waitFor();
    const choose = page.locator('.page-heading').getByRole('link', { name: 'Выбрать урок', exact: true });
    await choose.waitFor();
    assert.equal(await choose.getAttribute('href'), '#/course');
    const box = await choose.boundingBox();
    assert.ok(box && box.x >= 0 && box.x + box.width <= width && box.y >= 0 && box.y + box.height <= 844);
    await pick(choose);
    await card(page, 1).waitFor();
    await pick(words);
    await page.locator('#lesson-preparation').getByRole('heading', { name: 'Слова', exact: true }).waitFor();
    assert.equal(new URL(page.url()).hash, firstHref);

    if (saved) {
      await page.goto(server.url + '/#/');
      await recommended.waitFor();
      await pick(recommended);
      const prompt = page.locator('#recovery-prompt').filter({ hasText: saved.started.question.prompt });
      await prompt.waitFor();
      assert.equal(await prompt.textContent(), saved.started.question.prompt);
      const current = await api(diagnosticApi);
      assert.equal(current.step, 'question');
      assert.equal(current.question.id, saved.started.question.id);
      assert.equal(current.revision, saved.started.revision);
      assert.deepEqual((await api('session')).learningEntry, saved.preference);
    }
    assert.deepEqual(await snapshot(), before);
    assert.deepEqual(writes, []);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

try {
  if (!shared) execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  server = await launch(build, join(workspace, 'profile'));
  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true });
  await checkEntry(1440);
  await checkEntry(320, await startDiagnostic());
  console.log('Chrome ' + browser.version() + ' · список уроков на ПК и 320 px, сохранённая диагностика и переходы без зачёта.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
}
