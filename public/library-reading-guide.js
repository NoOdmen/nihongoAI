const japanese = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]/u;
const kanji = /[\p{Unified_Ideograph}々]/u;
const guideEfforts = new Set(['basic', 'intermediate', 'advanced']);

export function* libraryReadingSpans({ text, readings }) {
  let offset = 0;
  for (const span of readings?.spans ?? []) {
    const { start, end, reading } = span ?? {};
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < offset || start >= end ||
        end > text.length || typeof reading !== 'string' || !reading) continue;
    const word = text.slice(start, end);
    if (!word.isWellFormed()) continue;
    yield { start, end, reading, word };
    offset = end;
  }
}

export function japaneseRangeFor(range, text) {
  const { start, end } = range ?? {};
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start) return null;
  if (text !== undefined) {
    const excerpt = text.slice(start, end);
    if (end > text.length || !excerpt.isWellFormed() || !japanese.test(excerpt)) return null;
  }
  return { start, end };
}

export function readingGuideFor(guide, text) {
  const { effort, reason, range } = guide ?? {};
  if (!guideEfforts.has(effort) || typeof reason !== 'string' || !reason.isWellFormed() || !reason.trim() ||
      reason.length > 300 || /[\r\n]/u.test(reason)) return null;
  const checkedRange = japaneseRangeFor(range, text);
  return checkedRange ? { effort, reason, range: checkedRange } : null;
}

export function describeLibraryReading(edition, grammar = [], knownReadings) {
  const { text } = edition;
  const editorial = grammar.map(note => readingGuideFor(note.readingGuide, text)).find(Boolean) ?? null;
  const { start, end } = editorial?.range ?? { start: 0, end: text.length };
  const spans = [...libraryReadingSpans(edition)].filter(span => span.start >= start && span.end <= end);
  if (!spans.length && !grammar.length) return null;

  let japaneseCount = 0;
  let kanjiCount = 0;
  let markedKanji = 0;
  let offset = start;
  let spanIndex = 0;
  for (const character of text.slice(start, end)) {
    if (japanese.test(character)) japaneseCount++;
    if (kanji.test(character)) {
      kanjiCount++;
      while (spans[spanIndex]?.end <= offset) spanIndex++;
      const span = spans[spanIndex];
      if (span && span.start <= offset && offset + character.length <= span.end) markedKanji++;
    }
    offset += character.length;
  }
  if (!japaneseCount) return null;

  const keys = new Set(spans.map(({ word, reading }) => JSON.stringify([word, reading])));
  const unconfirmedReadings = knownReadings ? [...keys].filter(key => !knownReadings.has(key)).length : null;
  return { japaneseCount, kanjiCount, markedKanji, uniqueReadings: keys.size, unconfirmedReadings,
    editorial, grammarCount: grammar.length };
}
