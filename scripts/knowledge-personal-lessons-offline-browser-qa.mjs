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
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-personal-offline-'));
const build = join(workspace, 'release');
const profile = join(workspace, 'profile');
const endpoint = '/api/library/personal-lessons';
const original = '本文の非公開テスト記号。';
const adaptationText = ' адаптация-синтетический-маркер ';
const exerciseText = ' задача-синтетический-маркер ';
const button = (page, name) => page.getByRole('button', { name, exact: true });
const link = (page, name) => page.getByRole('link', { name, exact: true });
let server, browser, store;
try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  server = await launch(build, profile);
  const { profileId, attemptContext } = await fetch(server.url + endpoint).then(response => response.json());
  store = openKnowledgeStore(join(profile, 'knowledge.sqlite'));
  const bytes = Buffer.from(original);
  const sourceSha256 = createHash('sha256').update(bytes).digest('hex');
  const { sourceId } = store.stage({ format: 'txt', displayName: 'Исходник.txt', bytes, sha256: sourceSha256 });
  assert.equal(store.finish(store.claim(), extractSource('txt', bytes)), true);
  const snapshot = store.inspect(sourceId);
  const { revision: reviewRevision } = store.review({ sourceId, reviewToken: snapshot.reviewToken, evidence: 'Авторская синтетика.' });
  const { sha256: fragmentSha256, position } = snapshot.fragments[0];
  const anchor = { sourceId, fragmentSha256, position };
  assert.equal(store.publishAdaptation({ ...anchor, sourceSha256, reviewRevision, expectedRevision: 0,
    requestId: randomUUID(), author: 'Автор', text: adaptationText.trim(), rights: 'author-owned',
    rightsEvidence: 'Авторская синтетика.', offlineAllowed: true }).status, 'ok');
  const imported = store.importPracticeExercise({ ...anchor, question: exerciseText.trim(), options: ['Да', 'Нет'],
    expected: 'Да', explanation: 'Разбор синтетического задания.' });
  assert.equal(imported.status, 'imported');
  const exerciseResponse = await fetch(server.url + '/api/library/exercises?' + new URLSearchParams({ sourceId })).then(r => r.json());
  const exercise = exerciseResponse.exercises[0];
  const refs = [
    { ...anchor, kind: 'original' },
    { ...anchor, kind: 'adaptation', adaptationRevision: 1,
      adaptationSha256: createHash('sha256').update(adaptationText.trim()).digest('hex') },
    { ...anchor, kind: 'exercise', exerciseId: exercise.id, exerciseVersion: exercise.version },
  ];
  const id = randomUUID();
  const create = { profileId, id, attemptContext, revision: 0, requestId: randomUUID(), title: 'Исторический урок',
    text: 'Мой сохранённый текст.', folder: 'Папка', tags: ['чтение'], references: refs, archived: false };
  const send = async body => fetch(server.url + endpoint, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body) });
  assert.equal((await send(create)).status, 200);
  assert.equal((await send({ ...create, revision: 1, requestId: randomUUID(), title: 'Новый урок',
    text: 'Новый текст.', folder: 'Другая', tags: ['другое'] })).status, 200);
  browser = await chromium.launchPersistentContext(join(workspace, 'browser'), {
    executablePath: process.env.NIHONGO_BROWSER, headless: true, viewport: { width: 320, height: 844 },
  });
  const page = browser.pages()[0];
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const other = await browser.newPage();
  await other.goto(server.url + `/#/library/personal-lessons/${id}?revision=2`);
  await other.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  await other.reload();
  await button(other, 'Сохранить для офлайна').click();
  await other.getByText('Редакция 2 сохранена для офлайна.', { exact: true }).waitFor();
  await page.goto(server.url + `/#/library/personal-lessons/${id}?revision=1`);
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  await page.getByText('Мой сохранённый текст.', { exact: true }).waitFor();
  const readCopy = () => page.evaluate(async ({ profileId, id }) =>
    (await import('/offline-store.js')).loadOfflinePersonalLesson(profileId, id), { profileId, id });
  const initial = await readCopy();
  assert.equal(initial.lesson.revision, 2);
  const replace = async accept => {
    const prompt = page.waitForEvent('dialog');
    const click = button(page, 'Сохранить для офлайна').click();
    const dialog = await prompt;
    const message = dialog.message();
    await (accept ? dialog.accept() : dialog.dismiss());
    await click;
    assert.match(message, /редакция 2.*редакцию 1/u);
  };
  await replace(false);
  await page.getByText('Замена отменена.', { exact: true }).waitFor();
  assert.deepEqual(await readCopy(), initial);
  await button(other, 'Сохранить для офлайна').click();
  for (let retry = 0; retry < 100 && (await readCopy()).savedAt === initial.savedAt; retry++) {
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.notEqual((await readCopy()).savedAt, initial.savedAt);
  assert.equal(await page.evaluate(async ({ profileId, initial }) =>
    (await import('/offline-store.js')).saveOfflinePersonalLesson(profileId,
      { ...initial, savedAt: new Date().toISOString() }, initial), { profileId, initial }), false);
  await other.close();
  await replace(true);
  await page.getByText('Редакция 1 сохранена для офлайна.', { exact: true }).waitFor();
  await page.waitForFunction(async ({ profileId, id }) => Boolean(await (await import('/offline-store.js')).loadOfflinePersonalLesson(profileId, id)), { profileId, id });
  const saved = await page.evaluate(async ({ profileId, id }) => (await import('/offline-store.js')).loadOfflinePersonalLesson(profileId, id), { profileId, id });
  assert.equal(saved.lesson.revision, 1);
  assert.equal(saved.lesson.folder, 'Папка');
  assert.deepEqual(saved.lesson.tags, ['чтение']);
  const removedNewer = await page.evaluate(async ({ profileId, id, savedAt }) =>
    (await import('/offline-store.js')).removeOfflinePersonalLesson(profileId, id, savedAt, 2), { profileId, id, savedAt: saved.savedAt });
  assert.equal(removedNewer, false);
  assert.deepEqual(saved.lesson.references.map(ref => ref.kind), ['original', 'adaptation', 'exercise']);
  assert.ok(saved.lesson.references.every(ref => ref.sourceId === sourceId && ref.fragmentSha256 === fragmentSha256 &&
    JSON.stringify(ref.position) === JSON.stringify(position)));
  for (const secret of [original, adaptationText.trim(), exerciseText.trim()]) assert.equal(JSON.stringify(saved).includes(secret), false);
  assert.equal(JSON.stringify(saved).includes('href'), false);
  await page.goto(server.url + '/#/library/personal-lessons');
  await link(page, 'Сохранённые уроки').click();
  await link(page, 'Исторический урок').waitFor();
  await browser.setOffline(true);
  let forbiddenRequests = 0;
  page.on('request', request => { if (request.method() !== 'GET' || new URL(request.url()).pathname.startsWith('/api/')) forbiddenRequests++; });
  await page.goto(server.url + `/#/library/personal-lessons/offline/${id}`);
  await page.getByText('Мой сохранённый текст.', { exact: true }).waitFor();
  await page.reload();
  await page.getByText('Мой сохранённый текст.', { exact: true }).waitFor();
  assert.equal(await page.getByText('Новый текст.', { exact: true }).count(), 0);
  assert.ok((await page.locator('main').textContent()).includes('Папка'));
  assert.ok((await page.locator('main').textContent()).includes('чтение'));
  assert.ok(!(await page.locator('main').textContent()).includes(original));
  assert.ok(!(await page.locator('main').textContent()).includes(adaptationText.trim()));
  assert.ok(!(await page.locator('main').textContent()).includes(exerciseText.trim()));
  assert.equal(await page.locator('main a[href*="sourceId"]').count(), 0);
  assert.equal(await page.locator('main form').count(), 0);
  assert.equal(forbiddenRequests, 0);
  const secondProfile = 'f'.repeat(32);
  await page.evaluate(async marker => (await import('/offline-store.js')).rememberOfflineLibraryProfile(marker), secondProfile);
  await page.reload();
  await page.getByText('Эта копия урока не сохранена в браузере.', { exact: true }).waitFor();
  assert.equal(await page.getByText('Мой сохранённый текст.', { exact: true }).count(), 0);
  await page.evaluate(async marker => (await import('/offline-store.js')).rememberOfflineLibraryProfile(marker), profileId);
  await page.reload();
  await page.getByText('Мой сохранённый текст.', { exact: true }).waitFor();
  await button(page, 'Удалить копию').click();
  await page.getByText('Копия удалена из браузера.', { exact: true }).waitFor();
  assert.equal(await page.evaluate(async ({ profileId, id }) => (await import('/offline-store.js')).loadOfflinePersonalLesson(profileId, id), { profileId, id }), null);
  await browser.setOffline(false);
  assert.equal((await fetch(server.url + endpoint + '?' + new URLSearchParams({ id })).then(response => response.json())).lesson.revision, 2);
  await page.goto(server.url + `/#/library/personal-lessons/${id}?revision=1`);
  await page.getByText('Мой сохранённый текст.', { exact: true }).waitFor();
  await button(page, 'Сохранить для офлайна').click();
  await page.waitForFunction(async ({ profileId, id }) => Boolean(await (await import('/offline-store.js')).loadOfflinePersonalLesson(profileId, id)), { profileId, id });
  await page.route('**/api/session', route => route.fulfill({ status: 403, contentType: 'application/json', body: '{"error":"Доступ запрещён."}' }));
  await page.goto(server.url + `/#/library/personal-lessons/offline/${id}`);
  await page.getByText('Сервер не подтвердил доступ к локальному профилю.', { exact: true }).waitFor();
  assert.equal(await page.getByText('Мой сохранённый текст.', { exact: true }).count(), 0);
  assert.equal(await page.evaluate(async () => (await import('/offline-store.js')).loadOfflineLibraryProfile()), null);
  await browser.setOffline(true);
  await page.reload();
  await page.getByText('Войдите в локальный профиль, чтобы открыть сохранённые уроки.', { exact: true }).waitFor();
  assert.equal(await page.getByText('Мой сохранённый текст.', { exact: true }).count(), 0);
  assert.deepEqual(errors, []);
  console.log('Личные уроки офлайн: выбранная редакция, изоляция профилей, удаление и отказ доступа.');
} finally {
  store?.close();
  if (browser) await browser.close();
  if (server) await server.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
}
