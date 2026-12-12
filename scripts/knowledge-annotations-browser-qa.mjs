import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { launch } from './qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const externalPackage = process.env.NIHONGO_PLAYWRIGHT_PATH;
const { chromium } = await import(externalPackage
  ? pathToFileURL(resolve(externalPackage, 'index.mjs')).href : 'playwright-core');
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-annotations-browser-'));
const build = join(workspace, 'release');
const profile = join(workspace, 'profile');
const displayName = 'Локальные заметки.txt';
const firstNote = 'Моя первая заметка.';
const nextNote = '<b data-annotation-fixture="literal">Версия заметки</b>';
const errors = [];
let server, browser;

const button = (parent, name) => parent.getByRole('button', { name, exact: true });
const link = (parent, name) => parent.getByRole('link', { name, exact: true });

function knowledge(...args) {
  return JSON.parse(execFileSync(process.execPath, [
    '--disable-warning=ExperimentalWarning', join(build, 'scripts', 'knowledge.mjs'), ...args,
  ], { cwd: build, encoding: 'utf8', windowsHide: true, timeout: 15_000,
    env: { SystemRoot: process.env.SystemRoot, NIHONGO_DATA_DIR: profile } }));
}

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { cwd: root, stdio: 'inherit' });
  const file = join(workspace, displayName);
  await writeFile(file, 'Первая строка.\n\n二番目の文。');
  const { sourceId } = knowledge('stage', file);
  assert.equal(knowledge('work').report.fragmentCount, 2);
  const { reviewToken } = knowledge('inspect', sourceId);
  assert.equal(knowledge('review', sourceId, reviewToken, 'Авторская фикстура.').status, 'reviewed');

  server = await launch(build, profile);
  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true });
  const page = await browser.newPage({ viewport: { width: 320, height: 800 } });
  page.on('pageerror', error => errors.push(error.message));
  const dialog = page.getByRole('dialog', { name: 'Заметка к фрагменту' });
  const field = dialog.getByLabel('Текст заметки');
  const heading = name => page.getByRole('heading', { name, exact: true });
  const responseForMutation = () => page.waitForResponse(response =>
    new URL(response.url()).pathname === '/api/library/annotations' && response.request().method() === 'POST');
  async function mutate(parent, name) {
    const [response] = await Promise.all([responseForMutation(), button(parent, name).click()]);
    assert.equal(response.status(), 200);
    return response.json();
  }
  async function saveNote(text) {
    await field.fill(text);
    const receipt = await mutate(dialog, 'Сохранить заметку');
    if (await dialog.isVisible()) await button(dialog, 'Закрыть').click();
    await dialog.waitFor({ state: 'hidden' });
    return receipt;
  }

  await page.goto(server.url + '/#/library');
  await link(page, displayName).click();
  const fragment = page.locator('[data-library-fragment]').filter({ hasText: '二番目の文。' });
  const bookmark = await mutate(fragment, 'В закладки');
  const removed = await mutate(fragment, 'Убрать закладку');
  assert.deepEqual(removed, { id: bookmark.id, revision: 2, archived: true });
  await page.reload();
  const restored = await mutate(fragment, 'В закладки');
  assert.deepEqual(restored, { id: bookmark.id, revision: 3, archived: false });
  await button(fragment, 'Заметка').click();
  await dialog.waitFor();
  const created = await saveNote(firstNote);
  assert.equal(created.revision, 1);

  await button(fragment, 'Заметка').click();
  await field.waitFor();
  assert.equal(await field.inputValue(), firstNote);
  const edited = await saveNote(nextNote);
  assert.equal(edited.id, created.id);
  assert.equal(edited.revision, 2);

  await link(page.getByRole('navigation'), 'Библиотека').click();
  await link(page, 'Заметки и закладки').click();
  await heading('Заметки и закладки').waitFor();
  const note = page.locator(`[data-annotation-id="${created.id}"]`);
  const flagged = page.locator(`[data-annotation-id="${bookmark.id}"]`);
  await note.getByText(nextNote, { exact: true }).waitFor();
  await flagged.waitFor();
  assert.equal(await note.locator('[data-annotation-fixture]').count(), 0);
  await link(note, 'Открыть место').click();
  await fragment.waitFor();
  await link(page.getByRole('navigation'), 'Библиотека').click();
  await link(page, 'Заметки и закладки').click();
  await note.waitFor();

  assert.equal(knowledge('quarantine', sourceId).status, 'quarantined');
  await page.reload();
  await note.getByText(nextNote, { exact: true }).waitFor();
  assert.equal(await button(note, 'Открыть место').isDisabled(), true);
  await button(note, 'Редактировать заметку').click();
  await field.waitFor();
  await dialog.getByText('История изменений', { exact: true }).click();
  await dialog.getByText(firstNote, { exact: true }).first().waitFor();
  const archived = await mutate(dialog, 'Архивировать заметку');
  assert.deepEqual(archived, { id: created.id, revision: 3, archived: true });
  if (await dialog.isVisible()) await button(dialog, 'Закрыть').click();
  await dialog.waitFor({ state: 'hidden' });
  await note.waitFor({ state: 'hidden' });
  await page.getByLabel('Показать архивные').check();
  await note.getByText(/В архиве/u).waitFor();
  await button(note, 'Редактировать заметку').click();
  const restoredNote = await mutate(dialog, 'Восстановить заметку');
  assert.deepEqual(restoredNote, { id: created.id, revision: 4, archived: false });

  const pendingText = 'Черновик во время перезапуска.';
  await field.fill(pendingText);
  const { port } = new URL(server.url);
  await server.stop();
  server = await launch(build, profile, port);
  const [stale] = await Promise.all([responseForMutation(), button(dialog, 'Сохранить заметку').click()]);
  assert.equal(stale.status(), 409);
  assert.equal((await stale.json()).code, 'stale_session');
  await button(dialog, 'Обновить версию').click();
  await dialog.getByText('Версия обновлена. Ваш текст остался в поле.', { exact: true }).waitFor();
  assert.equal(await field.inputValue(), pendingText);
  const afterRestart = await mutate(dialog, 'Сохранить заметку');
  assert.deepEqual(afterRestart, { id: created.id, revision: 5, archived: false });

  const annotations = server.url + '/api/library/annotations';
  const { attemptContext, annotation: { kind, fragmentSha256, position } } =
    await page.request.get(annotations + '?id=' + created.id).then(response => response.json());
  const concurrentText = 'Новая версия из второй вкладки.';
  const concurrent = await page.request.post(annotations, { data: {
    action: 'save', sourceId, kind, fragmentSha256, position, attemptContext,
    text: concurrentText, revision: afterRestart.revision, requestId: crypto.randomUUID(),
  } });
  assert.equal(concurrent.status(), 200);
  const [conflict] = await Promise.all([responseForMutation(), button(dialog, 'Архивировать заметку').click()]);
  assert.equal(conflict.status(), 409);
  await button(dialog, 'Обновить версию').click();
  await dialog.getByText('Версия обновлена.', { exact: true }).waitFor();
  assert.equal(await field.inputValue(), concurrentText);

  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
  assert.deepEqual(errors, []);
  console.log('Заметки и закладки: история, отзыв материала и восстановление черновика после смены запуска, 320 px.');
} finally {
  if (browser) await browser.close();
  if (server) await server.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
}
