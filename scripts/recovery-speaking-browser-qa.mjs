import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { writePcmWave } from '../lib/lesson-audio.mjs';
import { measureSpeechRecording } from '../lib/speech-observations.mjs';
import { launch } from './qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const externalPackage = process.env.NIHONGO_PLAYWRIGHT_PATH;
const { chromium } = await import(externalPackage
  ? pathToFileURL(resolve(externalPackage, 'index.mjs')).href : 'playwright-core');
const previous = JSON.parse(await readFile(join(root, 'knowledge', 'recovery-speaking.json'), 'utf8'));
const minna = JSON.parse(await readFile(join(root, 'knowledge', 'recovery-minna-speaking.json'), 'utf8'));
const byId = new Map([...previous.questions, ...minna.questions].map(question => [question.id, question]));
const practiceBlock = minna.blocks.find(block => block.id === 'practice-minna-speak-location');
const pilotSources = await Promise.all(['recovery-expansion-n5-core.json', 'recovery-expansion-n5-n4.json']
  .map(async name => JSON.parse(await readFile(join(root, 'knowledge', name), 'utf8'))));
const pilotBlocks = pilotSources.flatMap(({ blocks }) => blocks);
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-recovery-speaking-browser-'));
const build = join(workspace, 'release');
const path = 'recovery?skill=speaking';
const practicePath = 'recovery-practice?block=' + encodeURIComponent(practiceBlock.id);
const invalidTicket = randomUUID();
const unlisted = '別の表現を使いました。';
const transcriptFile = join(workspace, 'voice-text.txt');
const previews = [];
const confirms = [];
const errors = [];
let server, browser, page;
let profileId, assessmentKey;
let ticket = null;
let previewMode = 'unlisted';
let enabled = false;

const assessment = () => page.locator('#recovery-workspace');
const practice = () => page.locator('#recovery-practice-workspace');
const voice = () => page.locator('.recovery-speaking');
const audio = () => voice().locator('audio');
const panel = () => page.locator('.recovery-panel');
const button = name => page.getByRole('button', { name, exact: true });
const confirm = () => voice().getByRole('button', { name: 'Подтвердить распознавание', exact: true });
const preview = () => voice().locator('.sensei-voice-preview');
const recognized = () => voice().locator('.sensei-voice-transcript');

async function api(segment = path) {
  const response = await fetch(server.url + '/api/' + segment);
  assert.equal(response.status, 200, segment);
  return response.json();
}

async function finishCurrentSpeakingCheck() {
  let view = await api();
  while (view.step === 'question' || view.step === 'feedback') {
    const { skillId, profileId, version, revision, attemptContext } = view;
    const action = view.step === 'question' ? { action: 'skip', exerciseId: view.question.id } : { action: 'advance' };
    const response = await fetch(server.url + '/api/recovery', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ skillId, profileId, version, revision, attemptContext, requestId: randomUUID(), ...action }),
    });
    assert.equal(response.status, 200);
    view = await response.json();
  }
  assert.equal(view.step, 'complete');
  return view.result;
}

async function activate(control) {
  await control.focus();
  await page.keyboard.press('Enter');
}

async function record(label = 'Начать запись') {
  await activate(button(label));
  await button('Остановить запись').waitFor();
  assert.equal(await page.evaluate(() => globalThis.speakingQa.streams.at(-1).getAudioTracks()[0].readyState), 'live');
  // Give the real recorder time to emit at least one audio chunk.
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 600)));
  await activate(button('Остановить запись'));
  await audio().waitFor();
  await page.waitForFunction(() => document.querySelector('.recovery-speaking audio')?.readyState >= 1);
  assert.equal(await audio().evaluate(player => player.controls && !player.autoplay && player.src.startsWith('blob:')), true);
  assert.equal(await page.evaluate(() => globalThis.speakingQa.streams.every(stream =>
    stream.getTracks().every(track => track.readyState === 'ended'))), true);
}

async function recognize(text) {
  await activate(button('Распознать запись'));
  await preview().waitFor();
  assert.equal(await recognized().innerText(), text);
  assert.equal(await recognized().evaluate(node => node.isContentEditable), false);
  assert.equal(await panel().getByRole('textbox').count(), 0);
}

async function assertNoOverflow() {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
}

async function assertSpeechHistory(durationMs, checks, practices) {
  const history = await api('progress/export');
  for (const [entries, count] of [[history.recovery?.events, checks], [history.recoveryPractice?.attempts, practices]]) {
    const measured = (entries ?? []).filter(entry => Object.hasOwn(entry, 'speechDurationMs'));
    assert.equal(measured.length, count);
    for (const entry of measured) {
      assert.equal(entry.speechDurationMs, durationMs);
      for (const field of ['activeAnswerMs', 'playbackMs', 'answer', 'text', 'observation']) assert.equal(Object.hasOwn(entry, field), false);
    }
  }
  const activity = await api('study-activity?timeZone=UTC');
  assert.equal(activity.days.reduce((total, day) => total + (day.speakingTime?.attempts ?? 0), 0), checks + practices);
  assert.equal(activity.days.reduce((total, day) => total + (day.speakingTime?.speechMs ?? 0), 0), (checks + practices) * durationMs);
  for (const days of [7, 30]) {
    for (const [kind, count] of [['speakingCheck', checks], ['speakingPractice', practices]]) {
      const { periods } = activity.pace;
      assert.deepEqual(periods[days].find(row => row.kind === kind), {
        kind, samples: count, days: count ? 1 : 0, estimate: null,
      });
    }
  }
}

async function voiceFixture() {
  const wave = join(workspace, 'voice.wav');
  const preload = join(workspace, 'voice-preload.mjs');
  const tool = join(workspace, 'voice-tool.mjs');
  const model = join(workspace, 'voice-model.bin');
  const samples = Buffer.alloc(32 * 2160);
  for (let index = 0; index < samples.length / 2; index++) {
    const ms = index / 16;
    if (ms < 200 || ms >= 1920 || (ms >= 720 && ms < 1240)) continue;
    const frequency = ms < 720 ? 145 : 190;
    const phase = 2 * Math.PI * frequency * index / 16000;
    const envelope = 0.55 + (Math.floor(index / 320) % 9) * 0.055;
    samples.writeInt16LE(Math.round(2400 * envelope * (0.86 * Math.sin(phase) + 0.24 * Math.sin(2 * phase + 0.2))), index * 2);
  }
  const observation = measureSpeechRecording(samples);
  assert(observation?.durationMs > 0 && observation.pauseMs > 0);
  await Promise.all([
    writeFile(wave, writePcmWave(samples)),
    writeFile(model, 'speaking browser QA model fixture'),
    writeFile(preload, `import childProcess from 'node:child_process';
      import { syncBuiltinESMExports } from 'node:module';
      const { spawn } = childProcess;
      childProcess.spawn = (command, args, options) => {
        const voiceTool = command === process.execPath && ['-hide_banner', '-m'].includes(args[0]);
        return spawn(command, voiceTool ? [${JSON.stringify(tool)}, ...args] : args, options);
      };
      syncBuiltinESMExports();`),
    writeFile(tool, `import { copyFile } from 'node:fs/promises';
      const args = process.argv.slice(2);
      if (args[0] === '-hide_banner') await copyFile(${JSON.stringify(wave)}, args.at(-1));
      else if (args[0] === '-m') await copyFile(${JSON.stringify(transcriptFile)}, args[args.indexOf('-of') + 1] + '.txt');
      else throw new Error('Unsupported voice command');`),
  ]);
  return { observation, environment: {
    NODE_OPTIONS: '--import=' + pathToFileURL(preload).href,
    NIHONGO_VOICE_FFMPEG: process.execPath, NIHONGO_VOICE_WHISPER: process.execPath, NIHONGO_VOICE_MODEL: model,
  } };
}

function verifiedConfirm(data, expected) {
  assert.equal(data.profileId, profileId);
  assert.equal(data.ticket, expected);
  assert.equal(Object.hasOwn(data, 'answer'), false);
  assert.equal(Object.hasOwn(data, 'text'), false);
  for (const field of ['activeAnswerMs', 'playbackMs', 'speechDurationMs', 'observation']) assert.equal(Object.hasOwn(data, field), false);
  assert.match(data.requestId, /^[0-9a-f-]{36}$/u);
}

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  const { observation, environment } = await voiceFixture();
  server = await launch(build, join(workspace, 'profile'), '0', undefined, environment);
  profileId = (await api('session')).profileId;
  assert.equal((await api()).voice.transcription, true);
  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  page = await browser.newPage({ viewport: { width: 320, height: 844 } });
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.stack ?? error.message));
  await page.addInitScript(() => {
    const qa = { streams: [], deny: false };
    globalThis.speakingQa = qa;
    const capture = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async constraints => {
      if (constraints.audio !== true || constraints.video !== false) throw new Error('Включён лишний источник записи.');
      if (qa.deny) throw new DOMException('Микрофон отключён для проверки.', 'NotAllowedError');
      const stream = await capture(constraints);
      qa.streams.push(stream);
      return stream;
    };
  });
  const limits = () => ({ transcription: enabled, maximumBytes: 512 * 1024, maximumSeconds: 10 });
  await page.route(url => url.pathname === '/api/recovery' && url.searchParams.get('skill') === 'speaking', async interception => {
    const request = interception.request();
    const body = request.method() === 'POST' ? request.postDataJSON() : null;
    if (body?.action !== 'speak') {
      const response = await interception.fetch();
      await interception.fulfill({ response, json: { ...await response.json(), voice: limits() } });
      return;
    }
    verifiedConfirm(body, ticket);
    assert.equal(body.exerciseId, assessmentKey.id);
    assert.equal(body.skillId, 'speaking');
    confirms.push(body);
    const response = await interception.fetch();
    assert.equal(response.status(), ticket === invalidTicket ? 409 : 200);
    if (ticket !== invalidTicket && confirms.filter(item => item.ticket === ticket).length === 1) {
      await interception.abort('connectionreset');
      return;
    }
    await interception.fulfill({ response });
  });
  await page.route('**/api/recovery-practice?block=' + encodeURIComponent(practiceBlock.id), async interception => {
    const request = interception.request();
    if (request.method() !== 'POST') {
      const response = await interception.fetch();
      await interception.fulfill({ response, json: { ...await response.json(), voice: limits() } });
      return;
    }
    const body = request.postDataJSON();
    verifiedConfirm(body, ticket);
    assert.equal(body.blockId, practiceBlock.id);
    assert.equal(body.exerciseId, practiceBlock.exercise.id);
    assert.equal(Object.hasOwn(body, 'revision'), false);
    confirms.push(body);
    const response = await interception.fetch();
    assert.equal(response.status(), 200);
    if (confirms.filter(item => item.ticket === ticket).length === 1) {
      await interception.abort('connectionreset');
      return;
    }
    await interception.fulfill({ response });
  });
  await page.route('**/api/recovery/speaking-preview', async interception => {
    const request = interception.request();
    const headers = request.headers();
    const body = request.postDataBuffer();
    assert.equal(request.method(), 'POST');
    assert.match(headers['content-type'], /^audio\/(webm|ogg|mp4)(?:;|$)/u);
    assert.equal(headers['x-nihongo-profile-id'], profileId);
    assert.ok(body && body.length > 0 && body.length <= limits().maximumBytes);
    previews.push({ headers });
    if (previewMode === 'practice') {
      const actual = await api(practicePath);
      assert.equal(headers['x-nihongo-version'], actual.block.version);
      assert.equal(headers['x-nihongo-exercise-id'], practiceBlock.exercise.id);
      assert.equal(headers['x-nihongo-block-id'], practiceBlock.id);
      assert.equal(headers['x-nihongo-revision'], undefined);
    } else {
      const actual = await api();
      assert.equal(headers['x-nihongo-version'], actual.version);
      assert.equal(headers['x-nihongo-exercise-id'], actual.question.id);
      assert.equal(headers['x-nihongo-revision'], String(actual.revision));
      assert.equal(headers['x-nihongo-block-id'], undefined);
    }
    const expected = previewMode === 'practice' ? practiceBlock.exercise.answers[0]
      : previewMode === 'mismatch' ? assessmentKey.missed[0]
        : previewMode === 'unlisted' ? unlisted : assessmentKey.answers[0];
    await writeFile(transcriptFile, expected, 'utf8');
    const response = await interception.fetch();
    assert.equal(response.status(), 200, await response.text());
    const data = await response.json();
    assert.equal(data.text, expected);
    assert.deepEqual(data.observation, observation);
    if (previewMode === 'unlisted') assert.equal(data.ticket, null);
    else assert.match(data.ticket, /^[0-9a-f-]{36}$/u);
    ticket = previewMode === 'invalid' ? invalidTicket : data.ticket;
    await interception.fulfill({ response, json: { ...data, ticket } });
  });

  await page.goto(server.url + '/#/recovery/speaking');
  await assessment().getByRole('heading', { name: 'Начать проверку · Говорение', exact: true }).waitFor();
  await activate(button('Начать проверку'));
  await assessment().getByText('Локальное распознавание речи недоступно. Задание можно пропустить.', { exact: true }).waitFor();
  assert.equal(await voice().getByRole('button', { name: 'Начать запись', exact: true }).count(), 0);
  await button('Пропустить').waitFor();
  assert.equal(await page.evaluate(() => globalThis.speakingQa.streams.length), 0);
  assert.equal(previews.length, 0);

  enabled = true;
  await page.reload();
  await button('Начать запись').waitFor();
  const started = await api();
  assert.equal(started.question.spoken, true);
  assert.equal(started.question.ja, '');
  assert.equal(Object.hasOwn(started.question, 'answers'), false);
  assessmentKey = byId.get(started.question.id);
  assert.ok(assessmentKey);
  assert.equal(await panel().locator('#recovery-prompt').textContent(), assessmentKey.prompt);
  await panel().getByText('Оценка содержания устного ответа. Произношение не оценивается.', { exact: true }).waitFor();
  assert.equal(await panel().getByRole('textbox').count(), 0);
  await record();
  await audio().evaluate(player => player.play());
  assert.equal(await audio().evaluate(player => player.paused), false);
  await audio().evaluate(player => player.pause());
  assert.equal(previews.length, 0);
  await recognize(unlisted);
  await preview().getByText('Для этой формулировки пока нет автоматической оценки. Можно записать другой ответ или пропустить.', { exact: true }).waitFor();
  assert.equal(await confirm().count(), 0);
  assert.deepEqual(await api(), started);
  await assertSpeechHistory(observation.durationMs, 0, 0);
  assert.equal(confirms.length, 0);
  await assertNoOverflow();

  previewMode = 'invalid';
  await record('Записать заново');
  await recognize(assessmentKey.answers[0]);
  assert.equal(confirms.length, 0);
  assert.deepEqual(await api(), started);
  await assertSpeechHistory(observation.durationMs, 0, 0);
  await activate(confirm());
  await assessment().getByText('Задание уже обновилось. Откройте текущий шаг.', { exact: true }).waitFor();
  await activate(button('Загрузить ещё раз'));
  await button('Начать запись').waitFor();
  assert.equal(await preview().isVisible(), false);
  assert.deepEqual(await api(), started);
  assert.equal((await api()).progress.answered, 0);
  await assertSpeechHistory(observation.durationMs, 0, 0);

  previewMode = 'assessment';
  await record();
  await recognize(assessmentKey.answers[0]);
  assert.equal(confirms.length, 1);
  assert.equal((await api()).progress.answered, 0);
  await assertSpeechHistory(observation.durationMs, 0, 0);
  await activate(confirm());
  await button('Повторить отправку').waitFor();
  await assertSpeechHistory(observation.durationMs, 1, 0);
  await activate(button('Повторить отправку'));
  await assessment().getByText('Верно', { exact: true }).waitFor();
  assert.deepEqual(confirms[1], confirms[2]);
  await assertSpeechHistory(observation.durationMs, 1, 0);
  await assessment().getByText('Оценка содержания устного ответа. Произношение не оценивается.', { exact: true }).waitFor();

  enabled = false;
  await page.reload();
  await activate(button('Продолжить'));
  await button('Пропустить').waitFor();
  await assessment().getByText('Локальное распознавание речи недоступно. Задание можно пропустить.', { exact: true }).waitFor();
  await activate(button('Пропустить'));
  await assessment().getByText('Задание пропущено', { exact: true }).waitFor();
  assert.equal((await api()).feedback.status, 'skipped');
  await assertSpeechHistory(observation.durationMs, 1, 0);
  enabled = true;
  await page.goto(server.url + '/#/coverage?level=N5&topic=' + practiceBlock.topicId);
  const speakingSkill = page.locator(`[data-coverage-topic="${practiceBlock.topicId}"] [data-coverage-skill="speaking"]`);
  await activate(speakingSkill.getByRole('link', { name: 'Открыть блок восстановления', exact: true }));
  await activate(practice().getByRole('button', { name: 'Попробовать', exact: true }));
  previewMode = 'practice';
  await record();
  await recognize(practiceBlock.exercise.answers[0]);
  assert.equal((await api(practicePath)).feedback, null);
  await assertSpeechHistory(observation.durationMs, 1, 0);
  assert.equal(confirms.length, 3);
  await activate(confirm());
  await button('Повторить отправку').waitFor();
  await assertSpeechHistory(observation.durationMs, 1, 1);
  await activate(button('Повторить отправку'));
  await practice().getByText('Верно', { exact: true }).waitFor();
  assert.deepEqual(confirms[3], confirms[4]);
  await assertSpeechHistory(observation.durationMs, 1, 1);
  assert.equal(previews.length, 4);

  await finishCurrentSpeakingCheck();
  for (const [level, topicId] of [['N5', 'meeting-plans'], ['N4', 'n4-plain-forms-and-plans']]) {
    const subject = '#/recovery/speaking?' + new URLSearchParams({ level, topic: topicId });
    const writing = pilotBlocks.find(block => block.topicId === topicId && block.skillId === 'writing');
    const reading = pilotBlocks.find(block => block.topicId === topicId && block.skillId === 'reading');
    enabled = false;
    await page.goto(server.url + '/' + subject);
    const opening = await api('progress/export');
    await assessment().getByRole('button', { name: 'Проверить эту тему', exact: true }).waitFor();
    const textLink = assessment().getByRole('link', { name: 'Перейти к практике письма', exact: true });
    await textLink.waitFor();
    await activate(assessment().getByRole('button', { name: 'Проверить эту тему', exact: true }));
    await assessment().getByText('Локальное распознавание речи недоступно. Задание можно пропустить.', { exact: true }).waitFor();
    const starting = await api();
    assert.equal(starting.question.topicId, topicId);
    assert.equal(await button('Начать запись').count(), 0);
    await activate(textLink);
    await practice().getByRole('heading', { name: writing.title, exact: true }).waitFor();
    await activate(button('Попробовать'));
    await practice().getByRole('textbox', { name: 'Ваш ответ', exact: true }).fill(writing.exercise.answers[0]);
    await activate(button('Проверить ответ'));
    await practice().getByText('Верно', { exact: true }).waitFor();
    const written = await api('progress/export');
    assert.deepEqual(written.memory, opening.memory);
    assert.deepEqual(written.recoveryPractice.attempts.at(-1).blockId, writing.id);
    assert.deepEqual((await api()).question, starting.question);
    assert.equal((await api()).revision, starting.revision);

    enabled = true;
    await page.goto(server.url + '/' + subject);
    await page.evaluate(() => { speakingQa.deny = true; });
    const sentPreviews = previews.length;
    await activate(button('Начать запись'));
    await voice().getByText('Не удалось получить разрешение на микрофон.', { exact: true }).waitFor();
    await textLink.waitFor();
    assert.equal(previews.length, sentPreviews);
    assert.deepEqual(await api('progress/export'), written);

    await page.evaluate(() => { speakingQa.deny = false; });
    previewMode = 'mismatch';
    assessmentKey = byId.get(starting.question.id);
    assert.ok(assessmentKey);
    await record();
    const localClip = await audio().getAttribute('src');
    const streams = await page.evaluate(() => speakingQa.streams.length);
    await recognize(assessmentKey.missed[0]);
    await confirm().waitFor();
    await activate(voice().getByRole('button', { name: 'Распознано неверно', exact: true }));
    await voice().getByText(/Расшифровка отклонена. Можно прослушать/u).waitFor();
    assert.equal(await confirm().count(), 0);
    assert.equal(await audio().getAttribute('src'), localClip);
    assert.deepEqual(await api('progress/export'), written);
    await recognize(assessmentKey.missed[0]);
    assert.equal(await page.evaluate(() => speakingQa.streams.length), streams);
    await activate(voice().getByRole('button', { name: 'Распознано неверно', exact: true }));
    await activate(voice().getByRole('button', { name: 'Пропустить из-за распознавания', exact: true }));
    await assessment().getByText('Расшифровка отклонена', { exact: true }).waitFor();
    await page.reload();
    await assessment().getByText('Расшифровка отклонена', { exact: true }).waitFor();
    const result = await finishCurrentSpeakingCheck();
    assert.deepEqual(result.evidenceBands, []);
    assert.equal(result.checkedBands[0].recognition, 1);
    assert.equal(result.attempts[0].skipReason, 'recognition');
    await assertSpeechHistory(observation.durationMs, 1, 1);

    const media = url => url.pathname.startsWith('/audio/recovery-') && url.pathname.endsWith('.mp3');
    await page.route(media, interception => interception.abort('failed'));
    await page.goto(server.url + '/#/recovery-practice/restore-listening-' + topicId);
    await activate(button('Попробовать'));
    await activate(button('Прослушать'));
    await practice().getByText(/Не удалось воспроизвести запись/u).waitFor();
    assert.equal(await button('Проверить ответ').isDisabled(), true);
    assert.equal(await practice().locator('.recovery-audio-transcript').count(), 0);
    const beforeReading = await api('progress/export');
    await activate(practice().getByRole('link', { name: 'Перейти к практике чтения', exact: true }));
    await practice().getByRole('heading', { name: reading.title, exact: true }).waitFor();
    assert.deepEqual(await api('progress/export'), beforeReading);
    await page.unroute(media);
  }

  const topic = 'n4-plain-forms-and-plans';
  const n4Voice = previous.blocks.find(block => block.topicId === topic);
  const n4Listening = JSON.parse(await readFile(join(root, 'knowledge', 'recovery-listening.json'), 'utf8'))
    .blocks.find(block => block.topicId === topic);
  for (const item of [...pilotBlocks.filter(block => block.topicId === topic && ['grammar', 'reading'].includes(block.skillId)), n4Listening]) {
    const view = await api('recovery-practice?block=' + item.id);
    const response = await page.request.post(server.url + '/api/recovery-practice', { data: {
      profileId, blockId: item.id, version: view.block.version, exerciseId: view.block.exercise.id,
      requestId: randomUUID(), attemptContext: view.attemptContext, attemptRevision: view.attemptRevision,
      answer: item.exercise.answers[0],
    } });
    assert.equal(response.status(), 200);
  }
  const beforeCourseSpeech = await api('progress/export');
  await page.goto(server.url + '/#/sensei/session?minutes=10');
  const planned = page.locator('[data-sensei-session-next][href*="' + n4Voice.id + '"]');
  await activate(planned);
  assert.match(page.url(), /from=course/u);
  await activate(button('Попробовать'));
  const simulatedError = 'Локальное распознавание сейчас недоступно.';
  await page.route('**/api/recovery/speaking-preview', route => {
    assert.equal(route.request().headers()['x-nihongo-block-id'], n4Voice.id);
    return route.fulfill({ status: 503, json: { error: simulatedError } });
  });
  await record();
  await activate(button('Распознать запись'));
  await voice().getByText(simulatedError, { exact: true }).waitFor();
  assert.equal(await confirm().count(), 0);
  await practice().getByRole('link', { name: 'Перейти к практике письма', exact: true }).waitFor();
  await activate(practice().getByRole('link', { name: 'Пропустить и открыть повторение', exact: true }));
  const reviews = page.getByRole('link', { name: 'Только повторение', exact: true });
  await reviews.waitFor();
  assert.equal(await reviews.getAttribute('aria-current'), 'true');
  assert.match(await page.locator('[data-sensei-budget]').innerText(), /Осталось 10 мин/u);
  assert.deepEqual(await api('progress/export'), beforeCourseSpeech);

  await assertNoOverflow();
  assert.deepEqual(errors, []);
  console.log('На 320 px проверены подтверждение речи, отказ микрофона, сбой аудио и выход из голосового шага плана без зачёта и списания минут.');
} finally {
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
}
