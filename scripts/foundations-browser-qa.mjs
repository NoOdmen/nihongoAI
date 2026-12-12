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
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-foundations-browser-'));
const build = join(workspace, 'release');
const profile = join(workspace, 'profile');
const errors = [];
const posts = [];
let server, browser, page;

const button = name => page.getByRole('button', { name, exact: true });
const heading = name => page.getByRole('heading', { name, exact: true });
const practice = () => page.locator('#foundation-practice');
const textAnswer = () => practice().locator('#foundation-answer-form input[type="text"]');
const answerChoice = name => practice().getByRole('radio', { name, exact: true });

async function get(path) {
  const response = await fetch(server.url + '/api/' + path);
  assert.equal(response.status, 200);
  return response.json();
}

async function submit() {
  await button('Проверить ответ').click();
  await practice().locator('.feedback').waitFor();
}

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  server = await launch(build, profile);
  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true });
  page = await browser.newPage({ viewport: { width: 320, height: 844 } });
  page.on('pageerror', error => errors.push(error.stack ?? error.message));
  const { units } = await get('foundations');
  const [hiragana, katakana, phrases] = units;
  const [first, second, third] = hiragana.exercises;
  await page.goto(server.url + '/#/');
  await button('Я не знаю японский вообще').click();
  await page.getByText('Выбрать другой шаг', { exact: true }).click();
  await page.getByRole('link', { name: 'Начать с каны', exact: true }).click();
  await heading('Кана и первые фразы').waitFor();
  await page.locator('#foundation-units [data-foundation-unit]').nth(2).waitFor();
  assert.equal(await page.locator('#foundation-units [data-foundation-unit]').count(), 3);
  await page.getByRole('link', { name: hiragana.title, exact: true }).click();
  await heading(hiragana.title).waitFor();
  await page.locator('#foundation-examples').getByText('あ', { exact: true }).waitFor();
  await heading(first.prompt).waitFor();
  assert.equal(await practice().locator('.feedback').count(), 0);
  await answerChoice(first.options.find(option => option !== 'あ')).check();
  await submit();
  assert.deepEqual((await get('foundations')).solvedIds, []);
  await button('Дальше').click();
  await heading(second.prompt).waitFor();

  await page.route('**/api/foundations', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    posts.push(route.request().postDataJSON());
    if (posts.length !== 1) return route.continue();
    const saved = await route.fetch();
    assert.equal(saved.status(), 200);
    await route.abort('connectionreset');
  });
  await textAnswer().fill('うえ');
  await button('Проверить ответ').click();
  await button('Повторить отправку').waitFor();
  assert.equal(await textAnswer().inputValue(), 'うえ');
  assert.deepEqual((await get('foundations')).solvedIds, [second.id]);
  await button('Повторить отправку').click();
  await practice().locator('.feedback').waitFor();
  assert.deepEqual(posts[1], posts[0]);
  assert.equal((await get('progress/export')).foundations.attempts.length, 2);
  await button('Дальше').click();
  await heading(third.prompt).waitFor();

  const port = new URL(server.url).port;
  await server.stop();
  server = await launch(build, profile, port);
  await answerChoice('いお').check();
  await button('Проверить ответ').click();
  await page.locator('[data-supplemental-error]').filter({ hasText: 'Занятие изменилось' }).waitFor();
  assert.equal((await get('progress/export')).foundations.attempts.length, 2);
  await page.reload();
  assert.deepEqual((await get('foundations')).solvedIds, [second.id]);
  await heading(first.prompt).waitFor();
  await answerChoice('あ').check();
  await submit();
  await button('Дальше').click();
  await heading(third.prompt).waitFor();
  await answerChoice('いお').check();
  await submit();
  await button('К результату').click();
  await heading('Раздел завершён').waitFor();
  assert.deepEqual((await get('foundations')).solvedIds, [second.id, first.id, third.id]);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);

  await page.goto(server.url + '/#/foundations/' + katakana.id);
  await heading(katakana.title).waitFor();
  await heading(katakana.exercises[0].prompt).waitFor();
  await answerChoice('エ').focus();
  await page.keyboard.press('Space');
  await submit();
  assert.ok((await get('foundations')).solvedIds.includes(katakana.exercises[0].id));
  await page.goto(server.url + '/#/foundations/' + phrases.id);
  await heading(phrases.title).waitFor();
  await answerChoice('こんにちは').check();
  await submit();
  const stored = await get('progress/export');
  assert.equal(stored.attempts.length, 0);
  assert.equal(stored.memory.reviews.length, 0);
  assert.equal(stored.foundations.attempts.length, 6);
  assert.deepEqual(errors, []);
  console.log('Кана и первые фразы проверены на 320 px. После потери подтверждения и перезапуска ответы сохранились без дублей.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
}
