import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { progressFilename } from '../lib/profile.mjs';
import { launch } from './qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const externalPackage = process.env.NIHONGO_PLAYWRIGHT_PATH;
const { chromium } = await import(externalPackage
  ? pathToFileURL(resolve(externalPackage, 'index.mjs')).href : 'playwright-core');
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-lesson-route-browser-'));
const build = join(workspace, 'release');
const profile = join(workspace, 'profile');
const lessonId = 'meeting-plans';
const lessonUrl = `/#/lesson/${lessonId}`;
const errors = [];
let server, browser, page;

const button = name => page.getByRole('button', { name, exact: true });
const heading = name => page.getByRole('heading', { name, exact: true });
const lesson = () => page.locator('#lesson-route');
const feedback = () => lesson().locator('#lesson-route-feedback');
const furigana = () => lesson().getByLabel('Фуригана', { exact: true });
const stage = () => lesson().locator('[aria-current="step"]');
const transfer = () => page.locator(`#transfer-schedule [data-transfer-lesson="${lessonId}"]`);

async function api(path) {
  const response = await fetch(server.url + '/api/' + path);
  assert.equal(response.status, 200, path);
  return response.json();
}

async function selectMode(mode) {
  const saved = page.waitForResponse(response => response.url().includes('/api/lesson-route?') &&
    response.request().method() === 'POST' && response.request().postDataJSON().value === mode);
  await furigana().selectOption(mode);
  assert.equal((await saved).status(), 200);
  await furigana().locator(`option[value="${mode}"]:checked`).waitFor({ state: 'attached' });
  await furigana().and(page.locator('select:enabled')).waitFor();
}

async function choice(answer, expected = 'Верно') {
  await lesson().getByRole('radio', { name: answer, exact: true }).check();
  await button('Проверить ответ').click();
  await feedback().getByText(expected, { exact: true }).waitFor();
  await button('Продолжить').click();
}

async function textAnswer(answer, expected = 'Верно') {
  await lesson().getByRole('textbox').fill(answer);
  await button('Проверить ответ').click();
  await feedback().getByText(expected, { exact: true }).waitFor();
}

async function assertNoOverflow() {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
}

function ageCompletion() {
  using database = new DatabaseSync(join(profile, progressFilename));
  const adjust = database.prepare(`UPDATE lesson_route_events
    SET state_json = json_set(state_json, '$.completedAt', ?)
    WHERE lesson_id = ? AND revision = (
      SELECT max(revision) FROM lesson_route_events WHERE lesson_id = ?
    )`);
  assert.equal(adjust.run(new Date(Date.now() - 73 * 3600000).toISOString(), lessonId, lessonId).changes, 1);
}

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  server = await launch(build, profile);
  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true });
  page = await browser.newPage({ viewport: { width: 320, height: 844 } });
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.stack ?? error.message));
  const secondTab = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await secondTab.goto(server.url + '/#/');
  await secondTab.locator('#home-next-step [href="#/diagnostic"]').waitFor();

  await page.goto(server.url + lessonUrl + '?exercise=meeting-plans-time');
  await heading('«Давайте встретимся в четыре». Введи в пропуск одну частицу хираганой, без знаков препинания.').waitFor();
  await page.locator('#answer').fill('に');
  await button('Проверить ответ').click();
  await page.locator('#practice .feedback').getByText('Верно', { exact: true }).waitFor();
  const before = await api('progress/export');
  assert.equal(before.attempts.length, 1);

  await page.goto(server.url + '/#/lesson/cafe-order');
  await heading('Ситуация').waitFor();
  await page.goto(server.url + lessonUrl);
  await heading('Маршрут урока').waitFor();
  await lesson().getByRole('link', { name: 'Прежние упражнения урока', exact: true }).click();
  await heading('Ситуация').waitFor();
  await page.getByRole('link', { name: 'К маршруту урока', exact: true }).click();
  await button('Начать урок').focus();
  await page.keyboard.press('Enter');
  await heading('Новые слова').waitFor();
  assert.equal(await stage().innerText(), 'Слова');
  assert.equal(await furigana().inputValue(), 'unfamiliar');
  assert.ok(await lesson().locator('ruby').count() > 0);

  await page.setViewportSize({ width: 1440, height: 900 });
  const columns = await lesson().locator('.lesson-route-cards').evaluate(list =>
    getComputedStyle(list).gridTemplateColumns.split(' ').length);
  assert.equal(columns, 2);
  await selectMode('on-demand');
  assert.equal(await lesson().locator('ruby').count(), 0);
  const book = lesson().locator('.lesson-route-card').filter({ hasText: 'Здесь библиотека.' });
  assert.equal(await book.getByText('Здесь библиотека.', { exact: true }).isVisible(), false);
  await book.getByRole('button', { name: 'Показать чтение и перевод: 図書館', exact: true }).focus();
  await page.keyboard.press('Enter');
  await book.locator('ruby rt').first().waitFor();
  await book.getByText('Здесь библиотека.', { exact: true }).waitFor();
  assert.equal(await book.getByRole('button', { name: 'Скрыть чтение и перевод: 図書館', exact: true })
    .evaluate(control => control === document.activeElement), true);
  await assertNoOverflow();

  await page.setViewportSize({ width: 320, height: 844 });
  await page.reload();
  await heading('Новые слова').waitFor();
  assert.equal(await furigana().inputValue(), 'on-demand');
  assert.equal(await lesson().locator('ruby').count(), 0);
  await selectMode('always');
  assert.ok(await lesson().locator('ruby').count() > 0);
  await lesson().getByRole('button', { name: 'Словарь', exact: true }).click();
  await page.getByRole('dialog', { name: 'Словарь' }).waitFor();
  await page.getByLabel('Слово, форма или кандзи').fill('図書館');
  await page.getByRole('button', { name: 'Найти', exact: true }).click();
  await page.locator('#glossary-results').getByText('Библиотека', { exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await assertNoOverflow();

  await button('Проверить слова').click();
  await heading('Проверка слов').waitFor();
  await lesson().getByText('Задание 1 из 2', { exact: true }).waitFor();
  await choice('駅', 'Разберём ответ');
  await lesson().getByText('Задание 2 из 2', { exact: true }).waitFor();
  await choice('五時', 'Разберём ответ');
  await heading('Кандзи из этих слов').waitFor();
  assert.equal(await stage().innerText(), 'Кандзи');
  await selectMode('unfamiliar');
  assert.ok(await lesson().locator('ruby rt').filter({ hasText: /^としょかん$/u }).count() > 0);
  assert.ok(await lesson().locator('ruby rt').filter({ hasText: /^なんじ$/u }).count() > 0);

  await button('Проверить чтение').click();
  await heading('Проверка чтения').waitFor();
  assert.equal(await lesson().locator('ruby').count(), 0);
  assert.equal(await lesson().getByText('なんじ', { exact: true }).count(), 0);
  await button('Подсказка').click();
  await lesson().getByText('なんじ', { exact: true }).waitFor();
  await textAnswer('なんじ', 'Выполнено с помощью');
  await button('Продолжить').click();
  await lesson().getByText('Задание 2 из 2', { exact: true }).waitFor();
  await lesson().getByRole('textbox').fill('としょかん');
  await lesson().getByText('Черновик сохранён в общем профиле.', { exact: true }).waitFor();
  await page.reload();
  await lesson().getByRole('textbox').waitFor();
  assert.equal(await lesson().getByRole('textbox').inputValue(), 'としょかん');
  await secondTab.bringToFront();
  await secondTab.evaluate(() => window.dispatchEvent(new Event('focus')));
  const savedLink = secondTab.locator('#home-next-step [href="#/lesson/meeting-plans?resume=1"]');
  await savedLink.click();
  await secondTab.locator('#lesson-route-step').waitFor();
  await secondTab.waitForFunction(() => {
    const heading = document.querySelector('#lesson-route-step');
    const box = heading?.getBoundingClientRect();
    return box && box.top >= 0 && box.bottom <= innerHeight && document.activeElement === heading;
  });
  await secondTab.waitForFunction(() => document.querySelector('#lesson-route-answer')?.value === 'としょかん');
  await secondTab.close();
  await page.bringToFront();
  await textAnswer('としょかん');
  await button('Продолжить').click();
  await heading('Грамматика').waitFor();
  assert.equal(await stage().innerText(), 'Грамматика');
  assert.equal(await lesson().locator('ruby rt').filter({ hasText: /^としょかん$/u }).count(), 0);
  await selectMode('always');
  await lesson().locator('ruby rt').filter({ hasText: /^としょかん$/u }).waitFor();
  await button('Попробовать').click();
  await choice('で');
  await textAnswer('に');
  await button('Продолжить').click();
  await textAnswer('どこで');
  await button('Продолжить').click();
  await heading('Самостоятельное закрепление').waitFor();
  assert.equal(await stage().innerText(), 'Закрепление');
  assert.equal(await lesson().locator('.prompt-ja').count(), 0);
  await textAnswer('こんにちは。', 'Разберём ответ');
  assert.equal(await stage().innerText(), 'Закрепление');
  await page.reload();
  await feedback().getByText('Разберём ответ', { exact: true }).waitFor();
  await lesson().getByRole('textbox').waitFor();

  const submissions = [];
  await page.route('**/api/lesson-route?**', async interception => {
    const request = interception.request();
    if (request.method() !== 'POST' || request.postDataJSON().step !== 'reinforcement') return interception.continue();
    submissions.push(request.postDataJSON());
    if (submissions.length > 1) return interception.continue();
    const accepted = await interception.fetch();
    assert.equal(accepted.status(), 200);
    await interception.abort('connectionreset');
  });
  await lesson().getByRole('textbox').fill('えきの前で四時に会いましょう。');
  await button('Проверить ответ').click();
  await button('Повторить отправку').waitFor();
  assert.equal(await lesson().getByRole('textbox').inputValue(), 'えきの前で四時に会いましょう。');
  await button('Повторить отправку').click();
  await heading('Урок пройден').waitFor();
  await feedback().getByText('Выполнено с помощью', { exact: true }).waitFor();
  await feedback().getByText('Источник задания', { exact: true }).click();
  await feedback().getByText('Версия', { exact: true }).waitFor();
  assert.deepEqual(submissions[0], submissions[1]);
  await lesson().locator('time').waitFor();
  await page.goto(server.url + '/#/transfers');
  await transfer().and(page.locator('[data-status="waiting"]')).waitFor();
  assert.equal(await transfer().count(), 1);
  await assertNoOverflow();

  const port = new URL(server.url).port;
  await server.stop();
  ageCompletion();
  server = await launch(build, profile, port);
  await page.goto(server.url + '/#/today');
  await page.locator('#plan [data-today-primary][href="#/transfers?limit=1"]').click();
  await transfer().getByRole('link', { name: 'Встреча перед библиотекой' }).click();
  assert.equal(new URL(page.url()).hash, '#/lesson/meeting-plans?guided=delayed');
  await heading('Отложенная проверка').waitFor();
  assert.equal(await lesson().locator('.prompt-ja').count(), 0);
  await textAnswer('五時に図書館の前で会いましょう。', 'Выполнено самостоятельно');
  await heading('Отложенная проверка завершена').waitFor();
  await page.goto(server.url + '/#/progress');
  await page.getByText('Справился самостоятельно позже', { exact: true }).waitFor();
  await page.getByText('Выполнено с помощью', { exact: true }).waitFor();
  const totalAnswers = page.locator('.stat').filter({ hasText: 'Ответов в уроках, повторении и отложенных проверках пошаговых уроков' });
  assert.equal(await totalAnswers.locator('strong').innerText(), '11');
  await page.getByText(/С ошибкой — 3\./u).waitFor();
  await page.getByRole('link', { name: 'Разобрать ошибки урока', exact: true }).click();
  await heading('Как по-японски «библиотека»?').waitFor();
  await page.getByText('図書館（としょかん） означает «библиотека».', { exact: true }).waitFor();
  await assertNoOverflow();
  await page.getByRole('link', { name: 'К повторению', exact: true }).click();
  await heading('Ошибки в пошаговых уроках').waitFor();
  await page.goto(server.url + '/#/progress');
  const delayedSummary = page.locator('[data-study-activity-delayed-checks]');
  await delayedSummary.getByText('Отложенные проверки: 1', { exact: true }).waitFor();
  await delayedSummary.getByText(/Самостоятельно — 1/u).waitFor();
  await delayedSummary.getByText(/Замеров: 1/u).waitFor();
  await page.getByText('Темп по видам работы', { exact: true }).click();
  const delayedPace = page.locator('[data-study-activity-pace-kind="delayed"]');
  await delayedPace.getByText(/Заданий с замером: 1/u).waitFor();
  await delayedPace.getByText('Пока мало замеров для оценки темпа.', { exact: true }).waitFor();
  await assertNoOverflow();
  await page.goto(server.url + '/#/transfers');
  await transfer().and(page.locator('[data-status="complete"]')).waitFor();
  assert.equal(await transfer().count(), 1);
  assert.equal((await api('study-plan?mode=today')).steps.some(step => step.kind === 'transfers'), false);

  const after = await api('progress/export');
  assert.deepEqual(after.attempts, before.attempts);
  assert.deepEqual(after.memory, before.memory);
  assert.deepEqual(errors, []);
  console.log('Четыре шага, фуригана, возобновление, повтор ответа и отложенная проверка прошли на 320 px. На 1440 px проверены сетка карточек, фуригана и клавиатура.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
}
