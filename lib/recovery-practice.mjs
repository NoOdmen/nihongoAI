import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { assessmentContentHash } from './course-assessment.mjs';
import { grade, normalizeAnswer, validateExercise } from './course.mjs';
import { hasClockNotationPolicy, normalizeClockHours, phraseWithOptionalPunctuation as phraseKey } from './answer-format.mjs';
import { publicLessonAudio } from './lesson-audio.mjs';
import { recoveryScreen } from './recovery-bank.mjs';
import { verifySpeakingExercise } from './recovery-speaking.mjs';
import { allowsSourceAssessment, findSourceFragment } from './source-registry.mjs';

const catalogs = [
  { file: 'recovery-practice-basics.json', sourceId: 'nihongoai-recovery-practice-basics', levels: ['N5', 'N4', 'N3'] },
  { file: 'recovery-practice-advanced.json', sourceId: 'nihongoai-recovery-practice-advanced', levels: ['N2', 'N1'] },
];
const isId = value => typeof value === 'string' && /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u.test(value);
const isText = value => typeof value === 'string' && value.isWellFormed() && Boolean(value.trim());
export const recoveryPracticeKey = (topicId, skillId) => topicId + ':' + skillId;

function requirePractice(condition, message) {
  if (!condition) throw new Error('Восстановление навыков. ' + message);
}

export function gradeRecoveryPractice(exercise, answer) {
  if (!exercise.reviewUnlisted) {
    const spelling = exercise.acceptsKanaWidth && typeof answer === 'string' && /^[ｼﾂｿﾝ]$/u.test(answer.trim())
      ? answer.trim().normalize('NFKC') : answer;
    const correct = grade(exercise, spelling);
    return correct === null ? null : correct ? 'correct' : 'incorrect';
  }
  if (!isText(answer) || answer.length > 240 ||
      !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(answer)) return null;
  const key = hasClockNotationPolicy(exercise.id) ? value => normalizeClockHours(phraseKey(value)) : phraseKey;
  const phrase = key(answer);
  return exercise.answers.some(accepted => key(accepted) === phrase) ? 'correct' : 'review';
}

export function loadRecoveryPractice(directory, diagnostic, registry, expansions = []) {
  const blocks = new Map();
  const byTopicSkill = new Map();
  const usedIds = new Set(diagnostic.questions.keys());
  const usedScreens = new Set();
  const requiredPairs = new Set();
  for (const question of diagnostic.questions.values()) {
    usedScreens.add(recoveryScreen(question));
    requiredPairs.add(recoveryPracticeKey(question.topicId, question.skillId));
  }

  function registerId(id) {
    requirePractice(isId(id) && !usedIds.has(id), 'Повтор или неверный идентификатор: ' + id);
    usedIds.add(id);
  }

  for (const { file, sourceId, levels, readAudio, speaking } of [...catalogs, ...expansions]) {
    const raw = JSON.parse(readFileSync(join(directory, file), 'utf8').replace(/^\uFEFF/u, ''));
    const { version, blocks: items } = raw ?? {};
    const source = registry.sources.find(item => item.id === sourceId);
    const edition = source?.editions.find(item => item.version === version);
    requirePractice(isId(version) && Array.isArray(items) && items.length &&
      source?.format === 'json' && edition?.locator === 'knowledge/' + file, 'Нет зарегистрированного выпуска: ' + file);

    for (const [index, rawBlock] of items.entries()) {
      const { id, topicId, skillId, title, explanation, example, exercise } = rawBlock ?? {};
      registerId(id);
      registerId(exercise?.id);
      const topic = diagnostic.topics.get(topicId);
      const key = recoveryPracticeKey(topicId, skillId);
      requirePractice(topic && levels.includes(topic.level) && requiredPairs.has(key) && !byTopicSkill.has(key),
        'Нет соответствующей диагностической пары или блок уже существует: ' + id);
      requirePractice([title, explanation, example?.ja, example?.ru].every(isText), 'Неполное объяснение или пример: ' + id);
      validateExercise(exercise);
      const listening = skillId === 'listening';
      requirePractice(speaking ? skillId === 'speaking' && exercise.reviewUnlisted === undefined
        : skillId !== 'speaking' && exercise.spoken === undefined && exercise.missed === undefined,
      'Устный рубрикатор в другом каталоге: ' + id);
      if (speaking) verifySpeakingExercise(exercise);
      requirePractice(listening ? readAudio && exercise.kind === 'choice' && exercise.ja === '' && exercise.audio !== undefined
        : !readAudio && exercise.audio === undefined, 'Некорректное условие аудирования: ' + id);
      requirePractice([exercise.prompt, exercise.explanation].every(isText) && exercise.ja.isWellFormed() &&
        exercise.answers.every(answer => isText(answer) && answer.length <= 240) &&
        new Set(exercise.answers.map(normalizeAnswer)).size === exercise.answers.length &&
        (exercise.kind === 'choice' ? exercise.options.every(option => isText(option) && option.length <= 240)
          : exercise.options === undefined), 'Некорректное проверочное задание: ' + id);
      if (exercise.reviewUnlisted !== undefined) {
        requirePractice(exercise.reviewUnlisted === true && skillId === 'writing' && exercise.kind === 'input' &&
          !exercise.ja && exercise.answers.length >= 2 &&
          exercise.answers.every(answer => /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(answer) &&
            !phraseKey(exercise.prompt).includes(phraseKey(answer)) && !phraseKey(example.ja).includes(phraseKey(answer))),
        'Самостоятельная фраза должна иметь новое условие и проверенные варианты: ' + id);
      }
      const fingerprint = recoveryScreen(exercise);
      requirePractice(!usedScreens.has(fingerprint), 'Практика повторяет уже опубликованное условие: ' + id);
      usedScreens.add(fingerprint);
      const reference = { sourceId, version, chapterId: topic.level.toLowerCase(), fragmentId: id };
      const match = findSourceFragment(registry, reference);
      requirePractice(allowsSourceAssessment(match, { bundled: true }), 'Для блока отсутствует допуск: ' + id);
      const { position, sha256 } = match.fragment;
      requirePractice(position.kind === 'json-pointer' && position.pointer === '/blocks/' + index &&
        sha256 === assessmentContentHash(rawBlock), 'Блок не совпадает с зарегистрированным фрагментом: ' + id);
      const clip = listening ? readAudio(exercise.audio, exercise.id) : undefined;
      const block = {
        id, topicId, skillId, version, level: topic.level, topicTitle: topic.title, title, explanation, example,
        exercise: clip ? { ...exercise, audio: clip } : exercise,
        source: { ...reference, position, title: source.title },
      };
      blocks.set(id, block);
      byTopicSkill.set(key, block);
    }

    requirePractice(edition.sha256 === assessmentContentHash(raw), 'Контрольная сумма выпуска не совпадает: ' + file);
  }
  requirePractice([...requiredPairs].every(key => byTopicSkill.has(key)), 'Для части диагностических пар отсутствуют блоки.');
  return { blocks, byTopicSkill };
}

export function publicRecoveryPractice(block) {
  const { exercise, source, ...content } = block;
  const { id, kind, prompt, ja, options, reviewUnlisted, audio, spoken } = exercise;
  return { ...content, exercise: { id, kind, prompt, ja, ...(options ? { options } : {}),
    ...(audio ? { audio: publicLessonAudio(audio) } : {}), ...(spoken ? { spoken: true } : {}),
    reviewUnlisted: reviewUnlisted === true } };
}
