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
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-free-order-'));
const build = join(workspace, 'release');
const freeVersion = 'sensei-conversation-free-v1';
const menuQuestion = '何がありますか。';
const order = 'アイスコーヒーを二杯お願いします。';
const visit = '店内でお願いします。';
const update = '砂糖を入れて、やっぱり持ち帰りでお願いします。';
const priorDraft = 'すみません、冷たい紅茶を';
const posts = [];
const hints = [];
const errors = [];
let browser, server, page, transcriptions = 0, freeStart;

const button = name => page.getByRole('button', { name, exact: true });
const textbox = () => page.locator('#sensei-conversation-answer');
const modes = () => page.getByRole('navigation', { name: 'Режим разговора', exact: true });
const facts = () => page.getByRole('region', { name: 'Что уже обсудили', exact: true }).getByRole('listitem');
const heading = name => page.getByRole('heading', { name, exact: true });

async function api(segment) {
  const response = await fetch(server.url + '/api/' + segment);
  assert.equal(response.status, 200, segment);
  return response.json();
}

async function use(control) {
  await control.waitFor();
  await control.focus();
  await page.keyboard.press('Enter');
}

async function choose(title, mode) {
  const link = modes().getByRole('link', { name: title, exact: true });
  await use(link);
  await heading(title).waitFor();
  assert.equal(await link.getAttribute('aria-current'), 'page');
  assert.equal(new URL(page.url()).hash, '#/lesson/cafe-order?conversation=' + mode);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
}

async function answer(text) {
  await textbox().fill(text);
  await use(button('Отправить ответ'));
}

async function step(number) {
  await page.getByText('Шаг ' + number + ' из 3', { exact: true }).waitFor();
}

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  server = await launch(build, join(workspace, 'profile'));
  const baseline = await api('progress/export');
  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  page = await browser.newPage({ viewport: { width: 320, height: 844 } });
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    globalThis.freeOrderQa = { sounds: [], tracks: [] };
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async options => {
      const stream = await original(options);
      globalThis.freeOrderQa.tracks.push(...stream.getTracks());
      return stream;
    };
    document.addEventListener('play', event => {
      const audio = event.target;
      if (audio.currentSrc?.includes('/audio/cafe-')) globalThis.freeOrderQa.sounds.push(audio.currentSrc);
    }, true);
  });
  await page.route(/\/api\/sensei-conversation(?:\?|$)/u, async route => {
    const incoming = route.request();
    const input = incoming.method() === 'POST' ? incoming.postDataJSON() : null;
    if (input?.action === 'hint') hints.push(input);
    if (input) posts.push(input);
    const response = await route.fetch();
    const data = await response.json();
    assert.equal(response.status(), 200, data.error);
    if (input?.action === 'start' && input.version === freeVersion) freeStart = data;
    await route.fulfill({ response, json: { ...data, voice: { ...data.voice, transcription: true } } });
  });
  await page.route('**/api/sensei-conversation/transcribe', async route => {
    const request = route.request();
    const headers = request.headers();
    assert.equal(headers['x-nihongo-profile-id'], freeStart.profileId);
    assert.equal(headers['x-nihongo-version'], freeVersion);
    assert.equal(headers['x-nihongo-session-id'], freeStart.session.id);
    assert.equal(headers['x-nihongo-step-id'], freeStart.step.id);
    assert.equal(headers['x-nihongo-voice-language'], 'ja');
    assert.match(headers['content-type'], /^audio\/(ogg|webm|mp4)(?:;|$)/u);
    assert.ok(request.postDataBuffer()?.length);
    transcriptions += 1;
    await route.fulfill({ json: { profileId: freeStart.profileId, sessionId: freeStart.session.id,
      stepId: freeStart.step.id, language: 'ja', text: order } });
  });

  await page.goto(server.url + '/#/lesson/cafe-order');
  const entry = page.getByRole('link', { name: 'Свободный заказ', exact: true });
  assert.equal(await entry.getAttribute('href'), '#/lesson/cafe-order?conversation=free');
  await use(page.getByRole('link', { name: 'Диалог с Sensei', exact: true }));
  await heading('Диалог с Sensei').waitFor();
  await choose('Разговор с Sensei', '1');
  await use(button('Начать разговор'));
  await step(1);
  const standard = await api('sensei-conversation');
  assert.equal(standard.scene.id, 'tea-followup');
  await page.evaluate(({ profileId, scene, session, step, text }) => {
    sessionStorage.setItem('nihongo-sensei-conversation-draft', JSON.stringify({
      profileId, version: scene.version, sessionId: session.id, stepId: step.id, text, assisted: false,
    }));
  }, { ...standard, text: priorDraft });
  await page.reload();
  await step(1);
  assert.equal(await textbox().inputValue(), priorDraft);

  await choose('Свободный заказ', 'free');
  await heading('Свободный заказ в кафе').waitFor();
  await use(button('Начать разговор'));
  await step(1);
  assert.equal(freeStart.scene.id, 'tea-free-order');
  assert.equal(await textbox().inputValue(), '');
  assert.equal(await page.evaluate(() => globalThis.freeOrderQa.tracks.length), 0);

  await answer(menuQuestion);
  const clarification = page.getByRole('region', { name: 'Результат ответа', exact: true });
  await clarification.getByText('Sensei уточняет', { exact: true }).waitFor();
  assert.equal(await clarification.locator('p[lang="ja"]').innerText(), 'アイスティーとホットティー、アイスコーヒーとホットコーヒーがあります。');
  assert.equal(await clarification.locator('[lang="ru"]').innerText(), 'Есть холодный и горячий чёрный чай, холодный и горячий кофе.');
  assert.equal(await clarification.getByRole('button', { name: 'Прослушать уточнение', exact: true }).count(), 1);
  assert.equal(await clarification.getByRole('button', { name: 'Прослушать уточнение медленнее', exact: true }).count(), 1);
  assert.equal(await textbox().inputValue(), menuQuestion);
  assert.equal(await facts().count(), 0);
  assert.equal((await api('sensei-conversation?mode=free')).session.stepIndex, 0);
  await choose('Разговор с Sensei', '1');
  await step(1);
  assert.equal(await textbox().inputValue(), priorDraft);
  await choose('Свободный заказ', 'free');
  await step(1);
  assert.equal(await textbox().inputValue(), menuQuestion);

  await use(button('Дай подумать'));
  await use(button('Подсказка'));
  await page.locator('.sensei-cafe-hint').waitFor();
  assert.equal(hints.length, 1);
  assert.equal(hints[0].version, freeVersion);
  assert.equal(hints[0].level, 1);
  assert.equal(hints[0].stepId, freeStart.step.id);
  assert.equal(hints[0].sessionId, freeStart.session.id);
  await use(button('Продолжить'));
  assert.equal(await textbox().inputValue(), menuQuestion);

  await page.getByLabel('Голос Sensei', { exact: true }).selectOption('alternate');
  await use(button('Прослушать Sensei'));
  await page.waitForFunction(() => globalThis.freeOrderQa.sounds.length === 1);
  const [sample] = await page.evaluate(() => globalThis.freeOrderQa.sounds);
  assert.match(sample, /\/audio\/cafe-conversation-voice-alternate-order-tea\.mp3$/u);
  await use(button('Начать запись'));
  await button('Остановить запись').waitFor();
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 350)));
  await use(button('Остановить запись'));
  await use(button('Распознать на этом устройстве'));
  await button('Вставить текст').waitFor();
  assert.equal(transcriptions, 1);
  assert.equal(await textbox().inputValue(), menuQuestion);
  assert.equal(posts.filter(input => input.action === 'submit').length, 1);
  await use(button('Вставить текст'));
  assert.equal(await textbox().inputValue(), order);
  await use(button('Отправить ответ'));
  await step(2);
  assert.deepEqual(await facts().allTextContents(), ['Холодный кофе × 2']);
  await answer(visit);
  await step(3);
  assert.deepEqual(await facts().allTextContents(), ['Холодный кофе × 2', 'В кафе']);

  await textbox().fill(update);
  await page.reload();
  await step(3);
  assert.equal(await textbox().inputValue(), update);
  assert.deepEqual(await facts().allTextContents(), ['Холодный кофе × 2', 'В кафе']);
  await use(button('Отправить ответ'));
  await heading('Разговор завершён').waitFor();
  assert.deepEqual((await facts().allTextContents()).sort(), ['С сахаром', 'С собой', 'Холодный кофе × 2'].sort());
  const finished = await api('sensei-conversation?mode=free');
  assert.equal(finished.session.status, 'completed');
  assert.equal((await api('sensei-conversation')).session.id, standard.session.id);
  assert.equal((await api('sensei-conversation')).session.stepIndex, 0);
  assert.deepEqual(posts.filter(input => input.action === 'submit').map(input => input.answer), [menuQuestion, order, visit, update]);
  assert.ok(posts.filter(input => input.action === 'submit').every(input => input.version === freeVersion));
  const history = await api('progress/export');
  assert.deepEqual(history.attempts, baseline.attempts);
  assert.deepEqual(history.memory, baseline.memory);
  assert.deepEqual(history.senseiConversation.attempts.map(attempt => attempt.outcome), ['review', 'accepted', 'accepted', 'accepted']);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
  await choose('Разговор с Sensei', '1');
  await step(1);
  assert.equal(await textbox().inputValue(), priorDraft);
  assert.deepEqual(errors, []);
  console.log('На 320 px проверены клавиатура, два режима, старый черновик, уточнение без продвижения, голос и изменение заказа после перезагрузки.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
