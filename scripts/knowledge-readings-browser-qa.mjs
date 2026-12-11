import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { extractSource } from '../lib/knowledge-extract.mjs';
import { openKnowledgeStore } from '../lib/knowledge-store.mjs';
import { launch } from './qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const external = process.env.NIHONGO_PLAYWRIGHT_PATH;
const { chromium } = await import(external ? pathToFileURL(resolve(external, 'index.mjs')).href : 'playwright-core');
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-readings-browser-'));
const build = join(workspace, 'release');
const profile = join(workspace, 'profile');
const digest = value => createHash('sha256').update(value).digest('hex');
const button = (page, name) => page.getByRole('button', { name, exact: true });
const link = (page, name) => page.getByRole('link', { name, exact: true });
let server, browser, store;
try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  server = await launch(build, profile);
  const { profileId } = await fetch(server.url + '/api/session').then(response => response.json());
  store = openKnowledgeStore(join(profile, 'knowledge.sqlite'));
  const text = '😀猫が庭にいます。';
  const bytes = Buffer.from(`${text}\n\n${text}`);
  const sourceSha256 = digest(bytes);
  const { sourceId } = store.stage({ format: 'txt', displayName: 'Чтение.txt', bytes, sha256: sourceSha256 });
  assert.equal(store.finish(store.claim(), extractSource('txt', bytes)), true);
  const inspected = store.inspect(sourceId);
  const review = store.review({ sourceId, reviewToken: inspected.reviewToken, evidence: 'Авторская синтетика.' });
  const fragment = inspected.fragments[1];
  const anchor = { sourceId, sourceSha256, reviewRevision: review.revision, fragmentSha256: fragment.sha256, position: fragment.position };
  const original = { ...anchor, edition: 'original', expectedRevision: 0, requestId: randomUUID(), evidence: 'Сверено автором.',
    spans: [{ start: 2, end: 3, reading: 'ねこ' }] };
  assert.equal(store.publishReadings(original).status, 'ok');
  const adaptationText = '😀犬が庭にいます。';
  assert.equal(store.publishAdaptation({ ...anchor, expectedRevision: 0, requestId: randomUUID(), author: 'Автор',
    text: adaptationText, rights: 'author-owned', rightsEvidence: 'Авторская адаптация.', offlineAllowed: true }).status, 'ok');
  assert.equal(store.publishReadings({ ...anchor, edition: 'adaptation', adaptationRevision: 1,
    adaptationSha256: digest(adaptationText), expectedRevision: 0, requestId: randomUUID(), evidence: 'Сверено автором.',
    spans: [{ start: 2, end: 3, reading: 'いぬ' }] }).status, 'ok');
  browser = await chromium.launchPersistentContext(join(workspace, 'browser'), {
    executablePath: process.env.NIHONGO_BROWSER, headless: true, viewport: { width: 390, height: 844 },
  });
  const page = browser.pages()[0];
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(server.url + '/#/library');
  try { await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), null, { timeout: 10000 }); }
  catch (error) { throw new Error(`Service worker не запущен: ${errors.join('; ')}`, { cause: error }); }
  await link(page, 'Чтение.txt').click();
  const rows = page.locator('#library-fragments [data-library-fragment]');
  const second = rows.nth(1);
  const mode = page.getByLabel('Фуригана', { exact: true });
  await mode.selectOption('always');
  await second.locator('ruby rt').getByText('ねこ', { exact: true }).waitFor();
  assert.equal(await rows.first().locator('ruby').count(), 0);
  await page.route('**/api/reading/preferences', async route => {
    const response = await route.fetch();
    const data = await response.json();
    await route.fulfill({ response, json: { ...data, knownWords: [{ text: '猫', reading: 'ねこ' }] } });
  });
  await mode.selectOption('unfamiliar');
  await second.locator('ruby').waitFor({ state: 'detached' });
  await page.unroute('**/api/reading/preferences');
  await mode.selectOption('on-demand');
  await second.locator('ruby').waitFor({ state: 'detached' });
  const reveal = button(second, 'Фуригана');
  await reveal.focus();
  await page.keyboard.press('Enter');
  assert.equal(await reveal.getAttribute('aria-pressed'), 'true');
  await second.locator('ruby rt').getByText('ねこ', { exact: true }).waitFor();
  const selectWord = element => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  };
  await second.locator('ruby').evaluate(selectWord);
  const copied = await page.evaluate(() => {
    const clipboardData = new DataTransfer();
    document.dispatchEvent(new ClipboardEvent('copy', { clipboardData, bubbles: true, cancelable: true }));
    return clipboardData.getData('text/plain');
  });
  assert.equal(copied, '猫');
  await button(second, 'Словарь').click();
  const dialog = page.getByRole('dialog', { name: 'Словарь' });
  assert.equal(await dialog.getByLabel('Слово или форма').inputValue(), '猫');
  await button(dialog, 'Закрыть').click();
  await second.locator('ruby').evaluate(selectWord);
  await button(second, 'В карточку').click();
  const editor = page.locator('#card-editor-form');
  await editor.waitFor();
  assert.equal(await editor.getByLabel('Вопрос', { exact: true }).inputValue(), '猫');
  await button(editor, 'Отмена').click();
  await page.goto(server.url + '/#/library');
  await link(page, 'Чтение.txt').click();
  await mode.selectOption('always');
  await button(second, 'Адаптация').click();
  await second.locator('ruby rt').getByText('いぬ', { exact: true }).waitFor();
  assert.equal(await second.locator('ruby rt').getByText('ねこ', { exact: true }).count(), 0);
  await button(page, 'Сохранить для чтения без сети').click();
  await page.getByText('Копия сохранена для чтения без сети.', { exact: true }).waitFor();
  await page.waitForFunction(async ({ profileId, sourceId }) => Boolean((await (await import('/offline-store.js')).loadOfflineDocument(profileId, sourceId))?.fragments?.[1]?.readings), { profileId, sourceId });
  await browser.setOffline(true);
  await page.goto(server.url + '/#/library/offline');
  try { await link(page, 'Чтение.txt').click({ timeout: 5000 }); }
  catch (error) { throw new Error(`Офлайн-список: ${(await page.locator('main').textContent()).trim()}`, { cause: error }); }
  await page.reload();
  const offlineRows = page.locator('#offline-library-fragments [data-library-fragment]');
  const offlineSecond = offlineRows.nth(1);
  await page.getByLabel('Фуригана в сохранённой копии', { exact: true }).selectOption('always');
  await offlineSecond.locator('ruby rt').getByText('ねこ', { exact: true }).waitFor();
  await button(offlineSecond, 'Адаптация').click();
  await offlineSecond.locator('ruby rt').getByText('いぬ', { exact: true }).waitFor();
  assert.equal(store.revokeReadings({ ...original, expectedRevision: 1, requestId: randomUUID() }).status, 'ok');
  await browser.setOffline(false);
  await page.goto(server.url + '/#/library/offline');
  await page.waitForFunction(async ({ profileId, sourceId }) => {
    const copy = await (await import('/offline-store.js')).loadOfflineDocument(profileId, sourceId);
    return copy && !copy.fragments[1].readings && !copy.fragments[1].adaptation?.readings;
  }, { profileId, sourceId });
  assert.deepEqual(errors, []);
  console.log('Чтения: режимы, клавиатура, словарь и карточка, оригинал/адаптация, офлайн и отзыв.');
} finally {
  store?.close();
  if (browser) await browser.close();
  if (server) await server.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
}
