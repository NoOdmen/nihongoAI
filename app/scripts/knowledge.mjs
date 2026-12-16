import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { access, mkdir, open } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';
import { defaultProfileDir } from '../lib/profile.mjs';
import { extractSource, sourceFormats } from '../lib/knowledge-extract.mjs';
import { docxAvailable, docxPythonCommand, extractDocx } from '../lib/knowledge-docx.mjs';
import { pcmSampleRate, pcmSampleWidth, readPcmWave, writePcmWave } from '../lib/lesson-audio.mjs';

const maxSourceBytes = 16 * 1024 * 1024;
const maxAuthorRecordBytes = 32 * 1024;
const maxAudioSourceBytes = 64 * 1024 * 1024;
const maxAudioSeconds = 75;
const pcmBytesPerSecond = pcmSampleRate * pcmSampleWidth;
const audioActions = new Map([
  ['audio-publish', 'publishLibraryAudio'],
  ['audio-status', 'libraryAudioStatus'],
  ['audio-revoke', 'revokeLibraryAudio'],
]);
const adaptationActions = new Map([
  ['adaptation-publish', 'publishAdaptation'],
  ['adaptation-revoke', 'revokeAdaptation'],
  ['adaptation-status', 'adaptationStatus'],
  ['adaptation-export', 'exportAdaptation'],
]);
const translationActions = new Map([
  ['translation-publish', 'publishTranslation'],
  ['translation-revoke', 'revokeTranslation'],
  ['translation-status', 'translationStatus'],
  ['translation-export', 'exportTranslation'],
]);
const readingActions = new Map([
  ['reading-publish', 'publishReadings'],
  ['reading-revoke', 'revokeReadings'],
  ['reading-status', 'readingStatus'],
]);
const argumentCounts = new Map([
  ['formats', 0], ['stage', 1], ['list', 0], ['work', 0], ['cancel', 1], ['retry', 1],
  ['inspect', 1], ['review', 3], ['review-chapters', 3], ['quarantine', 1],
  ['exercise-import', 1], ['coverage-import', 1], ['backup', 1], ['restore', 2],
  ...[...adaptationActions.keys(), ...translationActions.keys(), ...readingActions.keys()].map(action => [action, 1]),
  ['audio-publish', 2], ['audio-status', 1], ['audio-revoke', 1],
]);

class CommandError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

async function readBoundedFile(path, { kind, maxBytes, sizeMessage }) {
  let file;
  try {
    file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
    const before = await file.stat({ bigint: true });
    if (!before.isFile()) throw new CommandError(kind + '_not_file', 'Укажите обычный файл.');
    if (before.size > maxBytes) throw new CommandError(kind + '_size_limit', sizeMessage);

    const buffer = Buffer.allocUnsafe(Number(before.size) + 1);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await file.read(buffer, length, buffer.length - length, length);
      if (bytesRead === 0) break;
      length += bytesRead;
    }
    if (length > maxBytes) throw new CommandError(kind + '_size_limit', sizeMessage);
    const after = await file.stat({ bigint: true });
    if (BigInt(length) !== before.size || before.size !== after.size ||
        before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs) {
      throw new CommandError(kind + '_changed', 'Файл изменился во время чтения. Повторите приём после завершения записи.');
    }
    return buffer.subarray(0, length);
  } catch (error) {
    if (error instanceof CommandError) throw error;
    throw new CommandError(kind + '_unreadable', 'Не удалось прочитать файл.');
  } finally {
    await file?.close();
  }
}

async function readOriginal(path) {
  const bytes = await readBoundedFile(path, {
    kind: 'source', maxBytes: maxSourceBytes, sizeMessage: 'Размер файла превышает 16 МиБ.',
  });
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const displayName = basename(path);
  const extension = extname(displayName).slice(1).toLowerCase();
  const format = Object.hasOwn(sourceFormats, extension) ? extension : 'unknown';
  return { sha256, format, displayName, bytes };
}

async function readAuthorRecord(path, kind) {
  const bytes = await readBoundedFile(path, {
    kind, maxBytes: maxAuthorRecordBytes, sizeMessage: 'Размер файла превышает 32 КиБ.',
  });
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new CommandError(kind + '_invalid', 'Укажите файл в формате JSON UTF-8.');
  }
}

function audioTooLong() {
  return new CommandError('audio_duration_limit', 'Длительность записи превышает 75 секунд.');
}

function decodeLibraryAudio(bytes, format) {
  const ffmpeg = process.env.NIHONGO_VOICE_FFMPEG?.trim() || 'ffmpeg';
  return new Promise((resolve, reject) => {
    // Decode one extra second to detect an overlong recording without unbounded output.
    const child = execFile(ffmpeg, [
      '-nostdin', '-hide_banner', '-loglevel', 'error', '-xerror', '-threads', '1',
      '-protocol_whitelist', 'pipe', '-f', format, '-i', 'pipe:0', '-map', '0:a:0',
      '-t', String(maxAudioSeconds + 1), '-ar', String(pcmSampleRate), '-ac', '1',
      '-c:a', 'pcm_s16le', '-f', 's16le', 'pipe:1',
    ], { encoding: 'buffer', windowsHide: true, timeout: 30000, killSignal: 'SIGKILL',
      maxBuffer: (maxAudioSeconds + 1) * pcmBytesPerSecond + 65536 }, (error, samples) => {
      if (samples.length > maxAudioSeconds * pcmBytesPerSecond) return reject(audioTooLong());
      if (!error) return resolve(samples);
      if (error.code === 'ENOENT') {
        return reject(new CommandError('audio_decoder_unavailable', 'Для этого формата нужен локальный FFmpeg. Укажите NIHONGO_VOICE_FFMPEG или добавьте FFmpeg в PATH.'));
      }
      if (error.killed || error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
        return reject(new CommandError('audio_decode_limit', 'Преобразование записи превысило ограничение по времени или размеру.'));
      }
      return reject(new CommandError('audio_invalid', 'Не удалось прочитать аудиозапись.'));
    });
    child.stdin?.on('error', () => {});
    child.stdin?.end(bytes);
  });
}

async function readLibraryAudio(path) {
  const format = extname(path).toLowerCase().slice(1);
  if (!['wav', 'mp3'].includes(format)) throw new CommandError('audio_invalid', 'Укажите файл WAV или MP3.');
  const bytes = await readBoundedFile(path, { kind: 'audio', maxBytes: maxAudioSourceBytes, sizeMessage: 'Размер записи превышает 64 МиБ.' });
  const samples = (format === 'wav' ? readPcmWave(bytes) : null) ?? await decodeLibraryAudio(bytes, format);
  if (samples.length > maxAudioSeconds * pcmBytesPerSecond) throw audioTooLong();
  if (!samples.length || samples.length % pcmSampleWidth !== 0) {
    throw new CommandError('audio_invalid', 'Запись должна содержать звук в формате PCM16.');
  }
  return { sourceAudioSha256: createHash('sha256').update(bytes).digest('hex'), wave: writePcmWave(samples) };
}

const audioSourceUnavailable = () => new CommandError(
  'audio_source_unavailable', 'Оригинальный фрагмент отсутствует, изменился или не допущен к чтению.',
);

function audioResult(result) {
  if (result?.status === 'ok') return result;
  if (result?.status === 'unavailable') throw audioSourceUnavailable();
  if (result?.status === 'invalid') {
    throw new CommandError('audio_invalid', 'Проверьте реквизиты фрагмента, японскую расшифровку и сведения о записи.');
  }
  if (result?.status === 'conflict') {
    throw new CommandError('audio_conflict', 'Редакция или запрос изменились. Уточните состояние записи и повторите операцию.');
  }
  throw new Error('Неожиданный ответ хранилища аудиозаписей.');
}

const exerciseSourceUnavailable = () => new CommandError(
  'exercise_source_unavailable', 'Фрагмент отсутствует, изменился или не допущен к чтению.',
);

const coverageSourceUnavailable = () => new CommandError(
  'coverage_link_source_unavailable', 'Фрагмент материала отсутствует, изменился или не допущен к чтению.',
);

const editionLabels = {
  adaptation: { singular: 'адаптации', plural: 'адаптаций', exportUnavailable: 'действующей адаптации' },
  translation: { singular: 'перевода', plural: 'переводов', exportUnavailable: 'действующего перевода' },
};

function editionSourceUnavailable(action, kind) {
  return new CommandError(kind + '_source_unavailable', action === kind + '-export' ?
    `Для этого фрагмента нет ${editionLabels[kind].exportUnavailable} для экспорта.` :
    'Фрагмент отсутствует, изменился или не допущен к чтению.');
}

function editionResult(result, action, kind) {
  if (result?.status === 'ok') return result;
  if (result?.status === 'unavailable') throw editionSourceUnavailable(action, kind);
  const { singular, plural } = editionLabels[kind];
  if (result?.status === 'invalid') {
    const message = kind === 'adaptation' ? 'Проверьте реквизиты фрагмента, редакции и сведения об адаптации.' :
      'Проверьте реквизиты оригинального фрагмента, редакцию допуска и сведения о переводе.';
    throw new CommandError(kind + '_invalid', message);
  }
  if (result?.status === 'conflict') {
    throw new CommandError(kind + '_conflict', `Редакция или запрос изменились. Уточните состояние ${singular} и повторите операцию.`);
  }
  throw new Error(`Неожиданный ответ хранилища ${plural}.`);
}

const readingSourceUnavailable = () => new CommandError(
  'reading_source_unavailable', 'Фрагмент или выбранная редакция сейчас недоступны для фуриганы.',
);

function readingResult(result) {
  if (result?.status === 'ok') return result;
  if (result?.status === 'unavailable') throw readingSourceUnavailable();
  if (result?.status === 'invalid') {
    throw new CommandError('reading_invalid', 'Проверьте фрагмент, редакцию, диапазоны чтений и свидетельство проверки.');
  }
  if (result?.status === 'conflict') {
    throw new CommandError('reading_conflict', 'Редакция или запрос изменились. Уточните состояние чтений и повторите операцию.');
  }
  throw new Error('Неожиданный ответ хранилища чтений.');
}

async function checkCoverageTarget(input) {
  const { topicId, skillId } = input ?? {};
  const [{ loadCourse }, { verifyCourseAssessment }, { coverageTopicSkills, loadCourseCoverage }, { loadSourceRegistry }] =
    await Promise.all([
      import('../lib/course.mjs'), import('../lib/course-assessment.mjs'),
      import('../lib/course-coverage.mjs'), import('../lib/source-registry.mjs'),
    ]);
  const root = resolve(import.meta.dirname, '..');
  const course = loadCourse(join(root, 'public', 'course.json'));
  const sources = verifyCourseAssessment(course, loadSourceRegistry(join(root, 'knowledge', 'sources.json')));
  const coverage = loadCourseCoverage(join(root, 'knowledge', 'coverage.json'), course, sources);
  const matches = [...coverageTopicSkills(coverage).values()].some(topics => topics.get(topicId)?.has(skillId));
  if (!matches) throw new CommandError('coverage_link_target', 'Укажите тему и навык из текущей карты программы.');
}

async function runWork(store) {
  const claim = store.claim();
  if (!claim) return { status: 'idle' };
  const { jobId, sourceId, format, bytes } = claim;
  if (claim.report) return { jobId, sourceId, status: 'failed', report: claim.report };
  const output = format === 'docx'
    ? await extractDocx(docxPythonCommand(), bytes) : extractSource(format, bytes);
  if (!store.finish(claim, output)) return { jobId, sourceId, status: 'unchanged', report: null };
  const { extractorVersion, status, fragments, issues } = output;
  return {
    jobId, sourceId, status: status === 'failed' ? 'failed' : 'completed',
    report: { extractorVersion, status, fragmentCount: fragments.length, issues },
  };
}

async function run([action, ...args]) {
  if (argumentCounts.get(action) !== args.length || args.some(argument => !argument.trim())) {
    throw new CommandError('usage', 'Выберите команду из списка ' + [...argumentCounts.keys()].join(', ') + '.');
  }
  if (action === 'formats') {
    const docx = await docxAvailable(docxPythonCommand());
    return { formats: docx ? { ...sourceFormats, docx: 'supported' } : sourceFormats, maxSourceBytes };
  }
  const directory = defaultProfileDir();
  const { assertProfilePublished, backupKnowledge, restoreKnowledge } = await import('../lib/backup.mjs');
  if (action === 'backup' || action === 'restore') {
    if (action === 'backup') await backupKnowledge(directory, args[0]);
    else await restoreKnowledge(...args);
    return { status: action === 'backup' ? 'backed_up' : 'restored' };
  }
  assertProfilePublished(directory);
  const original = action === 'stage' ? await readOriginal(args[0]) : null;
  const exercise = action === 'exercise-import' ? await readAuthorRecord(args[0], 'exercise') : null;
  const coverageLink = action === 'coverage-import' ? await readAuthorRecord(args[0], 'coverage_link') : null;
  const editionAction = adaptationActions.get(action) ?? translationActions.get(action);
  const editionKind = translationActions.has(action) ? 'translation' : 'adaptation';
  const edition = editionAction ? await readAuthorRecord(args[0], editionKind) : null;
  const readingAction = readingActions.get(action);
  const reading = readingAction ? await readAuthorRecord(args[0], 'reading') : null;
  const audioAction = audioActions.get(action);
  const audioManifest = audioAction ? await readAuthorRecord(args[0], 'audio') : null;
  if (action === 'coverage-import') await checkCoverageTarget(coverageLink);
  const chapterReview = action === 'review-chapters' ? await readAuthorRecord(args[2], 'chapters') : null;
  if (action === 'review-chapters' && (typeof chapterReview?.evidence !== 'string' ||
      !Array.isArray(chapterReview.chapters) || !chapterReview.chapters.length)) {
    throw new CommandError('chapters_invalid', 'Укажите основание локального допуска и диапазоны глав Word.');
  }
  const database = join(directory, 'knowledge.sqlite');
  if (original) {
    assertProfilePublished(directory);
    await mkdir(directory, { recursive: true });
  } else {
    try { await access(database); } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      if (action === 'list') return { sources: [], jobs: [] };
      if (action === 'work') return { status: 'idle' };
      if (action === 'exercise-import') throw exerciseSourceUnavailable();
      if (action === 'coverage-import') throw coverageSourceUnavailable();
      if (editionAction) throw editionSourceUnavailable(action, editionKind);
      if (readingAction) throw readingSourceUnavailable();
      if (audioAction) throw audioSourceUnavailable();
      if (['inspect', 'review', 'review-chapters', 'quarantine'].includes(action)) {
        throw new CommandError('source_state_conflict', 'Источник отсутствует, не готов или изменился после просмотра.');
      }
      throw new CommandError('job_state_conflict', 'Задача отсутствует или её статус изменился.');
    }
  }
  const audio = action === 'audio-publish' ? await readLibraryAudio(args[1]) : null;
  const { openKnowledgeStore } = await import('../lib/knowledge-store.mjs');
  assertProfilePublished(directory);
  const store = openKnowledgeStore(database);
  try {
    if (action === 'stage') return store.stage(original);
    if (action === 'list') return store.list();
    if (action === 'work') return await runWork(store);
    if (editionAction) return editionResult(store[editionAction](edition), action, editionKind);
    if (readingAction) return readingResult(store[readingAction](reading));
    if (audio) return audioResult(store[audioAction]({ ...audioManifest, sourceAudioSha256: audio.sourceAudioSha256 }, audio.wave));
    if (audioAction) return audioResult(store[audioAction](audioManifest));
    if (action === 'exercise-import') {
      const imported = store.importPracticeExercise(exercise);
      if (imported.status === 'unavailable') throw exerciseSourceUnavailable();
      if (imported.status === 'invalid') {
        throw new CommandError('exercise_invalid', 'Проверьте фрагмент, вопрос, допустимые ответы и разбор.');
      }
      return imported;
    }
    if (action === 'coverage-import') {
      const imported = store.importCoverageLink(coverageLink);
      if (imported.status === 'unavailable') throw coverageSourceUnavailable();
      if (imported.status === 'invalid') {
        throw new CommandError('coverage_link_invalid', 'Проверьте главу, точную позицию фрагмента и атрибуцию.');
      }
      return imported;
    }
    if (['inspect', 'review', 'review-chapters', 'quarantine'].includes(action)) {
      const [sourceId, reviewToken, evidence] = args;
      const result = chapterReview ? store.review({
        sourceId, reviewToken, evidence: chapterReview.evidence, scope: chapterReview.chapters,
      }) : action === 'review' ? store.review({ sourceId, reviewToken, evidence }) : store[action](sourceId);
      if (!result) throw new CommandError('source_state_conflict', 'Источник отсутствует, не готов или изменился после просмотра.');
      return result;
    }
    const [jobId] = args;
    if (!store[action](jobId)) throw new CommandError('job_state_conflict', 'Задача отсутствует или её статус изменился.');
    return { jobId, status: action === 'cancel' ? 'cancelled' : 'queued' };
  } finally {
    store.close();
  }
}

try {
  process.stdout.write(JSON.stringify(await run(process.argv.slice(2))) + '\n');
} catch (error) {
  const { code, message } = error instanceof CommandError || error.code === 'profile_publication_incomplete' ? error
    : new CommandError('storage_error', 'Не удалось выполнить операцию с хранилищем источников.');
  process.stderr.write(JSON.stringify({ error: code, message }) + '\n');
  process.exitCode = 1;
}
