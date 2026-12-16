import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { launch } from './qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const playwright = process.env.NIHONGO_PLAYWRIGHT_PATH;
const { chromium } = await import(playwright
  ? pathToFileURL(resolve(playwright, 'index.mjs')).href : 'playwright-core');
const shared = process.argv[2] === '--shared-release';
if (shared && !process.argv[3]) throw Error('Укажите путь к общей сборке');
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-returning-cycle-'));
const build = shared ? resolve(process.argv[3]) : join(workspace, 'release');
const profile = join(workspace, 'profile');

const level = 'N4';
const topicId = 'n4-requests-help-and-actions';
const skillId = 'grammar';
const blockId = 'practice-variant-' + topicId + '-repair-offer';
const entry = { path: 'returning', previousLevel: level, target: { topicId, skillId } };
const query = new URLSearchParams({ level, topic: topicId });
const checkPath = 'recovery?skill=' + skillId + '&' + query;
const checkHash = '#/recovery/' + skillId + '?' + query;
const practicePath = 'recovery-practice?' + new URLSearchParams({ block: blockId });
const practiceHash = '#/recovery-practice/' + blockId;
const todayPath = 'study-plan?mode=today';

const errors = [];
let server, browser;
const recovery = page => page.locator('#recovery-workspace');
const practice = page => page.locator('#recovery-practice-workspace');
const button = (area, name) => area.getByRole('button', { name, exact: true });
const primary = page => page.locator('[data-today-primary]');
const click = (page, locator) => page.viewportSize().width === 320 ? locator.tap() : locator.click();

async function api(path) {
  const response = await fetch(server.url + '/api/' + path);
  assert.equal(response.status, 200, path);
  return response.json();
}

async function newPage(width) {
  const mobile = width === 320;
  const context = await browser.newContext({
    viewport: { width, height: 840 }, hasTouch: mobile, isMobile: mobile, serviceWorkers: 'block',
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.stack ?? error.message));
  return page;
}

async function observe(page, path, method, perform) {
  const waiting = page.waitForResponse(response => response.url() === server.url + '/api/' + path &&
    response.request().method() === method);
  const [response] = await Promise.all([waiting, perform()]);
  const view = await response.json();
  assert.equal(response.status(), 200, path + ' · ' + (view.error ?? response.status()));
  return { view, sent: method === 'GET' ? undefined : response.request().postDataJSON() };
}

async function layout(page, control) {
  await control.scrollIntoViewIfNeeded();
  const { width, height } = page.viewportSize();
  assert.deepEqual(await page.evaluate(() => ({
    width: window.innerWidth, fits: document.documentElement.scrollWidth <= document.documentElement.clientWidth,
  })), { width, fits: true });
  assert.equal(await control.isVisible(), true);
  assert.equal(await control.isEnabled(), true);
  const box = await control.boundingBox();
  assert.ok(box && box.width > 0 && box.height > 0 && box.x >= 0 && box.x + box.width <= width &&
    box.y < height && box.y + box.height > 0, 'Кнопка доступна в видимой области');
}

async function openToday(page, reload = false) {
  const nav = page.locator('#nav a[href="#/today"]');
  const { view } = await observe(page, todayPath, 'GET', () => reload ? page.reload() : click(page, nav));
  assert.equal(new URL(page.url()).hash, '#/today');
  return view;
}

async function fromToday(page, plan, expected) {
  const step = plan.steps[0];
  const attrs = step && [step.kind, step.action ?? null, step.topicId, step.skillId, step.level, step.blockId ?? null];
  const teaching = expected === 'repair';
  assert.deepEqual(attrs, [
    teaching ? 'recovery-practice' : 'recovery-check',
    teaching ? null : expected, topicId, skillId, level, teaching ? blockId : null,
  ], 'Первый шаг «Сегодня» для этапа ' + expected + ': ' + JSON.stringify(step));
  const destination = teaching ? practiceHash : checkHash;
  const cta = primary(page);
  await cta.waitFor();
  assert.equal(await cta.getAttribute('href'), destination, 'Ссылка первого шага «Сегодня» для этапа ' + expected);
  await layout(page, cta);
  const { view } = await observe(page, teaching ? practicePath : checkPath, 'GET', () => click(page, cta));
  assert.equal(new URL(page.url()).hash, destination);
  return view;
}

function position(view) {
  return [view.profileId, view.version, view.revision, view.skillId, view.targetTopic?.id, view.question?.id];
}

async function assertQuestion(page, view, probe) {
  assert.equal(view.step, 'question');
  assert.deepEqual([view.targetTopic.id, view.targetTopic.level, view.question.id, view.question.practice],
    [topicId, level, probe.id, false]);
  for (const key of ['answers', 'expected', 'explanation']) assert.equal(Object.hasOwn(view.question, key), false, key);
  const area = recovery(page);
  await area.getByText(probe.prompt, { exact: true }).waitFor();
  assert.equal(view.question.ja, probe.ja);
  assert.equal(await area.locator('.prompt-ja[lang="ja"]').innerText(), probe.ja);
  assert.deepEqual(view.question.options, probe.options);
  for (const option of probe.options) {
    assert.equal(await area.getByRole('radio', { name: option, exact: true }).isChecked(), false);
  }
  await layout(page, button(area, 'Проверить ответ'));
}

async function startCheck(page) {
  const start = button(recovery(page), 'Проверить эту тему');
  await layout(page, start);
  const { view, sent } = await observe(page, checkPath, 'POST', () => click(page, start));
  assert.deepEqual([sent.action, sent.level, sent.topicId, sent.skillId], ['start', level, topicId, skillId]);
  assert.equal(sent.purpose, undefined);
  assert.equal(view.progress.limit, 2);
  return view;
}

async function choose(page, area, answer) {
  const option = area.getByRole('radio', { name: answer, exact: true });
  await click(page, option);
  assert.equal(await option.isChecked(), true);
}

async function answerAndAdvance(page, view, probe, answer, status) {
  const area = recovery(page);
  await choose(page, area, answer);
  const { view: feedback, sent } = await observe(page, checkPath, 'POST', () => click(page, button(area, 'Проверить ответ')));
  assert.deepEqual([sent.exerciseId, feedback.step, feedback.feedback.status, feedback.revision],
    [probe.id, 'feedback', status, view.revision + 1]);
  assert.equal(sent.attemptContext, view.attemptContext);
  const label = status === 'correct' ? 'Верно' : 'Разберём ответ';
  const title = area.locator('.feedback-title');
  await title.waitFor();
  assert.equal(await title.innerText(), label);
  if (status === 'incorrect') {
    assert.equal(feedback.feedback.expected, probe.answers[0]);
    await area.locator('.feedback').getByText(probe.explanation, { exact: true }).waitFor();
  }
  return (await observe(page, checkPath, 'POST', () => click(page, button(area, 'Продолжить')))).view;
}

function summary(view, probes, statuses) {
  assert.equal(view.step, 'complete');
  assert.equal(view.result.targetTopic.id, topicId);
  assert.equal(view.result.highestSupportedLevel, null);
  assert.deepEqual(view.result.attempts.map(({ exerciseId, status, practice }) => [exerciseId, status, practice]),
    probes.map(({ id }, index) => [id, statuses[index], false]));
}

const workload = level => api('n5-workload?' + new URLSearchParams({ level, timeZone: 'UTC' }));
const chosen = data => data.topics.find(topic => topic.id === topicId).skills.find(skill => skill.id === skillId);
const unrelated = data => data.topics.flatMap(({ id, skills }) => skills
  .filter(skill => id !== topicId || skill.id !== skillId)
  .map(skill => [id, skill.id, skill.status, skill.freshProbes, Boolean(skill.activeCheck)]));

try {
  if (!shared) execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  const bank = JSON.parse(await readFile(join(build, 'knowledge', 'recovery-n4-minna-14-grammar.json'), 'utf8'));
  const [requestProbe, missedOffer, ongoingProbe, freshOffer] = [1, 2, 3, 4].map(position =>
    bank.questions.find(probe => probe.id === 'recovery-n4-minna-14-grammar-0' + position));
  const offer = '掃除しましょうか';
  const mistakenAnswer = '運んでください';
  assert.ok(missedOffer.options.includes(mistakenAnswer) && !missedOffer.answers.includes(mistakenAnswer));
  assert.match(missedOffer.answers[0], /ましょうか$/u);
  assert.match(freshOffer.answers[0], /ましょうか$/u);

  server = await launch(build, profile);
  const port = new URL(server.url).port;
  const before = await api('progress/export');
  const courseBefore = (await api('session')).state;
  const earlier = unrelated(await workload('N5'));
  const originalWork = await workload('N4');
  const otherSkills = unrelated(originalWork);
  const freshCount = chosen(originalWork).freshProbes;
  assert.ok(earlier.length > 0 && otherSkills.some(([id]) => id === topicId));
  assert.equal(chosen(originalWork).status, 'check');
  assert.equal(freshCount, 4);

  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true });
  const desktop = await newPage(1440);
  const phone = await newPage(320);
  await desktop.goto(server.url + '/#/');
  const form = desktop.locator('#learning-entry');
  await button(form, 'Я уже изучал японский').click();
  await button(form, 'Выбрать тему и навык').click();
  await form.getByLabel('Уровень темы', { exact: true }).selectOption(level);
  await form.getByLabel('Тема', { exact: true }).selectOption(topicId);
  await form.getByLabel('Навык', { exact: true }).selectOption(skillId);
  const { view: selected } = await observe(desktop, 'learning-entry', 'PUT', () => button(form, 'Сохранить маршрут').click());
  assert.deepEqual(selected.learningEntry, entry);
  await form.getByText('Пропущенные темы и навыки остаются без зачёта.', { exact: true }).waitFor();
  assert.deepEqual(await api('progress/export'), { ...before, preferences: { ...before.preferences, learningEntry: entry } });
  assert.equal(chosen(await workload('N4')).freshProbes, freshCount);

  const firstView = await fromToday(desktop, await openToday(desktop), 'start');
  assert.equal(firstView.step, 'intro');
  const first = await startCheck(desktop);
  await assertQuestion(desktop, first, requestProbe);
  const second = await answerAndAdvance(desktop, first, requestProbe, requestProbe.answers[0], 'correct');
  await assertQuestion(desktop, second, missedOffer);
  assert.equal(second.progress.answered, 1);

  await phone.goto(server.url + '/#/');
  const mobile = await fromToday(phone, await openToday(phone), 'resume');
  assert.deepEqual(position(mobile), position(second));
  assert.deepEqual(mobile.question, second.question);
  await assertQuestion(phone, mobile, missedOffer);
  assert.equal(mobile.progress.answered, 1);

  // The desktop returns through Today after the restart. The phone never writes an answer.
  const resumePlan = await openToday(desktop);
  assert.equal(resumePlan.steps[0]?.action, 'resume');
  await server.stop();
  server = undefined;
  server = await launch(build, profile, port);
  const resumed = await fromToday(desktop, await openToday(desktop, true), 'resume');
  assert.deepEqual(position(resumed), position(mobile));
  assert.deepEqual(resumed.question, mobile.question);
  assert.notEqual(resumed.attemptContext, mobile.attemptContext);
  await assertQuestion(desktop, resumed, missedOffer);

  const gap = await answerAndAdvance(desktop, resumed, missedOffer, mistakenAnswer, 'incorrect');
  summary(gap, [requestProbe, missedOffer], ['correct', 'incorrect']);
  await recovery(desktop).locator('.recovery-bands').getByText(/верно 1 · к разбору 1/u).waitFor();
  assert.ok(gap.result.recommendedBlocks.some(item =>
    item.topicId === topicId && item.reason === 'gap' && item.practiceBlockId === blockId));
  let work = chosen(await workload('N4'));
  assert.equal(work.status, 'practice');
  assert.equal(work.freshProbes, freshCount - 2);

  const repairPlan = await openToday(desktop);
  assert.match(repairPlan.steps[0]?.reason ?? '', /Разберите ошибку в выбранной теме/u);
  const teaching = await fromToday(desktop, repairPlan, 'repair');
  assert.equal(teaching.block.id, blockId);
  assert.equal(teaching.block.skillId, skillId);
  assert.equal(teaching.feedback, null);
  assert.match(teaching.block.explanation, /ましょうか.*сам/u);
  assert.equal(teaching.variants.baseId, 'practice-n4-minna-14-grammar');
  assert.equal(teaching.variants.basePassed, false);
  assert.equal(teaching.route, undefined);
  const mobileRepair = await fromToday(phone, await openToday(phone), 'repair');
  assert.deepEqual(mobileRepair.block, teaching.block);
  await layout(phone, button(practice(phone), 'Попробовать'));
  const training = practice(desktop);
  await training.locator('[data-lesson-sound-zone]').filter({ hasText: /ましょうか.*сам/u }).waitFor();
  await button(training, 'Попробовать').click();
  const exercise = teaching.block.exercise;
  assert.equal(exercise.id, blockId + '-exercise');
  assert.equal(exercise.ja, '猫の部屋を＿＿。');
  assert.ok(exercise.options.includes(offer) && exercise.options.includes('掃除してください'));
  assert.equal(Object.hasOwn(exercise, 'answers'), false);
  await training.getByText(exercise.prompt, { exact: true }).waitFor();
  await choose(desktop, training, offer);
  const { view: repaired, sent: repairedCommand } = await observe(desktop, practicePath, 'POST',
    () => button(training, 'Проверить ответ').click());
  assert.equal(repairedCommand.exerciseId, exercise.id);
  assert.equal(repaired.feedback.status, 'correct');
  await training.locator('.feedback-title').waitFor();
  work = chosen(await workload('N4'));
  assert.equal(work.status, 'recheck');
  assert.equal(work.freshProbes, freshCount - 2);

  await fromToday(desktop, await openToday(desktop), 'recheck');
  // The second pair includes a new prompt testing the same offer/request distinction that caused the error.
  const fresh = await startCheck(desktop);
  await assertQuestion(desktop, fresh, ongoingProbe);
  const last = await answerAndAdvance(desktop, fresh, ongoingProbe, ongoingProbe.answers[0], 'correct');
  await assertQuestion(desktop, last, freshOffer);
  const confirmed = await answerAndAdvance(desktop, last, freshOffer, freshOffer.answers[0], 'correct');
  summary(confirmed, [ongoingProbe, freshOffer], ['correct', 'correct']);
  await recovery(desktop).locator('.recovery-bands').getByText(/верно 2 · к разбору 0/u).waitFor();

  const done = await openToday(desktop);
  assert.equal(done.ending?.status, 'entry-check-exhausted');
  assert.equal(done.ending.selectedLevel, level);
  assert.match(done.ending.reason, /Доступные пробы выбранного навыка пройдены/u);
  await primary(desktop).waitFor();
  assert.equal(await primary(desktop).innerText(), 'Посмотреть другие темы');
  assert.match(await primary(desktop).getAttribute('href'), /^#\/coverage\?level=N4(?:&|$)/u);

  const after = await api('progress/export');
  assert.deepEqual(after.preferences.learningEntry, entry);
  assert.deepEqual(after.recovery.sessions.map(({ skillId, targetTopic, attempts }) =>
    [skillId, targetTopic.id, attempts.map(({ exerciseId }) => exerciseId)]), [
    [skillId, topicId, [requestProbe.id, missedOffer.id]], [skillId, topicId, [ongoingProbe.id, freshOffer.id]],
  ]);
  assert.deepEqual(after.recoveryPractice.attempts.map(({ blockId, status }) => [blockId, status]), [[blockId, 'correct']]);
  assert.deepEqual((await api('session')).state, courseBefore);
  assert.deepEqual(unrelated(await workload('N5')), earlier);
  const finalWork = await workload('N4');
  assert.deepEqual(unrelated(finalWork), otherSkills);
  assert.equal(chosen(finalWork).status, 'confirmed');
  assert.equal(chosen(finalWork).freshProbes, 0);
  assert.deepEqual(errors, []);
  console.log('Возвращение с N4 · 1440 → 320 → 1440 через «Сегодня» и перезапуск. Ошибка в предложении помощи → уборка комнаты с кошками → две свежие верные пробы.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
