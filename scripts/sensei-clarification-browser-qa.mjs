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
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-clarification-audio-'));
const build = join(workspace, 'release');
const posts = [];
const errors = [];
let server, browser, page;
let removeAudio = false;
let transcriptions = 0;

const cafe = {
  route: '/#/lesson/cafe-order?conversation=free', question: '何がありますか。', id: 'cafe-menu',
  reply: { ja: 'アイスティーとホットティー、アイスコーヒーとホットコーヒーがあります。', ru: 'Есть холодный и горячий чёрный чай, холодный и горячий кофе.' },
};
const meeting = {
  route: '/#/lesson/meeting-plans?conversation=meeting', question: '東口はありますか？', id: 'meeting-east-exit',
  reply: { ja: '東口で待ち合わせることもできます。', ru: 'Можно договориться о встрече у восточного выхода.' },
};
const button = name => page.getByRole('button', { name, exact: true });
const heading = name => page.getByRole('heading', { name, exact: true });
const replyPanel = () => page.getByRole('region', { name: 'Результат ответа', exact: true });
const draft = () => page.locator('#sensei-conversation-answer');
const media = () => page.locator('#sensei-conversation .sensei-cafe-line audio');
const sounds = () => page.evaluate(() => globalThis.clarificationQa.sounds);

async function exportProgress() {
  const response = await fetch(server.url + '/api/progress/export');
  assert.equal(response.status, 200);
  return response.json();
}

async function press(control) {
  await control.waitFor();
  await control.focus();
  await page.keyboard.press('Enter');
}

async function answer(text) {
  await draft().fill(text);
  await press(button('Отправить ответ'));
}

async function assertStopped() {
  assert.equal(await media().evaluate(audio => audio.paused && !audio.hasAttribute('src')), true);
}

async function assertNoOverflow() {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
}

async function play(label, filename, rate) {
  const previous = (await sounds()).length;
  await press(button(label));
  await page.waitForFunction(({ previous, filename }) => {
    return globalThis.clarificationQa.sounds.slice(previous).some(entry => entry.src.endsWith('/' + filename));
  }, { previous, filename });
  const added = (await sounds()).slice(previous);
  assert.equal(added.length, 1);
  assert.equal(added[0].rate, rate);
  assert.equal(added[0].preservesPitch, true);
  assert.equal(await media().count(), 1);
  assert.ok((await media().getAttribute('src')).endsWith('/' + filename));
}

async function checkReply(scene) {
  await replyPanel().getByText('Sensei уточняет', { exact: true }).waitFor();
  assert.equal(await replyPanel().locator('p[lang="ja"]').innerText(), scene.reply.ja);
  assert.equal(await replyPanel().locator('[lang="ru"]').innerText(), scene.reply.ru);
  assert.equal(await draft().inputValue(), scene.question);
}

async function openQuestion(scene) {
  await page.goto(server.url + scene.route);
  const previous = await sounds();
  await press(button('Начать разговор'));
  await answer(scene.question);
  await checkReply(scene);
  assert.deepEqual(await sounds(), previous);
  await assertStopped();
  await assertNoOverflow();
}

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  server = await launch(build, join(workspace, 'profile'));
  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  page = await browser.newPage({ viewport: { width: 320, height: 844 } });
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    globalThis.clarificationQa = { sounds: [], tracks: [] };
    const nativeCapture = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async options => {
      const stream = await nativeCapture(options);
      globalThis.clarificationQa.tracks.push(...stream.getTracks());
      return stream;
    };
    document.addEventListener('playing', event => {
      const audio = event.target;
      if (audio.matches?.('#sensei-conversation .sensei-cafe-line audio')) {
        globalThis.clarificationQa.sounds.push({ src: audio.currentSrc, rate: audio.playbackRate, preservesPitch: audio.preservesPitch });
      }
    }, true);
  });
  await page.route(/\/api\/sensei-conversation(?:\?|$)/u, async route => {
    const incoming = route.request();
    if (incoming.method() === 'POST') posts.push(incoming.postDataJSON());
    const response = await route.fetch();
    const data = await response.json();
    assert.equal(response.status(), 200, data.error);
    if (removeAudio && data.feedback?.reply) {
      const { ja, ru } = data.feedback.reply;
      data.feedback.reply = { ja, ru };
    }
    await route.fulfill({ response, json: { ...data, voice: { ...data.voice, transcription: true } } });
  });
  await page.route('**/api/sensei-conversation/transcribe', async route => {
    const headers = route.request().headers();
    assert.equal(headers['x-nihongo-voice-language'], 'ru');
    assert.ok(route.request().postDataBuffer()?.length);
    transcriptions += 1;
    await route.fulfill({ json: { profileId: headers['x-nihongo-profile-id'],
      sessionId: headers['x-nihongo-session-id'], stepId: headers['x-nihongo-step-id'],
      language: 'ru', text: 'Повторите медленнее.' } });
  });

  await openQuestion(cafe);
  const postCount = posts.length;
  const beforePlayback = await exportProgress();
  await play('Прослушать уточнение', 'sensei-clarification-' + cafe.id + '.mp3', 1);
  await play('Прослушать уточнение медленнее', 'sensei-clarification-' + cafe.id + '.mp3', 0.8);
  assert.equal(await button('Прослушать уточнение').isVisible(), true);
  await press(button('Дай подумать'));
  await heading('Пауза').waitFor();
  await assertStopped();
  assert.equal(await button('Прослушать уточнение').isDisabled(), true);
  assert.equal(await button('Прослушать уточнение медленнее').isDisabled(), true);
  assert.equal(await draft().inputValue(), cafe.question);
  const pausedSounds = await sounds();
  await press(button('Продолжить'));
  await assertStopped();
  assert.deepEqual(await sounds(), pausedSounds);

  const voice = page.getByLabel('Голос Sensei', { exact: true });
  await play('Прослушать уточнение', 'sensei-clarification-' + cafe.id + '.mp3', 1);
  await voice.selectOption('alternate');
  await assertStopped();
  await play('Прослушать уточнение', 'sensei-clarification-voice-alternate-' + cafe.id + '.mp3', 1);
  await play('Прослушать Sensei', 'cafe-conversation-voice-alternate-order-tea.mp3', 1);
  await play('Прослушать уточнение медленнее', 'sensei-clarification-voice-alternate-' + cafe.id + '.mp3', 0.8);
  assert.equal(await button('Прослушать Sensei').isVisible(), true);
  await page.getByLabel('Язык распознавания', { exact: true }).selectOption('ru');
  await press(button('Начать запись'));
  await button('Остановить запись').waitFor();
  await assertStopped();
  assert.equal(await page.evaluate(() => globalThis.clarificationQa.tracks.at(-1)?.readyState), 'live');
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 350)));
  await press(button('Остановить запись'));
  await press(button('Распознать на этом устройстве'));
  await press(button('Вставить текст'));
  assert.equal(transcriptions, 1);
  assert.equal(await draft().inputValue(), cafe.question);
  await play('Выполнить команду', 'cafe-conversation-voice-alternate-order-tea.mp3', 0.8);
  assert.equal(posts.length, postCount);
  assert.deepEqual(await exportProgress(), beforePlayback);

  await answer('アイスコーヒーをお願いします。');
  await page.getByText('Шаг 2 из 3', { exact: true }).waitFor();
  await assertStopped();
  assert.equal(await button('Прослушать уточнение').count(), 0);

  await openQuestion(meeting);
  await voice.selectOption('standard');
  const beforeMeetingAudio = await exportProgress();
  const meetingPostCount = posts.length;
  await play('Прослушать уточнение', 'sensei-clarification-' + meeting.id + '.mp3', 1);
  await voice.selectOption('alternate');
  await assertStopped();
  await play('Прослушать уточнение медленнее', 'sensei-clarification-voice-alternate-' + meeting.id + '.mp3', 0.8);
  assert.equal(posts.length, meetingPostCount);
  assert.deepEqual(await exportProgress(), beforeMeetingAudio);
  await assertNoOverflow();

  removeAudio = true;
  await answer(meeting.question);
  await replyPanel().getByText('Sensei уточняет', { exact: true }).waitFor();
  await button('Прослушать уточнение').waitFor({ state: 'detached' });
  await checkReply(meeting);
  await assertStopped();
  assert.equal(await button('Прослушать уточнение медленнее').count(), 0);
  assert.deepEqual(errors, []);
  console.log('На 320 px проверены уточнения в кафе и на встрече, обе озвучки, 0.8×, клавиатура, пауза, запись и отсутствие новых попыток от проигрывания.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
