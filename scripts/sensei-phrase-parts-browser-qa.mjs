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
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-phrase-parts-'));
const build = join(workspace, 'release');
const primaryProfile = join(workspace, 'first-profile');
const secondaryProfile = join(workspace, 'second-profile');
const meeting = '/#/lesson/meeting-plans?conversation=meeting';
const freeOrder = '/#/lesson/cafe-order?conversation=free';
const menuQuestion = '何がありますか。';
const meetingDraft = 'すみません、';
const errors = [];
let server, browser, page;
let damageFirstPart = false;

const button = name => page.getByRole('button', { name, exact: true });
const heading = name => page.getByRole('heading', { name, exact: true });
const tempo = () => page.getByLabel('Темп Sensei', { exact: true });
const voice = () => page.getByLabel('Голос Sensei', { exact: true });
const draft = () => page.locator('#sensei-conversation-answer');
const media = () => page.locator('#sensei-conversation .sensei-cafe-line audio');
const line = () => page.locator('#sensei-conversation .sensei-cafe-line');
const reply = () => page.getByRole('region', { name: 'Результат ответа', exact: true });
const parts = panel => panel.getByRole('group', { name: 'По частям', exact: true });
const part = (panel, number) => parts(panel).locator('[data-conversation-part="part-' + number + '"]');
const sounds = () => page.evaluate(() => globalThis.phraseQa.sounds);

async function api(segment) {
  const response = await fetch(server.url + '/api/' + segment);
  assert.equal(response.status, 200);
  return response.json();
}

async function press(control) {
  await control.waitFor();
  await control.focus();
  await page.keyboard.press('Enter');
}

async function play(control, filename, rate) {
  const before = (await sounds()).length;
  await press(control);
  await page.waitForFunction(({ before, filename }) =>
    globalThis.phraseQa.sounds.slice(before).some(entry => entry.src.endsWith('/' + filename)), { before, filename });
  const added = (await sounds()).slice(before);
  assert.equal(added.length, 1);
  assert.equal(added[0].rate, rate);
  assert.equal(added[0].preservesPitch, true);
  assert.equal(await media().count(), 1);
  assert.ok((await media().getAttribute('src')).endsWith('/' + filename));
}

async function assertStopped() {
  assert.equal(await media().evaluate(audio => audio.paused && !audio.hasAttribute('src')), true);
}

async function assertFits() {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
}

async function submit(text) {
  await draft().fill(text);
  await press(button('Отправить ответ'));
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
    globalThis.phraseQa = { sounds: [], tracks: [] };
    const nativeCapture = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async options => {
      const stream = await nativeCapture(options);
      globalThis.phraseQa.tracks.push(...stream.getTracks());
      return stream;
    };
    document.addEventListener('playing', event => {
      const audio = event.target;
      if (audio.matches?.('#sensei-conversation .sensei-cafe-line audio')) {
        globalThis.phraseQa.sounds.push({ src: audio.currentSrc, rate: audio.playbackRate, preservesPitch: audio.preservesPitch });
      }
    }, true);
  });
  await page.route(/\/api\/sensei-conversation(?:\?|$)/u, async route => {
    const response = await route.fetch();
    const data = await response.json();
    assert.equal(response.status(), 200, data.error);
    if (damageFirstPart && data.feedback?.reply?.parts) {
      const [first, second] = data.feedback.reply.parts;
      data.feedback.reply.parts = [
        { ...first, audio: second.audio, voices: {} },
        second,
        { ...second, id: 'part-3' },
      ];
    }
    await route.fulfill({ response, json: { ...data, voice: { ...data.voice, transcription: true } } });
  });
  await page.route('**/api/sensei-conversation/transcribe', async route => {
    const headers = route.request().headers();
    assert.equal(headers['x-nihongo-voice-language'], 'ru');
    assert.ok(route.request().postDataBuffer()?.length);
    await route.fulfill({ json: { profileId: headers['x-nihongo-profile-id'],
      sessionId: headers['x-nihongo-session-id'], stepId: headers['x-nihongo-step-id'],
      language: 'ru', text: 'Повторите медленнее.' } });
  });

  await page.goto(server.url + meeting);
  await tempo().waitFor();
  assert.equal(await tempo().inputValue(), '1');
  assert.deepEqual(await tempo().locator('option').allTextContents(), ['0,6×', '0,8×', '1×', '1,2×']);
  await press(button('Начать разговор'));
  await parts(line()).waitFor();
  assert.equal(await part(line(), 1).innerText(), '待ち合わせ場所は、');
  assert.equal(await part(line(), 2).innerText(), '駅の前と東口のどちらがいいですか。');
  assert.equal(await part(line(), 1).getAttribute('lang'), 'ja');
  await draft().fill(meetingDraft);
  const meetingProgress = await api('progress/export');
  assert.deepEqual(await sounds(), []);
  await assertStopped();
  await tempo().selectOption('1.2');
  await play(button('Прослушать Sensei'), 'sensei-meeting-place.mp3', 1.2);
  await play(part(line(), 1), 'sensei-phrase-part-meeting-place-1.mp3', 1.2);
  await play(part(line(), 2), 'sensei-phrase-part-meeting-place-2.mp3', 1.2);
  const beforeChange = await sounds();
  await tempo().selectOption('0.6');
  await assertStopped();
  assert.deepEqual(await sounds(), beforeChange);
  await voice().selectOption('alternate');
  await play(part(line(), 1), 'sensei-phrase-part-voice-alternate-meeting-place-1.mp3', 0.6);
  await play(part(line(), 2), 'sensei-phrase-part-voice-alternate-meeting-place-2.mp3', 0.6);
  await press(button('Дай подумать'));
  await heading('Пауза').waitFor();
  await assertStopped();
  assert.equal(await part(line(), 2).isDisabled(), true);
  assert.equal(await part(line(), 2).getAttribute('lang'), 'ja');
  assert.equal(await draft().inputValue(), meetingDraft);
  await press(button('Продолжить'));
  await assertStopped();

  await page.getByLabel('Язык распознавания', { exact: true }).selectOption('ru');
  await play(part(line(), 1), 'sensei-phrase-part-voice-alternate-meeting-place-1.mp3', 0.6);
  await press(button('Начать запись'));
  await button('Остановить запись').waitFor();
  await assertStopped();
  assert.equal(await page.evaluate(() => globalThis.phraseQa.tracks.at(-1)?.readyState), 'live');
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 350)));
  await press(button('Остановить запись'));
  await press(button('Распознать на этом устройстве'));
  await press(button('Вставить текст'));
  assert.equal(await draft().inputValue(), meetingDraft);
  await play(button('Выполнить команду'), 'sensei-meeting-voice-alternate-place.mp3', 0.48);
  assert.deepEqual(await api('progress/export'), meetingProgress);
  await assertFits();

  await page.reload();
  await parts(line()).waitFor();
  assert.equal(await tempo().inputValue(), '0.6');
  assert.equal(await voice().inputValue(), 'alternate');
  assert.equal(await draft().inputValue(), meetingDraft);
  await assertStopped();
  assert.deepEqual(await sounds(), []);

  await page.goto(server.url + freeOrder);
  await press(button('Начать разговор'));
  await submit(menuQuestion);
  await parts(reply()).waitFor();
  assert.equal(await part(reply(), 1).innerText(), 'アイスティーとホットティー、');
  assert.equal(await part(reply(), 2).innerText(), 'アイスコーヒーとホットコーヒーがあります。');
  assert.equal(await tempo().inputValue(), '0.6');
  const cafeProgress = await api('progress/export');
  await tempo().selectOption('1.2');
  await play(button('Прослушать уточнение медленнее'), 'sensei-clarification-voice-alternate-cafe-menu.mp3', 0.8);
  await tempo().selectOption('0.8');
  await play(button('Прослушать уточнение'), 'sensei-clarification-voice-alternate-cafe-menu.mp3', 0.8);
  await play(button('Прослушать уточнение медленнее'), 'sensei-clarification-voice-alternate-cafe-menu.mp3', 0.64);
  await play(part(reply(), 1), 'sensei-phrase-part-voice-alternate-clarification-cafe-menu-1.mp3', 0.8);
  await play(part(reply(), 2), 'sensei-phrase-part-voice-alternate-clarification-cafe-menu-2.mp3', 0.8);
  await voice().selectOption('standard');
  await assertStopped();
  await play(part(reply(), 1), 'sensei-phrase-part-clarification-cafe-menu-1.mp3', 0.8);
  await play(part(reply(), 2), 'sensei-phrase-part-clarification-cafe-menu-2.mp3', 0.8);
  assert.equal(await draft().inputValue(), menuQuestion);
  assert.deepEqual(await api('progress/export'), cafeProgress);
  await assertFits();

  damageFirstPart = true;
  await submit(menuQuestion);
  await part(reply(), 1).waitFor({ state: 'detached' });
  assert.equal(await part(reply(), 2).count(), 1);
  assert.equal(await parts(reply()).getByRole('button').count(), 1);
  await assertStopped();
  await play(button('Прослушать уточнение'), 'sensei-clarification-cafe-menu.mp3', 0.8);

  const port = new URL(server.url).port;
  await server.stop();
  server = await launch(build, secondaryProfile, port);
  await page.reload();
  await tempo().waitFor();
  assert.notEqual((await api('session')).profileId, primaryId);
  assert.equal(await tempo().inputValue(), '1');
  await tempo().selectOption('1.2');
  await server.stop();
  server = await launch(build, primaryProfile, port);
  await page.reload();
  await tempo().waitFor();
  assert.equal((await api('session')).profileId, primaryId);
  assert.equal(await tempo().inputValue(), '0.8');
  assert.deepEqual(errors, []);
  console.log('На 320 px проверены части главной реплики и уточнения, оба голоса, темп, пауза, запись, черновик, fallback и настройки профилей.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
