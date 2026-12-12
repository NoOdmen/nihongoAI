import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { progressFilename } from '../lib/profile.mjs';
import { launch } from './qa-server.mjs';

const externalPackage = process.env.NIHONGO_PLAYWRIGHT_PATH;
const { chromium } = await import(externalPackage
  ? pathToFileURL(resolve(externalPackage, 'index.mjs')).href
  : 'playwright-core');
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-plan-'));
const build = join(workspace, 'release');
const data = join(workspace, 'profile');
const root = resolve(import.meta.dirname, '..');
let server;
let browser;
const errors = [];

async function plan(page) {
  return page.evaluate(async () => {
    const response = await fetch('/api/study-plan');
    if (!response.ok) throw new Error(`GET /api/study-plan: ${response.status}`);
    return response.json();
  });
}

async function openPlan(page) {
  await page.getByRole('navigation').getByRole('link', { name: 'План занятия' }).click();
  await page.getByRole('heading', { level: 1, name: 'План занятия' }).waitFor();
}

function workloadRequest(url, level) {
  return url.pathname === '/api/n5-workload' && url.searchParams.get('level') === level;
}

function waitForWorkload(page, level) {
  return page.waitForResponse(response => workloadRequest(new URL(response.url()), level) && response.ok());
}

async function showN5Workload(page) {
  const pending = waitForWorkload(page, 'N5');
  await page.locator('#n5-workload summary').click();
  const select = page.getByLabel('Уровень для оценки нагрузки');
  if (await select.inputValue() !== 'N5') await select.selectOption('N5');
  await pending;
}

async function setReturningProfile(page) {
  const entryStatus = await page.evaluate(async () => {
    const { profileId, attemptContext, learningEntry: previousEntry } = await (await fetch('/api/session')).json();
    const response = await fetch('/api/learning-entry', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ profileId, attemptContext, previousEntry, path: 'returning', previousLevel: 'N4' }),
    });
    return response.status;
  });
  assert.equal(entryStatus, 200);
}

async function answer(page, value, correct) {
  const input = page.getByLabel('Ваш ответ');
  if (await input.count()) await input.fill(value);
  else await page.getByRole('radio', { name: value, exact: true }).check();
  await page.getByRole('button', { name: 'Проверить ответ' }).click();
  await page.locator('.feedback-title').getByText(correct ? 'Верно' : 'Есть ошибка', { exact: true }).waitFor();
}

async function advance(page) {
  await page.getByRole('button', { name: /^(Дальше|К результату)$/u }).click();
}

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  server = await launch(build, data);
  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(server.url);
  await openPlan(page);
  const initial = await plan(page);
  assert.ok(initial.steps.some(step => step.kind === 'diagnostic'), 'В новом профиле нужна диагностика');
  await page.locator('#plan-steps').getByRole('link', { name: 'Пройти диагностику' }).waitFor();

  const tenMinutes = page.locator('[data-action="plan-duration"][data-minutes="10"]');
  await tenMinutes.click();
  await assertEventually(async () => (await plan(page)).minutes === 10);
  await tenMinutes.waitFor();
  assert.equal(await tenMinutes.getAttribute('aria-pressed'), 'true');
  await page.locator('#plan-steps').getByRole('link', { name: 'Пройти диагностику' }).click();
  await page.getByRole('heading', { level: 1, name: 'Входная диагностика' }).waitFor();
  for (const [value, correct] of [['を・です', false], ['を', true], ['に・で', true]]) {
    await answer(page, value, correct);
    await advance(page);
  }
  await page.getByRole('heading', { name: 'Диагностика завершена' }).waitFor();
  await page.getByRole('link', { name: /Знакомство →/u }).click();
  await page.getByRole('heading', { level: 1, name: 'Знакомство' }).waitFor();
  await page.getByRole('button', { name: 'К упражнениям' }).click();
  await answer(page, 'を', false);
  await page.getByText('Задание сохранено в очереди повторения.').waitFor();

  await openPlan(page);
  const updated = await plan(page);
  assert.equal(updated.minutes, 10);
  assert.ok(!updated.steps.some(step => step.kind === 'diagnostic'), 'Завершённая диагностика не должна предлагаться снова');
  const recommendationLinks = page.locator('#plan-steps a[href^="#/review"], #plan-steps a[href^="#/lesson/"]');
  const hrefs = await recommendationLinks.evaluateAll(links => links.map(link => link.getAttribute('href')));
  assert.ok(hrefs.length, 'План должен предложить повторение ошибки или незавершённый урок');
  for (const href of hrefs) {
    await page.locator('#plan-steps').locator(`a[href="${href}"]`).first().click();
    await page.getByRole('heading', { level: 1, name: href.startsWith('#/review') ? 'Повторение ошибок' : 'Знакомство' }).waitFor();
    await openPlan(page);
  }

  const port = new URL(server.url).port;
  await server.stop();
  server = await launch(build, data, port);
  await page.reload();
  await page.getByRole('heading', { level: 1, name: 'План занятия' }).waitFor();
  const restored = await plan(page);
  assert.equal(restored.minutes, 10);
  assert.deepEqual(restored.steps, updated.steps);
  assert.equal(await page.locator('[data-action="plan-duration"][data-minutes="10"]').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await page.locator('#plan-steps a[href^="#/review"], #plan-steps a[href^="#/lesson/"]').evaluateAll(links => links.map(link => link.getAttribute('href'))), hrefs);
  await setReturningProfile(page);
  await page.goto(server.url + '/#/recovery/grammar');
  const level = page.getByLabel('Уровень для первого задания');
  await level.waitFor();
  assert.equal(await level.inputValue(), 'N4');
  await page.setViewportSize({ width: 320, height: 844 });
  await openPlan(page);
  const [defaultWorkload] = await Promise.all([
    waitForWorkload(page, 'N4'),
    page.getByText('Практика по темам N4', { exact: true }).click(),
  ]);
  assert.equal((await defaultWorkload.json()).level, 'N4');
  const workload = page.locator('#n5-workload-results');
  await workload.getByText(/Оценка охватывает текущую карту N4/u).waitFor();
  const workloadLevel = page.getByLabel('Уровень для оценки нагрузки');
  assert.equal(await workloadLevel.inputValue(), 'N4');
  const [workloadResponse] = await Promise.all([waitForWorkload(page, 'N5'), workloadLevel.selectOption('N5')]);
  const { level: selectedLevel, summary, workload: { checks, audioChecks, audioPractice, unavailableSpeakingChecks } } =
    await workloadResponse.json();
  assert.equal(selectedLevel, 'N5');
  assert.equal((await (await page.request.get(server.url + '/api/learning-entry')).json()).learningEntry.previousLevel, 'N4');
  const number = new Intl.NumberFormat('ru-RU');
  await workload.getByText(new RegExp(`Проверить — ${number.format(summary.check)} ·`, 'u')).waitFor();
  await workload.getByText(new RegExp(`Текстовые задания для проверки навыков — ${number.format(checks.count)} · Пока мало замеров`, 'u')).waitFor();
  await workload.getByText(new RegExp(`Аудиозадания для проверки навыков — ${number.format(audioChecks.count)} · Пока мало замеров`, 'u')).waitFor();
  await workload.getByText(new RegExp(`Слуховые блоки для практики — ${number.format(audioPractice.count)}`, 'u')).waitFor();
  await workload.getByText(/Аудиозадания для проверки навыков.*\(только ответы\)/u).waitFor();
  await workload.getByText('Замеров «прослушивание и ответ» — 0, дней с замерами — 0.', { exact: true }).waitFor();
  assert.ok(unavailableSpeakingChecks > 0);
  await workload.getByText(new RegExp(`Устных заданий сейчас недоступно — ${number.format(unavailableSpeakingChecks)}`, 'u')).waitFor();
  const speakingSkill = workload.locator('li').filter({ hasText: /^Говорение · Нужна проверка/u }).first();
  await speakingSkill.getByText('Локальное распознавание речи сейчас недоступно.', { exact: true }).waitFor();
  assert.equal(await workload.locator('a[href^="#/recovery/speaking"]').count(), 0);
  await workload.getByText(/Ответы в обычных уроках/u).waitFor();
  await workload.getByText(/Ответы в пошаговых уроках/u).waitFor();
  const introLesson = workload.locator('[data-n5-lesson]').filter({ has: page.locator('a[href="#/lesson/introductions?classic=1"]') });
  await introLesson.getByText(/Обычный урок · В процессе/u).waitFor();
  await workload.locator('[data-n5-transfer]').filter({ hasText: 'Вопрос на волонтёрской встрече' })
    .getByText(/Откроется через три дня после урока/u).waitFor();
  await introLesson.getByRole('link', { name: 'Знакомство', exact: true }).click();
  await page.getByRole('heading', { level: 1, name: 'Знакомство' }).waitFor();
  await openPlan(page);
  assert.equal((await plan(page)).minutes, 10);
  // Keep the real plan and check estimates with enough listening data and sparse speaking data.
  await page.route(url => workloadRequest(url, 'N5'), async route => {
    const response = await route.fetch();
    const snapshot = await response.json();
    snapshot.workload.audioChecksTotal = {
      count: snapshot.workload.audioChecks.count, samples: 5, days: 3,
      estimate: { medianMs: 180000, lowerMs: 120000, upperMs: 240000 },
    };
    snapshot.workload.speakingChecks = {
      count: snapshot.workload.unavailableSpeakingChecks, samples: 1, days: 1, estimate: null,
    };
    snapshot.workload.unavailableSpeakingChecks = 0;
    for (const topic of snapshot.topics) {
      const speaking = topic.skills.find(skill => skill.id === 'speaking');
      if (speaking) speaking.checkAvailable = true;
    }
    await route.fulfill({ response, json: snapshot });
  }, { times: 1 });
  await showN5Workload(page);
  await workload.getByText(/Аудиозадания для проверки навыков.*Ориентир.*\(прослушивание и ответ\)/u).waitFor();
  await workload.getByText('Замеров «прослушивание и ответ» — 5, дней с замерами — 3.', { exact: true }).waitFor();
  assert.equal(await workload.getByText(/Аудиозадания для проверки навыков.*\(только ответы\)/u).count(), 0);
  await workload.getByText(/Устные задания для проверки навыков.*Длительность реплик.*Пока мало замеров/u).waitFor();
  await workload.getByText('Реплик с замером — 1, дней с замерами — 1.', { exact: true }).waitFor();
  await workload.getByText(/Подготовка и ожидание распознавания остаются за пределами оценки/u).waitFor();
  await workload.locator('a[href="#/recovery/speaking?level=N5&topic=introductions"]').waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
  await workload.locator('a[href="#/recovery/grammar?level=N5&topic=introductions"]').click();
  await level.waitFor();
  assert.equal(await level.inputValue(), 'N4');
  await page.getByText('Тема «Знакомство» · N5', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Начать общую проверку навыка', exact: true }).waitFor();
  const [started] = await Promise.all([
    page.waitForRequest(request => request.method() === 'POST' && request.url().includes('/api/recovery?')),
    page.getByRole('button', { name: 'Проверить эту тему', exact: true }).click(),
  ]);
  assert.equal(started.postDataJSON().topicId, 'introductions');
  assert.equal(started.postDataJSON().level, 'N5');
  await page.getByRole('heading', { name: /Проверочное задание/u }).waitFor();
  await page.getByText('Тема «Знакомство» · N5', { exact: true }).waitFor();
  await page.getByRole('radio').first().check();
  await page.getByRole('button', { name: 'Проверить ответ', exact: true }).click();
  await page.getByRole('heading', { name: /Результат задания/u }).waitFor();
  await page.reload();
  await page.getByRole('heading', { name: /Результат задания/u }).waitFor();
  await page.getByText('Тема «Знакомство» · N5', { exact: true }).waitFor();
  await openPlan(page);
  await showN5Workload(page);
  await workload.getByRole('link', { name: 'Продолжить проверку', exact: true }).click();
  await page.getByRole('heading', { name: /Результат задания/u }).waitFor();
  await page.getByRole('button', { name: 'Продолжить', exact: true }).click();
  const end = page.getByRole('heading', { name: /Результаты проверки/u });
  const skip = page.getByRole('button', { name: 'Пропустить', exact: true });
  const finishRecovery = async () => {
    for (let count = 0; count < 10; count++) {
      await end.or(skip).waitFor();
      if (await end.isVisible()) break;
      await skip.click();
      await page.getByRole('button', { name: 'Продолжить', exact: true }).click();
    }
    await end.waitFor();
  };
  await finishRecovery();
  await page.getByText('Результат относится к этой теме. Общий диапазон навыка оценивается отдельно.', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Начать общую проверку навыка', exact: true }).click();
  await page.getByRole('heading', { name: /Проверочное задание/u }).waitFor();
  const generalPrompt = await page.locator('#recovery-prompt').textContent();
  await page.goto(server.url + '/#/recovery/grammar?level=N5&topic=cafe-order');
  await page.getByText(/После текущей проверки можно выбрать тему/u).waitFor();
  assert.equal(await page.locator('#recovery-prompt').textContent(), generalPrompt);
  assert.equal(await page.getByRole('button', { name: 'Проверить эту тему', exact: true }).count(), 0);
  await finishRecovery();
  await page.getByRole('button', { name: 'Проверить эту тему', exact: true }).waitFor();
  await openPlan(page);
  assert.equal((await plan(page)).minutes, 10);

  const { units: [referenceTransfer] } = JSON.parse(await readFile(join(root, 'knowledge', 'recovery-transfer.json'), 'utf8'));
  const practiceRows = [];
  for (const skill of ['grammar', 'reading', 'writing']) {
    const { version, blocks: [block] } = JSON.parse(await readFile(join(root, 'knowledge', `recovery-n5-reference-${skill}.json`), 'utf8'));
    practiceRows.push({ version, blockId: block.id, exerciseId: block.exercise.id,
      answer: block.exercise.answers[0], requestId: randomUUID() });
  }
  for (const practiceRow of practiceRows) {
    const practiceUrl = server.url + '/api/recovery-practice';
    const opened = await page.request.get(practiceUrl, { params: { block: practiceRow.blockId } });
    assert.ok(opened.ok());
    const { profileId, attemptContext, attemptRevision } = await opened.json();
    const response = await page.request.post(practiceUrl, {
      data: { ...practiceRow, profileId, attemptContext, attemptRevision },
    });
    assert.ok(response.ok());
    assert.equal((await response.json()).feedback.status, 'correct');
  }
  const topicTransfer = workload.locator('[data-n5-topic-transfer]').filter({ hasText: referenceTransfer.title });
  const topicDelayed = workload.locator('[data-n5-topic-delayed]');
  const topicTime = workload.locator('[data-n5-topic-delayed-time]');
  await showN5Workload(page);
  await topicDelayed.getByText('1', { exact: true }).waitFor();
  await topicDelayed.filter({ hasText: 'Пока мало замеров для оценки времени' }).waitFor();
  await topicTime.filter({ hasText: 'Измеренных проверок — 0, дней с замерами — 0.' }).waitFor();
  await topicTransfer.filter({ hasText: 'Ожидает срока' }).locator('time').waitFor();
  assert.equal(await topicTransfer.getByRole('link').count(), 0);
  {
    using database = new DatabaseSync(join(data, progressFilename));
    const earlier = new Date(Date.now() - 4 * 86400_000).toISOString();
    const update = database.prepare('UPDATE recovery_practice_attempts SET created_at = ? WHERE request_id = ?');
    for (const { requestId } of practiceRows) assert.equal(update.run(earlier, requestId).changes, 1);
  }
  await page.reload();
  await showN5Workload(page);
  await topicTransfer.filter({ hasText: 'Доступна' }).locator('time').waitFor();
  const checkLink = topicTransfer.getByRole('link', { name: 'Открыть тематическую проверку' });
  assert.equal(await checkLink.getAttribute('href'), '#/transfers/' + referenceTransfer.topicId);
  await checkLink.press('Enter');
  await page.getByRole('heading', { name: referenceTransfer.exercise.prompt, exact: true }).waitFor();
  const submissions = [];
  await page.route('**/api/transfers', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    submissions.push(route.request().postDataJSON());
    if (submissions.length !== 1) return route.continue();
    const response = await route.fetch();
    assert.equal(response.status(), 200);
    await route.abort('connectionreset');
  });
  await page.getByRole('textbox', { name: 'Ваш ответ' }).fill(referenceTransfer.exercise.answers[0]);
  await page.getByRole('button', { name: 'Проверить ответ', exact: true }).press('Enter');
  await page.getByRole('button', { name: 'Повторить отправку', exact: true }).press('Enter');
  await page.locator('.feedback-title').getByText('Самостоятельная проверка пройдена', { exact: true }).waitFor();
  assert.equal(submissions.length, 2);
  assert.deepEqual(submissions[1], submissions[0]);
  const { requestId, activeAnswerMs } = submissions[0];
  assert.ok(Number.isInteger(activeAnswerMs) && activeAnswerMs >= 1 && activeAnswerMs <= 900000);
  {
    using database = new DatabaseSync(join(data, progressFilename));
    const timings = database.prepare('SELECT request_id, active_ms FROM recovery_transfer_answer_times').all();
    assert.equal(timings.length, 1);
    assert.equal(timings[0].request_id, requestId);
    assert.equal(timings[0].active_ms, activeAnswerMs);
  }
  await page.unroute('**/api/transfers');
  await openPlan(page);
  await showN5Workload(page);
  await topicTransfer.filter({ hasText: 'Самостоятельная проверка пройдена' }).waitFor();
  assert.equal(await topicTransfer.getByRole('link').count(), 0);
  await topicDelayed.getByText('0', { exact: true }).waitFor();
  await topicTime.filter({ hasText: 'Измеренных проверок — 1, дней с замерами — 1.' }).waitFor();
  assert.equal((await plan(page)).minutes, 10);
  await page.route('**/api/study-activity?*', async route => {
    const response = await route.fetch();
    const snapshot = await response.json();
    snapshot.days.at(-1).speakingTime = { attempts: 2, speechMs: 12000 };
    await route.fulfill({ response, json: snapshot });
  }, { times: 1 });
  await page.getByRole('navigation').getByRole('link', { name: 'Прогресс', exact: true }).click();
  await page.locator('[data-study-activity-speaking-time]').filter({ hasText: /Длительность реплик.*Замеров: 2/u }).waitFor();
  await page.getByText('Темп по видам работы', { exact: true }).click();
  await page.locator('[data-study-activity-pace-kind="topicDelayed"]')
    .filter({ hasText: 'Отложенные проверки по темам' })
    .getByText('Заданий с замером: 1 · Дней: 1', { exact: true }).waitFor();

  await server.stop();
  server = await launch(build, join(workspace, 'returning-profile'));
  await page.goto(server.url);
  await setReturningProfile(page);
  await openPlan(page);
  await tenMinutes.click();
  await assertEventually(async () => (await plan(page)).minutes === 10);
  const { lessons } = JSON.parse(await readFile(join(root, 'public', 'course.json'), 'utf8'));
  const queued = lessons.flatMap(lesson => lesson.exercises).filter(exercise => exercise.kind === 'input').slice(0, 5);
  assert.equal(queued.length, 5);
  const queuedResults = await page.evaluate(async exerciseIds => {
    const results = [];
    for (const exerciseId of exerciseIds) {
      const sessionResponse = await fetch('/api/session');
      if (!sessionResponse.ok) throw new Error('GET /api/session: ' + sessionResponse.status);
      const session = await sessionResponse.json();
      const response = await fetch('/api/attempts', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          exerciseId, mode: 'lesson', answer: 'んんん', requestId: crypto.randomUUID(),
          attemptContext: session.attemptContext, attemptRevision: session.attemptRevisions[exerciseId] ?? 0,
        }),
      });
      results.push(response.ok && (await response.json()).result.correct === false);
    }
    return results;
  }, queued.map(exercise => exercise.id));
  assert.deepEqual(queuedResults, [true, true, true, true, true]);
  await page.goto(server.url + '/#/today');
  const recoveryHref = page.locator('#today-next-recovery a[href="#/recovery/grammar"]');
  await recoveryHref.waitFor();
  assert.equal(await page.locator('[data-today-primary]').count(), 1);
  await page.getByRole('link', { name: 'Повторить ошибки', exact: true }).waitFor();
  await recoveryHref.click();
  await level.waitFor();
  assert.equal(await level.inputValue(), 'N4');
  assert.equal(await page.locator('#recovery-prompt').count(), 0);
  await page.getByRole('button', { name: 'Начать проверку', exact: true }).click();
  await page.getByRole('heading', { name: /Проверочное задание/u }).waitFor();
  const savedQuestion = await page.locator('#recovery-prompt').textContent();
  await page.goto(server.url + '/#/today');
  await page.reload();
  await recoveryHref.click();
  await page.getByRole('heading', { name: /Проверочное задание/u }).waitFor();
  assert.equal(await page.locator('#recovery-prompt').textContent(), savedQuestion);

  const writingTopic = 'n5-movement-and-existence';
  const writingCheck = '/#/recovery/writing?level=N5&topic=' + writingTopic;
  const unlisted = [
    '朝ご飯のあと、歩いて本屋へ行きます。',
    'バス停のうしろには白い自動販売機があります。',
    'いぬはげんかんのまえにいます。',
    '午後二時になったら、この建物を出ます。',
  ];
  await page.goto(server.url + writingCheck);
  for (let visit = 0; visit < 2; visit++) {
    await page.getByRole('button', { name: 'Проверить эту тему', exact: true }).click();
    for (const value of unlisted.slice(visit * 2, visit * 2 + 2)) {
      await page.getByLabel('Ваш ответ').fill(value);
      await page.getByRole('button', { name: 'Проверить ответ', exact: true }).click();
      await page.getByText('Нужно сверить', { exact: true }).waitFor();
      await page.getByText(value, { exact: true }).waitFor();
      await page.getByRole('button', { name: 'Продолжить', exact: true }).click();
    }
    await page.getByRole('heading', { name: /Результаты проверки/u }).waitFor();
    const saved = await (await fetch(server.url + '/api/recovery?skill=writing')).json();
    assert.deepEqual(saved.result.checkedBands, [
      { level: 'N5', correct: 0, incorrect: 0, skipped: 0, review: 2, practiceCorrect: 0, practiceIncorrect: 0 },
    ]);
  }
  await page.getByText(/Для проверки этой темы нужны новые независимые задания/u).waitFor();
  const exportHistory = async () => (await fetch(server.url + '/api/progress/export')).json();
  const baseline = await exportHistory();
  await openPlan(page);
  await showN5Workload(page);
  const writing = workload.getByRole('heading', { name: /Движение, существование людей и предметов/u })
    .locator('..').locator('.coverage-skill-list > li').filter({ hasText: /^Письмо · Нужна проверка/u });
  await writing.getByText('Для проверки нужны новые независимые задания.', { exact: true }).waitFor();
  await writing.getByRole('link', { name: 'Открыть практику', exact: true }).click();
  const practiceTitle = 'Сообщить, куда идёшь и что находится рядом';
  await page.getByRole('heading', { name: practiceTitle, exact: true }).waitFor();
  assert.deepEqual(await exportHistory(), baseline);
  await page.getByRole('button', { name: 'Попробовать', exact: true }).click();
  await page.getByLabel('Ваш ответ').fill('図書館を出て、公園に行きます。公園の池のそばに大きなベンチがあります。');
  await page.getByRole('button', { name: 'Проверить ответ', exact: true }).click();
  await page.getByText('Верно', { exact: true }).waitFor();
  const practiced = await exportHistory();
  assert.deepEqual(practiced.recovery, baseline.recovery);
  assert.deepEqual(practiced.memory, baseline.memory);
  await page.reload();
  await page.getByRole('heading', { name: practiceTitle, exact: true }).waitFor();
  await openPlan(page);
  await showN5Workload(page);
  await writing.getByRole('link', { name: 'Открыть практику', exact: true }).waitFor();
  assert.equal(await writing.locator('a[href^="#/recovery/writing"]').count(), 0);
  assert.deepEqual(errors, []);
  console.log('План: ручная длительность, сохранённый шаг, точечная диагностика, отложенная проверка и переход к практике после исчерпания проб N5.');
} finally {
  if (browser) await browser.close();
  if (server) await server.stop();
  await rm(workspace, { force: true, recursive: true, maxRetries: 3 });
}

async function assertEventually(predicate) {
  for (let attempt = 0; attempt < 50; attempt++) {
    if (await predicate()) return;
    await new Promise(resolveWait => setTimeout(resolveWait, 100));
  }
  assert.fail('Изменение плана не сохранилось');
}
