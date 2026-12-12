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
const { exercise } = JSON.parse(await readFile(join(root, 'knowledge', 'sensei-cafe.json'), 'utf8'));
const answerText = exercise.answers[0];
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-sensei-cafe-browser-'));
const build = join(workspace, 'release');
const profile = join(workspace, 'profile');
const errors = [];
const calls = [];
const submissions = [];
let server, browser, page;

const area = () => page.locator('.sensei-cafe-scene');
const button = name => area().getByRole('button', { name, exact: true });
const textbox = () => area().getByRole('textbox', { name: 'Ваш ответ на японском', exact: true });
const opening = () => area().locator('#sensei-cafe-opening');
const pause = () => area().getByRole('heading', { name: 'Пауза', exact: true });

async function api(path) {
  const response = await fetch(server.url + '/api/' + path);
  assert.equal(response.status, 200, path);
  return response.json();
}

async function activate(control) {
  await control.focus();
  await page.keyboard.press('Enter');
}

async function assertDraft() {
  assert.equal(await textbox().inputValue(), answerText);
  assert.equal(await opening().evaluate(line => line === globalThis.testSenseiLine), true);
}

async function assertNoOverflow() {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
}

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  server = await launch(build, profile);
  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true });
  page = await browser.newPage({ viewport: { width: 320, height: 844 } });
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.stack ?? error.message));
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname === '/api/sensei-cafe') calls.push([request.method(), url.search]);
  });
  await page.addInitScript(() => {
    globalThis.testMediaRequests = 0;
    if (navigator.mediaDevices) {
      navigator.mediaDevices.getUserMedia = async () => {
        globalThis.testMediaRequests++;
        throw new Error('В текстовой сцене не требуется микрофон.');
      };
    }
  });

  const baseline = await api('progress/export');
  assert.equal(baseline.senseiCafe?.attempts?.length ?? 0, 0);
  await page.goto(server.url + '/#/lesson/cafe-order');
  await page.getByRole('link', { name: 'Диалог с Sensei', exact: true }).click();
  await textbox().fill(answerText);
  assert.equal(new URL(page.url()).hash, '#/lesson/cafe-order?dialogue=1');
  await opening().evaluate(line => { globalThis.testSenseiLine = line; });
  assert.equal(await area().locator('#sensei-cafe-response').count(), 0);
  assert.deepEqual(calls, [['GET', '']]);
  await assertNoOverflow();

  await activate(button('Дай подумать'));
  await pause().waitFor();
  assert.equal(await pause().evaluate(label => label === document.activeElement), true);
  assert.equal(await textbox().getAttribute('readonly'), '');
  assert.equal(await button('Отправить ответ').isVisible(), false);
  assert.equal(await area().getByRole('timer').count(), 0);
  assert.equal(await area().locator('.sensei-cafe-hint').isVisible(), false);
  assert.equal(await area().locator('.feedback').count(), 0);
  await page.clock.install();
  await page.clock.fastForward(120000);
  await pause().waitFor();
  await assertDraft();
  assert.deepEqual(calls, [['GET', '']]);
  assert.deepEqual(await api('progress/export'), baseline);

  await activate(button('Подсказка'));
  const hint = area().locator('.sensei-cafe-hint');
  await hint.waitFor();
  assert.ok((await hint.innerText()).trim());
  assert.equal(await pause().isVisible(), true);
  await assertDraft();
  assert.deepEqual(calls, [['GET', ''], ['GET', '?hint=1']]);
  assert.deepEqual(await api('progress/export'), baseline);

  await activate(button('Продолжить'));
  await button('Дай подумать').waitFor();
  assert.equal(await area().locator('#sensei-cafe-prompt').evaluate(prompt => prompt === document.activeElement), true);
  assert.equal(await hint.isVisible(), false);
  await assertDraft();
  await activate(button('Дай подумать'));
  await pause().waitFor();
  await activate(button('Ответить текстом'));
  assert.equal(await textbox().evaluate(input => input === document.activeElement && !input.readOnly), true);
  await assertDraft();
  assert.deepEqual(calls, [['GET', ''], ['GET', '?hint=1']]);
  assert.deepEqual(await api('progress/export'), baseline);

  await page.route('**/api/sensei-cafe', async interception => {
    if (interception.request().method() !== 'POST') return interception.continue();
    submissions.push(interception.request().postDataJSON());
    if (submissions.length > 1) return interception.continue();
    const accepted = await interception.fetch();
    assert.equal(accepted.status(), 200);
    await interception.abort('connectionreset');
  });
  await activate(button('Отправить ответ'));
  await button('Повторить отправку').waitFor();
  assert.equal(await textbox().inputValue(), answerText);
  assert.equal((await api('progress/export')).senseiCafe.attempts.length, 1);
  await activate(button('Повторить отправку'));
  await area().getByText('Заказ принят', { exact: true }).waitFor();
  await area().locator('#sensei-cafe-response').waitFor();
  assert.deepEqual(submissions[0], submissions[1]);
  assert.equal(submissions[0].answer, answerText);
  assert.deepEqual(calls, [['GET', ''], ['GET', '?hint=1'], ['POST', ''], ['POST', '']]);
  assert.equal(await opening().evaluate(line => line === globalThis.testSenseiLine), true);
  assert.equal(await page.evaluate(() => globalThis.testMediaRequests), 0);
  await assertNoOverflow();

  const after = await api('progress/export');
  assert.equal(after.senseiCafe.attempts.length, 1);
  assert.equal(after.senseiCafe.attempts[0].correct, true);
  for (const key of ['attempts', 'memory', 'preferences']) assert.deepEqual(after[key], baseline[key]);
  await page.close();
  await server.stop();
  server = await launch(build, join(workspace, 'conflict'));
  page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(12000);
  await page.goto(server.url + '/#/lesson/cafe-order?dialogue=1');
  await textbox().fill(answerText);
  const peer = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await peer.goto(page.url());
  await peer.locator('.sensei-cafe-scene textarea').fill('コーヒーをください。');
  await peer.getByRole('button', { name: 'Отправить ответ', exact: true }).click();
  await peer.getByText('Разберём ответ', { exact: true }).waitFor();
  await activate(button('Отправить ответ'));
  await page.locator('#sensei-cafe-load-error').waitFor();
  assert.equal((await api('progress/export')).senseiCafe.attempts.length, 1);
  await page.getByRole('button', { name: 'Загрузить ещё раз', exact: true }).click();
  await textbox().waitFor();
  assert.equal(await textbox().inputValue(), answerText);
  await activate(button('Отправить ответ'));
  await area().getByText('Заказ принят', { exact: true }).waitFor();
  assert.deepEqual((await api('progress/export')).senseiCafe.attempts.map(row => row.correct), [false, true]);
  await peer.close();
  assert.deepEqual(errors, []);
  console.log('На 320 px с клавиатуры проверены пауза, тот же черновик, подсказка по запросу и единственная сохранённая попытка после повторной отправки.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
}
