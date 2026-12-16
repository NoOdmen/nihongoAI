import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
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
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-voice-delayed-browser-'));
const build = shared ? resolve(process.argv[3]) : join(workspace, 'release');
const clock = join(workspace, 'clock.txt');
const openedAt = Date.parse('2026-12-16T08:10:04.007Z');
const delay = 72 * 3_600_000;
const purpose = 'voice-delayed';

const lesson13 = scope(13, 'N5', 'n5-wishes-and-purpose', 'practice-minna-listen-wishes-and-purpose');
const lesson14 = scope(14, 'N4', 'n4-requests-help-and-actions', 'practice-minna-listen-requests-help-and-actions');
const errors = [];
let server, browser;

const blockPanel = page => page.locator('#recovery-practice-workspace');
const recoveryPanel = page => page.locator('#recovery-workspace');
const delayedLink = page => blockPanel(page).locator('[data-open-voice-delayed]');
const submit = area => area.getByRole('button', { name: 'Проверить ответ', exact: true });
const hasTouch = page => page.viewportSize().width === 320;
const click = (page, locator) => hasTouch(page) ? locator.tap() : locator.click();

function scope(lesson, level, topic, blockId) {
  const ordinary = new URLSearchParams({ level, topic });
  const delayed = new URLSearchParams({ level, topic, purpose });
  return { lesson, level, topic, blockId, ids: [1, 2].map(position => 'listen-minna-' + lesson + '-late-0' + position),
    practiceHash: '#/recovery-practice/' + blockId,
    ordinaryHash: '#/recovery/listening?' + ordinary,
    delayedHash: '#/recovery/listening?' + delayed,
    practicePath: 'recovery-practice?' + new URLSearchParams({ block: blockId }),
    ordinaryPath: 'recovery?skill=listening&' + ordinary,
    delayedPath: 'recovery?skill=listening&' + delayed,
  };
}

async function setTime(now) {
  const next = clock + '.next';
  await writeFile(next, String(now));
  await rename(next, clock);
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

async function responseOn(page, path, method, perform) {
  const saved = page.waitForResponse(response => response.url() === server.url + '/api/' + path &&
    response.request().method() === method);
  const [response] = await Promise.all([saved, perform()]);
  const data = await response.json();
  assert.equal(response.status(), 200, path + ' · ' + (data.error ?? response.status()));
  return { data, sent: method === 'POST' ? response.request().postDataJSON() : undefined };
}

async function visit(page, hash, path) {
  const url = server.url + '/' + hash;
  const { data } = await responseOn(page, path, 'GET', () => page.url() === url ? page.reload() : page.goto(url));
  return data;
}

async function follow(page, control, hash, path) {
  assert.equal(await control.getAttribute('href'), hash);
  const { data } = await responseOn(page, path, 'GET', () => click(page, control));
  assert.equal(new URL(page.url()).hash, hash);
  return data;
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

async function play(page, area, audio) {
  const control = area.locator('[data-recovery-audio-action="play"]');
  await page.bringToFront();
  await layout(page, control);
  assert.equal(await submit(area).isDisabled(), true);
  const url = server.url + '/audio/' + audio.file;
  await page.evaluate(() => {
    delete document.documentElement.dataset.qaEndedMedia;
    document.addEventListener('ended', event => {
      const media = event.target;
      if (!(media instanceof HTMLAudioElement) || !media.closest('.recovery-audio')) return;
      document.documentElement.dataset.qaEndedMedia = JSON.stringify({
        url: media.currentSrc, time: media.currentTime, duration: media.duration, ended: media.ended, trusted: event.isTrusted,
      });
    }, { capture: true, once: true });
  });
  const loaded = page.waitForResponse(response => response.url() === url && response.request().method() === 'GET');
  const [mediaResponse] = await Promise.all([loaded, click(page, control)]);
  assert.ok([200, 206].includes(mediaResponse.status()), 'HTTP ' + mediaResponse.status() + ' · ' + url);
  assert.match(mediaResponse.headers()['content-type'], /^audio\/mpeg\b/u);
  await area.getByText('Запись прослушана.', { exact: true }).waitFor({ timeout: 45000 });
  const media = JSON.parse(await page.locator('html').getAttribute('data-qa-ended-media'));
  assert.equal(media.url, url);
  assert.equal(media.trusted, true);
  assert.equal(media.ended, true);
  assert.ok(media.time >= media.duration - 0.1);
  assert.ok(Math.abs(media.duration * 1000 - audio.durationMs) < 250, 'Длительность MP3 соответствует каталогу');
  assert.equal(await submit(area).isEnabled(), true);
}

function position(view) {
  return [view.profileId, view.version, view.revision, view.purpose, view.targetTopic?.id, view.question?.id];
}

function assertNoKeys(view, probe) {
  for (const payload of [view.question, view.question?.audio, view.feedback].filter(Boolean)) {
    for (const key of ['answers', 'expected', 'explanation', 'transcript', 'source']) {
      assert.equal(Object.hasOwn(payload, key), false, key);
    }
  }
  assert.equal(JSON.stringify(view).includes(probe.audio.transcript), false);
}

async function assertBlind(area, probe) {
  assert.equal(await area.locator('.recovery-audio-transcript, .prompt-ja, .feedback, [data-lesson-reading-trigger]').count(), 0);
  assert.equal(await area.locator('a[href^="#/recovery-practice/"]').count(), 0);
  for (const hidden of [probe.audio.transcript, probe.explanation, 'Верно', 'Разберём ответ', 'Пример ответа']) {
    assert.equal(await area.getByText(hidden, { exact: true }).count(), 0, hidden);
  }
}

async function question(page, lesson, view, probe, index) {
  assert.equal(view.step, 'question');
  assert.deepEqual([view.purpose, view.targetTopic.id, view.question.id, view.question.practice],
    [purpose, lesson.topic, lesson.ids[index - 1], false]);
  assert.equal(view.question.audio.url, '/audio/' + probe.audio.file);
  assertNoKeys(view, probe);
  const area = recoveryPanel(page);
  await area.getByText(lesson.level + ' · Задание ' + index + ' из 2', { exact: true }).waitFor();
  await area.getByText(probe.prompt, { exact: true }).waitFor();
  assert.equal(await area.locator('#recovery-prompt').innerText(), probe.prompt);
  assert.equal(await area.locator('audio').count(), 0);
  assert.equal(await submit(area).isDisabled(), true);
  assert.deepEqual(view.question.options, probe.options);
  for (const option of view.question.options) {
    assert.equal(await area.getByRole('radio', { name: option, exact: true }).isChecked(), false);
  }
  await assertBlind(area, probe);
}

async function train(page, lesson, exercise, expectedTime) {
  const practice = await visit(page, lesson.practiceHash, lesson.practicePath);
  assert.equal(practice.voiceDelayed.status, 'locked');
  const area = blockPanel(page);
  await area.locator('[data-voice-delayed-status="locked"]').waitFor();
  assert.equal(await delayedLink(page).count(), 0);
  await click(page, area.locator('[data-practice-action="start"]'));
  const radio = area.getByRole('radio', { name: exercise.answers[0], exact: true });
  await click(page, radio);
  assert.equal(await radio.isChecked(), true);
  await play(page, area, exercise.audio);
  const { data } = await responseOn(page, lesson.practicePath, 'POST', () => click(page, submit(area)));
  assert.equal(data.feedback.status, 'correct');
  assert.equal(data.feedback.createdAt, new Date(expectedTime).toISOString());
  const dueAt = new Date(expectedTime + delay).toISOString();
  assert.deepEqual(data.voiceDelayed, { status: 'waiting', dueAt });
  const wait = area.locator('[data-voice-delayed-status="waiting"] time');
  await wait.waitFor();
  assert.equal(await wait.getAttribute('datetime'), dueAt);
  assert.equal(await delayedLink(page).count(), 0);
}

async function delayedProgress(page, lesson, status, fromPlan = false) {
  let panel;
  if (fromPlan) {
    await page.goto(server.url + '/#/plan');
    panel = page.locator('#n5-workload');
    await click(page, panel.locator('summary'));
    const select = panel.locator('#n5-workload-level');
    if (await select.inputValue() !== lesson.level) await select.selectOption(lesson.level);
  } else {
    const url = server.url + '/#/coverage?' + new URLSearchParams({ level: lesson.level, topic: lesson.topic });
    if (page.url() === url) await page.reload();
    else await page.goto(url);
    panel = page.locator('[data-topic-progress="' + lesson.topic + '"]');
    await click(page, panel.locator('summary'));
  }
  const state = panel.locator('[data-voice-delayed-status="' + status + '"]');
  await state.waitFor();
  const link = panel.locator('a[href="' + lesson.delayedHash + '"]');
  if (status === 'waiting' || status === 'complete') {
    assert.equal(await link.count(), 0);
    if (status === 'waiting') assert.equal(await state.locator('time').getAttribute('datetime'),
      new Date(openedAt + delay).toISOString());
  } else {
    await layout(page, link);
    assert.equal(await link.innerText(), status === 'active' ? 'Продолжить отложенную проверку' : 'Открыть отложенную проверку');
  }
  return link;
}

async function start(page, lesson) {
  await visit(page, lesson.practiceHash, lesson.practicePath);
  const link = delayedLink(page);
  await blockPanel(page).locator('[data-voice-delayed-status="due"]').waitFor();
  await layout(page, link);
  const entry = await follow(page, link, lesson.delayedHash, lesson.delayedPath);
  assert.equal(entry.target.voiceDelayed.status, 'due');
  const open = recoveryPanel(page).getByRole('button', { name: 'Начать отложенную проверку', exact: true });
  const { data, sent } = await responseOn(page, lesson.delayedPath, 'POST', () => click(page, open));
  assert.deepEqual([sent.action, sent.purpose, sent.level, sent.topicId], ['start', purpose, lesson.level, lesson.topic]);
  return data;
}

async function answerAndAdvance(page, lesson, view, probe, index) {
  const area = recoveryPanel(page);
  const radio = area.getByRole('radio', { name: probe.answers[0], exact: true });
  await click(page, radio);
  assert.equal(await radio.isChecked(), true);
  await play(page, area, probe.audio);
  await assertBlind(area, probe);
  await layout(page, submit(area));
  const { data, sent } = await responseOn(page, lesson.delayedPath, 'POST', () => click(page, submit(area)));
  assert.deepEqual([sent.action, sent.exerciseId, data.revision, data.step, data.feedback.status],
    ['answer', probe.id, view.revision + 1, 'feedback', 'correct']);
  assertNoKeys(data, probe);
  await area.getByText('Ответ сохранён.', { exact: true }).waitFor();
  await assertBlind(area, probe);
  const next = area.getByRole('button', { name: index === 1 ? 'Следующее задание' : 'Показать итог', exact: true });
  await layout(page, next);
  return (await responseOn(page, lesson.delayedPath, 'POST', () => click(page, next))).data;
}

async function completed(page, view, lesson) {
  assert.equal(view.step, 'complete');
  assert.deepEqual([view.result.purpose, view.result.voiceDelayedOutcome], [purpose, 'passed']);
  assert.deepEqual(view.result.attempts.map(({ exerciseId, status }) => [exerciseId, status]),
    lesson.ids.map(id => [id, 'correct']));
  await recoveryPanel(page).getByText('Отложенная проверка пройдена', { exact: true }).waitFor();
}

try {
  if (!shared) execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  const readBank = async file => JSON.parse(await readFile(join(build, 'knowledge', file), 'utf8'));
  const training = await readBank('recovery-minna-13-15-listening.json');
  const catalogs = await Promise.all([lesson13, lesson14].map(lesson =>
    readBank('recovery-minna-' + lesson.lesson + '-late-listening.json')));
  const probes = new Map(catalogs.flatMap(({ questions }) => questions.map(probe => [probe.id, probe])));
  const trainingExercise = lesson => training.blocks.find(block => block.id === lesson.blockId).exercise;

  await setTime(openedAt);
  const dateOverride = `import { readFileSync } from 'node:fs';
    const RealDate = globalThis.Date;
    const now = () => Number(readFileSync(${JSON.stringify(clock)}, 'utf8'));
    globalThis.Date = class extends RealDate {
      constructor(...args) { super(...(args.length ? args : [now()])); }
      static now() { return now(); }
    };`;
  server = await launch(build, join(workspace, 'profile'), '0', undefined, {
    NODE_OPTIONS: '--import=data:text/javascript,' + encodeURIComponent(dateOverride),
  });
  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true });
  const desktop = await newPage(1440);
  const phone = await newPage(320);

  await train(desktop, lesson13, trainingExercise(lesson13), openedAt);
  await setTime(openedAt + delay - 1);
  await delayedProgress(phone, lesson13, 'waiting');
  const early = await visit(desktop, lesson13.delayedHash, lesson13.delayedPath);
  assert.equal(early.target.voiceDelayed.status, 'waiting');
  await recoveryPanel(desktop).locator('[data-voice-delayed-status="waiting"]').waitFor();
  assert.equal(await recoveryPanel(desktop).locator('[data-recovery-form="target"]').count(), 0);
  await setTime(openedAt + delay);
  const unassigned = await visit(desktop, lesson13.ordinaryHash, lesson13.ordinaryPath);
  assert.equal(unassigned.step, 'intro');
  assert.equal(Object.hasOwn(unassigned, 'question'), false);
  await recoveryPanel(desktop).getByRole('button', { name: 'Проверить эту тему', exact: true }).waitFor();
  assert.equal(await recoveryPanel(desktop).getByRole('button', { name: 'Начать отложенную проверку', exact: true }).count(), 0);

  await phone.goto(server.url + '/#/today');
  const todayLink = phone.locator('#plan [data-voice-checks] a');
  await layout(phone, todayLink);
  assert.equal(await phone.locator('[data-today-primary]').count(), 1);
  assert.equal(await phone.locator('#plan a[href="' + lesson13.delayedHash + '"]').count(), 1);
  const fromToday = await follow(phone, todayLink, lesson13.delayedHash, lesson13.delayedPath);
  assert.equal(fromToday.target.voiceDelayed.status, 'due');
  const due = await delayedProgress(desktop, lesson13, 'due', true);
  const dueEntry = await follow(desktop, due, lesson13.delayedHash, lesson13.delayedPath);
  assert.equal(dueEntry.target.voiceDelayed.status, 'due');
  const first = await start(desktop, lesson13);
  const firstProbe = probes.get(lesson13.ids[0]);
  const secondProbe = probes.get(lesson13.ids[1]);
  await question(desktop, lesson13, first, firstProbe, 1);
  await phone.goto(server.url + '/#/transfers');
  const outstanding = phone.locator('[data-voice-checks] a');
  await layout(phone, outstanding);
  assert.match(await outstanding.innerText(), /Продолжить/u);
  assert.equal(await phone.getByText('На сегодня отложенных проверок нет.', { exact: true }).count(), 0);
  const continued = await follow(phone, outstanding, lesson13.delayedHash, lesson13.delayedPath);
  assert.deepEqual(position(continued), position(first));
  const active = await delayedProgress(phone, lesson13, 'active');
  const same = await follow(phone, active, lesson13.delayedHash, lesson13.delayedPath);
  assert.deepEqual(position(same), position(first));
  const ordinary = await visit(phone, lesson13.ordinaryHash, lesson13.ordinaryPath);
  assert.equal(ordinary.step, 'resume');
  for (const key of ['question', 'feedback', 'result']) assert.equal(Object.hasOwn(ordinary, key), false, key);
  const resume = recoveryPanel(phone).getByRole('link', { name: 'Продолжить отложенную проверку', exact: true });
  await resume.waitFor();
  assert.equal(await recoveryPanel(phone).locator('#recovery-prompt, .recovery-audio').count(), 0);
  assert.equal(await recoveryPanel(phone).getByText(firstProbe.prompt, { exact: true }).count(), 0);
  await layout(phone, resume);
  const mobile = await follow(phone, resume, lesson13.delayedHash, lesson13.delayedPath);
  assert.deepEqual(position(mobile), position(first));
  await question(phone, lesson13, mobile, firstProbe, 1);
  await play(phone, recoveryPanel(phone), firstProbe.audio);
  await assertBlind(recoveryPanel(phone), firstProbe);

  const practice = await visit(desktop, lesson13.practiceHash, lesson13.practicePath);
  assert.equal(practice.voiceDelayed.status, 'active');
  await blockPanel(desktop).locator('[data-voice-delayed-status="active"]').waitFor();
  const back = delayedLink(desktop);
  await back.waitFor();
  assert.equal(await back.innerText(), 'Продолжить отложенную проверку');
  const returned = await follow(desktop, back, lesson13.delayedHash, lesson13.delayedPath);
  assert.deepEqual(position(returned), position(first));
  await question(desktop, lesson13, returned, firstProbe, 1);
  const second = await answerAndAdvance(desktop, lesson13, returned, firstProbe, 1);
  await question(desktop, lesson13, second, secondProbe, 2);
  await completed(desktop, await answerAndAdvance(desktop, lesson13, second, secondProbe, 2), lesson13);
  await visit(desktop, lesson13.practiceHash, lesson13.practicePath);
  await blockPanel(desktop).locator('[data-voice-delayed-status="complete"]').waitFor();
  assert.equal(await delayedLink(desktop).count(), 0);

  await delayedProgress(phone, lesson13, 'complete', true);
  await phone.goto(server.url + '/#/today');
  await phone.locator('#plan [data-today-primary]').waitFor();
  assert.equal(await phone.locator('#plan a[href="' + lesson13.delayedHash + '"]').count(), 0);
  // The N4 clip is the authored two-speaker dialogue; exercise it on the narrow screen.
  const secondOpenedAt = openedAt + delay;
  await train(phone, lesson14, trainingExercise(lesson14), secondOpenedAt);
  await setTime(secondOpenedAt + delay);
  await delayedProgress(phone, lesson14, 'due');
  let dialogue = await start(phone, lesson14);
  for (const [index, id] of lesson14.ids.entries()) {
    const probe = probes.get(id);
    await question(phone, lesson14, dialogue, probe, index + 1);
    dialogue = await answerAndAdvance(phone, lesson14, dialogue, probe, index + 1);
  }
  await completed(phone, dialogue, lesson14);
  assert.deepEqual(errors, []);
  console.log('Отложенное аудирование · 1440 → 320 → 1440 без потери вопроса. Уроки 13 и 14 пройдены 2/2, диалог 14 на 320 px.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
