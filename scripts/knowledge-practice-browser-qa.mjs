import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { launch } from './qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const externalPackage = process.env.NIHONGO_PLAYWRIGHT_PATH;
const { chromium } = await import(externalPackage
  ? pathToFileURL(resolve(externalPackage, 'index.mjs')).href : 'playwright-core');
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-library-practice-browser-'));
const build = join(workspace, 'release');
const profile = join(workspace, 'profile');
const displayName = 'Ежедневный маршрут.txt';
const text = '毎朝、駅まで歩きます。';
const question = 'Как рассказчик добирается до станции?';
const options = ['Пешком', 'На автобусе'];
const explanation = '歩きます означает «иду пешком». <b data-practice-probe>Пример</b>';
const errors = [];
const posts = [];
let server, browser, page;

const button = name => page.getByRole('button', { name, exact: true });
const exercise = () => page.locator('#library-exercise-list [data-library-exercise]');
const outcome = () => exercise().locator('.library-exercise-result');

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

function attempts() {
  using database = new DatabaseSync(join(profile, 'knowledge.sqlite'), { readOnly: true });
  return database.prepare('SELECT count(*) AS count FROM knowledge_practice_attempts').get().count;
}

async function openExercises(sourceId) {
  await page.goto(server.url + '/#/library/' + sourceId);
  await page.getByRole('heading', { name: displayName, exact: true }).waitFor();
  await button('Задания по тексту').click();
}

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  const source = join(workspace, displayName);
  await writeFile(source, text + '\n\n' + text, 'utf8');
  const { sourceId } = knowledge('stage', source);
  assert.equal(knowledge('work').sourceId, sourceId);
  approve(sourceId);
  const { fragments } = knowledge('inspect', sourceId);
  assert.equal(fragments.length, 2);
  assert.equal(fragments[0].sha256, fragments[1].sha256);
  server = await launch(build, profile);
  browser = await chromium.launch({
    executablePath: process.env.NIHONGO_BROWSER, headless: true,
  });
  page = await browser.newPage({ viewport: { width: 320, height: 844 } });
  page.on('pageerror', error => errors.push(error.stack ?? error.message));
  await openExercises(sourceId);
  await page.getByText('Для этого материала пока нет заданий.', { exact: true }).waitFor();
  const file = join(workspace, 'exercise.json');
  await writeFile(file, JSON.stringify({
    sourceId, fragmentSha256: fragments[1].sha256, position: fragments[1].position,
    question, options, expected: options[0], explanation,
  }), 'utf8');
  const { exerciseId } = knowledge('exercise-import', file);
  assert.match(exerciseId, /^exercise-[0-9a-f]{64}$/u);
  await page.reload();
  const fragment = index => page.locator('#library-fragments [data-library-fragment]').nth(index);
  const guide = index => fragment(index).locator('[data-library-reading-guide]');
  const recommendation = (index, kind) => guide(index).locator('[data-library-recommendation="' + kind + '"]');
  const recommendedAction = entry => entry.locator('[data-library-recommendation-action]');
  await guide(1).locator('summary').press('Enter');
  const ready = recommendation(1, 'exercise');
  await ready.locator('[data-library-recommendation-reason="ready-exercise"]').waitFor();
  assert.equal(await fragment(0).locator('[data-library-recommendation]').count(), 0);
  assert.equal(attempts(), 0);
  await recommendedAction(ready).press('Enter');
  await exercise().getByRole('heading', { name: question, exact: true }).waitFor();
  const place = exercise().getByRole('link', { name: 'Открыть место', exact: true });
  const placeHref = await place.getAttribute('href');
  const [placePath, placeQuery] = placeHref.split('?');
  assert.equal(placePath, '#/library/' + sourceId);
  const placeParams = new URLSearchParams(placeQuery);
  assert.equal(placeParams.get('offset'), '1');
  assert.deepEqual(JSON.parse(placeParams.get('anchorPosition')), fragments[1].position);
  assert.equal(placeParams.get('reviewRevision'), '1');
  assert.equal(await outcome().count(), 0);
  assert.equal(await page.getByText(explanation, { exact: true }).count(), 0);

  await page.route('**/api/library/exercises', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    posts.push(route.request().postDataJSON());
    if (posts.length !== 1) return route.continue();
    const committed = await route.fetch();
    assert.equal(committed.status(), 200);
    await route.abort('connectionreset');
  });
  const correct = exercise().getByRole('radio', { name: options[0], exact: true });
  const other = exercise().getByRole('radio', { name: options[1], exact: true });
  await correct.check();
  await exercise().getByRole('button', { name: 'Ответить', exact: true }).click();
  const retry = exercise().getByRole('button', { name: 'Повторить отправку', exact: true });
  await retry.waitFor();
  assert.equal(await other.isEnabled(), false);
  assert.equal(attempts(), 1);
  await retry.click();
  await outcome().getByText('Верно', { exact: true }).waitFor();
  await outcome().getByText(explanation, { exact: true }).waitFor();
  await recommendation(0, 'read').waitFor({ state: 'attached' });
  assert.equal(await page.locator('[data-practice-probe]').count(), 0);
  assert.deepEqual(posts[1], posts[0]);
  assert.equal(attempts(), 1);
  await outcome().getByRole('button', { name: 'Пройти ещё раз', exact: true }).click();
  await other.check();
  await exercise().getByRole('button', { name: 'Ответить', exact: true }).click();
  await outcome().getByText('Неверно', { exact: true }).waitFor();
  await recommendation(0, 'review').waitFor({ state: 'attached' });
  assert.notEqual(posts[2].requestId, posts[0].requestId);
  assert.equal(posts[2].answer, options[1]);
  assert.equal(attempts(), 2);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);

  await outcome().getByRole('link', { name: 'Открыть источник', exact: true }).click();
  await page.locator('#library-fragments').getByText('Строка 3', { exact: true }).waitFor();
  assert.equal(new URL(page.url()).hash, placeHref);
  await guide(0).locator('summary').press('Enter');
  const lastError = recommendation(0, 'review');
  await lastError.locator('[data-library-recommendation-reason="previous-error"]').waitFor();
  assert.match(await recommendedAction(lastError).getAttribute('href'), new RegExp('exerciseAttempt=' + posts[2].requestId, 'u'));
  await recommendedAction(lastError).press('Enter');
  await outcome().getByText('Неверно', { exact: true }).waitFor();
  assert.equal(await exercise().locator('[data-library-exercise-form]').count(), 0);
  assert.equal(attempts(), 2);
  await outcome().getByRole('link', { name: 'Открыть источник', exact: true }).click();
  await button('Задания по тексту').click();
  await exercise().getByRole('heading', { name: question, exact: true }).waitFor();
  await correct.check();
  assert.equal(knowledge('quarantine', sourceId).status, 'quarantined');
  await exercise().getByRole('button', { name: 'Ответить', exact: true }).click();
  await page.locator('#library-exercises-error').getByText('Источник или задание сейчас недоступны.', { exact: true }).waitFor();
  assert.equal(await outcome().count(), 0);
  assert.equal(await exercise().count(), 0);
  assert.equal(attempts(), 2);
  approve(sourceId);
  await page.goto(server.url + '/#/library/' + sourceId + '?offset=1');
  await button('Задания по тексту').click();
  await exercise().getByRole('heading', { name: question, exact: true }).waitFor();
  await correct.check();
  await exercise().getByRole('button', { name: 'Ответить', exact: true }).click();
  await outcome().getByText('Верно', { exact: true }).waitFor();
  assert.notEqual(posts.at(-1).version, posts[0].version);
  assert.equal(attempts(), 3);
  await page.goto(server.url + '/#/library/' + sourceId + '?offset=1');
  await guide(0).locator('summary').press('Enter');
  const completed = recommendation(0, 'read');
  await completed.locator('[data-library-recommendation-reason="completed-exercise"]').waitFor();
  await recommendedAction(completed).press('Enter');
  assert.equal(await fragment(0).locator('[data-glossary-text]').evaluate(node => document.activeElement === node), true);
  assert.equal(attempts(), 3);
  assert.deepEqual(errors, []);
  console.log('Задания библиотеки и рекомендации на 320 px: точный фрагмент, новое задание, прошлый разбор, чтение после успеха, отзыв допуска.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
}
