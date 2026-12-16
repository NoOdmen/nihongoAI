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

async function enterCourse(course) {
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
  return profileId;
}

async function sharedFinalScenario(phone, { course, recoveryPractice, practices }) {
  const profileId = await enterCourse(course);
  const topic = 'n5-nominal-identity';
  for (const skill of ['grammar', 'reading', 'writing']) {
    const block = recoveryPractice.byTopicSkill.get(topic + ':' + skill);
    const { attemptContext, attemptRevision } = await api('recovery-practice?block=' + block.id);
    const result = await api('recovery-practice', { profileId, blockId: block.id, version: block.version,
      exerciseId: block.exercise.id, attemptContext, attemptRevision, requestId: crypto.randomUUID(),
      answer: block.exercise.answers[0] });
    assert.equal(result.feedback.status, 'correct');
  }
  async function advance(action, courseFinal) {
    const { attemptContext, version, revision } = await api('identity' + (courseFinal ? '?course=' + courseFinal : ''));
    return api('identity', { profileId, attemptContext, version, revision, requestId: crypto.randomUUID(), action, courseFinal });
  }
  await advance('start');
  const first = await advance('continue-course-final-text', 'final-text');
  const desktop = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  desktop.on('pageerror', error => errors.push(error.message));
  const run = Date.now() + '-' + crypto.randomUUID();
  const url = server.url + '/' + sessionHash + '?minutes=20&remaining=7&start=17&run=' + run;
  const back = (tab, minutes) => tab.locator('[data-sensei-session-back][href*="remaining=' + minutes + '"]');
  async function open(tab) {
    await tab.goto(url);
    const plan = await assertSessionBudget(tab, 20, 7);
    assert.equal(plan.steps[0].kind, 'course-final');
    await use(sessionNext(tab));
    await tab.locator('#wishes-prompt').waitFor();
    await back(tab, 7).waitFor();
    const { query } = parseHash(new URL(tab.url()).hash);
    assert.equal(query.get('cost'), '2');
    assert.ok(query.get('step'));
    return query.get('step');
  }
  async function post(tab, action) {
    const response = tab.waitForResponse(item => item.url() === server.url + '/api/identity' &&
      item.request().method() === 'POST' && item.request().postDataJSON().action === action);
    await tab.locator('#wishes [data-wishes-action="' + action + '"]').click();
    const result = await response;
    assert.equal(result.status(), 200);
    return result.json();
  }
  async function answer(tab, view, expected) {
    const item = practices.get(topic).bank.get(view.question.id);
    const field = tab.locator('#wishes [name="answer"]');
    if (item.kind === 'choice') await field.nth(view.question.options.indexOf(item.answers[0])).check();
    else await field.fill(item.answers[0]);
    const saved = await post(tab, 'answer');
    await back(tab, expected).waitFor();
    const plan = await api('study-plan?mode=today');
    const href = plan.identity.returnHref;
    assert.equal(saved.returnHref, href);
    assert.equal(plan.steps[0].practice.returnHref, href);
    const { query } = parseHash(href);
    assert.deepEqual([query.get('run'), query.get('remaining'), query.has('step')], [run, String(expected), false]);
    return href;
  }
  try {
    assert.notEqual(await open(phone), await open(desktop));
    await answer(desktop, first, 5);
    const second = await post(desktop, 'next');
    assert.notEqual(second.question.id, first.question.id);
    await phone.evaluate(() => window.dispatchEvent(new Event('focus')));
    await back(phone, 5).waitFor();
    const href = await answer(phone, second, 3);
    await desktop.goto(server.url + '/#/today');
    const resume = desktop.locator('[data-today-primary]');
    await resume.waitFor();
    assert.equal(await resume.getAttribute('href'), href);
    await use(resume);
    await back(desktop, 3).waitFor();
    await desktop.reload();
    await back(desktop, 3).waitFor();
    console.log('Sensei, две открытые вкладки 320 и 1280 px, остаток 7 → 5 → 3 и возврат из «Сегодня».');
  } finally { await desktop.close(); }
}

async function continuationScenario(page, { course, recoveryPractice, recoveryTransfers }) {
  const profileId = await enterCourse(course);
  const [identityGrammar, identityReading, identityWriting] = recoveryTransfers.byTopic.get('n5-nominal-identity').requiredBlocks
    .map(({ id }) => recoveryPractice.blocks.get(id));
  const [grammar, reading] = recoveryTransfers.byTopic.get('n5-reference-and-possession').requiredBlocks
    .map(({ id }) => recoveryPractice.blocks.get(id));
  const listening = recoveryPractice.blocks.get('practice-minna-listen-identity');
  const blockRoute = block => '#/recovery-practice/' + block.id;
  const courseRoute = block => blockRoute(block) + '?from=course';
  const blockApi = block => 'recovery-practice?block=' + block.id;
  const preparationHash = block => '#/lesson-preparation/' + block.topicId;
  const preparationApi = block => 'lesson-preparation?topic=' + block.topicId;
  const preparation = page.locator('#lesson-preparation');
  const preparationBack = page.getByRole('link', { name: 'К занятию Sensei', exact: true });
  const workspace = page.locator('#recovery-practice-workspace');
  const practice = page.locator('#wishes');
  const preparationAction = action => preparation.locator(`[data-preparation-action="${action}"]`);
  const back = page.locator('[data-sensei-session-back]');
  const courseLink = tab => tab.locator('[data-course-practice-continue]');
  const courseEvidence = ({ wishes, ...history }) => history;
  const deepRoute = (name, block) => '#/' + name + '?' + new URLSearchParams({ origin: courseRoute(block) });
  const firstPreparation = preparationHash(identityGrammar) + '?' + new URLSearchParams({ origin: courseRoute(identityGrammar) });

  function assertOrigin(href, target, block, minutes, remaining, run) {
    const location = parseHash(href);
    assert.equal(location.route, target);
    const nested = location.query.get('origin');
    assert.ok(nested, href);
    const original = parseHash(nested);
    assert.equal(original.route, blockRoute(block));
    assert.equal(original.query.get('from'), 'course');
    assert.equal(original.query.get('session'), String(minutes));
    assert.equal(original.query.get('remaining'), String(remaining));
    assert.equal(original.query.get('run'), run);
    assert.ok(original.query.get('step'), nested);
    return original;
  }

  async function pressPreparation(action) {
    if (action === 'skip-phase') await use(preparationAction('skip-phase'));
    const response = page.waitForResponse(item => item.url() === server.url + '/api/lesson-preparation' &&
      item.request().method() === 'POST' && item.request().postDataJSON().action === action);
    await use(preparationAction(action === 'skip-phase' ? 'confirm-skip' : action));
    assert.equal((await response).status(), 200, action);
    await page.locator('#lesson-preparation[aria-busy="false"]').waitFor();
  }

  async function openSenseiPreparation(block, phase, label, minutes, remaining, run) {
    const next = sessionNext(page).and(page.getByRole('link', { name: label, exact: true }));
    await next.waitFor();
    assertOrigin(await next.getAttribute('href'), preparationHash(block), block, minutes, remaining, run);
    await use(next);
    await heading(preparation, phase).waitFor();
    await assertWidth(page, 320);
  }

  async function assertPreparationBack(minutes, remaining, run, link = preparationBack) {
    await link.waitFor();
    const { route, query } = parseHash(await link.getAttribute('href'));
    assert.equal(route, sessionHash);
    assert.deepEqual([query.get('minutes'), query.get('remaining'), query.get('run')],
      [String(minutes), String(remaining), run]);
  }

  async function answerRecovery(panel, block) {
    await use(button(panel, 'Попробовать'));
    const { kind, answers: [value] } = block.exercise;
    if (kind === 'choice') await panel.getByRole('radio', { name: value, exact: true }).check();
    else await panel.getByLabel('Ваш ответ', { exact: true }).fill(value);
    await use(button(panel, 'Проверить ответ'));
    await panel.getByText('Верно', { exact: true }).waitFor();
  }

  for (const [hash, selector] of [['#/', '#home-next-step'], ['#/plan', '#plan-steps'], ['#/today', '#plan-steps']]) {
    await page.goto(server.url + '/' + hash);
    const style = hash === '#/plan' ? '' : '.button.primary';
    await page.locator(`${selector} a${style}[href="${firstPreparation}"]`)
      .and(page.getByRole('link', { name: 'Изучить слова', exact: true })).waitFor();
    await assertWidth(page, 320);
  }
  await page.getByRole('link', { name: /Дополнительно · Новые карточки/u }).waitFor();
  await openSession(page);
  const initial = await assertSessionBudget(page, 60, 60);
  assert.equal(initial.steps[0].blockId, identityGrammar.id);
  assert.deepEqual(initial.steps[0].preparation, { phase: 'words', action: 'start' });
  const { query: initialBudget } = parseHash(new URL(page.url()).hash);
  const firstRun = initialBudget.get('run');
  assert.ok(firstRun);
  const identityBefore = await api(preparationApi(identityGrammar));
  const beforePreparation = courseEvidence(await api('progress/export'));
  await openSenseiPreparation(identityGrammar, 'Слова', 'Изучить слова', 60, 60, firstRun);
  await assertPreparationBack(60, 60, firstRun);
  assert.deepEqual(await api(preparationApi(identityGrammar)), identityBefore);
  await use(preparationBack);
  await assertSessionBudget(page, 60, 60);
  await openSenseiPreparation(identityGrammar, 'Слова', 'Изучить слова', 60, 60, firstRun);
  await pressPreparation('next');
  assert.notEqual((await api(preparationApi(identityGrammar))).itemId, identityBefore.itemId);
  await pressPreparation('skip-phase');
  await heading(preparation, 'Кандзи').waitFor();
  await assertPreparationBack(60, 60, firstRun);
  await use(preparationBack);
  const kanji = await assertSessionBudget(page, 60, 60);
  assert.equal(kanji.steps[0].blockId, identityGrammar.id);
  assert.deepEqual(kanji.steps[0].preparation, { phase: 'kanji', action: 'resume' });
  await openSenseiPreparation(identityGrammar, 'Кандзи', 'Продолжить изучение кандзи', 60, 60, firstRun);
  await pressPreparation('skip-phase');
  await heading(preparation, 'Итоги подготовки').waitFor();
  assert.deepEqual(courseEvidence(await api('progress/export')), beforePreparation);
  await use(preparation.getByRole('link', { name: 'Перейти к грамматике', exact: true }));
  await heading(page, 'Практика по теме').waitFor();
  await use(back);
  const grammarPlan = await assertSessionBudget(page, 60, 60);
  assert.equal(grammarPlan.steps[0].blockId, identityGrammar.id);
  assert.equal(grammarPlan.steps[0].preparation, undefined);
  const savedRunUrl = page.url();
  assert.equal(parseHash(new URL(savedRunUrl).hash).query.get('run'), firstRun);
  const otherContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  try {
    assert.deepEqual((await otherContext.storageState()).origins, []);
    const other = await otherContext.newPage();
    other.setDefaultTimeout(15000);
    other.on('pageerror', error => errors.push(error.message));
    const session = await other.request.get(server.url + '/api/session');
    assert.ok(session.ok());
    assert.equal((await session.json()).profileId, profileId);
    await other.goto(savedRunUrl);
    const untouched = await assertSessionBudget(other, 60, 60);
    assert.equal(untouched.steps[0].blockId, identityGrammar.id);
    assert.equal(untouched.steps[0].preparation, undefined);
    assert.equal(parseHash(new URL(other.url()).hash).query.get('run'), firstRun);

    async function assertReadingBudget(tab) {
      const plan = await assertSessionBudget(tab, 60, 58);
      assert.equal(plan.steps[0].blockId, identityReading.id);
      assert.deepEqual(plan.steps[0].practice, { page: 'identity', action: 'start', phase: 'intro' });
      assert.equal(parseHash(new URL(tab.url()).hash).query.get('run'), firstRun);
      assertOrigin(await sessionNext(tab).getAttribute('href'), '#/identity', identityReading, 60, 58, firstRun);
    }

    assert.equal(parseHash(await sessionNext(page).getAttribute('href')).query.get('cost'), '2');
    await use(sessionNext(page));
    await answerRecovery(workspace, identityGrammar);
    await use(workspace.getByRole('link', { name: 'К занятию Sensei', exact: true }));
    await assertReadingBudget(page);
    const afterGrammar = await api('progress/export');
    assert.equal(afterGrammar.recoveryPractice.attempts.filter(attempt => attempt.blockId === identityGrammar.id).length, 1);

    // Load the address copied before the answer, even if the second tab refreshed on focus.
    await other.goto(savedRunUrl);
    await other.reload();
    await assertReadingBudget(other);
    await use(sessionNext(other));
    const otherIntro = button(other.locator('#wishes'), 'Начать');
    const otherBack = other.locator('[data-sensei-session-back]');
    await otherIntro.waitFor();
    await assertPreparationBack(60, 58, firstRun, otherBack);
    await other.reload();
    await otherIntro.waitFor();
    await assertPreparationBack(60, 58, firstRun, otherBack);
    await use(otherBack);
    await assertReadingBudget(other);
    await other.reload();
    await assertReadingBudget(other);
    await assertReadingBudget(page);
    assert.deepEqual(await api('progress/export'), afterGrammar);
    console.log('Sensei, два независимых контекста: старый адрес после грамматики подхватил остаток 58 из 60 минут.');
  } finally { await otherContext.close(); }
  const deep = sessionNext(page).and(page.getByRole('link', { name: 'Открыть углублённую практику', exact: true }));
  await deep.waitFor();
  const readingOrigin = assertOrigin(await deep.getAttribute('href'), '#/identity', identityReading, 60, 58, firstRun);
  await use(deep);
  const alternate = parseHash(await courseLink(page).getAttribute('href'));
  assert.equal(alternate.route, readingOrigin.route);
  assert.deepEqual(Object.fromEntries(alternate.query), Object.fromEntries(readingOrigin.query));
  await use(button(practice, 'Начать'));
  await practice.locator('#wishes-prompt').waitFor();
  const pendingIdentity = await api('identity');
  assert.equal(pendingIdentity.step, 'question');
  await use(back);
  const resumed = await assertSessionBudget(page, 60, 58);
  assert.deepEqual(resumed.steps[0].practice, { page: 'identity', action: 'resume', phase: 'question' });

  const desktop = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  desktop.on('pageerror', error => errors.push(error.message));
  try {
    await desktop.goto(server.url + '/#/today');
    await use(desktop.locator(`[data-today-primary][href="${deepRoute('identity', identityReading)}"]`));
    await desktop.locator('#wishes-prompt').waitFor();
    assert.equal((await api('identity')).question.id, pendingIdentity.question.id);
    assert.equal(await courseLink(desktop).getAttribute('href'), courseRoute(identityReading));
    await use(courseLink(desktop));
    const readingWorkspace = desktop.locator('#recovery-practice-workspace');
    await readingWorkspace.getByText(/Блок 2 из 4/u).waitFor();
    await answerRecovery(readingWorkspace, identityReading);
    await desktop.getByRole('link', { name: /Дальше · Представить себя/u }).waitFor();
  } finally { await desktop.close(); }
  await page.goto(server.url + '/#/today');
  await use(page.locator(`[data-today-primary][href="${courseRoute(identityWriting)}"]`));
  await page.reload();
  await workspace.getByText(/Блок 3 из 4/u).waitFor();
  await answerRecovery(workspace, identityWriting);
  await workspace.locator('[data-recovery-delayed-check] time').waitFor();
  const hearing = workspace.getByRole('link', { name: /^Дальше ·/u });
  assert.equal(await hearing.getAttribute('href'), courseRoute(listening));
  const beforeSkip = await api('progress/export');
  const practiceBeforeSkip = await api('identity');
  assert.equal(practiceBeforeSkip.question.id, pendingIdentity.question.id);
  const wordsBeforeSkip = await api(preparationApi(grammar));
  assert.equal(wordsBeforeSkip.revision, 0);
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
  const listeningLocation = parseHash(new URL(page.url()).hash);
  const mediaRun = listeningLocation.query.get('run');
  assert.ok(mediaRun);
  const identityCommand = (tab, action) => tab.waitForResponse(item =>
    item.url() === server.url + '/api/identity' && item.request().method() === 'POST' &&
    item.request().postDataJSON().action === action);
  const skipped = identityCommand(page, 'continue-course-final-text');
  await use(workspace.locator('[data-practice-action="final-text"]'));
  const skipResponse = await skipped;
  assert.equal(skipResponse.status(), 200);
  assert.equal(skipResponse.request().postDataJSON().answer, undefined);
  const resumedText = await skipResponse.json();
  assert.equal(resumedText.revision, practiceBeforeSkip.revision + 1);
  assert.equal(resumedText.question.id, practiceBeforeSkip.question.id);
  assert.deepEqual(resumedText.stats, practiceBeforeSkip.stats);
  await practice.locator('#wishes-prompt').waitFor();
  const skipLocation = parseHash(new URL(page.url()).hash);
  assert.equal(skipLocation.route, '#/identity');
  assert.deepEqual(Object.fromEntries(skipLocation.query), {
    course: 'final-text', session: '10', remaining: '10', run: mediaRun,
  });
  await assertPreparationBack(10, 10, mediaRun, page.locator('[data-sensei-session-back]'));
  await assertPreparationBack(10, 10, mediaRun, practice.getByRole('link', { name: 'К занятию Sensei', exact: true }));
  assert.deepEqual(await api(preparationApi(grammar)), wordsBeforeSkip);
  assert.deepEqual(courseEvidence(await api('progress/export')), courseEvidence(beforeSkip));
  assert.equal((await api(blockApi(listening))).feedback, null);
  await page.unroute(media);

  const finalDesktop = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  finalDesktop.on('pageerror', error => errors.push(error.message));
  try {
    await finalDesktop.goto(server.url + '/#/today');
    await use(finalDesktop.locator('[data-today-primary][href="#/identity?course=final"]'));
    const restoredPrompt = finalDesktop.locator('#wishes-prompt');
    await restoredPrompt.waitFor();
    assert.equal(await restoredPrompt.textContent(), practiceBeforeSkip.question.prompt);
    await finalDesktop.locator('[data-wishes-action="decline-course-final"]').waitFor();
    const saved = await api('identity?course=final');
    assert.equal(saved.revision, resumedText.revision);
    assert.equal(saved.question.id, practiceBeforeSkip.question.id);
    assert.equal(saved.canDeclineCourseFinal, true);
    await assertWidth(finalDesktop, 1280);

    const declined = identityCommand(page, 'decline-course-final');
    await use(practice.locator('[data-wishes-action="decline-course-final"]'));
    const declineResponse = await declined;
    assert.equal(declineResponse.status(), 200);
    assert.equal(declineResponse.request().postDataJSON().answer, undefined);
    const afterDecline = await declineResponse.json();
    assert.equal(afterDecline.revision, resumedText.revision + 1);
    assert.equal(afterDecline.question.id, practiceBeforeSkip.question.id);
    assert.deepEqual(afterDecline.stats, practiceBeforeSkip.stats);
    assert.equal(afterDecline.dueAt, practiceBeforeSkip.dueAt);
    assert.equal(afterDecline.canDeclineCourseFinal, undefined);
    await finalDesktop.goto(server.url + '/#/today');
    const firstWords = preparationHash(grammar) + '?' + new URLSearchParams({ origin: courseRoute(grammar) });
    await finalDesktop.locator(`[data-today-primary][href="${firstWords}"]`).waitFor();
  } finally { await finalDesktop.close(); }

  const afterText = await assertSessionBudget(page, 10, 10);
  assert.equal(afterText.steps[0].blockId, grammar.id);
  assert.deepEqual(afterText.steps[0].preparation, { phase: 'words', action: 'start' });
  await openSenseiPreparation(grammar, 'Слова', 'Изучить слова', 10, 10, mediaRun);
  await assertPreparationBack(10, 10, mediaRun);
  assert.deepEqual(await api(preparationApi(grammar)), wordsBeforeSkip);
  assert.deepEqual(courseEvidence(await api('progress/export')), courseEvidence(beforeSkip));
  await pressPreparation('skip-phase');
  await heading(preparation, 'Кандзи').waitFor();
  await pressPreparation('skip-phase');
  await heading(preparation, 'Итоги подготовки').waitFor();
  assert.deepEqual(courseEvidence(await api('progress/export')), courseEvidence(beforeSkip));
  await use(preparation.getByRole('link', { name: 'Перейти к грамматике', exact: true }));
  await heading(workspace, grammar.title).waitFor();
  assert.equal(parseHash(await back.getAttribute('href')).query.get('remaining'), '10');
  await answerRecovery(workspace, grammar);
  const afterAnswer = await api('progress/export');
  assert.equal(afterAnswer.recoveryPractice.attempts.length, beforeSkip.recoveryPractice.attempts.length + 1);
  assert.equal(afterAnswer.recoveryPractice.attempts.some(attempt => attempt.blockId === listening.id), false);
  assert.equal((await api(blockApi(grammar))).feedback.status, 'correct');
  await page.goto(server.url + '/#/today');
  await use(page.locator(`[data-today-primary][href="${deepRoute('objects', reading)}"]`));
  assert.equal(await courseLink(page).getAttribute('href'), courseRoute(reading));
  await use(courseLink(page));
  await heading(workspace, reading.title).waitFor();
  await assertWidth(page, 320);
  console.log('N5: отказ аудио на уроке 1, возобновление текстовой практики на другом устройстве и выход к словам урока 2 без зачёта и списания минут.');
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
    [390, page => optionalCardsScenario(page, course)], [390, backlogScenario], [320, page => continuationScenario(page, learningContent)],
    [320, page => sharedFinalScenario(page, learningContent)]];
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
