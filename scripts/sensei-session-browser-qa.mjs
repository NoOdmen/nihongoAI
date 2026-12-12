import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { fsrsConfig, newSchedule } from '../lib/fsrs.mjs';
import { loadLearningContent } from '../lib/learning-content.mjs';
import { progressFilename } from '../lib/profile.mjs';
import { submitAttempt } from './qa-attempt.mjs';
import { launch } from './qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const externalPackage = process.env.NIHONGO_PLAYWRIGHT_PATH;
const { chromium } = await import(externalPackage
  ? pathToFileURL(resolve(externalPackage, 'index.mjs')).href : 'playwright-core');
const shared = process.argv[2] === '--shared-release';
if (shared && !process.argv[3]) throw Error('Укажите путь к общей сборке');
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-sensei-session-'));
const build = shared ? resolve(process.argv[3]) : join(workspace, 'release');
const sessionHash = '#/sensei/session';
const errors = [];
let server, browser;

const heading = (page, name) => page.getByRole('heading', { name, exact: true });
const button = (page, name) => page.getByRole('button', { name, exact: true });
const sessionNext = page => page.locator('#sensei-session [data-sensei-session-next]');
const duration = (page, minutes) => page.locator(`#sensei-session [data-sensei-duration="${minutes}"]`);

async function api(segment, body) {
  const response = await fetch(server.url + '/api/' + segment, body === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  assert.equal(response.status, 200, segment);
  return response.json();
}

async function use(control) {
  await control.waitFor();
  await control.focus();
  await control.press('Enter');
}

async function tabTo(page, control) {
  await control.waitFor();
  for (let index = 0; index < 30; index++) {
    if (await control.evaluate(item => document.activeElement === item)) {
      await page.keyboard.press('Enter');
      return;
    }
    await page.keyboard.press('Tab');
  }
  assert.fail('Ссылка «Собрать занятие» недоступна с Tab.');
}

function parseHash(hash) {
  const [route, query] = hash.split('?');
  return { route, query: new URLSearchParams(query) };
}

async function assertWidth(page, width) {
  const view = await page.evaluate(() => ({
    width: document.documentElement.clientWidth, content: document.documentElement.scrollWidth,
  }));
  assert.equal(view.width, width);
  assert.ok(view.content <= width, `Содержимое шире окна: ${view.content} > ${width}`);
}

async function openSession(page) {
  await page.goto(server.url + '/#/sensei');
  await heading(page, 'Sensei').waitFor();
  const start = page.getByRole('link', { name: 'Собрать занятие', exact: true });
  assert.equal(await start.getAttribute('href'), sessionHash);
  await tabTo(page, start);
  await heading(page, 'Занятие Sensei').waitFor();
  await page.locator('#sensei-session [data-sensei-budget]').waitFor();
}

async function assertSessionBudget(page, minutes, remaining, { reset = false } = {}) {
  await heading(page, 'Занятие Sensei').waitFor();
  const contents = new RegExp(`^Выбрано\\s*${minutes} мин\\s*·\\s*Осталось\\s*${remaining} мин$`, 'u');
  await page.locator('#sensei-session [data-sensei-budget]').filter({ hasText: contents }).waitFor();
  const { route, query } = parseHash(new URL(page.url()).hash);
  assert.equal(route, sessionHash);
  assert.equal(query.get('minutes'), String(minutes));
  if (!reset || query.has('remaining')) assert.equal(query.get('remaining'), String(remaining));
  const plan = await api('sensei-session?' + query.toString());
  assert.equal(plan.duration, minutes);
  assert.equal(plan.minutes, remaining);
  await page.getByText('Время указано ориентировочно.', { exact: false }).waitFor();
  return plan;
}

async function useLimitedStep(page, target, count, minutes, remaining) {
  const { route, query } = parseHash(await sessionNext(page).getAttribute('href'));
  assert.equal(route, target);
  assert.equal(query.get('limit'), String(count));
  assert.equal(query.get('session'), String(minutes));
  assert.equal(query.get('remaining'), String(remaining));
  await use(sessionNext(page));
}

async function answer(panel, prompt, value, position, retry = false) {
  const question = panel.getByRole('heading', { name: prompt, exact: true });
  await question.waitFor();
  if (typeof position === 'string') await panel.getByText(position, { exact: true }).waitFor();
  else {
    const solved = `Решено ${position.solved} из ${position.total}`;
    await panel.getByText(solved, { exact: true }).waitFor();
    assert.equal(await panel.page().locator('#foundation-unit-progress').textContent(),
      `${solved} · Осталось ${position.total - position.solved}`);
  }
  const input = panel.getByLabel('Ваш ответ', { exact: true });
  if (await input.count()) await input.fill(value);
  else {
    const choice = panel.getByRole('radio', { name: value, exact: true });
    await choice.focus();
    await choice.press('Space');
  }
  const submit = panel.getByRole('button', { name: 'Проверить ответ', exact: true });
  await use(submit);
  if (retry) {
    await panel.locator('#form-error').filter({ hasText: /Связь с NihongoAI потеряна/u }).waitFor();
    await use(submit);
  }
  await panel.locator('.feedback-title').getByText('Верно', { exact: true }).waitFor();
}

async function returnWithOneMinute(page, width) {
  const back = page.getByRole('link', { name: 'К занятию Sensei', exact: true });
  await use(back);
  const plan = await assertSessionBudget(page, 5, 1);
  assert.equal(plan.steps.length, 0);
  const empty = page.locator('[data-sensei-session-empty]');
  await empty.waitFor();
  assert.equal(await empty.innerText(), 'В оставшееся время шагов нет.');
  await page.getByRole('link', { name: 'Завершить занятие', exact: true }).waitFor();
  assert.equal(await sessionNext(page).count(), 0);
  await assertWidth(page, width);
}

async function diagnosticScenario(page, questions) {
  assert.equal((await api('study-plan')).minutes, 60);
  await openSession(page);
  await use(duration(page, 5));
  const short = await assertSessionBudget(page, 5, 5, { reset: true });
  assert.equal(short.steps[0].kind, 'diagnostic');
  assert.equal(short.steps[0].limit, 2);
  assert.equal(short.steps[0].minutes, 4);
  await assertWidth(page, 320);
  const before = await api('progress/export');
  for (let visit = 0; visit < 2; visit++) {
    await useLimitedStep(page, '#/diagnostic', 2, 5, 5);
    await heading(page, 'Входная диагностика').waitFor();
    if (visit === 1) await page.reload();
    await use(page.locator('[data-sensei-session-back]'));
    await assertSessionBudget(page, 5, 5);
  }
  assert.deepEqual(await api('progress/export'), before);
  const secondTab = await page.context().newPage();
  await secondTab.goto(server.url + '/' + await sessionNext(page).getAttribute('href'));
  await heading(secondTab, 'Входная диагностика').waitFor();
  await useLimitedStep(page, '#/diagnostic', 2, 5, 5);
  await heading(page, 'Входная диагностика').waitFor();
  const practice = page.locator('#practice');
  const submissions = [];
  await page.route('**/api/attempts', async interception => {
    const submission = interception.request().postDataJSON();
    assert.ok(typeof submission.attemptContext === 'string' && submission.attemptContext.length > 0);
    assert.ok(Number.isInteger(submission.attemptRevision) && submission.attemptRevision >= 0);
    submissions.push(submission);
    if (submissions.length > 1) return interception.continue();
    const accepted = await interception.fetch();
    assert.equal(accepted.status(), 200);
    await interception.abort('connectionreset');
  });
  await answer(practice, questions[0].prompt, 'は・です', 'Задание 1 из 2', true);
  await use(secondTab.locator('[data-sensei-session-back]'));
  await assertSessionBudget(secondTab, 5, 3);
  await secondTab.close();
  assert.deepEqual(submissions[0], submissions[1]);
  await assertWidth(page, 320);
  await use(button(page, 'Дальше'));
  await answer(practice, questions[1].prompt, 'を', 'Задание 2 из 2');
  await use(button(page, 'К результату'));
  await heading(page, 'Шаг диагностики завершён').waitFor();
  assert.equal(await heading(page, questions[2].prompt).count(), 0);
  const exportBefore = await api('progress/export');
  assert.deepEqual(exportBefore.attempts.map(({ exerciseId }) => exerciseId), questions.slice(0, 2).map(({ id }) => id));
  assert.equal(exportBefore.preferences.studyMinutes, 60);
  await returnWithOneMinute(page, 320);

  const currentUrl = page.url();
  await page.reload();
  await page.locator('[data-sensei-session-empty]').waitFor();
  assert.equal(page.url(), currentUrl);
  await assertSessionBudget(page, 5, 1);
  assert.deepEqual(await api('progress/export'), exportBefore);

  await use(duration(page, 10));
  const expanded = await assertSessionBudget(page, 10, 10, { reset: true });
  assert.equal(expanded.steps[0].kind, 'diagnostic');
  assert.equal(expanded.steps[0].limit, 1);
  await useLimitedStep(page, '#/diagnostic', 1, 10, 10);
  await heading(page, questions[2].prompt).waitFor();
  await practice.getByText('Задание 1 из 1', { exact: true }).waitFor();
  assert.deepEqual(await api('progress/export'), exportBefore);
}

async function foundationsScenario(page) {
  assert.equal((await api('study-plan')).minutes, 60);
  await page.goto(server.url + '/#/');
  await use(button(page, 'Я не знаю японский вообще'));
  await page.locator('#home-next-step').getByRole('link', { name: 'Кана и первые фразы', exact: false }).waitFor();
  const { units } = await api('foundations?route=kana');
  const [first, second, third] = units[0].exercises;
  await openSession(page);
  await use(duration(page, 5));
  const plan = await assertSessionBudget(page, 5, 5, { reset: true });
  assert.equal(plan.steps[0].kind, 'foundations');
  assert.equal(plan.steps[0].limit, 2);
  assert.equal(plan.steps[0].minutes, 4);
  await assertWidth(page, 1280);
  await useLimitedStep(page, '#/foundations', 2, 5, 5);
  const practice = page.locator('#foundation-practice');
  const total = units.reduce((sum, unit) => sum + unit.exercises.length, 0);
  await answer(practice, first.prompt, 'あ', { solved: 0, total });
  await use(button(page, 'Дальше'));
  await answer(practice, second.prompt, 'うえ', { solved: 1, total });
  await use(button(page, 'К результату'));
  await heading(page, 'Шаг занятия завершён').waitFor();
  assert.equal(await heading(page, third.prompt).count(), 0);
  const recorded = await api('progress/export');
  assert.deepEqual(recorded.attempts, []);
  assert.deepEqual(recorded.foundations.attempts.map(({ exerciseId }) => exerciseId), [first.id, second.id]);
  assert.equal(recorded.preferences.studyMinutes, 60);
  await returnWithOneMinute(page, 1280);

  await use(page.getByRole('navigation').getByRole('link', { name: 'План занятия', exact: true }));
  await heading(page, 'План занятия').waitFor();
  const norm = minutes => page.locator(`[data-action="plan-duration"][data-minutes="${minutes}"]`);
  await norm(60).waitFor();
  assert.equal(await norm(60).getAttribute('aria-pressed'), 'true');
  const saved = page.waitForResponse(response => new URL(response.url()).pathname === '/api/study-plan' &&
    response.request().method() === 'PUT');
  await use(norm(20));
  assert.equal((await saved).status(), 200);
  assert.equal((await api('study-plan')).minutes, 20);
  await page.reload();
  await norm(20).waitFor();
  assert.equal(await norm(20).getAttribute('aria-pressed'), 'true');
}

async function guidedScenario(page, questions) {
  for (const question of questions) {
    const { result } = await submitAttempt(server.url, {
      requestId: crypto.randomUUID(), exerciseId: question.id, mode: 'diagnostic', answer: question.answers[0],
    });
    assert.equal(result.correct, true);
  }
  await openSession(page);
  let plan = await assertSessionBudget(page, 60, 60);
  assert.equal(plan.steps[0].lessonId, 'meeting-plans');
  const lesson = page.locator('#lesson-route');
  const back = page.locator('[data-sensei-session-back]');
  for (let visit = 0; visit < 2; visit++) {
    await use(sessionNext(page));
    await lesson.getByRole('heading', { name: 'Маршрут урока', exact: true }).waitFor();
    await use(back);
    await assertSessionBudget(page, 60, 60);
  }
  await use(sessionNext(page));
  await use(button(page, 'Начать урок'));
  await use(button(page, 'Проверить слова'));
  await use(back);
  plan = await assertSessionBudget(page, 60, 60);
  assert.equal(plan.steps[0].resume, true);
  await use(sessionNext(page));
  await lesson.getByRole('heading', { name: 'Проверка слов', exact: true }).waitFor();
  await lesson.getByRole('radio', { name: '図書館', exact: true }).check();
  await use(button(page, 'Проверить ответ'));
  await lesson.getByText('Верно', { exact: true }).waitFor();
  await use(back);
  await assertSessionBudget(page, 60, 53);
  await assertWidth(page, 390);
}

async function optionalCardsScenario(page, course) {
  for (const [mode, questions] of [['diagnostic', course.diagnostic], ['lesson', course.lessons.flatMap(lesson => lesson.exercises)]]) {
    for (const question of questions) {
      const { result } = await submitAttempt(server.url, {
        requestId: crypto.randomUUID(), exerciseId: question.id, mode, answer: question.answers[0],
      });
      assert.equal(result.correct, true);
    }
  }
  await page.goto(server.url + '/#/today');
  await page.getByText('Обязательные задания выполнены.', { exact: false }).waitFor();
  const extra = page.locator('[data-today-primary]');
  assert.equal(await extra.getAttribute('href'), '#/review?new=3');
  await assertWidth(page, 390);
  await use(extra);
  await heading(page, 'Новые карточки').waitFor();
  await page.getByRole('link', { name: 'К дневному плану', exact: true }).waitFor();

  await openSession(page);
  await assertSessionBudget(page, 60, 60);
  const next = sessionNext(page);
  assert.equal(parseHash(await next.getAttribute('href')).query.get('new'), '3');
  await use(next);
  await heading(page, 'Новые карточки').waitFor();
  await use(button(page, 'Показать ответ'));
  await use(button(page, 'Вспомнил'));
  await page.getByText('Оценка сохранена.', { exact: false }).waitFor();
  await use(page.locator('[data-sensei-session-back]'));
  await assertSessionBudget(page, 60, 59);
  await use(page.getByRole('link', { name: 'Завершить занятие', exact: true }));
  await heading(page, 'Итог занятия').waitFor();
  await page.getByText('Учтено 1 из 60 расчётных минут.', { exact: true }).waitFor();
  await page.getByText('Ближайший новый срок повторения', { exact: false }).waitFor();
  await use(page.getByRole('link', { name: 'Продолжить занятие', exact: true }));
  await assertSessionBudget(page, 60, 59);
}

async function continuationScenario(page, { course, recoveryPractice, recoveryTransfers }) {
  const { profileId, attemptContext, learningEntry: previousEntry } = await api('session');
  const select = await fetch(server.url + '/api/learning-entry', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ profileId, attemptContext, previousEntry, path: 'beginner', previousLevel: null }),
  });
  assert.equal(select.status, 200);
  for (const lesson of course.lessons) for (const exercise of lesson.exercises) {
    await submitAttempt(server.url, { requestId: crypto.randomUUID(), exerciseId: exercise.id,
      mode: 'lesson', answer: exercise.answers[0] });
  }
  const route = '#/recovery-practice/practice-n5-identity-grammar?from=course';
  for (const [hash, selector] of [['#/', '#home-next-step'], ['#/plan', '#plan-steps'], ['#/today', '#plan-steps']]) {
    await page.goto(server.url + '/' + hash);
    await page.locator(selector + ' a[href="' + route + '"]').waitFor();
    await assertWidth(page, 320);
  }
  await page.getByRole('link', { name: /Дополнительно · Новые карточки/u }).waitFor();
  await openSession(page);
  await use(sessionNext(page));
  await heading(page, 'Практика по теме').waitFor();
  await use(page.locator('[data-sensei-session-back]'));
  await assertSessionBudget(page, 60, 60);
  await use(sessionNext(page));
  const workspace = page.locator('#recovery-practice-workspace');
  const answer = async value => {
    await use(button(workspace, 'Попробовать'));
    if (typeof value === 'string') await workspace.getByRole('radio', { name: value, exact: true }).check();
    else await workspace.getByLabel('Ваш ответ').fill(value.text);
    await use(button(workspace, 'Проверить ответ'));
    await workspace.getByText('Верно', { exact: true }).waitFor();
  };
  await answer('も・じゃありません');
  await use(workspace.getByRole('link', { name: 'К занятию Sensei' }));
  const plan = await assertSessionBudget(page, 60, 58);
  assert.equal(plan.steps[0].skillId, 'reading');
  const desktop = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  try {
    await desktop.goto(server.url + '/#/today');
    await use(desktop.locator('[data-today-primary]'));
    await desktop.getByText(/Блок 2 из 4/u).waitFor();
    await use(button(desktop, 'Попробовать'));
    await desktop.getByRole('radio', { name: 'Тай и Ан', exact: true }).check();
    await use(button(desktop, 'Проверить ответ'));
    await desktop.getByRole('link', { name: /Дальше · Представить себя/u }).waitFor();
  } finally { await desktop.close(); }
  await page.goto(server.url + '/#/today');
  await use(page.locator('[data-today-primary]'));
  await page.reload();
  await workspace.getByText(/Блок 3 из 4/u).waitFor();
  await answer({ text: '先生じゃありません。生徒です。' });
  await workspace.locator('[data-recovery-delayed-check] time').waitFor();
  const hearing = workspace.getByRole('link', { name: /^Дальше ·/u });
  const listening = recoveryPractice.blocks.get('practice-minna-listen-identity');
  const [grammar, reading] = recoveryTransfers.byTopic.get('n5-reference-and-possession').requiredBlocks
    .map(({ id }) => recoveryPractice.blocks.get(id));
  const blockRoute = block => '#/recovery-practice/' + block.id;
  const blockApi = block => 'recovery-practice?block=' + block.id;
  assert.equal(await hearing.getAttribute('href'), blockRoute(listening) + '?from=course');
  const beforeSkip = await api('progress/export');
  await page.goto(server.url + '/#/sensei/session?minutes=10');
  const planWithListening = await assertSessionBudget(page, 10, 10, { reset: true });
  assert.equal(planWithListening.steps[0].blockId, listening.id);
  await use(sessionNext(page));
  await workspace.getByText(/Блок 4 из 4/u).waitFor();
  const media = url => url.pathname === listening.exercise.audio.url;
  await page.route(media, route => route.abort('failed'));
  await use(button(workspace, 'Попробовать'));
  await use(button(workspace, 'Прослушать'));
  await workspace.getByText(/Не удалось воспроизвести запись/u).waitFor();
  assert.equal(await button(workspace, 'Проверить ответ').isDisabled(), true);
  const skip = workspace.getByRole('link', { name: /^Пропустить ·/u });
  await skip.waitFor();
  const listeningLocation = parseHash(new URL(page.url()).hash);
  const skipLocation = parseHash(await skip.getAttribute('href'));
  assert.equal(skipLocation.route, blockRoute(grammar));
  assert.deepEqual(Object.fromEntries(skipLocation.query), Object.fromEntries(listeningLocation.query));
  assert.equal(skipLocation.query.get('remaining'), '10');
  await use(skip);
  await heading(workspace, grammar.title).waitFor();
  const back = page.locator('[data-sensei-session-back]');
  assert.equal(parseHash(await back.getAttribute('href')).query.get('remaining'), '10');
  assert.deepEqual(await api('progress/export'), beforeSkip);
  assert.equal((await api(blockApi(listening))).feedback, null);
  await page.unroute(media);

  await answer(grammar.exercise.answers[0]);
  const afterAnswer = await api('progress/export');
  assert.equal(afterAnswer.recoveryPractice.attempts.length, beforeSkip.recoveryPractice.attempts.length + 1);
  assert.equal(afterAnswer.recoveryPractice.attempts.some(attempt => attempt.blockId === listening.id), false);
  assert.equal((await api(blockApi(grammar))).feedback.status, 'correct');
  await page.goto(server.url + '/#/today');
  await page.locator(`[data-today-primary][href="${blockRoute(reading)}?from=course"]`).waitFor();
  await assertWidth(page, 320);
  console.log('N5: отказ аудио, переход к письменному блоку без попытки и списания минут, ответ и продолжение чтения в «Сегодня».');
}

async function backlogScenario(page, profile) {
  const past = new Date(Date.now() - 8 * 86_400_000);
  {
    using database = new DatabaseSync(join(profile, progressFilename));
    const insert = database.prepare(`INSERT INTO flashcards
      (id, content_version, prompt, answer, config_id, due_at, state_json, revision, origin_kind)
      VALUES (?, 'test-v1', ?, 'Синтетический ответ', ?, ?, ?, 0, 'manual')`);
    database.exec('BEGIN IMMEDIATE');
    for (let index = 0; index < 120; index++) {
      const id = 'test-overdue-' + index;
      const state = { ...newSchedule(id, past), scheduleStatus: 'review' };
      insert.run(id, 'Проверочная карточка ' + index, fsrsConfig.id, state.dueAt, JSON.stringify(state));
    }
    database.exec('COMMIT');
  }
  await openSession(page);
  await use(duration(page, 5));
  const ready = await assertSessionBudget(page, 5, 5, { reset: true });
  assert.deepEqual(ready.steps.map(({ kind, minutes }) => [kind, minutes]), [['cards', 3], ['diagnostic', 2]]);
  await use(page.getByRole('link', { name: 'Только повторение', exact: true }));
  const only = await assertSessionBudget(page, 5, 5);
  assert.deepEqual(only.steps.map(({ kind, minutes }) => [kind, minutes]), [['cards', 5]]);
  await use(sessionNext(page));
  await heading(page, 'Повторение карточек').waitFor();
  await page.getByText('Осталось в этом шаге', { exact: true }).waitFor();
  await use(page.locator('[data-sensei-session-back]'));
  const after = await assertSessionBudget(page, 5, 5);
  assert.equal(after.review.cards, 120);
  assert.equal(after.deferred.cards, 115);
  await use(page.getByRole('link', { name: 'Завершить занятие', exact: true }));
  await heading(page, 'Итог занятия').waitFor();
  await page.getByText('К следующему занятию осталось 120 карточек', { exact: false }).waitFor();
  await assertWidth(page, 390);
}

try {
  if (!shared) execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  const learningContent = loadLearningContent(build);
  const { course } = learningContent;
  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true });
  const scenarios = [[320, page => diagnosticScenario(page, course.diagnostic)],
    [390, page => guidedScenario(page, course.diagnostic)], [1280, foundationsScenario],
    [390, page => optionalCardsScenario(page, course)], [390, backlogScenario], [320, page => continuationScenario(page, learningContent)]];
  for (const [index, [width, scenario]] of scenarios.entries()) {
    const profile = join(workspace, `profile-${index}`);
    server = await launch(build, profile);
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(15000);
      page.on('pageerror', error => errors.push(error.message));
      await scenario(page, profile);
    } finally {
      await context.close();
      await server.stop();
      server = undefined;
    }
  }
  assert.deepEqual(errors, []);
  console.log('Sensei проверен на 320, 390 и 1280 px. Пройдены пустые возвраты, повтор подтверждения, новые карточки, большая очередь и итог занятия.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { force: true, recursive: true, maxRetries: 3 });
}
