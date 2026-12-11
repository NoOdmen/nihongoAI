import { readFileSync } from 'node:fs';
import { assessmentContentHash } from './course-assessment.mjs';
import {
  loadAudioAsset, pcmSampleRate, pcmSampleWidth, publicLessonAudio, readPcmWave, verifyAudioSpec,
} from './lesson-audio.mjs';
import { allowsSourceAssessment, findSourceFragment } from './source-registry.mjs';

const version = 'sensei-pronunciation-v1';
const kind = 'phrase-rhythm';
const sourceId = 'nihongoai-sensei-pronunciation';
const chapterId = 'context-practice';
const locator = 'knowledge/sensei-pronunciation.json';
const maximumDurationMs = 4000;
const bytesPerSecond = pcmSampleRate * pcmSampleWidth;
const maximumPcmBytes = maximumDurationMs * bytesPerSecond / 1000;
const japanese = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const isText = value => typeof value === 'string' && value.length <= 300 && value.isWellFormed() &&
  Boolean(value.trim()) && !/[\x00-\x1f\x7f]/u.test(value);

const cafeLayouts = [
  { id: 'cafe-drink', stepId: 'order-tea', field: 'drink', guidedKey: 'iced-tea',
    keys: ['iced-tea', 'hot-tea', 'iced-coffee', 'hot-coffee'] },
  { id: 'cafe-service', stepId: 'takeaway', field: 'service', guidedKey: 'takeaway', keys: ['here', 'takeaway'] },
  { id: 'cafe-sugar', stepId: 'no-sugar', field: 'sugar', guidedKey: 'without', keys: ['with', 'without'] },
];
const meetingLayouts = [
  { id: 'station-place', stepId: 'meeting-place', field: 'meetingPlace', keys: ['station-front', 'east-exit'] },
  { id: 'station-time', stepId: 'meeting-time', field: 'meetingTime', numeric: true, keys: ['3', '4', '5'] },
  { id: 'station-confirmation', stepId: 'meeting-confirmation', field: 'meetingConfirmed', keys: ['confirmed'] },
];
const layouts = [...cafeLayouts, ...meetingLayouts];

function requirePronunciation(condition, message) {
  if (!condition) throw new Error('Произношение в разборе Sensei. ' + message);
}

function checkedSource(source) {
  const { title, url, author, license } = source ?? {};
  const link = isText(url) ? URL.parse(url) : null;
  requirePronunciation([title, author, license].every(isText) && link?.protocol === 'https:' &&
    !link.username && !link.password, 'Укажите автора, лицензию и HTTPS-страницу записи.');
  return { title, url: link.href, author, license };
}

export function loadSenseiPronunciation(file, registry, mediaDir) {
  const raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''));
  requirePronunciation(raw?.version === version && Array.isArray(raw.exercises) && raw.exercises.length === layouts.length,
    'Укажите нужную версию и полный список упражнений.');

  const editionHash = assessmentContentHash(raw);
  const digests = new Set();
  const checked = raw.exercises.map((exercise, index) => {
    const { id, title, focus, instructions, words } = exercise ?? {};
    const layout = layouts[index];
    requirePronunciation(id === layout.id && [title, focus, instructions].every(isText) &&
      Array.isArray(words) && words.length === layout.keys.length, 'Некорректное упражнение ' + layout.id + '.');

    const checkedWords = words.map((word, wordIndex) => {
      const { id: wordId, key, surface, reading, meaning } = word ?? {};
      const expectedKey = layout.keys[wordIndex];
      requirePronunciation(key === expectedKey && wordId === id + '-' + expectedKey &&
        [surface, reading, meaning].every(isText) && japanese.test(reading),
        'Некорректный образец ' + id + '-' + expectedKey + '.');
      const source = checkedSource(word.source);
      const audio = verifyAudioSpec(word.audio, 'phonetics-sensei-' + wordId + '.wav', { maximumDurationMs });
      requirePronunciation(audio.transcript === surface && audio.label.includes(source.author) && audio.label.includes(source.license),
        'Расшифровка или атрибуция записи расходится с образцом ' + wordId + '.');
      requirePronunciation(!digests.has(audio.sha256), 'Каждому образцу нужна отдельная запись ' + wordId + '.');
      digests.add(audio.sha256);
      return { id: wordId, key, surface, reading, meaning, audio, source };
    });

    const match = findSourceFragment(registry, { sourceId, version, chapterId, fragmentId: id });
    requirePronunciation(allowsSourceAssessment(match, { bundled: true }) && match.source.format === 'json' &&
      match.edition.locator === locator, 'Упражнение не допущено по указанному пути ' + id + '.');
    const { position, sha256 } = match.fragment;
    requirePronunciation(position.kind === 'json-pointer' && position.pointer === '/exercises/' + index &&
      sha256 === assessmentContentHash(exercise), 'Упражнение не совпадает с зарегистрированным фрагментом ' + id + '.');
    requirePronunciation(match.edition.sha256 === editionHash, 'Контрольная сумма выпуска не совпадает с реестром.');

    return { id, kind, title, focus, instructions, words: checkedWords };
  });

  const assets = new Map();
  const exercises = new Map(checked.map(exercise => {
    const words = exercise.words.map(word => {
      const { audio } = word;
      const wave = loadAudioAsset(mediaDir, audio);
      const samples = readPcmWave(wave);
      requirePronunciation(samples?.length > 0 && samples.length <= maximumPcmBytes &&
        Math.round(samples.length * 1000 / bytesPerSecond) === audio.durationMs,
        'WAV или длительность не совпадают с паспортом записи ' + audio.file + '.');
      assets.set(audio.file, wave);
      return { ...word, samples };
    });
    return [exercise.id, { ...exercise, words }];
  }));
  return { version, exercises, assets };
}

export function publicSenseiPronunciation({ exercises }) {
  return [...exercises.values()].map(({ id, title, focus, instructions, words }) => ({
    id, kind, title, focus, instructions,
    words: words.map(({ id: wordId, surface, reading, meaning, audio, source }) => ({
      id: wordId, surface, reading, meaning, audio: publicLessonAudio(audio), source: { ...source },
    })),
  }));
}

export function senseiPronunciationTargets({ exercises }, sceneId, facts) {
  const targets = new Map();
  const guided = sceneId === 'tea-followup';
  const context = guided || sceneId === 'tea-free-order' ? cafeLayouts : sceneId === 'station-meeting' ? meetingLayouts : [];
  for (const { id, stepId, field, guidedKey, numeric } of context) {
    const value = guided ? guidedKey : facts && Object.hasOwn(facts, field) ? facts[field] : undefined;
    const key = numeric ? (Number.isInteger(value) ? String(value) : undefined) :
      (typeof value === 'string' ? value : undefined);
    if (key === undefined) continue;
    const word = exercises.get(id)?.words.find(candidate => candidate.key === key);
    if (word) targets.set(stepId, { exerciseId: id, wordId: word.id, ja: word.surface });
  }
  return targets;
}
