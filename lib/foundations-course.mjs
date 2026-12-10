import { readFileSync } from 'node:fs';
import { validateExercise } from './course.mjs';
import { assessmentContentHash } from './course-assessment.mjs';
import { allowsSourceAssessment, findSourceFragment } from './source-registry.mjs';

const idPattern = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;
const isText = value => typeof value === 'string' && value.isWellFormed() && Boolean(value.trim());

const foundationsSource = { sourceId: 'nihongoai-foundations', locator: 'knowledge/foundations.json', name: 'Начальный курс' };
const transfersSource = { sourceId: 'nihongoai-transfer', locator: 'knowledge/transfers.json', name: 'Задания на перенос' };

function verifySupplementalCourse(content, registry, { sourceId, locator, name }, lessonIds) {
  function required(condition, reason) {
    if (!condition) throw new Error(name + '. ' + reason);
  }
  const { version, units } = content ?? {};
  required(typeof version === 'string' && idPattern.test(version), 'Укажите версию.');
  required(Array.isArray(units) && units.length > 0, 'Укажите учебные разделы.');
  if (lessonIds) required(units.length === lessonIds.size, 'Укажите раздел переноса для каждого урока.');
  const source = registry.sources.find(item => item.id === sourceId);
  const edition = source?.editions.find(item => item.version === version);
  required(source?.format === 'json' && edition?.locator === locator, 'Версия не зарегистрирована по ожидаемому пути.');

  const ids = new Set();
  function registerId(id) {
    required(typeof id === 'string' && idPattern.test(id) && !ids.has(id), 'Проверьте идентификатор: ' + id);
    ids.add(id);
  }

  const questions = new Map();
  const publicUnits = units.map((unit, unitIndex) => {
    const { id, title, intro, examples, exercises } = unit ?? {};
    registerId(id);
    required(isText(title) && isText(intro) && Array.isArray(examples) && examples.length > 0 &&
      Array.isArray(exercises) && exercises.length > 0, 'Неполный раздел «' + id + '».');
    if (lessonIds) {
      required(lessonIds.has(id) && exercises.length === 1,
        'Укажите ровно одно задание на перенос для урока «' + id + '».');
    }
    const publicExamples = examples.map(sample => {
      const { ja, reading, meaning } = sample ?? {};
      required([ja, reading, meaning].every(isText), 'Неполный пример в разделе «' + id + '».');
      return { ja, reading, meaning };
    });
    const publicExercises = exercises.map((exercise, exerciseIndex) => {
      registerId(exercise?.id);
      validateExercise(exercise);
      const citation = { sourceId, version, chapterId: id, fragmentId: exercise.id };
      const match = findSourceFragment(registry, citation);
      required(allowsSourceAssessment(match, { bundled: true }), 'Для задания «' + exercise.id + '» отсутствует допуск.');
      const { position, sha256 } = match.fragment;
      const pointer = `/units/${unitIndex}/exercises/${exerciseIndex}`;
      required(position.kind === 'json-pointer' && position.pointer === pointer && sha256 === assessmentContentHash(exercise),
        'Задание «' + exercise.id + '» не совпадает с зарегистрированным фрагментом.');
      questions.set(exercise.id, { exercise, source: { ...citation, position, title: source.title } });
      return {
        id: exercise.id, kind: exercise.kind, prompt: exercise.prompt, ja: exercise.ja,
        ...(exercise.kind === 'choice' ? { options: exercise.options } : {}),
      };
    });
    return { id, title, intro, examples: publicExamples, exercises: publicExercises };
  });
  required(edition.sha256 === assessmentContentHash(content), 'Контрольная сумма версии не совпадает с реестром.');
  return { version, units: publicUnits, questions };
}

export function verifyFoundations(content, registry) {
  return verifySupplementalCourse(content, registry, foundationsSource);
}

export function verifyTransfers(content, registry, course) {
  const lessonIds = new Set(course.lessons.map(({ id }) => id));
  return verifySupplementalCourse(content, registry, transfersSource, lessonIds);
}

function readSupplementalCourse(file) {
  return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''));
}

export function loadFoundations(file, registry) {
  return verifyFoundations(readSupplementalCourse(file), registry);
}

export function loadTransfers(file, registry, course) {
  return verifyTransfers(readSupplementalCourse(file), registry, course);
}
