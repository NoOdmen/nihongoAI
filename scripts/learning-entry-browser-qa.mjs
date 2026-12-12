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
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-learning-entry-browser-'));
const build = join(workspace, 'release');
const profile = join(workspace, 'profile');
const errors = [];
let server, peer, browser, page;

const button = name => page.getByRole('button', { name, exact: true });
const link = name => page.getByRole('link', { name, exact: true });
const heading = name => page.getByRole('heading', { name, exact: true });
const entry = () => page.locator('#learning-entry');
const beginner = { path: 'beginner', previousLevel: null };
const returning = { path: 'returning', previousLevel: 'N4' };

async function session(instance = server) {
  const response = await fetch(instance.url + '/api/session');
  assert.equal(response.status, 200);
  return response.json();
}

async function openPage(instance, path, width) {
  page = await browser.newPage({ viewport: { width, height: 844 } });
  page.on('pageerror', error => errors.push(error.stack ?? error.message));
  await page.goto(instance.url + path);
}

async function checkNextStep(instance, href) {
  for (const [view, selector] of [
    ['#/', '#home-next-step a'], ['#/today', '#plan [data-today-primary]'],
    ['#/plan', '#plan-steps li:first-child a'], ['#/sensei/session', '[data-sensei-session-next]'],
  ]) {
    await page.goto(instance.url + '/' + view);
    if (view === '#/sensei/session') {
      await page.locator(`${selector}[href^="${href}${href.includes('?') ? '&' : '?'}session="]`).waitFor();
    } else await page.locator(`${selector}[href="${href}"]`).waitFor();
    if (view === '#/today') assert.equal(await page.locator('#plan [data-action="plan-duration"]').count(), 0);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
  }
}

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  server = await launch(build, profile);
  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true });
  await openPage(server, '/#/', 320);
  const posts = [];
  await page.route('**/api/learning-entry', async route => {
    if (route.request().method() !== 'PUT') return route.continue();
    posts.push(route.request().postDataJSON());
    if (posts.length !== 1) return route.continue();
    const response = await route.fetch();
    assert.equal(response.status(), 200);
    await route.abort('connectionreset');
  });
  const chooseBeginner = button('Я не знаю японский вообще');
  await chooseBeginner.focus();
  await page.keyboard.press('Enter');
  await button('Повторить сохранение').waitFor();
  assert.deepEqual((await session()).learningEntry, beginner);
  await button('Повторить сохранение').click();
  await page.locator('#home-next-step [href="#/foundations?limit=3"]').waitFor();
  await checkNextStep(server, '#/foundations?limit=3');
  await page.goto(server.url + '/#/');
  await entry().getByText('Выбрать другой шаг', { exact: true }).click();
  await entry().getByRole('link', { name: 'Первые фразы', exact: true }).waitFor();
  await entry().getByRole('link', { name: 'К диагностике', exact: true }).waitFor();
  assert.deepEqual(posts[1], posts[0]);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
  await entry().getByRole('link', { name: 'Первые фразы', exact: true }).click();
  await heading('Знакомство').waitFor();
  await link('План занятия').click();
  await button('Сменить маршрут').click();
  await button('Я уже изучал японский').click();
  await page.getByLabel('Прошлый уровень', { exact: true }).selectOption('N4');
  await button('Сохранить маршрут').click();
  await entry().getByText('Выбрать другой шаг', { exact: true }).click();
  await entry().getByRole('link', { name: 'Начать диагностику', exact: true }).click();
  assert.deepEqual((await session()).learningEntry, returning);
  await page.getByRole('radio', { name: 'は・です', exact: true }).check();
  await button('Проверить ответ').click();
  await button('Дальше').click();
  assert.deepEqual((await session()).state.diagnostics, { 'diagnostic-introductions': true });

  const port = new URL(server.url).port;
  await server.stop();
  server = await launch(build, profile, port);
  await page.goto(server.url + '/#/');
  await entry().getByText('Выбрать другой шаг', { exact: true }).click();
  await entry().getByRole('link', { name: 'Продолжить диагностику', exact: true }).click();
  await page.getByRole('heading', { name: /Ты заказываешь какао/u }).waitFor();
  await link('Прогресс').click();
  const status = page.locator('#learning-entry-progress');
  await status.waitFor();
  assert.match(await status.textContent(), /N4/u);
  assert.deepEqual((await session()).learningEntry, returning);
  await page.close();

  peer = await launch(build, join(workspace, 'other-profile'));
  await openPage(peer, '/#/plan', 1440);
  assert.equal((await session(peer)).learningEntry, null);
  await button('Я уже изучал японский').click();
  await page.getByLabel('Прошлый уровень', { exact: true }).selectOption('unknown');
  await button('Сохранить маршрут').click();
  await entry().getByText('Выбрать другой шаг', { exact: true }).click();
  await entry().getByRole('link', { name: 'Начать диагностику', exact: true }).waitFor();
  assert.deepEqual((await session(peer)).learningEntry, { path: 'returning', previousLevel: 'unknown' });
  await button('Сменить маршрут').click();
  await button('Я уже изучал японский').click();
  await page.getByLabel('Прошлый уровень', { exact: true }).selectOption('N2');
  await button('Сохранить маршрут').click();
  await entry().getByText('Возвращение к японскому · самооценка N2').waitFor();
  await checkNextStep(peer, '#/recovery/grammar');
  await page.locator('[data-sensei-session-next]').click();
  await page.getByLabel('Уровень для первого задания').waitFor();
  assert.equal(await page.getByLabel('Уровень для первого задания').inputValue(), 'N2');
  await page.getByRole('link', { name: 'К занятию Sensei', exact: true }).waitFor();
  assert.deepEqual((await session()).learningEntry, returning);
  assert.deepEqual(errors, []);
  console.log('Два учебных входа проверены с клавиатуры на 320 px и 1440 px, включая восстановление диагностики после перезапуска.');
} finally {
  await browser?.close();
  await Promise.all([server?.stop(), peer?.stop()]);
  await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
}
