import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { launch } from './qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const externalPackage = process.env.NIHONGO_PLAYWRIGHT_PATH;
const { chromium } = await import(externalPackage
  ? pathToFileURL(resolve(externalPackage, 'index.mjs')).href : 'playwright-core');
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-library-offline-browser-'));
const build = join(workspace, 'release');
const profile = join(workspace, 'profile');
const width = 320;
const listRoute = '/#/library/offline';
const reviewedName = 'Чтение без сети 日本語.txt';
const auxiliaryName = 'Второй проверенный документ.txt';
const quarantinedName = 'Карантинный материал.txt';
const literalTag = '<b data-offline-probe="synthetic">最初の文。</b>';
const adaptedText = '<i data-offline-adaptation="synthetic">やさしい日本語の例。</i>';
const paragraphs = [literalTag, ...Array.from({ length: 33 }, (_, index) => `仮名 — абзац ${index + 2}.`)];
const errors = [];
let server, browser, page;

const heading = name => page.getByRole('heading', { name, exact: true });
const button = name => page.getByRole('button', { name, exact: true });
const link = name => page.getByRole('link', { name, exact: true });
const reader = () => page.locator('#offline-library-fragments');
const savedList = () => page.locator('#offline-library-sources [data-offline-source]');

function knowledge(...args) {
  const stdout = execFileSync(process.execPath, [
    '--disable-warning=ExperimentalWarning', join(build, 'scripts', 'knowledge.mjs'), ...args,
  ], {
    cwd: build, encoding: 'utf8', windowsHide: true, timeout: 15_000,
    env: { SystemRoot: process.env.SystemRoot, NIHONGO_DATA_DIR: profile },
  });
  return JSON.parse(stdout);
}

function approve(sourceId) {
  const { reviewToken } = knowledge('inspect', sourceId);
  assert.equal(knowledge('review', sourceId, reviewToken, 'Авторский синтетический текст').status, 'reviewed');
}

async function stage(displayName, contents, reviewed = true) {
  const filename = join(workspace, displayName);
  await writeFile(filename, contents, 'utf8');
  const { sourceId } = knowledge('stage', filename);
  assert.equal(knowledge('work').sourceId, sourceId);
  if (reviewed) approve(sourceId);
  return sourceId;
}

async function writeAdaptation(action, input) {
  const file = join(workspace, action + '.json');
  await writeFile(file, JSON.stringify(input), 'utf8');
  return knowledge('adaptation-' + action, file);
}

async function beginBrowser() {
  browser = await chromium.launchPersistentContext(join(workspace, 'browser'), {
    executablePath: process.env.NIHONGO_BROWSER, headless: true, viewport: { width, height: 844 },
  });
  page = browser.pages()[0];
  page.on('pageerror', error => errors.push(error.stack ?? error.message));
}

async function seedExistingCardStore() {
  const fixture = server.url + '/__legacy_browser_fixture';
  await page.route(fixture, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Fixture</title>' }));
  await page.goto(fixture);
  await page.evaluate(() => new Promise((resolveOpen, rejectOpen) => {
    const request = indexedDB.open('nihongoai-offline', 1);
    request.onerror = () => rejectOpen(request.error);
    request.onupgradeneeded = () => {
      const database = request.result;
      const metadata = database.createObjectStore('metadata');
      metadata.put('legacy-cards', 'latestProfile');
      metadata.put(1, 'lastSequence');
      const packs = database.createObjectStore('packs', { keyPath: 'profileId' });
      const preparedAt = '2026-01-01T00:00:00.000Z';
      packs.put({ profileId: 'legacy-cards', batchId: 'legacy-batch', formatVersion: 1, preparedAt, cards: [] });
      const outbox = database.createObjectStore('outbox', { keyPath: ['profileId', 'cardId'] });
      outbox.createIndex('bySequence', ['profileId', 'sequence'], { unique: true });
      outbox.createIndex('byRequest', ['profileId', 'requestId'], { unique: true });
      outbox.put({
        profileId: 'legacy-cards', cardId: 'legacy-card', requestId: 'legacy-request', batchId: 'legacy-batch',
        revision: 1, contentVersion: 1, rating: 'good', reviewedAt: preparedAt, status: 'pending', sequence: 1,
      });
      const receipts = database.createObjectStore('receipts', { keyPath: ['profileId', 'requestId'] });
      receipts.createIndex('byVersion', ['profileId', 'cardId', 'revision', 'contentVersion']);
      receipts.put({
        profileId: 'legacy-cards', requestId: 'legacy-accepted', cardId: 'old-card', revision: 1, contentVersion: 1,
      });
    };
    request.onsuccess = () => {
      request.result.close();
      resolveOpen();
    };
  }));
  await page.unroute(fixture);
}

async function verifyExistingCardStore() {
  const legacy = await page.evaluate(async () => {
    const store = await import('/offline-store.js');
    const pack = await store.loadOfflinePack();
    const events = await store.listOfflineEvents('legacy-cards');
    const receipt = await new Promise((resolveReceipt, rejectReceipt) => {
      const open = indexedDB.open('nihongoai-offline');
      open.onerror = () => rejectReceipt(open.error);
      open.onsuccess = () => {
        const database = open.result;
        const read = database.transaction('receipts').objectStore('receipts').index('byVersion')
          .get(['legacy-cards', 'old-card', 1, 1]);
        read.onerror = () => rejectReceipt(read.error);
        read.onsuccess = () => resolveReceipt(read.result);
        database.close();
      };
    });
    return [pack.batchId, events[0].requestId, receipt.requestId];
  });
  assert.deepEqual(legacy, ['legacy-batch', 'legacy-request', 'legacy-accepted']);
}

async function profileId() {
  return fetch(server.url + '/api/session').then(response => response.json()).then(session => session.profileId);
}

async function openLibrary() {
  await page.goto(server.url + '/#/library');
  await heading('Библиотека').waitFor();
}

async function saveCopy(name, sourceId) {
  await openLibrary();
  await link(name).click();
  await heading(name).waitFor();
  const [response] = await Promise.all([
    page.waitForResponse(item => {
      const { pathname, searchParams } = new URL(item.url());
      return pathname === '/api/library/offline' && searchParams.get('sourceId') === sourceId &&
        !searchParams.has('version');
    }),
    button('Сохранить для чтения без сети').click(),
  ]);
  assert.equal(response.status(), 200);
  const copy = await response.json();
  await page.waitForFunction(async ({ profileId, source, version }) => {
    const store = await import('/offline-store.js');
    return (await store.loadOfflineDocument(profileId, source.id))?.version === version;
  }, { profileId: copy.profileId, source: copy.source, version: copy.version });
  return copy;
}

async function savedDocuments(id) {
  return page.evaluate(async profileId => (await import('/offline-store.js')).listOfflineDocuments(profileId), id);
}

async function rememberIs(expected) {
  await page.waitForFunction(async profileId => (await (await import('/offline-store.js')).loadOfflineLibraryProfile()) ===
    profileId, expected);
}

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  const sourceId = await stage(reviewedName, paragraphs.join('\n\n'));
  const auxiliaryId = await stage(auxiliaryName, '別の資料 — отдельно сохранённый текст.');
  await stage(quarantinedName, '秘密 — этот текст ожидает сверки.', false);
  const { sha256: sourceSha256, fragments } = knowledge('inspect', sourceId);
  const [{ sha256: fragmentSha256, position }] = fragments;
  const anchor = { sourceId, sourceSha256, reviewRevision: 1, position, fragmentSha256 };
  assert.equal((await writeAdaptation('publish', { ...anchor, expectedRevision: 0, requestId: randomUUID(),
    author: 'Автор синтетического текста', text: adaptedText, rights: 'author-owned',
    rightsEvidence: 'Авторская адаптация для проверки локального хранения.', offlineAllowed: true,
  })).revision, 1);
  server = await launch(build, profile);
  const firstProfileId = await profileId();
  await beginBrowser();
  await seedExistingCardStore();
  await openLibrary();
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  await rememberIs(firstProfileId);
  await verifyExistingCardStore();
  assert.equal(await link(quarantinedName).count(), 0);
  await link('Сохранённые материалы').click();
  await heading('Сохранённые материалы').waitFor();
  await page.getByText('Сохранённых материалов пока нет.', { exact: true }).waitFor();
  assert.deepEqual(await savedDocuments(firstProfileId), []);

  const initial = await saveCopy(reviewedName, sourceId);
  const auxiliaryCopy = await saveCopy(auxiliaryName, auxiliaryId);
  assert.equal(initial.fragments.length, 34);
  assert.match(initial.version, /^[a-f0-9]{64}\.[a-f0-9]{64}$/u);
  assert.match(auxiliaryCopy.version, /^[a-f0-9]{64}$/u);
  assert.equal(initial.fragments[0].adaptation.text, adaptedText);
  const metadata = await savedDocuments(firstProfileId);
  assert.equal(metadata.length, 2);
  assert.ok(metadata.every(record => !Object.hasOwn(record, 'fragments')));
  const cachePaths = await page.evaluate(async () => {
    const shell = (await caches.keys()).find(key => key.startsWith('nihongoai-shell-'));
    return (await (await caches.open(shell)).keys()).map(request => new URL(request.url).pathname).sort();
  });
  assert.deepEqual(cachePaths, ['/', '/answer-assessment.js', '/answer-draft.js', '/answer-timer.js', '/app.js', '/card-collection-view.js', '/card-format.js',
    '/lesson-preparation.js', '/lesson-pronunciation.js', '/lesson-route.js', '/lesson-sound.js', '/library-reading-guide.js', '/mark.svg', '/offline-store.js', '/particle-practice.js', '/personal-lessons.js', '/phonetics.js', '/practice-topics.js', '/recovery-audio.js', '/recovery-practice.js',
    '/recovery.js', '/sensei-cafe.js', '/sensei-conversation.js', '/sensei-listening.js', '/sensei-repair.js', '/sensei-session.js',
    '/sensei-stream-capture.js', '/sensei-stream-worklet.js', '/sensei-stream.js', '/sensei-voice-controls.js', '/sensei-voice.js',
    '/sensei-workspace.js', '/speech-observations.js', '/study-focus.js', '/style.css', '/tutor-hybrid.js', '/wishes.js']);

  await browser.close();
  await beginBrowser();
  await browser.setOffline(true);
  await page.goto(server.url + '/#/offline');
  await heading('Офлайн-повторение').waitFor();
  await link('Сохранённые материалы').click();
  await heading('Сохранённые материалы').waitFor();
  await link(reviewedName).click();
  await heading(reviewedName).waitFor();
  await reader().getByText(literalTag, { exact: true }).waitFor();
  await reader().getByText('Строка 1', { exact: true }).waitFor();
  assert.equal(await page.locator('[data-offline-probe]').count(), 0);
  await button('Адаптация').press('Enter');
  await reader().getByText(adaptedText, { exact: true }).waitFor();
  assert.equal(await button('Оригинал').evaluate(node => document.activeElement === node), true);
  assert.equal(await page.locator('[data-offline-adaptation]').count(), 0);
  assert.equal((await writeAdaptation('revoke', { ...anchor, expectedRevision: 1, requestId: randomUUID() })).revoked, true);
  const [fallbackResponse] = await Promise.all([
    page.waitForResponse(item => {
      const { pathname, searchParams } = new URL(item.url());
      return pathname === '/api/library/offline' && searchParams.get('sourceId') === sourceId &&
        searchParams.get('version') === initial.version;
    }),
    browser.setOffline(false),
  ]);
  assert.equal(fallbackResponse.status(), 200);
  const fallback = await fallbackResponse.json();
  assert.equal(fallback.replacedVersion, initial.version);
  assert.equal(fallback.version, initial.version.split('.')[0]);
  await page.getByText('Адаптация больше недоступна. Сохранён оригинал.', { exact: true }).waitFor();
  await reader().getByText(literalTag, { exact: true }).waitFor();
  assert.equal(await button('Адаптация').count(), 0);
  const preserved = await page.evaluate(async ({ profileId, source }) =>
    (await import('/offline-store.js')).loadOfflineDocument(profileId, source.id), initial);
  assert.equal(preserved.savedAt, initial.savedAt);
  assert.equal(preserved.version, fallback.version);
  assert.deepEqual(preserved.fragments, initial.fragments.map(({ adaptation, ...original }) => original));
  await browser.setOffline(true);
  await reader().getByText(literalTag, { exact: true }).waitFor();
  await button('Следующие фрагменты').click();
  await reader().getByText(paragraphs.at(-1), { exact: true }).waitFor();
  await reader().getByText('Строка 67', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);

  assert.equal(knowledge('quarantine', sourceId).status, 'quarantined');
  assert.equal(knowledge('quarantine', auxiliaryId).status, 'quarantined');
  approve(auxiliaryId);
  await reader().getByText(paragraphs.at(-1), { exact: true }).waitFor();
  await browser.setOffline(false);
  await heading('Копия недоступна').waitFor();
  assert.equal(await reader().getByText(paragraphs.at(-1), { exact: true }).count(), 0);
  await page.goto(server.url + listRoute);
  await page.getByText('Сохранённых материалов пока нет.', { exact: true }).waitFor();
  assert.equal(await savedList().count(), 0);
  assert.deepEqual(await savedDocuments(firstProfileId), []);

  approve(sourceId);
  const replacement = await saveCopy(reviewedName, sourceId);
  assert.notEqual(replacement.version, initial.version);
  const afterLateResponses = await page.evaluate(async oldCopy => {
    const store = await import('/offline-store.js');
    const { profileId, source, version } = oldCopy;
    await store.saveOfflineDocument(oldCopy);
    const removed = await store.removeOfflineDocument(profileId, source.id, version);
    const current = await store.loadOfflineDocument(profileId, source.id);
    return { removed, version: current?.version };
  }, initial);
  assert.deepEqual(afterLateResponses, { removed: false, version: replacement.version });

  const port = new URL(server.url).port;
  await server.stop();
  server = await launch(build, join(workspace, 'another-profile'), port);
  const secondProfileId = await profileId();
  assert.notEqual(secondProfileId, firstProfileId);
  await page.goto(server.url + listRoute);
  await rememberIs(secondProfileId);
  await page.getByText('Сохранённых материалов пока нет.', { exact: true }).waitFor();
  assert.equal((await savedDocuments(firstProfileId)).length, 1);
  await browser.setOffline(true);
  await page.goto(server.url + listRoute + '/' + sourceId);
  await heading('Копия недоступна').waitFor();
  assert.equal(await reader().getByText(literalTag, { exact: true }).count(), 0);

  await server.stop();
  server = await launch(build, profile, port);
  assert.equal(await profileId(), firstProfileId);
  await browser.setOffline(false);
  await page.reload();
  await rememberIs(firstProfileId);
  await heading(reviewedName).waitFor();
  await reader().getByText(literalTag, { exact: true }).waitFor();
  await server.stop();
  await page.reload();
  assert.equal(await page.evaluate(() => navigator.onLine), true);
  await heading(reviewedName).waitFor();
  await reader().getByText(literalTag, { exact: true }).waitFor();
  server = await launch(build, profile, port);
  await page.route('**/api/session', route => route.fulfill({ status: 403, contentType: 'application/json', body: 'null' }));
  await page.reload();
  await rememberIs(null);
  await browser.setOffline(true);
  await page.reload();
  await heading('Копия недоступна').waitFor();
  assert.equal(await reader().getByText(literalTag, { exact: true }).count(), 0);
  await page.unroute('**/api/session');
  await browser.setOffline(false);
  await page.reload();
  await rememberIs(firstProfileId);
  await heading(reviewedName).waitFor();
  await reader().getByText(literalTag, { exact: true }).waitFor();
  await browser.setOffline(true);
  await button('Удалить копию').click();
  await heading('Сохранённые материалы').waitFor();
  await page.getByText('Сохранённых материалов пока нет.', { exact: true }).waitFor();
  assert.deepEqual(await savedDocuments(firstProfileId), []);
  assert.deepEqual(errors, []);
  console.log('Офлайн-библиотека проверена после перезапуска, отзыва допуска и смены профиля.');
} catch (error) {
  if (page && !page.isClosed()) {
    const body = await page.locator('#content').innerText({ timeout: 1000 }).catch(() => '');
    console.error(new URL(page.url()).hash, body.slice(0, 1000), errors);
  }
  throw error;
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
}
