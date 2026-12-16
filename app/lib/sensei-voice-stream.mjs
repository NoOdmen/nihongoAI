import { createHash } from 'node:crypto';
import { pcmSampleRate, pcmSampleWidth } from './lesson-audio.mjs';
import { mixedTranscribeTimeoutMs, voiceLimits } from './sensei-voice.mjs';
import { senseiRecognitionLanguages } from './sensei-voice-language.mjs';
import { maximumSpeechFrames, speechFrameBytes as frameBytes, speechFrameFeatures, summarizeSpeechFrames } from './speech-observations.mjs';

const bytesPerSecond = pcmSampleRate * pcmSampleWidth;
export const voiceStreamChunkBytes = 16000;
const maximumAudioBytes = bytesPerSecond * voiceLimits.maximumSeconds;
const partialSpeechBytes = bytesPerSecond;
const minimumSpeechBytes = frameBytes * 5;
const pendingFrames = 8;
const maximumTombstones = 128;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const noSpeech = 'Речь не удалось распознать. Можно записать реплику заново или ввести её текстом.';
const unavailable = 'Локальное распознавание сейчас недоступно. Можно ввести реплику текстом.';
const timedOut = 'Распознавание заняло слишком много времени. Можно записать реплику заново или ввести её текстом.';
const busy = 'Локальное распознавание занято. Запишите реплику повторно через несколько секунд.';
const empty = Buffer.alloc(0);

export class VoiceStreamError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'VoiceStreamError';
    this.status = status;
  }
}

function sequenceNumber(sequence) {
  if (!Number.isSafeInteger(sequence) || sequence < 0) {
    throw new VoiceStreamError(400, 'Нужен порядковый номер аудиофрагмента.');
  }
}

function validKey(scope, id) {
  if (typeof scope !== 'string' || !scope.length || scope.length > 512 || scope.includes('\0') ||
      typeof id !== 'string' || !uuid.test(id)) {
    throw new VoiceStreamError(400, 'Некорректный идентификатор записи.');
  }
}

function state(stream) {
  const { id, status, nextSequence, partial, text, message, observation } = stream;
  return { id, status, nextSequence, partial, ...(text !== undefined ? { text } : {}),
    ...(message !== undefined ? { message } : {}), ...(observation ? { observation } : {}) };
}

function audible({ rms, roughness }, noiseFloor) {
  // Quiet voiced harmonics vary more smoothly than low-level broadband noise.
  const likelyNoise = rms < 500 && roughness >= 0.75;
  const threshold = Math.max(130, noiseFloor * (roughness < 0.55 ? 1.1 : 2.4));
  return !likelyNoise && rms >= threshold;
}

function emptyAudio(preservePauses) {
  const continuous = preservePauses ? { parts: [], end: 0 } : null;
  return { parts: [], pending: [], carry: empty, frames: [], continuous,
    bytes: 0, speechBytes: 0, started: false, consecutive: 0, noiseFloor: 0 };
}

function collectContinuousFrame(audio, part, wasStarted) {
  if (!audio.continuous || !audio.started) return;
  const { continuous } = audio;
  if (!wasStarted) {
    continuous.parts = audio.parts.slice();
    continuous.end = continuous.parts.length;
  } else if (continuous.parts.length < maximumAudioBytes / frameBytes) {
    continuous.parts.push(part.bytes);
    if (part.voiced) continuous.end = continuous.parts.length;
  } else if (part.voiced) {
    // Keep the existing compressed path when a resumed recording exceeds the decoder limit.
    audio.continuous = null;
  }
}

function collectFrame(audio, frame) {
  const features = speechFrameFeatures(frame);
  const voiced = audible(features, audio.noiseFloor);
  // Keep the original frame timeline for observations even where recognition discards quiet packets.
  if (audio.frames?.length === maximumSpeechFrames) audio.frames = null;
  audio.frames?.push(features);
  if (!voiced) {
    audio.noiseFloor = audio.noiseFloor * 0.96 + features.rms * 0.04;
    audio.consecutive = 0;
  } else {
    audio.consecutive += 1;
  }

  const part = { bytes: Buffer.from(frame), voiced };
  const wasStarted = audio.started;
  if (voiced && (audio.started || audio.consecutive >= 2)) {
    for (const packet of [...audio.pending, part]) {
      audio.parts.push(packet.bytes);
      audio.bytes += packet.bytes.length;
      if (packet.voiced) audio.speechBytes += packet.bytes.length;
    }
    audio.pending.length = 0;
    audio.started = true;
  } else {
    audio.pending.push(part);
    if (audio.pending.length > pendingFrames) audio.pending.shift();
  }
  collectContinuousFrame(audio, part, wasStarted);
}

function collectPacket(audio, pcm) {
  const continuous = audio.continuous && { ...audio.continuous, parts: audio.continuous.parts.slice() };
  const next = { ...audio, parts: audio.parts.slice(), pending: audio.pending.slice(),
    frames: audio.frames?.slice() ?? null, continuous };
  const joined = audio.carry.length ? Buffer.concat([audio.carry, pcm]) : pcm;
  let offset = 0;
  for (; offset + frameBytes <= joined.length; offset += frameBytes) {
    collectFrame(next, joined.subarray(offset, offset + frameBytes));
    if (next.bytes > maximumAudioBytes) {
      throw new VoiceStreamError(413, 'Достигнут предел записи в 20 секунд речи. Завершите текущую запись.');
    }
  }
  next.carry = Buffer.from(joined.subarray(offset));
  return next;
}

function retainedPcm(audio, final) {
  const voicedTail = final && audio.carry.length >= frameBytes / 4 && audible(speechFrameFeatures(audio.carry), audio.noiseFloor);
  if (final && audio.continuous) {
    // Mixed-language recognition uses internal pause lengths to choose where to split speech.
    const { parts, end } = audio.continuous;
    if (!voicedTail) return Buffer.concat(parts.slice(0, end));
    if (parts.length * frameBytes + audio.carry.length <= maximumAudioBytes) return Buffer.concat([...parts, audio.carry]);
  }
  const tail = voicedTail ? [...audio.pending.map(({ bytes }) => bytes), audio.carry] : [];
  const length = audio.bytes + tail.reduce((total, part) => total + part.length, 0);
  return length <= maximumAudioBytes ? Buffer.concat([...audio.parts, ...tail], length) : Buffer.concat(audio.parts, audio.bytes);
}

function transcript(value) {
  if (typeof value !== 'string' || !value.isWellFormed()) return '';
  const normalized = value.trim();
  return normalized.length <= 240 && /[\p{Letter}\p{Number}]/u.test(normalized) &&
    !/[\x00-\x1f\x7f]/u.test(normalized) ? normalized : '';
}

export function createSenseiVoiceStreams({
  transcribe, now = () => performance.now(), idleTtlMs = 60_000, terminalTtlMs = 60_000, maximumListeningMs = 300_000,
  workerTimeoutMs = 55_000, finishTimeoutMs = 65_000, partialDebounceMs = 800, maximumStreams = 16,
  mixedWorkerTimeoutMs = mixedTranscribeTimeoutMs + 5000, mixedFinishTimeoutMs = mixedWorkerTimeoutMs + 10000,
} = {}) {
  if (typeof transcribe !== 'function') throw new TypeError('Voice streams require a transcriber.');
  const streams = new Map();
  const retired = new Map();
  let timer;
  let worker;
  let closed = false;

  function retiredStream(scope, id) {
    return retired.has(scope + '\0' + id);
  }

  function rememberClosed(scope, id, time) {
    retired.set(scope + '\0' + id, time + terminalTtlMs);
    while (retired.size > maximumTombstones) retired.delete(retired.keys().next().value);
  }

  function abortWorker(stream) {
    if (worker?.stream !== stream) return;
    worker.controller.abort();
    worker.pcm.fill(0);
    worker.frames = null;
  }

  function remove(stream, time) {
    streams.delete(stream.scope);
    stream.audio = null;
    stream.partial = '';
    stream.text = undefined;
    stream.observation = undefined;
    rememberClosed(stream.scope, stream.id, time);
    abortWorker(stream);
  }

  function complete(stream, time, text, message, observation) {
    stream.status = text ? 'done' : 'error';
    stream.text = text || undefined;
    stream.message = message;
    stream.observation = observation;
    stream.completedAt = time;
    stream.audio = null;
    stream.partial = '';
  }

  function prune(time) {
    for (const [key, expiresAt] of retired) {
      if (time >= expiresAt) retired.delete(key);
    }
    for (const stream of streams.values()) {
      if (stream.status === 'listening' &&
          (time - stream.lastActivity >= idleTtlMs || time - stream.openedAt >= maximumListeningMs)) {
        remove(stream, time);
      } else if (stream.status === 'finishing' &&
          time - stream.finishAt >= (stream.language === 'mixed' ? mixedFinishTimeoutMs : finishTimeoutMs)) {
        complete(stream, time, '', timedOut);
        abortWorker(stream);
      } else if ((stream.status === 'done' || stream.status === 'error') && time - stream.completedAt >= terminalTtlMs) {
        remove(stream, time);
      }
    }
    if (worker && time - worker.startedAt >= worker.timeoutMs && !worker.controller.signal.aborted) {
      if (worker.final && worker.stream.status === 'finishing') complete(worker.stream, time, '', timedOut);
      abortWorker(worker.stream);
    }
    if (streams.size === 0 && !worker && timer) {
      clearInterval(timer);
      timer = undefined;
    }
  }

  async function recognize(job) {
    const { stream, controller, final, pcm } = job;
    const stillCurrent = () => !controller.signal.aborted && streams.get(stream.scope) === stream &&
      stream.status === (final ? 'finishing' : 'listening');
    try {
      const text = transcript(await transcribe(pcm, { signal: controller.signal, final, language: stream.language }));
      const time = now();
      prune(time);
      if (!stillCurrent()) return;
      if (final) {
        const observation = text && job.frames ? summarizeSpeechFrames(job.frames) : undefined;
        complete(stream, time, text, text ? undefined : noSpeech, observation);
      }
      else if (text) stream.partial = text;
    } catch (error) {
      const time = now();
      prune(time);
      if (final && stillCurrent()) {
        const messages = { 422: noSpeech, 429: busy, 504: timedOut };
        const message = messages[error?.status] ?? unavailable;
        complete(stream, time, '', message);
      }
    } finally {
      pcm.fill(0);
      worker = undefined;
      if (!closed) tick();
    }
  }

  function dispatch(time) {
    if (worker) return;
    const active = [...streams.values()];
    const final = active.find(stream => stream.status === 'finishing');
    const stream = final ?? active.find(stream => stream.status === 'listening' &&
      stream.audio.speechBytes - stream.partialBytes >= partialSpeechBytes && time >= stream.nextPartialAt);
    if (!stream) return;
    if (final && stream.audio.speechBytes < minimumSpeechBytes) {
      complete(stream, time, '', noSpeech);
      dispatch(time);
      return;
    }

    const job = { stream, final: Boolean(final), controller: new AbortController(), startedAt: time,
      timeoutMs: final && stream.language === 'mixed' ? mixedWorkerTimeoutMs : workerTimeoutMs,
      pcm: retainedPcm(stream.audio, Boolean(final)), frames: final ? stream.audio.frames : null };
    if (!final) {
      stream.partialBytes = stream.audio.speechBytes;
      stream.nextPartialAt = time + partialDebounceMs;
    } else {
      stream.audio = null;
    }
    worker = job;
    void recognize(job);
  }

  function tick() {
    const time = now();
    prune(time);
    dispatch(time);
    return time;
  }

  function matchLanguage(stream, language) {
    if (!senseiRecognitionLanguages.includes(language)) throw new VoiceStreamError(400, 'Выберите язык распознавания.');
    if (stream && stream.language !== language) {
      throw new VoiceStreamError(409, 'Язык уже выбран для этой записи. Начните новый поток.');
    }
  }

  function find(scope, id, language) {
    validKey(scope, id);
    const stream = streams.get(scope);
    if (stream?.id !== id) throw new VoiceStreamError(404, 'Запись не найдена или уже закрыта.');
    matchLanguage(stream, language);
    return stream;
  }

  function open(scope, id, language = 'ja') {
    validKey(scope, id);
    matchLanguage(null, language);
    if (closed) throw new VoiceStreamError(503, unavailable);
    const time = tick();
    const previous = streams.get(scope);
    if (previous?.id === id) {
      matchLanguage(previous, language);
      return state(previous);
    }
    if (retiredStream(scope, id)) throw new VoiceStreamError(404, 'Запись не найдена или уже закрыта.');
    if (previous?.status === 'listening' || previous?.status === 'finishing') {
      throw new VoiceStreamError(409, 'Для этой реплики уже идёт запись.');
    }
    if (!previous && streams.size >= maximumStreams) {
      throw new VoiceStreamError(429, 'Слишком много открытых записей. Попробуйте позже.');
    }
    if (previous) remove(previous, time);
    const stream = { id, scope, language, status: 'listening', nextSequence: 0, partial: '', audio: emptyAudio(language === 'mixed'),
      openedAt: time, lastActivity: time, partialBytes: 0, nextPartialAt: time };
    streams.set(scope, stream);
    if (!timer) {
      timer = setInterval(tick, 1000);
      timer.unref();
    }
    return state(stream);
  }

  function push(scope, id, sequence, pcm, language = 'ja') {
    sequenceNumber(sequence);
    if (!Buffer.isBuffer(pcm) || !pcm.length || pcm.length % pcmSampleWidth !== 0) {
      throw new VoiceStreamError(400, 'Нужен непустой аудиофрагмент PCM 16 бит.');
    }
    if (pcm.length > voiceStreamChunkBytes) throw new VoiceStreamError(413, 'Аудиофрагмент превышает 16000 байт.');
    const time = tick();
    const stream = find(scope, id, language);
    const hash = createHash('sha256').update(pcm).digest('hex');
    if (sequence === stream.nextSequence - 1 && hash === stream.lastPacketHash) return state(stream);
    if (stream.status !== 'listening' || sequence !== stream.nextSequence) {
      throw new VoiceStreamError(409, 'Нарушена последовательность аудиофрагментов.');
    }
    stream.audio = collectPacket(stream.audio, pcm);
    stream.nextSequence += 1;
    stream.lastPacketHash = hash;
    stream.lastActivity = time;
    dispatch(time);
    return state(stream);
  }

  function status(scope, id, language = 'ja') {
    tick();
    return state(find(scope, id, language));
  }

  function finish(scope, id, sequence, language = 'ja') {
    sequenceNumber(sequence);
    const time = tick();
    const stream = find(scope, id, language);
    if (sequence !== stream.nextSequence) throw new VoiceStreamError(409, 'Получены не все аудиофрагменты.');
    if (stream.status === 'listening') {
      stream.status = 'finishing';
      stream.finishAt = time;
      if (worker && !worker.final) abortWorker(worker.stream);
      dispatch(time);
    }
    return state(stream);
  }

  function cancel(scope, id) {
    validKey(scope, id);
    const time = now();
    prune(time);
    const stream = streams.get(scope);
    if (stream?.id !== id) {
      // Cancellation may arrive while the start request is still in transit.
      if (!closed) rememberClosed(scope, id, time);
      return false;
    }
    remove(stream, time);
    dispatch(time);
    return true;
  }

  function dropScope(scope) {
    const time = now();
    prune(time);
    const stream = streams.get(scope);
    if (!stream) return false;
    remove(stream, time);
    dispatch(time);
    return true;
  }

  function close() {
    closed = true;
    const time = now();
    for (const stream of streams.values()) remove(stream, time);
    retired.clear();
    if (timer) clearInterval(timer);
    timer = undefined;
  }

  return { open, push, status, finish, cancel, dropScope, close };
}
