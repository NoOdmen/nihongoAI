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
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-voice-language-browser-'));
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
  const attempts = [];
  const russianRequests = ['Повторите медленнее.', 'Дайте подсказку.'];
  const mixed = 'Спасибо. 冷たい紅茶をお願いします。';
  const japaneseAnswer = '冷たい紅茶をお願いします。';
  let canTranscribe = false;
  let batchCalls = 0;
  let hintCalls = 0;
  let stream;
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    globalThis.languageQa = { sounds: [], microphones: 0 };
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = options => {
      globalThis.languageQa.microphones += 1;
      return original(options);
    };
    document.addEventListener('play', event => {
      const { currentSrc, playbackRate, preservesPitch } = event.target;
      if (currentSrc?.includes('/audio/cafe-')) globalThis.languageQa.sounds.push({ currentSrc, playbackRate, preservesPitch });
    }, true);
  });
  await page.route(/\/api\/sensei-conversation(?:\?|$)/u, async route => {
    const req = route.request();
    if (new URL(req.url()).searchParams.get('hint') === '1') hintCalls += 1;
    if (req.method() === 'POST' && req.postDataJSON().action === 'submit') attempts.push(req.postDataJSON());
    const response = await route.fetch();
    assert.equal(response.status(), 200);
    const data = await response.json();
    await route.fulfill({ response, json: { ...data,
      voice: { ...data.voice, transcription: canTranscribe, streaming: canTranscribe } } });
  });
  await page.route('**/api/sensei-conversation/transcribe', async route => {
    const headers = route.request().headers();
    assert.equal(headers['x-nihongo-voice-language'], 'ru');
    assert.equal(headers['x-nihongo-step-id'], 'order-tea');
    assert.match(headers['content-type'], /^audio\/(ogg|webm|mp4)(?:;|$)/u);
    assert.ok(route.request().postDataBuffer()?.length);
    const text = russianRequests[batchCalls++];
    assert.ok(text);
    await route.fulfill({ json: { profileId: headers['x-nihongo-profile-id'], sessionId: headers['x-nihongo-session-id'],
      stepId: 'order-tea', language: 'ru', text } });
  });
  function streamPayload() {
    return { ...stream.binding, stream: { id: stream.id, status: stream.status, nextSequence: stream.sequence,
      partial: stream.sequence >= 2 && stream.status !== 'done' ? 'Спасибо. 冷たい紅茶' : '',
      ...(stream.status === 'done' ? { text: mixed } : {}) } };
  }
  await page.route('**/api/sensei-conversation/stream', async route => {
    const { action, language, profileId, sessionId, stepId, streamId, sequence } = route.request().postDataJSON();
    assert.equal(route.request().headers()['x-nihongo-voice-language'], 'mixed');
    assert.equal(language, 'mixed');
    const binding = { language, profileId, sessionId, stepId };
    if (action === 'start') {
      stream = { id: streamId, binding, sequence: 0, status: 'listening' };
    } else {
      assert.equal(stream.id, streamId);
      assert.deepEqual(binding, stream.binding);
    }
    if (action === 'cancel') {
      await route.fulfill({ json: { ...binding, stream: null } });
      return;
    }
    if (action === 'finish') {
      assert.equal(sequence, stream.sequence);
      stream.status = 'done';
    }
    await route.fulfill({ json: streamPayload() });
  });
  await page.route('**/api/sensei-conversation/stream/chunk', async route => {
    const headers = route.request().headers();
    assert.equal(headers['x-nihongo-voice-language'], 'mixed');
    assert.equal(headers['x-nihongo-voice-stream'], stream.id);
    assert.equal(headers['x-nihongo-chunk-sequence'], String(stream.sequence));
    assert.equal(headers['content-type'], 'audio/pcm');
    assert.ok(route.request().postDataBuffer()?.length);
    stream.sequence += 1;
    await route.fulfill({ json: streamPayload() });
  });

  const button = name => page.getByRole('button', { name, exact: true });
  const byText = text => page.getByText(text, { exact: true });
  const language = () => page.getByLabel('Язык распознавания', { exact: true });
  const voice = () => page.getByLabel('Голос Sensei', { exact: true });
  const draft = () => page.locator('#sensei-conversation-answer');
  const batch = () => page.locator('.sensei-conversation-voice');
  const panel = () => page.locator('.sensei-stream-panel');
  const sounds = () => page.evaluate(() => globalThis.languageQa.sounds);
  async function use(control) {
    await control.focus();
    await page.keyboard.press('Enter');
  }
  async function requestRussianCommand() {
    await use(button('Начать запись'));
    await button('Остановить запись').waitFor();
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 350)));
    await use(button('Остановить запись'));
    await use(button('Распознать на этом устройстве'));
    const insert = batch().getByRole('button', { name: 'Вставить текст', exact: true });
    await insert.waitFor();
    await use(insert);
    await page.getByRole('heading', { name: 'Распознана голосовая команда', exact: true }).waitFor();
  }

  await page.goto(server.url + '/#/lesson/cafe-order?conversation=1');
  await button('Начать разговор').waitFor();
  assert.equal(await language().count(), 0);
  await voice().getByRole('option', { name: 'Мужской голос' }).count().then(count => assert.equal(count, 1));
  assert.equal(await voice().inputValue(), 'standard');
  assert.equal(await page.evaluate(() => globalThis.languageQa.microphones), 0);

  canTranscribe = true;
  await page.reload();
  await language().waitFor();
  assert.equal(await language().inputValue(), 'ja');
  await voice().selectOption('alternate');
  await language().selectOption('ru');
  await use(button('Начать разговор'));
  await button('Прослушать Sensei').waitFor();
  await draft().fill('すみません、');
  await requestRussianCommand();
  assert.deepEqual(await sounds(), []);
  assert.equal(await draft().inputValue(), 'すみません、');
  assert.equal(attempts.length, 0);
  await use(button('Выполнить команду'));
  await page.waitForFunction(() => globalThis.languageQa.sounds.length === 1);
  const [played] = await sounds();
  assert.match(played.currentSrc, /\/audio\/cafe-conversation-voice-alternate-order-tea\.mp3$/u);
  assert.equal(played.playbackRate, 0.8);
  assert.equal(played.preservesPitch, true);

  await requestRussianCommand();
  assert.equal(hintCalls, 0);
  assert.equal(await draft().inputValue(), 'すみません、');
  await use(button('Выполнить команду'));
  await byText('Назови напиток из урока и закончи реплику вежливой просьбой.').waitFor();
  assert.equal(hintCalls, 1);
  assert.equal(attempts.length, 0);
  await use(button('Продолжить'));
  await draft().waitFor();
  await page.reload();
  await language().waitFor();
  assert.equal(await language().inputValue(), 'ru');
  assert.equal(await voice().inputValue(), 'alternate');
  assert.equal(await draft().inputValue(), 'すみません、');
  assert.equal(await page.evaluate(() => globalThis.languageQa.microphones), 0);

  await language().selectOption('mixed');
  await use(button('Говорить в потоке'));
  await panel().getByText('Спасибо. 冷たい紅茶', { exact: true }).waitFor();
  assert.equal(await language().isEnabled(), false);
  assert.equal(await voice().isEnabled(), false);
  await use(button('Закончить реплику'));
  const insert = panel().getByRole('button', { name: 'Вставить текст', exact: true });
  await insert.waitFor();
  await use(insert);
  assert.equal(await draft().inputValue(), mixed);
  assert.equal(await button('Выполнить команду').count(), 0);
  assert.equal(attempts.length, 0);
  await draft().fill(japaneseAnswer);
  await use(button('Отправить ответ'));
  await page.locator('.sensei-conversation p.utterance-ja')
    .filter({ hasText: /^店内でお召し上がりですか、お持ち帰りですか。$/u }).waitFor();
  assert.equal(attempts.length, 1);
  assert.equal(attempts[0].assisted, true);
  const after = await api('progress/export');
  assert.equal(after.senseiConversation.attempts.length, 1);
  assert.deepEqual(after.attempts, baseline.attempts);
  assert.deepEqual(after.memory, baseline.memory);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
  assert.deepEqual(errors, []);
  console.log('На 320 px проверены языки и голос, подтверждение русских команд, смешанный поток и одна попытка после отправки.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
