import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { readPcmWave, writePcmWave } from '../lib/lesson-audio.mjs';
import { launch } from './qa-server.mjs';

const groups = ['timing', 'pitch', 'intonation', 'rhythm'];
const directions = ['rise', 'fall'];
const mediaTypes = ['audio/wav', 'audio/ogg', 'audio/webm', 'audio/mp4'];
const rates = ['0.75', '1', '1.15'];
const idPattern = /^[a-z0-9][a-z0-9-]*$/u;
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

const { values } = parseArgs({ options: {
  manifest: { type: 'string' }, root: { type: 'string' }, report: { type: 'string' }, explore: { type: 'boolean' },
} });
assert.ok(values.manifest, 'Укажите --manifest <файл.json> [--report <файл.json>] [--root <каталог>] [--explore].');
assert.ok(process.env.NIHONGO_VOICE_FFMPEG, 'Укажите путь к FFmpeg в NIHONGO_VOICE_FFMPEG.');
const ffmpeg = resolve(process.env.NIHONGO_VOICE_FFMPEG);
const project = resolve(values.root ?? resolve(import.meta.dirname, '..'));
const manifestPath = resolve(values.manifest);
const reportPath = values.report ? resolve(values.report) : null;
assert.notEqual(reportPath, manifestPath, 'Отчёт и манифест должны быть разными файлами.');
const manifestBytes = await readFile(manifestPath);
const manifest = JSON.parse(manifestBytes);
assert.ok(manifest?.version === 1 && Array.isArray(manifest.cases) && manifest.cases.length,
  'Манифест должен содержать version: 1 и непустой список cases.');

function validateCase(input, ids) {
  assert.ok(input && typeof input === 'object', 'В манифесте ожидается описание записи.');
  const { id, group, file, sha256: digest, pairId, wordId, contentType = 'audio/wav', playbackRate, expected } = input;
  assert.ok(typeof id === 'string' && idPattern.test(id) && !ids.has(id) && !id.startsWith('control-'),
    'Неверный или повторяющийся идентификатор записи ' + id);
  ids.add(id);
  assert.ok(groups.includes(group) && [pairId, wordId].every(value => typeof value === 'string' && idPattern.test(value)), id);
  assert.ok(typeof file === 'string' && file.trim() && typeof digest === 'string' && /^[a-f0-9]{64}$/u.test(digest),
    `${id}: укажите локальный файл и SHA-256.`);
  assert.ok(mediaTypes.includes(contentType) && (playbackRate === undefined || group !== 'pitch' && rates.includes(playbackRate)), id);
  const determined = group === 'timing' ? 'matched' : 'measured';
  assert.ok(expected && [determined, 'unclear', 'rejected'].includes(expected.status), `${id}: проверьте ожидаемый статус.`);
  const requiresClosest = group === 'timing' && expected.status === 'matched';
  assert.ok(requiresClosest ? typeof expected.closest === 'string' && idPattern.test(expected.closest) :
    expected.closest === undefined, `${id}: closest нужен только для matched timing.`);
  const requiresDirection = (group === 'pitch' || group === 'intonation') && expected.status === 'measured';
  assert.ok(requiresDirection ? directions.includes(expected.direction) : expected.direction === undefined,
    `${id}: direction нужен только для измеренной высоты или интонации.`);
  assert.ok(expected.reason === undefined || expected.status === 'unclear' && typeof expected.reason === 'string' &&
    idPattern.test(expected.reason), `${id}: reason указывается для unclear.`);
  const range = expected.durationMs;
  assert.ok(range === undefined || group !== 'pitch' && expected.status !== 'rejected' && Array.isArray(range) && range.length === 2 &&
    range.every(value => Number.isSafeInteger(value) && value >= 0) && range[0] <= range[1],
  `${id}: durationMs должен содержать две неотрицательные границы в миллисекундах.`);
  const measuredRhythm = group === 'rhythm' && expected.status === 'measured';
  const { pauseCount, relativePace } = expected;
  assert.ok(pauseCount === undefined || measuredRhythm && Number.isSafeInteger(pauseCount) && pauseCount >= 0,
    `${id}: pauseCount задаётся целым числом для измеренного ритма.`);
  assert.ok(relativePace === undefined || measuredRhythm && Array.isArray(relativePace) && relativePace.length === 2 &&
    relativePace.every(value => Number.isFinite(value) && value > 0) && relativePace[0] <= relativePace[1],
    `${id}: relativePace должен содержать две положительные границы для измеренного ритма.`);
  assert.ok(Object.keys(expected).every(key => ['status', 'closest', 'direction', 'reason', 'durationMs', 'pauseCount', 'relativePace'].includes(key)),
    `${id}: неизвестное поле в expected.`);
  return { id, group, file, sha256: digest, pairId, wordId, contentType, playbackRate, expected };
}

const ids = new Set();
const cases = manifest.cases.map(item => validateCase(item, ids));
const workspace = await mkdtemp(join(tmpdir(), 'nihongo-phonetics-rubrics-'));
const build = join(workspace, 'release');
const scratch = join(workspace, 'decoder');
const httpTimeoutMs = 30000;
const leftovers = new Set();
let server, catalog;

async function request(path, options) {
  return fetch(server.url + path, { signal: AbortSignal.timeout(httpTimeoutMs), ...options });
}

async function get(path) {
  const response = await request(path);
  assert.equal(response.status, 200, path);
  return response.json();
}

function selectTarget(item) {
  const byId = ({ id }) => id === item.pairId;
  const phrase = catalog.pitchExercises.find(exercise => byId(exercise) && exercise.kind === 'phrase-intonation');
  const dialogue = item.group === 'rhythm' && catalog.rhythmExercises?.find(byId);
  const selection = {
    timing: () => catalog.pairs.find(byId),
    pitch: () => catalog.pitchExercises.find(exercise => byId(exercise) && exercise.kind === 'word-accent'),
    intonation: () => phrase,
    rhythm: () => dialogue || phrase,
  }[item.group]();
  const word = selection?.words.find(word => word.id === item.wordId);
  assert.ok(word, `${item.id}: образец не входит в группу или упражнение.`);
  assert.ok(item.playbackRate === undefined || Object.hasOwn(word.playback ?? {}, item.playbackRate),
    `${item.id}: выбранная скорость для образца недоступна.`);
  assert.ok(item.expected.closest === undefined || selection.words.some(word => word.id === item.expected.closest),
    `${item.id}: closest отсутствует в упражнении.`);
  return dialogue ? catalog.rhythmVersion : catalog.version;
}

function actualResult(item, httpStatus, result) {
  if (httpStatus === 422) {
    assert.ok(!result.rhythm && !result.status && !result.closest && !result.direction,
      'HTTP 422 не должен возвращать акустическую оценку.');
    return { httpStatus, status: 'rejected', message: result.error };
  }
  assert.equal(httpStatus, 200, 'Неожиданный HTTP-статус сравнения.');
  assert.equal(result.profileId, catalog.profileId);
  const timing = item.group === 'timing';
  if (!timing) assert.equal(result.targetId, item.wordId);
  const allowed = timing ? ['matched', 'unclear'] : ['measured', 'unclear'];
  assert.ok(allowed.includes(result.status), 'Неизвестный статус сравнения.');
  if (result.status === 'unclear') {
    assert.ok(!result.closest && !result.direction, 'Неопределённый ответ не должен содержать уверенную оценку.');
  }
  if (result.status === 'matched') assert.equal(typeof result.closest, 'string');
  if (result.status === 'measured' && (item.group === 'pitch' || item.group === 'intonation')) {
    assert.ok(directions.includes(result.direction), 'Сервер не вернул направление измеренной высоты.');
  }
  if (result.status === 'measured' && result.kind === 'phrase-rhythm') {
    assert.ok(result.rhythm, 'Сервер не вернул измеренный ритм.');
  }
  const status = item.group === 'rhythm' ? (result.rhythm ? 'measured' : 'unclear') : result.status;
  return { httpStatus, status, serverStatus: result.status, closest: result.closest, direction: result.direction,
    reason: result.reason, durationMs: timing ? result.durationMs : result.rhythm?.recorded?.durationMs,
    pauseCount: result.rhythm?.recorded?.pauseCount, relativePace: result.rhythm?.relativePace, rhythm: result.rhythm };
}

function evaluate(expected, actual) {
  const mismatches = ['status', 'closest', 'direction', 'reason', 'pauseCount'].filter(field =>
    expected[field] !== undefined && expected[field] !== actual[field]);
  for (const field of ['durationMs', 'relativePace']) {
    if (!expected[field]) continue;
    const [minimum, maximum] = expected[field];
    if (!Number.isFinite(actual[field]) || actual[field] < minimum || actual[field] > maximum) mismatches.push(field);
  }
  const failures = { unclear: 'unexpected-uncertain', rejected: 'unexpected-rejection',
    measured: 'confident-mismatch', matched: 'confident-mismatch' };
  return { mismatches, outcome: mismatches.length ? failures[actual.status] : 'pass' };
}

async function compare(item, controlBytes) {
  const { id, group, pairId, wordId, sha256: digest, contentType, playbackRate, expected } = item;
  const record = { id, group, pairId, wordId, sha256: digest, ...(playbackRate ? { playbackRate } : {}), expected };
  let observedHttpStatus;
  try {
    const version = selectTarget(item);
    let bytes = controlBytes;
    if (!bytes) {
      const path = resolve(dirname(manifestPath), item.file);
      const info = await stat(path);
      assert.ok(info.isFile() && info.size > 0 && info.size <= catalog.voice.maximumBytes, 'Некорректный размер записи.');
      bytes = await readFile(path);
    }
    assert.equal(sha256(bytes), digest, 'SHA-256 записи не совпал с манифестом.');
    const response = await request('/api/phonetics/compare', {
      method: 'POST', headers: {
        'Content-Type': contentType, 'X-Nihongo-Profile-Id': catalog.profileId, 'X-Nihongo-Version': version,
        'X-Nihongo-Pair-Id': pairId, 'X-Nihongo-Word-Id': wordId,
        ...(playbackRate ? { 'X-Nihongo-Playback': 'simultaneous', 'X-Nihongo-Speed': playbackRate } : {}),
      }, body: bytes,
    });
    observedHttpStatus = response.status;
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const actual = actualResult(item, response.status, await response.json());
    return { ...record, actual, ...evaluate(expected, actual) };
  } catch (error) {
    return { ...record, ...(observedHttpStatus ? { actual: { httpStatus: observedHttpStatus } } : {}),
      outcome: 'protocol-error', error: error.message };
  } finally {
    for (const file of await readdir(scratch)) leftovers.add(file);
  }
}

async function controls() {
  const pair = catalog.pairs[0];
  const word = pair.words[0];
  const original = await request(word.audio.url);
  assert.equal(original.status, 200);
  const reference = Buffer.from(await original.arrayBuffer());
  const samples = readPcmWave(reference);
  assert.ok(samples?.length, 'Не удалось прочитать эталон для проверки эха.');
  const echo = writePcmWave(Buffer.concat([Buffer.alloc(270 * 32), samples, Buffer.alloc(140 * 32)]));
  const silence = writePcmWave(Buffer.alloc(16000));
  const results = [];
  for (const [id, bytes, expected] of [
    ['control-echo', echo, { status: 'unclear', reason: 'reference-echo' }],
    ['control-silence', silence, { status: 'rejected' }],
  ]) {
    const result = await compare({ id, group: 'timing', pairId: pair.id, wordId: word.id,
      contentType: 'audio/wav', sha256: sha256(bytes), expected }, bytes);
    results.push({ ...result, ...(id === 'control-echo' ? { referenceSha256: sha256(reference) } : {}) });
  }
  return results;
}

function summarize(results) {
  const quantity = outcome => results.filter(row => row.outcome === outcome).length;
  return {
    total: results.length, passed: quantity('pass'),
    uncertain: results.filter(row => row.actual?.status === 'unclear').length,
    unexpectedUncertain: quantity('unexpected-uncertain'), confidentMismatch: quantity('confident-mismatch'),
    unexpectedRejection: quantity('unexpected-rejection'), errors: quantity('protocol-error'),
  };
}

try {
  await mkdir(scratch);
  const ffmpegVersion = execFileSync(ffmpeg, ['-version'], { encoding: 'utf8', windowsHide: true,
    timeout: httpTimeoutMs }).split(/\r?\n/u)[0];
  execFileSync(process.execPath, [join(project, 'scripts', 'build.mjs'), build], { cwd: project, stdio: ['ignore', 2, 2] });
  server = await launch(build, join(workspace, 'profile'), '0', undefined, {
    NIHONGO_VOICE_FFMPEG: ffmpeg, TEMP: scratch, TMP: scratch, TMPDIR: scratch,
  });
  catalog = await get('/api/phonetics');
  assert.equal(catalog.voice.analysis, true, 'Локальный профиль не подключил FFmpeg.');
  const baseline = await get('/api/progress/export');
  const controlResults = await controls();
  const results = [];
  for (const item of cases) results.push(await compare(item));
  const exportedHistory = await get('/api/progress/export');
  const unchanged = JSON.stringify(exportedHistory) === JSON.stringify(baseline);
  const cleanup = leftovers.size === 0;
  const safeguards = { exportUnchanged: unchanged, noTemporaryFiles: cleanup, ...(cleanup ? {} : { leftovers: [...leftovers] }) };
  const report = {
    version: 1, manifestSha256: sha256(manifestBytes), ffmpegVersion, catalogVersion: catalog.version,
    rhythmVersion: catalog.rhythmVersion, safeguards,
    groups: Object.fromEntries(groups.map(group => [group, summarize(results.filter(row => row.group === group))])),
    controls: { ...summarize(controlResults), cases: controlResults }, cases: results,
  };
  const json = JSON.stringify(report, null, 2) + '\n';
  if (reportPath) await writeFile(reportPath, json);
  process.stdout.write(json);
  if (!unchanged || !cleanup || controlResults.some(row => row.outcome !== 'pass') ||
      results.some(row => row.outcome === 'protocol-error' || !values.explore && row.outcome !== 'pass')) process.exitCode = 1;
} finally {
  await server?.stop();
  await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
