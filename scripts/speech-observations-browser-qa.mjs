import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { launch } from './qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const externalPackage = process.env.NIHONGO_PLAYWRIGHT_PATH;
const { chromium } = await import(externalPackage
  ? pathToFileURL(resolve(externalPackage, 'index.mjs')).href : 'playwright-core');
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-speech-observations-'));
const build = join(workspace, 'release');
const primaryProfile = join(workspace, 'first-profile');
const secondaryProfile = join(workspace, 'second-profile');
const endpoint = 'sensei-conversation';
const scenePath = '/#/lesson/cafe-order?conversation=1';
const observation = { durationMs: 2725, pauseCount: 2, pauseMs: 1000, longestPauseMs: 600 };
const manualText = 'アイスティーをください。';
const streamingText = '冷たい紅茶をお願いします。';
const conversationPosts = [];
const errors = [];
let server, browser, page;
let stream;
let manualPreviewCount = 0;
let streamCount = 0;

const button = name => page.getByRole('button', { name, exact: true });
const draft = () => page.locator('#sensei-conversation-answer');
const manual = () => page.locator('.sensei-conversation-voice');
const live = () => page.locator('.sensei-conversation-stream');
const details = panel => panel.locator('[data-speech-observation]');

async function api(segment) {
  const response = await fetch(server.url + '/api/' + segment);
  assert.equal(response.status, 200);
  return response.json();
}

async function press(control, key = 'Enter') {
  await control.waitFor();
  await control.focus();
  await page.keyboard.press(key);
}

async function checkObservation(panel) {
  const box = details(panel);
  const summary = box.locator('summary');
  await summary.waitFor();
  assert.equal(await summary.innerText(), 'Длительность и паузы');
  assert.equal(await box.evaluate(node => node.open), false);
  await press(summary, 'Space');
  await box.getByText('Длительность реплики — 2,725 с.', { exact: true }).waitFor();
  await box.getByText('Тихие промежутки от 0,4 с внутри реплики — 2, всего 1 с.', { exact: true }).waitFor();
  await box.getByText('Самый длинный тихий промежуток — 0,6 с.', { exact: true }).waitFor();
  assert.equal(await box.evaluate(node => node.open), true);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
}

async function record() {
  await press(manual().getByRole('button', { name: 'Начать запись', exact: true }));
  await manual().getByRole('button', { name: 'Остановить запись', exact: true }).waitFor();
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 350)));
  await press(manual().getByRole('button', { name: 'Остановить запись', exact: true }));
  await manual().locator('audio').waitFor();
  assert.equal(await manual().locator('audio').evaluate(audio => audio.src.startsWith('blob:')), true);
}

async function recognize() {
  await press(manual().getByRole('button', { name: 'Распознать на этом устройстве', exact: true }));
  await manual().getByText(manualText, { exact: true }).waitFor();
  await manual().getByRole('button', { name: 'Вставить текст', exact: true }).waitFor();
}

async function finishStream() {
  await press(live().getByRole('button', { name: 'Говорить в потоке', exact: true }));
  await live().getByText('アイス…', { exact: true }).waitFor();
  assert.equal(await details(live()).count(), 0);
  await press(live().getByRole('button', { name: 'Закончить реплику', exact: true }));
  await live().getByText('Получаем окончательный текст…', { exact: true }).waitFor();
  assert.equal(await details(live()).count(), 0);
  await live().getByText(streamingText, { exact: true }).waitFor();
  await live().getByRole('button', { name: 'Вставить текст', exact: true }).waitFor();
}

function streamData() {
  const summary = stream.status === 'done' && streamCount === 3
    ? { ...observation, durationMs: 300001 } : observation;
  return { ...stream.binding, stream: {
    id: stream.id, status: stream.status, nextSequence: stream.sequence, partial: 'アイス…',
    ...(stream.status === 'done' ? { text: streamingText } : {}),
    observation: summary,
  } };
}

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  server = await launch(build, primaryProfile);
  const primaryId = (await api('session')).profileId;
  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  page = await browser.newPage({ viewport: { width: 320, height: 844 } });
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    const nativeCapture = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    globalThis.observationTracks = [];
    navigator.mediaDevices.getUserMedia = async options => {
      const session = await nativeCapture(options);
      globalThis.observationTracks.push(...session.getTracks());
      return session;
    };
  });

  await page.route(/\/api\/sensei-conversation(?:\?|$)/u, async route => {
    const request = route.request();
    if (request.method() === 'POST') conversationPosts.push(request.postDataJSON());
    const response = await route.fetch();
    const data = await response.json();
    assert.equal(response.status(), 200, data.error);
    await route.fulfill({ response, json: { ...data,
      voice: { ...data.voice, transcription: true, streaming: true } } });
  });
  await page.route('**/api/sensei-conversation/transcribe', async route => {
    const request = route.request();
    const headers = request.headers();
    assert.match(headers['content-type'], /^audio\/(ogg|webm|mp4)(?:;|$)/u);
    assert.ok(request.postDataBuffer()?.length);
    manualPreviewCount += 1;
    await route.fulfill({ json: {
      profileId: headers['x-nihongo-profile-id'], sessionId: headers['x-nihongo-session-id'],
      stepId: headers['x-nihongo-step-id'], language: 'ja', text: manualText,
      observation: manualPreviewCount === 2 ? { ...observation, longestPauseMs: 399 } : observation,
    } });
  });
  await page.route('**/api/sensei-conversation/stream', async route => {
    const { action, streamId, profileId, sessionId, stepId, language, sequence } = route.request().postDataJSON();
    if (action === 'start') {
      streamCount += 1;
      stream = { id: streamId, status: 'listening', sequence: 0, binding: { profileId, sessionId, stepId, language } };
    } else {
      assert.equal(streamId, stream.id);
      if (action === 'finish') {
        assert.equal(sequence, stream.sequence);
        stream.status = 'finishing';
        stream.finishedAt = Date.now();
      } else if (action === 'status' && stream.status === 'finishing' && Date.now() - stream.finishedAt > 800) {
        stream.status = 'done';
      } else if (action === 'cancel') {
        await route.fulfill({ json: { ...stream.binding, stream: null } });
        return;
      }
    }
    await route.fulfill({ json: streamData() });
  });
  await page.route('**/api/sensei-conversation/stream/chunk', async route => {
    const request = route.request();
    assert.equal(request.headers()['x-nihongo-voice-stream'], stream.id);
    assert.equal(request.headers()['x-nihongo-chunk-sequence'], String(stream.sequence));
    assert.equal(request.headers()['content-type'], 'audio/pcm');
    assert.ok(request.postDataBuffer()?.length);
    stream.sequence += 1;
    await route.fulfill({ json: streamData() });
  });

  await page.goto(server.url + scenePath);
  await press(button('Начать разговор'));
  await draft().fill('すみません、');
  const baseline = await api('progress/export');

  await record();
  assert.equal(await details(manual()).count(), 0);
  await recognize();
  await checkObservation(manual());
  assert.equal(await draft().inputValue(), 'すみません、');
  await recognize();
  assert.equal(await details(manual()).count(), 0);
  assert.equal(await manual().getByRole('button', { name: 'Вставить текст', exact: true }).isEnabled(), true);
  await recognize();
  await checkObservation(manual());
  await press(manual().getByRole('button', { name: 'Вставить текст', exact: true }));
  assert.equal(await draft().inputValue(), manualText);
  assert.equal(await details(manual()).count(), 0);
  await recognize();
  await checkObservation(manual());
  await press(manual().getByRole('button', { name: 'Удалить запись', exact: true }));
  assert.equal(await details(manual()).count(), 0);
  assert.equal(await manual().locator('audio').isVisible(), false);

  await finishStream();
  await checkObservation(live());
  await press(live().getByRole('button', { name: 'Отменить поток', exact: true }));
  assert.equal(await details(live()).count(), 0);
  assert.equal(await draft().inputValue(), manualText);

  await finishStream();
  await checkObservation(live());
  await press(live().getByRole('button', { name: 'Вставить текст', exact: true }));
  assert.equal(await details(live()).count(), 0);
  assert.equal(await draft().inputValue(), streamingText);

  await finishStream();
  assert.equal(await details(live()).count(), 0);
  assert.equal(await live().getByRole('button', { name: 'Вставить текст', exact: true }).isEnabled(), true);
  await press(live().getByRole('button', { name: 'Отменить поток', exact: true }));
  await page.waitForFunction(() => globalThis.observationTracks.every(track => track.readyState === 'ended'));

  await record();
  await recognize();
  await checkObservation(manual());
  await page.reload();
  await draft().waitFor();
  assert.equal(await draft().inputValue(), streamingText);
  assert.equal(await page.locator('[data-speech-observation]').count(), 0);
  assert.equal((await api(endpoint)).session.stepIndex, 0);
  assert.deepEqual(await api('progress/export'), baseline);

  const port = new URL(server.url).port;
  await server.stop();
  server = await launch(build, secondaryProfile, port);
  await page.reload();
  await button('Начать разговор').waitFor();
  assert.notEqual((await api('session')).profileId, primaryId);
  assert.equal(await page.locator('[data-speech-observation]').count(), 0);
  assert.equal(await draft().count(), 0);
  assert.deepEqual(conversationPosts.map(input => input.action), ['start']);
  assert.deepEqual(errors, []);
  console.log('На 320 px проверены только конечные наблюдения, клавиатура, очистка при отмене и вставке, перезагрузка, профиль и история.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
