import { readFileSync } from 'node:fs';
import { normalizeAnswer, validateExercise } from './course.mjs';
import { assessmentContentHash } from './course-assessment.mjs';
import { normalizeLessonRoutePhrase } from './lesson-route-flow.mjs';
import { allowsSourceAssessment, findSourceFragment } from './source-registry.mjs';

const sourceId = 'nihongoai-lesson-routes';
const locator = 'knowledge/lesson-routes.json';
const idPattern = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;
const kana = /^[\p{Script=Hiragana}\p{Script=Katakana}ー]+$/u;
const kanji = /^[\p{Script=Han}々]+$/u;
const japanese = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const isText = value => typeof value === 'string' && value.isWellFormed() && Boolean(value.trim());
const isList = value => Array.isArray(value) && value.length > 0;
const isId = value => typeof value === 'string' && idPattern.test(value);

function requireContent(condition, message) {
  if (!condition) throw new Error('Маршруты уроков. ' + message);
}

function validateExample(example, words, id) {
  requireContent(isList(example), 'Укажите пример: ' + id);
  for (const token of example) {
    const { text, reading, wordId } = token ?? {};
    requireContent(isText(text), 'Неполный пример: ' + id);
    if (reading === undefined && wordId === undefined) continue;
    const word = words.get(wordId);
    requireContent(isText(reading) && kana.test(reading) && kanji.test(text) &&
      word?.term.includes(text) && word.reading.includes(reading), 'Неверное контекстное чтение: ' + id);
  }
}

function validateHint(hint, id) {
  requireContent(hint && typeof hint === 'object' && !Array.isArray(hint) &&
    Object.keys(hint).length > 0 && Object.keys(hint).every(key => ['reading', 'translation', 'text'].includes(key)) &&
    Object.values(hint).every(isText), 'Неполная подсказка: ' + id);
}

export function verifyLessonRoutes(content, course, registry) {
  const { version, routes } = content ?? {};
  requireContent(isId(version) && isList(routes), 'Укажите версию и данные уроков.');
  const source = registry?.sources?.find(item => item.id === sourceId);
  const edition = source?.editions.find(item => item.version === version);
  if (registry) {
    requireContent(source?.format === 'json' && edition?.locator === locator,
      'Версия не зарегистрирована по ожидаемому пути.');
  }

  const byLesson = new Map(course.lessons.map(lesson => [lesson.id, lesson]));
  const authoredIds = new Set([
    ...byLesson.keys(),
    ...course.diagnostic.map(({ id }) => id),
    ...course.lessons.flatMap(({ exercises }) => exercises.map(({ id }) => id)),
    ...(course.cards ?? []).map(({ id }) => id),
  ]);
  const result = new Map();
  function registerId(id) {
    requireContent(isId(id) && !authoredIds.has(id), 'Некорректный или повторный идентификатор: ' + id);
    authoredIds.add(id);
  }

  for (const [index, raw] of routes.entries()) {
    const { lessonId, version: routeVersion, words, kanji: signs, grammar, reinforcement, delayed } = raw ?? {};
    requireContent(byLesson.has(lessonId) && !result.has(lessonId) && isId(routeVersion),
      'Некорректный или повторный урок: ' + lessonId);
    requireContent(isList(words?.cards) && isList(words.checks) && isList(signs?.cards) &&
      isList(signs.checks) && isList(grammar?.checks) && isText(grammar.explanation) && isText(grammar.translation),
    'Заполните все этапы урока: ' + lessonId);

    const lexicon = new Map();
    for (const card of words.cards) {
      registerId(card?.id);
      requireContent([card.term, card.reading, card.meaning, card.translation].every(isText) &&
        kana.test(card.reading), 'Неполная карточка слова: ' + card.id);
      lexicon.set(card.id, card);
    }
    for (const { id, example } of words.cards) validateExample(example, lexicon, id);
    for (const card of signs.cards) {
      registerId(card?.id);
      const { id, character, meaning, wordId, reading } = card;
      const related = lexicon.get(wordId);
      requireContent(isText(character) && [...character].length === 1 && kanji.test(character) &&
        isText(meaning) && isText(reading) && kana.test(reading) &&
        related?.term.includes(character) && related.reading.includes(reading), 'Неполная карточка кандзи: ' + id);
    }
    validateExample(grammar.example, lexicon, lessonId);

    function checkQuestion(question, position) {
      registerId(question?.id);
      const { id, answers, hint } = question;
      validateExercise({ ja: '', ...question });
      requireContent(answers.every(answer => isText(answer) && answer.length <= 240) &&
        new Set(answers.map(normalizeAnswer)).size === answers.length, 'Некорректные эталонные ответы: ' + id);
      if (hint !== undefined) validateHint(hint, id);
      if (!registry) return question;
      const reference = { sourceId, version, chapterId: lessonId, fragmentId: id };
      const match = findSourceFragment(registry, reference);
      requireContent(allowsSourceAssessment(match, { bundled: true }), 'Для задания отсутствует допуск: ' + id);
      const { position: sourcePosition, sha256 } = match.fragment;
      requireContent(sourcePosition.kind === 'json-pointer' && sourcePosition.pointer === `/routes/${index}/${position}` &&
        sha256 === assessmentContentHash(question), 'Задание не совпадает с зарегистрированным фрагментом: ' + id);
      return { ...question, source: { ...reference, position: sourcePosition, title: source.title } };
    }

    const wordChecks = words.checks.map((question, questionIndex) => {
      const checked = checkQuestion(question, `words/checks/${questionIndex}`);
      const word = lexicon.get(checked.wordId);
      requireContent(word && checked.answers.some(answer => [word.term, word.reading, word.meaning].includes(answer)),
        'Ответ быстрой проверки не связан со словом: ' + checked.id);
      return checked;
    });
    const kanjiChecks = signs.checks.map((question, questionIndex) => {
      const checked = checkQuestion(question, `kanji/checks/${questionIndex}`);
      const { id, ja, prompt, hint, answers, wordId } = checked;
      requireContent(isText(ja) && isText(hint?.translation) && answers.includes(hint.reading) &&
        answers.every(answer => kana.test(answer) && !ja.includes(answer) && !prompt.includes(answer)),
      'Проверка чтения раскрывает ответ или не содержит контекстной подсказки: ' + id);
      if (wordId !== undefined) {
        const word = lexicon.get(wordId);
        requireContent(word && ja.includes(word.term) && answers.includes(word.reading),
          'Проверка чтения не связана с проверяемым словом: ' + id);
      }
      return checked;
    });
    const grammarChecks = grammar.checks.map((question, questionIndex) =>
      checkQuestion(question, `grammar/checks/${questionIndex}`));
    function checkIndependent(question, position) {
      const checked = checkQuestion(question, position);
      requireContent(checked.kind === 'input' && !checked.ja && checked.options === undefined &&
        !japanese.test(checked.prompt) && checked.answers.every(answer => japanese.test(answer)),
      'Условие самостоятельной задачи должно быть без готовой японской формы: ' + checked.id);
      if (checked.mistakes !== undefined) {
        const accepted = new Set(checked.answers.map(normalizeLessonRoutePhrase));
        requireContent(isList(checked.mistakes) && checked.mistakes.every(mistake =>
          isText(mistake) && mistake.length <= 240 && japanese.test(mistake) && !accepted.has(normalizeLessonRoutePhrase(mistake))) &&
          new Set(checked.mistakes.map(normalizeLessonRoutePhrase)).size === checked.mistakes.length,
        'Некорректный список известных ошибок: ' + checked.id);
      }
      return checked;
    }
    const checkedReinforcement = checkIndependent(reinforcement, 'reinforcement');
    const checkedDelayed = checkIndependent(delayed, 'delayed');
    requireContent(isText(checkedDelayed.title) && checkedReinforcement.prompt !== checkedDelayed.prompt &&
      checkedReinforcement.answers.every(answer => !checkedDelayed.answers.includes(answer)),
    'Для отложенной проверки нужен новый контекст: ' + lessonId);
    result.set(lessonId, {
      lessonId,
      version: routeVersion,
      words: { cards: words.cards, checks: wordChecks },
      kanji: { cards: signs.cards, checks: kanjiChecks },
      grammar: { ...grammar, checks: grammarChecks },
      reinforcement: checkedReinforcement,
      delayed: checkedDelayed,
    });
  }
  if (registry) {
    requireContent(edition.sha256 === assessmentContentHash(content), 'Контрольная сумма версии не совпадает с реестром.');
  }
  return result;
}

export function loadLessonRoutes(file, course, registry) {
  const content = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''));
  return verifyLessonRoutes(content, course, registry);
}
