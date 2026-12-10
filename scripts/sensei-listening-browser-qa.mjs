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
const { items: authored } = JSON.parse(await readFile(join(root, 'knowledge', 'sensei-listening.json'), 'utf8'));
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-sensei-listen-browser-'));
const build = join(workspace, 'release');
const errors = [];
const posts = [];
const audioRequests = [];
let server, browser, page;

const scene = () => page.locator('.sensei-cafe-scene');
const area = () => scene().locator('.sensei-listening');
const trigger = () => area().locator(':scope > summary');
const button = name => area().getByRole('button', { name, exact: true });
const textbox = () => scene().getByRole('textbox', { name: 'Ваш ответ на японском', exact: true });
const playback = () => area().locator('audio');
const submit = () => button('Отправить вариант');

async function api(path) {
  const response = await fetch(server.url + '/api/' + path);
  assert.equal(response.status, 200, path);
  return response.json();
}

async function activate(control) {
  await control.focus();
  await page.keyboard.press('Enter');
}

async function noOverflow() {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
}

async function play(repeat = false) {
  await activate(button(repeat ? 'Прослушать ещё раз' : 'Прослушать'));
  await page.waitForFunction(() => {
    const audio = document.querySelector('.sensei-listening audio');
    return audio && !audio.paused && audio.readyState >= 2 && audio.currentTime > 0;
  });
}

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  server = await launch(build, join(workspace, 'profile'));
  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  page = await browser.newPage({ viewport: { width: 320, height: 844 } });
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.stack ?? error.message));
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname.startsWith('/audio/')) audioRequests.push(url.pathname);
  });
  await page.addInitScript(() => {
    const qa = { mediaRequests: 0, ended: 0, lastAudio: null };
    globalThis.listeningQa = qa;
    if (navigator.mediaDevices) {
      const getUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async constraints => {
        qa.mediaRequests++;
        qa.stream = await getUserMedia(constraints);
        return qa.stream;
      };
    }
    document.addEventListener('play', event => {
      if (event.target.closest('.sensei-listening')) qa.lastAudio = event.target;
    }, true);
    document.addEventListener('ended', event => {
      if (event.target.closest('.sensei-listening')) qa.ended++;
    }, true);
  });

  const baseline = await api('progress/export');
  const listening = await api('sensei-cafe/listening');
  assert.ok(listening.items.length > 1);
  const [first, second] = listening.items;
  const firstSource = authored.find(item => item.id === first.id);
  const correct = first.options.find(option => option.id === firstSource.answerId);
  assert.ok(correct);
  assert.equal(first.feedback, null);
  assert.equal(Object.hasOwn(first, 'answerId'), false);
  assert.equal(Object.hasOwn(first, 'transcript'), false);

  await page.goto(server.url + '/#/lesson/cafe-order?dialogue=1');
  await textbox().fill('手入力の下書き');
  await trigger().waitFor();
  assert.equal(await area().evaluate(details => details.open), false);
  assert.deepEqual(audioRequests, []);
  await activate(trigger());
  await button('Прослушать').waitFor();
  await area().getByText(first.audio.label, { exact: true }).waitFor();
  assert.equal(await playback().count(), 0);
  assert.equal(await area().locator('.sensei-listening-transcript').count(), 0);
  assert.equal(await submit().isDisabled(), true);
  assert.deepEqual(audioRequests, []);
  await noOverflow();

  await activate(button('Пропустить'));
  assert.equal(await area().getByLabel('Задание', { exact: true }).inputValue(), '1');
  await area().locator('#sensei-listening-prompt').filter({ hasText: second.prompt }).waitFor();
  assert.equal(await area().locator('#sensei-listening-prompt').innerText(), second.prompt);
  assert.deepEqual(await api('progress/export'), baseline);
  await area().getByLabel('Задание', { exact: true }).selectOption('0');
  await area().getByRole('radio', { name: correct.label, exact: true }).check();
  assert.equal(await submit().isDisabled(), true);

  const brokenAudio = interception => interception.fulfill({ contentType: 'audio/mpeg', body: 'повреждённая запись' });
  await page.route('**' + first.audio.url, brokenAudio);
  await activate(button('Прослушать'));
  const mediaAlert = area().locator('.sensei-listening-media-error');
  await mediaAlert.waitFor();
  assert.equal(await mediaAlert.innerText(), 'Не удалось воспроизвести запись. Попробуйте ещё раз или пропустите задание.');
  await page.unroute('**' + first.audio.url, brokenAudio);
  assert.equal(await submit().isDisabled(), true);
  assert.deepEqual(await api('progress/export'), baseline);

  await play();
  await activate(scene().getByRole('button', { name: 'Дай подумать', exact: true }));
  await scene().getByRole('heading', { name: 'Пауза', exact: true }).waitFor();
  assert.equal(await playback().count(), 0);
  assert.equal(await page.evaluate(() => globalThis.listeningQa.lastAudio.paused), true);
  assert.equal(await page.evaluate(() => globalThis.listeningQa.ended), 0);
  assert.equal(await textbox().inputValue(), '手入力の下書き');
  await activate(scene().getByRole('button', { name: 'Продолжить', exact: true }));
  await button('Прослушать').waitFor();
  assert.equal(await submit().isDisabled(), true);
  assert.equal(await playback().count(), 0);
  assert.deepEqual(await api('progress/export'), baseline);

  await play();
  await button('Прослушать ещё раз').waitFor();
  assert.equal(await submit().isEnabled(), true);
  assert.equal(await page.evaluate(() => globalThis.listeningQa.ended), 1);
  assert.equal(await area().locator('.sensei-listening-transcript').count(), 0);
  await play(true);
  await button('Прослушать ещё раз').waitFor();
  assert.equal(await page.evaluate(() => globalThis.listeningQa.ended), 2);
  assert.deepEqual(await api('progress/export'), baseline);

  await page.route('**/api/sensei-cafe/listening', async interception => {
    if (interception.request().method() !== 'POST') return interception.continue();
    posts.push(interception.request().postDataJSON());
    if (posts.length > 1) return interception.continue();
    const accepted = await interception.fetch();
    assert.equal(accepted.status(), 200);
    await interception.abort('connectionreset');
  });
  await activate(submit());
  await button('Повторить отправку').waitFor();
  assert.equal(await area().locator('.sensei-listening-transcript').count(), 0);
  const saved = await api('progress/export');
  assert.equal(saved.senseiCafe.attempts.filter(attempt => attempt.sceneId === first.id).length, 1);
  await activate(button('Повторить отправку'));
  await area().getByText('Верно', { exact: true }).waitFor();
  const transcript = await area().locator('.sensei-listening-transcript').innerText();
  assert.equal(transcript, firstSource.audio.transcript);
  assert.deepEqual(posts[0], posts[1]);
  assert.equal(posts[0].optionId, firstSource.answerId);
  assert.equal(await page.evaluate(() => globalThis.listeningQa.mediaRequests), 0);
  await noOverflow();

  await play(true);
  await activate(scene().getByRole('button', { name: 'Начать запись', exact: true }));
  await scene().getByRole('button', { name: 'Остановить запись', exact: true }).waitFor();
  assert.equal(await playback().count(), 0);
  assert.equal(await page.evaluate(() => globalThis.listeningQa.mediaRequests), 1);
  const readsWhileRecording = audioRequests.length;
  await activate(button('Прослушать ещё раз'));
  await mediaAlert.waitFor();
  assert.equal(await mediaAlert.innerText(), 'Остановите запись, чтобы прослушать задание.');
  assert.equal(audioRequests.length, readsWhileRecording);
  await activate(scene().getByRole('button', { name: 'Дай подумать', exact: true }));
  await scene().getByRole('heading', { name: 'Пауза', exact: true }).waitFor();
  assert.equal(await page.evaluate(() => globalThis.listeningQa.stream.getTracks().every(track => track.readyState === 'ended')), true);
  await activate(scene().getByRole('button', { name: 'Продолжить', exact: true }));

  await play(true);
  await activate(trigger());
  assert.equal(await area().evaluate(details => details.open), false);
  await playback().waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => globalThis.listeningQa.lastAudio.paused), true);
  await activate(trigger());
  await play(true);
  await scene().getByText('Верно', { exact: true }).waitFor();
  await page.getByRole('link', { name: 'К уроку «Заказ в кафе»', exact: true }).click();
  await area().waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => globalThis.listeningQa.lastAudio.paused && !globalThis.listeningQa.lastAudio.isConnected), true);
  const done = await api('progress/export');
  assert.deepEqual(done, saved);
  assert.deepEqual(done.attempts, baseline.attempts);
  assert.deepEqual(done.memory, baseline.memory);
  assert.deepEqual(done.preferences, baseline.preferences);
  assert.deepEqual(errors, []);
  console.log('На 320 px проверены клавиатура, встроенное аудио без микрофона, пауза, пропуск, сбой, поздний транскрипт и одна сохранённая попытка после повтора.');
} catch (error) {
  if (page) {
    const state = await area().evaluate(panel => {
      const audio = panel.querySelector('audio');
      return {
        status: panel.querySelector('.sensei-listening-status')?.textContent,
        error: panel.querySelector('.sensei-listening-media-error')?.textContent,
        open: panel.open,
        hidden: panel.closest('[hidden]')?.outerHTML.slice(0, 100),
        readyState: audio?.readyState,
        mediaError: audio?.error?.message,
      };
    }).catch(() => undefined);
    console.error({ errors, audioRequests, state });
  }
  throw error;
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
}
