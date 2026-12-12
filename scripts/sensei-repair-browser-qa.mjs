import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { progressFilename } from '../lib/profile.mjs';
import { submitAttempt } from './qa-attempt.mjs';
import { launch } from './qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const externalPackage = process.env.NIHONGO_PLAYWRIGHT_PATH;
const { chromium } = await import(externalPackage
  ? pathToFileURL(resolve(externalPackage, 'index.mjs')).href : 'playwright-core');
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-sensei-repair-'));
const build = join(workspace, 'release');
const profile = join(workspace, 'profile');
const intro = 'introductions-topic';
const cafe = 'cafe-order-water';
const endpoint = 'sensei-repair';
const transferAnswer = '姉は先生です。';
const hour = 3600000;
const errors = [];
const posts = [];
const transfers = [];
let server, browser, page;
let lostReceipt;
let deliverOldQueue = false;

const link = name => page.getByRole('link', { name, exact: true });
const button = name => page.getByRole('button', { name, exact: true });
const heading = name => page.getByRole('heading', { name, exact: true });
const picker = () => page.getByLabel('Ошибка для разбора', { exact: true });
const hint = () => page.locator('[data-repair-hint]');
const repairForm = () => page.locator('[data-repair-form]');
const result = () => page.locator('[data-repair-result]');
const transferForm = () => page.locator('#transfer-practice');
const option = value => repairForm().getByRole('radio', { name: value, exact: true });

async function api(segment, body) {
  const response = await fetch(server.url + '/api/' + segment, body === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  assert.equal(response.status, 200, segment);
  return response.json();
}

async function seed(exerciseId, answer) {
  const requestId = randomUUID();
  const data = await submitAttempt(server.url, { requestId, exerciseId, answer, mode: 'lesson' });
  assert.equal(data.result.correct, false);
  return requestId;
}

async function activate(control, key = 'Enter') {
  await control.waitFor();
  await control.focus();
  await control.press(key);
}

function ageCorrection(mistakeId, correctionId) {
  using database = new DatabaseSync(join(profile, progressFilename), { timeout: 5000 });
  const update = database.prepare('UPDATE attempts SET created_at = ? WHERE request_id = ? AND exercise_id = ? AND mode = ? AND correct = ?');
  const corrected = Date.now() - 73 * hour;
  assert.equal(update.run(new Date(corrected - hour).toISOString(), mistakeId, intro, 'lesson', 0).changes, 1);
  assert.equal(update.run(new Date(corrected).toISOString(), correctionId, intro, 'review', 1).changes, 1);
  return new Date(corrected + 72 * hour).toISOString();
}

async function widthIs(width) {
  const sizes = await page.evaluate(() => [document.documentElement.clientWidth, document.documentElement.scrollWidth]);
  assert.equal(sizes[0], width);
  assert.ok(sizes[1] <= width, 'Содержимое шире экрана: ' + sizes[1] + ' > ' + width);
}

function scheduleRows(data, exerciseId) {
  return data.schedule.filter(item => item.senseiRepair === exerciseId);
}

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  server = await launch(build, profile);
  const mistakeId = await seed(intro, 'を');
  await seed(cafe, '水にください');
  const original = await api('progress/export');
  assert.equal(original.attempts.length, 2);
  const queue = await api(endpoint);
  assert.deepEqual(queue.items.map(item => item.id), [intro, cafe]);
  for (const item of queue.items) {
    for (const key of ['answers', 'expected', 'explanation', 'hint']) assert.equal(Object.hasOwn(item, key), false);
  }
  assert.deepEqual(scheduleRows(await api('transfers'), intro), []);

  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true });
  page = await browser.newPage({ viewport: { width: 320, height: 844 } });
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.message));
  await page.route(/\/api\/sensei-repair(?:\?|$)/u, async route => {
    const request = route.request();
    if (deliverOldQueue && request.method() === 'GET' && new URL(request.url()).search === '') {
      deliverOldQueue = false;
      return route.fulfill({ json: queue });
    }
    if (request.method() !== 'POST') return route.continue();
    const input = request.postDataJSON();
    posts.push(input);
    if (input.exerciseId !== intro || lostReceipt) return route.continue();
    const saved = await route.fetch();
    assert.equal(saved.status(), 200);
    lostReceipt = await saved.json();
    await route.abort('connectionreset');
  });
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/transfers' && request.method() === 'POST') {
      transfers.push(request.postDataJSON());
    }
  });

  await page.goto(server.url + '/#/review');
  const entry = link('Разобрать ошибки с Sensei');
  assert.equal(await entry.getAttribute('href'), '#/sensei/review');
  await activate(entry);
  assert.equal(new URL(page.url()).hash, '#/sensei/review');
  await heading('Разбор ошибок с Sensei').waitFor();
  await widthIs(320);
  await picker().selectOption(intro);
  assert.equal(await hint().count(), 0);
  assert.equal(await result().count(), 0);
  assert.equal(await option('は').isChecked(), false);
  await activate(option('を'), 'Space');
  assert.equal(await option('を').isChecked(), true);
  await activate(button('Объяснить иначе'));
  await hint().getByText('母も医者です。', { exact: true }).waitFor();
  assert.equal(await hint().evaluate(node => document.activeElement === node), true);
  assert.equal(await hint().getByText('Моя мама тоже врач.', { exact: true }).isVisible(), true);
  assert.doesNotMatch(await hint().innerText(), /は|姉は先生です/u);
  assert.equal(await option('を').isChecked(), true);
  assert.equal(await option('は').isChecked(), false);
  assert.equal(await picker().inputValue(), intro);
  assert.deepEqual(await api(endpoint), queue);
  assert.deepEqual(await api('progress/export'), original);
  assert.equal(posts.length, 0);

  await activate(option('は'), 'Space');
  await activate(button('Проверить ответ'));
  await button('Повторить отправку').waitFor();
  assert.match(await page.locator('[data-repair-error]').innerText(), /Можно повторить с тем же ответом/u);
  assert.equal(await option('は').isChecked(), true);
  assert.equal(await option('は').isEnabled(), false);
  const correctedWhileOffline = await api('progress/export');
  const corrected = correctedWhileOffline.attempts.filter(item => item.exerciseId === intro && item.mode === 'review');
  assert.equal(corrected.length, 1);
  assert.equal(corrected[0].correct, true);
  assert.equal(lostReceipt.followup.status, 'waiting');
  assert.equal(posts.length, 1);

  await activate(button('Повторить отправку'));
  await result().getByText('Ошибка исправлена', { exact: true }).waitFor();
  assert.match(await result().locator('[data-repair-followup]').innerText(), /появится в «Сегодня»/u);
  assert.equal(posts.length, 2);
  assert.deepEqual(posts[1], posts[0]);
  assert.deepEqual(await api('progress/export'), correctedWhileOffline);
  const waiting = scheduleRows(await api('transfers'), intro);
  assert.equal(waiting.length, 1);
  assert.equal(waiting[0].status, 'waiting');
  assert.equal(waiting[0].exerciseId, lostReceipt.followup.exerciseId);
  assert.deepEqual((await api(endpoint)).items.map(item => item.id), [cafe]);

  await page.setViewportSize({ width: 1280, height: 900 });
  await widthIs(1280);
  await picker().selectOption(cafe);
  const text = repairForm().getByLabel('Ваш ответ', { exact: true });
  await text.fill('みずをくださ');
  await activate(button('Объяснить иначе'));
  await hint().getByText('切手をください。', { exact: true }).waitFor();
  assert.equal(await text.inputValue(), 'みずをくださ');
  assert.equal(await hint().getByText('母も医者です。', { exact: true }).count(), 0);
  assert.deepEqual(await api('progress/export'), correctedWhileOffline);
  const secondDevice = await api(endpoint);
  const laterMistake = await api(endpoint, { profileId: secondDevice.profileId, attemptContext: secondDevice.attemptContext,
    attemptRevision: secondDevice.attemptRevisions[cafe], exerciseId: cafe, requestId: randomUUID(), answer: '水にください' });
  assert.equal(laterMistake.result.correct, false);
  const beforeStale = await api('progress/export');
  await text.fill('みずをください');
  await activate(button('Проверить ответ'));
  const staleNotice = page.locator('[data-repair-error]');
  await staleNotice.waitFor();
  assert.match(await staleNotice.innerText(), /очередь ошибок изменились/u);
  assert.deepEqual(await api('progress/export'), beforeStale);
  await activate(button('Обновить список ошибок'));
  await text.waitFor();
  assert.equal(await text.inputValue(), 'みずをください');
  await activate(button('Проверить ответ'));
  await result().getByText('Ошибка исправлена', { exact: true }).waitFor();
  const noErrors = page.getByText('Сейчас нет открытых ошибок для разбора с Sensei.', { exact: true });
  await noErrors.waitFor();
  assert.deepEqual((await api(endpoint)).items, []);

  await page.evaluate(() => { location.hash = '#/sensei'; });
  await page.locator('#sensei-workspace').waitFor();
  deliverOldQueue = true;
  await page.evaluate(() => { location.hash = '#/sensei/review'; });
  await button('Обновить список ошибок').waitFor();
  assert.equal(await picker().count(), 0);
  assert.equal(await page.locator('a[href="#/review"] .nav-count').count(), 0);
  await activate(button('Обновить список ошибок'));
  await noErrors.waitFor();

  const dueAt = ageCorrection(mistakeId, posts[0].requestId);
  const due = await api('transfers');
  assert.deepEqual(scheduleRows(due, intro).map(item => [item.status, item.dueAt]), [['due', dueAt]]);
  assert.deepEqual(scheduleRows(due, cafe).map(item => item.status), ['waiting']);
  const secondCheck = due.units.find(unit => unit.id === waiting[0].exerciseId);
  assert.ok(secondCheck);
  const [newQuestion] = secondCheck.exercises;
  assert.deepEqual(Object.keys(newQuestion).sort(), ['id', 'ja', 'kind', 'prompt']);
  assert.equal(newQuestion.kind, 'input');
  assert.ok(!JSON.stringify(secondCheck).includes(transferAnswer));
  const beforeTransfer = await api('progress/export');
  assert.equal(beforeTransfer.attempts.length, 5);
  assert.equal(beforeTransfer.transfers, undefined);
  await activate(link('Сегодня'));
  await heading('Сегодня').waitFor();
  const planned = link('Пройти отложенные проверки');
  assert.equal(await planned.getAttribute('href'), '#/transfers?limit=1');
  await activate(planned);
  await heading(newQuestion.prompt).waitFor();
  await page.locator('#transfer-context').getByRole('heading', { name: secondCheck.title, exact: true }).waitFor();
  assert.equal(await transferForm().getByText(transferAnswer, { exact: true }).count(), 0);
  const transferInput = transferForm().getByLabel('Ваш ответ', { exact: true });
  await transferInput.fill(transferAnswer);
  await activate(transferForm().getByRole('button', { name: 'Проверить ответ', exact: true }));
  await transferForm().getByText('Верно', { exact: true }).waitFor();
  assert.match(await transferForm().innerText(), /姉は先生です。/u);
  assert.equal(transfers.length, 1);
  assert.equal(transfers[0].exerciseId, waiting[0].exerciseId);
  assert.notEqual(transfers[0].requestId, posts[0].requestId);
  await activate(button('К результату'));
  await heading('Проверка пройдена').waitFor();
  const finalSchedule = await api('transfers');
  assert.deepEqual(scheduleRows(finalSchedule, intro).map(item => item.status), ['complete']);
  assert.deepEqual(scheduleRows(finalSchedule, cafe).map(item => item.status), ['waiting']);
  assert.ok(finalSchedule.solvedIds.includes(waiting[0].exerciseId));
  assert.equal((await api('study-plan?mode=today')).steps.some(step => step.kind === 'transfers'), false);

  const final = await api('progress/export');
  assert.deepEqual(final.attempts, beforeTransfer.attempts);
  assert.deepEqual(final.memory, beforeTransfer.memory);
  assert.deepEqual(final.preferences, beforeTransfer.preferences);
  assert.equal(final.transfers.attempts.length, 1);
  assert.equal(final.transfers.attempts[0].exerciseId, transfers[0].exerciseId);
  assert.equal(final.transfers.attempts[0].contentVersion, 'sensei-repair-v1');
  assert.equal(final.transfers.attempts[0].correct, true);
  assert.deepEqual(errors, []);
  console.log('В Chromium на 320 и 1280 px проверены два разбора, повтор без дубля, устаревшие форма и снимок, сохранение ввода и отложенное задание из «Сегодня».');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
