import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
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
const colloquialManifest = JSON.parse(await readFile(join(root, 'knowledge', 'sensei-colloquial.json'), 'utf8'));
const noiseManifest = JSON.parse(await readFile(join(root, 'knowledge', 'sensei-noise.json'), 'utf8'));
const listeningTranslations = JSON.parse(await readFile(join(root, 'knowledge', 'sensei-listening-translations.json'), 'utf8'));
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
const colloquialRoute = '/#/lesson/cafe-order?dialogue=1&listen=colloquial';
const noiseRoute = '/#/lesson/cafe-order?dialogue=1&listen=noise';
const retell = () => area().locator('#sensei-listening-retell');
const retellSubmit = () => button('Отправить пересказ');
const retellRate = () => area().getByLabel('Темп прослушивания', { exact: true });
const japanese = (scope = area()) => scope.getByRole('checkbox', { name: 'Показывать японскую расшифровку', exact: true });
const russian = (scope = area()) => scope.getByRole('checkbox', { name: 'Показывать русский перевод', exact: true });
const jp = () => area().locator('.sensei-listening-transcript');
const ru = () => area().locator('[data-listening-translation]');

function comparableProgress({ senseiListeningPreferences, ...history }) {
  return history;
}

async function waitPreferences(matches) {
  for (let index = 0; index < 70; index++) {
    const prefs = (await api('sensei-cafe/listening')).preferences;
    if (matches(prefs)) return prefs;
    await delay(45);
  }
  assert.fail('Настройки аудирования не сохранились.');
}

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
  assert.equal(await result.locator('.sensei-listening-transcript').textContent(), source.audio.transcript);
  assert.equal(await result.locator('[data-listening-translation]').textContent(), 'Перевод ' + source.translation);
  assert.equal(await jp().isVisible(), await japanese().isChecked());
  assert.equal(await ru().isVisible(), await russian().isChecked());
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
  assert.equal(listening.preferences.revision, 0);
  assert.equal(listening.preferences.showJapanese, false);
  assert.equal(listening.preferences.showRussian, false);
  assert.deepEqual(listening.preferences.rates, { choice: 1, dictation: 1, comprehension: 1, retell: 1 });
  assert.ok(listening.items.length > 1);
  const [first, second] = listening.items;
  const firstSource = authored.find(item => item.id === first.id);
  const correct = first.options.find(option => option.id === firstSource.answerId);
  assert.ok(correct);
  assert.equal(first.feedback, null);
  assert.equal(Object.hasOwn(first, 'answerId'), false);
  assert.equal(Object.hasOwn(first, 'transcript'), false);
  const [colloquial] = listening.colloquial.items;
  assert.equal(listening.colloquial.version, colloquialManifest.version);
  assert.equal(listening.colloquial.items.length, colloquialManifest.items.length);
  assert.equal(colloquial.id, 'sensei-colloquial-01');
  for (const item of listening.colloquial.items) {
    assert.equal(item.feedback, null);
    assert.ok(!['answerId', 'form', 'translation', 'transcript'].some(key => Object.hasOwn(item, key)));
    assert.equal(Object.hasOwn(item.audio, 'transcript'), false);
  }
  const colloquialSource = colloquialManifest.items.find(item => item.id === colloquial.id);
  const colloquialCorrect = colloquial.options.find(option => option.id === colloquialSource.answerId);
  assert.ok(colloquialCorrect);
  const [noise] = listening.noise.items;
  assert.equal(listening.noise.version, noiseManifest.version);
  assert.equal(listening.noise.items.length, noiseManifest.items.length);
  assert.equal(noise.id, 'sensei-noise-01');
  for (const item of listening.noise.items) {
    assert.equal(item.feedback, null);
    assert.ok(!['answerId', 'cleanAudio', 'transcript', 'translation'].some(key => Object.hasOwn(item, key)));
    assert.equal(Object.hasOwn(item.audio, 'transcript'), false);
  }
  const noiseSource = noiseManifest.items.find(item => item.id === noise.id);
  const noiseCorrect = noise.options.find(option => option.id === noiseSource.answerId);
  assert.ok(noiseCorrect);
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
  await page.evaluate(profileId => {
    sessionStorage.setItem('nihongo-sensei-listening:' + profileId, JSON.stringify({
      mode: 'choice', directMode: null, rates: { dictation: 0.8, comprehension: 1, retell: 1 }, catalogs: {},
    }));
  }, listening.profileId);
  let losePreferenceRequest = false;
  let holdPreferenceResponse = null;
  const preferenceRequests = [];
  await page.route('**/api/sensei-cafe/listening/preferences', async interception => {
    const body = interception.request().postDataJSON();
    preferenceRequests.push(body);
    if (losePreferenceRequest) {
      losePreferenceRequest = false;
      await interception.abort('connectionreset');
    } else if (holdPreferenceResponse) {
      const release = holdPreferenceResponse;
      holdPreferenceResponse = null;
      const confirmed = await interception.fetch();
      await release;
      await interception.fulfill({ response: confirmed });
    } else await interception.continue();
  });
  await textbox().fill('手入力の下書き');
  await trigger().waitFor();
  assert.equal(await area().evaluate(details => details.open), false);
  assert.deepEqual(audioRequests, []);
  await activate(trigger());
  await button('Прослушать').waitFor();
  await waitPreferences(prefs => prefs.revision > 0 && prefs.rates.dictation === 0.8);
  await area().getByText(first.audio.label, { exact: true }).waitFor();
  assert.equal(await playback().count(), 0);
  assert.equal(await area().locator('.sensei-listening-transcript').count(), 0);
  assert.equal(await japanese().count() + await russian().count(), 0);
  assert.equal(await submit().isDisabled(), true);
  assert.deepEqual(audioRequests, []);
  await noOverflow();

  await activate(button('Пропустить'));
  assert.equal(await area().getByLabel('Задание', { exact: true }).inputValue(), '1');
  await area().locator('#sensei-listening-prompt').filter({ hasText: second.prompt }).waitFor();
  assert.equal(await area().locator('#sensei-listening-prompt').innerText(), second.prompt);
  assert.deepEqual(comparableProgress(await api('progress/export')), comparableProgress(baseline));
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
  assert.deepEqual(comparableProgress(await api('progress/export')), comparableProgress(baseline));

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
  assert.deepEqual(comparableProgress(await api('progress/export')), comparableProgress(baseline));

  await play();
  await button('Прослушать ещё раз').waitFor();
  assert.equal(await submit().isEnabled(), true);
  assert.equal(await page.evaluate(() => globalThis.listeningQa.ended), 1);
  assert.equal(await area().locator('.sensei-listening-transcript').count(), 0);
  await play(true);
  await button('Прослушать ещё раз').waitFor();
  assert.equal(await page.evaluate(() => globalThis.listeningQa.ended), 2);
  assert.deepEqual(comparableProgress(await api('progress/export')), comparableProgress(baseline));

  const interruptedItems = new Set([firstDictation.id, firstComprehension.id, firstRetell.id]);
  let colloquialSubmissions = 0;
  await page.route('**/api/sensei-cafe/listening', async interception => {
    if (interception.request().method() !== 'POST') return interception.continue();
    const body = interception.request().postDataJSON();
    posts.push(body);
    if (body.itemId === colloquial.id) {
      colloquialSubmissions++;
      if (colloquialSubmissions === 1) return interception.abort('connectionreset');
      if (colloquialSubmissions === 2) {
        const accepted = await interception.fetch();
        assert.equal(accepted.status(), 200);
        return interception.abort('connectionreset');
      }
    }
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
  assert.equal(await button('Открыть упражнение').isDisabled(), true);
  assert.equal(await area().locator('.sensei-listening-transcript').count(), 0);
  const saved = await api('progress/export');
  assert.equal(saved.senseiCafe.attempts.filter(attempt => attempt.sceneId === first.id).length, 1);
  await activate(button('Повторить отправку'));
  await area().getByText('Верно', { exact: true }).waitFor();
  assert.equal(await jp().isVisible(), false);
  assert.equal(await ru().isVisible(), false);
  let releasePreference;
  holdPreferenceResponse = new Promise(resolve => { releasePreference = resolve; });
  try {
    await japanese().press('Space');
    await waitPreferences(prefs => prefs.showJapanese && !prefs.showRussian);
    assert.equal(await jp().isVisible(), true);
    assert.equal(await ru().isVisible(), false);
    assert.equal(await japanese().evaluate(control => control === document.activeElement), true);
    await russian().press('Space');
    await japanese().press('Space');
    assert.equal(await jp().isVisible(), false);
    assert.equal(await ru().isVisible(), true);
  } finally {
    releasePreference();
  }
  await waitPreferences(prefs => !prefs.showJapanese && prefs.showRussian);
  assert.equal(await japanese().isChecked(), false);
  assert.equal(await russian().isChecked(), true);
  assert.equal(await ru().innerText(), 'Перевод ' + listeningTranslations.items.find(item => item.id === first.id).translation);
  await japanese().press('Space');
  await waitPreferences(prefs => prefs.showJapanese && prefs.showRussian);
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
  assert.deepEqual(comparableProgress(await api('progress/export')), comparableProgress(saved));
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
  assert.deepEqual(comparableProgress(await api('progress/export')), comparableProgress(saved));
  await page.evaluate(profileId => {
    const key = 'nihongo-sensei-listening:' + profileId;
    const { mode, catalogs } = JSON.parse(sessionStorage.getItem(key));
    const { choice, dictation } = catalogs;
    sessionStorage.setItem(key, JSON.stringify({ mode, directDictation: false, rate: 1, catalogs: { choice, dictation } }));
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
  assert.equal(await jp().isVisible(), true);
  assert.equal(await ru().isVisible(), true);
  assert.equal(await area().locator('.sensei-listening-transcript').innerText(), dictationSource.audio.transcript);
  const dictationGloss = listeningTranslations.items.find(item => item.id === firstDictation.id);
  assert.equal(await ru().innerText(), 'Перевод ' + dictationGloss.translation);
  assert.equal(await area().getByText(dictationGloss.explanation, { exact: true }).count(), 1);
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
  assert.deepEqual(comparableProgress(await api('progress/export')), comparableProgress(afterDictation));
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
  assert.deepEqual(comparableProgress(await api('progress/export')), comparableProgress(done));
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
  assert.equal(await jp().isVisible(), true);
  assert.equal(await ru().isVisible(), true);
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
  assert.deepEqual(comparableProgress(await api('progress/export')), comparableProgress(afterRetell));

  await page.goto(server.url + '/#/lesson/cafe-order?dialogue=1&listen=dictation');
  await dictation().waitFor();
  const savedInput = await dictation().elementHandle();
  assert.equal(await dictation().inputValue(), '途中の答え');
  losePreferenceRequest = true;
  await dictationRate().focus();
  await dictationRate().selectOption('1');
  await area().getByText('Настройки аудирования не сохранились. Можно повторить сохранение.', { exact: true }).waitFor();
  assert.equal(await dictationRate().evaluate(control => control === document.activeElement), true);
  assert.equal(await savedInput.evaluate(control => control.isConnected && control.value === '途中の答え'), true);
  const failedPreference = preferenceRequests.at(-1);
  await activate(button('Повторить сохранение настроек'));
  await waitPreferences(prefs => prefs.rates.dictation === 1);
  await area().getByText('Настройки аудирования сохранены.', { exact: true }).waitFor();
  assert.deepEqual(preferenceRequests.at(-1), failedPreference);
  assert.equal(await savedInput.evaluate(control => control.isConnected && control.value === '途中の答え'), true);

  await activate(button('Понимание'));
  const choiceRate = area().getByLabel('Темп прослушивания', { exact: true });
  await choiceRate.selectOption('0.8');
  await waitPreferences(prefs => prefs.rates.choice === 0.8);
  await play(true);
  assert.equal(await playback().evaluate(audio => audio.playbackRate === 0.8 && audio.preservesPitch), true);
  await activate(button('Остановить'));

  const peer = await browser.newPage({ viewport: { width: 320, height: 844 } });
  peer.setDefaultTimeout(15000);
  peer.on('pageerror', failure => errors.push(failure.stack ?? failure.message));
  try {
    await peer.goto(server.url + retellRoute);
    const peerArea = peer.locator('.sensei-listening');
    await japanese(peerArea).waitFor();
    assert.equal(await japanese(peerArea).isChecked(), true);
    assert.equal(await russian(peerArea).isChecked(), true);
    assert.equal(await peerArea.getByLabel('Темп прослушивания', { exact: true }).inputValue(), '0.8');
    const peerMode = name => peerArea.getByRole('button', { name, exact: true });
    await peerMode('Диктант').press('Enter');
    assert.equal(await peerArea.getByLabel('Темп диктанта').inputValue(), '1');
    await peerMode('Понимание').press('Enter');
    assert.equal(await peerArea.getByLabel('Темп прослушивания', { exact: true }).inputValue(), '0.8');

    await russian().press('Space');
    const remote = await waitPreferences(prefs => prefs.showJapanese && !prefs.showRussian);
    await japanese(peerArea).press('Space');
    await peerArea.getByText('Настройки аудирования изменились в другой вкладке. Можно сохранить ваш выбор ещё раз.',
      { exact: true }).waitFor();
    assert.equal(await japanese(peerArea).isChecked(), false);
    assert.equal(await russian(peerArea).isChecked(), false);
    assert.equal((await api('sensei-cafe/listening')).preferences.revision, remote.revision);
    await peerMode('Повторить сохранение настроек').press('Enter');
    const finalPreferences = await waitPreferences(prefs => !prefs.showJapanese && !prefs.showRussian);
    assert.deepEqual(finalPreferences.rates, { choice: 0.8, dictation: 1, comprehension: 0.8, retell: 0.8 });
    await peer.reload();
    await japanese(peerArea).waitFor();
    assert.equal(await japanese(peerArea).isChecked(), false);
    assert.equal(await russian(peerArea).isChecked(), false);
    await peerMode('Диктант').press('Enter');
    const dictationResult = peerArea.locator('#sensei-listening-result');
    await dictationResult.getByText(dictationGloss.explanation, { exact: true }).waitFor();
    assert.equal(await dictationResult.getByText(dictationGloss.translation).isVisible(), false);
    assert.ok(!(await dictationResult.innerText()).includes(dictationGloss.translation));
    const final = await api('progress/export');
    assert.deepEqual(final.senseiListeningPreferences, finalPreferences);
    assert.deepEqual(comparableProgress(final), comparableProgress(afterRetell));
  } finally {
    await peer.close();
  }

  const setControl = area().getByLabel('Набор заданий', { exact: true });
  const itemControl = area().getByLabel('Задание', { exact: true });
  const fullForm = button('Прослушать полную форму');
  const forms = area().locator('[data-listening-japanese]').filter({ hasText: 'Сокращённая форма' });
  const colloquialPrompt = area().locator('#sensei-listening-prompt').filter({ hasText: colloquial.prompt });
  assert.equal(await setControl.inputValue(), 'choice');
  assert.equal(await area().getByRole('group', { name: 'Режим аудирования' }).getByRole('button').count(), 4);
  await itemControl.selectOption('1');
  const baseDraft = area().getByRole('radio', { name: second.options[0].label, exact: true });
  await baseDraft.check();
  await setControl.focus();
  await page.keyboard.press('ArrowDown');
  await colloquialPrompt.waitFor();
  assert.equal(await setControl.inputValue(), 'colloquial');
  assert.equal(await setControl.evaluate(control => control === document.activeElement), true);
  assert.equal(await choiceRate.inputValue(), '0.8');
  assert.equal(await playback().count(), 0);
  assert.equal(await jp().count() + await ru().count() + await forms.count() + await fullForm.count(), 0);
  assert.deepEqual(comparableProgress(await api('progress/export')), comparableProgress(afterRetell));
  await area().getByRole('radio', { name: colloquialCorrect.label, exact: true }).check();
  assert.equal(await submit().isDisabled(), true);
  await play();
  assert.equal(await playback().evaluate(audio => new URL(audio.currentSrc).pathname), colloquial.audio.url);
  assert.equal(await playback().evaluate(audio => audio.playbackRate), 0.8);
  await button('Прослушать ещё раз').waitFor();
  await activate(submit());
  await button('Повторить отправку').waitFor();
  assert.equal((await api('progress/export')).senseiCafe.attempts.some(attempt => attempt.sceneId === colloquial.id), false);
  await page.goto(server.url + colloquialRoute);
  await colloquialPrompt.waitFor();
  assert.equal(await playback().count(), 0);
  assert.equal(await setControl.inputValue(), 'colloquial');
  assert.equal(await area().getByRole('radio', { name: colloquialCorrect.label, exact: true }).isChecked(), true);
  await activate(button('Повторить отправку'));
  await button('Повторить отправку').waitFor();
  assert.equal((await api('progress/export')).senseiCafe.attempts.filter(attempt => attempt.sceneId === colloquial.id).length, 1);
  await activate(button('Повторить отправку'));
  await fullForm.waitFor();
  const colloquialPosts = posts.filter(body => body.itemId === colloquial.id);
  assert.equal(colloquialPosts.length, 3);
  assert.deepEqual(colloquialPosts[0], colloquialPosts[1]);
  assert.deepEqual(colloquialPosts[1], colloquialPosts[2]);
  assert.equal(colloquialPosts[0].optionId, colloquialCorrect.id);
  assert.equal(colloquialPosts[0].version, colloquialManifest.version);
  assert.equal(Object.hasOwn(colloquialPosts[0], 'answer'), false);
  const result = area().locator('#sensei-listening-result');
  const colloquialResult = (await api('sensei-cafe/listening')).colloquial.items[0].feedback;
  assert.equal(await result.getByText(colloquialCorrect.label, { exact: true }).isVisible(), true);
  assert.equal(await result.getByText(colloquialResult.explanation, { exact: true }).isVisible(), true);
  assert.equal(await jp().isVisible(), false);
  assert.equal(await forms.isVisible(), false);
  assert.equal(await ru().isVisible(), false);
  await japanese().press('Space');
  assert.equal(await forms.isVisible(), true);
  assert.equal(await jp().innerText(), colloquialSource.audio.transcript);
  assert.deepEqual(await forms.locator('[lang="ja"]').allTextContents(), [colloquialSource.form.short, colloquialSource.form.full]);
  assert.equal(await ru().isVisible(), false);
  await russian().press('Space');
  assert.equal(await ru().innerText(), 'Перевод ' + colloquialSource.translation);
  await waitPreferences(prefs => prefs.showJapanese && prefs.showRussian);
  await noOverflow();

  const afterColloquial = await api('progress/export');
  assert.equal(afterColloquial.senseiCafe.attempts.filter(attempt => attempt.sceneId === colloquial.id).length, 1);
  assert.deepEqual({
    ...comparableProgress(afterColloquial),
    senseiCafe: { ...afterColloquial.senseiCafe, attempts: afterColloquial.senseiCafe.attempts.filter(attempt => attempt.sceneId !== colloquial.id) },
  }, comparableProgress(afterRetell));
  await play(true);
  const replacedAudio = await playback().elementHandle();
  assert.equal(colloquialResult.form.audio.url, '/audio/' + colloquialSource.form.audio.file);
  await activate(fullForm);
  await page.waitForFunction(url => {
    const audio = document.querySelector('.sensei-listening audio');
    return audio && !audio.paused && audio.currentTime > 0 && new URL(audio.currentSrc).pathname === url;
  }, colloquialResult.form.audio.url);
  assert.equal(await playback().count(), 1);
  assert.equal(await replacedAudio.evaluate(audio => audio.paused && !audio.isConnected), true);
  assert.equal(await playback().evaluate(audio => audio.playbackRate === 0.8 && audio.preservesPitch), true);
  await activate(button('Остановить полную форму'));
  assert.equal(await playback().count(), 0);
  await activate(fullForm);
  await playback().waitFor({ state: 'attached' });
  const fullPlayback = await playback().elementHandle();
  await setControl.selectOption('choice');
  assert.equal(await fullPlayback.evaluate(audio => audio.paused && !audio.isConnected), true);
  assert.equal(await itemControl.inputValue(), '1');
  assert.equal(await baseDraft.isChecked(), true);
  await setControl.selectOption('colloquial');
  await page.reload();
  await fullForm.waitFor();
  assert.equal(await forms.isVisible(), true);
  assert.equal(await playback().count(), 0);
  await choiceRate.selectOption('1');
  const sharedPreferences = await waitPreferences(prefs => prefs.rates.choice === 1);
  assert.deepEqual(sharedPreferences.rates, { choice: 1, dictation: 1, comprehension: 0.8, retell: 0.8 });
  await setControl.selectOption('choice');
  assert.equal(await choiceRate.inputValue(), '1');
  assert.deepEqual(comparableProgress(await api('progress/export')), comparableProgress(afterColloquial));

  const cleanPlayback = button('Прослушать без шума');
  const noisePrompt = area().locator('#sensei-listening-prompt').filter({ hasText: noise.prompt });
  const cleanUrl = '/audio/' + noiseSource.cleanAudio.file;
  await setControl.focus();
  await page.keyboard.press('End');
  await noisePrompt.waitFor();
  assert.equal(await setControl.inputValue(), 'noise');
  assert.equal(await setControl.evaluate(control => control === document.activeElement), true);
  assert.equal(await choiceRate.inputValue(), '1');
  assert.equal(await playback().count(), 0);
  assert.equal(await jp().count() + await ru().count() + await cleanPlayback.count(), 0);
  assert.equal(audioRequests.includes(cleanUrl), false);
  const unavailableClean = await fetch(server.url + cleanUrl);
  assert.equal(unavailableClean.status, 404);
  await unavailableClean.body?.cancel();

  const noiseAnswer = area().getByRole('radio', { name: noiseCorrect.label, exact: true });
  await noiseAnswer.check();
  await page.goto(server.url + noiseRoute);
  await noisePrompt.waitFor();
  assert.equal(await setControl.inputValue(), 'noise');
  assert.equal(await noiseAnswer.isChecked(), true);
  assert.equal(await submit().isDisabled(), true);
  await play();
  assert.equal(await playback().evaluate(audio => new URL(audio.currentSrc).pathname), noise.audio.url);
  assert.equal(await playback().evaluate(audio => audio.playbackRate), 1);
  await button('Прослушать ещё раз').waitFor();
  await activate(submit());
  await cleanPlayback.waitFor();
  const noiseFeedback = (await api('sensei-cafe/listening')).noise.items[0].feedback;
  assert.equal(noiseFeedback.correct, true);
  assert.equal(noiseFeedback.cleanAudio.url, cleanUrl);
  assert.equal(await jp().innerText(), noiseSource.audio.transcript);
  assert.equal(await ru().innerText(), 'Перевод ' + noiseSource.translation);
  assert.equal(audioRequests.includes(cleanUrl), false);
  const noisePosts = posts.filter(body => body.itemId === noise.id);
  assert.equal(noisePosts.length, 1);
  assert.equal(noisePosts[0].optionId, noiseCorrect.id);
  assert.equal(noisePosts[0].version, noiseManifest.version);
  assert.equal(Object.hasOwn(noisePosts[0], 'answer'), false);
  const afterNoise = await api('progress/export');
  assert.equal(afterNoise.senseiCafe.attempts.filter(attempt => attempt.sceneId === noise.id).length, 1);
  assert.deepEqual({
    ...comparableProgress(afterNoise),
    senseiCafe: { ...afterNoise.senseiCafe, attempts: afterNoise.senseiCafe.attempts.filter(attempt => attempt.sceneId !== noise.id) },
  }, comparableProgress(afterColloquial));
  await noOverflow();

  await choiceRate.selectOption('0.8');
  await waitPreferences(prefs => prefs.rates.choice === 0.8);
  await play(true);
  const noiseTrack = await playback().elementHandle();
  await activate(cleanPlayback);
  await page.waitForFunction(url => {
    const audio = document.querySelector('.sensei-listening audio');
    return audio && !audio.paused && audio.currentTime > 0 && new URL(audio.currentSrc).pathname === url;
  }, cleanUrl);
  assert.equal(await playback().count(), 1);
  assert.equal(await noiseTrack.evaluate(audio => audio.paused && !audio.isConnected), true);
  assert.equal(await playback().evaluate(audio => audio.playbackRate === 0.8 && audio.preservesPitch), true);
  await activate(button('Остановить запись без шума'));
  assert.equal(await playback().count(), 0);
  await activate(cleanPlayback);
  await playback().waitFor({ state: 'attached' });
  const cleanTrack = await playback().elementHandle();
  await setControl.selectOption('colloquial');
  await fullForm.waitFor();
  assert.equal(await cleanTrack.evaluate(audio => audio.paused && !audio.isConnected), true);
  assert.equal(await choiceRate.inputValue(), '0.8');
  await setControl.selectOption('choice');
  assert.equal(await choiceRate.inputValue(), '0.8');
  assert.equal(await baseDraft.isChecked(), true);
  await page.reload();
  await cleanPlayback.waitFor();
  assert.equal(await setControl.inputValue(), 'noise');
  assert.equal(await playback().count(), 0);
  assert.equal(audioRequests.includes(cleanUrl), true);
  assert.deepEqual(comparableProgress(await api('progress/export')), comparableProgress(afterNoise));

  const recommendationProfile = join(workspace, 'recommendation-profile');
  let recommendationServer = await launch(build, recommendationProfile);
  const recommendationServerIndex = alternativeServers.push(recommendationServer) - 1;
  await page.close();
  page = await browser.newPage({ viewport: { width: 320, height: 844 } });
  page.setDefaultTimeout(15000);
  page.on('pageerror', failure => errors.push(failure.stack ?? failure.message));
  const fresh = await api('sensei-cafe/listening', recommendationServer);
  assert.equal(fresh.recommendation.mode, 'choice');
  assert.equal(fresh.recommendation.itemId, first.id);
  const recommendation = () => area().locator('[data-listening-recommendation]');
  const openRecommendation = () => recommendation().getByRole('button', { name: 'Открыть упражнение', exact: true });
  const prompt = () => area().locator('#sensei-listening-prompt');
  async function checkRecommendation(data) {
    await recommendation().getByText(data.reason, { exact: true }).waitFor();
    assert.equal(await recommendation().count(), 1);
    assert.equal(await playback().count(), 0);
  }
  await page.goto(recommendationServer.url + '/#/lesson/cafe-order?dialogue=1');
  await activate(trigger());
  await checkRecommendation(fresh.recommendation);
  const firstPosition = fresh.items.findIndex(item => item.id === fresh.recommendation.itemId);
  const otherPosition = fresh.items.findIndex(item => item.id !== fresh.recommendation.itemId);
  await exercisePicker().selectOption(String(otherPosition));
  await openRecommendation().press('Enter');
  assert.equal(await exercisePicker().inputValue(), String(firstPosition));
  assert.equal(await prompt().evaluate(element => document.activeElement === element), true);

  await activate(button('Своими словами'));
  const nextDraft = 'Мой черновик ответа';
  const [recommendedComprehension, otherComprehension] = fresh.comprehension.items;
  await comprehension().fill(nextDraft);
  await exercisePicker().selectOption('1');
  await comprehension().fill('Другой ответ');
  await activate(button('Понимание'));
  assert.equal(await exercisePicker().inputValue(), String(firstPosition));

  async function answerRecommendedChoice(item) {
    const source = authored.find(candidate => candidate.id === item.id);
    const option = item.options.find(candidate => candidate.id === source.answerId);
    await area().getByRole('radio', { name: option.label, exact: true }).check();
    await play();
    await button('Прослушать ещё раз').waitFor();
    await activate(submit());
    await area().locator('#sensei-listening-result').getByText('Верно', { exact: true }).waitFor();
  }

  await answerRecommendedChoice(first);
  const afterFirst = await api('sensei-cafe/listening', recommendationServer);
  assert.equal(afterFirst.recommendation.mode, 'choice');
  assert.notEqual(afterFirst.recommendation.itemId, first.id);
  await checkRecommendation(afterFirst.recommendation);
  assert.equal(await exercisePicker().inputValue(), String(firstPosition));
  await openRecommendation().press('Enter');
  const secondPosition = fresh.items.findIndex(item => item.id === afterFirst.recommendation.itemId);
  await answerRecommendedChoice(fresh.items[secondPosition]);
  const afterSecond = await api('sensei-cafe/listening', recommendationServer);
  assert.equal(afterSecond.recommendation.mode, 'comprehension');
  assert.equal(afterSecond.recommendation.itemId, recommendedComprehension.id);
  await checkRecommendation(afterSecond.recommendation);
  assert.equal(await button('Понимание').getAttribute('aria-pressed'), 'true');
  assert.equal(await exercisePicker().inputValue(), String(secondPosition));
  assert.equal(await area().getByLabel('Темп прослушивания').inputValue(), '1');
  await noOverflow();

  await page.reload();
  await trigger().waitFor();
  await activate(trigger());
  await checkRecommendation(afterSecond.recommendation);
  assert.equal(await exercisePicker().inputValue(), String(secondPosition));
  await openRecommendation().press('Enter');
  assert.equal(await button('Своими словами').getAttribute('aria-pressed'), 'true');
  assert.equal(await comprehension().inputValue(), nextDraft);
  assert.equal(await exercisePicker().inputValue(), '0');
  assert.equal(await prompt().innerText(), recommendedComprehension.prompt);
  assert.equal(await playback().count(), 0);

  await activate(button('Понимание'));
  await page.evaluate(({ profileId, version, itemId, attemptContext }) => {
    const key = 'nihongo-sensei-listening:' + profileId;
    const saved = JSON.parse(sessionStorage.getItem(key));
    const catalog = saved.catalogs.comprehension;
    catalog.itemId = itemId;
    catalog.heard.push(itemId);
    catalog.pending = { profileId, version, itemId, attemptContext, attemptRevision: 0, requestId: crypto.randomUUID(), answer: 'Другой ответ' };
    sessionStorage.setItem(key, JSON.stringify(saved));
  }, { profileId: fresh.profileId, attemptContext: fresh.attemptContext, version: fresh.comprehension.version, itemId: otherComprehension.id });
  await page.reload();
  await trigger().waitFor();
  await activate(trigger());
  await checkRecommendation(afterSecond.recommendation);
  assert.equal(await openRecommendation().isDisabled(), true);
  await activate(button('Своими словами'));
  await button('Повторить отправку').waitFor();
  assert.equal(await comprehension().inputValue(), 'Другой ответ');
  assert.equal(await exercisePicker().inputValue(), '1');
  assert.equal(await openRecommendation().isDisabled(), true);
  const recommendedProgress = await api('progress/export', recommendationServer);
  assert.equal(recommendedProgress.senseiCafe.attempts.length, 2);
  assert.deepEqual(new Set(recommendedProgress.senseiCafe.attempts.map(attempt => attempt.sceneId)),
    new Set([first.id, fresh.items[secondPosition].id]));

  const recommendationPort = new URL(recommendationServer.url).port;
  await recommendationServer.stop();
  recommendationServer = await launch(build, recommendationProfile, recommendationPort);
  alternativeServers[recommendationServerIndex] = recommendationServer;
  assert.notEqual((await api('sensei-cafe/listening', recommendationServer)).attemptContext, fresh.attemptContext);
  await page.reload();
  await trigger().waitFor();
  await activate(trigger());
  await comprehension().waitFor();
  assert.equal(await comprehension().inputValue(), 'Другой ответ');
  assert.equal(await exercisePicker().inputValue(), '1');
  assert.equal(await button('Повторить отправку').count(), 0);
  assert.deepEqual(await api('progress/export', recommendationServer), recommendedProgress);

  const scriptedRecommendations = [
    { ...afterSecond.recommendation, reason: '<b>Текст без разметки</b>' },
    { ...afterSecond.recommendation, version: 'wrong-version' },
    { mode: 'choice', version: fresh.version, itemId: first.id, reason: 'Задание уже решено.' },
    null,
    undefined,
  ];
  let scriptedResponse = 0;
  await page.route('**/api/sensei-cafe/listening', async interception => {
    const response = await interception.fetch();
    const data = await response.json();
    data.recommendation = scriptedRecommendations[scriptedResponse++];
    await interception.fulfill({ response, json: data });
  });
  for (const [index] of scriptedRecommendations.entries()) {
    await page.reload();
    await trigger().waitFor();
    await activate(trigger());
    await prompt().waitFor();
    if (index === 0) {
      assert.equal(await recommendation().locator('p').innerText(), '<b>Текст без разметки</b>');
      assert.equal(await recommendation().locator('b').count(), 0);
    } else assert.equal(await recommendation().count(), 0);
  }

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
  console.log('На 320 px проверены шесть режимов аудирования, MP3, рекомендации и восстановление черновика после перезапуска.');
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
