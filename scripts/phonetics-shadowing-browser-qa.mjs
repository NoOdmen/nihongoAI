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
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-phonetics-shadowing-'));
const build = join(workspace, 'release');
const errors = [];
const comparisons = [];
let server, browser, page;

const panel = () => page.locator('.phonetics-panel');
const mode = () => panel().getByLabel('Режим повторения', { exact: true });
const speed = () => panel().getByLabel('Скорость образца', { exact: true });
const button = name => panel().getByRole('button', { name, exact: true });
const start = () => button('Начать одновременную запись');
const local = () => panel().locator('.phonetics-recorder audio');
const reference = () => panel().locator('.phonetics-sample audio');

async function api(segment) {
  const response = await fetch(server.url + '/api/' + segment);
  assert.equal(response.status, 200, segment);
  return response.json();
}

async function activate(control) {
  await control.focus();
  await page.keyboard.press('Enter');
}

async function assertNoOverflow() {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
}

async function assertTracksEnded() {
  await page.waitForFunction(() => globalThis.shadowQa.streams.length &&
    globalThis.shadowQa.streams.every(stream => stream.getTracks().every(track => track.readyState === 'ended')));
}

async function hearWhileRecording(clip, minimum = 0.1) {
  await page.waitForFunction(value => {
    const sample = document.querySelector('.phonetics-sample audio');
    return sample && !sample.paused && sample.currentTime >= value;
  }, minimum);
  assert.equal(await reference().evaluate((audio, url) => audio.currentSrc.endsWith(url) && audio.playbackRate === 1, clip.url), true);
  assert.equal(await page.evaluate(() => globalThis.shadowQa.streams.at(-1).getAudioTracks()[0].readyState), 'live');
}

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  server = await launch(build, join(workspace, 'profile'));
  const baseline = await api('progress/export');
  const catalog = await api('phonetics');
  const [pair] = catalog.pairs;
  const [word] = pair.words;
  const slow = word.playback['0.75'];
  const fast = word.playback['1.15'];
  assert.ok(slow.url.endsWith('-slow.wav') && fast.url.endsWith('-fast.wav'));

  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  page = await browser.newPage({ viewport: { width: 320, height: 844 } });
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.stack ?? error.message));
  await page.addInitScript(() => {
    const qa = { streams: [], requests: [], played: 0, lastEnded: 0, stops: [], noAec: false, hold: false, release: null };
    globalThis.shadowQa = qa;
    const capture = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async constraints => {
      qa.requests.push(constraints);
      const stream = await capture(constraints);
      qa.streams.push(stream);
      for (const track of stream.getAudioTracks()) {
        const settings = track.getSettings.bind(track);
        const stop = track.stop.bind(track);
        if (qa.noAec) track.getSettings = () => ({ ...settings(), echoCancellation: false });
        track.stop = () => {
          qa.stops.push(performance.now());
          stop();
        };
      }
      if (qa.hold) {
        qa.hold = false;
        await new Promise(resolve => { qa.release = resolve; });
      }
      return stream;
    };
    document.addEventListener('play', event => {
      if (event.target.closest('.phonetics-sample')) qa.played++;
    }, true);
    document.addEventListener('ended', event => {
      if (event.target.closest('.phonetics-sample')) qa.lastEnded = performance.now();
    }, true);
  });
  await page.route('**/api/phonetics', async interception => {
    const response = await interception.fetch();
    const data = await response.json();
    await interception.fulfill({ response, json: { ...data, voice: { ...data.voice, analysis: true } } });
  });
  await page.route('**/api/phonetics/compare', async interception => {
    const request = interception.request();
    const headers = request.headers();
    const body = request.postDataBuffer();
    assert.equal(request.method(), 'POST');
    assert.match(headers['content-type'], /^audio\/(webm|ogg|mp4)(?:;|$)/u);
    assert.equal(headers['x-nihongo-profile-id'], catalog.profileId);
    assert.equal(headers['x-nihongo-version'], catalog.version);
    assert.equal(headers['x-nihongo-pair-id'], pair.id);
    assert.equal(headers['x-nihongo-word-id'], word.id);
    assert.equal(headers['x-nihongo-playback'], 'simultaneous');
    assert.equal(headers['x-nihongo-speed'], '0.75');
    assert.ok(body && body.length > 0 && body.length <= catalog.voice.maximumBytes);
    comparisons.push(headers);
    await interception.fulfill({ json: { profileId: catalog.profileId, status: 'unclear', reason: 'reference-echo' } });
  });

  await page.goto(server.url + '/#/phonetics');
  await mode().waitFor();
  assert.equal(await mode().inputValue(), 'after');
  assert.equal(await button('Начать запись').count(), 0);
  await speed().selectOption('0.75');
  await mode().selectOption('simultaneous');
  await start().waitFor();
  assert.deepEqual(await page.evaluate(() => [globalThis.shadowQa.streams.length, globalThis.shadowQa.played]), [0, 0]);
  await assertNoOverflow();

  await page.evaluate(() => { globalThis.shadowQa.noAec = true; });
  await activate(start());
  await panel().getByText('Не удалось включить эхоподавление. Попробуйте режим «После образца».', { exact: true }).waitFor();
  await assertTracksEnded();
  assert.equal(await page.evaluate(() => globalThis.shadowQa.played), 0);
  assert.equal(await local().isVisible(), false);
  assert.equal(comparisons.length, 0);

  await page.evaluate(() => {
    globalThis.shadowQa.noAec = false;
    globalThis.shadowQa.hold = true;
  });
  await activate(start());
  await page.waitForFunction(() => typeof globalThis.shadowQa.release === 'function');
  await activate(button('Отменить запись'));
  await page.evaluate(() => globalThis.shadowQa.release());
  await assertTracksEnded();
  assert.equal(await page.evaluate(() => globalThis.shadowQa.played), 0);

  await activate(start());
  await hearWhileRecording(slow);
  assert.equal(comparisons.length, 0);
  await local().waitFor();
  await assertTracksEnded();
  const tail = await page.evaluate(() => globalThis.shadowQa.stops.at(-1) - globalThis.shadowQa.lastEnded);
  assert.ok(tail >= 180 && tail <= 2000, `Хвост записи: ${tail} мс`);
  assert.equal(await reference().count(), 0);
  assert.ok(await local().evaluate(audio => audio.controls && !audio.autoplay && audio.src.startsWith('blob:')));
  const constraints = await page.evaluate(() => globalThis.shadowQa.requests);
  assert.ok(constraints.length >= 3);
  assert.deepEqual(constraints, Array.from({ length: constraints.length }, () => ({
    audio: { echoCancellation: { exact: true } }, video: false,
  })));
  assert.equal(comparisons.length, 0);
  await activate(button('Сравнить произношение'));
  await panel().getByText('В микрофоне слышен образец. Попробуйте в наушниках или в режиме «После образца».', { exact: true }).waitFor();
  assert.equal(comparisons.length, 1);
  assert.deepEqual(await api('progress/export'), baseline);

  await activate(button('Записать заново'));
  await hearWhileRecording(slow, 0.35);
  await activate(button('Остановить образец'));
  await assertTracksEnded();
  await local().waitFor();
  assert.equal(await reference().count(), 0);
  const own = await local().getAttribute('src');
  await mode().selectOption('after');
  assert.equal(await speed().inputValue(), '0.75');
  assert.equal(await local().isVisible(), false);
  assert.equal(await button('Начать запись').count(), 0);
  assert.equal(await page.evaluate(async url => {
    try { await fetch(url); return false; } catch { return true; }
  }, own), true);

  await mode().selectOption('simultaneous');
  await speed().selectOption('1.15');
  const broken = interception => interception.fulfill({ contentType: 'audio/wav', body: 'повреждённая запись' });
  await page.route('**' + fast.url, broken);
  await activate(start());
  await panel().getByText('Не удалось воспроизвести образец. Одновременная запись отменена.', { exact: true }).waitFor();
  await assertTracksEnded();
  assert.equal(await reference().count(), 0);
  assert.equal(await local().isVisible(), false);
  await page.unroute('**' + fast.url, broken);

  await activate(start());
  await hearWhileRecording(fast);
  await mode().selectOption('after');
  await assertTracksEnded();
  assert.equal(await reference().count(), 0);
  assert.equal(await local().isVisible(), false);
  await mode().selectOption('simultaneous');
  await activate(start());
  await hearWhileRecording(fast);
  await page.getByRole('navigation').getByRole('link', { name: 'Уроки', exact: true }).click();
  await panel().waitFor({ state: 'detached' });
  await assertTracksEnded();

  await page.goto(server.url + '/#/phonetics');
  await mode().waitFor();
  assert.equal(await mode().inputValue(), 'after');
  assert.equal(await speed().inputValue(), '1.15');
  assert.equal(comparisons.length, 1);
  await assertNoOverflow();
  assert.deepEqual(errors, []);
  console.log('На 320 px проверены AEC, точные скоростные WAV, завершение и отмена записи, защита от эха и совместимость режимов.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
}
