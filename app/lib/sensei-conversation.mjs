import { readFileSync } from 'node:fs';
import { assessmentContentHash } from './course-assessment.mjs';
import { loadAudioAsset, verifyAudioSpec } from './lesson-audio.mjs';
import { speakingKey } from './recovery-speaking.mjs';
import { allowsSourceAssessment, findSourceFragment } from './source-registry.mjs';

const sourceId = 'nihongoai-sensei-conversation';
const sceneId = 'tea-followup';
const sceneVersion = 'sensei-conversation-v1';
const locator = 'knowledge/sensei-conversation.json';
const stepIds = ['order-tea', 'takeaway', 'no-sugar'];
const japanese = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const isText = (value, limit = 500) => typeof value === 'string' && value.length <= limit &&
  value.isWellFormed() && Boolean(value.trim()) && !/[\x00-\x1f\x7f]/u.test(value);
const isAnswer = value => isText(value, 240) && japanese.test(value);

function requireConversation(condition, message) {
  if (!condition) throw new Error('Диалог Sensei в кафе. ' + message);
}

export function gradeSenseiConversation(step, answer) {
  if (!isAnswer(answer) || !Array.isArray(step?.answers) || !Array.isArray(step.wrongAnswers)) return null;
  const key = speakingKey(answer);
  if (!japanese.test(key)) return null;
  if (step.answers.some(candidate => speakingKey(candidate) === key)) return 'accepted';
  if (step.wrongAnswers.some(candidate => speakingKey(candidate) === key)) return 'retry';
  return 'review';
}

function verifyLine(line, audioSpec, expectedFile) {
  const { ja, ru } = line ?? {};
  requireConversation(isText(ja) && isText(ru), 'Укажите реплику сотрудника и перевод.');
  const audio = verifyAudioSpec(audioSpec, expectedFile);
  requireConversation(ja === audio.transcript, 'Озвучка должна совпадать с репликой сотрудника.');
  return { ja, ru, audio };
}

function verifyRubric(step, id) {
  const { instruction, hint, explanation, acceptedContext, answers, wrongAnswers } = step;
  requireConversation([instruction, hint, explanation, acceptedContext].every(value => isText(value)),
    'Нет условия, подсказки, объяснения или ожидаемого смысла в шаге ' + id + '.');
  requireConversation(Array.isArray(answers) && answers.length >= 3 && answers.length <= 64 &&
    Array.isArray(wrongAnswers) && wrongAnswers.length >= 2 && wrongAnswers.length <= 64 &&
    [...answers, ...wrongAnswers].every(isAnswer), 'Укажите подходящие реплики и смысловые ошибки в шаге ' + id + '.');
  const keys = [...answers, ...wrongAnswers].map(speakingKey);
  requireConversation(new Set(keys).size === keys.length, 'Варианты ответа и ошибки пересекаются в шаге ' + id + '.');
  const instructionKey = speakingKey(instruction);
  const hintKey = speakingKey(hint);
  requireConversation(keys.every(key => !instructionKey.includes(key) && !hintKey.includes(key)),
    'Условие или подсказка раскрывает готовую реплику в шаге ' + id + '.');
  return { instruction, hint, explanation, acceptedContext, answers, wrongAnswers };
}

export function verifySenseiConversation(raw, cafe, cafeListening, registry, mediaDir) {
  const { id, version, title, steps: rawSteps, closing: closingLink } = raw ?? {};
  requireConversation(id === sceneId && version === sceneVersion && isText(title) &&
    Array.isArray(rawSteps) && rawSteps.length === stepIds.length, 'Проверьте версию, сцену и число шагов.');
  requireConversation(cafe?.id === 'tea-order' && cafeListening?.version === 'sensei-listening-v1' &&
    rawSteps[0]?.line === 'cafe-opening' && closingLink === 'cafe-closing',
    'Приветствие и подтверждение должны ссылаться на исходную сцену.');

  const opening = verifyLine(cafe.opening, cafeListening.opening, 'cafe-opening.mp3');
  const closing = verifyLine(cafe.closing, cafeListening.closing, 'cafe-closing.mp3');
  const steps = rawSteps.map((step, index) => {
    const stepId = stepIds[index];
    requireConversation(step?.id === stepId, 'Некорректный порядок или идентификатор шага ' + (index + 1) + '.');
    const line = index === 0 ? opening : verifyLine(step.line, step.line?.audio, 'cafe-conversation-' + stepId + '.mp3');
    return { id: stepId, line, ...verifyRubric(step, stepId) };
  });
  const matches = steps.map((step, index) => {
    const match = findSourceFragment(registry, { sourceId, version, chapterId: id, fragmentId: step.id });
    requireConversation(allowsSourceAssessment(match, { bundled: true }) && match.source.format === 'json' &&
      match.edition.locator === locator, 'Нет допуска к шагу ' + step.id + '.');
    const { position, sha256 } = match.fragment;
    requireConversation(position.kind === 'json-pointer' && position.pointer === '/steps/' + index &&
      sha256 === assessmentContentHash(rawSteps[index]), 'Шаг не совпадает с зарегистрированным фрагментом ' + step.id + '.');
    return match;
  });
  requireConversation(matches[0].edition.sha256 === assessmentContentHash(raw), 'Контрольная сумма выпуска не совпадает с реестром.');

  const baseAnswers = cafe.exercise?.answers ?? [];
  requireConversation(baseAnswers.some(answer => gradeSenseiConversation(steps[0], answer) === 'accepted'),
    'У первого заказа должен быть проверенный вариант из исходной сцены.');
  const specs = steps.slice(1).map(step => step.line.audio);
  const assets = new Map(specs.map(audio => [audio.file, loadAudioAsset(mediaDir, audio)]));
  return { id, version, title, steps, closing, assets };
}

export function loadSenseiConversation(file, cafe, cafeListening, registry, mediaDir) {
  const raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''));
  return verifySenseiConversation(raw, cafe, cafeListening, registry, mediaDir);
}
