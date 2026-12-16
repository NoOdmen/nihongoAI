import { createHash } from 'node:crypto';
import { normalizeAnswer } from './course.mjs';

const contentId = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;
const audioPath = /^\/audio\/[a-z0-9][a-z0-9-]*\.mp3$/u;
const japanese = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const outcomes = ['correct', 'review', 'skipped'];
const isText = value => typeof value === 'string' && value.trim().length > 0;
const isRecord = value => value !== null && typeof value === 'object' &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value));
const natural = value => Number.isSafeInteger(value) && value >= 0;
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const kanaKey = value => normalizeAnswer(value.normalize('NFKC')).replace(/[ァ-ヶ]/gu, char =>
  String.fromCharCode(char.charCodeAt(0) - 0x60));

function meaningCue(value) {
  const cue = value.replace(/\s*\(([^()]*)\)/gu, (group, inside) => japanese.test(inside) ? '' : group).trim();
  if (!cue || japanese.test(cue)) throw new TypeError('Для закрепления требуется значение без японской подсказки.');
  return cue;
}

function copyCard(raw) {
  const { term, reading, meaning, example, translation, kanji, audio } = raw ?? {};
  if (![term, reading, meaning, example, translation].every(isText) || !Array.isArray(kanji) ||
      (audio !== undefined && (typeof audio !== 'string' || !audioPath.test(audio)))) {
    throw new TypeError('Некорректная карточка подготовки.');
  }
  const signs = kanji.map(sign => {
    const { character, reading, meaning } = sign ?? {};
    if (!isText(character) || !isText(reading) || !isText(meaning) || !term.includes(character)) {
      throw new TypeError('Некорректная карточка кандзи.');
    }
    return { character, reading, meaning };
  });
  return { term, reading, meaning, example, translation, kanji: signs, ...(audio && { audio }) };
}

function ranked(values, seed) {
  return values.map(value => [value, hash([seed, value])])
    .sort((a, b) => a[1].localeCompare(b[1])).map(([value]) => value);
}

function choice(prompt, expected, distractors, seed, fields = {}) {
  const alternatives = [...new Set(distractors)].filter(value => value !== expected);
  if (!alternatives.length) return null;
  const options = ranked([expected, ...ranked(alternatives, seed).slice(0, 3)], [seed, 'options']);
  return { prompt, kind: 'choice', ...fields, options };
}

function cardQuestion(goal, direction, question, answers, explanation, normalize = kanaKey) {
  return { goal, direction, question, answers, explanation, normalize };
}

function wordChecks(words) {
  const listen = [];
  const recall = [];
  for (const { goal, card, meaning } of words) {
    const unambiguous = words.every(other => other.goal === goal || kanaKey(other.card.reading) !== kanaKey(card.reading));
    const explanation = card.term + '（' + card.reading + '） — ' + meaning + '.';
    const audio = card.audio;
    if (audio && unambiguous && words.every(other => other.goal === goal || other.card.audio !== audio)) {
      const question = choice('Прослушайте слово и выберите его значение.', meaning, words.map(word => word.meaning),
        [goal, 'listen'], { audio });
      if (question) listen.push(cardQuestion(goal, 'listen', question, [meaning], explanation));
    }

    const prompt = unambiguous ? 'Напишите по-японски: «' + meaning + '».' :
      'Напишите слово со значением «' + meaning + '». Укажите кандзи, чтобы различить слова с одинаковым чтением.';
    recall.push(cardQuestion(goal, 'recall', { prompt, kind: 'input' },
      unambiguous ? [card.term, card.reading] : [card.term], explanation));
  }
  return [...listen, ...recall];
}

function kanjiChecks(signs) {
  const recognize = [];
  const recall = [];
  const read = [];
  for (const { goal, card, character, reading, meaning } of signs) {
    const explanation = 'В слове ' + card.term + ' знак ' + character + ' читается ' + reading + ' и связан со значением «' +
      meaning + '».';
    const recognizePrompt = 'Какое значение у знака «' + character + '» в этом слове?';
    const recognizeQuestion = choice(recognizePrompt, meaning, signs.filter(sign => sign.character !== character)
      .map(sign => sign.meaning), [goal, 'sign-to-meaning'], { ja: card.term }) ??
      { kind: 'input', prompt: recognizePrompt, ja: card.term };
    recognize.push(cardQuestion(goal, 'sign-to-meaning', recognizeQuestion, [meaning], explanation,
      value => normalizeAnswer(value).toLocaleLowerCase('ru')));
    const recallPrompt = 'Напишите кандзи со значением «' + meaning + '» в слове «' + meaningCue(card.meaning) + '».';
    recall.push(cardQuestion(goal, 'meaning-to-sign', { kind: 'input', prompt: recallPrompt }, [character], explanation));
    const readingPrompt = 'Напишите каной чтение знака «' + character + '» в этом слове.';
    read.push(cardQuestion(goal, 'reading', { kind: 'input', prompt: readingPrompt, ja: card.term }, [reading], explanation));
  }
  return [...recognize, ...recall, ...read];
}

function validAnswer(value) {
  return isText(value) && value.length <= 240 && value.isWellFormed() && !/[\x00-\x1f\x7f]/u.test(value);
}

function evaluate(entry, answer) {
  if (!validAnswer(answer)) return null;
  if (entry.question.kind === 'choice') {
    if (!entry.question.options.includes(answer)) return null;
    return entry.answers.includes(answer) ? 'correct' : 'review';
  }
  return entry.answers.some(expected => entry.normalize(expected) === entry.normalize(answer)) ? 'correct' : 'review';
}

function roundStats(saved) {
  let correct = 0;
  let review = 0;
  let skipped = 0;
  for (const directions of Object.values(saved.outcomes)) {
    for (const value of Object.values(directions)) {
      if (value.round !== saved.round) continue;
      if (value.last === 'correct') correct++;
      if (value.last === 'review') review++;
      if (value.last === 'skipped') skipped++;
    }
  }
  return { answered: correct + review, correct, skipped, review };
}

function storeOutcome(saved, entry, status) {
  const directions = saved.outcomes[entry.goal] ??= {};
  const outcome = directions[entry.direction] ?? { correct: 0, review: 0, skipped: 0 };
  directions[entry.direction] = { ...outcome, [status]: outcome[status] + 1, last: status, round: saved.round };
}

export function createLessonPreparation(topicId, cards) {
  if (typeof topicId !== 'string' || topicId.length > 120 || !contentId.test(topicId) ||
      !Array.isArray(cards) || !cards.length) throw new TypeError('Требуется тема и колода подготовки.');
  const deck = cards.map(copyCard);
  const words = deck.map((card, index) => ({
    card, meaning: meaningCue(card.meaning), goal: 'word-' + hash([topicId, index, card.term, card.reading]).slice(0, 24),
  }));
  const signs = deck.flatMap((card, word) => card.kanji.map((sign, index) => ({
    card, ...sign, meaning: meaningCue(sign.meaning),
    goal: 'kanji-' + hash([topicId, word, index, card.term, sign.character, sign.reading]).slice(0, 24),
  })));
  const entries = [];
  function addSeries(phase, rows) {
    entries.push(...rows.map((entry, index) => ({ phase, position: index + 1, total: rows.length, ...entry })));
  }
  const wordCards = deck.map(({ audio, ...card }) => ({ card }));
  addSeries('words', wordCards);
  addSeries('words', wordChecks(words));
  addSeries('kanji', wordCards.filter(({ card }) => card.kanji.length > 0));
  addSeries('kanji', kanjiChecks(signs));
  // Match saved progress to the sequence and grading contract, including whether sound is available.
  const signature = entries.map(({ phase, card, goal, direction, question, answers }) => {
    if (card) return [phase, card.term, card.reading, card.kanji.map(({ character, reading }) => [character, reading])];
    const { kind, prompt, ja, options, audio } = question;
    return [phase, goal, direction, kind, prompt, ja, options, Boolean(audio), answers];
  });
  const version = 'lesson-preparation-v1-' + hash([topicId, signature]);
  const directions = new Map();
  for (const { goal, direction } of entries) {
    if (!goal) continue;
    if (!directions.has(goal)) directions.set(goal, new Set());
    directions.get(goal).add(direction);
  }

  function state(saved) {
    if (saved === null) return { version, round: 1, index: 0, outcomes: {} };
    if (!isRecord(saved) || saved.version !== version || !natural(saved.round) || saved.round < 1 ||
        !natural(saved.index) || saved.index > entries.length || !isRecord(saved.outcomes)) return null;
    for (const [goal, records] of Object.entries(saved.outcomes)) {
      const available = directions.get(goal);
      if (!available || !isRecord(records)) return null;
      for (const [direction, record] of Object.entries(records)) {
        if (!available.has(direction) || !isRecord(record) || Object.keys(record).length !== 5 ||
            !outcomes.includes(record.last) ||
            !natural(record.round) || record.round < 1 || record.round > saved.round ||
            !outcomes.every(status => natural(record[status])) || record[record.last] === 0 ||
            record.correct + record.review + record.skipped > record.round) return null;
      }
    }
    for (const [index, entry] of entries.entries()) {
      if (!entry.question) continue;
      const settled = saved.outcomes[entry.goal]?.[entry.direction]?.round === saved.round;
      if ((index < saved.index && !settled) || (index > saved.index && settled)) return null;
    }
    return { version, round: saved.round, index: saved.index, outcomes: saved.outcomes };
  }

  function head(saved) {
    const entry = entries[saved.index];
    const itemId = 'prep-' + hash([version, saved.round, saved.index]).slice(0, 32);
    if (!entry) {
      return { itemId, phase: 'complete', step: 'summary', position: 0, total: 0, actions: ['repeat'] };
    }
    const { phase, position, total } = entry;
    const base = { itemId, phase, position, total };
    if (entry.card) return { ...base, step: 'study', actions: ['next', 'skip-phase'], card: structuredClone(entry.card) };
    const outcome = saved.outcomes[entry.goal]?.[entry.direction];
    if (outcome?.round === saved.round) {
      const status = outcome.last;
      const feedback = status === 'skipped' ? { status } : {
        status, expected: entry.answers[0], explanation: entry.explanation,
      };
      return { ...base, step: 'feedback', actions: ['next'], feedback };
    }
    return { ...base, step: 'question', actions: ['answer', 'skip', 'skip-phase'], question: structuredClone(entry.question) };
  }

  function view(saved) {
    const current = state(saved);
    return current ? { version, topicId, ...head(current), stats: roundStats(current) } : null;
  }

  function advance(saved, input) {
    const current = state(saved);
    if (!current || !isRecord(input)) return null;
    const { action, itemId, answer } = input;
    const active = head(current);
    if (itemId !== active.itemId || !active.actions.includes(action) || (action !== 'answer' && answer !== undefined)) {
      return null;
    }
    const entry = entries[current.index];
    if (action === 'repeat') {
      return current.round === Number.MAX_SAFE_INTEGER ? null :
        { ...structuredClone(current), round: current.round + 1, index: 0 };
    }
    if (action === 'next') return { ...structuredClone(current), index: current.index + 1 };
    const next = structuredClone(current);
    if (action === 'skip-phase') {
      while (entries[next.index]?.phase === entry.phase) {
        const skipped = entries[next.index++];
        if (skipped.question) storeOutcome(next, skipped, 'skipped');
      }
      return next;
    }
    const status = action === 'skip' ? 'skipped' : evaluate(entry, answer);
    if (!status) return null;
    storeOutcome(next, entry, status);
    return next;
  }

  return { version, view, advance };
}
