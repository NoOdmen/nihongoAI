import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { progressFilename } from '../lib/profile.mjs';
import { launch } from './qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const externalPackage = process.env.NIHONGO_PLAYWRIGHT_PATH;
const { chromium } = await import(externalPackage
  ? pathToFileURL(resolve(externalPackage, 'index.mjs')).href : 'playwright-core');
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-meeting-transfer-'));
const build = join(workspace, 'release');
const profile = join(workspace, 'profile');
const conversation = 'sensei-conversation';
const meetingRoute = conversation + '?mode=meeting';
const itemId = 'sensei-transfer-meeting-place';
const title = 'Встреча у библиотеки';
const prompt = 'Предложи по-японски встретиться у входа в библиотеку.';
const answer = '図書館の入り口で会いましょう。';
const errors = [];
const requests = [];
let server, browser, page;

const button = name => page.getByRole('button', { name, exact: true });
const link = name => page.getByRole('link', { name, exact: true });
const heading = name => page.getByRole('heading', { name, exact: true });
const step = number => page.getByText('Шаг ' + number + ' из 3', { exact: true });
const schedule = () => page.locator('#transfer-schedule');
const row = id => schedule().locator('[data-transfer-lesson="' + id + '"]');
const practice = () => page.locator('#transfer-practice');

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

async function meetingAnswer(text) {
  await page.locator('#sensei-conversation-answer').fill(text);
  await press(button('Отправить ответ'));
}

async function completedCafe() {
  const initial = await api(conversation);
  const scope = { profileId: initial.profileId, attemptContext: initial.attemptContext, version: initial.scene.version };
  let cafe = await api(conversation, { ...scope, action: 'start', requestId: randomUUID(), previousId: null });
  for (const [text, outcome] of [
    ['ホットティーをください。', 'retry'], ['アイスティーをください。', 'accepted'],
    ['持ち帰りでお願いします。', 'accepted'], ['砂糖はいりません。', 'accepted'],
  ]) {
    cafe = await api(conversation, { ...scope, action: 'submit', requestId: randomUUID(),
      sessionId: cafe.session.id, stepId: cafe.step.id, attemptRevision: cafe.step.attemptRevision, answer: text, assisted: false });
    assert.equal(cafe.feedback.outcome, outcome);
  }
  assert.equal(cafe.session.status, 'completed');
  return cafe;
}

async function meetingAttempts(sessionId) {
  const snapshot = await api('progress/export');
  return snapshot.senseiConversation.practiceAttempts?.filter(attempt =>
    attempt.sessionId === sessionId && attempt.itemId === itemId) ?? [];
}

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  server = await launch(build, profile);
  const cafe = await completedCafe();
  const cafeId = 'sensei-transfer-drink-' + cafe.session.id;
  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true });
  page = await browser.newPage({ viewport: { width: 320, height: 844 } });
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(server.url + '/#/lesson/meeting-plans?conversation=meeting');
  await press(button('Начать разговор'));
  await step(1).waitFor();
  await press(button('Дай подумать'));
  await press(button('Подсказка'));
  await page.locator('.sensei-cafe-hint').waitFor();
  await press(button('Продолжить'));
  await meetingAnswer('駅の前で会いましょう。');
  await step(2).waitFor();
  await meetingAnswer('午後四時に会いましょう。');
  await step(3).waitFor();
  await meetingAnswer('はい、大丈夫です。');
  await heading('Разговор завершён').waitFor();

  const completed = await api(meetingRoute);
  assert.equal(completed.session.status, 'completed');
  const meetingId = itemId + '-' + completed.session.id;
  const waiting = await api('transfers');
  const waitingMeeting = waiting.schedule.find(item => item.lessonId === meetingId);
  const waitingCafe = waiting.schedule.find(item => item.lessonId === cafeId);
  assert.equal(waitingMeeting?.status, 'waiting');
  assert.equal(waitingMeeting.exerciseId, meetingId);
  assert.equal(waitingMeeting.title, title);
  assert.equal(Date.parse(waitingMeeting.dueAt) - Date.parse(completed.report.completedAt), 72 * 3600000);
  assert.equal(waitingCafe?.status, 'waiting');
  assert.equal(waiting.units.some(unit => unit.id === meetingId), false);
  assert.equal(await page.locator('[data-conversation-report]').getByRole('link', { name: 'Отложенные проверки' }).count(), 1);
  await press(page.locator('[data-conversation-report]').getByRole('link', { name: 'Отложенные проверки' }));
  await row(meetingId).waitFor();
  assert.equal(await row(meetingId).getAttribute('data-status'), 'waiting');
  assert.equal(await row(meetingId).locator('time').getAttribute('datetime'), waitingMeeting.dueAt);
  assert.equal(await row(meetingId).getByRole('link').count(), 0);

  const port = new URL(server.url).port;
  await server.stop();
  {
    // Adjust the meeting clock in the disposable SQLite profile. The cafe stays at its real date.
    using database = new DatabaseSync(join(profile, progressFilename));
    const update = database.prepare("UPDATE sensei_conversation_sessions SET completed_at = ? WHERE id = ? AND content_version = ? AND status = 'completed'");
    const old = new Date(Date.now() - 73 * 3600000).toISOString();
    assert.equal(update.run(old, completed.session.id, completed.scene.version).changes, 1);
  }
  server = await launch(build, profile, port);
  const due = await api('transfers');
  assert.deepEqual(due.schedule.find(item => item.lessonId === cafeId), waitingCafe);
  assert.equal(due.schedule.find(item => item.lessonId === meetingId)?.status, 'due');
  const exercise = due.units.find(unit => unit.id === meetingId)?.exercises[0];
  assert.deepEqual({ id: exercise?.id, kind: exercise?.kind, prompt: exercise?.prompt, ja: exercise?.ja }, {
    id: meetingId, kind: 'input', prompt, ja: '',
  });
  assert.equal(Object.hasOwn(exercise, 'answers'), false);

  await page.reload();
  await press(link('Сегодня'));
  await heading('Сегодня').waitFor();
  await page.getByText(/^Отложенных проверок доступно 1\./u).waitFor();
  await press(link('Все отложенные проверки'));
  await heading('Отложенные проверки').waitFor();
  await row(meetingId).waitFor();
  assert.equal(await row(meetingId).getAttribute('data-status'), 'due');
  assert.equal(await row(cafeId).getAttribute('data-status'), 'waiting');
  await press(row(meetingId).getByRole('link', { name: title, exact: true }));
  await heading(prompt).waitFor();
  assert.equal(await practice().getByText(answer, { exact: true }).count(), 0);

  await page.route('**/api/transfers', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    const input = route.request().postDataJSON();
    assert.equal(input.exerciseId, meetingId);
    assert.equal(input.answer, answer);
    requests.push(input);
    const saved = await route.fetch();
    assert.equal(saved.status(), 200);
    if (requests.length === 1) return route.abort('connectionreset');
    await route.fulfill({ response: saved });
  });

  await practice().getByRole('textbox').fill(answer);
  await press(button('Проверить ответ'));
  await button('Повторить отправку').waitFor();
  assert.deepEqual((await meetingAttempts(completed.session.id)).map(value => value.correct), [true]);
  assert.equal(await practice().getByRole('textbox').isEditable(), false);
  await press(button('Повторить отправку'));
  await practice().getByText('Верно', { exact: true }).waitFor();
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[1], requests[0]);
  assert.deepEqual((await meetingAttempts(completed.session.id)).map(value => value.correct), [true]);
  await press(button('К результату'));
  await heading('Проверка пройдена').waitFor();
  await press(link('К отложенным проверкам'));
  await row(meetingId).waitFor();
  await page.reload();
  await row(meetingId).waitFor();
  assert.equal(await row(meetingId).getAttribute('data-status'), 'complete');
  assert.equal(await row(cafeId).getAttribute('data-status'), 'waiting');
  assert.deepEqual((await api('transfers')).schedule.find(item => item.lessonId === cafeId), waitingCafe);
  assert.deepEqual((await api(conversation)).session, cafe.session);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
  assert.deepEqual(errors, []);
  console.log('На 320 px проверены срок встречи, совмещённое расписание, клавиатура и одна сохранённая попытка после сетевого повтора.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
