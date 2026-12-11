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
const contents = await readFile(join(root, 'knowledge', 'recovery-practice-basics.json'), 'utf8');
const block = JSON.parse(contents.replace(/^\uFEFF/u, '')).blocks.find(item => item.id === 'practice-n5-write-time');
const adjectiveCatalogue = JSON.parse(await readFile(join(root, 'knowledge', 'recovery-n5-adjective-writing.json'), 'utf8'));
assert.equal(block?.exercise.reviewUnlisted, true);
assert.ok(block.exercise.answers.length > 1);
const unlisted = '私は八時に学校に行きます。';
assert.ok(!block.exercise.answers.includes(unlisted));

const workspace = await mkdtemp(join(tmpdir(), 'nihongo-recovery-practice-browser-'));
const build = join(workspace, 'release');
const profile = join(workspace, 'profile');
const practiceHash = '#/recovery-practice/' + block.id;
const apiPath = 'recovery-practice?' + new URLSearchParams({ block: block.id });
const reviewLabel = 'Ответ сохранён для разбора';
const errors = [];
let server, browser, page;

const area = () => page.locator('#recovery-practice-workspace');
const button = name => area().getByRole('button', { name, exact: true });
const feedback = () => area().locator('.feedback');
const answerField = () => area().getByRole('textbox', { name: 'Ваш ответ', exact: true });
const reviewList = () => area().locator('details').filter({ hasText: 'Ответы на разбор' });

async function api(path) {
  const response = await fetch(server.url + '/api/' + path);
  assert.equal(response.status, 200, path);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  return response.json();
}

async function assertNoOverflow() {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
}

async function assertQuestion() {
  await area().getByRole('heading', { name: 'Новое задание', exact: true }).waitFor();
  await area().getByText(block.exercise.prompt, { exact: true }).waitFor();
  assert.equal(await feedback().count(), 0);
  for (const hidden of [...block.exercise.answers, block.exercise.explanation]) {
    assert.equal(await area().getByText(hidden, { exact: true }).count(), 0);
  }
}

async function submit(answer) {
  await answerField().fill(answer);
  await button('Проверить ответ').click();
}

async function assertReview() {
  await feedback().getByText(reviewLabel, { exact: true }).waitFor();
  assert.equal(await feedback().evaluate(node => node.classList.contains('incorrect')), false);
  assert.equal(await feedback().locator('.prompt-ja').count(), 0);
  await reviewList().locator('summary').click();
  const entries = reviewList().getByRole('listitem');
  assert.equal(await entries.count(), 1);
  await entries.getByText(unlisted, { exact: true }).waitFor();
}

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  server = await launch(build, profile);
  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true });
  page = await browser.newPage({ viewport: { width: 320, height: 844 } });
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.stack ?? error.message));

  const diagnosticsBefore = await api('recovery?skill=writing');
  const skillProgressBefore = await api('skill-progress');
  const exportBefore = await api('progress/export');
  await page.goto(server.url + '/#/coverage?level=N5');
  const recoveryLink = page.locator(`[data-coverage-topic="${block.topicId}"] [data-coverage-skill="writing"]`)
    .getByRole('link', { name: 'Открыть блок восстановления', exact: true });
  await recoveryLink.waitFor();
  assert.equal(await recoveryLink.getAttribute('href'), practiceHash);
  await recoveryLink.click();
  await page.waitForURL(url => url.hash === practiceHash);
  await area().getByRole('heading', { name: block.title, exact: true }).waitFor();
  await area().getByText(block.explanation, { exact: true }).waitFor();
  await area().getByText(block.example.ja, { exact: true }).waitFor();
  await area().getByText(block.example.ru, { exact: true }).waitFor();
  assert.equal(await answerField().count(), 0);
  const opened = await api(apiPath);
  assert.equal(opened.feedback, null);
  assert.deepEqual(opened.reviews, []);
  for (const hidden of ['answers', 'explanation', 'expected', 'hint']) {
    assert.equal(Object.hasOwn(opened.block.exercise, hidden), false);
  }

  await button('Попробовать').focus();
  await page.keyboard.press('Enter');
  await assertQuestion();
  await assertNoOverflow();
  await submit(block.exercise.answers[1]);
  await feedback().getByText('Верно', { exact: true }).waitFor();
  await feedback().getByText(block.exercise.answers[0], { exact: true }).waitFor();
  await feedback().getByText(block.exercise.explanation, { exact: true }).waitFor();
  const topicCheck = area().getByRole('link', { name: 'Проверить тему самостоятельно', exact: true });
  const topicHash = '#/recovery/writing?level=N5&topic=' + block.topicId;
  assert.equal(await topicCheck.getAttribute('href'), topicHash);
  await area().getByRole('link', { name: 'К оценке навыка', exact: true }).waitFor();
  await topicCheck.click();
  await page.waitForURL(url => url.hash === topicHash);
  await page.getByRole('button', { name: 'Проверить эту тему', exact: true }).waitFor();
  assert.deepEqual(await api('recovery?skill=writing'), diagnosticsBefore);
  await page.goBack();
  await feedback().getByText('Верно', { exact: true }).waitFor();
  await topicCheck.waitFor();
  await button('Попробовать ещё раз').click();
  await assertQuestion();
  await submit(block.exercise.answers[0]);
  await feedback().getByText('Верно', { exact: true }).waitFor();
  assert.deepEqual(await api('recovery?skill=writing'), diagnosticsBefore);
  assert.deepEqual(await api('skill-progress'), skillProgressBefore);

  const sent = [];
  const endpoint = url => url.pathname === '/api/recovery-practice';
  await page.route(endpoint, async interception => {
    if (interception.request().method() !== 'POST') return interception.continue();
    sent.push(interception.request().postDataJSON());
    if (sent.length !== 1) return interception.continue();
    const saved = await interception.fetch();
    assert.equal(saved.status(), 200);
    await interception.abort('connectionreset');
  });
  await button('Попробовать ещё раз').click();
  await assertQuestion();
  await submit(unlisted);
  const retry = button('Повторить отправку');
  await retry.waitFor();
  assert.equal(await answerField().isDisabled(), true);
  assert.equal(await answerField().inputValue(), unlisted);
  assert.equal((await api(apiPath)).feedback.status, 'review');
  assert.equal((await api('progress/export')).recoveryPractice.attempts.length, 3);
  await retry.click();
  await assertReview();
  assert.equal(await topicCheck.count(), 0);
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[0], sent[1]);
  await page.unroute(endpoint);
  await assertNoOverflow();
  const savedReview = await api(apiPath);
  assert.equal(savedReview.feedback.status, 'review');
  assert.equal(Object.hasOwn(savedReview.feedback, 'expected'), false);

  await page.reload();
  await assertReview();
  const port = new URL(server.url).port;
  await server.stop();
  server = await launch(build, profile, port);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.reload();
  await assertReview();
  await assertNoOverflow();
  assert.deepEqual(await api(apiPath), savedReview);

  const exported = await api('progress/export');
  const { recoveryPractice, ...unchanged } = exported;
  assert.deepEqual(unchanged, exportBefore);
  assert.deepEqual(recoveryPractice.attempts.map(({ status }) => status), ['correct', 'correct', 'review']);
  const exportText = JSON.stringify(exported);
  for (const privateAnswer of [...block.exercise.answers, unlisted]) {
    assert.ok(!exportText.includes(privateAnswer));
  }
  assert.deepEqual(await api('skill-progress'), skillProgressBefore);
  await area().getByRole('link', { name: 'К оценке навыка', exact: true }).click();
  await page.waitForURL(url => url.hash === '#/recovery/writing');
  await page.locator('#recovery-step').filter({ hasText: diagnosticsBefore.title }).waitFor();
  assert.deepEqual(await api('recovery?skill=writing'), diagnosticsBefore);

  await page.setViewportSize({ width: 320, height: 844 });
  const adjectiveBlock = adjectiveCatalogue.blocks[0];
  const targetTopic = adjectiveBlock.topicId;
  await page.goto(server.url + '/#/coverage?level=N5&topic=' + targetTopic);
  const topic = page.locator(`[data-coverage-topic="${targetTopic}"]`);
  await topic.waitFor();
  assert.equal(await topic.getByRole('link', { name: 'Открыть блок восстановления', exact: true }).count(), 3);
  await topic.locator('[data-coverage-skill="writing"]').getByRole('link', {
    name: 'Открыть блок восстановления', exact: true,
  }).press('Enter');
  await area().getByRole('heading', { name: adjectiveBlock.title, exact: true }).waitFor();
  await button('Попробовать').press('Enter');
  await submit(adjectiveBlock.exercise.answers.at(-1));
  await feedback().getByText('Верно', { exact: true }).waitFor();
  await area().getByRole('link', { name: 'Проверить тему самостоятельно', exact: true }).press('Enter');
  const recovery = page.locator('.recovery-panel');
  await recovery.getByRole('button', { name: 'Проверить эту тему', exact: true }).press('Enter');
  await recovery.locator('#recovery-prompt').waitFor();
  const view = await api('recovery?skill=writing');
  const firstProbe = adjectiveCatalogue.questions.find(question => question.id === view.question.id);
  assert.ok(firstProbe);
  await page.reload();
  await recovery.getByText(firstProbe.prompt, { exact: true }).waitFor();
  await recovery.getByRole('textbox', { name: 'Ваш ответ' }).fill(firstProbe.answers[0]);
  await recovery.getByRole('button', { name: 'Проверить ответ', exact: true }).press('Enter');
  await recovery.getByText('Верно', { exact: true }).waitFor();
  await assertNoOverflow();
  assert.deepEqual(errors, []);
  console.log('Практика из карты тем и точечная проверка «Описание предметов и мест» прошли на 320 px. После перезапуска на 1440 px ответ доступен для разбора, оценка навыка сохранилась.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
}
