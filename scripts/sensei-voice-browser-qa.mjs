import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { launch } from './qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const externalPackage = process.env.NIHONGO_PLAYWRIGHT_PATH;
const { chromium } = await import(externalPackage
  ? pathToFileURL(resolve(externalPackage, 'index.mjs')).href : 'playwright-core');
const { exercise } = JSON.parse(await readFile(join(root, 'knowledge', 'sensei-cafe.json'), 'utf8'));
const answer = exercise.answers[0];
const draft = '手入力の下書き';
const interrupted = 'Запись прервалась. Проверьте микрофон и попробуйте ещё раз.';
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-sensei-voice-browser-'));
const build = join(workspace, 'release');
const errors = [];
const uploads = [];
let server, limitServer, browser, page;
let voice = { transcription: true, maximumBytes: 512 * 1024, maximumSeconds: 10 };
let profileId;
let releaseUpload;
let pendingUploadReady;
const pendingUpload = new Promise(resolve => { pendingUploadReady = resolve; });

const scene = () => page.locator('.sensei-cafe-scene');
const panel = () => scene().locator('.sensei-voice-panel');
const audio = () => panel().locator('audio');
const textbox = () => scene().getByRole('textbox', { name: 'Ваш ответ на японском', exact: true });
const button = name => scene().getByRole('button', { name, exact: true });
const start = () => button('Начать запись');
const stop = () => button('Остановить запись');
const recognize = () => button('Распознать на этом устройстве');

async function api(instance, path) {
  const response = await fetch(instance.url + '/api/' + path);
  assert.equal(response.status, 200, path);
  return response.json();
}

async function activate(control) {
  await control.focus();
  await page.keyboard.press('Enter');
}

async function assertNoOverflow() {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
}

async function allTracksEnded() {
  await page.waitForFunction(() => globalThis.voiceQa.streams.length &&
    globalThis.voiceQa.streams.every(stream => stream.getTracks().every(track => track.readyState === 'ended')));
}

async function startCapture() {
  await activate(start());
  await stop().waitFor();
  assert.equal(await page.evaluate(() => globalThis.voiceQa.streams.at(-1).getAudioTracks()[0].readyState), 'live');
}

async function recordClip() {
  await startCapture();
  // Give the real recorder time to emit at least one audio chunk.
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 600)));
  await activate(stop());
  await audio().waitFor();
  await page.waitForFunction(() => document.querySelector('.sensei-voice-audio')?.readyState >= 1);
  assert.equal(await audio().evaluate(player => player.controls && !player.autoplay && player.src.startsWith('blob:')), true);
  await allTracksEnded();
}

async function endMicrophone({ withEvent }) {
  await page.evaluate(emitEnded => {
    for (const track of globalThis.voiceQa.streams.at(-1).getAudioTracks()) {
      track.stop();
      if (emitEnded) track.dispatchEvent(new Event('ended'));
    }
  }, withEvent);
}

async function assertInterrupted(streamCount) {
  await panel().getByText(interrupted, { exact: true }).waitFor();
  await allTracksEnded();
  await start().waitFor();
  assert.equal(await page.evaluate(() => globalThis.voiceQa.streams.length), streamCount);
  assert.equal(await audio().isVisible(), false);
  assert.equal(await audio().getAttribute('src'), null);
  assert.equal(await recognize().count(), 0);
  assert.equal(await textbox().inputValue(), draft);
  assert.equal(uploads.length, 0);
}

async function pauseAndContinue() {
  await activate(button('Дай подумать'));
  await scene().getByRole('heading', { name: 'Пауза', exact: true }).waitFor();
  assert.equal(await panel().isVisible(), false);
  await allTracksEnded();
  assert.equal(await textbox().inputValue(), draft);
  const streams = await page.evaluate(() => globalThis.voiceQa.streams.length);
  await activate(button('Продолжить'));
  await start().waitFor();
  assert.equal(await page.evaluate(() => globalThis.voiceQa.streams.length), streams);
  assert.equal(await audio().isVisible(), false);
}

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  server = await launch(build, join(workspace, 'profile'));
  profileId = (await api(server, 'session')).profileId;
  const baseline = await api(server, 'progress/export');
  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  page = await browser.newPage({ viewport: { width: 320, height: 844 } });
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.stack ?? error.message));
  await page.addInitScript(() => {
    const qa = { streams: [], holdNext: false, release: null, aborts: 0 };
    globalThis.voiceQa = qa;
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async constraints => {
      if (constraints.audio !== true || constraints.video !== false) throw new Error('Включён лишний источник записи.');
      const stream = await original(constraints);
      qa.streams.push(stream);
      if (qa.holdNext) {
        qa.holdNext = false;
        await new Promise(resolve => { qa.release = resolve; });
      }
      return stream;
    };
    const fetch = globalThis.fetch.bind(globalThis);
    globalThis.fetch = (input, options) => {
      const url = new URL(input instanceof Request ? input.url : input, location.href);
      if (url.pathname === '/api/sensei-cafe/transcribe') {
        options.signal.addEventListener('abort', () => { qa.aborts++; }, { once: true });
      }
      return fetch(input, options);
    };
  });
  await page.route('**/api/sensei-cafe', async interception => {
    if (interception.request().method() !== 'GET') return interception.continue();
    const response = await interception.fetch();
    await interception.fulfill({ response, json: { ...await response.json(), voice } });
  });
  await page.route('**/api/sensei-cafe/transcribe', async interception => {
    const request = interception.request();
    const headers = request.headers();
    const body = request.postDataBuffer();
    assert.equal(request.method(), 'POST');
    assert.match(headers['content-type'], /^audio\/(webm|ogg|mp4)(?:;|$)/u);
    assert.equal(headers['x-nihongo-profile-id'], profileId);
    assert.ok(body && body.length > 0 && body.length <= voice.maximumBytes);
    uploads.push(body);
    if (uploads.length === 1) {
      await interception.fulfill({ status: 503, json: { error: 'Распознавание сейчас недоступно.' } });
    } else if (uploads.length === 2) {
      await new Promise(resolve => {
        releaseUpload = resolve;
        pendingUploadReady();
      });
      try {
        await interception.fulfill({ json: { profileId, text: 'Не применять этот результат。' } });
      } catch {
        // The browser may already have canceled the request when the pause began.
      }
    } else {
      await interception.fulfill({ json: { profileId, text: answer } });
    }
  });

  await page.goto(server.url + '/#/lesson/cafe-order?dialogue=1');
  await textbox().fill(draft);
  await start().waitFor();
  assert.equal(await page.evaluate(() => globalThis.voiceQa.streams.length), 0);
  await assertNoOverflow();

  await page.evaluate(() => { globalThis.voiceQa.holdNext = true; });
  await activate(start());
  await page.waitForFunction(() => typeof globalThis.voiceQa.release === 'function');
  await activate(button('Дай подумать'));
  await scene().getByRole('heading', { name: 'Пауза', exact: true }).waitFor();
  await page.evaluate(() => globalThis.voiceQa.release());
  await allTracksEnded();
  assert.equal(uploads.length, 0);
  assert.equal(await textbox().inputValue(), draft);
  await activate(button('Продолжить'));
  await start().waitFor();
  assert.equal(await page.evaluate(() => globalThis.voiceQa.streams.length), 1);

  await page.evaluate(() => { globalThis.voiceQa.holdNext = true; globalThis.voiceQa.release = null; });
  await activate(start());
  await page.waitForFunction(() => typeof globalThis.voiceQa.release === 'function');
  await endMicrophone({ withEvent: true });
  await page.evaluate(() => globalThis.voiceQa.release());
  await assertInterrupted(2);

  await startCapture();
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 350)));
  await endMicrophone({ withEvent: true });
  await assertInterrupted(3);

  await startCapture();
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 350)));
  // A native recorder can emit stop on track termination without an ended event in the page.
  await endMicrophone({ withEvent: false });
  await assertInterrupted(4);

  await startCapture();
  await pauseAndContinue();
  assert.equal(uploads.length, 0);
  assert.deepEqual(await api(server, 'progress/export'), baseline);

  await recordClip();
  const firstUrl = await audio().getAttribute('src');
  await audio().evaluate(player => player.play());
  assert.equal(await audio().evaluate(player => player.paused), false);
  await audio().evaluate(player => player.pause());
  assert.equal(uploads.length, 0);
  await activate(recognize());
  await panel().getByRole('alert').getByText('Распознавание сейчас недоступно.', { exact: true }).waitFor();
  assert.equal(await textbox().inputValue(), draft);
  assert.equal(await audio().isVisible(), true);
  assert.equal(uploads.length, 1);

  const secondRequest = page.waitForRequest('**/api/sensei-cafe/transcribe');
  await activate(recognize());
  await secondRequest;
  await pendingUpload;
  await pauseAndContinue();
  assert.equal(await page.evaluate(() => globalThis.voiceQa.aborts), 1);
  releaseUpload();
  assert.equal(await page.evaluate(async url => {
    try { await fetch(url); return false; } catch { return true; }
  }, firstUrl), true);
  await recordClip();
  await activate(button('Удалить запись'));
  await start().waitFor();
  assert.equal(await audio().isVisible(), false);
  assert.equal(uploads.length, 2);

  await recordClip();
  await activate(recognize());
  await panel().getByText(answer, { exact: true }).waitFor();
  assert.equal(await textbox().inputValue(), draft);
  await activate(button('Вставить текст'));
  await page.waitForFunction(value => document.querySelector('#sensei-cafe-answer')?.value.includes(value), answer);
  assert.equal(await textbox().evaluate(input => !input.readOnly && !input.disabled), true);
  assert.equal(uploads.length, 3);
  assert.deepEqual(await api(server, 'progress/export'), baseline);
  const completedUrl = await audio().getAttribute('src');
  await textbox().fill('すみません、' + answer);
  await activate(button('Отправить ответ'));
  await scene().getByText('Заказ принят', { exact: true }).waitFor();
  assert.equal(await panel().isVisible(), false);
  assert.equal(await page.evaluate(async url => {
    try { await fetch(url); return false; } catch { return true; }
  }, completedUrl), true);
  const recorded = await api(server, 'progress/export');
  assert.equal(recorded.senseiCafe.attempts.length, 1);
  assert.equal(recorded.senseiCafe.attempts[0].correct, true);
  assert.deepEqual(recorded.attempts, baseline.attempts);
  assert.deepEqual(recorded.memory, baseline.memory);
  assert.deepEqual(recorded.preferences, baseline.preferences);
  await assertNoOverflow();

  limitServer = await launch(build, join(workspace, 'limit-profile'));
  voice = { transcription: false, maximumBytes: 512 * 1024, maximumSeconds: 1 };
  await page.goto(limitServer.url + '/#/lesson/cafe-order?dialogue=1');
  await startCapture();
  await panel().getByText('Достигнут предел времени. Запись можно прослушать.', { exact: true }).waitFor();
  await allTracksEnded();
  assert.equal(await audio().isVisible(), true);
  assert.equal(await recognize().count(), 0);
  voice = { ...voice, maximumBytes: 64 };
  await page.reload();
  await activate(start());
  await panel().getByRole('alert').getByText('Запись превышает допустимый размер.', { exact: true }).waitFor();
  await allTracksEnded();
  assert.equal(await audio().isVisible(), false);
  assert.equal(uploads.length, 3);
  assert.deepEqual(errors, []);
  console.log('На 320 px проверены отключение микрофона при открытии и записи, пауза, штатная остановка, отмена распознавания, оба лимита и явная отправка.');
} finally {
  releaseUpload?.();
  await browser?.close();
  await Promise.all([server?.stop(), limitServer?.stop()]);
  await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
}
