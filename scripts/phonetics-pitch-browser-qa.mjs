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
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-phonetics-pitch-'));
const build = join(workspace, 'release');
const errors = [];
const requests = [];
const localized = { rise: 'повышение', fall: 'понижение' };
const intonationTitle = 'Интонация фразы';
let server, browser, page;

const panel = () => page.locator('.phonetics-panel');
const result = () => panel().locator('.phonetics-result');
const rhythm = () => panel().getByRole('region', { name: 'Темп и паузы', exact: true });
const player = () => panel().locator('.phonetics-recorder audio');
const button = name => panel().getByRole('button', { name, exact: true });
const speed = () => panel().getByLabel('Скорость образца', { exact: true });
const mode = () => panel().getByLabel('Режим повторения', { exact: true });

async function api(segment) {
  const response = await fetch(server.url + '/api/' + segment);
  assert.equal(response.status, 200, segment);
  return response.json();
}

async function activate(control) {
  await control.focus();
  await page.keyboard.press('Enter');
}

async function choose(title) {
  await activate(button(title));
  await panel().getByRole('heading', { name: title, exact: true }).waitFor();
  assert.equal(await button(title).getAttribute('aria-pressed'), 'true');
  assert.equal(await button(title).evaluate(control => control === document.activeElement), true);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
}

async function hearSample(name, sample) {
  const before = await page.evaluate(() => globalThis.pitchQa.played.length);
  await activate(button(name));
  await button('Начать запись').waitFor();
  const played = await page.evaluate(() => globalThis.pitchQa.played.at(-1));
  assert.equal(await page.evaluate(() => globalThis.pitchQa.played.length), before + 1);
  assert.equal(played.src, server.url + sample.url);
  assert.equal(played.rate, 1);
  assert.ok(Math.abs(played.duration - sample.durationMs / 1000) < .05);
}

async function startCapture() {
  await activate(button('Начать запись'));
  await button('Остановить запись').waitFor();
  assert.equal(await page.evaluate(() => globalThis.pitchQa.streams.at(-1).getAudioTracks()[0].readyState), 'live');
}

async function stopCapture() {
  // Give MediaRecorder time to emit audio even on a busy CI runner.
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 350)));
  await activate(button('Остановить запись'));
  await player().waitFor();
  assert.equal(await player().evaluate(audio => audio.controls && !audio.autoplay && audio.src.startsWith('blob:')), true);
  await page.waitForFunction(() => globalThis.pitchQa.streams.every(stream =>
    stream.getTracks().every(track => track.readyState === 'ended')));
}

async function assertIdle(before) {
  await page.waitForFunction(() => globalThis.pitchQa.streams.every(stream =>
    stream.getTracks().every(track => track.readyState === 'ended')));
  assert.equal(await panel().locator('.phonetics-sample audio').count(), 0);
  assert.equal(await player().isVisible(), false);
  assert.equal(await page.evaluate(() => [globalThis.pitchQa.starts, globalThis.pitchQa.streams.length].join(':')), before);
}

const mediaCounts = () => page.evaluate(() => [globalThis.pitchQa.starts, globalThis.pitchQa.streams.length].join(':'));

async function beginPlayback(control) {
  const before = await page.evaluate(() => globalThis.pitchQa.starts);
  await activate(control);
  await page.waitForFunction(value => globalThis.pitchQa.starts === value + 1, before);
}

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  server = await launch(build, join(workspace, 'profile'));
  const baseline = await api('progress/export');
  const catalog = await api('phonetics');
  const accent = catalog.pitchExercises.find(exercise => exercise.kind === 'word-accent');
  const intonations = catalog.pitchExercises.filter(exercise => exercise.kind === 'phrase-intonation');
  const [intonation, secondIntonation] = intonations;
  assert.ok(accent?.words.length && intonation?.words.length);
  assert.equal(intonations.flatMap(exercise => exercise.words).length, 4);
  for (const word of intonations.flatMap(exercise => exercise.words)) {
    assert.deepEqual(Object.keys(word.playback).sort(), ['0.75', '1', '1.15']);
    assert.equal(word.playback['1'].url, word.audio.url);
    assert.ok(word.playback['0.75'].durationMs > word.playback['1'].durationMs &&
      word.playback['1.15'].durationMs < word.playback['1'].durationMs);
  }
  const [accentWord] = accent.words;
  const [phrase] = intonation.words;
  const opposite = phrase.direction === 'rise' ? 'fall' : 'rise';
  const phraseRhythm = {
    recorded: { durationMs: 2500, pauseCount: 2, pauseMs: 700 },
    reference: { durationMs: 1800, pauseCount: 1, pauseMs: 300 },
    relativePace: 5 / 6,
  };
  const sameRhythm = {
    recorded: { durationMs: 1800, pauseCount: 0, pauseMs: 0 },
    reference: { durationMs: 1800, pauseCount: 0, pauseMs: 0 },
    relativePace: 1,
  };
  const unclearResults = new Map([
    [3, { reason: 'flat', rhythm: sameRhythm }],
    [4, { reason: 'insufficient-voicing' }],
    [5, { reason: 'reference-echo', rhythm: phraseRhythm }],
    [6, { reason: 'unaligned', rhythm: phraseRhythm }],
  ]);
  let restrictCatalog = false;
  let concurrentExample = null;

  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  page = await browser.newPage({ viewport: { width: 320, height: 844 } });
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.stack ?? error.message));
  await page.addInitScript(() => {
    const qa = { streams: [], played: [], constraints: [], starts: 0, rejectAec: false };
    globalThis.pitchQa = qa;
    const capture = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async constraints => {
      if (constraints.video !== false) throw new Error('Включён лишний источник записи.');
      const stream = await capture(constraints);
      if (qa.rejectAec) for (const track of stream.getAudioTracks()) {
        const getSettings = track.getSettings.bind(track);
        track.getSettings = () => ({ ...getSettings(), echoCancellation: false });
      }
      qa.constraints.push(constraints.audio);
      qa.streams.push(stream);
      return stream;
    };
    document.addEventListener('play', event => {
      if (event.target.closest('.phonetics-sample')) qa.starts++;
    }, true);
    document.addEventListener('ended', event => {
      const audio = event.target;
      if (audio.closest('.phonetics-sample')) qa.played.push({
        src: audio.currentSrc, rate: audio.playbackRate, duration: audio.duration,
      });
    }, true);
  });
  await page.route('**/api/phonetics', async interception => {
    const response = await interception.fetch();
    const data = await response.json();
    await interception.fulfill({ response, json: {
      ...data,
      pitchExercises: restrictCatalog ? data.pitchExercises.filter(exercise => exercise.kind === 'word-accent') : data.pitchExercises,
      voice: { ...data.voice, analysis: true },
    } });
  });
  await page.route('**/api/phonetics/compare', async interception => {
    const request = interception.request();
    const headers = request.headers();
    const clip = request.postDataBuffer();
    const first = requests.length === 0;
    const exercise = first ? accent : concurrentExample?.exercise ?? intonation;
    const word = first ? accentWord : concurrentExample?.word ?? phrase;
    assert.equal(request.method(), 'POST');
    assert.match(headers['content-type'], /^audio\/(webm|ogg|mp4)(?:;|$)/u);
    assert.equal(headers['x-nihongo-profile-id'], catalog.profileId);
    assert.equal(headers['x-nihongo-version'], catalog.version);
    assert.equal(headers['x-nihongo-pair-id'], exercise.id);
    assert.equal(headers['x-nihongo-word-id'], word.id);
    assert.equal(headers['x-nihongo-playback'], first ? undefined : concurrentExample ? 'simultaneous' : 'after');
    assert.equal(headers['x-nihongo-speed'], first ? undefined : concurrentExample ? '1.15' : '0.75');
    assert.ok(clip && clip.length > 0 && clip.length <= catalog.voice.maximumBytes);
    requests.push(clip);
    const response = { profileId: catalog.profileId, targetId: word.id };
    const unclear = unclearResults.get(requests.length);
    if (unclear) {
      await interception.fulfill({ json: { ...response, status: 'unclear', ...unclear } });
      return;
    }
    const direction = first ? accentWord.direction : word.direction === 'rise' ? 'fall' : 'rise';
    await interception.fulfill({ json: {
      ...response, status: 'measured', kind: exercise.kind, targetSurface: word.surface,
      targetDirection: word.direction, direction, matchesTarget: direction === word.direction,
      ...(first ? {} : { rhythm: phraseRhythm }),
    } });
  });

  await page.goto(server.url + '/#/phonetics');
  await panel().getByRole('heading', { name: 'Долгота звуков', exact: true }).waitFor();
  await panel().getByLabel('Скорость образца', { exact: true }).selectOption('0.75');
  await choose('Словесное ударение');
  assert.equal(await panel().getByLabel('Режим повторения', { exact: true }).count(), 0);
  assert.equal(await button('Начать запись').count(), 0);
  assert.equal(await panel().locator('.phonetics-sample audio').count(), 0);
  assert.equal(await page.evaluate(() => globalThis.pitchQa.played.length + globalThis.pitchQa.streams.length), 0);
  assert.equal(await panel().locator('.utterance-ja').innerText(), accentWord.surface);
  await panel().getByRole('link', { name: accentWord.source.title, exact: true }).waitFor();
  await hearSample('Прослушать слово', accentWord.audio);
  assert.equal(await page.evaluate(() => globalThis.pitchQa.streams.length), 0);
  await startCapture();
  await stopCapture();
  assert.equal(requests.length, 0);
  await activate(button('Сравнить произношение'));
  await result().getByText('Направление совпало с образцом.', { exact: true }).waitFor();
  await result().getByText(`Образец — ${localized[accentWord.direction]}. Ваша запись — ${localized[accentWord.direction]}.`, { exact: true }).waitFor();
  assert.equal(await rhythm().count(), 0);

  const oldClip = await player().getAttribute('src');
  await choose(intonationTitle);
  assert.equal(await player().isVisible(), false);
  assert.equal(await result().innerText(), '');
  assert.equal(await page.evaluate(async url => {
    try { await fetch(url); return false; } catch { return true; }
  }, oldClip), true);
  assert.equal(await panel().locator('.utterance-ja').innerText(), phrase.surface);
  await panel().getByLabel('Фраза-образец', { exact: true }).waitFor();
  await hearSample('Прослушать фразу', phrase.playback['0.75']);
  await startCapture();
  await stopCapture();
  assert.equal(requests.length, 1);
  await activate(button('Сравнить произношение'));
  await result().getByText('Направление отличается от образца.', { exact: true }).waitFor();
  await result().getByText(`Образец — ${localized[phrase.direction]}. Ваша запись — ${localized[opposite]}.`, { exact: true }).waitFor();
  await rhythm().getByText('Ваша запись — 2,5 с. Пауз — 2, всего 0,7 с.', { exact: true }).waitFor();
  await rhythm().getByText('Образец — 1,8 с. Пауз — 1, всего 0,3 с.', { exact: true }).waitFor();
  await rhythm().getByText('Темп относительно образца — 0,83×.', { exact: true }).waitFor();
  await rhythm().getByText(/Темп рассчитывается по звучащим участкам.*Тихие паузы внутри фразы от 250 мс показаны отдельно/u).waitFor();
  assert.equal(await result().getByRole('heading', { name: 'Темп и паузы' }).count(), 0);
  await activate(button('Сравнить произношение'));
  await result().getByText('В записи не различилось изменение высоты.', { exact: true }).waitFor();
  await result().getByText(`Образец — ${localized[phrase.direction]}.`, { exact: true }).waitFor();
  await rhythm().getByText('Темп относительно образца — 1,00×.', { exact: true }).waitFor();
  await rhythm().getByText('Ваша запись — 1,8 с. Пауз — 0, всего 0 с.', { exact: true }).waitFor();
  await activate(button('Сравнить произношение'));
  await result().getByText('Не удалось надёжно определить направление высоты. Повторите фразу после образца.', { exact: true }).waitFor();
  assert.equal(await rhythm().count(), 0);
  await activate(button('Сравнить произношение'));
  await result().getByText(/В записи слышен образец/u).waitFor();
  assert.equal(await rhythm().count(), 0);
  await activate(button('Сравнить произношение'));
  await result().getByText('Не удалось надёжно определить направление высоты. Повторите фразу после образца.', { exact: true }).waitFor();
  assert.equal(await rhythm().count(), 0);
  assert.equal(requests.length, 6);
  assert.equal(await player().isVisible(), true);

  await activate(button('Сравнить произношение'));
  await rhythm().waitFor();
  await choose('Долгота звуков');
  assert.equal(await rhythm().count(), 0);
  assert.equal(await result().innerText(), '');
  await choose(intonationTitle);
  await hearSample('Прослушать фразу', phrase.playback['0.75']);
  await startCapture();
  await stopCapture();
  await activate(button('Сравнить произношение'));
  await rhythm().waitFor();
  await activate(button('Удалить запись'));
  assert.equal(await rhythm().count(), 0);
  assert.equal(await result().innerText(), '');
  await startCapture();
  await choose('Долгота звуков');
  await page.waitForFunction(() => globalThis.pitchQa.streams.every(stream =>
    stream.getTracks().every(track => track.readyState === 'ended')));
  assert.equal(await speed().inputValue(), '0.75');
  await mode().selectOption('simultaneous');
  await button('Начать одновременную запись').waitFor();
  await choose('Словесное ударение');
  assert.equal(await button('Начать одновременную запись').count(), 0);
  await choose('Долгота звуков');
  assert.equal(await mode().inputValue(), 'simultaneous');

  const phraseCapture = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
  assert.deepEqual(await page.evaluate(() => globalThis.pitchQa.constraints),
    [true, phraseCapture, phraseCapture, phraseCapture]);

  await choose(intonationTitle);
  assert.equal(await mode().inputValue(), 'after');
  await beginPlayback(button('Прослушать фразу'));
  await panel().locator('.phonetics-sample audio').waitFor({ state: 'attached' });
  const beforeSpeed = await mediaCounts();
  await speed().selectOption('1.15');
  assert.equal(await speed().evaluate(control => control === document.activeElement), true);
  await assertIdle(beforeSpeed);
  assert.equal(await button('Начать запись').count(), 0);

  const exercisePicker = panel().getByLabel('Упражнение', { exact: true });
  const phrasePicker = panel().getByLabel('Фраза-образец', { exact: true });
  await exercisePicker.selectOption('1');
  await phrasePicker.selectOption('1');
  const example = secondIntonation.words[1];
  assert.equal(await panel().locator('.utterance-ja').innerText(), example.surface);
  await mode().selectOption('simultaneous');
  assert.equal(await mode().evaluate(control => control === document.activeElement), true);
  await assertIdle(beforeSpeed);
  await page.evaluate(() => { globalThis.pitchQa.rejectAec = true; });
  const beforeAec = await page.evaluate(() => globalThis.pitchQa.starts);
  await activate(button('Начать одновременную запись'));
  await panel().getByText('Не удалось включить эхоподавление. Попробуйте режим «После образца».', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => globalThis.pitchQa.starts), beforeAec);
  await assertIdle(await mediaCounts());
  assert.equal(requests.length, 8);

  await page.evaluate(() => { globalThis.pitchQa.rejectAec = false; });
  await beginPlayback(button('Начать одновременную запись'));
  const sample = panel().locator('.phonetics-sample audio');
  await sample.waitFor({ state: 'attached' });
  assert.ok(await sample.evaluate((audio, url) => audio.src.endsWith(url) && audio.playbackRate === 1,
    example.playback['1.15'].url));
  await player().waitFor();
  await page.waitForFunction(() => globalThis.pitchQa.streams.every(stream =>
    stream.getTracks().every(track => track.readyState === 'ended')));
  const ended = await page.evaluate(() => globalThis.pitchQa.played.at(-1));
  assert.equal(ended.src, server.url + example.playback['1.15'].url);
  assert.ok(Math.abs(ended.duration - example.playback['1.15'].durationMs / 1000) < .05);
  assert.deepEqual(await page.evaluate(() => globalThis.pitchQa.constraints.at(-1)), { echoCancellation: { exact: true } });
  assert.equal(requests.length, 8);
  concurrentExample = { exercise: secondIntonation, word: example };
  await activate(button('Сравнить произношение'));
  await rhythm().waitFor();
  assert.equal(requests.length, 9);

  const previousUrl = await player().getAttribute('src');
  const beforePhrase = await mediaCounts();
  await phrasePicker.selectOption('0');
  await assertIdle(beforePhrase);
  assert.equal(await rhythm().count(), 0);
  assert.equal(await page.evaluate(async url => {
    try { await fetch(url); return false; } catch { return true; }
  }, previousUrl), true);
  await beginPlayback(button('Начать одновременную запись'));
  await sample.waitFor({ state: 'attached' });
  const beforeMode = await mediaCounts();
  await mode().selectOption('after');
  await assertIdle(beforeMode);
  assert.equal(await button('Начать запись').count(), 0);
  assert.equal(requests.length, 9);

  restrictCatalog = true;
  await page.reload();
  await button('Словесное ударение').waitFor();
  assert.equal(await button(intonationTitle).count(), 0);
  assert.equal(requests.length, 9);
  assert.deepEqual(await api('progress/export'), baseline);
  assert.deepEqual(errors, []);
  console.log('На 320 px проверены клавиатура, подготовленные фразы, оба режима записи, отказ эхоподавления, интонация, паузы и очистка результата.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
}
