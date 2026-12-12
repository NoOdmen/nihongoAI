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
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-answer-draft-'));
const build = join(workspace, 'release');
const lesson = '/#/lesson/introductions';
const saved = 'Черновик сохранён в общем профиле.';
const errors = [];
let server, browser;

const practice = page => page.locator('#practice');
const field = page => practice(page).getByRole('textbox', { name: 'Ваш ответ', exact: true });
const submit = page => practice(page).getByRole('button', { name: 'Проверить ответ', exact: true });
const assertAnswer = (page, value) => page.waitForFunction(expected => document.querySelector('#practice #answer')?.value === expected, value);

async function attemptCount() {
  const response = await fetch(server.url + '/api/progress/export');
  assert.equal(response.status, 200);
  return (await response.json()).attempts.length;
}

async function openPage(width) {
  const page = await browser.newPage({ viewport: { width, height: 844 } });
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(server.url + lesson);
  return page;
}

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  server = await launch(build, join(workspace, 'profile'));
  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true });
  const desktop = await openPage(1440);
  await practice(desktop).getByRole('radio', { name: 'は', exact: true }).check();
  await submit(desktop).click();
  await practice(desktop).getByRole('button', { name: 'Дальше', exact: true }).click();

  const writes = [];
  desktop.on('request', request => {
    if (new URL(request.url()).pathname === '/api/answer-draft' && request.method() === 'PUT') writes.push(request.postDataJSON().text);
  });
  await field(desktop).evaluate(input => {
    input.focus();
    input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    input.value = 'だいがく';
    input.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }));
  });
  await submit(desktop).click();
  assert.equal(await attemptCount(), 1);
  assert.deepEqual(writes, []);
  await field(desktop).evaluate(input => {
    input.value = '大学';
    input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '大学' }));
  });
  await practice(desktop).getByText(saved, { exact: true }).waitFor();
  assert.deepEqual(writes, ['大学']);

  await desktop.getByRole('button', { name: 'Словарь', exact: true }).click();
  await desktop.getByRole('dialog', { name: 'Словарь' }).waitFor();
  await desktop.keyboard.press('Escape');
  await assertAnswer(desktop, '大学');
  await desktop.getByRole('navigation').getByRole('link', { name: 'Sensei', exact: true }).click();
  await desktop.goBack();
  await assertAnswer(desktop, '大学');
  await desktop.reload();
  await assertAnswer(desktop, '大学');

  const interrupt = interception => interception.request().method() === 'PUT'
    ? interception.abort('internetdisconnected') : interception.continue();
  await desktop.route('**/api/answer-draft', interrupt);
  const failed = desktop.waitForEvent('requestfailed', { predicate: request =>
    new URL(request.url()).pathname === '/api/answer-draft' && request.method() === 'PUT' });
  await field(desktop).fill('大学せい');
  await failed;
  await practice(desktop).getByText('Черновик сохранён в этом браузере.', { exact: true }).waitFor();
  await desktop.reload();
  await assertAnswer(desktop, '大学せい');
  await desktop.unroute('**/api/answer-draft', interrupt);
  await field(desktop).fill('大学');
  await practice(desktop).getByText(saved, { exact: true }).waitFor();

  let mobile = await openPage(390);
  await assertAnswer(mobile, '大学');
  await mobile.context().close();
  mobile = await openPage(320);
  await assertAnswer(mobile, '大学');

  let releaseWrite;
  const pendingWrite = new Promise(resolve => { releaseWrite = resolve; });
  let startWrite;
  const started = new Promise(resolve => { startWrite = resolve; });
  await mobile.route('**/api/answer-draft', async interception => {
    if (interception.request().method() === 'PUT') {
      startWrite();
      await pendingWrite;
    }
    await interception.continue();
  });
  await field(mobile).fill('学生です');
  await started;
  await field(desktop).fill('大学生です');
  await practice(desktop).getByText(saved, { exact: true }).waitFor();
  releaseWrite();
  await practice(mobile).getByText('Черновик изменился в другом окне или задании.', { exact: true }).waitFor();
  assert.equal(await practice(mobile).getByRole('textbox', { name: 'Другой вариант черновика', exact: true }).inputValue(), '大学生です');
  await assertAnswer(mobile, '学生です');
  await practice(mobile).getByRole('button', { name: 'Вернуть текст из общего профиля' }).click();
  await assertAnswer(mobile, '大学生です');
  assert.equal(await attemptCount(), 1);
  await field(mobile).fill('大学生です。');
  await submit(mobile).click();
  await practice(mobile).getByText('Введите ответ без конечного знака, как указано в задании.', { exact: true }).waitFor();
  await assertAnswer(mobile, '大学生です。');
  assert.equal(await attemptCount(), 1);
  await field(mobile).fill('大学生です');
  await submit(mobile).click();
  await practice(mobile).getByText('Верно', { exact: true }).waitFor();
  assert.equal(await attemptCount(), 2);
  await desktop.evaluate(() => window.dispatchEvent(new Event('focus')));
  await practice(desktop).getByText('Ответ уже принят в другом окне. Откройте текущий шаг.', { exact: true }).waitFor();
  await practice(desktop).getByRole('button', { name: 'Открыть текущий шаг' }).click();
  await practice(desktop).getByRole('heading', { name: /Спроси Миру/u }).waitFor();
  await desktop.goto(server.url + lesson + '?exercise=introductions-affirmative');
  await assertAnswer(desktop, '');
  await mobile.goto(server.url + '/#/progress');
  await mobile.getByText('Недавние варианты ответов', { exact: true }).click();
  const history = mobile.locator('#answer-history');
  await history.getByText('大学生です。', { exact: true }).waitFor();
  await history.getByText('Проверьте запись', { exact: true }).waitFor();
  await history.getByText('大学生です', { exact: true }).waitFor();
  assert.deepEqual(errors, []);
  console.log('Проверены черновики на 1440, 390 и 320 px, замечание к записи без зачёта и исходный текст в прогрессе.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { force: true, recursive: true, maxRetries: 3 });
}
