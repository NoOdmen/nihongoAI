import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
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
const shared = process.argv[2] === '--shared-release';
if (shared && !process.argv[3]) throw Error('Укажите путь к общей сборке');
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-lesson-preparation-browser-'));
const build = shared ? resolve(process.argv[3]) : join(workspace, 'release');
const profile = join(workspace, 'profile');

const topic = 'n5-wishes-and-purpose';
const endpoint = '/api/lesson-preparation';
const errors = [];
let server, browser;
const area = page => page.locator('#lesson-preparation');
const action = (page, name) => area(page).locator('[data-preparation-action="' + name + '"]');
async function open(hash, width) {
  const page = await browser.newPage({ viewport: { width, height: 840 }, hasTouch: width < 500, isMobile: width < 500 });
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(12000);
  await page.goto(server.url + '/' + hash);
  return page;
}

async function press(page, name, status = 200) {
  const waiting = page.waitForResponse(response =>
    response.url() === server.url + endpoint && response.request().method() === 'POST');
  await action(page, name).click();
  const response = await waiting;
  assert.equal(response.status(), status, name);
  const state = await response.json();
  if (status === 200) await page.locator('#lesson-preparation[aria-busy="false"]').waitFor();
  return state;
}

async function verifyPreparationDraft(desktop, phone) {
  const topicId = 'n5-nominal-identity';
  const pageUrl = server.url + '/#/lesson-preparation/' + topicId;
  const text = page => area(page).locator('input[type="text"][name="answer"]');
  const draftRequest = request => request.method() === 'PUT' &&
    new URL(request.url()).pathname === '/api/answer-draft' && request.postDataJSON().mode === 'preparation';
  const get = async () => {
    const response = await fetch(server.url + endpoint + '?topic=' + topicId);
    assert.equal(response.status, 200);
    return response.json();
  };
  // Создаём в тестовом профиле первое задание на ввод, без имитации верных ответов.
  let current = await get();
  for (let count = 0; current.question?.kind !== 'input'; count++) {
    assert.ok(count < 90);
    const { profileId, version, attemptContext, itemId, revision } = current;
    const response = await fetch(server.url + endpoint, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ profileId, version, attemptContext, topicId, itemId, revision,
        action: current.step === 'question' ? 'skip' : 'next', requestId: randomUUID() }),
    });
    assert.equal(response.status, 200);
    current = await response.json();
  }
  assert.equal(current.phase, 'words');
  const target = server.url + endpoint;
  const writes = [];
  const posts = [];
  desktop.on('request', request => {
    if (draftRequest(request)) writes.push(request.postDataJSON());
    if (request.url() === target && request.method() === 'POST') posts.push(request.postDataJSON());
  });
  const put = () => desktop.waitForResponse(response => draftRequest(response.request()));
  await desktop.goto(pageUrl);
  const initial = put();
  await text(desktop).fill('わ');
  assert.equal((await initial).status(), 200);
  const status = area(desktop).locator('[data-draft-status]');
  await status.filter({ hasText: 'сохранён в общем профиле' }).waitFor();
  assert.equal(writes.length, 1);
  assert.equal(writes.pop().text, 'わ');
  const synced = put();
  await text(desktop).evaluate(field => {
    field.focus();
    field.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    field.value = 'わた';
    field.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }));
  });
  await text(desktop).press('Enter');
  await desktop.waitForTimeout(550);
  assert.equal(writes.length, 0);
  assert.equal(posts.length, 0);
  await text(desktop).evaluate(field => {
    field.value = 'わたし';
    field.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: field.value }));
    field.dispatchEvent(new InputEvent('input', { bubbles: true }));
  });
  assert.equal((await synced).status(), 200);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].exerciseId, current.itemId);
  assert.equal(writes[0].text, 'わたし');
  const pending = await get();
  assert.equal(pending.revision, current.revision);
  assert.deepEqual(pending.stats, current.stats);
  await phone.goto(pageUrl);
  await phone.waitForFunction(() => document.querySelector('#lesson-preparation input[name=answer]')?.value === 'わたし');
  await checkWidth(phone);
  // Оставляем на ПК отличающийся локальный вариант в открытой форме.
  const failWrite = route => draftRequest(route.request()) ? route.abort('internetdisconnected') : route.continue();
  const draftUrl = server.url + '/api/answer-draft';
  await desktop.route(draftUrl, failWrite);
  try {
    const failed = desktop.waitForEvent('requestfailed', draftRequest);
    await text(desktop).fill('私です');
    await failed;
    await status.filter({ hasText: 'сохранён в этом браузере' }).waitFor();
  } finally {
    await desktop.unroute(draftUrl, failWrite);
  }
  assert.equal(writes.length, 2);
  assert.equal(writes[1].text, '私です');
  let lost;
  const offline = async route => {
    if (route.request().method() !== 'POST') return route.continue();
    lost = route.request().postDataJSON();
    await route.abort('internetdisconnected');
  };
  await phone.route(target, offline);
  try {
    await action(phone, 'answer').tap();
    await action(phone, 'retry').waitFor();
  } finally {
    await phone.unroute(target, offline);
  }
  assert.equal(lost.answer, 'わたし');
  assert.equal(lost.draft.itemId, current.itemId);
  await phone.reload();
  await action(phone, 'retry').waitFor();
  assert.equal((await get()).revision, current.revision);
  // Теперь запрос дошёл до сервера, но клиент не получил подтверждение.
  let sent, processed;
  const dropConfirmation = async route => {
    if (route.request().method() !== 'POST') return route.continue();
    sent = route.request().postDataJSON();
    const response = await route.fetch();
    processed = { status: response.status(), body: await response.json() };
    await route.abort('internetdisconnected');
  };
  await phone.route(target, dropConfirmation);
  try {
    const failed = phone.waitForEvent('requestfailed', request => request.url() === target && request.method() === 'POST');
    await action(phone, 'retry').tap();
    await failed;
    await action(phone, 'retry').waitFor();
  } finally {
    await phone.unroute(target, dropConfirmation);
  }
  assert.deepEqual(sent, lost);
  assert.equal(processed.status, 200);
  assert.equal(processed.body.revision, current.revision + 1);
  assert.equal(processed.body.stats.answered, current.stats.answered + 1);
  const repeated = phone.waitForRequest(request => request.url() === target && request.method() === 'POST');
  const accepted = await press(phone, 'retry');
  assert.deepEqual((await repeated).postDataJSON(), lost);
  assert.deepEqual(accepted.stats, processed.body.stats);
  assert.equal(accepted.feedback.status, 'correct');
  assert.equal(accepted.revision, current.revision + 1);
  assert.equal(await text(desktop).inputValue(), '私です');
  await desktop.evaluate(() => window.dispatchEvent(new Event('focus')));
  await area(desktop).locator('.feedback').waitFor();
  const previous = area(desktop).getByRole('textbox', { name: 'Прежний текст ответа', exact: true });
  assert.equal(await previous.inputValue(), '私です');
  assert.equal(await previous.isEditable(), false);
  assert.equal(await action(desktop, 'copy-draft').isVisible(), true);
  assert.equal(writes.length, 2);
  assert.equal(posts.length, 0);
  assert.equal((await get()).revision, accepted.revision);
  console.log('Черновик подготовки · IME и Enter → 320 px → обрыв до POST → перезагрузка → потеря подтверждения → точный повтор → один ответ. На ПК сохранена локальная копия.');
}

async function checkWidth(page) {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), false);
}

try {
  if (!shared) execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  server = await launch(build, profile);
  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true });
  const url = '#/lesson-preparation/' + topic;
  const desktop = await open('#/wishes', 1440);
  await desktop.locator('#wishes a[href="' + url + '"]').click();
  await area(desktop).getByText('Карточка 1 из 12').waitFor();
  const phone = await open(url, 320);
  await area(phone).getByText('Карточка 1 из 12').waitFor();
  await checkWidth(phone);
  const study = await press(desktop, 'next');
  assert.equal(study.position, 2);
  await press(phone, 'next', 409);
  await area(phone).getByText('Карточка 2 из 12').waitFor();
  let state = study;
  while (state.step === 'study' && state.revision <= 12) state = await press(phone, 'next');
  assert.equal(state.step, 'question');
  assert.ok(state.question.audio);
  assert.equal(await area(phone).locator('[data-lesson-audio], [data-lesson-reading-trigger], ruby').count(), 0);
  assert.equal(await action(phone, 'answer').isDisabled(), true);
  await action(phone, 'play').tap();
  await area(phone).locator('input[type="radio"]').first().check();
  await checkWidth(phone);
  state = await press(phone, 'answer');
  assert.equal(state.step, 'feedback');
  assert.equal(state.stats.answered, 1);
  await desktop.goto(server.url + '/#/today');
  await desktop.locator('a[href="' + url + '"]').first().click();
  await area(desktop).locator('.feedback').waitFor();
  state = await press(desktop, 'next');
  assert.equal(state.phase, 'words');
  await action(desktop, 'skip-phase').click();
  state = await press(desktop, 'confirm-skip');
  assert.equal(state.phase, 'kanji');
  assert.equal(state.step, 'study');
  assert.equal(state.stats.answered, 1);
  assert.ok(state.stats.skipped > 0);
  await phone.reload();
  await area(phone).getByRole('heading', { name: 'Кандзи', exact: true }).waitFor();
  assert.ok(await area(phone).locator('[data-lesson-audio="kanji"]:visible').count() > 0);
  await checkWidth(phone);
  await action(phone, 'skip-phase').tap();
  state = await press(phone, 'confirm-skip');
  assert.equal(state.step, 'summary');
  await area(phone).getByRole('link', { name: 'Перейти к уроку' }).tap();
  await phone.locator('#wishes [data-wishes-action="start"]').waitFor();
  const mainLesson = await fetch(server.url + '/api/wishes').then(response => response.json());
  assert.equal(mainLesson.stats.mastered, false);
  assert.equal(mainLesson.stats.unique, 0);

  const block = 'practice-n4-minna-14-writing';
  const destination = '#/recovery-practice/' + block + '?from=course&session=10&remaining=7';
  await phone.goto(server.url + '/' + destination);
  await phone.getByRole('link', { name: 'Изучить слова и кандзи' }).tap();
  await area(phone).getByText('Карточка 1 из 15').waitFor();
  await checkWidth(phone);
  for (const phase of ['kanji', 'complete']) {
    const active = phase === 'kanji' ? phone : desktop;
    await action(active, 'skip-phase').click();
    state = await press(active, 'confirm-skip');
    assert.equal(state.phase, phase);
    if (phase === 'kanji') {
      await desktop.goto(server.url + '/#/sensei/session?minutes=10');
      const resumed = desktop.locator('a[href^="#/lesson-preparation/n4-requests-help-and-actions?"]').first();
      await resumed.waitFor();
      const fromSensei = await resumed.getAttribute('href');
      const returnTo = link => new URLSearchParams(link.split('?')[1]).get('origin');
      const current = new URL(returnTo(fromSensei).slice(1), server.url);
      assert.equal(current.pathname, '/recovery-practice/' + block);
      assert.equal(current.searchParams.get('from'), 'course');
      assert.equal(current.searchParams.get('session'), '10');
      assert.equal(current.searchParams.get('remaining'), '10');
      assert.ok(current.searchParams.get('run'));
      assert.ok(!current.searchParams.has('step'));
      await desktop.goto(server.url + '/#/today');
      await resumed.waitFor();
      assert.equal(returnTo(await resumed.getAttribute('href')), destination);
      await resumed.click();
      await area(desktop).getByRole('heading', { name: 'Кандзи', exact: true }).waitFor();
    }
  }
  assert.equal(state.stats.correct, 0);
  await area(desktop).getByRole('link', { name: 'Перейти к уроку' }).click();
  await desktop.locator('#recovery-practice-example').waitFor();
  assert.equal(new URL(desktop.url()).hash, destination);
  await verifyPreparationDraft(desktop, phone);
  assert.deepEqual(errors, []);
  console.log('ПК → 320 px → ПК. Карточка, 409, запись, разбор, кандзи и пропуск без зачёта. Урок 14 возвращает в тот же блок.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
}
