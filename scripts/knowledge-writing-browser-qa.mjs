import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { extractSource } from '../lib/knowledge-extract.mjs';
import { openKnowledgeStore } from '../lib/knowledge-store.mjs';
import { writePcmWave } from '../lib/lesson-audio.mjs';
import { launch } from './qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const external = process.env.NIHONGO_PLAYWRIGHT_PATH;
const { chromium } = await import(external ? pathToFileURL(resolve(external, 'index.mjs')).href : 'playwright-core');
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-writing-browser-'));
const build = join(workspace, 'release');
const profile = join(workspace, 'profile');
const question = 'Предложите встретиться у станции.';
const ownAnswer = '駅のそばでお会いしましょう。';
const knownAnswer = '駅の前で会いましょう。';
let server, browser, store;

async function localVoiceFixture() {
  const wave = join(workspace, 'voice.wav');
  const preload = join(workspace, 'voice-preload.mjs');
  const tool = join(workspace, 'voice-tool.mjs');
  const model = join(workspace, 'voice-model.bin');
  const samples = Buffer.alloc(32_000);
  for (let index = 0; index < samples.length / 2; index++) {
    samples.writeInt16LE(Math.round(1800 * Math.sin(2 * Math.PI * 147 * index / 16000)), index * 2);
  }
  await Promise.all([
    writeFile(wave, writePcmWave(samples)),
    writeFile(model, 'Браузерный сценарий с подставным декодером.'),
    writeFile(preload, `import childProcess from 'node:child_process';
      import { syncBuiltinESMExports } from 'node:module';
      const { spawn } = childProcess;
      childProcess.spawn = (command, args, options) => {
        const voiceTool = command === process.execPath && ['-hide_banner', '-m'].includes(args[0]);
        return spawn(command, voiceTool ? [${JSON.stringify(tool)}, ...args] : args, options);
      };
      syncBuiltinESMExports();`),
    writeFile(tool, `import { copyFile, writeFile } from 'node:fs/promises';
      const args = process.argv.slice(2);
      if (args[0] === '-hide_banner') await copyFile(${JSON.stringify(wave)}, args.at(-1));
      else if (args[0] === '-m') await writeFile(args[args.indexOf('-of') + 1] + '.txt', ${JSON.stringify(ownAnswer.slice(0, -1))});
      else throw new Error('Unsupported voice command');`),
  ]);
  return { NODE_OPTIONS: '--import=' + pathToFileURL(preload).href, NIHONGO_VOICE_FFMPEG: process.execPath,
    NIHONGO_VOICE_WHISPER: process.execPath, NIHONGO_VOICE_MODEL: model };
}

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  server = await launch(build, profile, '0', undefined, await localVoiceFixture());
  store = openKnowledgeStore(join(profile, 'knowledge.sqlite'));
  const bytes = Buffer.from('駅の前で待ちます。\n\n駅の前で待ちます。');
  const { sourceId } = store.stage({ format: 'txt', displayName: 'Авторский материал.txt', bytes,
    sha256: createHash('sha256').update(bytes).digest('hex') });
  assert.equal(store.finish(store.claim(), extractSource('txt', bytes)), true);
  const snapshot = store.inspect(sourceId);
  assert.equal(store.review({ sourceId, reviewToken: snapshot.reviewToken, evidence: 'Авторская синтетика.' }).status, 'reviewed');
  const fragment = snapshot.fragments[1];
  const imported = store.importPracticeExercise({ sourceId, fragmentSha256: fragment.sha256, position: fragment.position,
    kind: 'input', question, answers: [knownAnswer, '駅で会いましょう。'], explanation: 'Указано место встречи.' });
  assert.equal(imported.status, 'imported');
  browser = await chromium.launch({ executablePath: process.env.NIHONGO_BROWSER, headless: true,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const page = await browser.newPage({ viewport: { width: 320, height: 844 } });
  await page.addInitScript(() => {
    const getUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    globalThis.libraryMicStreams = [];
    navigator.mediaDevices.getUserMedia = async constraints => {
      const stream = await getUserMedia(constraints);
      globalThis.libraryMicStreams.push(stream);
      return stream;
    };
  });
  const errors = [], posts = [];
  page.on('pageerror', error => errors.push(error.message));
  const button = name => page.getByRole('button', { name, exact: true });
  await page.goto(server.url + '/#/library/' + sourceId);
  await button('Задания по тексту').click();
  const exercise = page.locator('#library-exercise-list [data-library-exercise]').filter({ hasText: question });
  await exercise.waitFor();
  assert.equal(await exercise.getByText(knownAnswer, { exact: true }).count(), 0);
  await page.route('**/api/library/exercises', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    posts.push(route.request().postDataJSON());
    if (posts.length !== 1) return route.continue();
    assert.equal((await route.fetch()).status(), 200);
    await route.abort('connectionreset');
  });
  const draft = exercise.getByLabel('Ответ по-японски', { exact: true });
  const voice = exercise.locator('[data-library-exercise-voice-panel]');
  const voiceButton = (label) => voice.getByRole('button', { name: label, exact: true });
  await draft.fill('。');
  await draft.evaluate(field => field.setSelectionRange(0, 0));
  await exercise.getByRole('button', { name: 'Ответить голосом', exact: true }).press('Enter');
  assert.equal(await page.evaluate(() => globalThis.libraryMicStreams.length), 0);
  await voiceButton('Начать запись').press('Enter');
  await voiceButton('Отменить запись').waitFor();
  await voiceButton('Отменить запись').press('Enter');
  assert.equal(await draft.inputValue(), '。');
  assert.equal(await page.evaluate(() => globalThis.libraryMicStreams.every(stream =>
    stream.getTracks().every(track => track.readyState === 'ended'))), true);
  await voiceButton('Начать запись').press('Enter');
  // The recorder needs time to emit a media chunk.
  await voiceButton('Остановить запись').waitFor();
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 600)));
  await voiceButton('Остановить запись').press('Enter');
  await voiceButton('Распознать на этом устройстве').waitFor();
  const voiceRequest = page.waitForRequest(request => request.url().endsWith('/api/library/exercises/voice'));
  const voiceResponse = page.waitForResponse(response => response.url().endsWith('/api/library/exercises/voice'));
  await voiceButton('Распознать на этом устройстве').press('Enter');
  const voiceHeaders = (await voiceRequest).headers();
  assert.equal(voiceHeaders['x-nihongo-source-id'], sourceId);
  assert.equal(voiceHeaders['x-nihongo-exercise-id'], imported.exerciseId);
  const { voiceDraftId, attemptContext, attemptRevision } = await (await voiceResponse).json();
  assert.match(voiceDraftId, /^[0-9a-f-]{36}$/u);
  assert.equal(voiceHeaders['x-nihongo-attempt-context'], attemptContext);
  assert.equal(voiceHeaders['x-nihongo-attempt-revision'], String(attemptRevision));
  await voice.locator('.sensei-voice-transcript').getByText(ownAnswer.slice(0, -1), { exact: true }).waitFor();
  assert.equal(await draft.inputValue(), '。');
  await voiceButton('Вставить текст').press('Enter');
  await voice.waitFor({ state: 'hidden' });
  assert.equal(await draft.inputValue(), ownAnswer);
  assert.equal(posts.length, 0);
  using reader = new DatabaseSync(join(profile, 'knowledge.sqlite'), { readOnly: true });
  assert.equal(reader.prepare('SELECT count(*) AS count FROM knowledge_practice_attempts').get().count, 0);
  assert.equal(reader.prepare('SELECT count(*) AS count FROM knowledge_voice_drafts').get().count, 1);
  await exercise.getByRole('button', { name: 'Ответить', exact: true }).click();
  const retry = exercise.getByRole('button', { name: 'Повторить отправку', exact: true });
  await retry.waitFor();
  await retry.click();
  await exercise.getByText('Ответ сохранён для разбора', { exact: true }).waitFor();
  assert.deepEqual(posts[0], posts[1]);
  assert.equal(posts[0].voiceDraftId, voiceDraftId);
  assert.equal(posts[0].attemptContext, attemptContext);
  assert.equal(posts[0].attemptRevision, attemptRevision);
  await exercise.locator('[data-library-answer-mode="dictated-edited"]').waitFor();
  assert.equal(reader.prepare('SELECT count(*) AS count FROM knowledge_practice_attempts').get().count, 1);
  assert.equal(reader.prepare('SELECT count(*) AS count FROM knowledge_voice_drafts').get().count, 0);
  const staleVoice = await page.request.post(server.url + '/api/library/exercises/voice', {
    headers: {
      'Content-Type': 'audio/wav', 'X-Nihongo-Profile-Id': voiceHeaders['x-nihongo-profile-id'],
      'X-Nihongo-Source-Id': sourceId, 'X-Nihongo-Exercise-Id': imported.exerciseId,
      'X-Nihongo-Version': voiceHeaders['x-nihongo-version'], 'X-Nihongo-Attempt-Context': attemptContext,
      'X-Nihongo-Attempt-Revision': String(attemptRevision),
    },
    data: await readFile(join(workspace, 'voice.wav')),
  });
  assert.equal(staleVoice.status(), 409);
  assert.equal((await staleVoice.json()).code, 'library_exercise_changed');
  assert.equal(reader.prepare('SELECT count(*) AS count FROM knowledge_voice_drafts').get().count, 0);
  await page.getByRole('link', { name: 'Ответы на разбор', exact: true }).first().click();
  const review = page.locator('[data-library-written-review]').filter({ hasText: ownAnswer });
  await review.waitFor();
  await review.locator('[data-library-answer-mode="dictated-edited"]').waitFor();
  await review.getByRole('link', { name: 'Открыть задание', exact: true }).click();
  await exercise.getByRole('heading', { name: question, exact: true }).waitFor();
  assert.ok(page.url().includes('exercise=' + imported.exerciseId));
  await exercise.getByRole('button', { name: 'В личный урок', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'В личный урок' });
  await dialog.getByRole('button', { name: 'Открыть редактор', exact: true }).click();
  await page.getByLabel('Название', { exact: true }).fill('Личный разбор');
  await button('Сохранить урок').click();
  await page.getByRole('heading', { name: 'Личный разбор', exact: true }).waitFor();
  await page.getByRole('link', { name: 'Авторский материал.txt · Задание', exact: true }).click();
  await exercise.getByRole('heading', { name: question, exact: true }).waitFor();
  assert.equal(store.quarantine(sourceId).status, 'quarantined');
  await page.goto(server.url + '/#/library/written-reviews');
  const hidden = page.locator('[data-library-written-review]').filter({ hasText: ownAnswer });
  await hidden.waitFor();
  await hidden.locator('[data-library-answer-mode="dictated-edited"]').waitFor();
  assert.equal(await hidden.getByRole('link', { name: 'Открыть задание', exact: true }).count(), 0);
  assert.equal((await hidden.textContent()).includes(question), false);
  await page.goto(server.url + '/#/library/reading-history');
  await page.locator('[data-library-answer-mode="dictated-edited"]').waitFor();
  await page.locator('[data-reading-history-answer-mode-summary="dictated-edited"]').waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
  assert.deepEqual(errors, []);
  console.log('Библиотека: голосовой черновик, отмена, явная отправка, повтор запроса, способ ввода в журнале и отзыв источника.');
} finally {
  store?.close();
  await browser?.close();
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
}
