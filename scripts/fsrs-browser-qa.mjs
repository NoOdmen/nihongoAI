import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { launch } from './qa-server.mjs';

const externalPackage = process.env.NIHONGO_PLAYWRIGHT_PATH;
const { chromium } = await import(externalPackage
  ? pathToFileURL(resolve(externalPackage, 'index.mjs')).href
  : 'playwright-core');
const root = resolve(import.meta.dirname, '..');
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-fsrs-qa-'));
const build = join(workspace, 'release');
const data = join(workspace, 'profile');
let server;
let browser;
const errors = [];
const external = [];

async function cards(page) {
  const response = await page.request.get(server.url + '/api/cards');
  assert.equal(response.status(), 200, 'GET /api/cards');
  const result = await response.json();
  assert.ok(Array.isArray(result.cards));
  assert.ok(result.summary && typeof result.summary === 'object');
  return result;
}

async function answer(page, value, correct) {
  await page.getByRole('radio', { name: value, exact: true }).check();
  await page.getByRole('button', { name: 'Проверить ответ' }).click();
  await page.locator('.feedback-title').getByText(correct ? 'Верно' : 'Есть ошибка', { exact: true }).waitFor();
}

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  server = await launch(build, data);
  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    if (!request.url().startsWith(server.url + '/')) external.push(request.url());
  });

  await page.goto(server.url);
  await page.locator('.lesson-card[href="#/lesson/introductions"]').click();
  await page.getByRole('button', { name: 'К упражнениям' }).click();
  await page.getByRole('heading', { name: /Рэн говорит «Я старшеклассник»/u }).waitFor();
  await answer(page, 'を', false);
  await page.getByText('Задание сохранено в очереди повторения.').waitFor();
  assert.equal((await cards(page)).cards.length, 0, 'Ошибка не должна открывать карточку');

  await page.getByRole('navigation').getByRole('link', { name: /Повторение/u }).click();
  await page.getByRole('heading', { name: /Рэн говорит «Я старшеклассник»/u }).waitFor();
  await answer(page, 'は', true);
  await page.getByText('Задание закрыто в очереди.').waitFor();
  await page.getByRole('button', { name: /^(Дальше|К результату)$/u }).click();
  await page.getByRole('heading', { name: 'Очередь повторения пуста' }).waitFor();
  const opened = await cards(page);
  assert.equal(opened.cards.length, 1, 'После исправления должна открыться одна карточка');
  const original = opened.cards[0];
  assert.equal(original.lessonId, 'introductions');
  assert.equal(original.available, true);
  assert.equal(original.revision, 0);
  assert.equal(opened.summary.new, 1);

  await page.getByRole('heading', { name: 'Карточки для повторения' }).waitFor();
  await page.getByRole('button', { name: 'Показать ответ' }).click();
  await page.locator('#card-answer').waitFor();
  await page.getByRole('button', { name: 'Вспомнил', exact: true }).click();
  await page.locator('#card-notice').getByText(/Оценка сохранена/u).waitFor();
  await page.waitForFunction(async id => {
    const result = await fetch('/api/cards').then(response => response.json());
    return result.cards.find(card => card.id === id)?.revision === 1;
  }, original.id);
  const scheduled = await cards(page);
  const reviewed = scheduled.cards.find(card => card.id === original.id);
  assert.ok(reviewed, 'Оценённая карточка существует');
  assert.equal(reviewed.revision, 1);
  assert.equal(reviewed.contentVersion, original.contentVersion);
  assert.equal(reviewed.available, false);
  assert.ok(Date.parse(reviewed.dueAt) > Date.now(), 'Срок карточки должен быть в будущем');
  assert.equal(scheduled.summary.future, 1);
  assert.equal(scheduled.summary.new, 0);
  assert.equal(scheduled.summary.nextDueAt, reviewed.dueAt);

  const port = new URL(server.url).port;
  await server.stop();
  server = undefined;
  server = await launch(build, data, port);
  await page.goto(server.url);
  const restored = await cards(page);
  assert.ok(restored.attemptContext && scheduled.attemptContext);
  assert.notEqual(restored.attemptContext, scheduled.attemptContext, 'После перезапуска нужен новый контекст формы');
  assert.deepEqual(restored, { ...scheduled, attemptContext: restored.attemptContext },
    'Перезапуск не должен пересчитывать расписание');
  await page.getByRole('navigation').getByRole('link', { name: /Повторение/u }).click();
  await page.getByRole('heading', { name: 'Карточки для повторения' }).waitFor();
  await page.locator('#cards').getByText(/Ближайший срок/u).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Показать ответ' }).count(), 0);
  assert.deepEqual(errors, [], 'Ошибки JavaScript');
  assert.deepEqual(external, [], 'Внешние сетевые запросы');
  console.log('FSRS: ошибка исправлена через очередь; оценка «Вспомнил» назначила будущий срок, сохранённый после перезапуска.');
} finally {
  if (browser) await browser.close();
  if (server) await server.stop();
  await rm(workspace, { force: true, recursive: true, maxRetries: 3 });
}
