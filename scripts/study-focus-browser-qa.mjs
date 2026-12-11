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
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-focus-browser-'));
const build = join(workspace, 'release');
const profile = join(workspace, 'profile');
const errors = [];
let server, browser, page;

const nav = () => page.getByRole('navigation', { name: 'Основная навигация' });
const button = name => page.getByRole('button', { name, exact: true });
const start = () => button('Включить режим фокуса');
const exit = () => button('Выйти из режима фокуса');

async function assertFocus(enabled) {
  await (enabled ? exit() : start()).waitFor();
  assert.equal(await page.locator('body').evaluate(body => body.hasAttribute('data-study-focus')), enabled);
  assert.equal(await page.locator('#nav').isVisible(), !enabled);
  assert.equal(await page.locator('.footer').isVisible(), !enabled);
}

async function openHash(hash) {
  await page.evaluate(value => { location.hash = value; }, hash);
  await page.waitForURL(url => url.hash === hash);
}

async function assertNoOverflow() {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
}

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  server = await launch(build, profile);
  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true });
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.stack ?? error.message));

  await page.goto(server.url + '/#/today');
  await start().waitFor();
  const sidebar = await nav().boundingBox();
  const desktopContent = await page.locator('#content').boundingBox();
  assert.ok(sidebar.width < 230 && sidebar.x + sidebar.width < desktopContent.x);
  assert.equal(await nav().getByRole('link').count(), 9);
  assert.equal(await nav().getByRole('link', { name: 'Sensei', exact: true }).getAttribute('href'), '#/sensei');
  await assertNoOverflow();

  await start().focus();
  await page.keyboard.press('Enter');
  await assertFocus(true);
  assert.equal(new URL(page.url()).hash, '#/today');
  await page.locator('#plan [data-today-primary][href="#/diagnostic"]').click();
  await page.getByRole('heading', { name: 'Входная диагностика', exact: true }).waitFor();
  await assertFocus(true);
  await page.reload();
  await assertFocus(true);

  await openHash('#/lesson/meeting-plans?exercise=meeting-plans-time');
  const answer = page.locator('#answer');
  await answer.fill('に');
  await answer.evaluate(input => { globalThis.testFocusInput = input; });
  await page.keyboard.press('Escape');
  await assertFocus(false);
  assert.equal(await answer.inputValue(), 'に');
  assert.equal(await answer.evaluate(input => input === globalThis.testFocusInput && input === document.activeElement), true);
  await start().click();
  await assertFocus(true);
  assert.equal(await answer.evaluate(input => input === globalThis.testFocusInput), true);
  assert.equal(await answer.inputValue(), 'に');
  assert.equal(new URL(page.url()).hash, '#/lesson/meeting-plans?exercise=meeting-plans-time');

  await openHash('#/lesson/introductions');
  const dictionary = button('Словарь');
  await dictionary.click();
  await page.getByRole('dialog', { name: 'Словарь' }).waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('dialog', { name: 'Словарь' }).waitFor({ state: 'hidden' });
  await assertFocus(true);
  assert.equal(await dictionary.evaluate(control => control === document.activeElement), true);

  await page.setViewportSize({ width: 320, height: 844 });
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const pinned = await exit().boundingBox();
  assert.ok(pinned.y >= 0 && pinned.y < 90);
  await assertNoOverflow();
  await page.getByRole('link', { name: 'Все уроки', exact: true }).click();
  await page.waitForURL(url => url.hash === '#/');
  await nav().waitFor();
  assert.equal(await page.locator('.study-focus-button').count(), 0);
  const dock = await nav().boundingBox();
  assert.equal(Math.round(dock.y + dock.height), 844);
  assert.ok(dock.y > 680);
  assert.deepEqual(await nav().getByRole('link').evaluateAll(links => links.map(link => {
    const { left, right, bottom, height } = link.getBoundingClientRect();
    return left >= 0 && right <= innerWidth && bottom <= innerHeight && height >= 44;
  })), Array(9).fill(true));

  await nav().getByRole('link', { name: 'Сегодня', exact: true }).focus();
  await page.keyboard.press('Enter');
  await assertFocus(false);
  await start().click();
  for (const hash of ['#/review', '#/foundations', '#/transfers', '#/lesson/meeting-plans']) {
    await openHash(hash);
    await assertFocus(true);
  }
  await page.getByRole('heading', { name: 'Маршрут урока', exact: true }).waitFor();
  await button('Начать урок').click();
  await page.getByRole('heading', { name: 'Новые слова', exact: true }).waitFor();
  await exit().click();
  await assertFocus(false);
  await page.getByRole('heading', { name: 'Новые слова', exact: true }).waitFor();
  await assertNoOverflow();

  await start().click();
  await openHash('#/progress');
  await nav().waitFor();
  const level = page.getByLabel('Уровень программы');
  await level.waitFor();
  await page.locator('.skill-progress-row').first().waitFor();
  await page.locator('[data-progress-skill="listening"]').getByText(/^Опробовано /u).waitFor();
  await level.focus();
  await level.selectOption('N1');
  await page.locator('#skill-progress-map').waitFor();
  assert.match(await page.locator('#skill-progress-map').getAttribute('href'), /N1/iu);
  await page.locator('[data-progress-skill="listening"]').getByText(/^Опробовано /u).waitFor();
  assert.equal(await level.evaluate(element => document.activeElement === element), true);
  assert.equal(await page.locator('.study-focus-button').count(), 0);
  await assertNoOverflow();

  let localProfile = false;
  const withoutProfile = await browser.newPage({ viewport: { width: 320, height: 844 } });
  await withoutProfile.route('**/api/session', async route => {
    const response = await route.fetch();
    const data = await response.json();
    await route.fulfill({ response, json: localProfile ? data : { ...data, profileId: null } });
  });
  await withoutProfile.goto(server.url + '/#/sensei');
  await withoutProfile.getByText('Подключитесь к локальному серверу, чтобы открыть Sensei.').waitFor();
  assert.equal(await withoutProfile.locator('#nav a').count(), 8);
  assert.equal(await withoutProfile.locator('#nav a[href="#/sensei"]').count(), 0);
  localProfile = true;
  await withoutProfile.getByRole('button', { name: 'Повторить загрузку', exact: true }).press('Enter');
  await withoutProfile.locator('#sensei-workspace [data-sensei-recommendation]').waitFor();
  assert.equal(await withoutProfile.locator('#nav a').count(), 9);
  assert.equal(await withoutProfile.locator('#nav a[href="#/sensei"]').getAttribute('aria-current'), 'page');
  await withoutProfile.close();

  const history = await (await fetch(server.url + '/api/progress/export')).json();
  assert.deepEqual(history.attempts, []);
  assert.deepEqual(errors, []);
  console.log('Режим фокуса повторно открывает учебные страницы, сохраняет черновик и уступает Escape словарю. Навигация проверена на 1440 и 320 px.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
}
