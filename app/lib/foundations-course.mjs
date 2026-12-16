import { readFileSync } from 'node:fs';
import { validateExercise } from './course.mjs';
import { assessmentContentHash } from './course-assessment.mjs';
import { allowsSourceAssessment, findSourceFragment } from './source-registry.mjs';

const idPattern = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;
const isText = value => typeof value === 'string' && value.isWellFormed() && Boolean(value.trim());

const foundationsSource = { sourceId: 'nihongoai-foundations', locator: 'knowledge/foundations.json', name: 'Начальный курс' };
const readingSource = { ...foundationsSource, locator: 'knowledge/foundations-reading.json', name: 'Ряды каны и чтение слов' };
const transfersSource = { sourceId: 'nihongoai-transfer', locator: 'knowledge/transfers.json', name: 'Задания на перенос' };

const kanaRoles = new Map(Object.entries({ ね: 'ne', れ: 're', ぬ: 'nu', め: 'me', シ: 'shi', ツ: 'tsu', ソ: 'so', ン: 'n' }));

function sensitiveKana(texts) {
  const text = texts.filter(value => typeof value === 'string').join('\n').normalize('NFKC');
  return [...kanaRoles.keys()].filter(glyph => text.includes(glyph)).join('');
}

export function foundationUnitKana({ intro, examples = [] }) {
  return sensitiveKana([intro, ...examples.flatMap(({ ja, breakdown }) => [ja, breakdown])]);
}

export function foundationResultKana({ answers, explanation, ja, answerLanguage }) {
  return sensitiveKana([answers[0], explanation, answerLanguage === 'en' ? ja : undefined]);
}

export function publicFoundationUnits(units) {
  return units.map(unit => {
    if (!foundationUnitKana(unit)) return unit;
    const { intro, examples, ...metadata } = unit;
    return { ...metadata, revealRequired: true };
  });
}

export function foundationKanaForProbe(question) {
  const role = /^recovery-n5-kana-confusable-(?:read|type)-([a-z]+)$/u.exec(question?.roleId ?? question?.id)?.[1];
  for (const [glyph, name] of kanaRoles) {
    if (name === role) return glyph;
  }
  return undefined;
}

export const foundationKanaRevealId = glyph => 'foundations-kana-' + kanaRoles.get(glyph);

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
    const { id, title, intro, examples, exercises, probeId } = unit ?? {};
    const reading = locator === readingSource.locator;
    registerId(id);
    required(isText(title) && isText(intro) && Array.isArray(examples) && examples.length > 0 &&
      Array.isArray(exercises) && exercises.length > 0, 'Неполный раздел «' + id + '».');
    if (lessonIds) {
      required(lessonIds.has(id) && exercises.length === 1,
        'Укажите ровно одно задание на перенос для урока «' + id + '».');
    }
    if (reading && probeId !== undefined) {
      const [probe, practice] = exercises;
      required(exercises.length === 2 && probe?.id === probeId && probe.kind === 'input' &&
        practice?.kind === 'input' && probe.ja !== practice.ja && probe.answers?.[0] !== practice.answers?.[0],
      'Для пробы ряда «' + id + '» нужна отдельная учебная задача.');
    }
    const publicExamples = examples.map(sample => {
      const { ja, reading: transcription, meaning, breakdown, audioTerm } = sample ?? {};
      required([ja, transcription].every(isText) && (reading && probeId && meaning === undefined || isText(meaning)) &&
        (!reading || probeId || isText(breakdown)) && (audioTerm === undefined || reading && !probeId && isText(audioTerm)),
      'Неполный пример в разделе «' + id + '».');
      return { ja, reading: transcription, ...(meaning ? { meaning } : {}), ...(reading && breakdown ? { breakdown } : {}),
        ...(audioTerm ? { audioTerm } : {}) };
    });
    const publicExercises = exercises.map((exercise, exerciseIndex) => {
      registerId(exercise?.id);
      validateExercise(exercise);
      if (reading) required(['ja', 'en'].includes(exercise.answerLanguage), 'Укажите язык ввода для «' + exercise.id + '».');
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
        ...(reading ? { answerLanguage: exercise.answerLanguage } : {}),
      };
    });
    return { id, title, intro, examples: publicExamples, exercises: publicExercises, ...(reading && probeId ? { probeId } : {}) };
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

export function loadFoundationsRoute(file, registry, legacy, phonetics, glossaryAudio) {
  const reading = verifySupplementalCourse(readSupplementalCourse(file), registry, readingSource);
  const [hiragana, katakana, phrases] = legacy.units;
  const units = [hiragana, katakana, ...reading.units, phrases];
  const questions = new Map([...legacy.questions, ...reading.questions]);
  if (new Set(units.map(({ id }) => id)).size !== units.length ||
      questions.size !== legacy.questions.size + reading.questions.size) {
    throw new Error('В маршруте каны повторяются идентификаторы.');
  }
  const recordings = new Map([...phonetics.pairs.values()].flatMap(({ words }) =>
    words.map(({ ja, audio, source }) => [ja, { ...audio, source }])));
  function withAudio({ audioTerm, ...sample }) {
    if (audioTerm) {
      const audio = glossaryAudio.forEntry({ term: audioTerm, reading: sample.ja });
      if (audio?.kind !== 'word' || audio.transcript !== audioTerm) {
        throw new Error('В словаре нет подтверждённой записи слова «' + sample.ja + '».');
      }
      return { ...sample, audio: { url: audio.url, label: audio.label } };
    }
    return sample.breakdown && recordings.has(sample.ja) ? { ...sample, audio: recordings.get(sample.ja) } : sample;
  }
  const requirements = new Map();
  for (const { probeId, exercises } of reading.units) {
    for (const { id } of exercises) {
      requirements.set(id, id === probeId ? { probe: true } : { afterWrongProbe: probeId });
    }
  }
  return {
    version: 'foundations-route-v1', editions: [legacy.version, reading.version], questions, requirements,
    units: units.map(unit => ({ ...unit, examples: unit.examples.map(withAudio) })),
  };
}

export function foundationRouteState(route, stateForEdition) {
  const solvedIds = [], attemptRevisions = {};
  for (const version of route.editions) {
    const saved = stateForEdition(version);
    const inEdition = id => route.questions.get(id)?.source.version === version;
    solvedIds.push(...saved.solvedIds.filter(inEdition));
    for (const [id, revision] of Object.entries(saved.attemptRevisions)) {
      if (inEdition(id)) attemptRevisions[id] = revision;
    }
  }
  const solved = new Set(solvedIds);
  const units = route.units.map(({ probeId, exercises, ...unit }) => {
    if (probeId && !attemptRevisions[probeId]) {
      return { id: unit.id, title: unit.title, stage: 'probe', exercises: exercises.filter(({ id }) => id === probeId), remaining: 1 };
    }
    if (probeId && solved.has(probeId)) {
      return { id: unit.id, title: unit.title, stage: 'skipped', exercises: [], remaining: 0 };
    }
    const practice = probeId ? exercises.filter(({ id }) => id !== probeId) : exercises;
    return { ...unit, ...(probeId ? { stage: 'study' } : {}), exercises: practice,
      remaining: practice.filter(({ id }) => !solved.has(id)).length };
  });
  return {
    units, solvedIds, attemptRevisions,
    nextUnitId: units.find(unit => unit.remaining)?.id ?? null,
    remaining: units.reduce((total, unit) => total + unit.remaining, 0),
  };
}

export function loadTransfers(file, registry, course) {
  return verifyTransfers(readSupplementalCourse(file), registry, course);
}
