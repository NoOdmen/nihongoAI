import { readFileSync } from 'node:fs';

const idPattern = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const isText = value => typeof value === 'string' && value.trim().length > 0;
const hasText = (object, fields) => fields.every(field => isText(object?.[field]));

export function normalizeAnswer(value) {
  return value.normalize('NFC').trim();
}

export function loadCourse(file) {
  const parsed = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''));
  return validateCourse(parsed);
}

export function validateExercise(exercise) {
  const { id, kind, ja, options, answers, tutorHint } = exercise;
  if (!hasText(exercise, ['prompt', 'explanation']) || typeof ja !== 'string' ||
      !Array.isArray(answers) || !answers.length || !answers.every(isText) ||
      answers.some(answer => !normalizeAnswer(answer))) {
    throw new Error('Неполное задание: ' + id);
  }
  if (tutorHint !== undefined && (!isText(tutorHint) || tutorHint.length > 300)) {
    throw new Error('Некорректная подсказка к заданию: ' + id);
  }
  if (kind === 'input') return;
  if (kind !== 'choice' || !Array.isArray(options) || options.length < 2 ||
      !options.every(isText) || new Set(options).size !== options.length ||
      answers.length !== 1 || !options.includes(answers[0])) {
    throw new Error('Некорректные варианты выбора: ' + id);
  }
}

export function validateCourse(course) {
  const { diagnostic, lessons, version, cards = [] } = course;
  if (typeof version !== 'string' || !idPattern.test(version)) {
    throw new Error('Укажите версию учебного контента.');
  }
  if (!Array.isArray(lessons) || !lessons.length ||
      !Array.isArray(diagnostic) || diagnostic.length !== lessons.length) {
    throw new Error('В курсе должны быть уроки и одно задание диагностики на каждый урок.');
  }

  const ids = new Set();
  const exerciseLessons = new Map();
  function addId(id) {
    if (typeof id !== 'string' || !idPattern.test(id) || ids.has(id)) {
      throw new Error('Некорректный или повторный идентификатор: ' + id);
    }
    ids.add(id);
  }

  function checkExercise(exercise) {
    addId(exercise.id);
    validateExercise(exercise);
  }

  for (const lesson of lessons) {
    addId(lesson.id);
    if (!hasText(lesson, ['title', 'context', 'goal']) ||
        !Number.isInteger(lesson.minutes) || lesson.minutes < 1 ||
        !Array.isArray(lesson.points) || !lesson.points.length ||
        !lesson.points.every(point => hasText(point, ['pattern', 'explanation'])) ||
        !Array.isArray(lesson.examples) || !lesson.examples.length ||
        !lesson.examples.every(example => hasText(example, ['speaker', 'ja', 'ru'])) ||
        !Array.isArray(lesson.exercises) || !lesson.exercises.length) {
      throw new Error('Неполный урок: ' + lesson.id);
    }
    for (const exercise of lesson.exercises) {
      checkExercise(exercise);
      exerciseLessons.set(exercise.id, lesson.id);
    }
  }
  diagnostic.forEach(checkExercise);
  if (!Array.isArray(cards)) throw new Error('В курсе должен быть список карточек.');
  for (const card of cards) {
    addId(card.id);
    if (!hasText(card, ['lessonId', 'exerciseId', 'prompt', 'answer']) ||
        exerciseLessons.get(card.exerciseId) !== card.lessonId) {
      throw new Error('Карточка должна ссылаться на задание своего урока: ' + card.id);
    }
  }
  return course;
}

export function grade(exercise, answer) {
  if (typeof answer !== 'string' || answer.length > 240 || !normalizeAnswer(answer)) {
    return null;
  }
  if (exercise.kind === 'choice') {
    return exercise.options.includes(answer) ? exercise.answers.includes(answer) : null;
  }
  return exercise.answers.some(accepted => normalizeAnswer(accepted) === normalizeAnswer(answer));
}

export function publicCourse(course) {
  const withoutKey = ({ answers, explanation, tutorHint, ...question }) => question;
  return {
    diagnostic: course.diagnostic.map(withoutKey),
    lessons: course.lessons.map(lesson => ({
      ...lesson,
      exercises: lesson.exercises.map(withoutKey),
    })),
  };
}
