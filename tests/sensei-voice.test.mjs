import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import test from 'node:test';
import { createSenseiVoice, phoneticLimits, VoiceError, voiceLimits, voiceMediaType } from '../lib/sensei-voice.mjs';
import { readPcmWave } from '../lib/lesson-audio.mjs';

const phrase = '紅茶をください。';
const sampleRate = 16000;
const argument = (args, name) => args[args.indexOf(name) + 1];
const hasStatus = status => error => error instanceof VoiceError && error.status === status;

function wave(seconds, sample = index => index % 20 < 10 ? -950 : 950) {
  const count = Math.floor(seconds * sampleRate);
  const result = Buffer.alloc(44 + count * 2);
  result.write('RIFF', 0);
  result.writeUInt32LE(result.length - 8, 4);
  result.write('WAVEfmt ', 8);
  result.writeUInt32LE(16, 16);
  result.writeUInt16LE(1, 20);
  result.writeUInt16LE(1, 22);
  result.writeUInt32LE(sampleRate, 24);
  result.writeUInt32LE(sampleRate * 2, 28);
  result.writeUInt16LE(2, 32);
  result.writeUInt16LE(16, 34);
  result.write('data', 36);
  result.writeUInt32LE(count * 2, 40);
  for (let index = 0; index < count; index++) result.writeInt16LE(sample(index), 44 + index * 2);
  return result;
}

async function fixture(t) {
  const tempRoot = await mkdtemp(join(tmpdir(), 'nihongo-voice-qa-'));
  t.after(() => rm(tempRoot, { recursive: true, force: true, maxRetries: 3 }));
  const env = {
    NIHONGO_VOICE_FFMPEG: join(tempRoot, 'ffmpeg stub.exe'),
    NIHONGO_VOICE_WHISPER: join(tempRoot, 'whisper stub.exe'),
    NIHONGO_VOICE_MODEL: join(tempRoot, 'stub model.bin'),
  };
  await Promise.all(Object.values(env).map(path => writeFile(path, 'fixture', { mode: 0o700 })));
  const assertClean = async () => assert.deepEqual((await readdir(tempRoot)).sort(), Object.values(env).map(path => basename(path)).sort());
  return { env, tempRoot, assertClean };
}

test('записи поддерживаемых контейнеров приводятся к каноническому MIME и неполная настройка оставляет текст', async t => {
  const { env, tempRoot } = await fixture(t);
  assert.equal(voiceMediaType(' Audio/WebM;codecs=opus '), 'audio/webm');
  assert.equal(voiceMediaType('audio/ogg; codecs=opus'), 'audio/ogg');
  assert.equal(voiceMediaType('audio/mp4;codecs="mp4a.40.2"'), 'audio/mp4');
  assert.equal(voiceMediaType('audio/x-wav'), 'audio/wav');
  for (const invalid of ['video/mp4', 'text/plain', 'audio/mp3', 'audio/wav\r\nx-header: value', null]) {
    assert.equal(voiceMediaType(invalid), null);
  }
  for (const settings of [
    {}, { ...env, NIHONGO_VOICE_MODEL: '' }, { ...env, NIHONGO_VOICE_WHISPER: 'whisper-cli' },
    { ...env, NIHONGO_VOICE_FFMPEG: tempRoot }, { ...env, NIHONGO_VOICE_MODEL: join(tempRoot, 'missing.bin') },
  ]) {
    const voice = createSenseiVoice(settings, { execute: () => assert.fail('В текстовом режиме процесс не запускается.') });
    assert.equal(voice.enabled, false);
    await assert.rejects(voice.transcribe(wave(0.2), 'audio/wav'), hasStatus(503));
  }
});

test('конвейер ограничивает контейнеры, преобразует звук в моно WAV и возвращает только японскую расшифровку', async t => {
  const { env, tempRoot, assertClean } = await fixture(t);
  const piece = wave(0.2);
  const executions = [];
  const voice = createSenseiVoice(env, { tempRoot, execute: async (command, args, { cwd, timeoutMs }) => {
    executions.push({ command, args, cwd, timeoutMs });
    if (command === env.NIHONGO_VOICE_FFMPEG) {
      assert.deepEqual(await readFile(argument(args, '-i')), piece);
      assert.equal(argument(args, '-protocol_whitelist'), 'file,pipe');
      assert.equal(argument(args, '-c:a'), 'pcm_s16le');
      assert.equal(argument(args, '-ar'), '16000');
      assert.equal(argument(args, '-ac'), '1');
      assert.ok(Number(argument(args, '-t')) > voiceLimits.maximumSeconds);
      assert.ok(timeoutMs <= 10000);
      await writeFile(args.at(-1), piece);
    } else {
      assert.equal(command, env.NIHONGO_VOICE_WHISPER);
      assert.equal(argument(args, '-m'), env.NIHONGO_VOICE_MODEL);
      assert.equal(argument(args, '-l'), 'ja');
      assert.equal(argument(args, '-d'), '20000');
      assert.ok(args.includes('-nt') && args.includes('-otxt') && args.includes('-ng'));
      assert.ok(!args.includes('--prompt'));
      assert.ok(timeoutMs <= 45000);
      assert.deepEqual(await readFile(argument(args, '-f')), piece);
      await writeFile(argument(args, '-of') + '.txt', ' [BLANK_AUDIO]\r\n ' + phrase + '\r\n');
    }
  } });
  assert.equal(voice.enabled, true);

  for (const [mime, demuxer] of [['audio/wav', 'wav'], ['audio/webm', 'matroska'], ['audio/ogg', 'ogg'], ['audio/mp4', 'mov']]) {
    assert.equal(await voice.transcribe(piece, mime), phrase);
    const [decode, recognize] = executions.splice(0, 2);
    assert.equal(argument(decode.args, '-f'), demuxer);
    assert.equal(decode.cwd, recognize.cwd);
    if (mime === 'audio/mp4') {
      assert.equal(argument(decode.args, '-enable_drefs'), '0');
      assert.equal(argument(decode.args, '-use_absolute_path'), '0');
    }
    await assertClean();
  }
});

test('Поток распознаёт проверенный PCM без FFmpeg и освобождает временный WAV', async t => {
  const { env, tempRoot, assertClean } = await fixture(t);
  const piece = wave(0.35);
  const pcm = readPcmWave(piece);
  const runs = [];
  const voice = createSenseiVoice(env, { tempRoot, execute: async (command, args) => {
    assert.equal(command, env.NIHONGO_VOICE_WHISPER);
    assert.deepEqual(await readFile(argument(args, '-f')), piece);
    runs.push(args);
    await writeFile(argument(args, '-of') + '.txt', phrase);
  } });

  await assert.rejects(voice.transcribePcm(Buffer.alloc(1)), hasStatus(400));
  await assert.rejects(voice.transcribePcm(Buffer.alloc(20 * sampleRate * 2 + 2)), hasStatus(413));
  await assert.rejects(voice.transcribePcm(Buffer.alloc(sampleRate * 2)), hasStatus(422));
  assert.deepEqual(runs, []);
  assert.equal(await voice.transcribePcm(pcm, { final: false }), phrase);
  assert.equal(await voice.transcribePcm(pcm), phrase);
  assert.equal(argument(runs[0], '-bs'), '1');
  assert.equal(argument(runs[0], '-bo'), '1');
  assert.equal(argument(runs[0], '-ac'), '192');
  assert.equal(runs[1].includes('-bs'), false);
  assert.equal(runs[1].includes('-ac'), false);
  await assertClean();
});

test('Whisper получает выбранный язык и короткий контекст для смешанной записи', async t => {
  const { env, tempRoot, assertClean } = await fixture(t);
  const pcm = readPcmWave(wave(0.35));
  const runs = [];
  const voice = createSenseiVoice(env, { tempRoot, execute: async (command, args, { timeoutMs }) => {
    assert.equal(command, env.NIHONGO_VOICE_WHISPER);
    runs.push({ args, timeoutMs });
    await writeFile(argument(args, '-of') + '.txt', 'Повторите. 紅茶');
  } });

  await assert.rejects(voice.transcribePcm(pcm, { language: 'en' }), hasStatus(400));
  await voice.transcribePcm(pcm, { language: 'ru' });
  await voice.transcribePcm(pcm, { language: 'mixed', final: false });
  await voice.transcribePcm(pcm, { language: 'mixed' });

  assert.deepEqual(runs.map(({ args }) => argument(args, '-l')), ['ru', 'auto', 'auto']);
  assert.equal(runs[0].args.includes('-ac'), false);
  assert.equal(argument(runs[1].args, '-bs'), '1');
  assert.equal(runs[2].args.includes('-bs'), false);
  assert.equal(argument(runs[2].args, '-ac'), '192');
  assert.ok(runs[0].timeoutMs <= 45000 && runs[1].timeoutMs <= 45000);
  assert.ok(runs[2].timeoutMs > 45000 && runs[2].timeoutMs <= 70000);
  await assertClean();
});

test('смешанный режим скрывает полностью латинскую фразу и сохраняет слова внутри русской и японской речи', async t => {
  const { env, tempRoot, assertClean } = await fixture(t);
  const piece = wave(0.35);
  const pcm = readPcmWave(piece);
  let decoded = 'What else we got? What else we got?';
  const voice = createSenseiVoice(env, { tempRoot, execute: async (command, args) => {
    if (command === env.NIHONGO_VOICE_FFMPEG) await writeFile(args.at(-1), piece);
    else await writeFile(argument(args, '-of') + '.txt', decoded);
  } });

  await assert.rejects(voice.transcribe(piece, 'audio/wav', { language: 'mixed' }), hasStatus(422));
  await assert.rejects(voice.transcribePcm(pcm, { language: 'mixed' }), hasStatus(422));
  await assert.rejects(voice.transcribePcm(pcm, { language: 'mixed', final: false }), hasStatus(422));
  for (const phrase of ['Есть Wi-Fi?', 'JRの駅です。', 'Wi-Fi', '16:00', 'はい。', 'Да.']) {
    decoded = phrase;
    assert.equal(await voice.transcribePcm(pcm, { language: 'mixed' }), phrase);
  }
  await assertClean();
});

test('границы размера и длительности, тишина, пустой и слишком длинный текст обрабатываются без утечки', async t => {
  const { env, tempRoot, assertClean } = await fixture(t);
  let decoded = wave(0.2);
  let transcript = phrase;
  const phases = [];
  const voice = createSenseiVoice(env, { tempRoot, execute: async (command, args) => {
    if (command === env.NIHONGO_VOICE_FFMPEG) {
      phases.push('decode');
      await writeFile(args.at(-1), decoded);
    } else {
      phases.push('recognize');
      await writeFile(argument(args, '-of') + '.txt', transcript);
    }
  } });
  await assert.rejects(voice.transcribe(Buffer.alloc(voiceLimits.maximumBytes + 1), 'audio/wav'), hasStatus(413));
  await assert.rejects(voice.transcribe(Buffer.alloc(0), 'audio/wav'), hasStatus(400));
  await assert.rejects(voice.transcribe(decoded, 'application/octet-stream'), hasStatus(415));
  assert.deepEqual(phases, []);

  const input = decoded;
  for (const [result, status] of [
    [wave(20.1), 413], [wave(0.2, () => 0), 422], [wave(0.2, () => 500), 422],
    [wave(0.2, index => index === 600 ? 32000 : 0), 422], [Buffer.from('invalid WAV'), 422],
  ]) {
    decoded = result;
    await assert.rejects(voice.transcribe(input, 'audio/wav'), hasStatus(status));
    assert.deepEqual(phases.splice(0), ['decode']);
    await assertClean();
  }
  decoded = wave(20);
  assert.equal(await voice.transcribe(Buffer.alloc(voiceLimits.maximumBytes), 'audio/wav'), phrase);
  assert.deepEqual(phases.splice(0), ['decode', 'recognize']);
  decoded = wave(0.2, index => index % 20 < 10 ? -32768 : 32767);
  await assert.rejects(voice.transcribe(input, 'audio/wav', { forAssessment: true }),
    error => hasStatus(422)(error) && /перегружен/u.test(error.message));
  assert.deepEqual(phases.splice(0), ['decode']);
  await assertClean();
  assert.equal(await voice.transcribe(input, 'audio/wav'), phrase);
  assert.deepEqual(phases.splice(0), ['decode', 'recognize']);
  decoded = input;

  for (const result of ['', '[BLANK_AUDIO]\n（無音）', '...', Buffer.from([255]), 'あ'.repeat(241), 'あ'.repeat(3000)]) {
    transcript = result;
    await assert.rejects(voice.transcribe(input, 'audio/wav'), hasStatus(422));
    assert.deepEqual(phases.splice(0), ['decode', 'recognize']);
    await assertClean();
  }
});

test('один сеанс на экземпляр, отмена и ошибки освобождают процесс и временный каталог', async t => {
  const { env, tempRoot, assertClean } = await fixture(t);
  const piece = wave(0.2);
  const entered = Promise.withResolvers();
  const controller = new AbortController();
  let fail = true;
  const voice = createSenseiVoice(env, { tempRoot, execute: async (command, args, { signal }) => {
    if (command === env.NIHONGO_VOICE_FFMPEG) {
      await writeFile(args.at(-1), piece);
    } else if (signal === controller.signal) {
      const interrupted = Promise.withResolvers();
      signal.addEventListener('abort', () => interrupted.reject(new Error('interrupted')), { once: true });
      entered.resolve();
      await interrupted.promise;
    } else if (fail) {
      throw new Error('Возможный приватный вывод программы');
    } else {
      await writeFile(argument(args, '-of') + '.txt', phrase);
    }
  } });

  const inFlight = voice.transcribe(piece, 'audio/wav', { signal: controller.signal });
  const cancellation = assert.rejects(inFlight, hasStatus(499));
  await entered.promise;
  await assert.rejects(voice.transcribe(piece, 'audio/wav'), hasStatus(429));
  controller.abort();
  await cancellation;
  await assert.rejects(voice.transcribe(piece, 'audio/wav', { signal: controller.signal }), hasStatus(499));
  await assertClean();

  await assert.rejects(voice.transcribe(piece, 'audio/wav'), error => hasStatus(503)(error) && !error.message.includes('приватный'));
  await assertClean();
  fail = false;
  assert.equal(await voice.transcribe(piece, 'audio/wav'), phrase);
  await assertClean();
});

test('Акустическое сравнение работает через FFmpeg без Whisper и применяет собственный предел', async t => {
  const { env, tempRoot, assertClean } = await fixture(t);
  const input = wave(0.3);
  let decoded = input;
  let inspected = 0;
  const voice = createSenseiVoice({ NIHONGO_VOICE_FFMPEG: env.NIHONGO_VOICE_FFMPEG }, { tempRoot,
    execute: async (command, args) => {
      assert.equal(command, env.NIHONGO_VOICE_FFMPEG);
      assert.ok(Number(argument(args, '-t')) > phoneticLimits.maximumSeconds);
      assert.ok(Number(argument(args, '-t')) < voiceLimits.maximumSeconds);
      await writeFile(args.at(-1), decoded);
    },
  });
  assert.equal(voice.enabled, false);
  assert.equal(voice.analysis, true);
  const inspect = samples => {
    inspected += 1;
    assert.deepEqual(samples, input.subarray(44));
    return { status: 'unclear', reason: 'ambiguous' };
  };
  assert.deepEqual(await voice.inspectPronunciation(input, 'audio/wav', inspect), { status: 'unclear', reason: 'ambiguous' });
  decoded = wave(phoneticLimits.maximumSeconds + 0.1);
  await assert.rejects(voice.inspectPronunciation(input, 'audio/wav', inspect), hasStatus(413));
  decoded = wave(0.3, () => 0);
  await assert.rejects(voice.inspectPronunciation(input, 'audio/wav', inspect), hasStatus(422));
  assert.equal(inspected, 1);
  await assertClean();
});
