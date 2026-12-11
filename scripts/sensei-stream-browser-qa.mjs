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
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-stream-browser-'));
const build = join(workspace, 'release');
let browser, server;

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  server = await launch(build, join(workspace, 'profile'));
  async function api(path) {
    const response = await fetch(server.url + '/api/' + path);
    assert.equal(response.status, 200);
    return response.json();
  }
  const baseline = await api('progress/export');
  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const page = await browser.newPage({ viewport: { width: 320, height: 844 } });
  page.setDefaultTimeout(15000);
  const errors = [];
  const streams = new Map();
  const controls = [];
  const submissions = [];
  const temporary = '冷たい紅茶…';
  const phrase = '冷たい紅茶をお願いします。';
  let losePacketAcknowledgment = true;
  let packetReplays = 0;
  let loseCancellation;
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    globalThis.streamQa = { microphones: [], replyStarts: 0 };
    const getUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async constraints => {
      const media = await getUserMedia(constraints);
      globalThis.streamQa.microphones.push(media);
      return media;
    };
    document.addEventListener('play', event => {
      if (event.target.currentSrc.includes('/audio/cafe-')) globalThis.streamQa.replyStarts += 1;
    }, true);
  });
  await page.route(/\/api\/sensei-conversation(?:\?|$)/u, async route => {
    if (route.request().method() === 'POST' && route.request().postDataJSON().action === 'submit') {
      submissions.push(route.request().postDataJSON());
    }
    const response = await route.fetch();
    const data = await response.json();
    assert.equal(response.status(), 200);
    await route.fulfill({ response, json: { ...data, voice: { ...data.voice, transcription: true, streaming: true } } });
  });
  await page.route('**/api/sensei-conversation/stream', async route => {
    const { action, profileId, sessionId, stepId, streamId, sequence, version } = route.request().postDataJSON();
    controls.push({ action, streamId });
    const binding = { profileId, sessionId, stepId, version };
    const answer = stream => route.fulfill({ json: { profileId, sessionId, stepId, stream } });
    if (action === 'cancel') {
      if (loseCancellation === streamId) {
        loseCancellation = undefined;
        await route.abort('failed');
        return;
      }
      streams.delete(streamId);
      await answer(null);
      return;
    }
    if (action === 'start') {
      const state = await api('sensei-conversation');
      assert.deepEqual(binding, { profileId: state.profileId, sessionId: state.session.id,
        stepId: state.step.id, version: state.scene.version });
      assert.equal([...streams.values()].some(active => active.binding.sessionId === sessionId &&
        active.binding.stepId === stepId), false);
      streams.set(streamId, { binding, chunks: [], status: 'listening' });
    }
    const active = streams.get(streamId);
    if (!active) {
      await route.fulfill({ status: 404, json: { error: 'Запись уже закрыта.' } });
      return;
    }
    assert.deepEqual(binding, active.binding);
    if (action === 'finish') {
      assert.equal(sequence, active.chunks.length);
      active.status = 'finishing';
    } else if (action === 'status' && active.status === 'finishing') {
      active.status = 'done';
    }
    await answer(streamView(streamId, active));
  });
  function streamView(id, { status, chunks }) {
    return { id, status, nextSequence: chunks.length, partial: chunks.length >= 2 && status !== 'done' ? temporary : '',
      ...(status === 'done' ? { text: phrase } : {}) };
  }
  await page.route('**/api/sensei-conversation/stream/chunk', async route => {
    const req = route.request();
    const headers = req.headers();
    const id = headers['x-nihongo-voice-stream'];
    const active = streams.get(id);
    if (!active) {
      await route.fulfill({ status: 404, json: { error: 'Запись уже закрыта.' } });
      return;
    }
    const sequence = Number(headers['x-nihongo-chunk-sequence']);
    const body = req.postDataBuffer();
    assert.equal(headers['content-type'], 'audio/pcm');
    assert.equal(headers['x-nihongo-profile-id'], active.binding.profileId);
    assert.equal(headers['x-nihongo-version'], active.binding.version);
    assert.equal(headers['x-nihongo-session-id'], active.binding.sessionId);
    assert.equal(headers['x-nihongo-step-id'], active.binding.stepId);
    assert.ok(body && body.length >= 2 && body.length <= 16000 && body.length % 2 === 0);
    if (sequence === active.chunks.length) {
      active.chunks.push(body);
    } else {
      assert.equal(sequence, active.chunks.length - 1);
      assert.deepEqual(body, active.chunks.at(-1));
      packetReplays += 1;
    }
    if (losePacketAcknowledgment) {
      losePacketAcknowledgment = false;
      await route.abort('failed');
      return;
    }
    const { profileId, sessionId, stepId } = active.binding;
    await route.fulfill({ json: { profileId, sessionId, stepId, stream: streamView(id, active) } });
  });

  const button = name => page.getByRole('button', { name, exact: true });
  const draft = () => page.getByLabel('Ваш ответ на японском');
  const byText = text => page.getByText(text, { exact: true });
  const currentStream = () => controls.filter(item => item.action === 'start').at(-1).streamId;
  const cancelled = id => controls.some(item => item.action === 'cancel' && item.streamId === id);
  async function use(control) {
    await control.focus();
    await page.keyboard.press('Enter');
  }
  async function microphonesClosed() {
    await page.waitForFunction(() => globalThis.streamQa.microphones.every(media =>
      media.getTracks().every(track => track.readyState === 'ended')));
  }
  async function waitForCancellation(id) {
    await microphonesClosed();
    for (let attempt = 0; !cancelled(id) && attempt < 30; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 40));
    }
    assert.ok(cancelled(id));
  }

  await page.goto(server.url + '/#/lesson/cafe-order?conversation=1');
  await button('Начать разговор').waitFor();
  assert.equal(controls.length, 0);
  assert.equal(await page.evaluate(() => globalThis.streamQa.microphones.length), 0);
  await use(button('Начать разговор'));
  await draft().fill('すみません、');
  await use(button('Прослушать Sensei'));
  await page.waitForFunction(() => globalThis.streamQa.replyStarts === 1);
  await use(button('Говорить в потоке'));
  await byText(temporary).waitFor();
  const first = currentStream();
  assert.equal(packetReplays, 1);
  assert.equal(await button('Начать запись').count(), 0);
  await page.waitForFunction(() => !Array.from(document.querySelectorAll('audio'))
    .some(audio => audio.currentSrc.includes('/audio/cafe-') && !audio.paused));
  assert.equal(submissions.length, 0);
  assert.equal((await api('sensei-conversation')).step.id, 'order-tea');
  await use(button('Дай подумать'));
  await page.getByRole('heading', { name: 'Пауза', exact: true }).waitFor();
  await waitForCancellation(first);
  assert.equal(await draft().inputValue(), 'すみません、');
  assert.equal(await byText(temporary).isVisible(), false);
  assert.equal(controls.some(item => item.action === 'finish'), false);

  await use(button('Продолжить'));
  await button('Говорить в потоке').waitFor();
  assert.equal(await page.evaluate(() => globalThis.streamQa.microphones.length), 1);
  await use(button('Говорить в потоке'));
  await byText(temporary).waitFor();
  const second = currentStream();
  await use(button('Закончить реплику'));
  await microphonesClosed();
  await page.locator('.sensei-stream-panel').getByText(phrase, { exact: true }).waitFor();
  assert.equal(submissions.length, 0);
  assert.equal(await draft().inputValue(), 'すみません、');
  await use(page.locator('.sensei-stream-panel').getByRole('button', { name: 'Вставить текст', exact: true }));
  await waitForCancellation(second);
  assert.equal(await draft().inputValue(), phrase);
  assert.equal(submissions.length, 0);
  await use(button('Отправить ответ'));
  await page.locator('.sensei-conversation p.utterance-ja')
    .filter({ hasText: /^店内でお召し上がりですか、お持ち帰りですか。$/u }).waitFor();
  const after = await api('progress/export');
  assert.equal(after.senseiConversation.attempts.length, 1);
  assert.deepEqual(after.attempts, baseline.attempts);
  assert.deepEqual(after.memory, baseline.memory);

  await use(button('Говорить в потоке'));
  await byText(temporary).waitFor();
  const beforeReload = currentStream();
  loseCancellation = beforeReload;
  await page.reload();
  await button('Говорить в потоке').waitFor();
  assert.equal(await page.evaluate(() => globalThis.streamQa.microphones.length), 0);
  await use(button('Говорить в потоке'));
  await byText(temporary).waitFor();
  assert.equal(streams.has(beforeReload), false);
  assert.ok(controls.filter(item => item.action === 'cancel' && item.streamId === beforeReload).length >= 2);
  await use(button('Отменить поток'));
  await waitForCancellation(currentStream());
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
  assert.deepEqual(errors, []);
  console.log('На 320 px проверены AudioWorklet, границы хода, повтор PCM, пауза, явное завершение, очистка при перезагрузке и отправка.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
