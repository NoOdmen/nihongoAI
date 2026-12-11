import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { assessmentContentHash } from './course-assessment.mjs';
import { normalizeAnswer, validateExercise } from './course.mjs';
import { recoveryPracticeKey } from './recovery-practice.mjs';
import { allowsSourceAssessment, findSourceFragment } from './source-registry.mjs';

const catalogs = [
  { file: 'recovery-transfer.json', sourceId: 'nihongoai-recovery-transfer' },
  { file: 'recovery-transfer-place.json', sourceId: 'nihongoai-recovery-transfer-place' },
  { file: 'recovery-transfer-means.json', sourceId: 'nihongoai-recovery-transfer-means' },
  { file: 'recovery-transfer-adjective.json', sourceId: 'nihongoai-recovery-transfer-adjective' },
  { file: 'recovery-transfer-quantity.json', sourceId: 'nihongoai-recovery-transfer-quantity' },
  { file: 'recovery-transfer-comparison.json', sourceId: 'nihongoai-recovery-transfer-comparison' },
];
export const recoveryTransferFiles = catalogs.map(({ file }) => file);
const isId = value => typeof value === 'string' && /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u.test(value);
const isText = value => typeof value === 'string' && value.isWellFormed() && Boolean(value.trim());
const japanese = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

function requireTransfer(condition, reason) {
  if (!condition) throw new Error('Отложенная проверка темы. ' + reason);
}

function requiredPractice(topic, practice) {
  const { id: topicId, skillIds } = topic;
  const blocks = skillIds.map(skillId => {
    const block = practice.byTopicSkill.get(recoveryPracticeKey(topicId, skillId));
    requireTransfer(block?.topicId === topicId && block.skillId === skillId && isId(block.id) && isId(block.version),
      'Отсутствует актуальный блок для ' + topicId + '/' + skillId + '.');
    return { id: block.id, version: block.version };
  });
  const availableCount = [...practice.byTopicSkill.values()].filter(block => block.topicId === topicId).length;
  requireTransfer(blocks.length > 0 && blocks.length === availableCount && new Set(blocks.map(block => block.id)).size === blocks.length,
    'Неверное количество блоков темы ' + topicId + '.');
  return blocks;
}

function loadTransferCatalog(directory, { file, sourceId }, registry, recoveryBank, practice, { byExercise, byTopic }) {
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
  for (const catalog of catalogs) {
    loadTransferCatalog(directory, catalog, registry, recoveryBank, practice, checks);
  }
  return checks;
}

export function publicRecoveryTransfer(check) {
  const { topicId, title, intro, version: checkVersion, exercise: { id, kind, prompt, ja } } = check;
  return { id: topicId, title, intro, examples: [], exercises: [{ id, kind, prompt, ja, checkVersion }] };
}
