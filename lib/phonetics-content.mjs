import { readFileSync } from 'node:fs';
import { assessmentContentHash } from './course-assessment.mjs';
import { loadAudioAsset, pcmSampleRate, pcmSampleWidth, publicLessonAudio, readPcmWave, verifyAudioSpec } from './lesson-audio.mjs';
import { allowsSourceAssessment, findSourceFragment } from './source-registry.mjs';

const sourceId = 'nihongoai-phonetics';
const chapterId = 'minimal-pairs';
const locator = 'knowledge/phonetics.json';
const playbackVariants = [['0.75', 'slow'], ['1.15', 'fast']];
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

export function loadPhonetics(file, registry, mediaDir) {
  const manifest = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''));
  const { version, pairs: rawPairs } = manifest ?? {};
  requirePhonetics(isId(version) && version.startsWith('phonetics-') && Array.isArray(rawPairs) &&
    rawPairs.length >= 2 && rawPairs.length <= 12, 'Некорректная версия или число минимальных пар.');
  const pairs = new Map();
  const assets = new Map();
  const manifestHash = assessmentContentHash(manifest);
  function loadReference(audio) {
    requirePhonetics(!assets.has(audio.file), 'Повтор указанного аудиофайла: ' + audio.file + '.');
    const wave = loadAudioAsset(mediaDir, audio);
    const samples = readPcmWave(wave);
    requirePhonetics(samples && Math.round(samples.length * 1000 / (pcmSampleRate * pcmSampleWidth)) === audio.durationMs,
      'WAV или длительность не совпадают с паспортом записи ' + audio.file + '.');
    assets.set(audio.file, wave);
    return samples;
  }
  for (const [index, raw] of rawPairs.entries()) {
    const { id, title, focus, instructions, words: rawWords } = raw ?? {};
    requirePhonetics(isId(id) && !pairs.has(id) && [title, focus, instructions].every(isText) &&
      Array.isArray(rawWords) && rawWords.length === 2, 'Некорректная минимальная пара ' + id + '.');
    const match = findSourceFragment(registry, { sourceId, version, chapterId, fragmentId: id });
    requirePhonetics(allowsSourceAssessment(match, { bundled: true }) && match.source.format === 'json' &&
      match.edition.locator === locator && match.edition.sha256 === manifestHash &&
      match.fragment.position.kind === 'json-pointer' && match.fragment.position.pointer === '/pairs/' + index &&
      match.fragment.sha256 === assessmentContentHash(raw), 'Нарушена привязка минимальной пары к источнику: ' + id + '.');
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
      const publicAudio = publicLessonAudio(audio);
      const playback = new Map([['1', { url: publicAudio.url, durationMs: publicAudio.durationMs, samples }]]);
      requirePhonetics(rawPlayback && Object.keys(rawPlayback).length === playbackVariants.length,
        'Укажите две скорости воспроизведения для ' + wordId + '.');
      for (const [rate, suffix] of playbackVariants) {
        const variant = verifyAudioSpec({ ...rawPlayback[rate], transcript: ja, label: audio.label },
          'phonetics-' + wordId + '-' + suffix + '.wav', { maximumDurationMs: 4000 });
        const relative = variant.durationMs * Number(rate) / audio.durationMs;
        requirePhonetics(relative >= 0.8 && relative <= 1.2, 'Длительность не соответствует скорости ' + rate + '.');
        playback.set(rate, { url: variant.url, durationMs: variant.durationMs, samples: loadReference(variant) });
      }
      return { id: wordId, ja, ru, segment, audio: publicAudio, source: credit, samples, playback };
    });
    requirePhonetics(words[0].ja !== words[1].ja && words[0].source.url !== words[1].source.url,
      'Минимальная пара должна содержать два разных слова и две записи.');
    pairs.set(id, { id, title, focus, instructions, words });
  }
  return { version, pairs, assets };
}

export function publicPhonetics({ version, pairs }) {
  return { version, pairs: [...pairs.values()].map(({ words, ...pair }) => ({ ...pair,
    words: words.map(({ samples, playback, ...word }) => ({ ...word,
      playback: Object.fromEntries([...playback].map(([rate, { url, durationMs }]) => [rate, { url, durationMs }])),
    })),
  })) };
}
