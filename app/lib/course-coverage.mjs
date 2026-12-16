import { readFileSync } from 'node:fs';

const levelOrder = ['N5', 'N4', 'N3', 'N2', 'N1'];
const skillTitles = new Map([
  ['grammar', 'Грамматика'],
  ['vocabulary', 'Лексика'],
  ['kana', 'Кана'],
  ['kanji', 'Кандзи'],
  ['reading', 'Чтение'],
  ['writing', 'Письмо'],
  ['listening', 'Аудирование'],
  ['speaking', 'Говорение'],
]);
const idPattern = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;
const isId = value => typeof value === 'string' && value.trim() === value && idPattern.test(value);
const isText = value => typeof value === 'string' && value.isWellFormed() && value.trim().length > 0;
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export function coverageTopicSkills(coverage) {
  return new Map(coverage.levels.map(level => [
    level.id, new Map(level.topics.map(topic => [topic.id, new Set(topic.skills.map(({ id }) => id))])),
  ]));
}

function requireCoverage(condition, path, message) {
  if (!condition) throw new Error(`Карта покрытия курса (${path}). ${message}`);
}

function indexItems(items, path, validId, resolve) {
  requireCoverage(Array.isArray(items), path, 'Ожидается список.');
  const index = new Map();
  for (const [offset, item] of items.entries()) {
    const itemPath = `${path}[${offset}]`;
    requireCoverage(isRecord(item) && validId(item.id), itemPath + '.id', 'Некорректный идентификатор.');
    requireCoverage(!index.has(item.id), itemPath + '.id', `Повторный идентификатор «${item.id}».`);
    index.set(item.id, resolve(item, itemPath));
  }
  return index;
}

function uniqueReferences(items, path) {
  requireCoverage(Array.isArray(items), path, 'Ожидается список ссылок.');
  const seen = new Set();
  for (const [index, id] of items.entries()) {
    const itemPath = `${path}[${index}]`;
    requireCoverage(isId(id), itemPath, 'Некорректная ссылка.');
    requireCoverage(!seen.has(id), itemPath, `Повторная ссылка «${id}».`);
    seen.add(id);
  }
  return [...seen];
}

function exerciseIndex(course) {
  const exercises = new Map();
  function add(exercise, scope, lessonId, pointer) {
    requireCoverage(isId(exercise?.id) && isText(exercise.prompt) && !exercises.has(exercise.id),
      'course.exercises', 'Некорректное или повторное задание курса.');
    exercises.set(exercise.id, {
      id: exercise.id, prompt: exercise.prompt, scope, topicLessonId: lessonId, pointer,
    });
  }
  course.lessons.forEach((lesson, lessonIndex) => {
    lesson.exercises.forEach((exercise, index) => {
      add(exercise, 'lesson', lesson.id, `/lessons/${lessonIndex}/exercises/${index}`);
    });
  });
  // The study plan also matches each diagnostic question to its lesson by index.
  course.diagnostic.forEach((exercise, index) => {
    add(exercise, 'diagnostic', course.lessons[index]?.id, `/diagnostic/${index}`);
  });
  return exercises;
}

function projectExercise(id, lessonId, courseVersion, courseExercises, citations, path) {
  const exercise = courseExercises.get(id);
  requireCoverage(exercise, path, `Задание «${id}» отсутствует в курсе.`);
  requireCoverage(lessonId !== null && exercise.topicLessonId === lessonId, path,
    `Задание «${id}» не относится к уроку темы.`);
  const chapterId = exercise.scope === 'diagnostic' ? 'diagnostic' : lessonId;
  const citation = citations.get(id);
  requireCoverage(isRecord(citation) && isId(citation.sourceId) && isText(citation.title) &&
    citation.version === courseVersion && citation.chapterId === chapterId && citation.fragmentId === id,
  path, `У задания «${id}» нет проверенной ссылки на нужную главу.`);
  requireCoverage(citation.position?.kind === 'json-pointer' && citation.position.pointer === exercise.pointer,
    path, `Позиция задания «${id}» не совпадает с проверенной ссылкой.`);
  return {
    id, prompt: exercise.prompt, scope: exercise.scope, lessonId: exercise.scope === 'lesson' ? lessonId : null,
    source: {
      sourceId: citation.sourceId, version: courseVersion, title: citation.title, chapterId, fragmentId: id,
      position: { kind: 'json-pointer', pointer: exercise.pointer },
    },
  };
}

function validatePrerequisites(topics) {
  const remaining = new Map();
  const dependents = new Map();
  const ready = [];
  for (const [id, topic] of topics) {
    remaining.set(id, topic.prerequisites.length);
    if (topic.prerequisites.length === 0) ready.push(id);
    for (const prerequisite of topic.prerequisites) {
      requireCoverage(topics.has(prerequisite), `topics.${id}.prerequisites`,
        `Нужная тема «${prerequisite}» отсутствует в карте.`);
      if (!dependents.has(prerequisite)) dependents.set(prerequisite, []);
      dependents.get(prerequisite).push(id);
    }
  }
  for (let index = 0; index < ready.length; index++) {
    for (const dependent of dependents.get(ready[index]) ?? []) {
      const count = remaining.get(dependent) - 1;
      remaining.set(dependent, count);
      if (count === 0) ready.push(dependent);
    }
  }
  requireCoverage(ready.length === topics.size, 'topics.prerequisites', 'В предпосылках есть цикл.');
}

export function resolveCourseCoverage(raw, course, citations) {
  requireCoverage(isRecord(raw) && raw.formatVersion === 1, 'formatVersion', 'Поддерживается версия формата 1.');
  requireCoverage(isId(raw.courseVersion) && raw.courseVersion === course?.version,
    'courseVersion', 'Версия не совпадает с версией курса.');
  requireCoverage(citations instanceof Map, 'citations', 'Ожидается карта проверенных источников заданий.');
  const courseVersion = course.version;
  const levels = indexItems(raw.levels, 'levels', id => levelOrder.includes(id), ({ id, title }, path) => {
    requireCoverage(isText(title), path + '.title', 'Укажите название уровня.');
    return { id, title, topics: [] };
  });
  requireCoverage(levels.size === levelOrder.length, 'levels', 'Укажите каждый уровень от N5 до N1.');

  const lessonIds = new Set(course.lessons.map(({ id }) => id));
  const courseExercises = exerciseIndex(course);
  const topics = indexItems(raw.topics, 'topics', isId, ({ id, level, title, lessonId, prerequisites, skills }, path) => {
    requireCoverage(levels.has(level), path + '.level', 'Уровень темы отсутствует.');
    requireCoverage(isText(title), path + '.title', 'Укажите название темы.');
    requireCoverage(lessonId === null || (isId(lessonId) && lessonIds.has(lessonId)),
      path + '.lessonId', 'Урок темы отсутствует в курсе.');
    const skillIndex = indexItems(skills, path + '.skills', id => skillTitles.has(id), ({ id, exerciseIds }, skillPath) => {
      const references = uniqueReferences(exerciseIds, skillPath + '.exerciseIds');
      return {
        id, title: skillTitles.get(id),
        exercises: references.map((exerciseId, index) => projectExercise(
          exerciseId, lessonId, courseVersion, courseExercises, citations, `${skillPath}.exerciseIds[${index}]`,
        )),
      };
    });
    return { id, level, title, lessonId, prerequisites: uniqueReferences(prerequisites, path + '.prerequisites'),
      skills: [...skillIndex.values()] };
  });
  validatePrerequisites(topics);
  for (const { id, level, title, lessonId, prerequisites, skills } of topics.values()) {
    levels.get(level).topics.push({
      id, title, lessonId,
      prerequisites: prerequisites.map(prerequisite => {
        const related = topics.get(prerequisite);
        return { id: related.id, title: related.title, level: related.level };
      }),
      skills,
    });
  }
  return { courseVersion, levels: levelOrder.map(id => levels.get(id)) };
}

export function loadCourseCoverage(file, course, citations) {
  const raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''));
  return resolveCourseCoverage(raw, course, citations);
}
