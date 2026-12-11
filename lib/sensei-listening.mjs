import { readFileSync } from 'node:fs';
import { assessmentContentHash } from './course-assessment.mjs';
import { loadAudioAsset, verifyAudioSpec } from './lesson-audio.mjs';
import { allowsSourceAssessment, findSourceFragment } from './source-registry.mjs';

const sourceId = 'nihongoai-sensei-listening';
const chapterId = 'cafe-listening';
const locator = 'knowledge/sensei-listening.json';
const maximumItems = 24;
const idPattern = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;
const isId = value => typeof value === 'string' && value.length <= 64 && idPattern.test(value);
const isText = value => typeof value === 'string' && value.length <= 500 && value.isWellFormed() &&
  Boolean(value.trim()) && !/[\x00-\x1f\x7f]/u.test(value);
const labelKey = label => label.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();
const dictationVersion = 'sensei-dictation-v1';
const japanese = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const unsafeAnswer = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u;
const dictationSeparators = /[\p{Zs}\u0021-\u002f\u003a-\u0040\u005b-\u0060\u007b-\u007e、。・「」『』〈〉《》【】〔〕〖〗〘〙〚〛…‥〜—–“”‘’]/gu;

function requireListening(condition, message) {
  if (!condition) throw new Error('Аудирование Sensei. ' + message);
}

function verifyOptions(options, answerId, itemId) {
  requireListening(Array.isArray(options) && options.length >= 2 && options.length <= 6 &&
    options.every(option => isId(option?.id) && isText(option.label)), 'Некорректные варианты задания ' + itemId + '.');
  const ids = new Set(options.map(option => option.id));
  const labels = new Set(options.map(option => labelKey(option.label)));
  requireListening(ids.size === options.length && labels.size === options.length && ids.has(answerId),
    'Повтор или отсутствующий ключ в вариантах задания ' + itemId + '.');
  return options.map(({ id, label }) => ({ id, label }));
}

function listeningEdition(registry, { sourceId, version, locator }) {
  const source = registry?.sources?.find(candidate => candidate.id === sourceId);
  const edition = source?.editions.find(candidate => candidate.version === version);
  requireListening(source?.format === 'json' && isText(source.title) && edition?.locator === locator,
    'Версия не зарегистрирована по ожидаемому пути.');
  return { title: source.title, edition };
}

function listeningItemSource(registry, reference, title, item, index) {
  const match = findSourceFragment(registry, reference);
  requireListening(allowsSourceAssessment(match, { bundled: true }), 'Нет допуска к заданию ' + item.id + '.');
  const { position, sha256 } = match.fragment;
  requireListening(position.kind === 'json-pointer' && position.pointer === '/items/' + index &&
    sha256 === assessmentContentHash(item), 'Задание не совпадает с зарегистрированным фрагментом ' + item.id + '.');
  return { ...reference, position, title };
}

export function verifySenseiListening(raw, cafe, registry, mediaDir) {
  const { version, sceneId, opening: openingSpec, closing: closingSpec, items: rawItems } = raw ?? {};
  requireListening(isId(version) && version.startsWith('sensei-listening-') &&
    sceneId === 'tea-order' && cafe?.id === sceneId &&
    Array.isArray(rawItems) && rawItems.length >= 2 && rawItems.length <= maximumItems,
    'Проверьте версию, сцену и число заданий.');
  const opening = verifyAudioSpec(openingSpec, 'cafe-opening.mp3');
  const closing = verifyAudioSpec(closingSpec, 'cafe-closing.mp3');
  requireListening(opening.transcript === cafe.opening?.ja && closing.transcript === cafe.closing?.ja,
    'Расшифровки приветствия и подтверждения должны совпадать с репликами сцены.');

  const { title, edition } = listeningEdition(registry, { sourceId, version, locator });
  const foundIds = new Set();
  const items = rawItems.map((item, index) => {
    const { id, prompt, audio: audioSpec, options: rawOptions, answerId, explanation } = item ?? {};
    requireListening(isId(id) && id.startsWith('cafe-listening-') && !foundIds.has(id) &&
      isText(prompt) && isText(explanation), 'Некорректный заголовок или повтор идентификатора задания ' + (index + 1) + '.');
    foundIds.add(id);
    const options = verifyOptions(rawOptions, answerId, id);
    const audio = verifyAudioSpec(audioSpec, id + '.mp3');
    const source = listeningItemSource(registry, { sourceId, version, chapterId, fragmentId: id }, title, item, index);
    return { id, prompt, audio, options, answerId, explanation, source };
  });
  requireListening(edition.sha256 === assessmentContentHash(raw), 'Контрольная сумма манифеста не совпадает с реестром.');
  const audioSpecs = [opening, closing, ...items.map(item => item.audio)];
  const assets = new Map(audioSpecs.map(audio => [audio.file, loadAudioAsset(mediaDir, audio)]));
  return { version, opening, closing, items, assets };
}

export function loadSenseiListening(filename, cafe, registry, mediaDir) {
  const raw = JSON.parse(readFileSync(filename, 'utf8').replace(/^\uFEFF/u, ''));
  return verifySenseiListening(raw, cafe, registry, mediaDir);
}

function dictationAnswerKey(answer) {
  if (typeof answer !== 'string' || answer.length < 1 || answer.length > 240 || !answer.isWellFormed() ||
      unsafeAnswer.test(answer)) return null;
  const key = answer.normalize('NFKC').replace(dictationSeparators, '');
  return japanese.test(key) ? key : null;
}

export function gradeSenseiDictation(item, answer) {
  const key = dictationAnswerKey(answer);
  return key === null ? null : item.accepted.has(key);
}

export function verifySenseiDictation(raw, registry, mediaDir) {
  const { version, items: rawItems } = raw ?? {};
  requireListening(version === dictationVersion && Array.isArray(rawItems) && rawItems.length >= 1 &&
    rawItems.length <= maximumItems, 'Проверьте версию и число заданий диктанта.');
  const reference = { sourceId: 'nihongoai-sensei-dictation', version, chapterId: 'sensei-dictation' };
  const { title, edition } = listeningEdition(registry, { ...reference, locator: 'knowledge/sensei-dictation.json' });
  const foundIds = new Set();
  const items = rawItems.map((item, index) => {
    const { id, prompt, audio: audioSpec, accepted: rawAccepted, explanation } = item ?? {};
    requireListening(isId(id) && id.startsWith('sensei-dictation-') && !foundIds.has(id) &&
      isText(prompt) && isText(explanation), 'Некорректный заголовок или повтор идентификатора диктанта ' + (index + 1) + '.');
    foundIds.add(id);
    const audio = verifyAudioSpec(audioSpec, id + '.mp3');
    requireListening(Array.isArray(rawAccepted) && rawAccepted.length >= 1 && rawAccepted.length <= 16,
      'Укажите проверенные ответы диктанта ' + id + '.');
    const accepted = new Set(rawAccepted.map(dictationAnswerKey));
    requireListening(accepted.size === rawAccepted.length && !accepted.has(null) && accepted.has(dictationAnswerKey(audio.transcript)),
      'Проверьте ответы диктанта и соответствие расшифровке ' + id + '.');
    const source = listeningItemSource(registry, { ...reference, fragmentId: id }, title, item, index);
    return { id, prompt, audio, accepted, explanation, source };
  });
  requireListening(edition.sha256 === assessmentContentHash(raw), 'Контрольная сумма манифеста диктанта не совпадает с реестром.');
  const assets = new Map(items.map(({ audio }) => [audio.file, loadAudioAsset(mediaDir, audio)]));
  return { version, items, assets };
}

export function loadSenseiDictation(filename, registry, mediaDir) {
  const raw = JSON.parse(readFileSync(filename, 'utf8').replace(/^\uFEFF/u, ''));
  return verifySenseiDictation(raw, registry, mediaDir);
}
