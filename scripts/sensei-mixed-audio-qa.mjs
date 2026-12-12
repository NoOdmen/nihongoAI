import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { readPcmWave } from '../lib/lesson-audio.mjs';
import { launch } from './qa-server.mjs';
import { assessMixedTranscript, validTranscriptReferences } from './sensei-mixed-transcript.mjs';

const root = resolve(import.meta.dirname, '..');
const { positionals, values } = parseArgs({ allowPositionals: true, options: {
  report: { type: 'string' }, explore: { type: 'boolean' },
} });
assert.equal(positionals.length, 1, 'Укажите путь к JSON со списком контрольных записей. Доступны --report <файл> и --explore.');
const manifestFile = resolve(positionals[0]);
const reportFile = values.report ? resolve(values.report) : null;
assert.notEqual(reportFile, manifestFile, 'Пути манифеста и отчёта должны отличаться.');
const manifest = await readFile(manifestFile);
const { cases } = JSON.parse(manifest.toString('utf8').replace(/^\uFEFF/u, ''));
assert.ok(Array.isArray(cases) && cases.length >= 1 && cases.length <= 20, 'Нужны от одной до двадцати контрольных записей.');
const environment = Object.fromEntries(['NIHONGO_VOICE_FFMPEG', 'NIHONGO_VOICE_WHISPER', 'NIHONGO_VOICE_MODEL']
  .map(name => {
    assert.ok(process.env[name], 'Укажите ' + name + '.');
    return [name, process.env[name]];
  }));
const directory = await mkdtemp(join(tmpdir(), 'nihongo-mixed-audio-'));
const build = join(directory, 'release');
const scratch = join(directory, 'decoder');
const route = 'sensei-conversation';
const streamRoute = route + '/stream';
const wavNoSpeech = 'Не удалось различить речь. Попробуйте ещё раз или ответьте текстом.';
const streamNoSpeech = 'Речь не удалось распознать. Можно записать реплику заново или ввести её текстом.';
const unrecognized = Symbol('unrecognized');
const inputKinds = ['continuous', 'splice', 'synthetic', 'isolated', 'unknown'];
const legacyKinds = { 'human-recordings-spliced': 'splice', 'human-isolated': 'isolated', synthetic: 'synthetic' };
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const safeLabel = value => typeof value === 'string' && value.trim() && value.length <= 320 && !/[\x00-\x1f\x7f]/u.test(value);
let server;

class CheckError extends Error {
  constructor(outcome, code, httpStatus) {
    super(code);
    this.outcome = outcome;
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

function requireProtocol(condition, code) {
  if (!condition) throw new CheckError('protocol-error', code);
}

function checkTranscript(text, item) {
  requireProtocol(typeof text === 'string' && text.trim() && text.isWellFormed(), 'missing-transcript');
  return assessMixedTranscript(text, item);
}

function requireNoSpeechFields(body, code) {
  requireProtocol(!Object.hasOwn(body, 'text') && !Object.hasOwn(body, 'observation'), code);
}

function describeInput(item) {
  const claimed = item?.inputKind ?? (Object.hasOwn(legacyKinds, item?.kind) ? legacyKinds[item.kind] : 'unknown');
  const inputKind = inputKinds.includes(claimed) ? claimed : 'unknown';
  const fields = ['id', 'label', 'url', 'author', 'license'].filter(field => safeLabel(item?.source?.[field]));
  const source = safeLabel(item?.source) ? item.source :
    fields.length ? Object.fromEntries(fields.map(field => [field, item.source[field]])) : undefined;
  return { inputKind, ...(source ? { source } : {}) };
}

async function loadClip(item, ids) {
  const id = item?.id;
  requireProtocol(typeof id === 'string' && /^[a-z0-9][a-z0-9-]*$/u.test(id) && !ids.has(id), 'invalid-case-id');
  ids.add(id);
  requireProtocol(typeof item.file === 'string' && basename(item.file) === item.file && /\.wav$/iu.test(item.file), 'invalid-file-name');
  requireProtocol(Array.isArray(item.scripts) && item.scripts.length >= 1 && item.scripts.length <= 3 &&
    item.scripts.every(language => language === 'ja' || language === 'ru'), 'invalid-script-order');
  requireProtocol(item.anchors === undefined || item.anchors === null || Array.isArray(item.anchors) && item.anchors.every(choices =>
    Array.isArray(choices) && choices.length && choices.every(anchor => typeof anchor === 'string' && anchor.trim())), 'invalid-anchors');
  requireProtocol(validTranscriptReferences(item.references, item.maximumCharacterErrorRate), 'invalid-character-reference');
  requireProtocol(item.allowUnrecognized === undefined || typeof item.allowUnrecognized === 'boolean', 'invalid-unrecognized-option');
  requireProtocol(item.inputKind === undefined || inputKinds.includes(item.inputKind), 'invalid-input-kind');
  requireProtocol(item.sha256 === undefined || typeof item.sha256 === 'string' && /^[a-f0-9]{64}$/iu.test(item.sha256), 'invalid-sha256');
  const path = join(dirname(manifestFile), item.file);
  let wave;
  try {
    const info = await stat(path);
    requireProtocol(info.isFile() && info.size > 0 && info.size <= 2 * 1024 * 1024, 'invalid-file-size');
    wave = await readFile(path);
  } catch (error) {
    if (error instanceof CheckError) throw error;
    throw new CheckError('protocol-error', 'file-unreadable');
  }
  const digest = sha256(wave);
  requireProtocol(item.sha256 === undefined || item.sha256.toLowerCase() === digest, 'sha256-mismatch');
  const pcm = readPcmWave(wave);
  requireProtocol(pcm?.length > 0 && pcm.length <= 640000, 'invalid-pcm-wave');
  return { wave, pcm, digest };
}

async function request(path, options, { code, decode = false, allowUnrecognized = false }) {
  let response;
  try {
    response = await fetch(server.url + '/api/' + path, { signal: AbortSignal.timeout(100000), ...options });
  } catch {
    throw new CheckError('protocol-error', code + '-network');
  }
  const { status } = response;
  requireProtocol(response.headers.get('cache-control') === 'no-store', code + '-cache');
  const rejected = allowUnrecognized && status === 422;
  if (status !== 200 && !rejected) {
    const outcome = decode && (status === 422 || status === 504) ? 'decode-error' : 'protocol-error';
    throw new CheckError(outcome, code + '-http', status);
  }
  let data;
  try {
    data = await response.json();
  } catch {
    throw new CheckError('protocol-error', code + '-json', status);
  }
  if (rejected) {
    if (data?.error !== wavNoSpeech) throw new CheckError('decode-error', code + '-http', status);
    requireNoSpeechFields(data, 'wav-rejection-fields');
    return unrecognized;
  }
  return data;
}

function api(path, body, code = 'api') {
  return request(path, body === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }, { code });
}

function checkBinding(result, scope) {
  requireProtocol(result?.profileId === scope.profileId && result.sessionId === scope.sessionId &&
    result.stepId === scope.stepId && result.language === scope.language, 'wrong-conversation-binding');
}

async function fromStream(pcm, scope, headers, allowUnrecognized) {
  const streamId = randomUUID();
  const session = { ...scope, streamId };
  function checkStream(result) {
    checkBinding(result, scope);
    requireProtocol(result.stream?.id === streamId, 'wrong-stream-binding');
    return result.stream;
  }

  try {
    const started = checkStream(await api(streamRoute, { ...session, action: 'start' }, 'pcm-start'));
    requireProtocol(started.status === 'listening' && started.nextSequence === 0, 'pcm-start-state');
    let sequence = 0;
    const chunkBytes = 13214;
    for (let offset = 0; offset < pcm.length; offset += chunkBytes) {
      const part = checkStream(await request(streamRoute + '/chunk', {
        method: 'POST', headers: {
          ...headers, 'Content-Type': 'audio/pcm', 'X-Nihongo-Voice-Stream': streamId,
          'X-Nihongo-Chunk-Sequence': String(sequence++),
        }, body: pcm.subarray(offset, offset + chunkBytes),
      }, { code: 'pcm-chunk' }));
      requireProtocol(part.status === 'listening' && part.nextSequence === sequence && !Object.hasOwn(part, 'observation'),
        'pcm-chunk-state');
    }
    let stream = checkStream(await api(streamRoute, { ...session, sequence, action: 'finish' }, 'pcm-finish'));
    const deadline = Date.now() + 90000;
    while (stream.status === 'finishing' && Date.now() < deadline) {
      requireProtocol(!Object.hasOwn(stream, 'observation'), 'pcm-observation-before-finish');
      await setTimeout(250);
      stream = checkStream(await api(streamRoute, { ...session, action: 'status' }, 'pcm-status'));
    }
    if (stream.status === 'finishing' || stream.status === 'error') {
      if (allowUnrecognized && stream.status === 'error' && stream.message === streamNoSpeech) {
        requireProtocol(stream.nextSequence === sequence && stream.partial === '', 'pcm-rejection-state');
        requireNoSpeechFields(stream, 'pcm-rejection-fields');
        return unrecognized;
      }
      throw new CheckError('decode-error', stream.status === 'finishing' ? 'pcm-decode-timeout' : 'pcm-decode-failed');
    }
    requireProtocol(stream.status === 'done' && stream.nextSequence === sequence, 'pcm-final-state');
    return stream;
  } finally {
    const cancelled = await api(streamRoute, { ...session, action: 'cancel' }, 'pcm-cancel');
    checkBinding(cancelled, scope);
    requireProtocol(cancelled.stream === null, 'pcm-cancel-state');
  }
}

function failure(error) {
  return error instanceof CheckError
    ? { outcome: error.outcome, code: error.code, ...(error.httpStatus ? { httpStatus: error.httpStatus } : {}) }
    : { outcome: 'protocol-error', code: 'unexpected-response' };
}

async function measure(format, read, leftovers) {
  const start = performance.now();
  let result;
  try {
    result = await read();
  } catch (error) {
    result = failure(error);
  }
  for (const entry of await readdir(scratch)) leftovers.add(entry);
  return { format, milliseconds: Math.round(performance.now() - start), ...result };
}

function summarize(results) {
  const count = outcome => results.filter(row => row.outcome === outcome).length;
  const measured = results.filter(row => Object.hasOwn(row, 'characterErrorRate'));
  return { total: results.length, passed: count('pass'), orderMismatches: results.filter(row => row.orderMatches === false).length,
    anchorMismatches: results.filter(row => row.anchorMatches?.includes(false)).length,
    ...(measured.length ? { characterErrorMeasurements: measured.length,
      characterErrorMismatches: measured.filter(row => row.characterErrorMatches === false).length } : {}),
    safeRejections: count('safe-rejection'), decodeErrors: count('decode-error'), protocolErrors: count('protocol-error') };
}

async function checkClips(scope, headers, leftovers) {
  const ids = new Set();
  const results = [];
  for (const [index, item] of cases.entries()) {
    const id = typeof item?.id === 'string' && /^[a-z0-9][a-z0-9-]*$/u.test(item.id) ? item.id : 'case-' + (index + 1);
    const clip = { id, ...describeInput(item), results: [] };
    let loaded;
    try {
      loaded = await loadClip(item, ids);
    } catch (error) {
      clip.results.push({ format: 'WAV', ...failure(error) });
      if (item?.stream === true) clip.results.push({ format: 'PCM', ...failure(error) });
    }
    if (loaded) {
      const { wave, pcm, digest } = loaded;
      const { allowUnrecognized } = item;
      Object.assign(clip, { expectedScripts: item.scripts, sha256: digest, sha256Verified: item.sha256 !== undefined,
        ...(allowUnrecognized ? { allowUnrecognized } : {}),
        durationMs: pcm.length / 32 });
      let wavDecoded = false;
      let wavObservation;
      clip.results.push(await measure('WAV', async () => {
        const file = await request(route + '/transcribe', { method: 'POST',
          headers: { ...headers, 'Content-Type': 'audio/wav' }, body: wave }, { code: 'wav-transcribe', decode: true, allowUnrecognized });
        if (file === unrecognized) return { outcome: 'safe-rejection', httpStatus: 422 };
        checkBinding(file, scope);
        const result = checkTranscript(file.text, item);
        wavDecoded = true;
        wavObservation = file.observation;
        return { httpStatus: 200, ...result };
      }, leftovers));
      if (item.stream === true) {
        clip.results.push(await measure('PCM', async () => {
          const stream = await fromStream(pcm, scope, headers, allowUnrecognized);
          if (stream === unrecognized) return { outcome: 'safe-rejection', httpStatus: 200 };
          const result = { httpStatus: 200, ...checkTranscript(stream.text, item) };
          if (!wavDecoded) return result;
          return isDeepStrictEqual(stream.observation, wavObservation) ? { ...result, observationMatchesWav: true } :
            { ...result, outcome: 'protocol-error', code: 'observation-mismatch', observationMatchesWav: false };
        }, leftovers));
      }
    }
    for (const result of clip.results) {
      const elapsed = result.milliseconds === undefined ? '' : ' · ' + result.milliseconds + ' мс';
      const code = result.code ? ' · ' + result.code : '';
      console.log(id + ' ' + result.format + ' ' + result.outcome + code + elapsed);
    }
    results.push(clip);
  }
  return results;
}

try {
  await mkdir(scratch);
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs'), build], { stdio: 'inherit' });
  server = await launch(build, join(directory, 'profile'), '0', undefined, {
    ...environment, TEMP: scratch, TMP: scratch, TMPDIR: scratch,
  });
  const initial = await api(route + '?mode=free');
  assert.equal(initial.voice.transcription, true);
  const binding = { profileId: initial.profileId, version: initial.scene.version, language: 'mixed' };
  const state = await api(route, { attemptContext: initial.attemptContext, profileId: binding.profileId, version: binding.version,
    action: 'start', requestId: randomUUID(), previousId: null });
  const baseline = await api('progress/export');
  const scope = { ...binding, sessionId: state.session.id, stepId: state.step.id };
  const headers = { 'X-Nihongo-Profile-Id': scope.profileId, 'X-Nihongo-Version': scope.version,
    'X-Nihongo-Session-Id': scope.sessionId, 'X-Nihongo-Step-Id': scope.stepId, 'X-Nihongo-Voice-Language': scope.language };
  const leftovers = new Set();
  const clips = await checkClips(scope, headers, leftovers);
  const exportUnchanged = isDeepStrictEqual(await api('progress/export'), baseline);
  const noTemporaryFiles = leftovers.size === 0 && (await readdir(scratch)).length === 0;
  const results = clips.flatMap(clip => clip.results);
  const summary = summarize(results);
  const byInputKind = Object.fromEntries(inputKinds.map(kind => [kind,
    summarize(clips.filter(clip => clip.inputKind === kind).flatMap(clip => clip.results))]));
  const report = { version: 1, manifestSha256: sha256(manifest), explore: Boolean(values.explore),
    safeguards: { exportUnchanged, noTemporaryFiles }, summary, byInputKind, cases: clips };
  if (reportFile) await writeFile(reportFile, JSON.stringify(report, null, 2) + '\n');
  console.log('Проверок ' + summary.total + ', верных расшифровок ' + summary.passed + '; несовпадения порядка ' +
    summary.orderMismatches + ', якорей ' + summary.anchorMismatches + ', корректные отказы ' + summary.safeRejections + ', ошибки декодирования ' +
    summary.decodeErrors + ', протокола ' + summary.protocolErrors + '.');
  if (!exportUnchanged || !noTemporaryFiles || summary.decodeErrors || summary.protocolErrors ||
      !values.explore && summary.passed + summary.safeRejections !== summary.total) process.exitCode = 1;
} finally {
  await server?.stop();
  await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
