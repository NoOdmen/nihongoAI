import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { readPcmWave } from '../lib/lesson-audio.mjs';
import { launch } from './qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
assert.ok(process.argv[2], 'Укажите путь к JSON со списком контрольных записей.');
const manifestFile = resolve(process.argv[2]);
const { cases } = JSON.parse((await readFile(manifestFile, 'utf8')).replace(/^\uFEFF/u, ''));
assert.ok(Array.isArray(cases) && cases.length >= 1 && cases.length <= 20, 'Нужны от одной до двадцати контрольных записей.');
const environment = Object.fromEntries(['NIHONGO_VOICE_FFMPEG', 'NIHONGO_VOICE_WHISPER', 'NIHONGO_VOICE_MODEL']
  .map(name => {
    assert.ok(process.env[name], 'Укажите ' + name + '.');
    return [name, process.env[name]];
  }));
const directory = await mkdtemp(join(tmpdir(), 'nihongo-mixed-audio-'));
const build = join(directory, 'release');
let server;

function assertTranscript(text, item) {
  assert.ok(typeof text === 'string' && text.trim(), item.id);
  const normalized = text.normalize('NFKC').toLowerCase();
  const labeled = normalized.replace(/[^\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Cyrillic}]/gu, '');
  const runs = labeled.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+|\p{Script=Cyrillic}+/gu) ?? [];
  const detected = runs.map(run => /^\p{Script=Cyrillic}/u.test(run) ? { script: 'ru', minimum: 3 } : { script: 'ja', minimum: 2 })
    .filter(({ minimum }, index) => runs[index].length >= minimum)
    .map(({ script }) => script).filter((script, index, scripts) => script !== scripts[index - 1]);
  assert.deepEqual(detected, item.scripts, item.id + ' / ' + text);
  for (const choices of item.anchors ?? []) {
    assert.ok(choices.some(anchor => normalized.includes(anchor.normalize('NFKC').toLowerCase())),
      item.id + ' / ' + choices.join(' или ') + ' / ' + text);
  }
}

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  server = await launch(build, join(directory, 'profile'), '0', undefined, environment);
  async function api(path, body) {
    const response = await fetch(server.url + '/api/' + path, body && {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const data = await response.json();
    assert.equal(response.status, 200, JSON.stringify(data));
    return data;
  }
  async function upload(path, headers, body) {
    const response = await fetch(server.url + '/api/' + path, { method: 'POST', headers, body });
    const data = await response.json();
    assert.equal(response.status, 200, JSON.stringify(data));
    return data;
  }

  const route = 'sensei-conversation';
  const streamRoute = route + '/stream';
  const initial = await api(route + '?mode=free');
  assert.equal(initial.voice.transcription, true);
  const binding = { profileId: initial.profileId, version: initial.scene.version, language: 'mixed' };
  const state = await api(route, { profileId: binding.profileId, version: binding.version,
    action: 'start', requestId: randomUUID(), previousId: null });
  const baseline = await api('progress/export');
  const scope = { ...binding, sessionId: state.session.id, stepId: state.step.id };
  const headers = { 'X-Nihongo-Profile-Id': scope.profileId, 'X-Nihongo-Version': scope.version,
    'X-Nihongo-Session-Id': scope.sessionId, 'X-Nihongo-Step-Id': scope.stepId, 'X-Nihongo-Voice-Language': scope.language };

  async function fromStream(pcm) {
    const streamId = randomUUID();
    const session = { ...scope, streamId };
    const started = await api(streamRoute, { ...session, action: 'start' });
    assert.equal(started.stream.status, 'listening');
    let sequence = 0;
    for (let offset = 0; offset < pcm.length; offset += 13214) {
      const part = await upload(streamRoute + '/chunk', {
        ...headers, 'Content-Type': 'audio/pcm', 'X-Nihongo-Voice-Stream': streamId,
        'X-Nihongo-Chunk-Sequence': String(sequence++),
      }, pcm.subarray(offset, offset + 13214));
      assert.equal(Object.hasOwn(part.stream, 'observation'), false);
    }
    let result = await api(streamRoute, { ...session, sequence, action: 'finish' });
    const deadline = Date.now() + 90000;
    while (result.stream.status === 'finishing' && Date.now() < deadline) {
      assert.equal(Object.hasOwn(result.stream, 'observation'), false);
      await setTimeout(250);
      result = await api(streamRoute, { ...session, action: 'status' });
    }
    assert.equal(result.stream.status, 'done', JSON.stringify(result.stream));
    assert.equal(result.stream.id, streamId);
    assert.deepEqual((await api(streamRoute, { ...session, action: 'cancel' })).stream, null);
    return result.stream;
  }

  for (const item of cases) {
    assert.match(item.id, /^[a-z0-9][a-z0-9-]*$/u);
    assert.equal(basename(item.file), item.file);
    assert.match(item.file, /\.wav$/iu);
    assert.ok(Array.isArray(item.scripts) && item.scripts.length >= 1 && item.scripts.length <= 3 &&
      item.scripts.every(language => language === 'ja' || language === 'ru'), item.id);
    const wave = await readFile(join(dirname(manifestFile), item.file));
    const pcm = readPcmWave(wave);
    assert.ok(pcm?.length > 0 && pcm.length <= 640000, item.id + ' / нужен моно PCM16 16 кГц до 20 секунд');
    const started = performance.now();
    const file = await upload(route + '/transcribe', { ...headers, 'Content-Type': 'audio/wav' }, wave);
    assert.equal(file.language, 'mixed');
    assert.equal(file.stepId, scope.stepId);
    assertTranscript(file.text, item);
    console.log(item.id + ' WAV: ' + Math.round(performance.now() - started) + ' мс');
    if (item.stream === true) {
      const streamStarted = performance.now();
      const stream = await fromStream(pcm);
      assertTranscript(stream.text, item);
      assert.deepEqual(stream.observation, file.observation, item.id);
      console.log(item.id + ' PCM: ' + Math.round(performance.now() - streamStarted) + ' мс');
    }
  }
  assert.deepEqual(await api('progress/export'), baseline);
} finally {
  await server?.stop();
  await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
