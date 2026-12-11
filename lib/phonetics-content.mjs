import { readFileSync } from 'node:fs';
import { assessmentContentHash } from './course-assessment.mjs';
import { loadAudioAsset, pcmSampleRate, pcmSampleWidth, publicLessonAudio, readPcmWave, verifyAudioSpec } from './lesson-audio.mjs';
import { measurePitchDirection } from './phonetics-pitch.mjs';
import { allowsSourceAssessment, findSourceFragment } from './source-registry.mjs';

const sourceId = 'nihongoai-phonetics';
const locator = 'knowledge/phonetics.json';
const playbackVariants = [['0.75', 'slow'], ['1.15', 'fast']];
const pitchKinds = new Set(['word-accent', 'phrase-intonation']);
const idPattern = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;
const isId = value => typeof value === 'string' && value.length <= 64 && idPattern.test(value);
const isText = value => typeof value === 'string' && value.length <= 300 && value.isWellFormed() &&
  Boolean(value.trim()) && !/[\x00-\x1f\x7f]/u.test(value);

function requirePhonetics(condition, message) {
  if (!condition) throw new Error('Практика произношения. ' + message);
}

function verifiedSource(source) {
  const { title, url, author, license } = source ?? {};
  const link = typeof url === 'string' ? URL.parse(url) : null;
  requirePhonetics(isText(title) && isText(author) && isText(license) && link?.protocol === 'https:' &&
    !link.username && !link.password, 'Укажите автора, лицензию и страницу записи.');
  return { title, url: link.href, author, license };
}

function verifiedPitchWindows(samples, windows, durationMs, direction, wordId) {
  requirePhonetics(Array.isArray(windows) && windows.length === 2 &&
    windows.every(window => Array.isArray(window) && window.length === 2 && window.every(Number.isSafeInteger) &&
      window[0] >= 0 && window[1] - window[0] >= 30 && window[1] <= durationMs) && windows[0][1] <= windows[1][0],
  'Некорректные интервалы записи ' + wordId + '.');
  const contours = measurePitchDirection(samples, windows);
  requirePhonetics(contours.status === 'measured' && contours.direction === direction,
    'Размеченная высота не подтверждается в записи ' + wordId + '.');
  return windows;
}

export function loadPhonetics(file, registry, mediaDir) {
  const manifest = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''));
  const { version, pairs: rawPairs, pitchExercises: rawPitchExercises } = manifest ?? {};
  requirePhonetics(isId(version) && version.startsWith('phonetics-') && Array.isArray(rawPairs) &&
    rawPairs.length >= 2 && rawPairs.length <= 12 && Array.isArray(rawPitchExercises) && rawPitchExercises.length >= 1 &&
    rawPitchExercises.length <= 12, 'Некорректная версия или число фонетических упражнений.');
  const pairs = new Map();
  const pitchExercises = new Map();
  const assets = new Map();
  const manifestHash = assessmentContentHash(manifest);
  function requireSource(raw, chapterId, pointer) {
    const match = findSourceFragment(registry, { sourceId, version, chapterId, fragmentId: raw.id });
    requirePhonetics(allowsSourceAssessment(match, { bundled: true }) && match.source.format === 'json' &&
      match.edition.locator === locator && match.edition.sha256 === manifestHash &&
      match.fragment.position.kind === 'json-pointer' && match.fragment.position.pointer === pointer &&
      match.fragment.sha256 === assessmentContentHash(raw), 'Нарушена привязка упражнения к источнику: ' + raw.id + '.');
  }
  function loadReference(audio) {
    requirePhonetics(!assets.has(audio.file), 'Повтор указанного аудиофайла: ' + audio.file + '.');
    const wave = loadAudioAsset(mediaDir, audio);
    const samples = readPcmWave(wave);
    requirePhonetics(samples && Math.round(samples.length * 1000 / (pcmSampleRate * pcmSampleWidth)) === audio.durationMs,
      'WAV или длительность не совпадают с паспортом записи ' + audio.file + '.');
    assets.set(audio.file, wave);
    return samples;
  }
  function loadPlayback({ wordId, audio, samples, rawPlayback, maximumDurationMs, pitch }) {
    const playback = new Map([['1', { url: audio.url, durationMs: audio.durationMs, samples,
      ...(pitch ? { windows: pitch.windows } : {}) }]]);
    requirePhonetics(rawPlayback && Object.keys(rawPlayback).length === playbackVariants.length,
      'Укажите две скорости воспроизведения для ' + wordId + '.');
    for (const [rate, suffix] of playbackVariants) {
      const rawVariant = rawPlayback[rate];
      const variant = verifyAudioSpec({ ...rawVariant, transcript: audio.transcript, label: audio.label },
        'phonetics-' + wordId + '-' + suffix + '.wav', { maximumDurationMs });
      const relative = variant.durationMs * Number(rate) / audio.durationMs;
      requirePhonetics(relative >= 0.8 && relative <= 1.2, 'Длительность не соответствует скорости ' + rate + '.');
      const variantSamples = loadReference(variant);
      const windows = pitch ? verifiedPitchWindows(variantSamples, rawVariant.windows, variant.durationMs,
        pitch.direction, variant.file) : null;
      playback.set(rate, { url: variant.url, durationMs: variant.durationMs, samples: variantSamples,
        ...(windows ? { windows } : {}) });
    }
    return playback;
  }
  for (const [index, raw] of rawPairs.entries()) {
    const { id, title, focus, instructions, words: rawWords } = raw ?? {};
    requirePhonetics(isId(id) && !pairs.has(id) && [title, focus, instructions].every(isText) &&
      Array.isArray(rawWords) && rawWords.length === 2, 'Некорректная минимальная пара ' + id + '.');
    requireSource(raw, 'minimal-pairs', '/pairs/' + index);
    const words = rawWords.map(rawWord => {
      const { id: wordId, ja, ru, segment, audio: rawAudio, playback: rawPlayback, source } = rawWord ?? {};
      requirePhonetics(isId(wordId) && isText(ja) && isText(ru), 'Некорректное слово в паре ' + id + '.');
      const credit = verifiedSource(source);
      const audio = verifyAudioSpec(rawAudio, 'phonetics-' + wordId + '.wav', { maximumDurationMs: 4000 });
      requirePhonetics(audio.transcript === ja && audio.label.includes(credit.author) && audio.label.includes(credit.license) &&
        Array.isArray(segment) && segment.length === 2 && segment.every(Number.isSafeInteger) && segment[0] >= 0 &&
        segment[1] - segment[0] >= 25 && segment[1] <= audio.durationMs,
      'Некорректная разметка или атрибуция ' + wordId + '.');
      const samples = loadReference(audio);
      const playback = loadPlayback({ wordId, audio, samples, rawPlayback, maximumDurationMs: 4000 });
      return { id: wordId, ja, ru, segment, audio: publicLessonAudio(audio), source: credit, samples, playback };
    });
    requirePhonetics(words[0].ja !== words[1].ja && words[0].source.url !== words[1].source.url,
      'Минимальная пара должна содержать два разных слова и две записи.');
    pairs.set(id, { id, title, focus, instructions, words });
  }
  for (const [index, raw] of rawPitchExercises.entries()) {
    const { id, kind, title, focus, description, words: rawWords } = raw ?? {};
    requirePhonetics(isId(id) && !pairs.has(id) && !pitchExercises.has(id) && pitchKinds.has(kind) &&
      [title, focus, description].every(isText) && Array.isArray(rawWords) && rawWords.length === 2,
    'Некорректное упражнение на высоту тона ' + id + '.');
    requireSource(raw, 'pitch-practice', '/pitchExercises/' + index);
    const words = rawWords.map(rawWord => {
      const { id: wordId, surface, reading, meaning, direction, windows, audio: rawAudio, playback: rawPlayback, source } = rawWord ?? {};
      requirePhonetics(isId(wordId) && [surface, reading, meaning].every(isText) &&
        ['rise', 'fall'].includes(direction), 'Некорректный образец в упражнении ' + id + '.');
      const credit = verifiedSource(source);
      const phrase = kind === 'phrase-intonation';
      const maximumDurationMs = phrase ? 5000 : 4000;
      const audio = verifyAudioSpec(rawAudio, 'phonetics-' + wordId + '.wav', { maximumDurationMs });
      requirePhonetics(audio.transcript === surface && audio.label.includes(credit.author) && audio.label.includes(credit.license),
        'Некорректная атрибуция записи ' + wordId + '.');
      const samples = loadReference(audio);
      verifiedPitchWindows(samples, windows, audio.durationMs, direction, wordId);
      const playback = phrase ? loadPlayback({ wordId, audio, samples, rawPlayback, maximumDurationMs,
        pitch: { windows, direction } }) : null;
      return { id: wordId, surface, reading, meaning, direction, windows, audio: publicLessonAudio(audio), source: credit, samples,
        ...(playback ? { playback } : {}) };
    });
    requirePhonetics(words[0].id !== words[1].id && words[0].source.url !== words[1].source.url &&
      words[0].direction !== words[1].direction && (kind === 'phrase-intonation' || words[0].reading === words[1].reading),
    'Нужны контрастные образцы высоты тона для упражнения ' + id + '.');
    pitchExercises.set(id, { id, kind, title, focus, description, words });
  }
  return { version, pairs, pitchExercises, assets };
}

export function publicPhonetics({ version, pairs, pitchExercises }) {
  const publicExercise = ({ words, ...exercise }) => ({ ...exercise,
    words: words.map(({ samples, windows, playback, ...word }) => ({ ...word,
      ...(playback ? { playback: Object.fromEntries([...playback].map(([rate, { url, durationMs }]) => [rate, { url, durationMs }])) } : {}),
    })),
  });
  return { version, pairs: [...pairs.values()].map(publicExercise), pitchExercises: [...pitchExercises.values()].map(publicExercise) };
}
