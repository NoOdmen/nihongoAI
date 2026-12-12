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
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-conversation-browser-'));
const build = join(workspace, 'release');
let browser, server, staleReply;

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
  const posts = [];
  const transcriptions = [];
  let loseAnswerConfirmation = true;
  let transcriptionAvailable = true;
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    globalThis.conversationQa = { streams: [], replyStarts: [] };
    const getUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async constraints => {
      const stream = await getUserMedia(constraints);
      globalThis.conversationQa.streams.push(stream);
      return stream;
    };
    document.addEventListener('play', event => {
      if (event.target.currentSrc.includes('/audio/cafe-')) globalThis.conversationQa.replyStarts.push(event.target.currentSrc);
    }, true);
  });
  await page.route(/\/api\/sensei-conversation(?:\?|$)/u, async route => {
    const method = route.request().method();
    const payload = method === 'POST' ? route.request().postDataJSON() : null;
    if (payload?.action === 'hint') {
      assert.equal(payload.level, 1);
      assert.equal(payload.stepId, 'order-tea');
    } else if (payload) posts.push(payload);
    const response = await route.fetch();
    if (response.status() === 409 && payload?.action === 'submit') {
      staleReply = payload;
      await route.fulfill({ response });
      return;
    }
    assert.equal(response.status(), 200);
    const data = await response.json();
    if (payload?.action === 'submit' && loseAnswerConfirmation) {
      loseAnswerConfirmation = false;
      await route.abort('failed');
      return;
    }
    await route.fulfill({ response, json: { ...data, voice: { ...data.voice, transcription: transcriptionAvailable } } });
  });
  await page.route('**/api/sensei-conversation/transcribe', async route => {
    const headers = route.request().headers();
    assert.match(headers['content-type'], /^audio\/(webm|ogg|mp4)(?:;|$)/u);
    assert.equal(headers['x-nihongo-step-id'], 'order-tea');
    assert.equal(headers['x-nihongo-session-id'], posts[0].requestId);
    assert.equal(headers['x-nihongo-profile-id'], posts[0].profileId);
    assert.equal(headers['x-nihongo-version'], posts[0].version);
    assert.ok(route.request().postDataBuffer()?.length);
    transcriptions.push(headers);
    await route.fulfill({ json: { profileId: posts[0].profileId, sessionId: posts[0].requestId,
      stepId: 'order-tea', text: 'アイスティーをください。' } });
  });

  const button = name => page.getByRole('button', { name, exact: true });
  const draft = () => page.getByRole('textbox').first();
  async function use(control) {
    await control.focus();
    await page.keyboard.press('Enter');
  }
  async function mediaCounts() {
    return page.evaluate(() => [globalThis.conversationQa.streams.length, globalThis.conversationQa.replyStarts.length]);
  }
  const visible = word => page.getByText(word, { exact: true }).waitFor();

  await page.goto(server.url + '/#/lesson/cafe-order?dialogue=1');
  await use(page.getByRole('link', { name: 'Разговор с Sensei', exact: true }));
  await button('Начать разговор').waitFor();
  assert.deepEqual(await mediaCounts(), [0, 0]);
  assert.equal((await api('sensei-conversation')).session, null);
  await use(button('Начать разговор'));
  await visible('いらっしゃいませ。');
  assert.deepEqual(await mediaCounts(), [0, 0]);
  await draft().fill('すみません、');
  await use(button('Прослушать Sensei'));
  await page.waitForFunction(() => globalThis.conversationQa.replyStarts.length === 1);
  await use(button('Начать запись'));
  await button('Остановить запись').waitFor();
  await page.waitForFunction(() => !Array.from(document.querySelectorAll('audio'))
    .some(audio => audio.currentSrc.includes('/audio/cafe-') && !audio.paused));
  await use(button('Дай подумать'));
  await page.getByRole('heading', { name: 'Пауза', exact: true }).waitFor();
  await page.waitForFunction(() => globalThis.conversationQa.streams[0].getTracks().every(track => track.readyState === 'ended'));
  await page.clock.install();
  await page.clock.fastForward(10 * 60 * 1000);
  await page.getByRole('heading', { name: 'Пауза', exact: true }).waitFor();
  await visible('いらっしゃいませ。');
  assert.equal(await draft().inputValue(), 'すみません、');
  assert.equal(transcriptions.length, 0);
  assert.equal(posts.length, 1);
  await use(button('Подсказка'));
  await visible('Назови напиток из урока и закончи реплику вежливой просьбой.');
  await use(button('Продолжить'));
  await button('Начать запись').waitFor();
  assert.deepEqual(await mediaCounts(), [1, 1]);
  assert.equal(await draft().inputValue(), 'すみません、');
  await use(button('Начать запись'));
  await button('Остановить запись').waitFor();
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 350)));
  await use(button('Остановить запись'));
  await button('Распознать на этом устройстве').waitFor();
  assert.equal(transcriptions.length, 0);
  await use(button('Распознать на этом устройстве'));
  await button('Вставить текст').waitFor();
  assert.equal(posts.length, 1);
  assert.equal(transcriptions.length, 1);
  await use(button('Вставить текст'));
  assert.equal(await draft().inputValue(), 'アイスティーをください。');
  await use(button('Отправить ответ'));
  await button('Повторить отправку').waitFor();
  assert.equal((await api('sensei-conversation')).step.id, 'takeaway');
  await use(button('Повторить отправку'));
  const takeawayLine = page.locator('.sensei-conversation p.utterance-ja')
    .filter({ hasText: /^店内でお召し上がりですか、お持ち帰りですか。$/u });
  await takeawayLine.waitFor();
  assert.deepEqual(posts[1], posts[2]);
  assert.equal(posts[1].assisted, true);
  assert.equal(await draft().inputValue(), '');
  await draft().fill('持ち帰りでお願いします。');
  await page.reload();
  await takeawayLine.waitFor();
  await visible('Гость заказывает холодный чёрный чай.');
  assert.equal(await draft().inputValue(), '持ち帰りでお願いします。');
  assert.deepEqual(await mediaCounts(), [0, 0]);
  await draft().fill('ここで飲みます。');
  loseAnswerConfirmation = true;
  await use(button('Отправить ответ'));
  await button('Повторить отправку').waitFor();
  const pending = posts.at(-1);
  await page.reload();
  await button('Повторить отправку').waitFor();
  assert.equal(await draft().inputValue(), pending.answer);
  await use(button('Повторить отправку'));
  await visible('Попробуйте ещё раз');
  assert.deepEqual(posts.at(-1), pending);
  await draft().fill('持ち帰りでお願いします。');
  await use(button('Отправить ответ'));
  await visible('お砂糖はお付けしますか。');
  assert.equal(pending.attemptRevision, 0);
  assert.equal(posts.at(-1).attemptRevision, 1);
  assert.notEqual(posts.at(-1).requestId, pending.requestId);
  await draft().fill('砂糖はいりません。');
  await use(button('Отправить ответ'));
  await button('Начать заново').waitFor();
  const completed = await api('sensei-conversation');
  assert.equal(completed.session.status, 'completed');
  assert.equal(completed.context.length, 3);
  const final = await api('progress/export');
  assert.equal(final.senseiConversation.attempts.length, 4);
  assert.deepEqual(final.attempts, baseline.attempts);
  assert.deepEqual(final.memory, baseline.memory);
  assert.equal(final.senseiCafe, baseline.senseiCafe);
  transcriptionAvailable = false;
  await use(button('Начать заново'));
  await visible('いらっしゃいませ。');
  assert.equal((await api('progress/export')).senseiConversation.sessions.length, 2);
  await visible('Локальное распознавание сейчас недоступно. Можно ответить текстом.');
  assert.equal(await button('Начать запись').count(), 0);
  assert.equal(await draft().isEditable(), true);
  await draft().fill('アイスティーをください。');
  const port = new URL(server.url).port;
  await server.stop();
  server = await launch(build, join(workspace, 'profile'), port);
  await use(button('Отправить ответ'));
  await button('Загрузить текущий шаг').waitFor();
  assert.equal((await api('progress/export')).senseiConversation.attempts.length, 4);
  await use(button('Загрузить текущий шаг'));
  await visible('いらっしゃいませ。');
  assert.equal(await draft().inputValue(), 'アイスティーをください。');
  await use(button('Отправить ответ'));
  await takeawayLine.waitFor();
  assert.notEqual(posts.at(-1).attemptContext, staleReply.attemptContext);
  assert.equal((await api('progress/export')).senseiConversation.attempts.length, 5);
  assert.deepEqual(await mediaCounts(), [0, 0]);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
  assert.deepEqual(errors, []);
  console.log('На 320 px проверены запись и пауза, три реплики, повтор отправки, черновик после перезагрузки и новый разговор.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
