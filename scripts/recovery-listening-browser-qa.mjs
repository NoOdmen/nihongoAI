import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { recoveryVoiceFiles } from '../lib/recovery-editions.mjs';
import { launch } from './qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const externalPackage = process.env.NIHONGO_PLAYWRIGHT_PATH;
const { chromium } = await import(externalPackage
  ? pathToFileURL(resolve(externalPackage, 'index.mjs')).href : 'playwright-core');
const catalogs = await Promise.all(recoveryVoiceFiles.filter(file => file.includes('listening'))
  .map(async file => JSON.parse(await readFile(join(root, 'knowledge', file), 'utf8'))));
const byId = new Map(catalogs.flatMap(({ questions }) => questions.map(question => [question.id, question])));
const practiceById = new Map(catalogs.flatMap(({ blocks = [] }) => blocks.map(block => [block.id, block])));
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-recovery-listen-browser-'));
const build = join(workspace, 'release');
const errors = [];
const mediaRequests = [];
const repeated = [];
const skipped = [];
const assessmentAnswers = [];
const practiceAnswers = [];
const recoveryPath = 'recovery?skill=listening';
let server, browser, page;

const assessment = () => page.locator('#recovery-workspace');
const practice = () => page.locator('#recovery-practice-workspace');
const player = () => page.locator('.recovery-audio');
const feedback = () => page.locator('.recovery-panel .feedback');
const transcript = () => page.locator('.recovery-audio-transcript');
const heading = label => assessment().getByRole('heading', { name: label + ' · Аудирование', exact: true });
const button = name => page.locator('.recovery-panel').getByRole('button', { name, exact: true });
const submit = () => button('Проверить ответ');
const playButton = () => player().getByRole('button', { name: 'Прослушать', exact: true });
const stopButton = () => player().getByRole('button', { name: 'Остановить', exact: true });

async function api(path = recoveryPath) {
  const response = await fetch(server.url + '/api/' + path);
  assert.equal(response.status, 200, path);
  return response.json();
}

async function submitAssessment(view, action, fields = {}) {
  const { profileId, version, skillId, revision, attemptContext } = view;
  const response = await page.request.post(server.url + '/api/recovery', {
    data: { profileId, version, skillId, revision, attemptContext, requestId: randomUUID(), action, ...fields },
  });
  assert.equal(response.status(), 200);
  return response.json();
}

async function activate(control) {
  await control.focus();
  await page.keyboard.press('Enter');
}

function assertHiddenKeys(question) {
  assert.equal(question.ja, '');
  assert.ok(question.audio?.url.startsWith('/audio/recovery-'));
  for (const hidden of ['answers', 'explanation', 'transcript', 'source']) {
    assert.equal(Object.hasOwn(question, hidden), false);
    assert.equal(Object.hasOwn(question.audio, hidden), false);
  }
}

async function startPlaying(control = playButton()) {
  await activate(control);
  await stopButton().waitFor();
  await page.waitForFunction(() => {
    const audio = document.querySelector('.recovery-audio audio');
    return audio && !audio.paused && audio.currentTime > 0;
  });
}

async function finishPlaying(timeout) {
  const before = await page.evaluate(() => recoveryListeningQa.completed);
  await startPlaying();
  await player().getByRole('button', { name: 'Прослушать ещё раз', exact: true }).waitFor({ timeout });
  assert.equal(await page.evaluate(() => recoveryListeningQa.completed), before + 1);
  assert.equal(await submit().isEnabled(), true);
}

async function elapse(ms) {
  await page.evaluate(duration => { recoveryListeningQa.timeOffset += duration; }, ms);
}

async function playedRanges() {
  return page.evaluate(() => recoveryListeningQa.played);
}

function assertPlayback(attempt, ranges) {
  const expected = Math.floor(ranges.reduce((seconds, played) => seconds + played, 0) * 1000);
  assert(expected > 0);
  assert(Number.isInteger(attempt?.playbackMs) && Math.abs(attempt.playbackMs - expected) <= 1,
    'Замер должен совпадать с реально проигранными интервалами из HTMLMediaElement.played.');
}

async function next() {
  await activate(button('Продолжить'));
  await assessment().locator('#recovery-step').filter({
    hasText: /^(Проверочное задание|Результаты проверки) · Аудирование$/u,
  }).waitFor();
}

async function questionAt(level) {
  await heading('Проверочное задание').waitFor();
  const { question } = await api();
  if (level) assert.equal(question.level, level);
  assertHiddenKeys(question);
  await player().getByText(question.audio.label, { exact: true }).waitFor();
  assert.equal(await transcript().count(), 0);
  return question;
}

async function checkChoice(value) {
  await page.locator('.recovery-panel').getByRole('radio', { name: value, exact: true }).check();
}

async function skip() {
  await activate(button('Пропустить'));
  await feedback().getByText('Задание пропущено', { exact: true }).waitFor();
  assert.equal(await transcript().count(), 0);
  const result = await api();
  assert.equal(result.feedback.status, 'skipped');
  assert.equal(Object.hasOwn(result.feedback, 'transcript'), false);
  await next();
}

async function noOverflow() {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
}

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  server = await launch(build, join(workspace, 'profile'));
  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true });
  page = await browser.newPage({ viewport: { width: 320, height: 844 } });
  page.setDefaultTimeout(22000);
  page.on('pageerror', error => errors.push(error.stack ?? error.message));
  page.on('request', request => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith('/audio/recovery-')) mediaRequests.push(pathname);
    if (request.method() !== 'POST') return;
    if (pathname === '/api/recovery') {
      const payload = request.postDataJSON();
      if (payload.action === 'skip') skipped.push(payload);
      if (payload.action === 'answer') assessmentAnswers.push(payload);
    }
    if (pathname === '/api/recovery-practice') practiceAnswers.push(request.postDataJSON());
  });
  await page.addInitScript(() => {
    const qa = { mediaAttempts: 0, lastAudio: null, completed: 0, timeOffset: 0, played: [] };
    globalThis.recoveryListeningQa = qa;
    const now = performance.now.bind(performance);
    // Keep playback real while making the answer clock's boundaries observable.
    performance.now = () => now() + qa.timeOffset;
    if (navigator.mediaDevices) {
      navigator.mediaDevices.getUserMedia = async () => {
        qa.mediaAttempts++;
        throw new Error('В аудировании микрофон не нужен.');
      };
    }
    document.addEventListener('play', event => {
      if (event.target.closest('.recovery-audio')) qa.lastAudio = event.target;
    }, true);
    document.addEventListener('ended', event => {
      if (event.target.closest('.recovery-audio')) qa.completed++;
    }, true);
    const removeAttribute = HTMLMediaElement.prototype.removeAttribute;
    HTMLMediaElement.prototype.removeAttribute = function(name) {
      if (name === 'src' && this.closest('.recovery-audio')) {
        const ranges = this.played;
        const seconds = Array.from({ length: ranges.length }, (_, index) => ranges.end(index) - ranges.start(index));
        qa.played.push(seconds.reduce((total, span) => total + span, 0));
      }
      return removeAttribute.call(this, name);
    };
  });

  await page.goto(server.url + '/#/recovery');
  await assessment().getByRole('link', { name: 'Аудирование', exact: true }).click();
  await page.waitForURL(url => url.hash === '#/recovery/listening');
  await heading('Начать проверку').waitFor();
  await assessment().getByLabel('Уровень для первого задания', { exact: true }).selectOption('N5');
  await activate(button('Начать проверку'));
  const first = await questionAt('N5');
  const replayButton = () => player().getByRole('button', { name: 'Прослушать ещё раз', exact: true });
  const key = byId.get(first.id);
  assert.ok(key);
  await checkChoice(key.answers[0]);
  assert.equal(await submit().isDisabled(), true);
  assert.deepEqual(mediaRequests, []);
  await noOverflow();

  const beforeFailure = await api();
  await assessment().locator('form[data-recovery-form="answer"]').evaluate(form => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  assert.deepEqual(await api(), beforeFailure);
  const brokenAudio = interception => interception.fulfill({ contentType: 'audio/mpeg', body: 'повреждённая запись' });
  await page.route('**' + first.audio.url, brokenAudio);
  await activate(playButton());
  const audioError = player().locator('.recovery-audio-error');
  await audioError.waitFor();
  assert.match(await audioError.innerText(), /Не удалось воспроизвести запись/u);
  await page.unroute('**' + first.audio.url, brokenAudio);
  assert.equal(await submit().isDisabled(), true);
  assert.deepEqual(await api(), beforeFailure);

  await startPlaying();
  await elapse(20_000);
  await activate(stopButton());
  await playButton().waitFor();
  assert.equal(await submit().isDisabled(), true);
  assert.equal(await player().locator('audio').count(), 0);
  await finishPlaying();
  assert.equal(await transcript().count(), 0);
  await elapse(1000);
  await startPlaying(replayButton());
  await elapse(20_000);
  await activate(stopButton());
  await replayButton().waitFor();
  assert.equal(await submit().isEnabled(), true);
  await elapse(1000);
  const failedReplay = async interception => {
    await elapse(20_000);
    await brokenAudio(interception);
  };
  await page.route('**' + first.audio.url, failedReplay);
  await activate(replayButton());
  await audioError.waitFor();
  await page.unroute('**' + first.audio.url, failedReplay);
  assert.equal(await submit().isEnabled(), true);
  await elapse(1000);
  await page.route('**/api/recovery?skill=listening', async interception => {
    const request = interception.request();
    if (request.method() !== 'POST' || request.postDataJSON().exerciseId !== first.id ||
        request.postDataJSON().action !== 'answer') return interception.continue();
    repeated.push(request.postDataJSON());
    if (repeated.length > 1) return interception.continue();
    const accepted = await interception.fetch();
    assert.equal(accepted.status(), 200);
    await interception.abort('connectionreset');
  });
  await activate(submit());
  await assessment().getByRole('button', { name: 'Повторить отправку', exact: true }).waitFor();
  assert.equal(await assessment().getByRole('radio', { name: key.answers[0], exact: true }).isChecked(), true);
  assert.equal(await transcript().count(), 0);
  await activate(assessment().getByRole('button', { name: 'Повторить отправку', exact: true }));
  await feedback().getByText('Верно', { exact: true }).waitFor();
  assert.equal(await transcript().innerText(), key.audio.transcript);
  await feedback().getByText(first.audio.label, { exact: true }).waitFor();
  assert.deepEqual(repeated[0], repeated[1]);
  assert(Number.isInteger(repeated[0].activeAnswerMs));
  assert(repeated[0].activeAnswerMs >= 3000 && repeated[0].activeAnswerMs < 20_000, 'Время до конца и во время повтора исключено.');
  const firstPlayed = await playedRanges();
  assert.equal(firstPlayed.length, 5);
  assert.equal(firstPlayed[0], 0);
  assert(firstPlayed[1] > 0 && firstPlayed[1] < firstPlayed[2], 'Первое прерванное воспроизведение засчитывается частично.');
  assert(firstPlayed[3] > 0 && firstPlayed[3] < firstPlayed[2], 'Остановленный повтор добавляет только фактический интервал.');
  assert.equal(firstPlayed[4], 0);
  assertPlayback(repeated[0], firstPlayed);
  assert.equal((await api()).progress.answered, 1);
  await next();

  const second = await questionAt('N5');
  assert.notEqual(second.id, first.id);
  await checkChoice(byId.get(second.id).answers[0]);
  await finishPlaying();
  await elapse(1000);
  await startPlaying(replayButton());
  await activate(submit());
  await feedback().getByText('Верно', { exact: true }).waitFor();
  const unfinishedReplay = assessmentAnswers.find(attempt => attempt.exerciseId === second.id);
  assert(unfinishedReplay.activeAnswerMs >= 1000);
  const secondPlayed = (await playedRanges()).slice(firstPlayed.length);
  assert.equal(secondPlayed.length, 2);
  assert(secondPlayed[1] > 0 && secondPlayed[1] < secondPlayed[0]);
  assertPlayback(unfinishedReplay, secondPlayed);
  await next();

  const firstUpper = await questionAt('N4');
  await startPlaying();
  await skip();
  assert.equal(await page.evaluate(() => globalThis.recoveryListeningQa.lastAudio.paused && !globalThis.recoveryListeningQa.lastAudio.isConnected), true);
  const missed = await questionAt('N4');
  assert.notEqual(missed.id, firstUpper.id);
  const missedKey = byId.get(missed.id);
  await checkChoice(missed.options.find(option => !missedKey.answers.includes(option)));
  await finishPlaying();
  await activate(submit());
  await feedback().getByText('Разберём ответ', { exact: true }).waitFor();
  await next();
  for (let count = 0; count <= 6 && await heading('Проверочное задание').isVisible(); count++) await skip();
  await heading('Результаты проверки').waitFor();

  const { result } = await api();
  assert.equal(result.highestSupportedLevel, 'N5');
  const upper = result.checkedBands.find(band => band.level === 'N4');
  assert.ok(upper.skipped >= 1);
  assert.equal(upper.incorrect, 1);
  assert.ok(result.attempts.some(attempt => attempt.exerciseId === firstUpper.id && attempt.status === 'skipped'));
  const planned = result.recommendedBlocks.find(block => practiceById.has(block.practiceBlockId));
  assert.ok(planned, 'Результат предлагает блок восстановления с аудированием.');
  const block = practiceById.get(planned.practiceBlockId);
  const href = '#/recovery-practice/' + block.id;
  await assessment().locator(`a[href="${href}"]`).click();
  await practice().getByRole('button', { name: 'Попробовать', exact: true }).waitFor();
  const practicePath = 'recovery-practice?block=' + block.id;
  assertHiddenKeys((await api(practicePath)).block.exercise);
  await activate(practice().getByRole('button', { name: 'Попробовать', exact: true }));
  assert.equal(await transcript().count(), 0);
  assert.equal(await submit().isDisabled(), true);
  await startPlaying();
  await practice().getByRole('link', { name: 'Пропустить', exact: true }).click();
  await heading('Результаты проверки').waitFor();
  assert.equal(await page.evaluate(() => globalThis.recoveryListeningQa.lastAudio.paused && !globalThis.recoveryListeningQa.lastAudio.isConnected), true);
  assert.equal((await api(practicePath)).feedback, null);

  await assessment().locator(`a[href="${href}"]`).click();
  await activate(practice().getByRole('button', { name: 'Попробовать', exact: true }));
  const beforePractice = (await playedRanges()).length;
  await checkChoice(block.exercise.answers[0]);
  await finishPlaying();
  await elapse(1000);
  await activate(submit());
  await feedback().getByText('Верно', { exact: true }).waitFor();
  assert.equal(await transcript().innerText(), block.exercise.audio.transcript);
  const practiceAnswer = practiceAnswers.find(attempt => attempt.blockId === block.id);
  assert(Number.isInteger(practiceAnswer?.activeAnswerMs) && practiceAnswer.activeAnswerMs >= 1000);
  assertPlayback(practiceAnswer, (await playedRanges()).slice(beforePractice));
  await page.goto(server.url + '/#/recovery/listening');
  await heading('Результаты проверки').waitFor();
  await assessment().getByLabel('Уровень для первого задания', { exact: true }).selectOption('N4');
  await activate(button('Проверить ещё раз'));
  const permissionProbe = await questionAt('N4');
  assert.equal(permissionProbe.topicId, 'n4-permission-and-prohibition');
  assert.equal(permissionProbe.practice, false);
  const permissionKey = byId.get(permissionProbe.id);
  await checkChoice(permissionProbe.options.find(option => !permissionKey.answers.includes(option)));
  await finishPlaying();
  await activate(submit());
  await feedback().getByText('Разберём ответ', { exact: true }).waitFor();
  await next();
  for (let count = 0; count <= 6 && await heading('Проверочное задание').isVisible(); count++) await skip();
  await heading('Результаты проверки').waitFor();

  const { result: withSupporting, history } = await api();
  const grammar = withSupporting.supportingPractice.find(entry =>
    entry.topicId === 'n4-te-form-and-requests' && entry.skillId === 'grammar');
  assert.equal(grammar.practiceBlockId, 'practice-n4-te-request');
  assert.equal(grammar.skillTitle, 'Грамматика');
  assert.ok(grammar.explanation.trim());
  assert.ok(withSupporting.recommendedBlocks.some(entry => entry.practiceBlockId === 'restore-listening-n4-permission-and-prohibition'));
  const supporting = assessment().locator('.recovery-supporting-practice');
  await supporting.getByText('Практика по смежным навыкам', { exact: true }).waitFor();
  await supporting.getByText(grammar.skillTitle, { exact: true }).waitFor();
  await supporting.getByText(grammar.explanation, { exact: true }).waitFor();
  const grammarHref = '#/recovery-practice/' + grammar.practiceBlockId;
  assert.equal(await assessment().locator(`.recovery-topics:not(.recovery-supporting-practice) a[href="${grammarHref}"]`).count(), 0);
  await assessment().locator('a[href="#/recovery-practice/restore-listening-n4-permission-and-prohibition"]').waitFor();
  const prerequisites = assessment().locator('details').filter({ hasText: 'Предпосылки, которые стоит проверить' });
  await prerequisites.getByText('Предпосылки, которые стоит проверить', { exact: true }).click();
  await prerequisites.getByRole('listitem').filter({ hasText: 'て-форма и просьбы' })
    .getByText(/для этого навыка нет отдельной пробы/u).waitFor();
  await activate(supporting.locator(`a[href="${grammarHref}"]`));
  await page.waitForURL(url => url.hash === grammarHref);
  await practice().getByRole('button', { name: 'Попробовать', exact: true }).waitFor();
  const grammarBlock = (await api('recovery-practice?block=' + grammar.practiceBlockId)).block;
  assert.equal(grammarBlock.skillId, 'grammar');
  assert.equal(grammarBlock.topicId, 'n4-te-form-and-requests');
  assert.equal(Object.hasOwn(grammarBlock.exercise, 'audio'), false);
  await activate(practice().getByRole('button', { name: 'Попробовать', exact: true }));
  await practice().getByText(grammarBlock.exercise.prompt, { exact: true }).waitFor();
  assert.equal(await player().count(), 0);
  assert.deepEqual((await api()).history, history);
  assert.deepEqual((await api('recovery?skill=grammar')).history, []);
  assert.equal(await page.evaluate(() => globalThis.recoveryListeningQa.mediaAttempts), 0);
  await noOverflow();

  await page.route('**/api/recovery?skill=listening', async interception => {
    if (interception.request().method() !== 'GET') return interception.continue();
    const response = await interception.fetch();
    const data = await response.json();
    if (data.result) delete data.result.supportingPractice;
    await interception.fulfill({ response, json: data });
  });
  await page.goto(server.url + '/#/recovery/listening');
  await heading('Результаты проверки').waitFor();
  assert.equal(await supporting.count(), 0);
  await assessment().locator('a[href="#/recovery-practice/restore-listening-n4-permission-and-prohibition"]').waitFor();

  const minnaBlock = practiceById.get('practice-minna-listen-location');
  await page.goto(server.url + '/#/coverage?level=N5&topic=' + minnaBlock.topicId);
  const listeningSkill = page.locator(`[data-coverage-topic="${minnaBlock.topicId}"] [data-coverage-skill="listening"]`);
  await activate(listeningSkill.getByRole('link', { name: 'Открыть блок восстановления', exact: true }));
  await activate(practice().getByRole('button', { name: 'Попробовать', exact: true }));
  await checkChoice(minnaBlock.exercise.answers[0]);
  assert.equal(await submit().isDisabled(), true);
  assert.equal(await transcript().count(), 0);
  await finishPlaying();
  await activate(submit());
  await feedback().getByText('Верно', { exact: true }).waitFor();
  assert.equal(await transcript().innerText(), minnaBlock.exercise.audio.transcript);
  assert.ok(mediaRequests.includes('/audio/' + minnaBlock.exercise.audio.file));
  await activate(practice().getByRole('link', { name: 'Проверить тему самостоятельно', exact: true }));
  await activate(button('Проверить эту тему'));
  for (let count = 0; count < 2; count++) {
    const old = await questionAt('N5');
    assert.equal(old.topicId, minnaBlock.topicId);
    const authored = byId.get(old.id);
    await checkChoice(authored.answers[0]);
    await finishPlaying();
    await activate(submit());
    await feedback().getByText('Верно', { exact: true }).waitFor();
    await next();
  }
  await heading('Результаты проверки').waitFor();
  await activate(button('Проверить эту тему'));
  const fresh = await questionAt('N5');
  assert.match(fresh.id, /^recheck-listen-/u);
  assert.equal(fresh.topicId, minnaBlock.topicId);
  assert.equal(fresh.practice, false);
  await page.reload();
  assert.deepEqual(await questionAt('N5'), fresh);
  const freshKey = byId.get(fresh.id);
  await checkChoice(freshKey.answers[0]);
  await finishPlaying();
  await activate(submit());
  await feedback().getByText('Верно', { exact: true }).waitFor();
  assert.equal(await transcript().innerText(), freshKey.audio.transcript);
  assert.ok(mediaRequests.includes(fresh.audio.url));

  await next();
  await questionAt('N5');
  await skip();
  const level = 'N1';
  const topicId = 'n1-source-synthesis';
  const scope = new URLSearchParams({ level, topic: topicId });
  const intro = await api(recoveryPath + '&' + scope);
  let advanced = await submitAssessment(intro, 'start', { level, topicId });
  for (let count = 0; count < 2; count++) {
    const previous = byId.get(advanced.question.id);
    const answer = previous.options.find(option => !previous.answers.includes(option));
    const checked = await submitAssessment(advanced, 'answer', { exerciseId: previous.id, answer });
    advanced = await submitAssessment(checked, 'advance');
  }
  assert.equal(advanced.step, 'complete');
  await page.goto(server.url + '/#/recovery/listening?' + scope);
  await activate(button('Проверить эту тему'));
  const advancedFresh = await questionAt('N1');
  assert.match(advancedFresh.id, /^recheck-listen-n1-/u);
  assert.equal(advancedFresh.topicId, topicId);
  assert.equal(advancedFresh.practice, false);
  const advancedKey = byId.get(advancedFresh.id);
  await checkChoice(advancedKey.answers[0]);
  assert.equal(await submit().isDisabled(), true);
  await finishPlaying(advancedFresh.audio.durationMs + 10000);
  await activate(submit());
  await feedback().getByText('Верно', { exact: true }).waitFor();
  assert.equal(await transcript().innerText(), advancedKey.audio.transcript);
  assert.ok(mediaRequests.includes(advancedFresh.audio.url));
  assert(skipped.length > 0 && skipped.every(attempt =>
    !Object.hasOwn(attempt, 'activeAnswerMs') && !Object.hasOwn(attempt, 'playbackMs')));
  assert.equal(await page.evaluate(() => globalThis.recoveryListeningQa.mediaAttempts), 0);

  await page.goto(server.url + '/#/progress');
  await page.locator('[data-study-activity-listening-time]').filter({ hasText: /Активное время ответа после прослушивания/u }).waitFor();
  await page.getByText('Темп по видам работы', { exact: true }).click();
  for (const kind of ['listeningCheck', 'listeningPractice']) {
    const row = page.locator(`[data-study-activity-pace-kind="${kind}"]`);
    await row.getByText(/Заданий с замером: [1-9]/u).waitFor();
  }
  await noOverflow();
  assert.deepEqual(errors, []);
  console.log('На 320 px проверены локальное аудио Minna, свежие пробы N5 и N1, переход N5 → N4 и раздельные замеры ответов после прослушивания.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
}
