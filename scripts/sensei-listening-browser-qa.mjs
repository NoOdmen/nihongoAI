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
const dictationManifest = JSON.parse(await readFile(join(root, 'knowledge', 'sensei-dictation.json'), 'utf8'));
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
const dictation = () => area().getByLabel('Запишите услышанное по-японски', { exact: true });
const dictationSubmit = () => button('Отправить диктант');
const exercisePicker = () => area().getByLabel('Задание', { exact: true });
const dictationRate = () => area().getByLabel('Темп диктанта', { exact: true });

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
  assert.equal(listening.dictation.version, dictationManifest.version);
  assert.equal(listening.dictation.items.length, dictationManifest.items.length);
  assert.ok(listening.dictation.items.length > 1);
  const [firstDictation] = listening.dictation.items;
  const dictationSource = dictationManifest.items.find(item => item.id === firstDictation.id);
  assert.ok(dictationSource?.audio.transcript);
  for (const item of listening.dictation.items) {
    assert.equal(item.feedback, null);
    assert.equal(Object.hasOwn(item, 'options'), false);
    assert.equal(Object.hasOwn(item, 'accepted'), false);
    assert.equal(Object.hasOwn(item.audio, 'transcript'), false);
  }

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

  let loseDictationRequest = true;
  await page.route('**/api/sensei-cafe/listening', async interception => {
    if (interception.request().method() !== 'POST') return interception.continue();
    const body = interception.request().postDataJSON();
    posts.push(body);
    if (body.itemId === firstDictation.id && loseDictationRequest) {
      loseDictationRequest = false;
      await interception.abort('connectionreset');
      return;
    }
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

  await activate(button('Диктант'));
  assert.equal(await button('Диктант').getAttribute('aria-pressed'), 'true');
  assert.equal(await button('Диктант').evaluate(control => control === document.activeElement), true);
  assert.equal(await playback().count(), 0);
  assert.equal(await area().locator('.sensei-listening-transcript').count(), 0);
  assert.equal(await area().getByRole('radio').count(), 0);
  assert.equal(await dictation().getAttribute('lang'), 'ja');
  assert.equal(await dictation().getAttribute('maxlength'), '240');
  assert.equal(await dictationSubmit().isDisabled(), true);
  await activate(button('Пропустить'));
  assert.equal(await exercisePicker().inputValue(), '1');
  await dictation().fill('途中の答え');
  await exercisePicker().selectOption('0');
  await dictation().fill('聞いた言葉');
  await dictationRate().selectOption('0.8');
  assert.equal(await dictationSubmit().isDisabled(), true);
  await play();
  assert.equal(await playback().evaluate(audio => audio.playbackRate === 0.8 && audio.preservesPitch), true);
  assert.ok(audioRequests.includes(firstDictation.audio.url));
  await activate(button('Понимание'));
  assert.equal(await exercisePicker().inputValue(), '0');
  assert.equal(await area().locator('.sensei-listening-transcript').innerText(), firstSource.audio.transcript);
  assert.equal(await playback().count(), 0);
  await play(true);
  assert.equal(await playback().evaluate(audio => audio.playbackRate), 1);
  await activate(button('Диктант'));
  assert.equal(await playback().count(), 0);
  assert.equal(await dictationRate().inputValue(), '0.8');
  assert.equal(await dictation().inputValue(), '聞いた言葉');
  assert.equal(await dictationSubmit().isDisabled(), true);
  await exercisePicker().selectOption('1');
  assert.equal(await dictation().inputValue(), '途中の答え');
  await exercisePicker().selectOption('0');
  assert.deepEqual(await api('progress/export'), saved);
  await noOverflow();

  await play();
  await button('Прослушать ещё раз').waitFor();
  await dictation().fill(dictationSource.audio.transcript);
  assert.equal(await dictationSubmit().isEnabled(), true);
  await dictation().evaluate(control => {
    control.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    control.form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  assert.equal(await dictationSubmit().isDisabled(), true);
  assert.equal(posts.length, 2);
  await dictation().evaluate(control => control.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })));
  assert.equal(await dictationSubmit().isEnabled(), true);

  await activate(dictationSubmit());
  await button('Повторить отправку').waitFor();
  assert.equal(await area().locator('.sensei-listening-transcript').count(), 0);
  assert.deepEqual(await api('progress/export'), saved);
  await page.reload();
  await trigger().waitFor();
  assert.equal(await area().evaluate(details => details.open), false);
  await activate(trigger());
  await button('Повторить отправку').waitFor();
  assert.equal(await button('Диктант').getAttribute('aria-pressed'), 'true');
  assert.equal(await dictation().inputValue(), dictationSource.audio.transcript);
  assert.equal(await dictationRate().inputValue(), '0.8');
  assert.equal(await playback().count(), 0);
  assert.equal(await area().locator('.sensei-listening-transcript').count(), 0);
  await activate(button('Повторить отправку'));
  await area().getByText('Верно', { exact: true }).waitFor();
  assert.equal(await area().locator('.sensei-listening-transcript').innerText(), dictationSource.audio.transcript);
  assert.equal(await area().getByText(dictationSource.explanation, { exact: true }).count(), 1);
  assert.deepEqual(posts[2], posts[3]);
  assert.equal(posts[2].answer, dictationSource.audio.transcript);
  assert.equal(posts[2].version, dictationManifest.version);
  assert.equal(Object.hasOwn(posts[2], 'optionId'), false);
  assert.equal(await page.evaluate(({ profileId, itemId }) => {
    const saved = JSON.parse(sessionStorage.getItem('nihongo-sensei-listening:' + profileId));
    const state = saved.catalogs.dictation;
    return !state.pending && !state.drafts.some(([id]) => id === itemId) &&
      state.drafts.some(([, answer]) => answer === '途中の答え');
  }, { profileId: listening.profileId, itemId: firstDictation.id }), true);
  const afterDictation = await api('progress/export');
  const dictationAttempts = afterDictation.senseiCafe.attempts.filter(attempt => attempt.sceneId === firstDictation.id);
  assert.equal(dictationAttempts.length, 1);
  assert.equal(dictationAttempts[0].contentVersion, dictationManifest.version);
  assert.equal(dictationAttempts[0].correct, true);
  assert.equal(Object.hasOwn(dictationAttempts[0], 'answer'), false);

  await activate(button('Понимание'));
  assert.equal(await exercisePicker().inputValue(), '0');
  await play(true);
  await page.getByRole('link', { name: 'К уроку «Заказ в кафе»', exact: true }).click();
  await area().waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => globalThis.listeningQa.lastAudio.paused && !globalThis.listeningQa.lastAudio.isConnected), true);
  await page.goto(server.url + '/#/lesson/cafe-order?dialogue=1&listen=dictation');
  await button('Диктант').waitFor();
  assert.equal(await button('Диктант').getAttribute('aria-pressed'), 'true');
  assert.equal(await area().evaluate(details => details.open), true);
  assert.equal(await playback().count(), 0);
  assert.equal(await area().locator('.sensei-listening-transcript').innerText(), dictationSource.audio.transcript);
  const done = await api('progress/export');
  assert.deepEqual(done, afterDictation);
  assert.deepEqual(done.attempts, baseline.attempts);
  assert.deepEqual(done.memory, baseline.memory);
  assert.deepEqual(done.preferences, baseline.preferences);
  assert.deepEqual(errors, []);
  console.log('На 320 px проверены понимание и диктант, реальный звук, IME, пропуск, черновики, обрывы HTTP и поздняя расшифровка.');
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
