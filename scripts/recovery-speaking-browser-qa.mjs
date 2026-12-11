import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { launch } from './qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const externalPackage = process.env.NIHONGO_PLAYWRIGHT_PATH;
const { chromium } = await import(externalPackage
  ? pathToFileURL(resolve(externalPackage, 'index.mjs')).href : 'playwright-core');
const previous = JSON.parse(await readFile(join(root, 'knowledge', 'recovery-speaking.json'), 'utf8'));
const minna = JSON.parse(await readFile(join(root, 'knowledge', 'recovery-minna-speaking.json'), 'utf8'));
const byId = new Map([...previous.questions, ...minna.questions].map(question => [question.id, question]));
const practiceBlock = minna.blocks.find(block => block.id === 'practice-minna-speak-location');
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-recovery-speaking-browser-'));
const build = join(workspace, 'release');
const path = 'recovery?skill=speaking';
const practicePath = 'recovery-practice?block=' + encodeURIComponent(practiceBlock.id);
const expired = randomUUID();
const assessmentTicket = randomUUID();
const practiceTicket = randomUUID();
const unlisted = '別の表現を使いました。';
const previews = [];
const confirms = [];
const errors = [];
let server, browser, page;
let profileId, assessmentKey;
let ticket = null;
let enabled = false;

const assessment = () => page.locator('#recovery-workspace');
const practice = () => page.locator('#recovery-practice-workspace');
const voice = () => page.locator('.recovery-speaking');
const audio = () => voice().locator('audio');
const panel = () => page.locator('.recovery-panel');
const button = name => page.getByRole('button', { name, exact: true });
const confirm = () => voice().getByRole('button', { name: 'Подтвердить распознавание', exact: true });
const preview = () => voice().locator('.sensei-voice-preview');
const recognized = () => voice().locator('.sensei-voice-transcript');

async function api(segment = path) {
  const response = await fetch(server.url + '/api/' + segment);
  assert.equal(response.status, 200, segment);
  return response.json();
}

async function activate(control) {
  await control.focus();
  await page.keyboard.press('Enter');
}

async function record(label = 'Начать запись') {
  await activate(button(label));
  await button('Остановить запись').waitFor();
  assert.equal(await page.evaluate(() => globalThis.speakingQa.streams.at(-1).getAudioTracks()[0].readyState), 'live');
  // Give the real recorder time to emit at least one audio chunk.
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 600)));
  await activate(button('Остановить запись'));
  await audio().waitFor();
  await page.waitForFunction(() => document.querySelector('.recovery-speaking audio')?.readyState >= 1);
  assert.equal(await audio().evaluate(player => player.controls && !player.autoplay && player.src.startsWith('blob:')), true);
  assert.equal(await page.evaluate(() => globalThis.speakingQa.streams.every(stream =>
    stream.getTracks().every(track => track.readyState === 'ended'))), true);
}

async function recognize(text) {
  await activate(button('Распознать запись'));
  await preview().waitFor();
  assert.equal(await recognized().innerText(), text);
  assert.equal(await recognized().evaluate(node => node.isContentEditable), false);
  assert.equal(await panel().getByRole('textbox').count(), 0);
}

async function assertNoOverflow() {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
}

function feedback(exercise) {
  return { status: 'correct', expected: exercise.answers[0], explanation: exercise.explanation };
}

function verifiedConfirm(data, expected) {
  assert.equal(data.profileId, profileId);
  assert.equal(data.ticket, expected);
  assert.equal(Object.hasOwn(data, 'answer'), false);
  assert.equal(Object.hasOwn(data, 'text'), false);
  assert.match(data.requestId, /^[0-9a-f-]{36}$/u);
}

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  server = await launch(build, join(workspace, 'profile'));
  profileId = (await api('session')).profileId;
  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  page = await browser.newPage({ viewport: { width: 320, height: 844 } });
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.stack ?? error.message));
  await page.addInitScript(() => {
    const qa = { streams: [] };
    globalThis.speakingQa = qa;
    const capture = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async constraints => {
      if (constraints.audio !== true || constraints.video !== false) throw new Error('Включён лишний источник записи.');
      const stream = await capture(constraints);
      qa.streams.push(stream);
      return stream;
    };
  });
  const limits = () => ({ transcription: enabled, maximumBytes: 512 * 1024, maximumSeconds: 10 });
  await page.route('**/api/recovery?skill=speaking', async interception => {
    const request = interception.request();
    const body = request.method() === 'POST' ? request.postDataJSON() : null;
    if (body?.action !== 'speak') {
      const response = await interception.fetch();
      await interception.fulfill({ response, json: { ...await response.json(), voice: limits() } });
      return;
    }
    verifiedConfirm(body, ticket);
    assert.equal(body.exerciseId, assessmentKey.id);
    assert.equal(body.skillId, 'speaking');
    confirms.push(body);
    if (ticket === expired) {
      await interception.fulfill({ status: 409, json: { error: 'Срок подтверждения распознавания истёк.' } });
      return;
    }
    if (confirms.filter(item => item.ticket === assessmentTicket).length === 1) {
      await interception.abort('connectionreset');
      return;
    }
    const actual = await api();
    await interception.fulfill({ json: { ...actual, step: 'feedback', feedback: feedback(assessmentKey), voice: limits() } });
  });
  await page.route('**/api/recovery-practice?block=' + encodeURIComponent(practiceBlock.id), async interception => {
    const request = interception.request();
    if (request.method() !== 'POST') {
      const response = await interception.fetch();
      await interception.fulfill({ response, json: { ...await response.json(), voice: limits() } });
      return;
    }
    const body = request.postDataJSON();
    verifiedConfirm(body, practiceTicket);
    assert.equal(body.blockId, practiceBlock.id);
    assert.equal(body.exerciseId, practiceBlock.exercise.id);
    assert.equal(Object.hasOwn(body, 'revision'), false);
    confirms.push(body);
    if (confirms.filter(item => item.ticket === practiceTicket).length === 1) {
      await interception.abort('connectionreset');
      return;
    }
    const actual = await api(practicePath);
    await interception.fulfill({ json: { ...actual, feedback: feedback(practiceBlock.exercise), voice: limits() } });
  });
  await page.route('**/api/recovery/speaking-preview', async interception => {
    const request = interception.request();
    const headers = request.headers();
    const body = request.postDataBuffer();
    assert.equal(request.method(), 'POST');
    assert.match(headers['content-type'], /^audio\/(webm|ogg|mp4)(?:;|$)/u);
    assert.equal(headers['x-nihongo-profile-id'], profileId);
    assert.ok(body && body.length > 0 && body.length <= limits().maximumBytes);
    previews.push({ headers });
    if (ticket === practiceTicket) {
      const actual = await api(practicePath);
      assert.equal(headers['x-nihongo-version'], actual.block.version);
      assert.equal(headers['x-nihongo-exercise-id'], practiceBlock.exercise.id);
      assert.equal(headers['x-nihongo-block-id'], practiceBlock.id);
      assert.equal(headers['x-nihongo-revision'], undefined);
      await interception.fulfill({ json: { profileId, text: practiceBlock.exercise.answers[0], ticket } });
    } else {
      const actual = await api();
      assert.equal(headers['x-nihongo-version'], actual.version);
      assert.equal(headers['x-nihongo-exercise-id'], actual.question.id);
      assert.equal(headers['x-nihongo-revision'], String(actual.revision));
      assert.equal(headers['x-nihongo-block-id'], undefined);
      await interception.fulfill({ json: { profileId, text: ticket ? assessmentKey.answers[0] : unlisted, ticket } });
    }
  });

  await page.goto(server.url + '/#/recovery/speaking');
  await assessment().getByRole('heading', { name: 'Начать проверку · Говорение', exact: true }).waitFor();
  await activate(button('Начать проверку'));
  await assessment().getByText('Локальное распознавание речи недоступно. Задание можно пропустить.', { exact: true }).waitFor();
  assert.equal(await voice().getByRole('button', { name: 'Начать запись', exact: true }).count(), 0);
  await button('Пропустить').waitFor();
  assert.equal(await page.evaluate(() => globalThis.speakingQa.streams.length), 0);
  assert.equal(previews.length, 0);

  enabled = true;
  await page.reload();
  await button('Начать запись').waitFor();
  const started = await api();
  assert.equal(started.question.spoken, true);
  assert.equal(started.question.ja, '');
  assert.equal(Object.hasOwn(started.question, 'answers'), false);
  assessmentKey = byId.get(started.question.id);
  assert.ok(assessmentKey);
  await panel().getByText('Оценка содержания устного ответа. Произношение не оценивается.', { exact: true }).waitFor();
  assert.equal(await panel().getByRole('textbox').count(), 0);
  await record();
  await audio().evaluate(player => player.play());
  assert.equal(await audio().evaluate(player => player.paused), false);
  await audio().evaluate(player => player.pause());
  assert.equal(previews.length, 0);
  await recognize(unlisted);
  await preview().getByText('Для этой формулировки пока нет автоматической оценки. Можно записать другой ответ или пропустить.', { exact: true }).waitFor();
  assert.equal(await confirm().count(), 0);
  assert.deepEqual(await api(), started);
  assert.equal(confirms.length, 0);
  await assertNoOverflow();

  ticket = expired;
  await record('Записать заново');
  await recognize(assessmentKey.answers[0]);
  assert.equal(confirms.length, 0);
  await activate(confirm());
  await assessment().getByText('Срок подтверждения распознавания истёк.', { exact: true }).waitFor();
  await activate(button('Загрузить ещё раз'));
  await button('Начать запись').waitFor();
  assert.equal(await preview().isVisible(), false);
  assert.deepEqual(await api(), started);
  assert.equal((await api()).progress.answered, 0);

  ticket = assessmentTicket;
  await record();
  await recognize(assessmentKey.answers[0]);
  assert.equal(confirms.length, 1);
  assert.equal((await api()).progress.answered, 0);
  await activate(confirm());
  await activate(button('Повторить отправку'));
  await assessment().getByText('Верно', { exact: true }).waitFor();
  assert.deepEqual(confirms[1], confirms[2]);
  await assessment().getByText('Оценка содержания устного ответа. Произношение не оценивается.', { exact: true }).waitFor();

  enabled = false;
  await page.reload();
  await button('Пропустить').waitFor();
  await assessment().getByText('Локальное распознавание речи недоступно. Задание можно пропустить.', { exact: true }).waitFor();
  await activate(button('Пропустить'));
  await assessment().getByText('Задание пропущено', { exact: true }).waitFor();
  assert.equal((await api()).feedback.status, 'skipped');
  enabled = true;
  await page.goto(server.url + '/#/coverage?level=N5&topic=' + practiceBlock.topicId);
  const speakingSkill = page.locator(`[data-coverage-topic="${practiceBlock.topicId}"] [data-coverage-skill="speaking"]`);
  await activate(speakingSkill.getByRole('link', { name: 'Открыть блок восстановления', exact: true }));
  await activate(practice().getByRole('button', { name: 'Попробовать', exact: true }));
  ticket = practiceTicket;
  await record();
  await recognize(practiceBlock.exercise.answers[0]);
  assert.equal((await api(practicePath)).feedback, null);
  assert.equal(confirms.length, 3);
  await activate(confirm());
  await activate(button('Повторить отправку'));
  await practice().getByText('Верно', { exact: true }).waitFor();
  assert.deepEqual(confirms[3], confirms[4]);
  assert.equal(previews.length, 4);
  await assertNoOverflow();
  assert.deepEqual(errors, []);
  console.log('На 320 px проверены переход из карты к говорению Minna, запись с тестовым микрофоном, пропуск и повтор подтверждения.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
}
