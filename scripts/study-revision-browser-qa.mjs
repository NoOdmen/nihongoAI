import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { backupProfile, restoreProfile } from '../lib/backup.mjs';
import { launch } from './qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const externalPackage = process.env.NIHONGO_PLAYWRIGHT_PATH;
const { chromium } = await import(externalPackage
  ? pathToFileURL(resolve(externalPackage, 'index.mjs')).href : 'playwright-core');
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-revision-browser-'));
const build = join(workspace, 'release');
const profile = join(workspace, 'profile');
const backup = join(workspace, 'backup');
const restored = join(workspace, 'restored');
const errors = [];
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { submitAttempt } from './qa-attempt.mjs';

let browser, server;
try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  server = await launch(build, profile);
  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
  page.on('pageerror', error => errors.push(error.message));
  const path = '/api/study-plan?mode=today&home=1';
  const homePlanUrl = url => url.href.endsWith(path);
  const before = await (await fetch(server.url + path)).json();
  const oldSession = await (await fetch(server.url + '/api/session')).json();
  await page.goto(server.url + '/#/', { waitUntil: 'networkidle' });
  const progress = page.locator('.route-section .text-link');
  const next = page.locator('#home-next-step a');
  assert.match(await progress.innerText(), /0 из 3/u);
  const oldHref = await next.getAttribute('href');
  const course = JSON.parse(await readFile(join(build, 'public/course.json'), 'utf8'));
  for (const exercise of course.lessons[0].exercises) {
    await submitAttempt(server.url, { requestId: randomUUID(), mode: 'lesson',
      exerciseId: exercise.id, answer: exercise.answers[0] });
  }
  async function refresh(completed = 1, href = '#/lesson/cafe-order') {
    const reply = page.waitForResponse(response => response.url().endsWith(path));
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await (await reply).finished();
    await page.waitForLoadState('networkidle');
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.ok((await progress.innerText()).includes(completed + ' из 3'));
    if (href) await page.locator('#home-next-step a[href="' + href + '"]').waitFor({ timeout: 5000 });
  }
  await refresh();
  assert.notEqual(oldHref, await next.getAttribute('href'));
  const current = await (await fetch(server.url + path)).json();
  assert.ok(current.stateRevision > before.stateRevision);
  await backupProfile(profile, backup);
  await page.route('**/api/session', route => route.fulfill({ json: oldSession }));
  await page.route(homePlanUrl, route => route.fulfill({ json: before }));
  await refresh();
  await page.unroute('**/api/session');
  await page.unroute(homePlanUrl);
  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  mobile.on('pageerror', error => errors.push(error.message));
  mobile.setDefaultTimeout(10000);
  await mobile.goto(server.url + '/#/plan');
  await mobile.locator('[data-minutes="60"][aria-pressed="true"]').waitFor();
  const response = await page.request.put(server.url + '/api/study-plan', {
    data: { minutes: 20, previousMinutes: 60, attemptContext: current.attemptContext },
  });
  assert.equal(response.status(), 200);
  const conflict = mobile.waitForResponse(r => r.url().endsWith('/api/study-plan') && r.request().method() === 'PUT');
  await mobile.locator('[data-minutes="30"]').click();
  assert.equal((await conflict).status(), 409);
  await mobile.locator('[data-minutes="20"][aria-pressed="true"]').waitFor();
  assert.match(await mobile.locator('#plan-error').innerText(), /План обновлён/u);
  await mobile.goto(server.url + '/#/sensei/session?minutes=10');
  const action = mobile.locator('[data-sensei-session-next]');
  await action.waitFor();
  const budget = mobile.locator('[data-sensei-budget]');
  const originalBudget = await budget.innerText();
  const originalUrl = mobile.url();
  assert.match(await action.getAttribute('href'), /cafe-order/u);
  await action.focus();
  for (const exercise of course.lessons[1].exercises) {
    await submitAttempt(server.url, { requestId: randomUUID(), mode: 'lesson',
      exerciseId: exercise.id, answer: exercise.answers[0] });
  }
  await mobile.evaluate(() => window.dispatchEvent(new Event('focus')));
  await mobile.locator('[data-sensei-session-next][href*="meeting-plans"]').waitFor();
  assert.equal(await budget.innerText(), originalBudget);
  assert.equal(mobile.url(), originalUrl);
  assert.ok(await action.evaluate(el => document.activeElement === el));
  assert.equal((await (await fetch(server.url + '/api/study-plan')).json()).minutes, 20);
  let deliveries = 0;
  await mobile.route(url => url.href.endsWith('/api/study-plan?mode=today'), async route => {
    deliveries++;
    if (deliveries === 1) return route.fulfill({ json: current });
    await route.continue();
  });
  await mobile.goto(server.url + '/#/today');
  await mobile.locator('#plan-steps li:first-child a[href*="meeting-plans"]').waitFor();
  assert.equal(deliveries, 2);
  await refresh(2, '#/lesson/meeting-plans');
  await mobile.goto(server.url + '/#/plan');
  await mobile.getByRole('button', { name: 'Я уже изучал японский', exact: true }).click();
  await mobile.getByLabel('Прошлый уровень', { exact: true }).selectOption('N4');
  const external = await page.request.put(server.url + '/api/learning-entry', {
    data: { profileId: oldSession.profileId, attemptContext: current.attemptContext,
      previousEntry: null, path: 'beginner', previousLevel: null },
  });
  assert.equal(external.status(), 200);
  const staleEntry = mobile.waitForResponse(r => r.url().endsWith('/api/learning-entry') && r.request().method() === 'PUT');
  await mobile.getByRole('button', { name: 'Сохранить маршрут', exact: true }).click();
  assert.equal((await staleEntry).status(), 409);
  await mobile.locator('#learning-entry').getByText('Путь с нуля', { exact: true }).waitFor();
  const after = await (await fetch(server.url + '/api/session')).json();
  assert.equal(after.learningEntry.path, 'beginner');
  assert.equal(after.state.completed.length, 2);

  const latePlan = await (await fetch(server.url + path)).json();
  assert.equal(latePlan.stateRevision, after.stateRevision);
  const { port } = new URL(server.url);
  await server.stop();
  await restoreProfile(backup, restored);
  server = await launch(build, restored, port);
  const restoredSession = await (await fetch(server.url + '/api/session')).json();
  assert.equal(restoredSession.profileId, after.profileId);
  assert.equal(restoredSession.stateRevision, current.stateRevision);
  assert.notEqual(restoredSession.attemptContext, after.attemptContext);
  await refresh();

  await page.route('**/api/session', route => route.fulfill({ json: after }));
  await page.route(homePlanUrl, route => route.fulfill({ json: latePlan }));
  await refresh();
  await page.unroute('**/api/session');
  await page.unroute(homePlanUrl);

  await server.stop();
  server = await launch(build, join(workspace, 'isolated'), port);
  await refresh(0, oldHref);
  await page.route('**/api/session', route => route.fulfill({ json: after }));
  await page.route(homePlanUrl, route => route.fulfill({ json: latePlan }));
  await refresh(0, oldHref);
  assert.deepEqual(errors, []);
  console.log('На 390 px сохранена длительность второго устройства, Sensei обновил урок без потери минут и фокуса.');
  console.log('Главная сохранила счётчик и следующую тему после доставки устаревших сессии и плана, включая смену поколения.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
}
