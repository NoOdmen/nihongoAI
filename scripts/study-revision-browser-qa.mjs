import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { launch } from './qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const externalPackage = process.env.NIHONGO_PLAYWRIGHT_PATH;
const { chromium } = await import(externalPackage
  ? pathToFileURL(resolve(externalPackage, 'index.mjs')).href : 'playwright-core');
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-revision-browser-'));
const build = join(workspace, 'release');
const profile = join(workspace, 'profile');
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
  async function refresh() {
    const reply = page.waitForResponse(response => response.url().endsWith(path));
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await (await reply).finished();
    await page.waitForLoadState('networkidle');
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.match(await progress.innerText(), /1 из 3/u);
    assert.equal(await next.getAttribute('href'), '#/lesson/cafe-order');
  }
  await refresh();
  assert.notEqual(oldHref, await next.getAttribute('href'));
  const current = await (await fetch(server.url + path)).json();
  assert.ok(current.stateRevision > before.stateRevision);
  await page.route('**/api/session', route => route.fulfill({ json: oldSession }));
  await page.route(url => url.href.endsWith(path), route => route.fulfill({ json: before }));
  await refresh();
  assert.deepEqual(errors, []);
  console.log('Главная сохранила счётчик и следующую тему после доставки устаревших сессии и плана.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
}
