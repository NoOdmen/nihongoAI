import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { launch } from './qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const externalPackage = process.env.NIHONGO_PLAYWRIGHT_PATH;
const { chromium } = await import(externalPackage
  ? pathToFileURL(resolve(externalPackage, 'index.mjs')).href : 'playwright-core');
const files = ['recovery.json', 'recovery-expansion-n5-core.json', 'recovery-expansion-n5-n4.json', 'recovery-expansion-n3-n1.json'];
const catalogs = await Promise.all(files.map(async file => JSON.parse(await readFile(join(root, 'knowledge', file), 'utf8'))));
const byId = new Map(catalogs.flatMap(({ questions }) => questions.map(question => [question.id, question])));
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-recovery-browser-'));
const build = join(workspace, 'release');
const profile = join(workspace, 'profile');
const errors = [];
let server, browser, page;

const area = () => page.locator('#recovery-workspace');
const button = name => area().getByRole('button', { name, exact: true });
const step = title => area().getByRole('heading', { name: title + ' · Грамматика', exact: true });
const grammar = () => area().getByRole('link', { name: 'Грамматика', exact: true });
const level = () => area().getByLabel('Уровень для первого задания', { exact: true });
const feedback = () => area().locator('.feedback');
const history = () => area().locator('.recovery-history');

async function api(path = 'recovery?skill=grammar') {
  const response = await fetch(server.url + '/api/' + path);
  assert.equal(response.status, 200, path);
  return response.json();
}

async function assertNoOverflow() {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
}

async function currentQuestion() {
  await step('Проверочное задание').waitFor();
  const view = await api();
  assert.equal(view.step, 'question');
  assert.ok(byId.has(view.question.id));
  assert.equal(await area().locator('#recovery-prompt').innerText(), byId.get(view.question.id).prompt);
  for (const hidden of ['answers', 'explanation', 'expected', 'hint', 'source']) {
    assert.equal(Object.hasOwn(view.question, hidden), false);
  }
  assert.equal(await feedback().count(), 0);
  assert.equal(await button('Подсказка').count(), 0);
  return view.question;
}

async function answer(publicQuestion, correct) {
  const question = byId.get(publicQuestion.id);
  const answer = correct ? question.answers[0] :
    question.kind === 'choice' ? question.options.find(option => !question.answers.includes(option)) : '追加のテスト文';
  assert.ok(answer);
  if (question.kind === 'choice') {
    await area().getByRole('radio', { name: answer, exact: true }).check();
  } else {
    await area().getByLabel('Ваш ответ', { exact: true }).fill(answer);
  }
  await button('Проверить ответ').click();
  await feedback().getByText(correct ? 'Верно' : 'Разберём ответ', { exact: true }).waitFor();
  await feedback().getByText(question.explanation, { exact: true }).waitFor();
  await feedback().getByText('Источник задания', { exact: true }).waitFor();
  return question;
}

async function skip() {
  await button('Пропустить').click();
  await feedback().getByText('Задание пропущено', { exact: true }).waitFor();
  assert.equal(await feedback().locator('.prompt-ja').count(), 0);
  assert.equal(await feedback().evaluate(node => node.classList.contains('incorrect')), false);
}

async function advance() {
  await button('Продолжить').click();
  await area().locator('#recovery-step').filter({ hasText: /^(Проверочное задание|Результаты проверки) · Грамматика$/u }).waitFor();
}

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  server = await launch(build, profile);
  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true });
  page = await browser.newPage({ viewport: { width: 320, height: 844 } });
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.stack ?? error.message));

  await page.goto(server.url + '/#/progress');
  await page.getByRole('heading', { name: 'Учебный прогресс', exact: true }).waitFor();
  await page.getByRole('link', { name: 'Оценка по навыкам', exact: true }).click();
  await grammar().waitFor();
  const listening = area().getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Аудирование', exact: true }) });
  await listening.getByRole('link', { name: 'Аудирование', exact: true }).waitFor();
  await listening.getByText('Задания N5, N4, N3, N2, N1', { exact: true }).waitFor();
  const speaking = area().getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Говорение', exact: true }) });
  await speaking.getByText('Проверяемые задания ещё готовятся.', { exact: true }).waitFor();
  assert.equal(await speaking.getByRole('link').count(), 0);
  await page.goto(server.url + '/#/recovery/speaking');
  await area().getByText('Проверяемые задания для этого навыка ещё готовятся.', { exact: true }).waitFor();
  assert.equal(await button('Начать проверку').count(), 0);
  await assertNoOverflow();

  await page.goto(server.url + '/#/');
  await page.getByRole('button', { name: 'Я уже изучал японский', exact: true }).click();
  await page.getByLabel('Прошлый уровень', { exact: true }).selectOption('N3');
  await page.getByRole('button', { name: 'Сохранить маршрут', exact: true }).click();
  await page.getByRole('link', { name: 'Проверить навыки', exact: true }).click();
  await grammar().click();
  await step('Начать проверку').waitFor();
  assert.equal(await level().inputValue(), 'N3');
  await level().selectOption('N5');
  await button('Начать проверку').focus();
  await page.keyboard.press('Enter');

  const first = await currentQuestion();
  assert.equal(first.level, 'N5');
  assert.equal(first.practice, false);
  const answeredFirst = await answer(first, true);
  const feedbackBefore = await api();
  assert.equal(feedbackBefore.feedback.expected, answeredFirst.answers[0]);
  const port = new URL(server.url).port;
  await server.stop();
  server = await launch(build, profile, port);
  await page.reload();
  await feedback().getByText('Верно', { exact: true }).waitFor();
  assert.deepEqual((await api()).feedback, feedbackBefore.feedback);
  await advance();

  const second = await currentQuestion();
  assert.equal(second.level, 'N5');
  assert.notEqual(second.id, first.id);
  assert.equal(second.practice, false);
  await page.reload();
  assert.deepEqual(await currentQuestion(), second);
  await answer(second, true);
  await advance();

  const skipped = await currentQuestion();
  assert.equal(skipped.level, 'N4');
  await skip();
  await advance();
  const missed = await currentQuestion();
  assert.equal(missed.level, skipped.level);
  assert.notEqual(missed.id, skipped.id);
  await answer(missed, false);
  await advance();
  while (await step('Проверочное задание').isVisible()) {
    await skip();
    await advance();
  }
  await step('Результаты проверки').waitFor();
  await area().getByText('Есть два независимых верных ответа в диапазоне N5', { exact: true }).first().waitFor();
  const firstFinished = await api();
  const firstRun = firstFinished.result;
  const firstHistory = firstFinished.history[0];
  assert.equal(firstFinished.history.length, 1);
  assert.equal(firstRun.highestSupportedLevel, 'N5');
  const band = firstRun.checkedBands.find(item => item.level === 'N4');
  assert.equal(band.skipped, 1);
  assert.equal(band.incorrect, 1);
  assert.equal(firstRun.recommendedBlocks.some(block => block.topicId === missed.topicId), true);

  const recommendation = area().locator('.recovery-topics[open] a[href^="#/recovery-practice/"]').first();
  const recommendedHash = await recommendation.getAttribute('href');
  assert.match(recommendedHash, /^#\/recovery-practice\//u);
  await recommendation.click();
  await page.waitForURL(url => url.hash === recommendedHash);
  await area().waitFor({ state: 'detached' });
  await page.getByRole('heading', { name: 'Восстановление навыка', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Попробовать', exact: true }).waitFor();
  await page.goBack();
  await step('Результаты проверки').waitFor();
  await history().getByText('История проверок', { exact: true }).click();
  assert.equal(await history().getByRole('listitem').count(), 1);
  await assertNoOverflow();

  await page.setViewportSize({ width: 1440, height: 900 });
  await level().selectOption('N5');
  await button('Проверить ещё раз').click();
  const retest = await currentQuestion();
  assert.equal(retest.practice, false);
  assert.ok(!firstRun.attempts.some(attempt => attempt.exerciseId === retest.id));
  while (await step('Проверочное задание').isVisible()) {
    await skip();
    await advance();
  }
  await step('Результаты проверки').waitFor();
  const final = await api();
  assert.equal(final.history.length, 2);
  assert.deepEqual(final.history[1], firstHistory);
  assert.equal(final.result.highestSupportedLevel, 'N5');
  assert.deepEqual(final.result.evidenceBands, firstRun.evidenceBands);
  await history().getByText('История проверок', { exact: true }).click();
  assert.equal(await history().getByRole('listitem').count(), 2);
  await assertNoOverflow();

  const exported = await api('progress/export');
  assert.deepEqual(exported.attempts, []);
  assert.deepEqual(errors, []);
  console.log('Вход по навыкам, адаптация N5 → N4, пропуск, возобновление и рекомендации проверены на 320 px. Переоценка и история проверены на 1440 px.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
}
