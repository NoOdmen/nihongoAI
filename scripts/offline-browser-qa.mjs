import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { launch } from './qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const externalPackage = process.env.NIHONGO_PLAYWRIGHT_PATH;
const { chromium } = await import(externalPackage
  ? pathToFileURL(resolve(externalPackage, 'index.mjs')).href : 'playwright-core');
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-offline-browser-'));
const build = join(workspace, 'release');
const errors = [];
let server, first, second, other;

function beginBrowser(name, offline = false) {
  return chromium.launchPersistentContext(join(workspace, name), {
    executablePath: process.env.NIHONGO_BROWSER, headless: true, offline, viewport: { width: 390, height: 844 },
  });
}

function watch(page) {
  page.on('pageerror', error => errors.push(error.message));
  return page;
}

async function api(path, body) {
  const response = await fetch(`${server.url}/api/${path}`, body === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  assert.equal(response.status, 200, path);
  return response.json();
}

const button = (page, name) => page.getByRole('button', { name, exact: true });
const notice = (page, text) => page.locator('#offline-notice').getByText(text).waitFor();
const events = (page, profileId) => page.evaluate(async id => (await import('/offline-store.js')).listOfflineEvents(id), profileId);
const isPreparation = response => new URL(response.url()).pathname === '/api/cards/offline/prepare' &&
  response.request().method() === 'POST';

async function openOffline(page) {
  await page.goto(server.url + '/#/offline');
  await page.getByRole('heading', { name: 'Офлайн-повторение', exact: true }).waitFor();
}

async function prepare(page) {
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  await button(page, 'Подготовить офлайн-набор').click();
  await notice(page, /Офлайн-набор сохранён/u);
}

async function retryLostPreparation(page) {
  const url = '**/api/cards/offline/prepare';
  let lost;
  await page.route(url, async route => {
    if (route.request().method() !== 'POST' || lost) return route.continue();
    const response = await route.fetch();
    assert.equal(response.status(), 200);
    lost = { request: route.request().postDataJSON(), pack: await response.json() };
    await route.abort('connectionreset');
  });
  try {
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    await button(page, 'Подготовить офлайн-набор').click();
    const retried = page.waitForResponse(isPreparation);
    await button(page, 'Повторить подготовку').click();
    const result = await retried;
    assert.equal(result.status(), 200);
    assert.deepEqual(result.request().postDataJSON(), lost.request);
    assert.deepEqual(await result.json(), lost.pack);
    await notice(page, /Офлайн-набор сохранён/u);
  } finally {
    await page.unroute(url);
  }
}

async function answerOffline(page) {
  await page.locator('[data-card-review-format]').getByText('Кандзи → чтение').waitFor();
  assert.equal(await page.locator('[data-card-details]').count(), 0);
  await button(page, 'Показать ответ').click();
  await page.locator('#offline-answer').getByText('答え', { exact: true }).waitFor();
  await page.locator('[data-card-details]').getByText('こたえ', { exact: true }).waitFor();
  await button(page, 'Вспомнил').click();
  await notice(page, 'Оценка сохранена в браузере и ожидает отправки.');
}

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  server = await launch(build, join(workspace, 'profile'));
  const profileId = (await api('session')).profileId;
  const { attemptContext } = await api('cards/editor');
  for (const prompt of ['一つ目', '二つ目', '三つ目']) {
    await api('cards/editor', { profileId, attemptContext, action: 'create', requestId: randomUUID(), prompt, answer: '答え',
      cardType: 'kanji-reading', details: { reading: 'こたえ' } });
  }

  first = await beginBrowser('device-a');
  second = await beginBrowser('device-b');
  let page = watch(first.pages()[0]);
  const peer = watch(second.pages()[0]);
  await openOffline(page);
  await retryLostPreparation(page);
  await openOffline(peer);
  await prepare(peer);
  await first.setOffline(true);
  await openOffline(page);
  await answerOffline(page);
  await answerOffline(page);
  const stored = await events(page, profileId);
  assert.equal(stored.length, 2);
  assert.deepEqual(stored.map(item => item.status), ['pending', 'pending']);
  assert.equal((await api('progress/export')).memory.reviews.length, 0);

  await second.setOffline(true);
  await openOffline(peer);
  await answerOffline(peer);
  assert.equal((await events(peer, profileId))[0].cardId, stored[0].cardId);
  const receipts = async () => (await api('progress/export')).memory.reviews.map(row => row.request_id);
  assert.deepEqual(await receipts(), [], 'Нет отправки со второго устройства без сети');
  await first.close();
  assert.deepEqual(await receipts(), [], 'Закрытие браузера не отправило оценку');
  // Persisted pages can start synchronising before setOffline() on a running context.
  first = await beginBrowser('device-a', true);
  page = watch(first.pages()[0]);
  const reviewUrl = '**/api/cards/offline/review';
  let phase = 'disconnected';
  const deliveries = [];
  await first.route(reviewUrl, async route => {
    const body = route.request().postDataJSON();
    const atSend = phase;
    deliveries.push([atSend, body.requestId]);
    if (atSend === 'disconnected') return route.abort('internetdisconnected');
    if (atSend === 'other') {
      const response = await first.request.post(other.url + '/api/cards/offline/review', { data: body });
      assert.equal(response.status(), 409);
      assert.equal((await response.json()).code, 'profile_changed');
      return route.fulfill({ response });
    }
    if (atSend === 'retry') return route.continue();
    assert.equal(atSend, 'lose-receipt');
    phase = 'await-retry';
    const response = await route.fetch();
    assert.equal(response.status(), 200);
    await route.abort('connectionreset');
  });
  await page.goto(`${server.url}/#/review`);
  await page.getByRole('heading', { name: 'Офлайн-повторение', exact: true }).waitFor();
  assert.equal(new URL(page.url()).hash, '#/offline');
  assert.deepEqual(await events(page, profileId), stored);
  assert.deepEqual(await receipts(), [], 'Очередь сохранена после офлайн-перезапуска');
  assert.deepEqual(deliveries, []);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
  const cached = await page.evaluate(async () => {
    const shell = (await caches.keys()).find(key => key.startsWith('nihongoai-shell-'));
    return (await (await caches.open(shell)).keys()).map(request => new URL(request.url).pathname).sort();
  });
  assert.deepEqual(cached, ['/', '/answer-assessment.js', '/answer-draft.js', '/answer-timer.js', '/app.js', '/card-collection-view.js', '/card-format.js',
    '/lesson-preparation.js', '/lesson-pronunciation.js', '/lesson-route.js', '/lesson-sound.js', '/library-reading-guide.js', '/mark.svg', '/offline-store.js', '/particle-practice.js', '/personal-lessons.js', '/phonetics.js', '/practice-topics.js', '/recovery-audio.js', '/recovery-practice.js',
    '/recovery.js', '/sensei-cafe.js', '/sensei-conversation.js', '/sensei-listening.js', '/sensei-repair.js', '/sensei-session.js',
    '/sensei-stream-capture.js', '/sensei-stream-worklet.js', '/sensei-stream.js', '/sensei-voice-controls.js', '/sensei-voice.js',
    '/sensei-workspace.js', '/speech-observations.js', '/study-focus.js', '/style.css', '/tutor-hybrid.js', '/wishes.js']);

  other = await launch(build, join(workspace, 'race-profile'));
  phase = 'other';
  await first.setOffline(false);
  await page.locator('#offline-error').getByText(/другой профиль/u).waitFor();
  assert.deepEqual(await events(page, profileId), stored);
  assert.equal((await (await fetch(other.url + '/api/progress/export')).json()).memory.reviews.length, 0);
  assert.equal((await api('progress/export')).memory.reviews.length, 0);
  assert.deepEqual(deliveries, [['other', stored[0].requestId]]);
  phase = 'lose-receipt';
  await button(page, 'Отправить оценки').click();
  await page.locator('#offline-error').getByText(/Отправка остановлена/u).waitFor();
  assert.deepEqual(await receipts(), [stored[0].requestId]);
  assert.deepEqual(await events(page, profileId), stored);
  phase = 'retry';
  assert.equal(await page.evaluate(async event => (await import('/offline-store.js')).markOfflineConflict(
    event, 'Офлайн-ответ относится к другому профилю.'), stored[1]), true);
  await button(page, 'Отправить оценки').click();
  await notice(page, /Подтверждено оценок 2/u);
  assert.deepEqual(await events(page, profileId), []);
  const reviews = (await api('progress/export')).memory.reviews;
  assert.deepEqual(reviews.map(row => [row.request_id, row.reviewed_at]),
    stored.map(row => [row.requestId, row.reviewedAt]));
  assert.deepEqual(deliveries.slice(1), [['lose-receipt', stored[0].requestId],
    ['retry', stored[0].requestId], ['retry', stored[1].requestId]]);
  assert.equal((await (await fetch(other.url + '/api/progress/export')).json()).memory.reviews.length, 0);
  await first.unroute(reviewUrl);

  await second.setOffline(false);
  await peer.getByText(/^Конфликт ·/u).waitFor();
  assert.equal((await events(peer, profileId))[0].status, 'conflict');
  assert.equal((await api('progress/export')).memory.reviews.length, 2);
  await button(peer, 'Удалить конфликтную оценку').click();
  await notice(peer, /Конфликтная оценка удалена/u);
  assert.deepEqual(await events(peer, profileId), []);

  await page.getByRole('navigation').getByRole('link', { name: 'Повторение', exact: true }).click();
  const history = page.locator('#card-review-history');
  await history.waitFor();
  if (await history.getAttribute('open') === null) await history.locator('summary').click();
  await page.locator(`[data-review-card="${stored[0].cardId}"]`).getByRole('button', { name: 'Отменить оценку' }).click();
  await button(page, 'Подтвердить отмену оценки').click();
  await page.locator('#card-notice').getByText(/Оценка отменена/u).waitFor();
  const afterUndo = (await api('progress/export')).memory;
  assert.equal(afterUndo.reviews.length, 2);
  assert.equal(afterUndo.undos.length, 1);

  await openOffline(page);
  await prepare(page);
  await first.setOffline(true);
  await answerOffline(page);
  const previousProfileQueue = await events(page, profileId);
  assert.equal(previousProfileQueue.length, 1);
  await peer.reload();
  await peer.locator('[data-action="offline-prepare"]:not([disabled]):not([aria-disabled="true"])').waitFor();
  const port = new URL(server.url).port;
  await server.stop();
  server = await launch(build, join(workspace, 'different-profile'), port);
  const stalePreparation = peer.waitForResponse(isPreparation);
  await button(peer, 'Подготовить офлайн-набор').click();
  const stale = await stalePreparation;
  assert.equal(stale.request().postDataJSON().profileId, profileId);
  assert.equal(stale.status(), 409);
  assert.equal((await stale.json()).code, 'stale_session');
  assert.equal((await api('cards/offline/prepare')).previousBatchId, null);
  await first.setOffline(false);
  await page.getByText(/набор другого профиля/u).waitFor();
  assert.deepEqual(await events(page, profileId), previousProfileQueue);
  assert.equal((await api('progress/export')).memory.reviews.length, 0);

  await page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase('nihongoai-offline');
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('IndexedDB ещё используется'));
  }));
  await first.setOffline(true);
  await openOffline(page);
  await page.getByText('Офлайн-набор ещё не подготовлен.', { exact: true }).waitFor();
  await page.getByText('Подключитесь к серверу и подготовьте набор карточек.', { exact: true }).waitFor();
  assert.deepEqual(errors, []);
  console.log('Офлайн: перезапуск, потеря подтверждения, конфликт второго браузера, отмена, смена профиля и очистка хранилища.');
} finally {
  await other?.stop();
  if (first) await first.close();
  if (second) await second.close();
  if (server) await server.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
}
