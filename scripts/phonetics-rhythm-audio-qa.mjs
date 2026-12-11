import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { writePcmWave } from '../lib/lesson-audio.mjs';
import { launch } from './qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const ffmpeg = process.env.NIHONGO_VOICE_FFMPEG;
assert.ok(ffmpeg, 'Укажите путь к FFmpeg в NIHONGO_VOICE_FFMPEG.');
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-phonetics-rhythm-'));
const build = join(workspace, 'release');
let server;

function ffmpegAudio(input, format, encoding) {
  const source = Buffer.isBuffer(input) ? 'pipe:0' : input;
  return execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-i', source, '-vn',
    '-ar', '16000', '-ac', '1', ...encoding, '-f', format, 'pipe:1'],
  { input: Buffer.isBuffer(input) ? input : undefined, windowsHide: true });
}

function changedRecording(file) {
  return ffmpegAudio(file, 's16le', [
    '-af', 'asetrate=18400,aresample=16000,atempo=0.76', '-c:a', 'pcm_s16le',
  ]);
}

function asOpus(samples) {
  return ffmpegAudio(writePcmWave(samples), 'ogg', ['-c:a', 'libopus', '-b:a', '32k']);
}

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  const assets = join(build, 'public', 'audio');
  const source = join(assets, 'phonetics-chocolate-question.wav');
  const otherSource = join(assets, 'phonetics-baseball-question.wav');
  const phrase = changedRecording(source);
  const pause = 385;
  const mid = Math.floor(phrase.length / 4) * 2;
  const paused = Buffer.concat([Buffer.alloc(270 * 32), phrase.subarray(0, mid),
    Buffer.alloc(pause * 32), phrase.subarray(mid), Buffer.alloc(370 * 32)]);
  const [cleanClip, pausedClip, unrelatedClip] = [phrase, paused, changedRecording(otherSource)].map(asOpus);

  server = await launch(build, join(workspace, 'profile'), '0', undefined, { NIHONGO_VOICE_FFMPEG: ffmpeg });
  async function get(path) {
    const response = await fetch(server.url + '/api/' + path);
    assert.equal(response.status, 200);
    return response.json();
  }
  const initial = await get('progress/export');
  const catalog = await get('phonetics');
  assert.equal(catalog.voice.analysis, true);
  const exercise = catalog.pitchExercises.find(item => item.id === 'everyday-intonation');
  const [word] = exercise.words;
  assert.equal(word.audio.url, '/audio/phonetics-chocolate-question.wav');

  async function compare(audio, contentType = 'audio/ogg') {
    const response = await fetch(server.url + '/api/phonetics/compare', {
      method: 'POST',
      headers: {
        'Content-Type': contentType, 'X-Nihongo-Profile-Id': catalog.profileId, 'X-Nihongo-Version': catalog.version,
        'X-Nihongo-Pair-Id': exercise.id, 'X-Nihongo-Word-Id': word.id,
      },
      body: audio,
    });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return { status: response.status, result: await response.json() };
  }

  const baselineClip = await compare(cleanClip);
  assert.equal(baselineClip.status, 200);
  assert.ok(baselineClip.result.rhythm, JSON.stringify(baselineClip.result));
  const measured = await compare(pausedClip);
  assert.equal(measured.status, 200, JSON.stringify(measured.result));
  const { rhythm } = measured.result;
  assert.ok(rhythm, JSON.stringify(measured.result));
  assert.equal(measured.result.profileId, catalog.profileId);
  assert.equal(measured.result.targetId, word.id);
  assert.ok(rhythm.recorded.pauseCount > rhythm.reference.pauseCount, JSON.stringify(rhythm));
  assert.ok(rhythm.recorded.pauseMs >= pause - 30, JSON.stringify(rhythm));
  assert.ok(rhythm.recorded.durationMs < paused.length / 32 - 600, JSON.stringify(rhythm));
  assert.ok(rhythm.relativePace > 0.7 && rhythm.relativePace < 1, JSON.stringify(rhythm));
  const relativeChange = Math.abs(rhythm.relativePace - baselineClip.result.rhythm.relativePace);
  assert.ok(relativeChange <= 0.05, JSON.stringify([baselineClip.result.rhythm, rhythm]));

  const echo = await compare(await readFile(source), 'audio/wav');
  assert.deepEqual(echo, { status: 200, result: { profileId: catalog.profileId,
    targetId: word.id, status: 'unclear', reason: 'reference-echo' } });

  const unrelated = await compare(unrelatedClip);
  assert.equal(unrelated.status, 200);
  assert.equal(unrelated.result.status, 'unclear', JSON.stringify(unrelated.result));
  assert.equal(Object.hasOwn(unrelated.result, 'rhythm'), false);

  const quiet = await compare(writePcmWave(Buffer.alloc(16000)), 'audio/wav');
  assert.equal(quiet.status, 422);
  assert.equal(Object.hasOwn(quiet.result, 'rhythm'), false);
  assert.deepEqual(await get('progress/export'), initial);

  console.log('Реальный FFmpeg и HTTP проверили темп, паузу в Opus, исключение тишины по краям, эхо и неизменный прогресс.');
} finally {
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
