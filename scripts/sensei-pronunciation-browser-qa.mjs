import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { launch } from './qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const externalPackage = process.env.NIHONGO_PLAYWRIGHT_PATH;
const { chromium } = await import(externalPackage
  ? pathToFileURL(resolve(externalPackage, 'index.mjs')).href : 'playwright-core');
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-sensei-pronunciation-'));
const build = join(workspace, 'release');
const endpoint = 'sensei-conversation';
const freeRoute = '#/lesson/cafe-order?conversation=free';
const meetingRoute = '#/lesson/meeting-plans?conversation=meeting';
const activeDraft = 'すみません、もう一度';
const posts = [];
const errors = [];
let server, browser, page, selected, comparison;

const button = name => page.getByRole('button', { name, exact: true });
const heading = name => page.getByRole('heading', { name, exact: true });
const link = name => page.getByRole('link', { name, exact: true });
const report = () => page.locator('[data-conversation-report]');
const sample = () => page.locator('.phonetics-sample');
const trackPreview = () => page.locator('.phonetics-recorder audio');
const rhythm = () => page.getByRole('region', { name: 'Темп и паузы', exact: true });
const speed = () => page.getByLabel('Скорость образца', { exact: true });
const mode = () => page.getByLabel('Режим повторения', { exact: true });
const counts = () => page.evaluate(() => {
  const { starts, tracks } = globalThis.senseiPronunciationQa;
  return { starts, tracks: tracks.length };
});

async function tracksEnded() {
  await page.waitForFunction(() => globalThis.senseiPronunciationQa.tracks.every(track => track.readyState === 'ended'));
}

async function api(segment, body) {
  const response = await fetch(server.url + '/api/' + segment, body === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const result = await response.json();
  assert.equal(response.status, 200, result.error ?? segment);
  return result;
}

async function press(control) {
  await control.waitFor();
  await control.focus();
  await page.keyboard.press('Enter');
}

async function makeReport(mode, answers) {
  const initial = await api(endpoint + '?mode=' + mode);
  const scope = { profileId: initial.profileId, attemptContext: initial.attemptContext, version: initial.scene.version };
  let scene = await api(endpoint, { ...scope, action: 'start', requestId: randomUUID(), previousId: null });
  for (const answer of answers) {
    scene = await api(endpoint, { ...scope, action: 'submit', requestId: randomUUID(),
      sessionId: scene.session.id, stepId: scene.step.id, answer, assisted: false });
    assert.equal(scene.feedback.outcome, 'accepted', answer);
  }
  assert.equal(scene.session.status, 'completed');
  return scene;
}

function targets(scene, expected, catalog) {
  return scene.report.steps.map(step => {
    const target = step.pronunciation;
    assert.equal(target?.exerciseId, expected[step.stepId][0], step.stepId);
    assert.equal(target.wordId, target.exerciseId + '-' + expected[step.stepId][1]);
    const exercise = catalog.rhythmExercises.find(item => item.id === target.exerciseId);
    assert.equal(exercise?.kind, 'phrase-rhythm');
    const word = exercise.words.find(item => item.id === target.wordId);
    assert.equal(word?.surface, target.ja);
    assert.equal(word.audio.url, '/audio/phonetics-sensei-' + target.wordId + '.wav');
    return { target, exercise, word };
  });
}

function targetHref(target, from) {
  return '#/phonetics/' + target.exerciseId + '?sample=' + target.wordId + '&from=' + from;
}

async function openTarget(choice, from, backRoute) {
  selected = choice;
  const href = targetHref(choice.target, from);
  const hrefMatch = page.locator('[href="' + href + '"]');
  const action = report().getByRole('link', { name: 'Повторить фразу', exact: true }).and(hrefMatch);
  const step = report().locator('.sensei-review-steps li').filter({ has: hrefMatch });
  assert.equal(await step.locator('p[lang="ja"]').innerText(), choice.word.surface);
  await press(action);
  await heading('Фразы из диалогов').waitFor();
  assert.equal(new URL(page.url()).hash, href);
  assert.equal(await link('К разбору разговора').getAttribute('href'), backRoute + '&review=1');
  assert.equal(await sample().locator('.utterance-ja').innerText(), choice.word.surface);
  const exercise = page.getByLabel('Упражнение', { exact: true });
  assert.equal(await exercise.locator('option:checked').innerText(), choice.exercise.title);
  assert.equal(await page.getByLabel('Фраза-образец', { exact: true }).locator('option:checked').innerText(),
    choice.word.surface + ' · ' + choice.word.meaning);
  assert.equal(await button('Начать запись').count(), 0);
  assert.equal(await sample().locator('audio').count(), 0);
  assert.equal(await page.getByText(/^Направление в образце/u).count(), 0);
  assert.equal(await page.locator('#sensei-conversation-answer').count(), 0);
  assert.equal(await page.getByText(activeDraft, { exact: true }).count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
  assert.equal(await mode().inputValue(), 'after');
}

async function assertPlayed(rate, before) {
  const variant = selected.word.playback[rate];
  const played = await page.evaluate(() => globalThis.senseiPronunciationQa.played.at(-1));
  assert.equal(await page.evaluate(() => globalThis.senseiPronunciationQa.played.length), before + 1);
  assert.equal(played.src, server.url + variant.url);
  assert.equal(played.rate, 1);
  assert.ok(Math.abs(played.duration - variant.durationMs / 1000) < .05);
}

async function repeatAfter(rate) {
  const playedBefore = await page.evaluate(() => globalThis.senseiPronunciationQa.played.length);
  const microphonesBefore = (await counts()).tracks;
  await speed().selectOption(rate);
  await press(button('Прослушать фразу'));
  await button('Начать запись').waitFor();
  await assertPlayed(rate, playedBefore);
  assert.equal((await counts()).tracks, microphonesBefore);
  await press(button('Начать запись'));
  await button('Остановить запись').waitFor();
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 350)));
  await press(button('Остановить запись'));
  await comparePhrase('after', rate);
}

async function comparePhrase(playback, rate) {
  await trackPreview().waitFor();
  assert.equal(await trackPreview().evaluate(audio => audio.controls && !audio.autoplay && audio.src.startsWith('blob:')), true);
  await tracksEnded();
  assert.equal(await page.evaluate(() => globalThis.senseiPronunciationQa.captures.at(-1)), playback);
  const prev = posts.length;
  comparison = { playback, rate };
  await press(button('Сравнить произношение'));
  await rhythm().getByText('Темп относительно образца — 0,90×.', { exact: true }).waitFor();
  assert.equal(posts.length, prev + 1);
  assert.equal(await page.locator('.phonetics-result').innerText(), '');
}

async function beginTogether() {
  const { starts } = await counts();
  await press(button('Начать одновременную запись'));
  await page.waitForFunction(value => globalThis.senseiPronunciationQa.starts === value + 1, starts);
}

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  server = await launch(build, join(workspace, 'profile'));
  const catalog = await api('phonetics');
  const phrases = catalog.rhythmExercises.flatMap(exercise => exercise.words);
  assert.equal(phrases.length, 14);
  for (const word of phrases) {
    assert.deepEqual(Object.keys(word.playback).sort(), ['0.75', '1', '1.15']);
    assert.equal(word.playback['1'].url, word.audio.url);
    assert.ok(word.playback['0.75'].durationMs > word.playback['1'].durationMs &&
      word.playback['1.15'].durationMs < word.playback['1'].durationMs);
  }
  const free = await makeReport('free', ['ホットコーヒーをお願いします。', '店内でお願いします。', '砂糖を入れてください。']);
  const meeting = await makeReport('meeting', ['東口でお願いします。', '午後四時に会いましょう。',
    'やっぱり午後五時にしましょう。それで大丈夫です。']);
  const [drinkTarget] = targets(free, {
    'order-tea': ['cafe-drink', 'hot-coffee'], takeaway: ['cafe-service', 'here'], 'no-sugar': ['cafe-sugar', 'with'],
  }, catalog);
  const [, timeTarget] = targets(meeting, {
    'meeting-place': ['station-place', 'east-exit'], 'meeting-time': ['station-time', '5'],
    'meeting-confirmation': ['station-confirmation', 'confirmed'],
  }, catalog);

  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  page = await browser.newPage({ viewport: { width: 320, height: 844 } });
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    const qa = { played: [], tracks: [], captures: [], starts: 0, rejectAec: false };
    globalThis.senseiPronunciationQa = qa;
    const nativeCapture = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async constraints => {
      const { audio, video } = constraints;
      const simultaneous = audio?.echoCancellation?.exact === true;
      if (video !== false || (!simultaneous && (audio?.echoCancellation !== false || audio.noiseSuppression !== false ||
          audio.autoGainControl !== false))) throw new Error('Выбран неподходящий режим записи фразы.');
      const stream = await nativeCapture(constraints);
      if (simultaneous && qa.rejectAec) for (const track of stream.getAudioTracks()) {
        const getSettings = track.getSettings.bind(track);
        track.getSettings = () => ({ ...getSettings(), echoCancellation: false });
      }
      qa.tracks.push(...stream.getTracks());
      qa.captures.push(simultaneous ? 'simultaneous' : 'after');
      return stream;
    };
    document.addEventListener('play', event => {
      if (event.target.closest('.phonetics-sample')) qa.starts++;
    }, true);
    document.addEventListener('ended', event => {
      if (!event.target.closest('.phonetics-sample')) return;
      const audio = event.target;
      qa.played.push({ src: audio.currentSrc, duration: audio.duration, rate: audio.playbackRate });
    }, true);
  });
  await page.route('**/api/phonetics', async route => {
    const response = await route.fetch();
    const data = await response.json();
    await route.fulfill({ response, json: { ...data, voice: { ...data.voice, analysis: true } } });
  });
  await page.route('**/api/phonetics/compare', async route => {
    const request = route.request();
    const headers = request.headers();
    assert.equal(request.method(), 'POST');
    assert.match(headers['content-type'], /^audio\/(webm|ogg|mp4)(?:;|$)/u);
    assert.equal(headers['x-nihongo-profile-id'], catalog.profileId);
    assert.equal(headers['x-nihongo-pair-id'], selected.exercise.id);
    assert.equal(headers['x-nihongo-word-id'], selected.word.id);
    assert.equal(headers['x-nihongo-version'], catalog.rhythmVersion);
    assert.notEqual(catalog.rhythmVersion, catalog.version);
    assert.equal(headers['x-nihongo-playback'], comparison.playback);
    assert.equal(headers['x-nihongo-speed'], comparison.rate);
    assert.ok(request.postDataBuffer()?.length);
    posts.push(selected.word.id);
    await route.fulfill({ json: { profileId: catalog.profileId, targetId: selected.word.id, status: 'measured',
      kind: 'phrase-rhythm', targetSurface: selected.word.surface,
      rhythm: {
        recorded: { durationMs: 2000, pauseCount: 0, pauseMs: 0 },
        reference: { durationMs: 1800, pauseCount: 0, pauseMs: 0 }, relativePace: 0.9,
      },
    } });
  });

  await page.goto(server.url + '/' + freeRoute);
  await heading('Разговор завершён').waitFor();
  const beforeFree = await api('progress/export');
  await openTarget(drinkTarget, 'free', freeRoute);
  await repeatAfter('0.75');
  assert.deepEqual(await api('progress/export'), beforeFree);
  await press(link('К разбору разговора'));
  await heading('Разговор завершён').waitFor();
  assert.equal(new URL(page.url()).hash, freeRoute + '&review=1');
  assert.equal(await report().locator('details').evaluate(details => details.open), true);

  await page.goto(server.url + '/' + meetingRoute);
  await press(button('Начать заново'));
  const textarea = page.locator('#sensei-conversation-answer');
  await textarea.fill(activeDraft);
  const previous = await api(endpoint + '?mode=meeting');
  assert.equal(previous.session.status, 'active');
  assert.equal(previous.report.sessionId, meeting.session.id);
  assert.equal(await report().locator('details').evaluate(details => details.open), false);
  await press(report().locator('summary'));
  const beforeMeeting = await api('progress/export');
  await openTarget(timeTarget, 'meeting', meetingRoute);
  const beforeSettings = await counts();
  await speed().selectOption('1.15');
  await mode().selectOption('simultaneous');
  assert.equal(await mode().evaluate(control => control === document.activeElement), true);
  assert.deepEqual(await counts(), beforeSettings);
  await page.evaluate(() => { globalThis.senseiPronunciationQa.rejectAec = true; });
  await press(button('Начать одновременную запись'));
  await page.getByText('Не удалось включить эхоподавление. Попробуйте режим «После образца».', { exact: true }).waitFor();
  await tracksEnded();
  assert.equal((await counts()).starts, beforeSettings.starts);
  assert.equal(await trackPreview().isVisible(), false);
  assert.equal(posts.length, 1);

  await page.evaluate(() => { globalThis.senseiPronunciationQa.rejectAec = false; });
  const playedBefore = await page.evaluate(() => globalThis.senseiPronunciationQa.played.length);
  await beginTogether();
  await button('Остановить запись').waitFor();
  await trackPreview().waitFor();
  await assertPlayed('1.15', playedBefore);
  assert.equal(posts.length, 1);
  await comparePhrase('simultaneous', '1.15');

  const oldClip = await trackPreview().getAttribute('src');
  const beforeSpeed = await counts();
  await speed().selectOption('1');
  assert.equal(await speed().evaluate(control => control === document.activeElement), true);
  assert.deepEqual(await counts(), beforeSpeed);
  assert.equal(await sample().locator('audio').count(), 0);
  assert.equal(await trackPreview().isVisible(), false);
  assert.equal(await rhythm().count(), 0);
  assert.equal(await page.evaluate(async url => {
    try { await fetch(url); return false; } catch { return true; }
  }, oldClip), true);
  assert.equal(await sample().locator('.utterance-ja').innerText(), timeTarget.word.surface);
  await beginTogether();
  assert.equal(await sample().locator('audio').evaluate((audio, url) => audio.currentSrc.endsWith(url),
    timeTarget.word.playback['1'].url), true);
  assert.equal(await page.evaluate(() => globalThis.senseiPronunciationQa.tracks.at(-1).readyState), 'live');
  const beforeBack = await counts();
  await press(link('К разбору разговора'));
  await report().locator('details[open]').waitFor();
  await tracksEnded();
  assert.deepEqual(await counts(), beforeBack);
  assert.equal(await sample().locator('audio').count(), 0);
  assert.equal(new URL(page.url()).hash, meetingRoute + '&review=1');
  assert.equal(await textarea.inputValue(), activeDraft);
  assert.equal((await api(endpoint + '?mode=meeting')).session.id, previous.session.id);
  await report().getByText('17:00', { exact: true }).waitFor();

  const wrongSampleLink = '#/phonetics/' + timeTarget.target.exerciseId + '?sample=' + drinkTarget.target.wordId + '&from=meeting';
  await page.goto(server.url + '/' + wrongSampleLink);
  await page.getByText('Этот образец недоступен. Выберите упражнение в тренажёре.', { exact: true }).waitFor();
  await heading('Долгота звуков').waitFor();
  assert.equal(await link('К разбору разговора').getAttribute('href'), meetingRoute + '&review=1');
  assert.equal(await sample().locator('audio').count(), 0);
  await page.goto(server.url + '/#/phonetics/bad%2Fname?sample=..&from=https://example.com');
  await page.getByText('Этот образец недоступен. Выберите упражнение в тренажёре.', { exact: true }).waitFor();
  assert.equal(await link('К разбору разговора').count(), 0);
  assert.equal(await link('Учебный прогресс').getAttribute('href'), '#/progress');
  assert.deepEqual(posts, [drinkTarget.word.id, timeTarget.word.id]);
  assert.deepEqual(await api('progress/export'), beforeMeeting);
  assert.deepEqual(errors, []);
  console.log('На 320 px проверены ссылки из кафе и встречи, реальные WAV в обоих режимах, отказ AEC, очистка записи и возврат без изменения истории.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
