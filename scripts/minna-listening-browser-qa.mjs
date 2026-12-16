import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadLearningContent } from '../lib/learning-content.mjs';
import { recoveryPracticeKey } from '../lib/recovery-practice.mjs';
import { launch } from './qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const playwright = process.env.NIHONGO_PLAYWRIGHT_PATH;
const { chromium } = await import(playwright
  ? pathToFileURL(resolve(playwright, 'index.mjs')).href : 'playwright-core');
const authored = await Promise.all(['recovery-minna-13-15-listening.json', 'recovery-n4-minna-22-listening.json']
  .map(async file => JSON.parse(await readFile(join(root, 'knowledge', file), 'utf8'))));
const questions = new Map(authored.flatMap(({ questions }) => questions.map(question => [question.id, question])));
const n5 = { level: 'N5', topicId: 'n5-wishes-and-purpose', firstId: 'listen-minna-wishes-clock' };
const n4 = { level: 'N4', topicId: 'n4-noun-modifiers' };
const shared = process.argv[2] === '--shared-release';
if (shared && !process.argv[3]) throw Error('Укажите путь к общей сборке');
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-minna-listening-'));
const build = shared ? resolve(process.argv[3]) : join(workspace, 'release');
const errors = [];
let server, browser;

const button = (area, name) => area.getByRole('button', { name, exact: true });
const link = (area, name) => area.getByRole('link', { name, exact: true });
const entry = page => page.locator('#learning-entry');
const panel = page => page.locator('#recovery-workspace .recovery-panel');
const transcript = page => panel(page).locator('.recovery-audio-transcript');
const submit = page => button(panel(page), 'Проверить ответ');
const query = ({ level, topicId }) => new URLSearchParams({ level, topic: topicId });
const checkPath = scope => 'recovery?skill=listening&' + query(scope);
const checkHash = scope => '#/recovery/listening?' + query(scope);
const homePath = 'study-plan?mode=today&home=1';

async function api(path) {
  const response = await fetch(server.url + '/api/' + path);
  assert.equal(response.status, 200, path);
  assert.equal(response.headers.get('cache-control'), 'no-store', path);
  return response.json();
}

async function newPage(width, height) {
  const context = await browser.newContext({ viewport: { width, height }, serviceWorkers: 'block' });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.stack ?? error.message));
  return page;
}

async function open(page, hash) {
  const url = server.url + '/' + hash;
  if (page.url() === url) await page.reload();
  else await page.goto(url);
}

async function layout(page, control, width) {
  await control.scrollIntoViewIfNeeded();
  assert.deepEqual(await page.evaluate(() => ({
    width: document.documentElement.clientWidth,
    fits: document.documentElement.scrollWidth <= document.documentElement.clientWidth,
  })), { width, fits: true });
  assert.equal(await control.isVisible(), true);
  assert.equal(await control.isEnabled(), true);
  const box = await control.boundingBox();
  assert.ok(box && box.width > 0 && box.height > 0 && box.x >= 0 && box.x + box.width <= width &&
    box.y < page.viewportSize().height && box.y + box.height > 0, 'Кнопка доступна в видимой области');
}

async function selectTopic(page, scope, change) {
  await open(page, '#/');
  const area = entry(page);
  if (change) await button(area, 'Сменить маршрут').click();
  await button(area, 'Я уже изучал японский').click();
  await button(area, 'Выбрать тему и навык').click();
  await area.getByLabel('Уровень темы', { exact: true }).selectOption(scope.level);
  await area.getByLabel('Тема', { exact: true }).selectOption(scope.topicId);
  await area.getByLabel('Навык', { exact: true }).selectOption('listening');

  const before = await api('progress/export');
  const save = button(area, 'Сохранить маршрут');
  await layout(page, save, 320);
  await save.click();
  const target = link(area, 'Открыть целевую проверку');
  await target.waitFor();
  assert.equal(await target.getAttribute('href'), checkHash(scope));
  const selected = { path: 'returning', previousLevel: scope.level, target: { topicId: scope.topicId, skillId: 'listening' } };
  assert.deepEqual((await api('session')).learningEntry, selected);
  const after = await api('progress/export');
  assert.deepEqual(after, { ...before, preferences: { ...before.preferences, learningEntry: selected } });
}

async function plannedLink(page, scope, action, hash = '#/', selector = '#home-next-step a') {
  await open(page, hash);
  const planned = page.locator(selector + '[href="' + checkHash(scope) + '"]');
  await planned.waitFor();
  const { steps: [step] } = await api(homePath);
  assert.deepEqual([step?.kind, step?.action, step?.skillId, step?.topicId, step?.level],
    ['recovery-check', action, 'listening', scope.topicId, scope.level]);
  return planned;
}

async function act(page, scope, action, control) {
  const saved = page.waitForResponse(response => {
    const request = response.request();
    return response.url() === server.url + '/api/' + checkPath(scope) && request.method() === 'POST' &&
      request.postDataJSON().action === action;
  });
  await control.click();
  const response = await saved;
  assert.equal(response.status(), 200, scope.topicId + ' · ' + action);
  return { view: await response.json(), sent: response.request().postDataJSON() };
}

function position(view) {
  return [view.profileId, view.version, view.revision, view.step, view.targetTopic?.id, view.question?.id];
}

async function readQuestion(page, scope, view) {
  const { question } = view;
  assert.equal(view.step, 'question');
  assert.equal(view.targetTopic.id, scope.topicId);
  const key = questions.get(question.id);
  assert.ok(key, question.id + ' должна быть авторской пробой выбранного урока Minna');
  assert.deepEqual([question.topicId, question.level, question.practice, key.topicId],
    [scope.topicId, scope.level, false, scope.topicId]);
  assert.equal(question.ja, '');
  assert.equal(question.audio.url, '/audio/' + key.audio.file);
  assert.equal(question.audio.label, key.audio.label);
  for (const hidden of ['answers', 'explanation', 'transcript']) {
    assert.equal(Object.hasOwn(question, hidden), false, hidden);
    assert.equal(Object.hasOwn(question.audio, hidden), false, hidden);
  }
  assert.equal(Object.hasOwn(view, 'feedback'), false);
  const area = panel(page);
  await area.getByText(question.prompt, { exact: true }).waitFor();
  await area.getByText(question.audio.label, { exact: true }).waitFor();
  assert.equal(await transcript(page).count(), 0);
  assert.equal(await area.getByText(key.audio.transcript, { exact: true }).count(), 0);
  assert.equal(await submit(page).isDisabled(), true);
  return key;
}

async function start(page, scope, title) {
  const next = await plannedLink(page, scope, 'start');
  await layout(page, next, 320);
  await next.click();
  await panel(page).getByText('Тема «' + title + '» · ' + scope.level, { exact: true }).waitFor();
  const control = button(panel(page), 'Проверить эту тему');
  await layout(page, control, 320);
  const { view, sent } = await act(page, scope, 'start', control);
  assert.deepEqual([sent.topicId, sent.level, sent.skillId], [scope.topicId, scope.level, 'listening']);
  assert.equal(view.version, 'recovery-v49');
  if (scope.firstId) assert.equal(view.question.id, scope.firstId);
  return view;
}

async function playAndAnswer(page, scope, view, key) {
  await page.bringToFront();
  const area = panel(page);
  await area.getByRole('radio', { name: key.answers[0], exact: true }).check();
  assert.equal(await submit(page).isDisabled(), true);
  const play = button(area.locator('.recovery-audio'), 'Прослушать');
  await layout(page, play, 320);
  const audioUrl = server.url + view.question.audio.url;
  const mediaResponse = page.waitForResponse(response => response.url() === audioUrl &&
    response.request().method() === 'GET');
  // Record the real media state before the playback component removes the element.
  await page.evaluate(() => {
    document.addEventListener('ended', event => {
      const media = event.target;
      if (!(media instanceof HTMLAudioElement) || !media.closest('.recovery-audio')) return;
      document.documentElement.dataset.qaEndedMedia = JSON.stringify({
        url: media.currentSrc, seconds: media.currentTime, duration: media.duration,
        ended: media.ended, answerDisabled: document.querySelector('[data-recovery-form="answer"] button[type="submit"]').disabled,
      });
    }, { capture: true, once: true });
  });
  await play.click();
  const media = await mediaResponse;
  assert.ok([200, 206].includes(media.status()), 'HTTP ' + media.status() + ' · ' + audioUrl);
  assert.match(media.headers()['content-type'], /^audio\/mpeg\b/u);
  await area.getByText('Запись прослушана.', { exact: true }).waitFor({ timeout: 45000 });
  const ended = JSON.parse(await page.locator('html').getAttribute('data-qa-ended-media'));
  assert.equal(ended.url, audioUrl);
  assert.equal(ended.ended, true);
  assert.equal(ended.answerDisabled, true);
  assert.ok(ended.seconds > 0 && Number.isFinite(ended.duration) && ended.seconds >= ended.duration - 0.1);
  assert.equal(await transcript(page).count(), 0);
  assert.equal(await area.getByText(key.audio.transcript, { exact: true }).count(), 0);

  await layout(page, submit(page), 320);
  const { view: answered, sent } = await act(page, scope, 'answer', submit(page));
  assert.equal(sent.exerciseId, key.id);
  assert.equal(answered.revision, view.revision + 1);
  assert.deepEqual([answered.step, answered.feedback.status, answered.feedback.exerciseId], ['feedback', 'correct', key.id]);
  assert.deepEqual([answered.feedback.transcript, answered.feedback.explanation], [key.audio.transcript, key.explanation]);
  await assertFeedback(page, key);
  return answered;
}

async function assertFeedback(page, key) {
  const feedback = panel(page).locator('.feedback');
  await feedback.getByText('Верно', { exact: true }).waitFor();
  await feedback.getByText(key.explanation, { exact: true }).waitFor();
  await transcript(page).waitFor();
  assert.equal(await transcript(page).innerText(), key.audio.transcript);
}

async function checkLessonRecordings(page) {
  const clips = [];
  for (const lesson of [23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50]) {
    const file = 'recovery-n4-minna-' + lesson + '-listening.json';
    const { questions, blocks } = JSON.parse(await readFile(join(root, 'knowledge', file), 'utf8'));
    const items = [...questions, ...blocks.map(block => block.exercise)];
    assert.equal(items.length, 5);
    for (const { audio } of items) clips.push({ file: audio.file, durationMs: audio.durationMs, sha256: audio.sha256 });
  }
  assert.equal(new Set(clips.map(clip => clip.file)).size, clips.length);
  const results = await page.evaluate(async files => {
    const decoder = new OfflineAudioContext(1, 1, 24000);
    const decoded = [];
    for (const file of files) {
      const response = await fetch('/audio/' + file);
      if (!response.ok) throw Error(file + ' HTTP ' + response.status);
      const bytes = await response.arrayBuffer();
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
      const buffer = await decoder.decodeAudioData(bytes);
      decoded.push({
        sha256: Array.from(hash, b => b.toString(16).padStart(2, '0')).join(''),
        durationMs: Math.round(buffer.duration * 1000),
        audible: buffer.getChannelData(0).some(sample => Math.abs(sample) > 0.01),
      });
    }
    return decoded;
  }, clips.map(clip => clip.file));
  for (const [index, clip] of clips.entries()) {
    const result = results[index];
    assert.equal(result.sha256, clip.sha256, clip.file);
    assert.ok(result.audible, clip.file);
    // The browser trims the MP3 encoder's padding.
    assert.ok(Math.abs(result.durationMs - clip.durationMs) < 150, clip.file);
  }
  console.log('Minna 23–50, Chrome декодировал 140 записей с проверкой длительности и SHA-256.');
}

async function finishFirstRun(page, scope, answered) {
  let view = answered;
  for (let index = 0; index < answered.progress.limit; index++) {
    ({ view } = await act(page, scope, 'advance', button(panel(page), 'Продолжить')));
    if (view.step === 'complete') break;
    await readQuestion(page, scope, view);
    assert.notEqual(view.question.id, answered.question.id);
    ({ view } = await act(page, scope, 'skip', button(panel(page), 'Пропустить')));
    await panel(page).getByText('Задание пропущено', { exact: true }).waitFor();
    assert.equal(await transcript(page).count(), 0);
    assert.equal(Object.hasOwn(view.feedback, 'transcript'), false);
  }
  assert.equal(view.step, 'complete');
  assert.deepEqual(view.result.attempts.filter(attempt => attempt.status !== 'skipped')
    .map(({ exerciseId, status, practice }) => [exerciseId, status, practice]), [[answered.question.id, 'correct', false]]);
}

async function failAudioAndOpenReading(page, scope, view, reading) {
  const audioUrl = server.url + view.question.audio.url;
  const player = panel(page).locator('.recovery-audio');
  const before = await api('progress/export');
  let blocked = 0;
  const failMedia = route => {
    blocked++;
    return route.abort('failed');
  };
  await page.route(audioUrl, failMedia);
  try {
    await button(player, 'Прослушать').click();
    await player.getByRole('alert').filter({ hasText: /Не удалось воспроизвести запись/u }).waitFor();
    assert.ok(blocked > 0, 'Должен быть перехвачен запрос точного MP3');
    assert.equal(await submit(page).isDisabled(), true);
    assert.equal(await transcript(page).count(), 0);
    const unchanged = await api(checkPath(scope));
    assert.deepEqual(position(unchanged), position(view));
    assert.equal(Object.hasOwn(unchanged, 'feedback'), false);
    assert.deepEqual(await api('progress/export'), before);
    const fallback = link(panel(page), 'Перейти к практике чтения');
    assert.deepEqual(view.textAlternative, { blockId: reading.id, skillId: 'reading' });
    assert.equal(await fallback.getAttribute('href'), '#/recovery-practice/' + reading.id);
    await layout(page, fallback, 320);
    await fallback.click();
    const practice = page.locator('#recovery-practice-workspace');
    await practice.getByRole('heading', { name: reading.title, exact: true }).waitFor();
    await button(practice, 'Попробовать').waitFor();
    assert.deepEqual(await api('progress/export'), before);
  } finally {
    await page.unroute(audioUrl, failMedia);
  }
}

try {
  if (!shared) execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  const { recoveryBank, recoveryPractice } = loadLearningContent(build);
  assert.equal(recoveryBank.version, 'recovery-v49', 'Сценарий приёмки активного банка Minna v49');
  const n5Topic = recoveryBank.topics.get(n5.topicId);
  const n4Topic = recoveryBank.topics.get(n4.topicId);
  const reading = recoveryPractice.byTopicSkill.get(recoveryPracticeKey(n4.topicId, 'reading'));
  assert.ok(reading, 'Текстовый выход должен вести в чтение урока 22');
  server = await launch(build, join(workspace, 'profile'));
  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true });
  const mobile = await newPage(320, 844);
  const desktop = await newPage(1440, 900);
  console.log('Chrome ' + browser.version() + ', два независимых контекста и общий временный профиль SQLite.');

  await selectTopic(mobile, n5, false);
  const first = await start(mobile, n5, n5Topic.title);
  const firstKey = await readQuestion(mobile, n5, first);
  const answered = await playAndAnswer(mobile, n5, first, firstKey);
  await finishFirstRun(mobile, n5, answered);
  const nextN5 = await plannedLink(mobile, n5, 'recheck', '#/today', '#plan [data-today-primary]');
  await layout(mobile, nextN5, 320);
  console.log('N5, 320 px: выбранная проба, реальный MP3, разбор после ответа и повторная проверка в дневном плане.');

  await selectTopic(mobile, n4, true);
  const upper = await start(mobile, n4, n4Topic.title);
  const upperKey = await readQuestion(mobile, n4, upper);
  await failAudioAndOpenReading(mobile, n4, upper, reading);
  const nextN4 = await plannedLink(mobile, n4, 'resume', '#/today', '#plan [data-today-primary]');
  await layout(mobile, nextN4, 320);
  await nextN4.click();
  const resumed = await api(checkPath(n4));
  assert.deepEqual(position(resumed), position(upper));
  await readQuestion(mobile, n4, resumed);
  const upperAnswered = await playAndAnswer(mobile, n4, resumed, upperKey);

  const recorded = await api('progress/export');
  const desktopNext = await plannedLink(desktop, n4, 'resume', '#/plan', '#plan-steps li:first-child a');
  await layout(desktop, desktopNext, 1440);
  await desktopNext.click();
  await panel(desktop).getByText('Тема «' + n4Topic.title + '» · N4', { exact: true }).waitFor();
  await assertFeedback(desktop, upperKey);
  const restored = await api(checkPath(n4));
  assert.deepEqual(position(restored), position(upperAnswered));
  assert.deepEqual(restored.feedback, upperAnswered.feedback);
  await checkLessonRecordings(desktop);
  assert.deepEqual(await api('progress/export'), recorded);
  assert.deepEqual(errors, []);
  console.log('N4, 320 → 1440 px: отказ точного MP3, чтение той же темы без зачёта, возврат к слуху и сохранённый разбор на ПК.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
}
