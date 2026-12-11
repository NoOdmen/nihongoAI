import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { readPcmWave, writePcmWave } from '../lib/lesson-audio.mjs';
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
  const stationSource = join(assets, 'phonetics-sensei-station-place-east-exit.wav');
  const otherStationSource = join(assets, 'phonetics-sensei-station-place-station-front.wav');
  const stationClip = asOpus(changedRecording(stationSource));
  const otherStationClip = asOpus(changedRecording(otherStationSource));
  const cafeClip = asOpus(changedRecording(join(assets, 'phonetics-sensei-cafe-drink-iced-coffee.wav')));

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

  async function compare(audio, contentType = 'audio/ogg', selected = exercise, sample = word, playback) {
    const version = selected.kind === 'phrase-rhythm' ? catalog.rhythmVersion : catalog.version;
    const response = await fetch(server.url + '/api/phonetics/compare', {
      method: 'POST',
      headers: {
        'Content-Type': contentType, 'X-Nihongo-Profile-Id': catalog.profileId, 'X-Nihongo-Version': version,
        'X-Nihongo-Pair-Id': selected.id, 'X-Nihongo-Word-Id': sample.id,
        ...(playback ? { 'X-Nihongo-Playback': playback.mode, 'X-Nihongo-Speed': playback.speed } : {}),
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

  const phraseSpeeds = ['0.75', '1', '1.15'];
  const referenceRhythms = [];
  for (const speed of phraseSpeeds) {
    const compared = await compare(cleanClip, 'audio/ogg', exercise, word, { mode: 'simultaneous', speed });
    assert.equal(compared.status, 200);
    assert.equal(compared.result.direction, 'rise', JSON.stringify(compared.result));
    assert.deepEqual(compared.result.rhythm?.recorded, baselineClip.result.rhythm.recorded);
    referenceRhythms.push(compared.result.rhythm);
    if (speed === '0.75') {
      assert.deepEqual(await compare(cleanClip, 'audio/ogg', exercise, word, { mode: 'after', speed }), compared);
    }
  }
  for (let index = 1; index < referenceRhythms.length; index += 1) {
    assert.ok(referenceRhythms[index].reference.durationMs < referenceRhythms[index - 1].reference.durationMs);
    assert.ok(referenceRhythms[index].relativePace < referenceRhythms[index - 1].relativePace);
  }
  for (const phraseExercise of catalog.pitchExercises.filter(item => item.kind === 'phrase-intonation')) {
    const [selected] = phraseExercise.words;
    for (const candidate of phraseExercise.words) {
      for (const speed of phraseSpeeds) {
        const demo = await readFile(join(assets, candidate.playback[speed].url.split('/').at(-1)));
        const echoResult = await compare(demo, 'audio/wav', phraseExercise, selected, { mode: 'simultaneous', speed: '0.75' });
        assert.deepEqual(echoResult, { status: 200, result: { profileId: catalog.profileId,
          targetId: selected.id, status: 'unclear', reason: 'reference-echo' } }, candidate.id + ' / ' + speed);
      }
    }
  }
  const fast = readPcmWave(await readFile(join(assets, 'phonetics-small-fire-statement-fast.wav')));
  const delayedEcho = asOpus(Buffer.concat([Buffer.alloc(270 * 32), fast]));
  const opusReplay = await compare(delayedEcho, 'audio/ogg', exercise, word, { mode: 'after', speed: '1' });
  assert.deepEqual(opusReplay, { status: 200, result: { profileId: catalog.profileId,
    targetId: word.id, status: 'unclear', reason: 'reference-echo' } });

  const station = catalog.rhythmExercises.find(item => item.id === 'station-place');
  const eastExit = station.words.find(sample => sample.id === 'station-place-east-exit');
  const contextMeasure = await compare(stationClip, 'audio/ogg', station, eastExit);
  assert.equal(contextMeasure.status, 200);
  assert.equal(contextMeasure.result.status, 'measured', JSON.stringify(contextMeasure.result));
  assert.equal(contextMeasure.result.targetId, eastExit.id);
  assert.equal(contextMeasure.result.targetSurface, eastExit.surface);
  assert.equal(contextMeasure.result.kind, 'phrase-rhythm');
  assert.ok(contextMeasure.result.rhythm.relativePace > 0);
  assert.equal(Object.hasOwn(contextMeasure.result, 'direction'), false);
  const competing = await compare(otherStationClip, 'audio/ogg', station, eastExit);
  assert.equal(competing.status, 200);
  assert.equal(competing.result.status, 'unclear');
  assert.equal(Object.hasOwn(competing.result, 'rhythm'), false);
  const otherScene = await compare(cafeClip, 'audio/ogg', station, eastExit);
  assert.equal(otherScene.status, 200);
  assert.equal(otherScene.result.status, 'unclear');
  assert.equal(Object.hasOwn(otherScene.result, 'rhythm'), false);
  const otherEcho = await compare(await readFile(otherStationSource), 'audio/wav', station, eastExit);
  assert.equal(otherEcho.status, 200);
  assert.equal(otherEcho.result.reason, 'reference-echo');

  const cafe = catalog.rhythmExercises.find(item => item.id === 'cafe-drink');
  const icedCoffee = cafe.words.find(item => item.id === 'cafe-drink-iced-coffee');
  const dialogueCases = [
    { conversation: station, example: eastExit, audio: stationClip },
    { conversation: cafe, example: icedCoffee, audio: cafeClip },
  ];
  for (const { conversation, example, audio } of dialogueCases) {
    const measured = [];
    for (const speed of phraseSpeeds) {
      const sample = await compare(audio, 'audio/ogg', conversation, example, { mode: 'simultaneous', speed });
      assert.equal(sample.status, 200);
      assert.equal(sample.result.status, 'measured', [example.id, speed, JSON.stringify(sample.result)].join(' / '));
      assert.equal(sample.result.kind, 'phrase-rhythm');
      assert.equal(sample.result.targetId, example.id);
      assert.equal(Object.hasOwn(sample.result, 'direction'), false);
      measured.push(sample.result.rhythm);
      if (speed === '0.75') {
        assert.deepEqual(await compare(audio, 'audio/ogg', conversation, example, { mode: 'after', speed }), sample);
      }
    }
    assert.deepEqual(measured[0].recorded, measured[2].recorded);
    assert.ok(measured[0].reference.durationMs > measured[1].reference.durationMs);
    assert.ok(measured[1].reference.durationMs > measured[2].reference.durationMs);
    assert.ok(measured[0].relativePace > measured[2].relativePace);
  }
  for (const speed of phraseSpeeds) {
    const nearby = await compare(otherStationClip, 'audio/ogg', station, eastExit, { mode: 'simultaneous', speed });
    assert.equal(nearby.result.status, 'unclear', JSON.stringify(nearby.result));
  }
  for (const conversation of catalog.rhythmExercises) {
    for (const example of conversation.words) {
      for (const speed of phraseSpeeds) {
        const demo = await readFile(join(assets, example.playback[speed].url.split('/').at(-1)));
        const echoResult = await compare(demo, 'audio/wav', station, eastExit, { mode: 'simultaneous', speed: '0.75' });
        assert.deepEqual(echoResult, { status: 200, result: { profileId: catalog.profileId,
          targetId: eastExit.id, status: 'unclear', reason: 'reference-echo' } }, example.id + ' / ' + speed);
      }
    }
  }
  const alternate = cafe.words.find(item => item.id === 'cafe-drink-hot-tea');
  const dialogueReplay = readPcmWave(await readFile(join(assets, alternate.playback['1.15'].url.split('/').at(-1))));
  assert.deepEqual(await compare(asOpus(Buffer.concat([Buffer.alloc(270 * 32), dialogueReplay])),
    'audio/ogg', station, eastExit, { mode: 'after', speed: '1' }), { status: 200, result: {
    profileId: catalog.profileId, targetId: eastExit.id, status: 'unclear', reason: 'reference-echo',
  } });

  const timing = catalog.pairs.find(item => item.id === 't-length');
  const [short, long] = timing.words;
  for (const [file, selected] of [
    ['phonetics-otto.wav', short], ['phonetics-oto.wav', long], ['phonetics-otto-slow.wav', short],
  ]) {
    const recorded = await readFile(join(assets, file));
    const comparison = await compare(recorded, 'audio/wav', timing, selected);
    assert.deepEqual(comparison, { status: 200, result: { profileId: catalog.profileId,
      status: 'unclear', reason: 'reference-echo' } }, file);
  }
  assert.deepEqual(await get('progress/export'), initial);

  console.log('Реальный FFmpeg и HTTP проверили три темпа фраз кафе и встречи, паузы, эхо в WAV и Opus и неизменный прогресс.');
} finally {
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
