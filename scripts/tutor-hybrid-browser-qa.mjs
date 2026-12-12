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
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-tutor-hybrid-'));
const build = join(workspace, 'release');
const lessonText = '明日はお茶を飲みます。';
const newText = '明日は水を飲みます。';
const baseBudget = {
  limitNano: 5e9, spentNano: 4e9, reservedNano: 0, warning: true,
  byRole: [{ role: 'explain', spentNano: 4e9, reservedNano: 0 }],
};
let server;
let browser;

async function open(width) {
  const sessionRequest = await fetch(server.url + '/api/session');
  assert.equal(sessionRequest.status, 200);
  const { profileId } = await sessionRequest.json();
  const attemptContext = 'f'.repeat(64);
  const context = await browser.newContext({ viewport: { width, height: 900 }, serviceWorkers: 'block' });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const errors = [];
  const calls = [];
  page.on('pageerror', error => errors.push(error.message));
  const fixture = { enabled: false, budget: baseBudget, exerciseAvailable: true, exerciseLevels: ['N4'] };
  await context.route('**/*', route => new URL(route.request().url()).origin === server.url
    ? route.continue() : route.abort());
  await context.route(server.url + '/api/tutor/hybrid', async route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: {
      profileId, attemptContext, ...fixture, budget: fixture.enabled ? fixture.budget : null,
    } });
    const body = route.request().postDataJSON();
    calls.push(body);
    if (body.action === 'quote') return route.fulfill({ json: {
      source: 'local', text: '', budget: fixture.budget, quoteId: 'synthetic-quote', estimateNano: 500000,
    } });
    const source = body.consent ? body.role === 'deep' ? 'deepseek-v4-pro' : 'deepseek-flash' : 'local';
    const result = 'Синтетический ответ <b>текст</b>';
    return route.fulfill({ json: { source, text: result, budget: fixture.enabled ? fixture.budget : null } });
  });
  const region = page.getByRole('region', { name: 'Помощь с текстом' });
  const action = name => region.getByRole('button', { name, exact: true });
  const local = region.getByRole('radio', { name: 'Локальная помощь' });
  const remote = region.getByRole('radio', { name: 'Внешняя помощь через DeepSeek' });
  const consent = region.getByRole('checkbox', { name: /Разрешаю отправить/u });
  const text = region.getByLabel('Текст примера', { exact: true });
  const role = region.getByLabel('Вид помощи', { exact: true });
  const level = region.getByLabel('Уровень', { exact: true });
  const assertWidth = async () => {
    assert.ok(await region.evaluate(element => {
      const rect = element.getBoundingClientRect();
      return rect.left >= 0 && rect.right <= document.documentElement.clientWidth &&
        element.scrollWidth <= element.clientWidth;
    }), `Блок помощи шире окна ${width}px`);
  };
  return { context, page, errors, calls, fixture, region, action, local, remote, consent, text, role, level, assertWidth };
}

async function assertChecked(control, expected) {
  assert.equal(await control.isChecked(), expected);
}

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  server = await launch(build, join(workspace, 'profile'));
  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true });
  for (const width of [320, 390, 1440]) {
    const { context, page, errors, calls, fixture, region, action, local, remote, consent, text, role, level, assertWidth } =
      await open(width);
    await page.goto(server.url + '/#/sensei');
    await region.getByText('Внешняя помощь отключена или ключ не настроен.').waitFor();
    assert.equal(await remote.count(), 0);
    await assertChecked(local, true);
    await text.fill(lessonText);
    const localAsk = action('Спросить локально');
    await localAsk.focus();
    await localAsk.press('Enter');
    await region.getByText('Локальный Sensei', { exact: true }).waitFor();
    assert.equal(calls[0].consent, false);
    assert.equal(calls[0].text, lessonText);
    assert.equal(await region.locator('[data-hybrid-result] b').count(), 0);
    await assertWidth();

    fixture.enabled = true;
    await page.reload();
    await remote.waitFor();
    assert.equal(await text.inputValue(), '');
    await assertChecked(local, true);
    await remote.check();
    assert.equal(calls.length, 1);
    await text.fill(lessonText);
    assert.equal(await region.locator('[data-hybrid-preview]').textContent(), lessonText);
    await consent.check();
    await text.fill(newText);
    assert.equal(await region.locator('[data-hybrid-preview]').textContent(), newText);
    await assertChecked(consent, false);
    await consent.check();
    await role.selectOption('explain');
    await assertChecked(consent, false);
    await consent.check();
    await level.selectOption('N4');
    await assertChecked(consent, false);
    await region.getByText(/не менее 80% месячного лимита/u).waitFor();
    await region.getByText('Бюджет DeepSeek', { exact: true }).click();
    await region.getByText(/Предлагаемый лимит.*5 USD/u).waitFor();
    await assertWidth();

    await action('Оценить углублённый разбор').click();
    await region.getByText(/Верхняя оценка стоимости/u).waitFor();
    const deep = action('Подтвердить углублённый разбор');
    assert.equal(await deep.isDisabled(), true);
    assert.equal(calls[1].consent, false);
    assert.equal(calls[1].action, 'quote');
    await consent.check();
    await deep.click();
    await region.getByText('DeepSeek V4 Pro', { exact: true }).waitFor();
    assert.equal(calls[2].quoteId, 'synthetic-quote');
    assert.equal(calls[2].consent, true);
    assert.equal(calls[2].text, calls[1].text);
    await assertChecked(consent, false);

    await role.selectOption('exercise');
    await level.selectOption('N5');
    await region.getByText('Тема упражнения · あります и います').waitFor();
    assert.equal(await text.isVisible(), false);
    assert.equal(await action('Оценить углублённый разбор').isVisible(), false);
    await region.getByText(/после исчерпания локальных вариантов/u).waitFor();
    await action('Запросить упражнение локально').click();
    await region.getByText('Локальный Sensei', { exact: true }).waitFor();
    assert.equal(calls[3].role, 'exercise');
    assert.equal(calls[3].text, 'presence');
    assert.equal(calls[3].consent, false);
    await level.selectOption('N4');
    await region.getByText('Тема упражнения · Два действия с ながら').waitFor();
    assert.match(await consent.evaluate(input => input.labels[0].textContent), /только тему «Два действия с ながら»/u);
    await consent.check();
    await action('Запросить упражнение в DeepSeek').click();
    await region.getByRole('heading', { name: /Черновик упражнения/u }).waitFor();
    assert.equal(calls[4].consent, true);
    assert.equal(calls[4].text, 'simultaneous-actions');
    await role.selectOption('feedback');
    assert.equal(await text.inputValue(), newText);
    await consent.check();
    fixture.budget = { ...baseBudget, spentNano: 5e9 };
    await action('Отправить в DeepSeek').click();
    await region.getByText(/Месячный лимит исчерпан/u).waitFor();
    assert.equal(await remote.isDisabled(), true);
    await assertChecked(local, true);

    await page.locator('#nav a[href="#/today"]').click();
    await region.waitFor({ state: 'detached' });
    await page.locator('#nav a[href="#/sensei"]').click();
    await region.getByText(/Месячный лимит исчерпан/u).waitFor();
    assert.equal(await text.inputValue(), '');
    assert.deepEqual(errors, []);
    await context.close();
    console.log(`Помощь с текстом — ${width}px, локальный режим, согласие, оценка Pro, упражнение, лимит и возврат.`);
  }
} finally {
  try { await browser?.close(); } finally {
    try { await server?.stop(); } finally { await rm(workspace, { recursive: true, force: true }); }
  }
}
