import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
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
const contents = await readFile(join(root, 'knowledge', 'recovery-practice-basics.json'), 'utf8');
const block = JSON.parse(contents.replace(/^\uFEFF/u, '')).blocks.find(item => item.id === 'practice-n5-write-time');
const locationCatalogue = JSON.parse(await readFile(join(root, 'knowledge', 'recovery-n5-location-writing.json'), 'utf8'));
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
  server = await launch(build, profile, '0', 'local');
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
  const restoredReview = await api(apiPath);
  assert.notEqual(restoredReview.attemptContext, savedReview.attemptContext);
  assert.deepEqual(restoredReview, { ...savedReview, attemptContext: restoredReview.attemptContext });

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
  const diagnosticsRestored = await api('recovery?skill=writing');
  assert.notEqual(diagnosticsRestored.attemptContext, diagnosticsBefore.attemptContext);
  assert.deepEqual(diagnosticsRestored, { ...diagnosticsBefore, attemptContext: diagnosticsRestored.attemptContext });

  await page.setViewportSize({ width: 320, height: 844 });
  const locationBlock = locationCatalogue.blocks[0];
  const targetTopic = locationBlock.topicId;
  await page.goto(server.url + '/#/coverage?level=N5&topic=' + targetTopic);
  const topic = page.locator(`[data-coverage-topic="${targetTopic}"]`);
  await topic.waitFor();
  assert.equal(await topic.getByRole('link', { name: 'Открыть блок восстановления', exact: true }).count(), 5);
  await topic.locator('[data-coverage-skill="writing"]').getByRole('link', {
    name: 'Открыть блок восстановления', exact: true,
  }).press('Enter');
  await area().getByRole('heading', { name: locationBlock.title, exact: true }).waitFor();
  await button('Попробовать').press('Enter');
  await submit(locationBlock.exercise.answers.at(-1));
  await feedback().getByText('Верно', { exact: true }).waitFor();
  await area().getByRole('link', { name: 'Проверить тему самостоятельно', exact: true }).press('Enter');
  const recovery = page.locator('.recovery-panel');
  await recovery.getByRole('button', { name: 'Проверить эту тему', exact: true }).press('Enter');
  await recovery.locator('#recovery-prompt').waitFor();
  const view = await api('recovery?skill=writing');
  const firstProbe = locationCatalogue.questions.find(question => question.id === view.question.id);
  assert.ok(firstProbe);
  await page.reload();
  await recovery.getByText(firstProbe.prompt, { exact: true }).waitFor();
  await recovery.getByRole('textbox', { name: 'Ваш ответ' }).fill(firstProbe.answers[0]);
  await recovery.getByRole('button', { name: 'Проверить ответ', exact: true }).press('Enter');
  await recovery.getByText('Верно', { exact: true }).waitFor();
  await assertNoOverflow();

  const pilotTopic = 'n4-plain-forms-and-plans';
  const pilotData = JSON.parse(await readFile(join(root, 'knowledge', 'recovery-expansion-n5-n4.json'), 'utf8'));
  const pilot = ['grammar', 'reading', 'writing'].map(skill => pilotData.blocks.find(item =>
    item.topicId === pilotTopic && item.skillId === skill));
  const n4Path = '#/recovery-practice/' + pilot[0].id;
  const savedProgress = await api('progress/export');
  await page.goto(server.url + '/#/coverage?level=N4&topic=' + pilotTopic);
  await page.locator(`[data-coverage-topic="${pilotTopic}"] a[href="${n4Path}"]`).press('Enter');

  for (const [index, item] of pilot.entries()) {
    await area().getByRole('heading', { name: item.title, exact: true }).waitFor();
    await area().getByText(new RegExp(`Блок ${index + 1} из 4`, 'u')).waitFor();
    assert.deepEqual((await api('progress/export')).memory, savedProgress.memory);
    await button('Попробовать').press('Enter');
    if (item.skillId === 'writing') {
      await submit('来年に日本へ行くことにした。');
      await feedback().getByText(reviewLabel, { exact: true }).waitFor();
      assert.equal((await api('recovery-practice?block=' + item.id)).delayedCheck.status, 'locked');
      await button('Попробовать ещё раз').press('Enter');
      await submit(item.exercise.answers[0]);
    } else {
      await area().getByRole('radio', { name: item.exercise.answers[0], exact: true }).check();
      await button('Проверить ответ').press('Enter');
    }
    await feedback().getByText('Верно', { exact: true }).waitFor();
    const current = await api('recovery-practice?block=' + item.id);
    if (index < pilot.length - 1) {
      assert.equal(current.delayedCheck.status, 'locked');
      const next = area().getByRole('link', { name: 'Дальше · ' + pilot[index + 1].title, exact: true });
      if (index === 0) await page.reload();
      await next.press('Enter');
    } else {
      assert.equal(current.delayedCheck.status, 'waiting');
      assert.equal(Date.parse(current.delayedCheck.dueAt) - Date.parse(current.feedback.createdAt), 72 * 60 * 60 * 1000);
      await area().getByRole('link', { name: 'Отложенные проверки', exact: true }).waitFor();
    }
    await assertNoOverflow();
  }
  const afterPilot = await api('progress/export');
  assert.deepEqual(afterPilot.recovery, savedProgress.recovery);
  assert.deepEqual(afterPilot.memory, savedProgress.memory);
  assert.deepEqual(afterPilot.recoveryPractice.attempts.slice(-4).map(({ status }) => status),
    ['correct', 'correct', 'review', 'correct']);
  const extra = () => area().getByRole('link', { name: 'Дай ещё упражнение', exact: true });
  const n5Path = '#/recovery-practice/practice-core-meeting-invitation';
  await page.goto(server.url + '/' + n5Path);
  await button('Попробовать').press('Enter');
  await area().getByRole('radio', { name: '会いましょう', exact: true }).check();
  await button('Проверить ответ').press('Enter');
  for (const [basePath, answers] of [
    [n5Path, [/^(二時に店の前|四時に学校の前)で会いましょう。$/u, /^どこで$/u]],
    [n4Path, [/^(使わない|見ない)$/u, /^予定だった$/u]],
  ]) {
    await page.goto(server.url + '/' + basePath);
    await area().getByRole('link', { name: 'Проверить тему самостоятельно', exact: true }).waitFor();
    for (const answer of answers) {
      await extra().press('Enter');
      await button('Попробовать').press('Enter');
      const variantHash = new URL(page.url()).hash;
      const question = await area().locator('#recovery-practice-prompt').textContent();
      assert.equal(await feedback().count(), 0);
      await assertNoOverflow();
      if (answer === answers[0]) {
        const desktop = await browser.newPage({ viewport: { width: 1440, height: 900 } });
        try {
          await desktop.goto(server.url + '/' + variantHash);
          await desktop.getByRole('button', { name: 'Попробовать', exact: true }).press('Enter');
          await desktop.getByText(question, { exact: true }).waitFor();
        } finally {
          await desktop.close();
        }
      }
      await page.reload();
      await button('Попробовать').press('Enter');
      await area().getByText(question, { exact: true }).waitFor();
      await area().getByRole('radio', { name: answer }).check();
      await button('Проверить ответ').press('Enter');
      await feedback().getByText('Верно', { exact: true }).waitFor();
      await area().getByRole('link', { name: 'К основному упражнению', exact: true }).waitFor();
    }
    await area().getByText('Все дополнительные упражнения этого блока уже открыты.').waitFor();
    assert.equal(await extra().count(), 0);
  }
  assert.deepEqual((await api('progress/export')).recovery, savedProgress.recovery);
  await page.goto(server.url + '/' + n4Path);
  await area().getByRole('link', { name: 'Проверить тему самостоятельно', exact: true }).press('Enter');
  await page.locator('.recovery-panel').getByRole('button', { name: 'Проверить эту тему', exact: true }).press('Enter');
  const fresh = await api('recovery?skill=grammar');
  assert.equal(fresh.targetTopic.id, pilotTopic);
  assert.equal(fresh.question.level, 'N4');
  assert.equal(fresh.question.practice, false);
  await page.reload();
  await recovery.getByText(fresh.question.prompt, { exact: true }).waitFor();
  const grammarProbe = pilotData.questions.find(item => item.id === fresh.question.id);
  assert.ok(grammarProbe);
  if (fresh.question.kind === 'choice') {
    await recovery.getByRole('radio', { name: grammarProbe.answers[0], exact: true }).check();
  } else {
    await recovery.getByRole('textbox', { name: 'Ваш ответ' }).fill(grammarProbe.answers[0]);
  }
  await recovery.getByRole('button', { name: 'Проверить ответ', exact: true }).press('Enter');
  await recovery.getByText('Верно', { exact: true }).waitFor();

  const transferData = JSON.parse(await readFile(join(root, 'knowledge', 'recovery-transfer-intermediate-writing.json'), 'utf8'));
  const transfer = transferData.units.find(unit => unit.topicId === pilotTopic);
  const old = new Date(Date.now() - 73 * 60 * 60 * 1000).toISOString();
  await server.stop();
  {
    using database = new DatabaseSync(join(profile, progressFilename));
    const recorded = database.prepare("UPDATE recovery_practice_attempts SET created_at = ? WHERE block_id = ? AND status = 'correct'");
    for (const item of pilot) assert.equal(recorded.run(old, item.id).changes, 1);
  }
  server = await launch(build, profile, port, 'local');
  await page.goto(server.url + '/#/recovery-practice/' + pilot.at(-1).id);
  await area().getByRole('link', { name: 'Открыть отложенную проверку', exact: true }).press('Enter');
  const exercise = page.locator('#transfer-practice');
  await exercise.getByText(transfer.exercise.prompt, { exact: true }).waitFor();
  const transferAnswer = exercise.getByRole('textbox', { name: 'Ваш ответ', exact: true });
  const checkAnswer = exercise.getByRole('button', { name: 'Проверить ответ', exact: true });
  await transferAnswer.fill('水曜日に返そうと思っていたけど、本は金曜日に返すよ。');
  await checkAnswer.press('Enter');
  await exercise.getByText(reviewLabel, { exact: true }).waitFor();
  await page.reload();
  await transferAnswer.fill(transfer.exercise.answers[0]);
  await checkAnswer.press('Enter');
  await exercise.getByText('Самостоятельная проверка пройдена', { exact: true }).waitFor();
  const afterTransfer = await api('progress/export');
  assert.deepEqual(afterTransfer.recoveryTransfers.attempts.map(({ status }) => status), ['review', 'independent']);
  assert.deepEqual(afterTransfer.memory, savedProgress.memory);
  await assertNoOverflow();
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto(server.url + '/#/recovery-practice/practice-n5-hiragana-no');
  const guided = button('Потренировать похожие знаки');
  await guided.waitFor();
  assert.equal(await area().locator('[data-guided-sign]').count(), 0);
  await guided.press('Enter');
  await area().locator('#recovery-guided-title').waitFor();
  const signs = area().locator('[data-guided-sign]');
  assert.equal(await signs.count(), 8);
  await assertNoOverflow();
  for (const [index, answer] of [...'ねれぬめシツソン'].entries()) {
    const cell = signs.nth(index);
    const input = cell.locator('input');
    if (answer === 'ン') {
      await input.fill('nn');
      await input.press('Enter');
      assert.match(await cell.getByRole('status').innerText(), /попробуйте ещё раз/u);
    }
    await input.fill(answer);
    await input.press('Enter');
    assert.equal(await cell.getByRole('status').innerText(), 'Верно.');
  }
  await button('Вернуться к блоку').click();
  await guided.waitFor();
  const trained = await api('progress/export');
  assert.deepEqual(trained.recoveryPractice.attempts, afterTransfer.recoveryPractice.attempts);
  assert.equal(trained.recoveryPractice.guidedInputs.length, 1);
  assert.deepEqual(trained.recovery, afterTransfer.recovery);
  assert.deepEqual(errors, []);
  console.log('Проверены практика N5, три блока N4, варианты обоих пилотов, свежая проба и самостоятельная проверка через 72 часа.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
}
