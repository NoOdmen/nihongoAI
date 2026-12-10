import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { assessmentContentHash } from './course-assessment.mjs';
import { allowsSourceAssessment, findSourceFragment } from './source-registry.mjs';

const sourceId = 'nihongoai-sensei-listening';
const chapterId = 'cafe-listening';
const locator = 'knowledge/sensei-listening.json';
const maximumAudioBytes = 256 * 1024;
const maximumDurationMs = 15000;
const maximumItems = 24;
const idPattern = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;
const digestPattern = /^[0-9a-f]{64}$/u;
const japanese = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const isId = value => typeof value === 'string' && value.length <= 64 && idPattern.test(value);
const isText = value => typeof value === 'string' && value.length <= 500 && value.isWellFormed() &&
  Boolean(value.trim()) && !/[\x00-\x1f\x7f]/u.test(value);
const labelKey = label => label.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();

function requireListening(condition, message) {
  if (!condition) throw new Error('Аудирование Sensei. ' + message);
}

function verifyAudioSpec(spec, expectedFile) {
  const { file, durationMs, sha256, transcript, label } = spec ?? {};
  requireListening(file === expectedFile && typeof sha256 === 'string' && digestPattern.test(sha256),
    'Некорректное имя файла или SHA-256 аудио ' + expectedFile + '.');
  requireListening(Number.isSafeInteger(durationMs) && durationMs > 0 && durationMs <= maximumDurationMs,
    'Некорректная длительность аудио ' + file + '.');
  requireListening(isText(transcript) && japanese.test(transcript) && isText(label),
    'Укажите японскую расшифровку и подпись аудио ' + file + '.');
  return { file, durationMs, sha256, transcript, label, url: '/audio/' + file };
}

function loadAudioAsset(mediaDir, { file, sha256 }) {
  const path = join(mediaDir, file);
  requireListening(lstatSync(path, { throwIfNoEntry: false })?.isFile(),
    'Нет обычного файла аудио ' + file + '.');
  const descriptor = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const info = fstatSync(descriptor);
    requireListening(info.isFile() && info.size > 0 && info.size <= maximumAudioBytes,
      'Размер аудио за допустимыми пределами ' + file + '.');
    const bytes = Buffer.alloc(info.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const count = readSync(descriptor, bytes, offset, bytes.length - offset, offset);
      if (count === 0) break;
      offset += count;
    }
    requireListening(offset === info.size, 'Размер аудио изменился при чтении ' + file + '.');
    const asset = bytes.subarray(0, offset);
    requireListening(createHash('sha256').update(asset).digest('hex') === sha256,
      'Контрольная сумма аудио не совпадает с манифестом ' + file + '.');
    return asset;
  } finally {
    closeSync(descriptor);
  }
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

  const source = registry?.sources?.find(candidate => candidate.id === sourceId);
  const edition = source?.editions.find(candidate => candidate.version === version);
  requireListening(source?.format === 'json' && isText(source.title) && edition?.locator === locator,
    'Версия не зарегистрирована по ожидаемому пути.');
  const foundIds = new Set();
  const items = rawItems.map((item, index) => {
    const { id, prompt, audio: audioSpec, options: rawOptions, answerId, explanation } = item ?? {};
    requireListening(isId(id) && id.startsWith('cafe-listening-') && !foundIds.has(id) &&
      isText(prompt) && isText(explanation), 'Некорректный заголовок или повтор идентификатора задания ' + (index + 1) + '.');
    foundIds.add(id);
    const options = verifyOptions(rawOptions, answerId, id);
    const audio = verifyAudioSpec(audioSpec, id + '.mp3');
    const reference = { sourceId, version, chapterId, fragmentId: id };
    const match = findSourceFragment(registry, reference);
    requireListening(allowsSourceAssessment(match, { bundled: true }), 'Нет допуска к заданию ' + id + '.');
    const { position, sha256 } = match.fragment;
    requireListening(position.kind === 'json-pointer' && position.pointer === '/items/' + index &&
      sha256 === assessmentContentHash(item), 'Задание не совпадает с зарегистрированным фрагментом ' + id + '.');
    return { id, prompt, audio, options, answerId, explanation, source: { ...reference, position, title: source.title } };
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
