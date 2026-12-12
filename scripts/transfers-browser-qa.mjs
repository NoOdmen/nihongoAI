import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { progressFilename } from '../lib/profile.mjs';
import { submitAttempt } from './qa-attempt.mjs';
import { launch } from './qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const externalPackage = process.env.NIHONGO_PLAYWRIGHT_PATH;
const { chromium } = await import(externalPackage
  ? pathToFileURL(resolve(externalPackage, 'index.mjs')).href : 'playwright-core');
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-transfers-browser-'));
const build = join(workspace, 'release');
const profile = join(workspace, 'profile');
const errors = [];
const posts = [];
let server, browser, page;

const link = name => page.getByRole('link', { name, exact: true });
const button = name => page.getByRole('button', { name, exact: true });
const heading = name => page.getByRole('heading', { name, exact: true });
const practice = () => page.locator('#transfer-practice');
const scheduled = lessonId => page.locator(`#transfer-schedule [data-transfer-lesson="${lessonId}"]`);
const status = (lessonId, state) => page.locator(`#transfer-schedule [data-transfer-lesson="${lessonId}"][data-status="${state}"]`);

async function api(path, method = 'GET', body) {
  const response = await fetch(server.url + '/api/' + path, {
    method,
    ...(body === undefined ? {} : {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  });
  const data = await response.json();
  assert.equal(response.status, 200, `${method} ${path}: ${JSON.stringify(data)}`);
  return data;
}

async function record(exercise, answer = exercise.answers[0]) {
  return submitAttempt(server.url, { exerciseId: exercise.id, mode: 'lesson', answer, requestId: randomUUID() });
}

async function recordRecoveryPractice(block, version, requestId) {
  const { profileId, attemptContext, attemptRevision } = await api('recovery-practice?' + new URLSearchParams({ block: block.id }));
  return api('recovery-practice', 'POST', {
    profileId, version, blockId: block.id, exerciseId: block.exercise.id, answer: block.exercise.answers[0],
    requestId, attemptContext, attemptRevision,
  });
}

async function finishLesson(lesson) {
  for (const exercise of lesson.exercises) {
    assert.equal((await record(exercise)).result.correct, true);
  }
}

function ageLesson(lesson, date) {
  // Move only the first-success timestamps in this temporary profile.
  using database = new DatabaseSync(join(profile, progressFilename));
  const update = database.prepare("UPDATE attempts SET created_at = ? WHERE mode = 'lesson' AND exercise_id = ? AND correct = 1");
  for (const exercise of lesson.exercises) assert.equal(update.run(date, exercise.id).changes, 1);
}

function ageCard(cardId, date) {
  using database = new DatabaseSync(join(profile, progressFilename));
  const update = database.prepare("UPDATE flashcards SET due_at = ?, state_json = json_set(state_json, '$.dueAt', ?) WHERE id = ?");
  assert.equal(update.run(date, date, cardId).changes, 1);
}

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  const course = JSON.parse(await readFile(join(root, 'public', 'course.json'), 'utf8'));
  const [intro, cafe, meeting] = course.lessons;
  server = await launch(build, profile);
  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true });
  page = await browser.newPage({ viewport: { width: 320, height: 844 } });
  page.on('pageerror', error => errors.push(error.stack ?? error.message));

  await page.goto(server.url + '/#/today');
  await heading('Сегодня').waitFor();
  await page.locator('#plan [data-today-primary][href="#/diagnostic"]').waitFor();
  await link('Изменить время занятия').click();
  await button('10 мин').click();
  await page.locator('#plan [data-minutes="10"][aria-pressed="true"]').waitFor();
  assert.equal((await api('study-plan?mode=today')).minutes, 10);

  await finishLesson(intro);
  await finishLesson(cafe);
  for (const [index, wrong] of ['は', 'に', 'を'].entries()) {
    assert.equal((await record(meeting.exercises[index], wrong)).result.correct, false);
  }
  const old = new Date(Date.now() - 80 * 3600000).toISOString();
  ageLesson(intro, old);
  const { cards, profileId, attemptContext } = await api('cards');
  const card = cards.find(item => item.lessonId === intro.id);
  assert.ok(card);
  const identity = { cardId: card.id, revision: card.revision, contentVersion: card.contentVersion, profileId, attemptContext };
  await api('cards/reveal', 'POST', identity);
  await api('cards/review', 'POST', { ...identity, rating: 'good', requestId: randomUUID() });
  ageCard(card.id, old);
  assert.equal((await api('cards')).summary.due, 1);

  await page.goto(server.url + '/#/transfers');
  await status(intro.id, 'due').waitFor();
  await status(cafe.id, 'waiting').locator('time').waitFor();
  await status(meeting.id, 'locked').waitFor();
  await page.goto(server.url + '/#/transfers/' + cafe.id);
  await status(cafe.id, 'waiting').waitFor();
  assert.equal(await practice().count(), 0);
  await page.goto(server.url + '/#/transfers/' + meeting.id);
  await status(meeting.id, 'locked').waitFor();
  assert.equal(await practice().count(), 0);

  ageLesson(cafe, old);
  const due = await api('transfers');
  assert.deepEqual(due.units.map(unit => unit.id), [intro.id, cafe.id]);
  const [scene] = due.units;
  const [question] = scene.exercises;
  const before = await api('progress/export');
  const today = await api('study-plan?mode=today');
  assert.equal(today.minutes, 10);
  assert.equal(today.steps.find(step => step.kind === 'transfers').limit, 1);
  await link('Сегодня').click();
  const primary = page.locator('#plan [data-today-primary]');
  await primary.waitFor();
  assert.equal(await primary.getAttribute('href'), '#/review?errors=3');
  assert.equal(await page.locator('#plan a.primary').count(), 1);
  assert.deepEqual(await page.locator('#plan-steps [data-kind]').evaluateAll(nodes => nodes.map(node => node.dataset.kind)),
    ['errors', 'cards', 'transfers']);
  const nextLesson = page.locator('#today-next-lesson').getByRole('link');
  assert.equal(await nextLesson.getAttribute('href'), '#/lesson/' + meeting.id);
  await link('Карта программы').waitFor();

  await page.goto(server.url + '/#/transfers?limit=1');
  await heading(question.prompt).waitFor();
  await page.locator('#transfer-context').getByRole('heading', { name: scene.title, exact: true }).waitFor();
  await practice().getByText('Задание 1 из 1', { exact: true }).waitFor();
  assert.equal(await practice().locator('.feedback').count(), 0);

  await practice().getByRole('radio', { name: 'です', exact: true }).check();
  await button('Проверить ответ').click();
  await practice().getByText('Есть ошибка', { exact: true }).waitFor();
  assert.deepEqual((await api('transfers')).solvedIds, []);
  await button('К результату').click();
  await button('Повторить оставшиеся').click();
  await heading(question.prompt).waitFor();

  await page.route('**/api/transfers', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    posts.push(route.request().postDataJSON());
    if (posts.length !== 1) return route.continue();
    const saved = await route.fetch();
    assert.equal(saved.status(), 200);
    await route.abort('connectionreset');
  });
  const correct = practice().getByRole('radio', { name: 'ですか', exact: true });
  await correct.focus();
  await page.keyboard.press('Space');
  await button('Проверить ответ').click();
  await button('Повторить отправку').waitFor();
  assert.equal(await correct.isChecked(), true);
  assert.equal(await correct.isEnabled(), false);
  assert.deepEqual((await api('transfers')).solvedIds, [question.id]);
  await button('Повторить отправку').click();
  await practice().getByText('Верно', { exact: true }).waitFor();
  assert.deepEqual(posts[1], posts[0]);
  await button('К результату').click();
  await heading('Проверка пройдена').waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);

  await link('К отложенным проверкам').click();
  await status(intro.id, 'complete').waitFor();
  await status(cafe.id, 'due').waitFor();
  const port = new URL(server.url).port;
  await server.stop();
  server = await launch(build, profile, port);
  await page.reload();
  await status(intro.id, 'complete').waitFor();
  await status(cafe.id, 'due').waitFor();
  await scheduled(meeting.id).waitFor();
  const after = await api('progress/export');
  assert.deepEqual(after.attempts, before.attempts);
  assert.deepEqual(after.memory, before.memory);
  assert.deepEqual(after.preferences, before.preferences);
  assert.deepEqual(after.transfers.attempts.map(item => item.correct), [false, true]);

  for (const exercise of meeting.exercises) await record(exercise);
  const detail = await api('cards/editor?cardId=' + card.id);
  await api('cards/editor', 'POST', { cardId: detail.card.id, revision: detail.card.revision, contentVersion: detail.card.contentVersion,
    profileId: detail.profileId, attemptContext: detail.attemptContext, action: 'pause', requestId: randomUUID() });
  await link('Сегодня').click();
  await page.locator('#plan [data-today-primary][href="#/transfers?limit=1"]').click();
  await heading(due.units[1].exercises[0].prompt).waitFor();
  await page.locator('#transfer-context').getByRole('heading', { name: due.units[1].title, exact: true }).waitFor();

  await page.unroute('**/api/transfers');
  await practice().getByRole('textbox', { name: 'Ваш ответ' }).fill('をください');
  await button('Проверить ответ').press('Enter');
  await practice().getByText('Верно', { exact: true }).waitFor();

  const { version: checkVersion, units: [reference] } = JSON.parse(await readFile(
    join(root, 'knowledge', 'recovery-transfer.json'), 'utf8'));
  const target = reference.topicId;
  const written = JSON.parse(await readFile(join(root, 'knowledge', 'recovery-n5-reference-writing.json'), 'utf8')).blocks[0];
  await page.goto(server.url + '/#/coverage?level=N5&topic=' + target);
  await page.locator(`[data-coverage-topic="${target}"] [data-coverage-skill="writing"]`)
    .getByRole('link', { name: 'Открыть блок восстановления', exact: true }).press('Enter');
  await button('Попробовать').press('Enter');
  await page.getByRole('textbox', { name: 'Ваш ответ' }).fill(written.exercise.answers[1]);
  await button('Проверить ответ').press('Enter');
  const delayed = page.locator('[data-recovery-delayed-check]');
  await delayed.getByText('Письменная проверка откроется через три дня после успешной практики грамматики, чтения и письма по теме.').waitFor();
  for (const skill of ['grammar', 'reading']) {
    const catalog = JSON.parse(await readFile(join(root, 'knowledge', 'recovery-n5-reference-' + skill + '.json'), 'utf8'));
    const [block] = catalog.blocks;
    await recordRecoveryPractice(block, catalog.version, randomUUID());
  }
  await page.reload();
  await delayed.locator('time').waitFor();
  await delayed.getByRole('link', { name: 'Отложенные проверки' }).press('Enter');
  await status(target, 'waiting').locator('time').waitFor();
  assert.equal(await status(target, 'waiting').getByRole('link').count(), 0);
  {
    using database = new DatabaseSync(join(profile, progressFilename));
    const update = database.prepare(`UPDATE recovery_practice_attempts SET created_at = ?
      WHERE block_id LIKE 'practice-n5-reference-%' AND status = 'correct'`);
    assert.equal(update.run(old).changes, 3);
  }
  await link('Сегодня').press('Enter');
  await page.locator('#plan [data-today-primary][href="#/transfers?limit=1"]').press('Enter');
  await heading(reference.exercise.prompt).waitFor();
  await page.locator('#transfer-context').getByRole('heading', { name: reference.title, exact: true }).waitFor();
  assert.equal(await practice().getByText(reference.exercise.answers[0], { exact: true }).count(), 0);

  const pending = [];
  await page.route('**/api/transfers', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    pending.push(route.request().postDataJSON());
    if (pending.length !== 1) return route.continue();
    assert.equal((await route.fetch()).status(), 200);
    await route.abort('connectionreset');
  });
  const alternative = 'あのマフラーの持ち主はどなたですか。';
  await practice().getByRole('textbox', { name: 'Ваш ответ' }).fill(alternative);
  await button('Проверить ответ').press('Enter');
  await button('Повторить отправку').press('Enter');
  await practice().getByText('Ответ сохранён для разбора', { exact: true }).waitFor();
  assert.equal(await practice().locator('.feedback.incorrect').count(), 0);
  assert.deepEqual(pending[0], pending[1]);
  assert.equal(pending[0].checkVersion, checkVersion);
  await page.reload();
  await heading(reference.exercise.prompt).waitFor();
  await page.locator('[data-transfer-review]').getByText(alternative, { exact: true }).waitFor();
  await practice().getByRole('textbox', { name: 'Ваш ответ' }).fill(reference.exercise.answers[1]);
  await button('Проверить ответ').press('Enter');
  await practice().getByText('Самостоятельная проверка пройдена', { exact: true }).waitFor();
  await button('К результату').press('Enter');
  await link('К отложенным проверкам').press('Enter');
  await status(target, 'complete').getByText('Самостоятельная проверка пройдена', { exact: true }).waitFor();
  assert.equal((await api('study-plan?mode=today')).steps.filter(step => step.kind === 'transfers').length, 0);

  const completedTopics = [target];
  const otherTopics = [
    'place', 'means', 'adjective', 'quantity', 'comparison',
    'identity', 'routine', 'journey', 'invitation', 'preference', 'location',
  ];
  for (const suffix of otherTopics) {
    const { version, units: [check] } = JSON.parse(await readFile(
      join(root, 'knowledge', 'recovery-transfer-' + suffix + '.json'), 'utf8'));
    const practiceIds = [];
    for (const skill of ['grammar', 'reading', 'writing']) {
      const catalog = JSON.parse(await readFile(join(root, 'knowledge', 'recovery-n5-' + suffix + '-' + skill + '.json'), 'utf8'));
      const [block] = catalog.blocks;
      const requestId = randomUUID();
      practiceIds.push(requestId);
      await recordRecoveryPractice(block, catalog.version, requestId);
    }
    {
      using database = new DatabaseSync(join(profile, progressFilename));
      const update = database.prepare('UPDATE recovery_practice_attempts SET created_at = ? WHERE request_id = ?');
      for (const id of practiceIds) assert.equal(update.run(old, id).changes, 1);
    }
    await link('Сегодня').press('Enter');
    await page.locator('#plan [data-today-primary][href="#/transfers?limit=1"]').press('Enter');
    await heading(check.exercise.prompt).waitFor();
    const answer = suffix === 'invitation'
      ? '学校で一緒に短い映画を見ませんか？飲み物を買います。'
      : check.exercise.answers[1];
    await practice().getByRole('textbox', { name: 'Ваш ответ' }).fill(answer);
    await button('Проверить ответ').press('Enter');
    await practice().getByText('Самостоятельная проверка пройдена', { exact: true }).waitFor();
    assert.equal(pending.at(-1).checkVersion, version);
    await button('К результату').press('Enter');
    await link('К отложенным проверкам').press('Enter');
    completedTopics.push(check.topicId);
  }
  for (const topic of completedTopics) {
    await status(topic, 'complete').getByText('Самостоятельная проверка пройдена', { exact: true }).waitFor();
  }
  assert.equal((await api('study-plan?mode=today')).steps.filter(step => step.kind === 'transfers').length, 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
  assert.deepEqual(errors, []);
  console.log('Отложенные проверки уроков и 12 тем N5, «Сегодня», очередь разбора и повтор отправки проверены на 320 px.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
}
