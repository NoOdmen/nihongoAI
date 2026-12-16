import { readFileSync } from 'node:fs';
import { assessmentContentHash } from './course-assessment.mjs';
import { validateExercise } from './course.mjs';
import { allowsSourceAssessment, findSourceFragment } from './source-registry.mjs';

const sourceId = 'nihongoai-sensei-cafe';
const locator = 'knowledge/sensei-cafe.json';
const idPattern = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;
const japanese = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const controlCharacters = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u;
const isText = value => typeof value === 'string' && value.isWellFormed() && Boolean(value.trim());
const isAnswer = value => isText(value) && value.length <= 240 && !controlCharacters.test(value);

function phraseKey(text) {
  return text.normalize('NFKC').replace(/\s+/gu, '').replace(/[。.!?]+$/u, '');
}

export function gradeSenseiCafe(exercise, answer) {
  if (!isAnswer(answer)) return null;
  const phrase = phraseKey(answer);
  if (!phrase) return null;
  return exercise.answers.some(accepted => phraseKey(accepted) === phrase) ? 'correct' : 'incorrect';
}

function requireScene(condition, message) {
  if (!condition) throw new Error('Сцена Sensei в кафе. ' + message);
}

export function verifySenseiCafe(raw, course, registry) {
  const { id, lessonId, version, title, opening, closing, exercise } = raw ?? {};
  requireScene(id === 'tea-order' && lessonId === 'cafe-order' && typeof version === 'string' &&
    idPattern.test(version) && isText(title), 'Некорректный заголовок или идентификатор.');
  requireScene([opening?.ja, opening?.ru, closing?.ja, closing?.ru].every(isText),
    'Укажите приветствие и подтверждение заказа.');
  requireScene(typeof exercise?.id === 'string' && idPattern.test(exercise.id) &&
    exercise.kind === 'input' && exercise.ja === '' && exercise.options === undefined,
    'Нужна самостоятельная реплика без готовой японской формы.');
  validateExercise(exercise);
  requireScene([exercise.prompt, exercise.explanation, exercise.hint].every(isText) &&
    exercise.hint.length <= 300 && exercise.answers.length >= 2 &&
    exercise.answers.every(answer => isAnswer(answer) && japanese.test(answer)) &&
    new Set(exercise.answers.map(phraseKey)).size === exercise.answers.length,
    'Некорректная запись подсказки или вариантов ответа.');
  const promptKey = phraseKey(exercise.prompt);
  const hintKey = phraseKey(exercise.hint);
  requireScene(exercise.answers.every(answer => !promptKey.includes(phraseKey(answer)) && !hintKey.includes(phraseKey(answer))),
    'Условие или подсказка раскрывает готовую реплику.');

  const lesson = course.lessons.find(item => item.id === lessonId);
  const matches = (entry, line) => entry.ja === line.ja && entry.ru === line.ru;
  const beginning = lesson?.examples.findIndex(entry => matches(entry, opening)) ?? -1;
  const ending = lesson?.examples.findIndex(entry => matches(entry, closing)) ?? -1;
  requireScene(beginning >= 0 && ending > beginning &&
    lesson.examples.slice(beginning + 1, ending).some(entry => gradeSenseiCafe(exercise, entry.ja) === 'correct'),
    'Приветствие, подтверждение и лексика должны соответствовать репликам урока.');

  const reference = { sourceId, version, chapterId: id, fragmentId: exercise.id };
  const match = findSourceFragment(registry, reference);
  requireScene(allowsSourceAssessment(match, { bundled: true }) && match.source.format === 'json' &&
    match.edition.locator === locator, 'Сцена не допущена по указанному пути.');
  const { position, sha256 } = match.fragment;
  requireScene(position.kind === 'json-pointer' && position.pointer === '/exercise' &&
    sha256 === assessmentContentHash(exercise), 'Задание не совпадает с зарегистрированным фрагментом.');
  requireScene(match.edition.sha256 === assessmentContentHash(raw), 'Контрольная сумма выпуска не совпадает с реестром.');
  return {
    id, lessonId, version, title, opening, closing, exercise,
    source: { ...reference, position, title: match.source.title },
  };
}

export function loadSenseiCafe(file, course, registry) {
  return verifySenseiCafe(JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, '')), course, registry);
}
