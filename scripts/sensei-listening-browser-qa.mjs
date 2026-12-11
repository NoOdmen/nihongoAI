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
const comprehensionManifest = JSON.parse(await readFile(join(root, 'knowledge', 'sensei-comprehension.json'), 'utf8'));
const retellManifest = JSON.parse(await readFile(join(root, 'knowledge', 'sensei-retell.json'), 'utf8'));
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-sensei-listen-browser-'));
const build = join(workspace, 'release');
const errors = [];
const posts = [];
const audioRequests = [];
const alternativeServers = [];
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
const comprehension = () => area().getByLabel('Ответьте своими словами по-русски', { exact: true });
const comprehensionSubmit = () => button('Отправить ответ');
const comprehensionRoute = '/#/lesson/cafe-order?dialogue=1&listen=comprehension';
const retellRoute = '/#/lesson/cafe-order?dialogue=1&listen=retell';
const retell = () => area().locator('#sensei-listening-retell');
const retellSubmit = () => button('Отправить пересказ');
const retellRate = () => area().getByLabel('Темп прослушивания', { exact: true });

async function api(path, instance = server) {
  const response = await fetch(instance.url + '/api/' + path);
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

async function playSegment(criterion) {
  const url = '/audio/' + criterion.audio.file;
  await activate(button(`Прослушать фрагмент «${criterion.label}»`));
  await page.waitForFunction(path => {
    const audio = document.querySelector('.sensei-listening audio');
    return audio && !audio.paused && audio.currentTime > 0 && new URL(audio.currentSrc).pathname === path;
  }, url);
  assert.equal(await playback().count(), 1);
  assert.equal(await playback().evaluate(audio => audio.playbackRate === 0.8 && audio.preservesPitch), true);
  assert.ok(audioRequests.includes(url));
}

async function openComprehension(instance = server) {
  await page.goto(instance.url + comprehensionRoute);
  await comprehension().waitFor();
  assert.equal(await button('Своими словами').getAttribute('aria-pressed'), 'true');
  assert.equal(await area().evaluate(details => details.open), true);
  assert.equal(await playback().count(), 0);
  assert.equal(await area().locator('[data-listening-expected], .sensei-listening-transcript, [data-listening-translation]').count(), 0);
}

async function checkComprehension(source, correct) {
  const result = area().locator('#sensei-listening-result');
  const title = correct === null ? 'Сверьте с разбором' : correct ? 'Верно' : 'Разберём ответ';
  await result.getByText(title, { exact: true }).waitFor();
  assert.equal(await result.locator('[data-listening-expected]').innerText(), 'Ожидаемый смысл ' + source.expected);
  assert.equal(await result.locator('.sensei-listening-transcript').innerText(), source.audio.transcript);
  assert.equal(await result.locator('[data-listening-translation]').innerText(), 'Перевод ' + source.translation);
  assert.equal(await result.getByText(source.explanation, { exact: true }).count(), 1);
  assert.equal(await result.evaluate(node => node.classList.contains('incorrect')), correct === false);
  assert.equal(await result.evaluate(node => node.classList.contains('sensei-listening-neutral')), correct === null);
  if (correct === null) {
    assert.equal(await result.evaluate(node => {
      const sample = document.createElement('span');
      sample.style.backgroundColor = 'var(--surface)';
      node.append(sample);
      const neutral = getComputedStyle(node).backgroundColor === getComputedStyle(sample).backgroundColor;
      sample.remove();
      return neutral;
    }), true);
  }
  assert.equal(await comprehensionSubmit().count(), 0);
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
  assert.equal(listening.comprehension.version, comprehensionManifest.version);
  assert.equal(listening.comprehension.items.length, comprehensionManifest.items.length);
  const [firstComprehension] = listening.comprehension.items;
  const comprehensionSource = comprehensionManifest.items.find(item => item.id === firstComprehension.id);
  assert.equal(firstComprehension.id, 'sensei-comprehension-01');
  for (const item of listening.comprehension.items) {
    assert.equal(item.feedback, null);
    assert.ok(!['expected', 'translation', 'options', 'accepted', 'misconceptions'].some(key => Object.hasOwn(item, key)));
    assert.equal(Object.hasOwn(item.audio, 'transcript'), false);
  }
  assert.equal(listening.retell.version, retellManifest.version);
  assert.equal(listening.retell.items.length, retellManifest.items.length);
  const [firstRetell] = listening.retell.items;
  const retellSource = retellManifest.items.find(item => item.id === firstRetell.id);
  assert.equal(firstRetell.id, 'sensei-retell-01');
  for (const item of listening.retell.items) {
    assert.equal(item.feedback, null);
    assert.ok(!['expected', 'translation', 'criteria', 'options'].some(key => Object.hasOwn(item, key)));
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

  const interruptedItems = new Set([firstDictation.id, firstComprehension.id, firstRetell.id]);
  await page.route('**/api/sensei-cafe/listening', async interception => {
    if (interception.request().method() !== 'POST') return interception.continue();
    const body = interception.request().postDataJSON();
    posts.push(body);
    if (interruptedItems.delete(body.itemId)) {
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
  await page.evaluate(profileId => {
    const key = 'nihongo-sensei-listening:' + profileId;
    const { mode, rates, catalogs } = JSON.parse(sessionStorage.getItem(key));
    const { choice, dictation } = catalogs;
    sessionStorage.setItem(key, JSON.stringify({ mode, directDictation: false, rate: rates.dictation, catalogs: { choice, dictation } }));
  }, listening.profileId);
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

  await openComprehension();
  assert.equal(await comprehension().getAttribute('lang'), 'ru');
  assert.equal(await comprehension().getAttribute('maxlength'), '240');
  const comprehensionRate = area().getByLabel('Темп прослушивания', { exact: true });
  assert.equal(await comprehensionRate.inputValue(), '1');
  await comprehension().fill('2 чашки');
  await activate(button('Диктант'));
  assert.equal(await dictationRate().inputValue(), '0.8');
  await activate(button('Понимание'));
  assert.equal(await area().locator('.sensei-listening-transcript').innerText(), firstSource.audio.transcript);
  await activate(button('Своими словами'));
  assert.equal(await comprehension().inputValue(), '2 чашки');
  assert.equal(await comprehensionSubmit().isDisabled(), true);
  await comprehensionRate.selectOption('0.8');
  await play();
  assert.equal(await playback().evaluate(audio => audio.playbackRate === 0.8 && audio.preservesPitch), true);
  assert.ok(audioRequests.includes(firstComprehension.audio.url));
  await button('Прослушать ещё раз').waitFor();
  assert.equal(await area().locator('[data-listening-expected], .sensei-listening-transcript, [data-listening-translation]').count(), 0);
  const correctMeaning = 'две чашки холодного кофе';
  await comprehension().fill(correctMeaning);
  await activate(comprehensionSubmit());
  await button('Повторить отправку').waitFor();
  assert.deepEqual(await api('progress/export'), afterDictation);
  await page.reload();
  await button('Повторить отправку').waitFor();
  assert.equal(await comprehension().inputValue(), correctMeaning);
  assert.equal(await comprehensionRate.inputValue(), '0.8');
  assert.equal(await playback().count(), 0);
  assert.equal(await area().locator('.sensei-listening-transcript').count(), 0);
  assert.equal(await page.evaluate(() => globalThis.listeningQa.mediaRequests), 0);
  await activate(button('Повторить отправку'));
  await checkComprehension(comprehensionSource, true);
  assert.deepEqual(posts[4], posts[5]);
  assert.equal(posts[4].version, listening.comprehension.version);
  assert.equal(posts[4].answer, correctMeaning);
  assert.equal(Object.hasOwn(posts[4], 'optionId'), false);

  const done = await api('progress/export');
  assert.equal(done.senseiCafe.attempts.filter(attempt => attempt.sceneId === firstComprehension.id).length, 1);
  assert.equal(done.senseiCafe.attempts.find(attempt => attempt.sceneId === firstComprehension.id).correct, true);
  assert.deepEqual(done.attempts, baseline.attempts);
  assert.deepEqual(done.memory, baseline.memory);
  assert.deepEqual(done.preferences, baseline.preferences);

  await page.goto(server.url + retellRoute);
  await retell().waitFor();
  assert.equal(await button('Пересказ').getAttribute('aria-pressed'), 'true');
  assert.equal(await area().evaluate(details => details.open), true);
  assert.equal(await playback().count(), 0);
  assert.equal(await retellRate().inputValue(), '1');
  assert.equal(await retell().getAttribute('lang'), 'ru');
  assert.equal(await retell().getAttribute('maxlength'), '240');
  assert.equal(await area().locator('[data-listening-criteria], [data-listening-expected], .sensei-listening-transcript, [data-listening-translation]').count(), 0);
  assert.equal(await area().getByRole('radio').count(), 0);

  const retellAnswer = 'Посетитель заказал холодный чёрный чай.\nОн заберёт пирожное с собой.';
  await retell().fill(retellAnswer);
  await activate(button('Диктант'));
  await exercisePicker().selectOption('1');
  assert.equal(await dictation().inputValue(), '途中の答え');
  assert.equal(await dictationRate().inputValue(), '0.8');
  await activate(button('Пересказ'));
  assert.equal(await exercisePicker().inputValue(), '0');
  assert.equal(await retell().inputValue(), retellAnswer);
  assert.equal(await retellSubmit().isDisabled(), true);
  await retellRate().selectOption('0.8');
  await play();
  assert.equal(await playback().evaluate((audio, url) => audio.currentSrc.endsWith(url) && audio.playbackRate === 0.8,
    firstRetell.audio.url), true);
  await button('Прослушать ещё раз').waitFor();
  assert.equal(await area().locator('[data-listening-criteria], .sensei-listening-transcript').count(), 0);
  await retell().evaluate(control => {
    control.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    control.form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  assert.equal(await retellSubmit().isDisabled(), true);
  assert.equal(posts.length, 6);
  await retell().evaluate(control => control.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })));
  assert.equal(await retellSubmit().isEnabled(), true);
  await activate(retellSubmit());
  await button('Повторить отправку').waitFor();
  assert.deepEqual(await api('progress/export'), done);
  await page.reload();
  await button('Повторить отправку').waitFor();
  assert.equal(await retell().inputValue(), retellAnswer);
  assert.equal(await retellRate().inputValue(), '0.8');
  assert.equal(await playback().count(), 0);
  assert.equal(await area().locator('[data-listening-criteria]').count(), 0);
  await activate(button('Повторить отправку'));
  await area().getByText('Деталь отличается', { exact: true }).waitFor();
  await area().getByText('Деталь передана верно', { exact: true }).waitFor();
  assert.equal(await area().locator('[data-listening-criteria] li').count(), 2);
  assert.equal(await area().locator('[data-listening-expected]').innerText(), 'Ожидаемый смысл ' + retellSource.expected);
  assert.equal(await area().locator('.sensei-listening-transcript').innerText(), retellSource.audio.transcript);
  assert.equal(await area().locator('[data-listening-translation]').innerText(), 'Перевод ' + retellSource.translation);
  for (const criterion of retellSource.criteria) {
    assert.equal(await area().locator('[data-listening-criteria]').getByText(criterion.expected, { exact: true }).count(), 1);
  }
  assert.deepEqual(posts[6], posts[7]);
  assert.equal(posts[6].answer, retellAnswer);
  assert.equal(posts[6].version, listening.retell.version);
  const afterRetell = await api('progress/export');
  const retellAttempts = afterRetell.senseiCafe.attempts.filter(attempt => attempt.sceneId === firstRetell.id);
  assert.equal(retellAttempts.length, 1);
  assert.equal(retellAttempts[0].correct, false);

  const [drinkCriterion, cakeCriterion] = retellSource.criteria;
  await play(true);
  const stoppedWhole = await playback().elementHandle();
  await playSegment(drinkCriterion);
  assert.equal(await stoppedWhole.evaluate(audio => audio.paused && !audio.isConnected), true);
  assert.equal(await button(`Остановить фрагмент «${drinkCriterion.label}»`).count(), 1);
  const stoppedSegment = await playback().elementHandle();
  await playSegment(cakeCriterion);
  assert.equal(await stoppedSegment.evaluate(audio => audio.paused && !audio.isConnected), true);
  await activate(button('Диктант'));
  assert.equal(await playback().count(), 0);
  assert.equal(await page.evaluate(() => globalThis.listeningQa.lastAudio.paused), true);
  await page.reload();
  await area().locator('[data-listening-criteria] li').first().waitFor();
  assert.equal(await playback().count(), 0);
  await playSegment(cakeCriterion);
  await page.getByRole('link', { name: 'К уроку «Заказ в кафе»', exact: true }).click();
  await area().waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => globalThis.listeningQa.lastAudio.paused && !globalThis.listeningQa.lastAudio.isConnected), true);
  assert.equal(await page.evaluate(() => globalThis.listeningQa.mediaRequests), 0);
  assert.equal(posts.length, 8);
  assert.deepEqual(await api('progress/export'), afterRetell);

  for (const [answer, correct] of [['одна чашка холодного кофе', false], ['холодный кофе', null]]) {
    const alternative = await launch(build, join(workspace, correct === null ? 'neutral-profile' : 'incorrect-profile'));
    alternativeServers.push(alternative);
    await page.close();
    page = await browser.newPage({ viewport: { width: 320, height: 844 } });
    page.setDefaultTimeout(15000);
    page.on('pageerror', failure => errors.push(failure.stack ?? failure.message));
    await openComprehension(alternative);
    await comprehension().fill(answer);
    await play();
    await button('Прослушать ещё раз').waitFor();
    await activate(comprehensionSubmit());
    await checkComprehension(comprehensionSource, correct);
    await noOverflow();
    const savedAnswer = await api('progress/export', alternative);
    assert.equal(savedAnswer.senseiCafe.attempts.length, 1);
    assert.equal(savedAnswer.senseiCafe.attempts[0].correct, correct);
    assert.equal(Object.hasOwn(savedAnswer.senseiCafe.attempts[0], 'answer'), false);
    await page.reload();
    await checkComprehension(comprehensionSource, correct);
    assert.deepEqual(await api('progress/export', alternative), savedAnswer);
    if (correct === null) {
      await page.goto(alternative.url + retellRoute);
      await retell().fill('В кафе выбрали горячий напиток.');
      await play();
      await button('Прослушать ещё раз').waitFor();
      await activate(retellSubmit());
      const feedback = area().locator('#sensei-listening-result.sensei-listening-neutral');
      await feedback.getByText('Сверьте с разбором', { exact: true }).waitFor();
      assert.equal(await feedback.locator('[data-listening-criteria] li').count(), 2);
      assert.equal(await feedback.getByText('Сверьте эту деталь', { exact: true }).count(), 2);
      const neutral = await api('progress/export', alternative);
      assert.equal(neutral.senseiCafe.attempts.find(attempt => attempt.sceneId === firstRetell.id).correct, null);
      await noOverflow();
    }
  }
  assert.deepEqual(errors, []);
  console.log('На 320 px проверены четыре режима аудирования, реальные MP3 и фрагменты, IME, независимые черновики и повтор после обрыва.');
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
  await Promise.all([server, ...alternativeServers].filter(Boolean).map(instance => instance.stop()));
  await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
}
