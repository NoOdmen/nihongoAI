import { createHash } from 'node:crypto';
import { allowsSourceAssessment, findSourceFragment } from './source-registry.mjs';

const sourceId = 'nihongoai-starter';
const courseLocator = 'public/course.json';

function orderedValue(value) {
  if (Array.isArray(value)) return value.map(orderedValue);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, orderedValue(value[key])]));
}

export function assessmentContentHash(value) {
  return createHash('sha256').update(JSON.stringify(orderedValue(value))).digest('hex');
}

function assessmentError(message) {
  return new Error('Проверка источника оценки. ' + message);
}

export function verifyCourseAssessment(course, registry) {
  const source = registry.sources.find(entry => entry.id === sourceId);
  const version = course.version;
  const edition = source?.editions.find(entry => entry.version === version);
  if (source?.format !== 'json' || edition?.locator !== courseLocator) {
    throw assessmentError('Текущая версия курса отсутствует в реестре по ожидаемому пути.');
  }

  const citations = new Map();
  const checkChapter = (chapterId, exercises, prefix) => {
    exercises.forEach((exercise, index) => {
      const citation = { sourceId, version, chapterId, fragmentId: exercise.id };
      const match = findSourceFragment(registry, citation);
      if (!allowsSourceAssessment(match, { bundled: true })) {
        throw assessmentError(`Задание «${exercise.id}» не допущено к обязательной оценке.`);
      }
      const { position, sha256 } = match.fragment;
      if (position.kind !== 'json-pointer' || position.pointer !== `${prefix}/${index}`) {
        throw assessmentError(`Позиция задания «${exercise.id}» не совпадает с реестром.`);
      }
      if (sha256 !== assessmentContentHash(exercise)) {
        throw assessmentError(`Контрольная сумма фрагмента «${exercise.id}» не совпадает с реестром.`);
      }
      citations.set(exercise.id, { ...citation, position, title: source.title });
    });
  };

  checkChapter('diagnostic', course.diagnostic, '/diagnostic');
  course.lessons.forEach((lesson, index) => checkChapter(lesson.id, lesson.exercises, `/lessons/${index}/exercises`));
  if (edition.sha256 !== assessmentContentHash(course)) {
    throw assessmentError('Контрольная сумма версии курса не совпадает с реестром.');
  }
  return citations;
}
