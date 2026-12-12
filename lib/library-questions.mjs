import { libraryReadingSpans } from '../public/library-reading-guide.js';
import { normalizeGlossaryQuery } from './course-glossary.mjs';

const japanese = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const questionKinds = [
  ['reading', /(?<!\p{Letter})(?:чита|прочита|прочес|произно|произне|произнош|звуч|фуриган)/u],
  ['meaning', /(?:знач|означа|смысл|о ч[её]м|как понять)/u],
  ['grammar', /(?:почему\s+(?:здесь|тут)\s+[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|граммат|частиц|окончан|конструкц|(?<!\p{Letter})форм(?:[аеуы]|ой|ами)(?!\p{Letter})|спряга|падеж|как построен)/u],
  ['translation', /(?:перевод|перевес|перевед|по-русски)/u],
];
const wholeFragment = /(?:весь|целый)\s+(?:абзац|фрагмент|текст)|(?:всего|целого)\s+(?:абзаца|фрагмента|текста)|целиком/u;
const maxItems = 12;

function uniqueItems(items) {
  return [...new Map(items.map(item => [JSON.stringify(item), item])).values()].slice(0, maxItems);
}

function exactDictionary(lookup, text) {
  const query = normalizeGlossaryQuery(text);
  if (!query || query.length > 80) return [];
  return lookup(query).flatMap(({ term, reading, meaning, matchedForm, matchedReading }) => {
    if (normalizeGlossaryQuery(matchedForm ?? term) !== query) return [];
    return [{ text, reading: matchedReading ?? reading, meaning }];
  });
}

export function answerLibraryQuestion(fragment, { start, end, question }, lookup) {
  const { text, grammar = [], translation } = fragment;
  const excerpt = text.slice(start, end).trim();
  if (end > text.length || !excerpt.isWellFormed() || !japanese.test(excerpt)) return null;

  const normalized = question.normalize('NFKC').toLowerCase();
  const kinds = questionKinds.filter(([, pattern]) => pattern.test(normalized)).map(([kind]) => kind);
  if (!kinds.length) return { status: 'clarify', answers: [] };
  const spans = [...libraryReadingSpans(fragment)].filter(span => span.start >= start && span.end <= end);
  const selectedWhole = excerpt === text.trim();
  const asksAboutWhole = selectedWhole || wholeFragment.test(normalized);
  if (translation && asksAboutWhole && kinds.includes('meaning') && !kinds.includes('translation')) kinds.push('translation');
  const dictionary = () => {
    const words = new Map(spans.map(({ word, reading }) => [word, reading]));
    if (!words.has(excerpt)) words.set(excerpt, null);
    return [...words].flatMap(([word, reading]) =>
      exactDictionary(lookup, word).filter(entry => !reading || entry.reading === reading));
  };
  const items = {
    reading() {
      if (spans.length) return spans.map(({ word, reading }) => ({ text: word, reading }));
      return exactDictionary(lookup, excerpt).map(({ text, reading }) => ({ text, reading }));
    },
    meaning: dictionary,
    grammar() {
      return grammar.filter(({ selectionRange }) => selectedWhole ||
        selectionRange && selectionRange.start >= start && selectionRange.end <= end)
        .map(({ id, title, explanation }) => ({ id, title, explanation }));
    },
    translation() {
      if (!translation || !asksAboutWhole) return [];
      const { author, revision, text } = translation;
      return [{ author, revision, text }];
    },
  };
  const answers = kinds.map(kind => ({ kind, items: uniqueItems(items[kind]()) }));
  if (!asksAboutWhole && kinds.includes('translation') && !kinds.includes('meaning')) {
    const derived = uniqueItems(dictionary());
    if (derived.length) answers.push({ kind: 'meaning', items: derived });
  }
  return { status: answers.some(answer => answer.items.length) ? 'answer' : 'unavailable', answers };
}
