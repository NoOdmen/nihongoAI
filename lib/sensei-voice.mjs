import { spawn } from 'node:child_process';
import { accessSync, constants, realpathSync, statSync } from 'node:fs';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { pcmSampleRate as sampleRate, pcmSampleWidth as sampleWidth, readPcmWave, writePcmWave } from './lesson-audio.mjs';
import { onlyLatinLetters, recognizeSenseiLanguage, senseiRecognitionLanguages } from './sensei-voice-language.mjs';
import { measureSpeechRecording } from './speech-observations.mjs';

export const voiceLimits = Object.freeze({ maximumBytes: 2 * 1024 * 1024, maximumSeconds: 20 });
export const phoneticLimits = Object.freeze({ maximumBytes: voiceLimits.maximumBytes, maximumSeconds: 8 });

const demuxers = new Map([
  ['audio/webm', 'matroska'],
  ['audio/ogg', 'ogg'],
  ['audio/mp4', 'mov'],
  ['audio/wav', 'wav'],
]);
const waveAliases = new Set(['audio/x-wav', 'audio/wave', 'audio/vnd.wave']);
const transcriptSizeLimit = 8192;
const decodeTimeoutMs = 10000;
const transcribeTimeoutMs = 45000;
export const mixedTranscribeTimeoutMs = 70000;
const noVoice = 'Не удалось различить речь. Попробуйте ещё раз или ответьте текстом.';
const unavailable = 'Локальное распознавание сейчас недоступно.';

export class VoiceError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'VoiceError';
    this.status = status;
  }
}

export function voiceMediaType(contentType) {
  if (typeof contentType !== 'string' || contentType.length > 255 || /[\r\n]/u.test(contentType)) return null;
  const type = contentType.split(';', 1)[0].trim().toLowerCase();
  return waveAliases.has(type) ? 'audio/wav' : demuxers.has(type) ? type : null;
}

function localFile(value, access) {
  const isLocalAbsolute = path => isAbsolute(path) &&
    (process.platform !== 'win32' || /^[a-z]:[\\/]/iu.test(path));
  if (typeof value !== 'string' || !isLocalAbsolute(value) || value.includes('\0')) return null;
  try {
    const path = realpathSync(value);
    if (!isLocalAbsolute(path) || !statSync(path).isFile()) return null;
    accessSync(path, access);
    return path;
  } catch {
    return null;
  }
}

function cancelled() {
  return new VoiceError(499, 'Распознавание отменено.');
}

function checkCancellation(signal) {
  if (signal?.aborted) throw cancelled();
}

function runProcess(command, args, { cwd, signal, timeoutMs }) {
  checkCancellation(signal);
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, windowsHide: true, stdio: 'ignore' });
    let failure;

    function stop(error) {
      if (failure) return;
      failure = error;
      child.kill('SIGKILL');
    }

    const onAbort = () => stop(cancelled());
    const timer = setTimeout(() => stop(new VoiceError(504, 'Локальное распознавание заняло слишком много времени.')), timeoutMs);

    child.once('error', error => { failure ??= error; });
    child.once('close', code => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      if (failure) reject(failure);
      else if (code === 0) resolve();
      else reject(new Error('Локальный процесс завершился с ошибкой.'));
    });
    signal?.addEventListener('abort', onAbort, { once: true });
    if (signal?.aborted) onAbort();
  });
}

async function runStage(execute, command, args, options, status, message) {
  checkCancellation(options.signal);
  try {
    await execute(command, args, options);
  } catch (error) {
    checkCancellation(options.signal);
    if (error instanceof VoiceError) throw error;
    if (['ENOENT', 'EACCES', 'EPERM'].includes(error?.code)) throw new VoiceError(503, unavailable);
    throw new VoiceError(status, message);
  }
  checkCancellation(options.signal);
}

async function readBounded(path, maximumBytes, oversized) {
  const info = await stat(path);
  if (!info.isFile() || info.size > maximumBytes) throw oversized;
  return readFile(path);
}

function measurableAudio(samples) {
  const frameSamples = sampleRate / 50;
  const frameBytes = frameSamples * sampleWidth;
  let audibleFrames = 0;
  // Measure variation rather than DC offset, and ignore isolated clicks.
  for (let start = 0; start + frameBytes <= samples.length; start += frameBytes) {
    let sum = 0;
    let squares = 0;
    for (let offset = start; offset < start + frameBytes; offset += sampleWidth) {
      const sample = samples.readInt16LE(offset);
      sum += sample;
      squares += sample * sample;
    }
    if (squares / frameSamples - (sum / frameSamples) ** 2 >= 100 ** 2) {
      audibleFrames += 1;
      if (audibleFrames >= 3) return true;
    }
  }
  return false;
}

function clippedAudio(samples) {
  let active = 0;
  let clipped = 0;
  for (let offset = 0; offset < samples.length; offset += sampleWidth) {
    const amplitude = Math.abs(samples.readInt16LE(offset));
    if (amplitude >= 100) active += 1;
    if (amplitude >= 32760) clipped += 1;
  }
  return clipped >= sampleRate / 200 && clipped / active >= 0.05;
}

function transcriptText(bytes) {
  let decoded;
  try {
    decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new VoiceError(422, noVoice);
  }
  const text = decoded.split(/\r?\n/u).map(line => line.trim())
    .filter(line => !/^(?:\s*(?:\[[^\]]+\]|\([^)]*\)|（[^）]*）|<[^>]*>))+\s*$/u.test(line))
    .join(' ').replace(/\s+/gu, ' ').trim();
  if (!/[\p{Letter}\p{Number}]/u.test(text) || /[\x00-\x1f\x7f]/u.test(text)) throw new VoiceError(422, noVoice);
  if (text.length > 240) throw new VoiceError(422, 'Распознанный текст слишком длинный. Запишите короткую реплику.');
  return text;
}

export function createSenseiVoice(env = process.env, { execute = runProcess, tempRoot = tmpdir() } = {}) {
  const ffmpeg = localFile(env.NIHONGO_VOICE_FFMPEG, constants.X_OK);
  const whisper = localFile(env.NIHONGO_VOICE_WHISPER, constants.X_OK);
  const model = localFile(env.NIHONGO_VOICE_MODEL, constants.R_OK);
  const enabled = Boolean(ffmpeg && whisper && model);
  const analysis = Boolean(ffmpeg);
  let busy = false;

  async function withVoiceJob(signal, available, use) {
    checkCancellation(signal);
    if (!available) throw new VoiceError(503, unavailable);
    if (busy) throw new VoiceError(429, 'Распознавание уже идёт. Попробуйте через несколько секунд.');
    busy = true;
    let cwd;
    try {
      cwd = await mkdtemp(join(tempRoot, 'nihongo-sensei-voice-'));
      checkCancellation(signal);
      return await use(cwd);
    } catch (error) {
      checkCancellation(signal);
      if (error instanceof VoiceError) throw error;
      throw new VoiceError(503, unavailable);
    } finally {
      try {
        if (cwd) await rm(cwd, { force: true, recursive: true, maxRetries: 5, retryDelay: 100 });
      } catch {
        throw new VoiceError(503, unavailable);
      } finally {
        busy = false;
      }
    }
  }

  async function withRecording(buffer, mediaType, { signal, forAssessment, limits, available }, consume) {
    checkCancellation(signal);
    if (!available) throw new VoiceError(503, unavailable);
    const demuxer = demuxers.get(voiceMediaType(mediaType));
    if (!demuxer) throw new VoiceError(415, 'Этот формат аудиозаписи не поддерживается.');
    if (!Buffer.isBuffer(buffer) || !buffer.length) throw new VoiceError(400, 'Аудиозапись пуста.');
    if (buffer.length > limits.maximumBytes) throw new VoiceError(413, 'Аудиозапись занимает больше 2 МиБ.');
    return withVoiceJob(signal, available, async cwd => {
      const input = join(cwd, 'input.audio');
      const wave = join(cwd, 'normalized.wav');
      const maximumSamples = limits.maximumSeconds * sampleRate;
      const waveSizeLimit = maximumSamples * sampleWidth + 64 * 1024;
      const recordingTooLong = 'Запишите не больше ' + limits.maximumSeconds + ' секунд.';
      await writeFile(input, buffer, { mode: 0o600, signal });
      await runStage(execute, ffmpeg, [
        '-hide_banner', '-loglevel', 'error', '-nostdin', '-xerror', '-max_alloc', '67108864',
        '-filter_threads', '1', '-threads', '1', '-protocol_whitelist', 'file,pipe',
        '-probesize', String(limits.maximumBytes), '-analyzeduration', '2000000',
        '-f', demuxer, ...(demuxer === 'mov' ? ['-enable_drefs', '0', '-use_absolute_path', '0'] : []), '-i', input,
        '-map', '0:a:0', '-vn', '-sn', '-dn', '-map_metadata', '-1', '-map_chapters', '-1',
        '-ar', String(sampleRate), '-ac', '1', '-c:a', 'pcm_s16le',
        '-t', String(limits.maximumSeconds + 0.25), '-fs', String(waveSizeLimit), '-f', 'wav', wave,
      ], { cwd, signal, timeoutMs: decodeTimeoutMs }, 422, 'Аудиозапись не удалось прочитать.');
      const samples = readPcmWave(await readBounded(wave, waveSizeLimit, new VoiceError(413, recordingTooLong)));
      if (!samples) throw new VoiceError(422, 'Аудиозапись не удалось прочитать.');
      if (samples.length > maximumSamples * sampleWidth) throw new VoiceError(413, recordingTooLong);
      if (!measurableAudio(samples)) throw new VoiceError(422, limits === phoneticLimits
        ? 'Не удалось различить речь. Сделайте запись ещё раз.' : noVoice);
      if (forAssessment && clippedAudio(samples)) {
        throw new VoiceError(422, 'Звук перегружен. Уменьшите громкость записи или отодвиньте микрофон и повторите.');
      }

      checkCancellation(signal);
      return await consume({ samples, cwd, wave });
    });
  }

  async function recognizeWave(cwd, wave, { signal, context, final, language, attempt, timeoutMs }) {
    const transcript = join(cwd, 'transcript-' + attempt);
    await runStage(execute, whisper, [
      '-m', model, '-f', wave, '-l', language, '-nt', '-otxt', '-of', transcript,
      '-ng', '-t', '2', '-p', '1', '-d', String(voiceLimits.maximumSeconds * 1000), '-sns', '-nf',
      ...(final ? [] : ['-bs', '1', '-bo', '1']),
      ...(context ? ['-ac', String(context)] : []),
    ], { cwd, signal, timeoutMs }, 503, unavailable);
    const result = await readBounded(transcript + '.txt', transcriptSizeLimit,
      new VoiceError(422, 'Распознанный текст слишком длинный. Запишите короткую реплику.'));
    checkCancellation(signal);
    return transcriptText(result);
  }

  function validateLanguage(language) {
    if (!senseiRecognitionLanguages.includes(language)) throw new VoiceError(400, 'Выберите язык распознавания.');
  }

  async function recognize(cwd, wave, pcm, { signal, language, final }) {
    const deadline = performance.now() + (language === 'mixed' && final ? mixedTranscribeTimeoutMs : transcribeTimeoutMs);
    let attempt = 0;
    const text = await recognizeSenseiLanguage({ language, final, pcm, signal, async decode(serialLanguage, clip, options) {
      checkCancellation(options?.signal ?? signal);
      attempt += 1;
      const input = clip === pcm ? wave : join(cwd, 'part-' + attempt + '.wav');
      if (clip !== pcm) await writeFile(input, writePcmWave(clip), { mode: 0o600, signal: options?.signal ?? signal });
      const timeoutMs = Math.ceil(deadline - performance.now());
      if (timeoutMs <= 0) throw new VoiceError(504, 'Локальное распознавание заняло слишком много времени.');
      // The Whisper encoder uses 50 positions per second. Keep an extra second for each bounded pass.
      const seconds = clip.length / (sampleRate * sampleWidth);
      const context = !final || language === 'mixed' ? Math.max(192, Math.ceil((seconds + 1) * 50 / 64) * 64) : undefined;
      return recognizeWave(cwd, input, { signal: options?.signal ?? signal, attempt, language: serialLanguage,
        context, final, timeoutMs });
    } });
    if (language === 'mixed' && onlyLatinLetters(text) && text.split(/\s+/u).filter(word => /\p{Letter}/u.test(word)).length > 1) {
      throw new VoiceError(422, noVoice);
    }
    return text;
  }

  async function transcribe(buffer, mediaType, { signal, forAssessment = false, language = 'ja', observe = false } = {}) {
    validateLanguage(language);
    return withRecording(buffer, mediaType, { signal, forAssessment, limits: voiceLimits, available: enabled }, async ({ cwd, wave, samples }) => {
      const text = await recognize(cwd, wave, samples, { signal, language, final: true });
      if (!observe) return text;
      checkCancellation(signal);
      return { text, observation: measureSpeechRecording(samples) };
    });
  }

  async function transcribePcm(samples, { signal, final = true, language = 'ja' } = {}) {
    checkCancellation(signal);
    validateLanguage(language);
    if (!enabled) throw new VoiceError(503, unavailable);
    if (!Buffer.isBuffer(samples) || !samples.length || samples.length % sampleWidth !== 0) {
      throw new VoiceError(400, 'Некорректный звук потока.');
    }
    if (samples.length > voiceLimits.maximumSeconds * sampleRate * sampleWidth) {
      throw new VoiceError(413, 'Запишите не больше ' + voiceLimits.maximumSeconds + ' секунд.');
    }
    if (!measurableAudio(samples)) throw new VoiceError(422, noVoice);
    return withVoiceJob(signal, enabled, async cwd => {
      const path = join(cwd, 'normalized.wav');
      await writeFile(path, writePcmWave(samples), { mode: 0o600, signal });
      return recognize(cwd, path, samples, { signal, language, final });
    });
  }

  function inspectPronunciation(buffer, mediaType, inspect, { signal } = {}) {
    return withRecording(buffer, mediaType, { signal, forAssessment: true, limits: phoneticLimits, available: analysis },
      ({ samples }) => inspect(samples));
  }

  return { enabled, analysis, transcribe, transcribePcm, inspectPronunciation };
}
