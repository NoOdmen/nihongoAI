import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { readPcmWave, writePcmWave } from '../lib/lesson-audio.mjs';
import { measureSpeechRecording } from '../lib/speech-observations.mjs';
import { launch } from './qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const environment = Object.fromEntries(['NIHONGO_VOICE_FFMPEG', 'NIHONGO_VOICE_WHISPER', 'NIHONGO_VOICE_MODEL']
  .map(name => {
    assert.ok(process.env[name], 'Укажите ' + name + '.');
    return [name, process.env[name]];
  }));
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-speech-observations-'));
const build = join(workspace, 'release');
let server;

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  const media = join(build, 'public', 'audio');
  const first = readPcmWave(await readFile(join(media, 'phonetics-small-fire-statement.wav')));
  const second = readPcmWave(await readFile(join(media, 'phonetics-office-statement.wav')));
  const pcm = Buffer.concat([Buffer.alloc(32 * 1100), first, Buffer.alloc(32 * 900), second, Buffer.alloc(32 * 1200)]);
  const expected = measureSpeechRecording(pcm);
  assert.ok(expected?.longestPauseMs >= 900, JSON.stringify(expected));
  const wave = writePcmWave(pcm);

  server = await launch(build, join(workspace, 'profile'), '0', undefined, environment);
  async function api(path, body) {
    const response = await fetch(server.url + '/api/' + path, body && {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const data = await response.json();
    assert.equal(response.status, 200, JSON.stringify(data));
    return data;
  }
  async function upload(path, headers, body, expectedStatus = 200) {
    const response = await fetch(server.url + '/api/' + path, { method: 'POST', headers, body });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const data = await response.json();
    assert.equal(response.status, expectedStatus, JSON.stringify(data));
    return data;
  }

  const conversation = 'sensei-conversation';
  const initial = await api(conversation + '?mode=free');
  assert.equal(initial.voice.transcription, true);
  const opened = await api(conversation, { profileId: initial.profileId, attemptContext: initial.attemptContext, version: initial.scene.version,
    action: 'start', requestId: randomUUID(), previousId: null });
  const { profileId } = opened;
  const sessionId = opened.session.id;
  const stepId = opened.step.id;
  const version = opened.scene.version;
  const recovery = await api('recovery?skill=speaking');
  const question = await api('recovery', { profileId, version: recovery.version, skillId: 'speaking', attemptContext: recovery.attemptContext,
    revision: recovery.revision, requestId: randomUUID(), level: 'N5', action: 'start' });
  const baseline = await api('progress/export');
  const common = { 'X-Nihongo-Profile-Id': profileId };
  const conversationHeaders = { ...common, 'X-Nihongo-Version': version, 'X-Nihongo-Session-Id': sessionId,
    'X-Nihongo-Step-Id': stepId, 'X-Nihongo-Voice-Language': 'ja' };

  const file = await upload(conversation + '/transcribe', { ...conversationHeaders, 'Content-Type': 'audio/wav' }, wave);
  assert.equal(file.stepId, stepId);
  assert.ok(file.text.trim());
  assert.deepEqual(file.observation, expected);

  const streamRoute = conversation + '/stream';
  const streamId = randomUUID();
  const streamBinding = { profileId, version, sessionId, stepId, streamId, language: 'ja' };
  const started = await api(streamRoute, { ...streamBinding, action: 'start' });
  assert.equal(Object.hasOwn(started.stream, 'observation'), false);
  let sequence = 0;
  for (let offset = 0; offset < pcm.length; offset += 13214) {
    const accepted = await upload(streamRoute + '/chunk', {
      ...conversationHeaders, 'Content-Type': 'audio/pcm', 'X-Nihongo-Voice-Stream': streamId,
      'X-Nihongo-Chunk-Sequence': String(sequence++),
    }, pcm.subarray(offset, offset + 13214));
    assert.equal(Object.hasOwn(accepted.stream, 'observation'), false);
  }
  let result = await api(streamRoute, { ...streamBinding, sequence, action: 'finish' });
  const deadline = Date.now() + 70000;
  while (result.stream.status === 'finishing' && Date.now() < deadline) {
    assert.equal(Object.hasOwn(result.stream, 'observation'), false);
    await setTimeout(200);
    result = await api(streamRoute, { ...streamBinding, action: 'status' });
  }
  assert.equal(result.stream.status, 'done', JSON.stringify(result.stream));
  assert.equal(result.stream.id, streamId);
  assert.ok(result.stream.text.trim());
  assert.deepEqual(result.stream.observation, expected);
  assert.deepEqual((await api(streamRoute, { ...streamBinding, action: 'cancel' })).stream, null);

  const recoveryHeaders = { ...common, 'Content-Type': 'audio/wav', 'X-Nihongo-Version': question.version,
    'X-Nihongo-Exercise-Id': question.question.id, 'X-Nihongo-Revision': String(question.revision) };
  const preview = await upload('recovery/speaking-preview', recoveryHeaders, wave);
  assert.ok(preview.text.trim());
  assert.equal(preview.ticket, null);
  assert.deepEqual(preview.observation, expected);
  const blank = await upload(conversation + '/transcribe', { ...conversationHeaders, 'Content-Type': 'audio/wav' },
    writePcmWave(Buffer.alloc(32000)), 422);
  assert.equal(Object.hasOwn(blank, 'observation'), false);
  assert.deepEqual(await api('progress/export'), baseline);

  console.log('Реальный Whisper и FFmpeg подтвердили одинаковые наблюдения в файле, потоке и говорении: ' + JSON.stringify(expected));
} finally {
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
