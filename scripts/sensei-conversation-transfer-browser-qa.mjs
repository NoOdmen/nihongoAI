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
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-sensei-transfer-'));
const build = join(workspace, 'release');
const profile = join(workspace, 'profile');
const errors = [];
const requests = [];
const title = 'Заказ в киоске';
const prompt = 'Попроси по-японски две чашки горячего чёрного чая.';
const unknown = '今日は雨です。';
const wrong = '温かい紅茶を一杯お願いします。';
const correct = '温かい紅茶を二杯お願いします。';
let server, browser, page;
let lostConfirmation = false;

const button = name => page.getByRole('button', { name, exact: true });
const link = name => page.getByRole('link', { name, exact: true });
const heading = name => page.getByRole('heading', { name, exact: true });
const practice = () => page.locator('#transfer-practice');
const row = id => page.locator('#transfer-schedule').locator('[data-transfer-lesson="' + id + '"]');

async function api(segment, body) {
  const response = await fetch(server.url + '/api/' + segment, body === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const result = await response.json();
  assert.equal(response.status, 200, result.error ?? segment);
  return result;
}

async function press(control) {
  await control.waitFor();
  await control.focus();
  await page.keyboard.press('Enter');
}

async function conversationAnswer(text) {
  await page.locator('#sensei-conversation-answer').fill(text);
  await press(button('Отправить ответ'));
}

async function transferAnswer(text) {
  await practice().getByRole('textbox').fill(text);
  await press(button('Проверить ответ'));
}

async function transferAttempts(sessionId) {
  const exported = await api('progress/export');
  return (exported.senseiConversation?.practiceAttempts ?? []).filter(attempt =>
    attempt.sessionId === sessionId && attempt.itemId === 'sensei-transfer-drink');
}

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  server = await launch(build, profile);
  const course = JSON.parse(await readFile(join(root, 'public', 'course.json'), 'utf8'));
  const introduction = course.lessons.find(lesson => lesson.id === 'introductions');
  for (const exercise of introduction.exercises) {
    const saved = await submitAttempt(server.url, { exerciseId: exercise.id, mode: 'lesson',
      answer: exercise.answers[0], requestId: randomUUID() });
    assert.equal(saved.result.correct, true);
  }

  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true });
  page = await browser.newPage({ viewport: { width: 320, height: 844 } });
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(server.url + '/#/lesson/cafe-order?conversation=1');
  await press(button('Начать разговор'));
  await page.getByText('Шаг 1 из 3', { exact: true }).waitFor();
  await conversationAnswer('ホットティーをください。');
  await page.getByText('Попробуйте ещё раз', { exact: true }).waitFor();
  await conversationAnswer('アイスティーをください。');
  await page.getByText('Шаг 2 из 3', { exact: true }).waitFor();
  await conversationAnswer('持ち帰りでお願いします。');
  await page.getByText('Шаг 3 из 3', { exact: true }).waitFor();
  await conversationAnswer('砂糖はいりません。');
  await heading('Разговор завершён').waitFor();
  const completed = await api('sensei-conversation');
  assert.equal(completed.session.status, 'completed');
  const id = 'sensei-transfer-drink-' + completed.session.id;
  const before = await api('transfers');
  const waiting = before.schedule.find(item => item.lessonId === id);
  const ordinary = before.schedule.find(item => item.lessonId === introduction.id);
  assert.equal(waiting?.status, 'waiting');
  assert.equal(waiting.exerciseId, id);
  assert.equal(waiting.title, title);
  assert.ok(Date.parse(waiting.dueAt) > Date.now());
  assert.equal(ordinary?.status, 'waiting');
  assert.equal(before.units.some(unit => unit.id === id), false);

  await press(page.locator('[data-conversation-report]').getByRole('link', { name: 'Отложенные проверки', exact: true }));
  await row(id).waitFor();
  assert.equal(await row(id).getAttribute('data-status'), 'waiting');
  await row(id).getByText(/Откроется/u).waitFor();
  assert.equal(await row(id).getByRole('link').count(), 0);

  const port = new URL(server.url).port;
  await server.stop();
  {
    // Change only the selected completed conversation in the disposable SQLite profile.
    using database = new DatabaseSync(join(profile, progressFilename));
    const update = database.prepare("UPDATE sensei_conversation_sessions SET completed_at = ? WHERE id = ? AND content_version = ? AND status = 'completed'");
    const old = new Date(Date.now() - 80 * 3600000).toISOString();
    assert.equal(update.run(old, completed.session.id, completed.scene.version).changes, 1);
  }
  server = await launch(build, profile, port);
  const due = await api('transfers');
  assert.deepEqual(due.schedule.find(item => item.lessonId === introduction.id), ordinary);
  assert.equal(due.schedule.find(item => item.lessonId === id)?.status, 'due');
  const exercise = due.units.find(unit => unit.id === id)?.exercises[0];
  assert.deepEqual({ id: exercise?.id, kind: exercise?.kind, prompt: exercise?.prompt, ja: exercise?.ja }, { id, kind: 'input', prompt, ja: '' });
  assert.equal(Object.hasOwn(exercise, 'answers'), false);

  await page.reload();
  await press(link('Сегодня'));
  await heading('Сегодня').waitFor();
  await page.getByText(/^Отложенных проверок доступно 1\./u).waitFor();
  await press(link('Все отложенные проверки'));
  await heading('Отложенные проверки').waitFor();
  await row(id).waitFor();
  assert.equal(await row(id).getAttribute('data-status'), 'due');
  assert.equal(await row(introduction.id).getAttribute('data-status'), 'waiting');
  await press(row(id).getByRole('link', { name: title, exact: true }));
  await heading(prompt).waitFor();

  const progressBefore = await api('progress/export');
  await page.route('**/api/transfers', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    const input = route.request().postDataJSON();
    const response = await route.fetch();
    assert.equal(response.status(), input.answer === unknown ? 400 : 200);
    requests.push(input);
    if (input.answer === correct && !lostConfirmation) {
      lostConfirmation = true;
      return route.abort('connectionreset');
    }
    await route.fulfill({ response });
  });

  await transferAnswer(unknown);
  await page.waitForFunction(() => document.querySelector('#transfer-practice #form-error')?.textContent.trim());
  assert.equal(await practice().getByRole('textbox').inputValue(), unknown);
  assert.equal(await practice().getByRole('textbox').isEditable(), true);
  assert.equal((await transferAttempts(completed.session.id)).length, 0);

  await transferAnswer(wrong);
  await practice().getByText('Есть ошибка', { exact: true }).waitFor();
  assert.equal(await practice().getByText(/Правильный ответ/u).count(), 0);
  assert.equal(await practice().getByText(correct, { exact: true }).count(), 0);
  await press(button('К результату'));
  await press(button('Повторить оставшиеся'));
  await heading(prompt).waitFor();

  await transferAnswer(correct);
  await button('Повторить отправку').waitFor();
  assert.equal(await practice().getByRole('textbox').isEditable(), false);
  assert.deepEqual((await transferAttempts(completed.session.id)).map(attempt => attempt.correct), [false, true]);
  await press(button('Повторить отправку'));
  await practice().getByText('Верно', { exact: true }).waitFor();
  assert.deepEqual(requests.map(input => input.answer), [unknown, wrong, correct, correct]);
  assert.deepEqual(requests[3], requests[2]);
  assert.deepEqual((await transferAttempts(completed.session.id)).map(attempt => attempt.correct), [false, true]);
  await press(button('К результату'));
  await heading('Проверка пройдена').waitFor();
  await press(link('К отложенным проверкам'));
  await row(id).waitFor();
  assert.equal(await row(id).getAttribute('data-status'), 'complete');
  assert.equal(await row(introduction.id).getAttribute('data-status'), 'waiting');
  const progressAfter = await api('progress/export');
  assert.deepEqual(progressAfter.attempts, progressBefore.attempts);
  assert.deepEqual(progressAfter.memory, progressBefore.memory);
  assert.deepEqual(progressAfter.transfers, progressBefore.transfers);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
  assert.deepEqual(errors, []);
  console.log('На 320 px проверены срок, переход из «Сегодня», открытый ответ, точный сетевой повтор и обычное расписание.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
