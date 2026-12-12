import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { recoveryTextFiles } from '../lib/recovery-editions.mjs';
import { launch } from './qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const externalPackage = process.env.NIHONGO_PLAYWRIGHT_PATH;
const { chromium } = await import(externalPackage
  ? pathToFileURL(resolve(externalPackage, 'index.mjs')).href : 'playwright-core');
const catalogs = await Promise.all(recoveryTextFiles.map(async file => JSON.parse(await readFile(join(root, 'knowledge', file), 'utf8'))));
const byId = new Map(catalogs.flatMap(({ questions }) => questions.map(question => [question.id, question])));
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-recovery-browser-'));
const build = join(workspace, 'release');
const profile = join(workspace, 'profile');
const errors = [];
let server, browser, page;

const area = () => page.locator('#recovery-workspace');
const button = name => area().getByRole('button', { name, exact: true });
const skillNames = { grammar: 'Грамматика', reading: 'Чтение', writing: 'Письмо' };
const step = (title, skill = 'grammar') => area().getByRole('heading', { name: title + ' · ' + skillNames[skill], exact: true });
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

async function currentQuestion(skill = 'grammar') {
  await step('Проверочное задание', skill).waitFor();
  const view = await api('recovery?skill=' + skill);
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

async function answer(publicQuestion, correct, loseReceipt = false) {
  const question = byId.get(publicQuestion.id);
  const answer = correct ? question.answers[0] :
    question.kind === 'choice' ? question.options.find(option => !question.answers.includes(option)) : '追加のテスト文';
  assert.ok(answer);
  if (question.kind === 'choice') {
    await area().getByRole('radio', { name: answer, exact: true }).check();
  } else {
    await area().getByLabel('Ваш ответ', { exact: true }).fill(answer);
  }
  await page.evaluate(() => { globalThis.testAnswerTime += 1250; });
  const [submitted] = await Promise.all([
    page.waitForRequest(request => request.method() === 'POST' && request.url().includes('/api/recovery?')),
    button('Проверить ответ').click(),
  ]);
  const body = submitted.postDataJSON();
  assert.equal(body.action, 'answer');
  if (publicQuestion.practice || publicQuestion.audio || publicQuestion.spoken) {
    assert.equal(Object.hasOwn(body, 'activeAnswerMs'), false);
  } else {
    assert.equal(body.activeAnswerMs, 1250);
  }
  if (loseReceipt) {
    await page.evaluate(() => { globalThis.testAnswerTime += 75_000; });
    const [retried] = await Promise.all([
      page.waitForRequest(request => request.method() === 'POST' && request.url().includes('/api/recovery?')),
      button('Повторить отправку').click(),
    ]);
    assert.deepEqual(retried.postDataJSON(), body);
  }
  await feedback().getByText(correct ? 'Верно' : 'Разберём ответ', { exact: true }).waitFor();
  await feedback().getByText(question.explanation, { exact: true }).waitFor();
  await feedback().getByText('Источник задания', { exact: true }).waitFor();
  return question;
}

async function skip() {
  await page.evaluate(() => { globalThis.testAnswerTime += 1250; });
  const [submitted] = await Promise.all([
    page.waitForRequest(request => request.method() === 'POST' && request.url().includes('/api/recovery?')),
    button('Пропустить').click(),
  ]);
  assert.equal(submitted.postDataJSON().action, 'skip');
  assert.equal(Object.hasOwn(submitted.postDataJSON(), 'activeAnswerMs'), false);
  await feedback().getByText('Задание пропущено', { exact: true }).waitFor();
  assert.equal(await feedback().locator('.prompt-ja').count(), 0);
  assert.equal(await feedback().evaluate(node => node.classList.contains('incorrect')), false);
}

async function advance(skill = 'grammar') {
  await button('Продолжить').click();
  await step('Проверочное задание', skill).or(step('Результаты проверки', skill)).waitFor();
}

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  server = await launch(build, profile);
  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true });
  page = await browser.newPage({ viewport: { width: 320, height: 844 } });
  await page.addInitScript(() => {
    globalThis.testAnswerTime = 0;
    Object.defineProperty(performance, 'now', { value: () => globalThis.testAnswerTime });
  });
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.stack ?? error.message));

  await page.goto(server.url + '/#/progress');
  await page.getByRole('heading', { name: 'Учебный прогресс', exact: true }).waitFor();
  await page.getByRole('link', { name: 'Оценка по навыкам', exact: true }).click();
  await grammar().waitFor();
  const listening = area().getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Аудирование', exact: true }) });
  await listening.getByRole('link', { name: 'Аудирование', exact: true }).waitFor();
  await listening.getByText('Задания N5, N4, N3, N2, N1', { exact: true }).waitFor();
  await listening.getByText('Проверка ещё не проводилась.', { exact: true }).waitFor();
  const speaking = area().getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Говорение', exact: true }) });
  await speaking.getByRole('link', { name: 'Говорение', exact: true }).waitFor();
  await speaking.getByText('Задания N5, N4, N3, N2, N1', { exact: true }).waitFor();
  await page.goto(server.url + '/#/recovery/speaking');
  await button('Начать проверку').waitFor();
  await assertNoOverflow();

  await page.goto(server.url + '/#/');
  await page.getByRole('button', { name: 'Я уже изучал японский', exact: true }).click();
  await page.getByLabel('Прошлый уровень', { exact: true }).selectOption('N3');
  await page.getByRole('button', { name: 'Сохранить маршрут', exact: true }).click();
  const otherStep = page.getByText('Выбрать другой шаг', { exact: true });
  await otherStep.click();
  await page.locator('details[open]').filter({ has: otherStep })
    .getByRole('link', { name: 'Проверить навыки', exact: true }).click();
  await grammar().click();
  await step('Начать проверку').waitFor();
  assert.equal(await level().inputValue(), 'N3');
  await level().selectOption('N5');
  await button('Начать проверку').focus();
  await page.keyboard.press('Enter');

  const first = await currentQuestion();
  assert.equal(first.level, 'N5');
  assert.equal(first.practice, false);
  const recoveryRequests = '**/api/recovery?*';
  let lostReceipt = false;
  await page.route(recoveryRequests, async route => {
    if (lostReceipt || route.request().method() !== 'POST' || route.request().postDataJSON().action !== 'answer') return route.continue();
    lostReceipt = true;
    const response = await route.fetch();
    assert.equal(response.status(), 200);
    await route.abort('failed');
  });
  const answeredFirst = await answer(first, true, true);
  await page.unroute(recoveryRequests);
  const feedbackBefore = await api();
  assert.equal(feedbackBefore.feedback.expected, answeredFirst.answers[0]);
  const port = new URL(server.url).port;
  await server.stop();
  server = await launch(build, profile, port);
  const beforeStale = await api('progress/export');
  await button('Продолжить').press('Enter');
  await area().getByRole('alert').getByText('Диагностика изменилась. Откройте текущий шаг.', { exact: true }).waitFor();
  assert.deepEqual(await api('progress/export'), beforeStale);
  await button('Загрузить ещё раз').press('Enter');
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
  await area().getByText('Ориентир для следующих заданий · N5', { exact: true }).first().waitFor();
  const firstFinished = await api();
  const firstRun = firstFinished.result;
  const firstHistory = firstFinished.history[0];
  assert.equal(firstFinished.history.length, 1);
  assert.equal(firstRun.highestSupportedLevel, 'N5');
  await area().getByText(/Самостоятельное применение проверяется на новой задаче без подсказки/u).waitFor();
  const band = firstRun.checkedBands.find(item => item.level === 'N4');
  const skippedInN4 = firstRun.attempts.filter(item => item.level === 'N4' && item.status === 'skipped');
  assert.ok(skippedInN4.some(item => item.exerciseId === skipped.id));
  assert.equal(band.skipped, skippedInN4.length);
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
  const firstSkipped = firstRun.checkedBands.reduce((total, { skipped }) => total + skipped, 0);
  const firstBands = firstRun.checkedBands.map(({ level }) => level).join(', ');
  assert.ok((await history().getByRole('listitem').innerText()).includes(`Диапазоны ${firstBands} · Пропущено ${firstSkipped}`));
  await assertNoOverflow();

  await page.setViewportSize({ width: 1440, height: 900 });
  await level().selectOption('N4');
  await button('Проверить ещё раз').click();
  const retest = await currentQuestion();
  assert.equal(retest.practice, false);
  assert.equal(retest.level, 'N4');
  assert.equal(retest.id, skipped.id);
  assert.notEqual(retest.id, missed.id);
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

  await page.setViewportSize({ width: 320, height: 844 });
  const grammarCard = area().getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Грамматика', exact: true }) });
  const grammarGeneral = grammarCard.locator('[data-recovery-general]').filter({
    hasText: 'Последняя общая проверка · Все задания пропущены · прежний ориентир сложности N5',
  });
  const topicRoute = '#/recovery/grammar?level=N5&topic=introductions';
  await page.goto(server.url + '/' + topicRoute);
  await button('Проверить эту тему').press('Enter');
  const scoped = await currentQuestion();
  assert.equal(scoped.topicId, 'introductions');
  await page.goto(server.url + '/#/recovery');
  await grammarCard.locator('[data-recovery-active]').filter({ hasText: /Не завершена проверка темы «Знакомство» · N5/u }).waitFor();
  await grammarGeneral.waitFor();
  await grammar().click();
  assert.deepEqual(await currentQuestion(), scoped);
  while (await step('Проверочное задание').isVisible()) {
    await skip();
    await advance();
  }
  await step('Результаты проверки').waitFor();
  await page.goto(server.url + '/#/recovery');
  const topicSummary = grammarCard.locator('[data-recovery-topic]');
  await topicSummary.waitFor();
  assert.match(await topicSummary.textContent(), /Проверка темы «Знакомство».*верно 0.*пропущено [1-9]/su);
  await grammarGeneral.waitFor();
  assert.equal(await grammarCard.locator('[data-recovery-active]').count(), 0);
  await assertNoOverflow();
  await grammar().click();
  await level().selectOption('N5');
  await button('Проверить ещё раз').press('Enter');
  await currentQuestion();
  await page.goto(server.url + '/#/recovery');
  await grammarCard.locator('[data-recovery-active]').filter({ hasText: 'Не завершена общая проверка навыка.' }).waitFor();
  await grammar().click();
  await currentQuestion();
  while (await step('Проверочное задание').isVisible()) {
    await skip();
    await advance();
  }
  await step('Результаты проверки').waitFor();
  await page.goto(server.url + '/#/recovery');
  await topicSummary.waitFor();
  assert.match(await topicSummary.textContent(), /Проверка темы «Знакомство».*верно 0.*пропущено [1-9]/su);
  await grammarGeneral.waitFor();
  await assertNoOverflow();

  await page.goto(server.url + '/#/recovery/reading');
  await step('Начать проверку', 'reading').waitFor();
  assert.equal(await level().inputValue(), 'N3');
  await level().selectOption('N2');
  await button('Начать проверку').press('Enter');
  await step('Проверочное задание', 'reading').waitFor();
  while (await step('Проверочное задание', 'reading').isVisible()) {
    await answer(await currentQuestion('reading'), true);
    await advance('reading');
  }
  await step('Результаты проверки', 'reading').waitFor();
  const strongReading = await api('recovery?skill=reading');
  assert.equal(strongReading.result.highestSupportedLevel, 'N1');
  assert.equal(strongReading.nextStartLevel, 'N1');
  assert.equal(await level().inputValue(), 'N1');
  const continuity = strongReading.result.recommendedBlocks.find(block => block.reason === 'continue');
  assert.equal(continuity.level, 'N1');
  assert.ok(continuity.practiceBlockId);
  const continueLink = area().locator('.recovery-topics[open]').getByRole('link', { name: 'N1 · ' + continuity.title, exact: true });
  await continueLink.waitFor();
  assert.equal(await continueLink.getAttribute('href'), '#/recovery-practice/' + continuity.practiceBlockId);
  await assertNoOverflow();
  await page.reload();
  await step('Результаты проверки', 'reading').waitFor();
  assert.equal(await level().inputValue(), 'N1');
  await button('Проверить ещё раз').press('Enter');
  assert.equal((await currentQuestion('reading')).level, 'N1');
  while (await step('Проверочное задание', 'reading').isVisible()) {
    await skip();
    await advance('reading');
  }
  await step('Результаты проверки', 'reading').waitFor();
  await area().getByText('Все задания пропущены · прежний ориентир сложности N1', { exact: true }).waitFor();
  assert.equal(await level().inputValue(), 'N1');
  await level().selectOption('N3');
  await button('Проверить ещё раз').press('Enter');
  assert.equal((await currentQuestion('reading')).level, 'N3');

  await page.goto(server.url + '/#/recovery/writing');
  await step('Начать проверку', 'writing').waitFor();
  await level().selectOption('N5');
  await button('Начать проверку').click();
  await step('Проверочное задание', 'writing').waitFor();
  while (await step('Проверочное задание', 'writing').isVisible()) {
    await skip();
    await advance('writing');
  }
  await step('Результаты проверки', 'writing').waitFor();
  const completedWriting = await api('recovery?skill=writing');
  const writingCheck = completedWriting.result.recommendedBlocks.find(block => block.reason === 'further-check');
  assert.ok(writingCheck?.check?.remaining > 0);
  const { id: topic, title, level: checkLevel } = writingCheck.check;
  const href = '#/recovery/writing?' + new URLSearchParams({ level: checkLevel, topic });
  const checkLink = area().getByRole('link', { name: checkLevel + ' · ' + title, exact: true });

  const writingPreview = url => url.pathname === '/api/recovery' && url.searchParams.get('skill') === 'writing';
  await page.route(writingPreview, async route => {
    const response = await route.fetch();
    const json = await response.json();
    json.result.recommendedBlocks.find(block => block.reason === 'further-check').check.remaining = 0;
    await route.fulfill({ response, json });
  });
  await page.reload();
  await area().getByText(/свежих заданий для проверки пока нет/u).waitFor();
  assert.ok(writingCheck.practiceBlockId);
  assert.equal(await checkLink.getAttribute('href'), '#/recovery-practice/' + writingCheck.practiceBlockId);
  await page.unroute(writingPreview);
  await page.reload();
  await checkLink.waitFor();
  assert.equal(await checkLink.getAttribute('href'), href);
  await checkLink.press('Enter');
  await button('Проверить эту тему').waitFor();
  assert.equal(new URL(page.url()).hash, href);
  const afterPreview = await api('recovery?skill=writing');
  assert.equal(afterPreview.revision, completedWriting.revision);
  assert.deepEqual(afterPreview.history, completedWriting.history);
  await button('Проверить эту тему').press('Enter');
  const writingQuestion = await currentQuestion('writing');
  assert.equal(writingQuestion.topicId, topic);
  assert.equal(writingQuestion.level, checkLevel);
  assert.equal(writingQuestion.practice, false);
  assert.deepEqual((await api('recovery?skill=writing')).history, completedWriting.history);
  await assertNoOverflow();

  const exported = await api('progress/export');
  assert.deepEqual(exported.attempts, []);

  await server.stop();
  server = await launch(build, join(workspace, 'prerequisite-profile'));
  await page.setViewportSize({ width: 320, height: 844 });
  const prerequisiteRoute = '#/recovery/grammar?level=N4&topic=n4-te-form-and-requests';
  await page.goto(server.url + '/' + prerequisiteRoute);
  await button('Проверить эту тему').press('Enter');
  const requestProbe = await currentQuestion();
  assert.equal(requestProbe.topicId, 'n4-te-form-and-requests');
  await answer(requestProbe, false);
  await advance();
  assert.equal((await currentQuestion()).topicId, requestProbe.topicId);
  await skip();
  await advance();
  await step('Результаты проверки').waitFor();
  const targetedResult = await api();
  assert.deepEqual(targetedResult.result.attempts.map(item => item.status), ['incorrect', 'skipped']);
  const n5Prerequisite = 'Заказ и договорённость по коротким репликам';
  const prerequisiteLink = area().getByRole('link', { name: 'N5 · ' + n5Prerequisite, exact: true });
  const practiceRoute = '#/recovery-practice/practice-exp-n5-dialogue-time-marker';
  await prerequisiteLink.waitFor();
  assert.equal(await prerequisiteLink.getAttribute('href'), practiceRoute);
  const prerequisiteRows = area().locator('li').filter({ hasText: n5Prerequisite });
  assert.equal(await prerequisiteRows.filter({ hasText: 'для этого навыка нет отдельной пробы' }).count(), 0);
  await prerequisiteLink.click();
  await page.waitForURL(url => url.hash === practiceRoute);
  await page.getByRole('heading', { name: 'Точное время в предложении о встрече', exact: true }).waitFor();
  await page.goBack();
  await page.waitForURL(url => url.hash === prerequisiteRoute);
  await step('Результаты проверки').waitFor();
  await prerequisiteLink.waitFor();
  assert.deepEqual((await api()).history, targetedResult.history);
  await assertNoOverflow();

  assert.deepEqual(errors, []);
  console.log('На 320 px проверены оба порядка оценок, возобновление, история и переход от результата N4 к предпосылке N5. На 1440 px проверено возвращение к пропущенной пробе.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
}
