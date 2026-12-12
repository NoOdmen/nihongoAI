import { readFileSync } from 'node:fs';
import { normalizeAnswer, validateExercise } from './course.mjs';
import { assessmentContentHash } from './course-assessment.mjs';
import { allowsSourceAssessment, findSourceFragment } from './source-registry.mjs';
import { verifySpeakingExercise } from './recovery-speaking.mjs';

const originalSource = { sourceId: 'nihongoai-recovery', locator: 'knowledge/recovery.json' };
const idPattern = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;
const textSkills = new Set(['grammar', 'vocabulary', 'kana', 'kanji', 'reading', 'writing']);
const isId = value => typeof value === 'string' && idPattern.test(value);
export const recoveryScreen = ({ prompt, ja, audio }) => JSON.stringify([normalizeAnswer(prompt),
  normalizeAnswer(typeof audio?.transcript === 'string' ? audio.transcript : ja)]);

function requireBank(condition, message) {
  if (!condition) throw new Error('Банк восстановительной диагностики. ' + message);
}

export function recoveryTopics(coverage) {
  const topics = new Map();
  for (const { id: level, topics: levelTopics } of coverage.levels) {
    for (const { id, title, lessonId, prerequisites, skills } of levelTopics) {
      topics.set(id, { id, title, level, lessonId, prerequisites: prerequisites.map(item => item.id),
        skillIds: skills.map(skill => skill.id) });
    }
  }
  return topics;
}

export function verifyRecoveryBank(content, coverage, registry, { sourceId, locator, readAudio, speaking } = originalSource) {
  const { version, questions: rawQuestions } = content ?? {};
  requireBank(isId(version) && Array.isArray(rawQuestions) && rawQuestions.length > 0,
    'Укажите версию и задания.');
  const source = registry?.sources?.find(item => item.id === sourceId);
  const edition = source?.editions.find(item => item.version === version);
  requireBank(source?.format === 'json' && edition?.locator === locator,
    'Версия не зарегистрирована по ожидаемому пути.');

  const topics = recoveryTopics(coverage);
  const questions = new Map();
  const seenPrompts = new Set();
  for (const [index, raw] of rawQuestions.entries()) {
    const { id, topicId, skillId, kind, prompt, ja, options, answers, explanation, audio, reviewUnlisted } = raw ?? {};
    requireBank(isId(id) && !questions.has(id), 'Некорректный или повторный идентификатор: ' + id);
    const topic = topics.get(topicId);
    const listening = skillId === 'listening';
    const catalogSkill = readAudio ? 'listening' : speaking ? 'speaking' : null;
    requireBank(topic?.skillIds.includes(skillId) && (catalogSkill ? skillId === catalogSkill : textSkills.has(skillId)),
      'Связь с темой и ' + (catalogSkill ? 'навыком' : 'текстовым навыком') + ' отсутствует: ' + id);
    requireBank(listening ? kind === 'choice' && ja === '' && audio !== undefined : audio === undefined,
      'Некорректное условие аудирования: ' + id);
    validateExercise(raw);
    if (!speaking && reviewUnlisted !== undefined) {
      requireBank(reviewUnlisted === true && skillId === 'writing' && kind === 'input' && ja === '' &&
        answers.length >= 2 && answers.every(answer => /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(answer)),
      'Сверка формулировок доступна для самостоятельного письменного ответа: ' + id);
    }
    requireBank(speaking || (raw.spoken === undefined && raw.missed === undefined), 'Устный рубрикатор в другом каталоге: ' + id);
    if (speaking) verifySpeakingExercise(raw);
    requireBank([prompt, ja, explanation].every(text => text.isWellFormed()) &&
      answers.every(answer => answer.isWellFormed() && answer.length <= 240) &&
      new Set(answers.map(normalizeAnswer)).size === answers.length &&
      (kind === 'choice' ? options.every(option => option.isWellFormed() && option.length <= 240) &&
        new Set(options.map(normalizeAnswer)).size === options.length : options === undefined),
    'Некорректная запись текста или вариантов: ' + id);
    const screen = recoveryScreen({ prompt, ja, audio });
    requireBank(!seenPrompts.has(screen), 'Повторное условие: ' + id);
    seenPrompts.add(screen);
    const citation = { sourceId, version, chapterId: topic.level.toLowerCase(), fragmentId: id };
    const match = findSourceFragment(registry, citation);
    requireBank(allowsSourceAssessment(match, { bundled: true }), 'Для задания отсутствует допуск: ' + id);
    const { position, sha256 } = match.fragment;
    requireBank(position.kind === 'json-pointer' && position.pointer === `/questions/${index}` &&
      sha256 === assessmentContentHash(raw), 'Задание не совпадает с зарегистрированным фрагментом: ' + id);
    const clip = listening ? readAudio(audio, id) : undefined;
    questions.set(id, {
      id, topicId, skillId, level: topic.level, kind, prompt, ja,
      ...(kind === 'choice' ? { options } : {}),
      ...(clip ? { audio: clip } : {}),
      ...(speaking ? { spoken: true, missed: raw.missed } : {}),
      ...(skillId === 'writing' && reviewUnlisted ? { reviewUnlisted } : {}),
      answers, explanation, source: { ...citation, position, title: source.title },
    });
  }
  requireBank(edition.sha256 === assessmentContentHash(content), 'Контрольная сумма версии не совпадает с реестром.');
  return { version, questions, topics };
}

export function loadRecoveryBank(file, coverage, registry) {
  const content = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''));
  return verifyRecoveryBank(content, coverage, registry);
}
