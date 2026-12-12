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
const comprehensionVersion = 'sensei-comprehension-v1';
const retellVersion = 'sensei-retell-v1';
const colloquialVersion = 'sensei-colloquial-v1';
const noiseVersion = 'sensei-noise-v1';
const translationsVersion = 'sensei-listening-translations-v1';
const japanese = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const unsafeAnswer = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u;
const isSafeAnswer = answer => typeof answer === 'string' && answer.length >= 1 && answer.length <= 240 &&
  answer.isWellFormed() && !unsafeAnswer.test(answer);
const dictationSeparators = /[\p{Zs}\u0021-\u002f\u003a-\u0040\u005b-\u0060\u007b-\u007e、。・「」『』〈〉《》【】〔〕〖〗〘〙〚〛…‥〜—–“”‘’]/gu;
const retellBoundary = /((?:(?<!\p{Nd})\.|\.(?!\p{Nd})|[!?;。\n])+)/gu;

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
  if (!isSafeAnswer(answer)) return null;
  const key = answer.normalize('NFKC').replace(dictationSeparators, '');
  return japanese.test(key) ? key : null;
}

export function gradeSenseiDictation(item, answer) {
  const key = dictationAnswerKey(answer);
  return key === null ? null : item.accepted.has(key);
}

function dictationWrittenKey(answer) {
  return answer.normalize('NFKC').replace(/\p{Zs}+/gu, '');
}

export function dictationAssessment(item, answer, correct) {
  return { entered: answer, status: correct ? 'correct' : 'incorrect',
    issues: correct && !item.written.has(dictationWrittenKey(answer)) ? ['dictation-punctuation'] : [] };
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
    return { id, prompt, audio, accepted, written: new Set(rawAccepted.map(dictationWrittenKey)), explanation, source };
  });
  requireListening(edition.sha256 === assessmentContentHash(raw), 'Контрольная сумма манифеста диктанта не совпадает с реестром.');
  const assets = new Map(items.map(({ audio }) => [audio.file, loadAudioAsset(mediaDir, audio)]));
  return { version, items, assets };
}

export function loadSenseiDictation(filename, registry, mediaDir) {
  const raw = JSON.parse(readFileSync(filename, 'utf8').replace(/^\uFEFF/u, ''));
  return verifySenseiDictation(raw, registry, mediaDir);
}

function normalizedComprehensionKey(answer) {
  const key = answer.normalize('NFKC').toLowerCase().replaceAll('ё', 'е').replace(/[\p{P}\p{Zs}]+/gu, ' ').trim();
  return /[\p{L}\p{N}]/u.test(key) ? key : undefined;
}

function comprehensionAnswerKey(answer) {
  return isSafeAnswer(answer) ? normalizedComprehensionKey(answer) : undefined;
}

export function gradeSenseiComprehension(item, answer) {
  const key = comprehensionAnswerKey(answer);
  if (key === undefined) return undefined;
  if (item.accepted.has(key)) return true;
  return item.misconceptions.has(key) ? false : null;
}

function comprehensionAnswerKeys(answers, minimum, id) {
  requireListening(Array.isArray(answers) && answers.length >= minimum && answers.length <= 24,
    'Проверьте число проверенных ответов задания ' + id + '.');
  const keys = new Set(answers.map(comprehensionAnswerKey));
  requireListening(!keys.has(undefined) && keys.size === answers.length,
    'Проверьте формулировки ответов задания ' + id + '.');
  return keys;
}

export function verifySenseiComprehension(raw, registry, mediaDir) {
  const { version, items: rawItems } = raw ?? {};
  requireListening(version === comprehensionVersion && Array.isArray(rawItems) && rawItems.length >= 1 &&
    rawItems.length <= maximumItems, 'Проверьте версию и число заданий на понимание речи.');
  const reference = { sourceId: 'nihongoai-sensei-comprehension', version, chapterId: 'sensei-comprehension' };
  const { title, edition } = listeningEdition(registry, { ...reference, locator: 'knowledge/sensei-comprehension.json' });
  const items = rawItems.map((item, index) => {
    const { id, prompt, audio: audioSpec, expected, translation, explanation } = item ?? {};
    const expectedId = 'sensei-comprehension-' + String(index + 1).padStart(2, '0');
    requireListening(id === expectedId && [prompt, expected, translation, explanation].every(isText),
      'Некорректное задание на понимание речи ' + expectedId + '.');
    const audio = verifyAudioSpec(audioSpec, id + '.mp3');
    const accepted = comprehensionAnswerKeys(item.accepted, 1, id);
    const misconceptions = comprehensionAnswerKeys(item.misconceptions, 0, id);
    requireListening(accepted.has(comprehensionAnswerKey(expected)), 'Ожидаемый ответ отсутствует в ключах задания ' + id + '.');
    requireListening([...accepted].every(answer => !misconceptions.has(answer)), 'Пересекаются списки ответов задания ' + id + '.');
    const source = listeningItemSource(registry, { ...reference, fragmentId: id }, title, item, index);
    return { id, prompt, audio, accepted, misconceptions, expected, translation, explanation, source };
  });
  requireListening(edition.sha256 === assessmentContentHash(raw), 'Контрольная сумма манифеста понимания речи не совпадает с реестром.');
  const assets = new Map(items.map(({ audio }) => [audio.file, loadAudioAsset(mediaDir, audio)]));
  return { version, items, assets };
}

export function loadSenseiComprehension(filename, registry, mediaDir) {
  const raw = JSON.parse(readFileSync(filename, 'utf8').replace(/^\uFEFF/u, ''));
  return verifySenseiComprehension(raw, registry, mediaDir);
}

export function gradeSenseiRetell(item, answer) {
  if (typeof answer !== 'string' || answer.length > 240) return undefined;
  const lines = answer.replace(/\r\n/gu, '\n');
  if (!isSafeAnswer(lines.replaceAll('\n', ' '))) return undefined;
  const text = lines.normalize('NFKC').replace(/([,:])\p{Zs}*\n[\p{Zs}\n]*/gu, '$1 ');
  const parts = text.split(retellBoundary);
  const statuses = item.criteria.map(() => new Set());
  let hasStatement = false;
  let unresolved = false;
  for (let index = 0; index < parts.length; index += 2) {
    const key = normalizedComprehensionKey(parts[index]);
    if (key === undefined) continue;
    hasStatement = true;
    const boundary = parts[index + 1] ?? '';
    const possibleQuestionOrHesitation = boundary.includes('?') || boundary.includes('..');
    const recognized = possibleQuestionOrHesitation ? undefined : item.rubric.get(key);
    if (recognized) statuses[recognized.index].add(recognized.status);
    else unresolved = true;
  }
  if (!hasStatement) return undefined;
  const criteria = statuses.map(found => found.size === 1 ? [...found][0] : 'review');
  const correct = unresolved || criteria.includes('review') ? null : criteria.every(status => status === 'matched');
  return { correct, criteria };
}

export function verifySenseiRetell(raw, registry, mediaDir) {
  const { version, items: rawItems } = raw ?? {};
  requireListening(version === retellVersion && Array.isArray(rawItems) && rawItems.length >= 1 &&
    rawItems.length <= maximumItems, 'Проверьте версию и число заданий на пересказ.');
  const reference = { sourceId: 'nihongoai-sensei-retell', version, chapterId: 'sensei-retell' };
  const { title, edition } = listeningEdition(registry, { ...reference, locator: 'knowledge/sensei-retell.json' });
  const items = rawItems.map((item, index) => {
    const { id, prompt, audio: audioSpec, expected, translation, explanation, criteria: rawCriteria } = item ?? {};
    const expectedId = 'sensei-retell-' + String(index + 1).padStart(2, '0');
    requireListening(id === expectedId && [prompt, expected, translation, explanation].every(isText) &&
      Array.isArray(rawCriteria) && rawCriteria.length === 2, 'Некорректное задание на пересказ ' + expectedId + '.');
    const audio = verifyAudioSpec(audioSpec, id + '.mp3');
    const rubric = new Map();
    const criteria = rawCriteria.map((criterion, index) => {
      const { id: detailId, label, expected: detailExpected, audio: detailAudio } = criterion ?? {};
      const expectedDetailId = 'detail-' + (index + 1);
      requireListening(detailId === expectedDetailId && isText(label) && isText(detailExpected),
        'Некорректная деталь пересказа ' + id + '-' + expectedDetailId + '.');
      const audio = verifyAudioSpec(detailAudio, id + '-' + detailId + '.mp3');
      const accepted = comprehensionAnswerKeys(criterion.accepted, 1, id + '-' + detailId);
      const misconceptions = comprehensionAnswerKeys(criterion.misconceptions, 0, id + '-' + detailId);
      requireListening(accepted.has(comprehensionAnswerKey(detailExpected)), 'Ожидаемый ответ отсутствует в ключах детали ' + detailId + '.');
      for (const [status, keys] of [['matched', accepted], ['different', misconceptions]]) {
        for (const key of keys) {
          requireListening(!rubric.has(key), 'Пересекаются списки ответов пересказа ' + id + '.');
          rubric.set(key, { index, status });
        }
      }
      return { id: detailId, label, expected: detailExpected, audio };
    });
    requireListening(gradeSenseiRetell({ criteria, rubric }, expected)?.correct === true,
      'Ожидаемый пересказ должен содержать обе проверенные детали ' + id + '.');
    const source = listeningItemSource(registry, { ...reference, fragmentId: id }, title, item, index);
    return { id, prompt, audio, expected, translation, explanation, criteria, rubric, source };
  });
  requireListening(edition.sha256 === assessmentContentHash(raw), 'Контрольная сумма манифеста пересказа не совпадает с реестром.');
  const specs = items.flatMap(item => [item.audio, ...item.criteria.map(detail => detail.audio)]);
  const assets = new Map(specs.map(audio => [audio.file, loadAudioAsset(mediaDir, audio)]));
  return { version, items, assets };
}

export function loadSenseiRetell(filename, registry, mediaDir) {
  const raw = JSON.parse(readFileSync(filename, 'utf8').replace(/^\uFEFF/u, ''));
  return verifySenseiRetell(raw, registry, mediaDir);
}

export function verifySenseiColloquial(raw, registry, mediaDir) {
  const { version, items: rawItems } = raw ?? {};
  requireListening(version === colloquialVersion && Array.isArray(rawItems) && rawItems.length >= 1 &&
    rawItems.length <= maximumItems, 'Проверьте версию и число заданий на разговорные формы.');
  const reference = { sourceId: 'nihongoai-sensei-colloquial', version, chapterId: 'sensei-colloquial' };
  const { title, edition } = listeningEdition(registry, { ...reference, locator: 'knowledge/sensei-colloquial.json' });
  const items = rawItems.map((item, index) => {
    const { id, prompt, audio: audioSpec, options: rawOptions, answerId, translation, explanation, form } = item ?? {};
    const expectedId = 'sensei-colloquial-' + String(index + 1).padStart(2, '0');
    requireListening(id === expectedId && [prompt, translation, explanation].every(isText),
      'Некорректное задание на разговорные формы ' + expectedId + '.');
    const audio = verifyAudioSpec(audioSpec, id + '.mp3');
    const options = verifyOptions(rawOptions, answerId, id);
    const { short, full, audio: fullAudioSpec } = form ?? {};
    const shortKey = dictationAnswerKey(short);
    const fullKey = dictationAnswerKey(full);
    requireListening(shortKey && fullKey && short === short.trim() && full === full.trim() && shortKey !== fullKey,
      'Укажите разные разговорную и полную формы ' + id + '.');
    const fullAudio = verifyAudioSpec(fullAudioSpec, id + '-full.mp3');
    const start = audio.transcript.indexOf(short);
    requireListening(start !== -1 && audio.transcript.indexOf(short, start + 1) === -1 &&
      fullAudio.transcript === audio.transcript.slice(0, start) + full + audio.transcript.slice(start + short.length),
    'Расшифровка полной формы должна отличаться ровно одной заменой ' + id + '.');
    requireListening(audio.sha256 !== fullAudio.sha256, 'Для полной формы нужна отдельная запись ' + id + '.');
    const source = listeningItemSource(registry, { ...reference, fragmentId: id }, title, item, index);
    return { id, prompt, audio, options, answerId, translation, explanation, form: { short, full, audio: fullAudio }, source };
  });
  requireListening(edition.sha256 === assessmentContentHash(raw), 'Контрольная сумма манифеста разговорных форм не совпадает с реестром.');
  const specs = items.flatMap(item => [item.audio, item.form.audio]);
  const assets = new Map(specs.map(audio => [audio.file, loadAudioAsset(mediaDir, audio)]));
  return { version, items, assets };
}

export function loadSenseiColloquial(filename, registry, mediaDir) {
  const raw = JSON.parse(readFileSync(filename, 'utf8').replace(/^\uFEFF/u, ''));
  return verifySenseiColloquial(raw, registry, mediaDir);
}

export function verifySenseiNoise(raw, registry, mediaDir) {
  const { version, items: rawItems } = raw ?? {};
  requireListening(version === noiseVersion && Array.isArray(rawItems) && rawItems.length >= 1 &&
    rawItems.length <= maximumItems, 'Проверьте версию и число заданий с фоновым шумом.');
  const reference = { sourceId: 'nihongoai-sensei-noise', version, chapterId: 'sensei-noise' };
  const { title, edition } = listeningEdition(registry, { ...reference, locator: 'knowledge/sensei-noise.json' });
  const items = rawItems.map((item, index) => {
    const { id, prompt, audio: audioSpec, options: rawOptions, answerId, translation, explanation,
      noise, cleanAudio: cleanAudioSpec } = item ?? {};
    const expectedId = 'sensei-noise-' + String(index + 1).padStart(2, '0');
    requireListening(id === expectedId && [prompt, translation, explanation].every(isText),
      'Некорректное задание с фоновым шумом ' + expectedId + '.');
    const { kind, snrDb } = noise ?? {};
    requireListening(['cafe', 'station', 'street'].includes(kind) && Number.isFinite(snrDb) && snrDb >= 10 && snrDb <= 18,
      'Некорректный вид или уровень фонового шума ' + id + '.');
    const options = verifyOptions(rawOptions, answerId, id);
    const audio = verifyAudioSpec(audioSpec, id + '.mp3');
    const cleanAudio = verifyAudioSpec(cleanAudioSpec, id + '-clean.mp3');
    requireListening(audio.transcript === cleanAudio.transcript && audio.durationMs === cleanAudio.durationMs,
      'Расшифровка и длительность записей с шумом и без него должны совпадать ' + id + '.');
    requireListening(audio.sha256 !== cleanAudio.sha256, 'Для чистой версии нужна отдельная запись ' + id + '.');
    const source = listeningItemSource(registry, { ...reference, fragmentId: id }, title, item, index);
    return { id, prompt, audio, options, answerId, translation, explanation, noise: { kind, snrDb }, cleanAudio, source };
  });
  requireListening(edition.sha256 === assessmentContentHash(raw), 'Контрольная сумма манифеста фонового шума не совпадает с реестром.');
  const specs = items.flatMap(item => [item.audio, item.cleanAudio]);
  const assets = new Map(specs.map(audio => [audio.file, loadAudioAsset(mediaDir, audio)]));
  return { version, items, assets };
}

export function loadSenseiNoise(filename, registry, mediaDir) {
  const raw = JSON.parse(readFileSync(filename, 'utf8').replace(/^\uFEFF/u, ''));
  return verifySenseiNoise(raw, registry, mediaDir);
}

export function verifySenseiListeningTranslations(raw, banks, registry) {
  const { version, items } = raw ?? {};
  requireListening(version === translationsVersion && Array.isArray(items) &&
    items.length === banks.reduce((total, bank) => total + bank.items.length, 0),
  'Пакет переводов должен покрывать все задания аудирования и диктанта.');
  const reference = { sourceId: 'nihongoai-sensei-listening-translations', version, chapterId: 'sensei-listening-translations' };
  const { title, edition } = listeningEdition(registry, { ...reference, locator: 'knowledge/sensei-listening-translations.json' });
  const originals = new Map(banks.map(bank => [bank.version, new Map(bank.items.map(item => [item.id, item.audio.transcript]))]));
  const translations = new Map(banks.map(bank => [bank.version, new Map()]));
  for (const [index, item] of items.entries()) {
    const { id, version: itemVersion, transcript, translation, explanation } = item ?? {};
    const bank = originals.get(itemVersion);
    requireListening(isId(id) && bank?.has(id) && transcript === bank.get(id),
      'Перевод должен ссылаться на точную версию, задание и расшифровку ' + (index + 1) + '.');
    const translated = translations.get(itemVersion);
    requireListening(!translated.has(id), 'Повтор перевода задания ' + id + '.');
    requireListening(isText(translation) && translation === translation.trim() && /[а-яё]/iu.test(translation) &&
      !unsafeAnswer.test(translation), 'Укажите русский перевод задания ' + id + '.');
    const dictation = itemVersion === dictationVersion;
    const validExplanation = isText(explanation) && explanation === explanation.trim() && /[а-яё]/iu.test(explanation) &&
      !unsafeAnswer.test(explanation) && !normalizedComprehensionKey(explanation).includes(normalizedComprehensionKey(translation));
    requireListening(explanation === undefined ? !dictation : validExplanation,
      'Укажите отдельное пояснение без полного перевода задания ' + id + '.');
    listeningItemSource(registry, { ...reference, fragmentId: id }, title, item, index);
    translated.set(id, { translation, ...(dictation ? { explanation } : {}) });
  }
  requireListening(edition.sha256 === assessmentContentHash(raw), 'Контрольная сумма пакета переводов не совпадает с реестром.');
  return translations;
}

export function loadSenseiListeningTranslations(filename, banks, registry) {
  const raw = JSON.parse(readFileSync(filename, 'utf8').replace(/^\uFEFF/u, ''));
  return verifySenseiListeningTranslations(raw, banks, registry);
}
