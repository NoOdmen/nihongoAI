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
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-phonetics-browser-'));
const build = join(workspace, 'release');
const errors = [];
const uploads = [];
let server, browser, page;
let profileId, version, selectedPair, selectedWord;
let analysis = true;

const panel = () => page.locator('.phonetics-panel');
const sample = () => panel().locator('.phonetics-sample');
const button = name => panel().getByRole('button', { name, exact: true });
const recorder = () => panel().locator('.phonetics-recorder');
const player = () => recorder().locator('audio');
const speed = () => panel().getByLabel('Скорость образца', { exact: true });
const word = () => panel().getByLabel('Слово-образец', { exact: true });
const compare = () => button('Сравнить произношение');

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

async function hearWhole() {
  await activate(button('Прослушать слово'));
  await button('Начать запись').waitFor();
}

async function startRecording() {
  await activate(button('Начать запись'));
  await button('Остановить запись').waitFor();
  assert.equal(await page.evaluate(() => globalThis.phoneticsQa.streams.at(-1).getAudioTracks()[0].readyState), 'live');
}

async function finishRecording() {
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 600)));
  await activate(button('Остановить запись'));
  await player().waitFor();
  await page.waitForFunction(() => document.querySelector('.phonetics-recorder audio')?.readyState >= 1);
  assert.equal(await player().evaluate(audio => audio.controls && !audio.autoplay && audio.src.startsWith('blob:')), true);
  await page.waitForFunction(() => globalThis.phoneticsQa.streams.every(stream =>
    stream.getTracks().every(track => track.readyState === 'ended')));
}

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  server = await launch(build, join(workspace, 'profile'));
  const baseline = await api('progress/export');
  const available = await api('phonetics');
  ({ profileId, version } = available);
  [selectedPair] = available.pairs;
  assert.ok(selectedPair.words.length >= 2);

  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  page = await browser.newPage({ viewport: { width: 320, height: 844 } });
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.stack ?? error.message));
  await page.addInitScript(() => {
    const qa = { streams: [], samples: [] };
    globalThis.phoneticsQa = qa;
    const capture = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async constraints => {
      if (constraints.audio !== true || constraints.video !== false) throw new Error('Включён лишний источник записи.');
      const stream = await capture(constraints);
      qa.streams.push(stream);
      return stream;
    };
    document.addEventListener('loadedmetadata', event => {
      const audio = event.target;
      if (audio.closest('.phonetics-sample')) qa.samples.push({
        duration: audio.duration, src: audio.currentSrc, speed: audio.playbackRate, preservesPitch: audio.preservesPitch,
      });
    }, true);
  });
  await page.route('**/api/phonetics', async interception => {
    const response = await interception.fetch();
    const data = await response.json();
    await interception.fulfill({ response, json: { ...data, voice: { ...data.voice, analysis } } });
  });
  await page.route('**/api/phonetics/compare', async interception => {
    const request = interception.request();
    const headers = request.headers();
    const payload = request.postDataBuffer();
    assert.equal(request.method(), 'POST');
    assert.match(headers['content-type'], /^audio\/(webm|ogg|mp4)(?:;|$)/u);
    assert.equal(headers['x-nihongo-profile-id'], profileId);
    assert.equal(headers['x-nihongo-version'], version);
    assert.equal(headers['x-nihongo-pair-id'], selectedPair.id);
    assert.equal(headers['x-nihongo-word-id'], selectedWord.id);
    assert.ok(payload && payload.length > 0 && payload.length <= available.voice.maximumBytes);
    uploads.push(payload);
    if (uploads.length === 1) {
      await interception.fulfill({ status: 503, json: { error: 'Тестовый отказ сравнения.' } });
    } else if (uploads.length === 2) {
      await interception.fulfill({ json: { profileId, status: 'unclear', reason: 'quiet' } });
    } else {
      await interception.fulfill({ json: { profileId, status: 'matched', closest: selectedWord.id, ratio: 0.42, durationMs: 614 } });
    }
  });

  await page.goto(server.url + '/#/phonetics');
  await panel().waitFor();
  assert.equal(await speed().inputValue(), '1');
  await speed().selectOption('0.75');
  await page.reload();
  await speed().waitFor();
  assert.equal(await speed().inputValue(), '0.75');
  await word().selectOption('1');
  selectedWord = selectedPair.words[1];
  assert.equal(await sample().locator('.utterance-ja').innerText(), selectedWord.ja);
  await sample().getByText(selectedPair.focus, { exact: false }).waitFor();
  await sample().getByRole('link', { name: selectedWord.source.title, exact: true }).waitFor();
  await sample().getByText(selectedWord.audio.label, { exact: false }).waitFor();
  assert.equal(await button('Начать запись').count(), 0);
  assert.equal(await page.evaluate(() => globalThis.phoneticsQa.streams.length), 0);
  await assertNoOverflow();

  await activate(button('Прослушать фрагмент'));
  await page.waitForFunction(() => globalThis.phoneticsQa.samples.length === 1);
  await panel().locator('[data-phonetics-action="segment"]:enabled').waitFor();
  const segment = await page.evaluate(() => globalThis.phoneticsQa.samples[0]);
  assert.match(segment.src, /^blob:/u);
  const segmentDuration = (selectedWord.segment[1] - selectedWord.segment[0]) / 1000;
  assert.ok(Math.abs(segment.duration - segmentDuration) < 0.002, JSON.stringify(segment));
  assert.equal(segment.speed, 0.75);
  assert.equal(segment.preservesPitch, true);
  assert.equal(await button('Начать запись').count(), 0);

  await hearWhole();
  const whole = await page.evaluate(() => globalThis.phoneticsQa.samples.at(-1));
  assert.ok(whole.src.endsWith(selectedWord.audio.url));
  assert.ok(Math.abs(whole.duration - selectedWord.audio.durationMs / 1000) < 0.04);
  assert.equal(whole.speed, 0.75);
  assert.equal(await page.evaluate(() => globalThis.phoneticsQa.streams.length), 0);
  await startRecording();
  await activate(button('Прослушать слово'));
  await panel().getByText('Остановите запись, чтобы прослушать образец.', { exact: true }).waitFor();
  assert.equal(await sample().locator('audio').count(), 0);
  assert.equal(uploads.length, 0);
  await finishRecording();
  await player().evaluate(audio => audio.play());
  assert.equal(await player().evaluate(audio => audio.paused), false);
  await player().evaluate(audio => audio.pause());
  assert.equal(uploads.length, 0);

  await activate(compare());
  await recorder().getByText('Не удалось выполнить сравнение. Запись можно прослушать или попробовать сравнить ещё раз.', { exact: true }).waitFor();
  assert.equal(await player().isVisible(), true);
  await activate(compare());
  await panel().getByText('Запись слишком тихая для сравнения. Попробуйте произнести слово ближе к микрофону.', { exact: true }).waitFor();
  await activate(compare());
  await panel().getByText(`По этому признаку запись ближе к образцу «${selectedWord.ja}».`, { exact: true }).waitFor();
  await panel().getByText(/Доля фрагмента в активной части слова/u).waitFor();
  assert.equal(uploads.length, 3);
  assert.deepEqual(await api('progress/export'), baseline);
  await assertNoOverflow();

  const own = await player().getAttribute('src');
  await word().selectOption('0');
  assert.equal(await page.evaluate(async url => {
    try { await fetch(url); return false; } catch { return true; }
  }, own), true);
  assert.equal(await panel().locator('.phonetics-result').innerText(), '');
  await hearWhole();
  await startRecording();
  await page.getByRole('navigation').getByRole('link', { name: 'Уроки', exact: true }).click();
  await panel().waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => globalThis.phoneticsQa.streams.at(-1).getTracks()
    .every(track => track.readyState === 'ended')), true);

  analysis = false;
  await page.goto(server.url + '/#/phonetics');
  await panel().getByText('Сравнение записи сейчас недоступно. Записать и прослушать себя можно локально.', { exact: true }).waitFor();
  await hearWhole();
  await startRecording();
  await finishRecording();
  assert.equal(await compare().count(), 0);
  assert.equal(await player().isVisible(), true);
  assert.equal(uploads.length, 3);
  assert.deepEqual(errors, []);
  console.log('На 320 px проверены клавиатура, точный WAV-фрагмент, настройка скорости, локальная запись и отдельное сравнение с обработкой отказа.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
}
