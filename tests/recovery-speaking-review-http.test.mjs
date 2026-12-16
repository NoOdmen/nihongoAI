import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { writePcmWave } from '../lib/lesson-audio.mjs';
import { measureSpeechRecording } from '../lib/speech-observations.mjs';
import { launch } from '../scripts/qa-server.mjs';
import { practiceBinding } from './fixtures/recovery-practice.mjs';

const root = resolve(import.meta.dirname, '..');
const topicId = 'n5-wishes-and-purpose';
const blockId = 'practice-minna-speak-14-actions';
const diagnostic = 'recovery?skill=speaking&level=N5&topic=' + topicId;
const practice = 'recovery-practice?block=' + blockId;
const unrecognized = 'no recognizable words';
const practiceLine = 'ちょうど今、花に水をあげています。';
const diagnosticLines = new Map([
  ['speak-minna-13-gloves', '誕生日には、できれば手袋が欲しいです。'],
  ['speak-minna-13-snow', '雪の写真を一枚撮りたいです。'],
  ['speak-minna-13-airplanes', '飛行機を見に、これから博物館に行きます。'],
  ['speak-minna-13-sing', 'すみませんが、お客さんの前では歌いたくないです。'],
]);
const ticketPattern = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/iu;

async function voiceFixture(directory) {
  const pcm = Buffer.alloc(32 * 2160);
  for (let index = 0; index < pcm.length / 2; index++) {
    const ms = index / 16;
    if (ms < 200 || ms >= 1920 || (ms >= 720 && ms < 1240)) continue;
    const phase = 2 * Math.PI * (ms < 720 ? 145 : 190) * index / 16000;
    const envelope = 0.55 + (Math.floor(index / 320) % 9) * 0.055;
    pcm.writeInt16LE(Math.round(2400 * envelope * (0.86 * Math.sin(phase) + 0.24 * Math.sin(2 * phase + 0.2))), index * 2);
  }
  const wav = writePcmWave(pcm);
  const observation = measureSpeechRecording(pcm);
  assert.ok(observation?.durationMs > 0);
  const transcript = join(directory, 'voice.txt');
  const model = join(directory, 'voice-model.bin');
  const preload = join(directory, 'voice-preload.mjs');
  const tool = join(directory, 'voice-tool.mjs');
  // Use the ordinary local voice setup with a synthetic decoder and recognizer, as in the browser QA.
  await Promise.all([
    writeFile(model, 'synthetic ASR fixture'),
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
      if (args[0] === '-hide_banner') await copyFile(args[args.indexOf('-i') + 1], args.at(-1));
      else if (args[0] === '-m') await copyFile(${JSON.stringify(transcript)}, args[args.indexOf('-of') + 1] + '.txt');
      else throw new Error('Unsupported voice command');`),
  ]);
  return { wav, transcript, observation, env: {
    NODE_OPTIONS: '--import=' + pathToFileURL(preload).href,
    NIHONGO_VOICE_FFMPEG: process.execPath,
    NIHONGO_VOICE_WHISPER: process.execPath,
    NIHONGO_VOICE_MODEL: model,
  } };
}

async function api(server, path, body, status = 200) {
  const response = await fetch(server.url + '/api/' + path, {
    headers: { 'Connection': 'close', ...(body && { 'Content-Type': 'application/json' }) },
    ...(body && { method: 'POST', body: JSON.stringify(body) }),
  });
  const result = await response.json();
  assert.equal(response.status, status, path + ' · ' + (result.error ?? response.statusText));
  return result;
}

function viewBinding({ profileId, version, revision, attemptContext }) {
  return { profileId, version, revision, attemptContext, skillId: 'speaking' };
}

function assertPrivateReview(view, line) {
  assert.equal(view.feedback.status, 'review');
  for (const field of ['expected', 'entered', 'text', 'transcript', 'reviewAnswer', 'skipReason']) {
    assert.equal(Object.hasOwn(view.feedback, field), false, field);
  }
  assert.equal(JSON.stringify(view).includes(line), false);
}

test('Вариант устной реплики вне ключей попадает на сверку только после подтверждения', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nihongo-speaking-review-'));
  const profile = join(directory, 'profile');
  let server;
  try {
    const { wav, transcript, observation, env } = await voiceFixture(directory);
    server = await launch(root, profile, '0', undefined, env);
    const history = () => api(server, 'progress/export');
    const submitProbe = (body, status) => api(server, 'recovery', body, status);
    const submitBlock = (body, status) => api(server, 'recovery-practice', body, status);
    const preview = async (binding, text) => {
      await writeFile(transcript, text);
      const response = await fetch(server.url + '/api/recovery/speaking-preview', {
        method: 'POST',
        headers: {
          'Connection': 'close', 'Content-Type': 'audio/wav',
          'X-Nihongo-Profile-Id': binding.profileId,
          'X-Nihongo-Version': binding.version,
          'X-Nihongo-Exercise-Id': binding.exerciseId,
          ...(binding.blockId ? { 'X-Nihongo-Block-Id': binding.blockId } : { 'X-Nihongo-Revision': String(binding.revision) }),
        },
        body: wav,
      });
      const result = await response.json();
      assert.equal(response.status, 200, result.error);
      assert.equal(result.profileId, binding.profileId);
      assert.equal(result.text, text);
      assert.deepEqual(result.observation, observation);
      return result;
    };
    const reviewTicket = async (binding, text) => {
      const shown = await preview(binding, text);
      assert.equal(shown.reviewOnly, true);
      assert.match(shown.ticket, ticketPattern);
      return shown.ticket;
    };

    const intro = await api(server, diagnostic);
    assert.equal(intro.voice.transcription, true);
    const opened = await submitProbe({ ...viewBinding(intro), action: 'start', level: 'N5', topicId, requestId: randomUUID() });
    assert.equal(opened.question.topicId, topicId);
    assert.equal(opened.question.spoken, true);
    const diagnosticLine = diagnosticLines.get(opened.question.id);
    assert.ok(diagnosticLine, opened.question.id);
    const speak = { ...viewBinding(opened), action: 'speak', exerciseId: opened.question.id, requestId: randomUUID() };
    const blockView = await api(server, practice);
    assert.equal(blockView.block.exercise.spoken, true);
    assert.equal(blockView.feedback, null);
    const blockRequest = view => ({
      ...practiceBinding(view), profileId: view.profileId, version: view.block.version,
      exerciseId: view.block.exercise.id, blockId, requestId: randomUUID(),
    });
    const firstBlockRequest = blockRequest(blockView);

    const before = await history();
    const invalid = await preview(speak, unrecognized);
    assert.equal(invalid.ticket, null);
    assert.equal(Object.hasOwn(invalid, 'reviewOnly'), false);
    const diagnosticTicket = await reviewTicket(speak, diagnosticLine);
    const oldBlockTicket = await reviewTicket(firstBlockRequest, practiceLine);
    await submitProbe({ ...speak, ticket: randomUUID() }, 409);
    await submitProbe({ ...speak, ticket: oldBlockTicket }, 409);
    await submitBlock({ ...firstBlockRequest, ticket: diagnosticTicket }, 409);
    assert.deepEqual(await history(), before);
    const stillOpen = await api(server, diagnostic);
    assert.equal(stillOpen.revision, opened.revision);
    assert.deepEqual(stillOpen.question, opened.question);
    assert.equal((await api(server, practice)).attemptRevision, blockView.attemptRevision);

    const command = { ...speak, ticket: diagnosticTicket };
    const checked = await submitProbe(command);
    assertPrivateReview(checked, diagnosticLine);
    assert.equal(checked.revision, opened.revision + 1);
    const afterReview = await history();
    assert.equal(afterReview.recovery.events.length, before.recovery.events.length + 1);
    assert.deepEqual(await submitProbe(command), checked);
    await submitProbe({ ...command, requestId: randomUUID() }, 409);
    assert.deepEqual(await history(), afterReview);

    await server.stop();
    server = undefined;
    server = await launch(root, profile, '0', undefined, env);
    const restored = await api(server, diagnostic);
    assert.notEqual(restored.attemptContext, checked.attemptContext);
    assert.deepEqual(restored.feedback, checked.feedback);
    await submitProbe(command, 409);
    const resumedReplay = await submitProbe({ ...command, attemptContext: restored.attemptContext });
    assert.equal(resumedReplay.revision, checked.revision);
    assert.deepEqual(resumedReplay.feedback, checked.feedback);
    assert.deepEqual(await history(), afterReview);

    const next = await submitProbe({ ...viewBinding(restored), action: 'advance', requestId: randomUUID() });
    assert.equal(next.step, 'question');
    assert.notEqual(next.question.id, opened.question.id);
    const reject = { ...viewBinding(next), exerciseId: next.question.id, requestId: randomUUID() };
    assert.equal((await preview(reject, unrecognized)).ticket, null);
    const skipped = await submitProbe({ ...reject, action: 'skip', skipReason: 'recognition' });
    assert.equal(skipped.feedback.status, 'skipped');
    assert.equal(skipped.feedback.skipReason, 'recognition');
    const complete = await submitProbe({ ...viewBinding(skipped), action: 'advance', requestId: randomUUID() });
    assert.equal(complete.step, 'complete');
    assert.deepEqual(complete.result.attempts.map(({ status, skipReason }) => [status, skipReason]), [
      ['review', undefined], ['skipped', 'recognition'],
    ]);
    const { checkedBands, evidenceBands, highestSupportedLevel } = complete.result;
    assert.equal(checkedBands[0].review, 1);
    assert.equal(checkedBands[0].recognition, 1);
    assert.equal(checkedBands[0].correct, 0);
    assert.equal(checkedBands[0].incorrect, 0);
    assert.deepEqual(evidenceBands, []);
    assert.equal(highestSupportedLevel, null);
    assert.equal((await api(server, diagnostic)).target.remaining, intro.target.remaining);

    const liveBlock = await api(server, practice);
    const liveBlockRequest = blockRequest(liveBlock);
    assert.notEqual(liveBlockRequest.attemptContext, firstBlockRequest.attemptContext);
    const beforeBlock = await history();
    await submitBlock({ ...firstBlockRequest, ticket: oldBlockTicket }, 409);
    await submitBlock({ ...liveBlockRequest, ticket: oldBlockTicket }, 409);
    const blockTicket = await reviewTicket(liveBlockRequest, practiceLine);
    assert.deepEqual(await history(), beforeBlock);
    const blockCommand = { ...liveBlockRequest, ticket: blockTicket };
    const practiced = await submitBlock(blockCommand);
    assertPrivateReview(practiced, practiceLine);
    assert.equal(practiced.attemptRevision, liveBlock.attemptRevision + 1);
    assert.equal(Object.hasOwn(practiced, 'recheck'), false);
    assert.deepEqual(practiced.reviews, []);
    const finalHistory = await history();
    assert.deepEqual(await submitBlock(blockCommand), practiced);
    await submitBlock({ ...blockRequest(practiced), ticket: blockTicket }, 409);
    assert.deepEqual(await history(), finalHistory);

    const attempts = finalHistory.recoveryPractice.attempts.filter(attempt => attempt.blockId === blockId);
    assert.deepEqual(attempts.map(({ id, status, voiceReview }) => ({ id, status, voiceReview })), [
      { id: blockCommand.requestId, status: 'review', voiceReview: true },
    ]);
    const summaries = finalHistory.recovery.sessions.filter(session => session.skillId === 'speaking');
    assert.equal(summaries.length, 1);
    assert.deepEqual(summaries[0].attempts.map(({ status }) => status), ['review', 'skipped']);
    const voiceEvents = finalHistory.recovery.events.filter(event => event.speechDurationMs !== undefined);
    assert.deepEqual(voiceEvents.map(({ skillId, revision, speechDurationMs }) => ({ skillId, revision, speechDurationMs })), [
      { skillId: 'speaking', revision: checked.revision, speechDurationMs: observation.durationMs },
    ]);
    assert.equal(attempts[0].speechDurationMs, observation.durationMs);
    const exported = JSON.stringify(finalHistory);
    for (const value of [diagnosticLine, practiceLine, unrecognized, diagnosticTicket, oldBlockTicket, blockTicket]) {
      assert.equal(exported.includes(value), false);
    }
  } finally {
    await server?.stop();
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
