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
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-correction-qa-'));
const build = join(workspace, 'release');
let server;
let browser;
const errors = [];
const external = [];

async function get(page, path) {
  const response = await page.request.get(server.url + path);
  assert.equal(response.status(), 200, `GET ${path}`);
  return response.json();
}

async function answer(page, value, correct) {
  await page.getByRole('radio', { name: value, exact: true }).check();
  await page.getByRole('button', { name: 'Проверить ответ' }).click();
  await page.locator('.feedback-title').getByText(correct ? 'Верно' : 'Есть ошибка', { exact: true }).waitFor();
}

async function restart(page, data) {
  const port = new URL(server.url).port;
  await server.stop();
  server = undefined;
  server = await launch(build, data, port);
  await page.goto(server.url);
  await page.getByRole('navigation').getByRole('link', { name: /Повторение/u }).click();
  await page.getByRole('heading', { name: 'Карточки для повторения' }).waitFor();
}

async function runCase(page, data, restartBeforeCorrection) {
  server = await launch(build, data);
  await page.goto(server.url);
  await page.locator('.lesson-card[href="#/lesson/introductions"]').click();
  await page.getByRole('button', { name: 'К упражнениям' }).click();
  await page.getByRole('heading', { name: /Рэн говорит «Я старшеклассник»/u }).waitFor();
  await answer(page, 'を', false);
  await page.getByText('Задание сохранено в очереди повторения.').waitFor();
  await page.getByRole('navigation').getByRole('link', { name: /Повторение/u }).click();
  await answer(page, 'は', true);
  await page.getByText('Задание закрыто в очереди.').waitFor();
  await page.getByRole('button', { name: /^(Дальше|К результату)$/u }).click();
  await page.getByRole('heading', { name: 'Карточки для повторения' }).waitFor();
  const opened = await get(page, '/api/cards');
  assert.equal(opened.cards.length, 1);
  const id = opened.cards[0].id;
  await page.getByRole('button', { name: 'Показать ответ' }).click();
  await page.locator('#card-answer').waitFor();
  await page.getByRole('button', { name: 'Вспомнил', exact: true }).click();
  await page.locator('#card-notice').getByText(/Оценка сохранена/u).waitFor();
  const rated = (await get(page, '/api/cards')).cards.find(card => card.id === id);
  assert.equal(rated.lastReview.rating, 'good');
  assert.ok(rated.lastReview.requestId);
  assert.ok(Date.parse(rated.lastReview.reviewedAt));
  const originalExport = await get(page, '/api/progress/export');
  assert.equal(originalExport.memory.reviews.length, 1);
  assert.equal(originalExport.memory.reviews[0].rating, 'good');
  assert.equal(originalExport.memory.corrections.length, 0);

  if (restartBeforeCorrection) {
    await restart(page, data);
    assert.deepEqual((await get(page, '/api/cards')).cards.find(card => card.id === id), rated);
  }
  const history = page.locator('#card-review-history');
  await history.waitFor();
  const row = history.locator('[data-review-card]').filter({ has: page.getByRole('button', { name: 'Исправить оценку' }) });
  assert.equal(await row.count(), 1);
  assert.equal(await row.getAttribute('data-review-card'), id);
  await row.getByRole('button', { name: 'Исправить оценку' }).click();
  const form = page.locator('#card-correction-form');
  await form.waitFor();
  await form.locator('input[name="rating"][value="again"]').check();
  await page.locator('#card-correction-submit').click();
  await page.locator('#card-notice').getByText(/исправлен/iu).waitFor();
  const corrected = (await get(page, '/api/cards')).cards.find(card => card.id === id);
  assert.notEqual(corrected.dueAt, rated.dueAt, 'Исправление должно изменить срок');
  assert.equal(corrected.lastReview.requestId, rated.lastReview.requestId);
  assert.equal(corrected.lastReview.reviewedAt, rated.lastReview.reviewedAt);
  assert.equal(corrected.lastReview.rating, 'again');
  const exported = await get(page, '/api/progress/export');
  assert.deepEqual(exported.memory.reviews, originalExport.memory.reviews, 'Исходная оценка должна остаться в истории');
  assert.equal(exported.memory.corrections.length, 1);
  const correction = exported.memory.corrections[0];
  const review = exported.memory.reviews[0];
  assert.equal(correction.review_sequence, review.sequence);
  assert.equal(correction.previous_rating, 'good');
  assert.equal(correction.rating, 'again');
  assert.ok(correction.request_id);
  assert.equal(review.request_id, rated.lastReview.requestId);
  assert.equal(review.reviewed_at, rated.lastReview.reviewedAt);
  assert.equal(correction.log.reviewTime, rated.lastReview.reviewedAt);
  assert.equal(correction.result.card.dueAt, corrected.dueAt);
  await restart(page, data);
  assert.deepEqual((await get(page, '/api/cards')).cards.find(card => card.id === id), corrected);
  const restored = await get(page, '/api/progress/export');
  assert.deepEqual(restored.memory.reviews, exported.memory.reviews);
  assert.deepEqual(restored.memory.corrections, exported.memory.corrections);
  await server.stop();
  server = undefined;
}

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    if (server && !request.url().startsWith(server.url + '/')) external.push(request.url());
  });
  await runCase(page, join(workspace, 'immediate'), false);
  await runCase(page, join(workspace, 'restarted'), true);
  assert.deepEqual(errors, [], 'Ошибки JavaScript');
  assert.deepEqual(external, [], 'Внешние сетевые запросы');
  console.log('FSRS: исправление оценки и история сохранены после перезапуска, включая исправление после перезапуска.');
} finally {
  if (browser) await browser.close();
  if (server) await server.stop();
  await rm(workspace, { force: true, recursive: true, maxRetries: 3 });
}
