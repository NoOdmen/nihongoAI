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
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-conversation-review-'));
const build = join(workspace, 'release');
const primaryProfile = join(workspace, 'first-profile');
const secondaryProfile = join(workspace, 'second-profile');
const reviews = [];
const errors = [];
let loseConfirmation = true;
let expectConflict = false;
let browser, server, page;

const button = name => page.getByRole('button', { name, exact: true });
const draft = () => page.locator('#sensei-conversation-answer');
const report = () => page.locator('[data-conversation-report]');
const drink = () => report().locator('[data-review-item="cafe-review-drink"]');
const step = number => page.getByText('Шаг ' + number + ' из 3', { exact: true });
const scene = '#/lesson/cafe-order?conversation=';
const endpoint = 'sensei-conversation';

async function api(segment = endpoint) {
  const response = await fetch(server.url + '/api/' + segment);
  assert.equal(response.status, 200, segment);
  return response.json();
}

async function press(control) {
  await control.waitFor();
  await control.focus();
  await page.keyboard.press('Enter');
}

async function answer(text) {
  await draft().fill(text);
  await press(button('Отправить ответ'));
}

async function select(item, value) {
  const choice = item.locator('input[value="' + value + '"]');
  await choice.focus();
  await page.keyboard.press('Space');
  assert.equal(await choice.isChecked(), true);
}

function switchMode(name) {
  return press(page.getByRole('navigation', { name: 'Режим разговора' }).getByRole('link', { name, exact: true }));
}

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  server = await launch(build, primaryProfile);
  const originalProfile = (await api()).profileId;
  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  page = await browser.newPage({ viewport: { width: 320, height: 844 } });
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    globalThis.reviewTracks = [];
    const capture = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async options => {
      const stream = await capture(options);
      globalThis.reviewTracks.push(...stream.getTracks());
      return stream;
    };
  });

  await page.route(/\/api\/sensei-conversation(?:\?|$)/u, async route => {
    const incoming = route.request();
    const input = incoming.method() === 'POST' ? incoming.postDataJSON() : null;
    const response = await route.fetch();
    const data = await response.json();
    if (input?.action === 'practice' && expectConflict) {
      assert.equal(response.status(), 409);
      expectConflict = false;
      await route.fulfill({ response, json: data });
      return;
    }
    assert.equal(response.status(), 200, data.error);
    if (input?.action === 'practice') {
      reviews.push(input);
      if (loseConfirmation) {
        loseConfirmation = false;
        await route.abort('failed');
        return;
      }
      await route.fulfill({ response, json: data });
      return;
    }
    await route.fulfill({ response, json: { ...data, voice: { ...data.voice, transcription: true } } });
  });

  await page.goto(server.url + '/' + scene + 'free');
  await press(button('Начать разговор'));
  await step(1).waitFor();
  await answer('テイクアウトでお願いします。');
  await page.getByText('Попробуйте ещё раз', { exact: true }).waitFor();
  await answer('何がありますか。');
  await page.getByText('Sensei уточняет', { exact: true }).waitFor();
  await press(button('Дай подумать'));
  await press(button('Подсказка'));
  await page.locator('.sensei-cafe-hint').waitFor();
  await press(button('Продолжить'));
  await answer('アイスコーヒーを二杯お願いします。');
  await step(2).waitFor();
  await answer('店内でお願いします。');
  await step(3).waitFor();
  await answer('砂糖を入れて、やっぱり持ち帰りでお願いします。');
  await page.getByRole('heading', { name: 'Разговор завершён', exact: true }).waitFor();
  const finished = await api(endpoint + '?mode=free');
  const previousSession = finished.session.id;
  assert.equal(finished.report.sessionId, previousSession);
  const drinkState = finished.report.steps.find(item => item.title === 'Напиток и количество');
  assert.deepEqual({ confirmed: drinkState.confirmed, retries: drinkState.retries, unassessed: drinkState.unassessed },
    { confirmed: 'assisted', retries: 1, unassessed: 1 });
  for (const item of finished.report.practice) {
    assert.equal(Object.hasOwn(item, 'explanation'), false);
    for (const option of item.options) assert.deepEqual(Object.keys(option).sort(), ['id', 'text']);
  }

  assert.equal(await report().locator('details').evaluate(details => details.open), true);
  const drinkStep = report().getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Напиток и количество' }) });
  await drinkStep.getByText('С подсказкой', { exact: true }).waitFor();
  await drinkStep.getByText('Повторные попытки', { exact: true }).waitFor();
  await drinkStep.getByText('Ответы без оценки', { exact: true }).waitFor();
  assert.deepEqual(await drinkStep.locator('dd').allTextContents(), ['1', '1']);
  assert.ok(await report().getByText('Самостоятельно', { exact: true }).count());
  await report().getByRole('link', { name: 'Практика произношения', exact: true }).waitFor();
  assert.equal(await page.getByText('Холодный кофе × 2', { exact: true }).count(), 1);
  assert.equal(await drink().getByText('Попытки 0', { exact: true }).count(), 1);
  assert.equal(await drink().getByRole('status').count(), 0);

  await select(drink(), 'option-1');
  await press(drink().getByRole('button', { name: 'Проверить ответ', exact: true }));
  await press(drink().getByRole('button', { name: 'Повторить проверку', exact: true }));
  await drink().getByText('Попробуйте другой вариант.', { exact: true }).waitFor();
  assert.equal(reviews.length, 2);
  assert.deepEqual(reviews[0], reviews[1]);
  assert.equal(reviews[0].sessionId, previousSession);
  assert.equal(reviews[0].optionId, 'option-1');
  await page.reload();
  await drink().getByText('Попытки 1', { exact: true }).waitFor();

  assert.equal(reviews[0].attemptRevision, 0);
  const originalPort = new URL(server.url).port;
  await server.stop();
  server = await launch(build, primaryProfile, originalPort);
  expectConflict = true;
  await select(drink(), 'option-2');
  await press(drink().getByRole('button', { name: 'Проверить ответ', exact: true }));
  await press(button('Обновить разбор'));
  await drink().getByText('Попытки 1', { exact: true }).waitFor();
  assert.equal(expectConflict, false);
  assert.equal((await api('progress/export')).senseiConversation.practiceAttempts.length, 1);

  await press(button('Начать заново'));
  await step(1).waitFor();
  const active = await api(endpoint + '?mode=free');
  assert.notEqual(active.session.id, previousSession);
  assert.equal(active.report.sessionId, previousSession);
  assert.equal(await report().locator('details').evaluate(details => details.open), false);
  await draft().fill('すみません、');
  await press(button('Начать запись'));
  await button('Остановить запись').waitFor();
  await press(report().locator('summary'));
  await report().getByRole('heading', { name: 'Итог прошлого разговора', exact: true }).waitFor();
  await select(drink(), 'option-2');
  await press(drink().getByRole('button', { name: 'Проверить ответ', exact: true }));
  await drink().getByText('Верно.', { exact: true }).waitFor();
  const explanation = await drink().locator('[data-review-explanation]').innerText();
  assert.ok(explanation.trim());
  assert.equal(reviews[2].sessionId, previousSession);
  assert.equal(reviews[2].attemptRevision, 1);
  assert.notEqual(reviews[2].attemptContext, reviews[0].attemptContext);
  assert.equal(reviews[2].optionId, 'option-2');
  assert.equal(await draft().inputValue(), 'すみません、');
  assert.equal(await button('Остановить запись').isVisible(), true);
  assert.equal(await page.evaluate(() => globalThis.reviewTracks.at(-1)?.readyState), 'live');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);

  await switchMode('Разговор с Sensei');
  await button('Начать разговор').waitFor();
  assert.equal(await report().locator('details').count(), 0);
  assert.equal((await api()).report, null);
  await page.waitForFunction(() => globalThis.reviewTracks.every(track => track.readyState === 'ended'));
  await press(button('Начать разговор'));
  await step(1).waitFor();
  await answer('アイスティーをください。');
  await step(2).waitFor();
  await answer('持ち帰りでお願いします。');
  await step(3).waitFor();
  await answer('砂糖はいりません。');
  await page.getByRole('heading', { name: 'Разговор завершён', exact: true }).waitFor();
  assert.notEqual((await api()).report.sessionId, previousSession);
  assert.equal(await report().getByText('Самостоятельно', { exact: true }).count(), 3);
  await switchMode('Свободный заказ');
  await step(1).waitFor();
  assert.equal(await draft().inputValue(), 'すみません、');
  await press(report().locator('summary'));
  await drink().getByText('Выполнено.', { exact: true }).waitFor();
  await drink().getByText('Попытки 2', { exact: true }).waitFor();
  assert.equal(await drink().locator('[data-review-explanation]').innerText(), explanation);

  const port = new URL(server.url).port;
  await server.stop();
  server = await launch(build, secondaryProfile, port);
  await page.reload();
  await button('Начать разговор').waitFor();
  assert.notEqual((await api()).profileId, originalProfile);
  assert.equal((await api(endpoint + '?mode=free')).report, null);
  assert.equal(await report().locator('details').count(), 0);
  await server.stop();
  server = await launch(build, primaryProfile, port);
  await page.reload();
  await step(1).waitFor();
  assert.equal((await api()).profileId, originalProfile);
  await press(report().locator('summary'));
  await drink().getByText('Попытки 2', { exact: true }).waitFor();
  await drink().getByText('Выполнено.', { exact: true }).waitFor();
  assert.equal(await drink().locator('[data-review-explanation]').innerText(), explanation);
  assert.deepEqual(errors, []);
  console.log('На 320 px проверены разбор, повтор проверки, сохранность записи и черновика, перезагрузка, режим и профиль.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
