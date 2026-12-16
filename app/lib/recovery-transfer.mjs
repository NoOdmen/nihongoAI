import { archiveTransferPrompt } from './recovery-prompt-history.mjs';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { assessmentContentHash } from './course-assessment.mjs';
import { phraseWithOptionalPunctuation as phraseKey } from './answer-format.mjs';
import { normalizeAnswer, validateExercise } from './course.mjs';
import { recoveryPracticeKey, registerRecoveryReadingSpellings } from './recovery-practice.mjs';
import { allowsSourceAssessment, findSourceFragment } from './source-registry.mjs';

const minna17TransferFile = 'recovery-n4-minna-17-transfer.json';
const minna18TransferFile = 'recovery-n4-minna-18-transfer.json';
const minna19TransferFile = 'recovery-n4-minna-19-transfer.json';
const minna37TransferFiles = new Set([20, 21, 22].map(lesson => `recovery-n4-minna-${lesson}-transfer.json`));
const minna38TransferFiles = new Set([23, 24, 25].map(lesson => `recovery-n4-minna-${lesson}-transfer.json`));
const minna39TransferFiles = new Set([26, 27, 28].map(lesson => `recovery-n4-minna-${lesson}-transfer.json`));
const minna40TransferFiles = new Set([29, 30, 31].map(lesson => `recovery-n4-minna-${lesson}-transfer.json`));
const minna41TransferFiles = new Set([32, 33, 34].map(lesson => `recovery-n4-minna-${lesson}-transfer.json`));
const minna42TransferFiles = new Set([35, 36, 37].map(lesson => `recovery-n4-minna-${lesson}-transfer.json`));
const minna43TransferFiles = new Set([38, 39, 40].map(lesson => `recovery-n4-minna-${lesson}-transfer.json`));
const minna44TransferFiles = new Set([41, 42, 43].map(lesson => `recovery-n4-minna-${lesson}-transfer.json`));
const minna45TransferFiles = new Set([44, 45, 46].map(lesson => `recovery-n4-minna-${lesson}-transfer.json`));
const minna46TransferFiles = new Set([47, 48, 49].map(lesson => `recovery-n4-minna-${lesson}-transfer.json`));
const minna50TransferFile = 'recovery-n4-minna-50-transfer.json';
const readingSpellingExercises = new Map([
  [minna18TransferFile, 'recovery-transfer-n4-minna-18'],
  [minna19TransferFile, 'recovery-transfer-n4-minna-19'],
]);

export const recoveryTransferFiles = Object.freeze([
  'recovery-transfer.json',
  'recovery-transfer-place.json',
  'recovery-transfer-means.json',
  'recovery-transfer-adjective.json',
  'recovery-transfer-quantity.json',
  'recovery-transfer-comparison.json',
  'recovery-transfer-identity.json',
  'recovery-transfer-routine.json',
  'recovery-transfer-journey.json',
  'recovery-transfer-invitation.json',
  'recovery-transfer-preference.json',
  'recovery-transfer-location.json',
  'recovery-transfer-advanced-writing.json',
  'recovery-transfer-intermediate-writing.json',
  'recovery-transfer-n5-n2-n1-writing.json',
  'recovery-transfer-n4-requests.json',
  'recovery-transfer-n5-daily.json',
  'recovery-transfer-n4-permission.json',
  'recovery-transfer-n3-n2-conditions.json',
  'recovery-transfer-n5-movement-menus.json',
  'recovery-transfer-n5-kana.json',
  'recovery-n5-wishes-transfer.json',
  'recovery-n4-minna-14-transfer.json',
  'recovery-n4-minna-15-transfer.json',
  'recovery-n4-minna-16-transfer.json',
  minna17TransferFile,
  minna18TransferFile,
  minna19TransferFile,
  ...minna37TransferFiles,
  ...minna38TransferFiles,
  ...minna39TransferFiles,
  ...minna40TransferFiles,
  ...minna41TransferFiles,
  ...minna42TransferFiles,
  ...minna43TransferFiles,
  ...minna44TransferFiles,
  ...minna45TransferFiles,
  ...minna46TransferFiles,
  minna50TransferFile,
]);
const isId = value => typeof value === 'string' && /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u.test(value);
const isText = value => typeof value === 'string' && value.isWellFormed() && Boolean(value.trim());
const japanese = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const writtenTransferSkills = ['grammar', 'reading', 'writing'];

function requireTransfer(condition, reason) {
  if (!condition) throw new Error('Отложенная проверка темы. ' + reason);
}

function bindReadingSpellings(file, exercise) {
  if (!Object.hasOwn(exercise, 'allowedReadings')) return;
  const { id, prompt, answers, allowedReadings } = exercise;
  requireTransfer(readingSpellingExercises.get(file) === id &&
    Array.isArray(allowedReadings) && allowedReadings.length > 0 && allowedReadings.length <= 8,
    'Для этого задания допустимые чтения не зарегистрированы.');
  const glosses = [...prompt.matchAll(/([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+)（([ぁ-ゖ]+)）/gu)];
  const keys = answers.map(phraseKey);
  const pairs = [];
  const overlaps = (a, b) => a.includes(b) || b.includes(a);
  for (const pair of allowedReadings) {
    requireTransfer(Array.isArray(pair) && pair.length === 2, 'Ожидается пара написания и чтения.');
    const [written, reading] = pair;
    requireTransfer(typeof written === 'string' && /^\p{Script=Han}+$/u.test(written) && written.normalize('NFKC') === written &&
      typeof reading === 'string' && /^[ぁ-ゖ]+$/u.test(reading), 'Проверьте японскую лексему и её чтение.');
    const gloss = written + '（' + reading + '）';
    const matches = glosses.filter(([, word, kana]) => word === written || kana === reading);
    requireTransfer(matches.length === 1 && matches[0][0] === gloss &&
      !pairs.some(([word, kana]) => overlaps(written, word) || overlaps(reading, kana)) &&
      keys.some(key => key.includes(written)) && keys.every(key => !key.includes(reading)),
    'Неоднозначная словарная опора ' + gloss + '.');
    pairs.push(pair);
  }
  registerRecoveryReadingSpellings(exercise, pairs);
}

function requiredPractice(topic, practice) {
  const { id: topicId, skillIds } = topic;
  requireTransfer(skillIds.includes('reading') && skillIds.includes('writing'),
    'Для письменной проверки нужны чтение и письмо: ' + topicId + '.');
  const requiredSkills = writtenTransferSkills.filter(skillId => skillIds.includes(skillId));
  return requiredSkills.map(skillId => {
    const block = practice.byTopicSkill.get(recoveryPracticeKey(topicId, skillId));
    requireTransfer(block?.topicId === topicId && block.skillId === skillId && isId(block.id) && isId(block.version),
      'Отсутствует актуальный блок для ' + topicId + '/' + skillId + '.');
    return { id: block.id, version: block.version, skillId };
  });
}

function loadTransferCatalog(directory, file, registry, recoveryBank, practice, { byExercise, byTopic }) {
  const sourceId = 'nihongoai-' + file.replace(/\.json$/u, '');
  const content = JSON.parse(readFileSync(join(directory, file), 'utf8').replace(/^\uFEFF/u, ''));
  const { version, units } = content ?? {};
  const source = registry.sources.find(item => item.id === sourceId);
  const edition = source?.editions.find(item => item.version === version);
  requireTransfer(isId(version) && Array.isArray(units) && units.length > 0 &&
    source?.format === 'json' && edition?.locator === 'knowledge/' + file, 'Выпуск не зарегистрирован по ожидаемому пути.');

  for (const [index, unit] of units.entries()) {
    const { topicId, title, intro, exercise } = unit ?? {};
    const topic = recoveryBank.topics.get(topicId);
    requireTransfer(isId(topicId) && topic && !byTopic.has(topicId) && [title, intro].every(isText),
      'Проверьте тему переноса ' + topicId + '.');
    const id = exercise?.id;
    requireTransfer(isId(id) && !byExercise.has(id) && !recoveryBank.questions.has(id) &&
      exercise.kind === 'input' && exercise.ja === '' && exercise.reviewUnlisted === true &&
      (exercise.multiline === undefined || exercise.multiline === true) &&
      ['options', 'audio', 'spoken', 'tutorHint'].every(key => !Object.hasOwn(exercise, key)),
      'Для темы ' + topicId + ' нужен самостоятельный письменный ответ.');
    validateExercise(exercise);
    const { prompt, explanation, answers } = exercise;
    requireTransfer([prompt, explanation].every(isText) && answers.length >= 2 &&
      answers.every(answer => isText(answer) && answer.length <= 240 &&
        japanese.test(answer) && !prompt.includes(answer) && !intro.includes(answer)) &&
      new Set(answers.map(normalizeAnswer)).size === answers.length,
      'Проверьте условие и варианты ответа ' + id + '.');

    const reference = { sourceId, version, chapterId: topic.level.toLowerCase(), fragmentId: id };
    const match = findSourceFragment(registry, reference);
    requireTransfer(allowsSourceAssessment(match, { bundled: true }), 'Для ' + id + ' отсутствует допуск.');
    const { position, sha256 } = match.fragment;
    requireTransfer(position.kind === 'json-pointer' && position.pointer === '/units/' + index + '/exercise' &&
      sha256 === assessmentContentHash(exercise), 'Задание ' + id + ' не совпадает с зарегистрированным фрагментом.');
    bindReadingSpellings(file, exercise);
    const check = {
      topicId, title, intro, exercise, version,
      source: { ...reference, position, title: source.title },
      requiredBlocks: requiredPractice(topic, practice),
    };
    byExercise.set(id, check);
    byTopic.set(topicId, check);
  }
  requireTransfer(edition.sha256 === assessmentContentHash(content), 'Контрольная сумма выпуска не совпадает с реестром.');
}

export function loadRecoveryTransfers(directory, registry, recoveryBank, practice) {
  const checks = { byExercise: new Map(), byTopic: new Map() };
  for (const file of recoveryTransferFiles) {
    if (file === minna17TransferFile && ['recovery-v32', 'recovery-v33'].includes(recoveryBank.version)) continue;
    if (file === minna18TransferFile && ['recovery-v32', 'recovery-v33', 'recovery-v34'].includes(recoveryBank.version)) continue;
    if (file === minna19TransferFile && ['recovery-v32', 'recovery-v33', 'recovery-v34', 'recovery-v35'].includes(recoveryBank.version)) continue;
    if (minna37TransferFiles.has(file) &&
        ['recovery-v32', 'recovery-v33', 'recovery-v34', 'recovery-v35', 'recovery-v36'].includes(recoveryBank.version)) continue;
    if (minna38TransferFiles.has(file) &&
        ['recovery-v32', 'recovery-v33', 'recovery-v34', 'recovery-v35', 'recovery-v36', 'recovery-v37'].includes(recoveryBank.version)) continue;
    if (minna39TransferFiles.has(file) &&
        ['recovery-v32', 'recovery-v33', 'recovery-v34', 'recovery-v35', 'recovery-v36', 'recovery-v37', 'recovery-v38']
          .includes(recoveryBank.version)) continue;
    if (minna40TransferFiles.has(file) &&
        ['recovery-v32', 'recovery-v33', 'recovery-v34', 'recovery-v35', 'recovery-v36', 'recovery-v37', 'recovery-v38',
          'recovery-v39'].includes(recoveryBank.version)) continue;
    if (minna41TransferFiles.has(file) &&
        ['recovery-v32', 'recovery-v33', 'recovery-v34', 'recovery-v35', 'recovery-v36', 'recovery-v37', 'recovery-v38',
          'recovery-v39', 'recovery-v40'].includes(recoveryBank.version)) continue;
    if (minna42TransferFiles.has(file) &&
        ['recovery-v32', 'recovery-v33', 'recovery-v34', 'recovery-v35', 'recovery-v36', 'recovery-v37', 'recovery-v38',
          'recovery-v39', 'recovery-v40', 'recovery-v41'].includes(recoveryBank.version)) continue;
    if (minna43TransferFiles.has(file) &&
        ['recovery-v32', 'recovery-v33', 'recovery-v34', 'recovery-v35', 'recovery-v36', 'recovery-v37', 'recovery-v38',
          'recovery-v39', 'recovery-v40', 'recovery-v41', 'recovery-v42'].includes(recoveryBank.version)) continue;
    if (minna44TransferFiles.has(file) &&
        ['recovery-v32', 'recovery-v33', 'recovery-v34', 'recovery-v35', 'recovery-v36', 'recovery-v37', 'recovery-v38',
          'recovery-v39', 'recovery-v40', 'recovery-v41', 'recovery-v42', 'recovery-v43'].includes(recoveryBank.version)) continue;
    if (minna45TransferFiles.has(file) &&
        ['recovery-v32', 'recovery-v33', 'recovery-v34', 'recovery-v35', 'recovery-v36', 'recovery-v37', 'recovery-v38',
          'recovery-v39', 'recovery-v40', 'recovery-v41', 'recovery-v42', 'recovery-v43', 'recovery-v44'].includes(recoveryBank.version)) continue;
    if (minna46TransferFiles.has(file) &&
        ['recovery-v32', 'recovery-v33', 'recovery-v34', 'recovery-v35', 'recovery-v36', 'recovery-v37', 'recovery-v38',
          'recovery-v39', 'recovery-v40', 'recovery-v41', 'recovery-v42', 'recovery-v43', 'recovery-v44', 'recovery-v45']
          .includes(recoveryBank.version)) continue;
    if (file === minna50TransferFile &&
        ['recovery-v32', 'recovery-v33', 'recovery-v34', 'recovery-v35', 'recovery-v36', 'recovery-v37', 'recovery-v38',
          'recovery-v39', 'recovery-v40', 'recovery-v41', 'recovery-v42', 'recovery-v43', 'recovery-v44', 'recovery-v45',
          'recovery-v46'].includes(recoveryBank.version)) continue;
    loadTransferCatalog(directory, file, registry, recoveryBank, practice, checks);
  }
  for (const { exercise } of checks.byExercise.values()) archiveTransferPrompt(recoveryBank.version, exercise);
  return checks;
}

export function publicRecoveryTransfer(check) {
  const { topicId, title, intro, version: checkVersion, exercise: { id, kind, prompt, ja, multiline } } = check;
  return { id: topicId, title, intro, examples: [],
    exercises: [{ id, kind, prompt, ja, checkVersion, ...(multiline ? { multiline: true } : {}) }] };
}
