import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const readJson = path => JSON.parse(readFileSync(new URL('../' + path, import.meta.url), 'utf8'));
const course = readJson('public/course.json');
const { routes } = readJson('knowledge/lesson-routes.json');
const readings = readJson('knowledge/lesson-readings.json');

const japanese = '[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}々ー]';
const containsJapanese = new RegExp(japanese, 'u');
const printedReading = new RegExp('(?<=' + japanese + ')（[\\p{Script=Hiragana}\\p{Script=Katakana}ー]+）', 'gu');
const japaneseSpan = new RegExp('、?' + japanese + '+(?:[ 　、。？！]+' + japanese + '+)*[。？！]?', 'gu');
const hiragana = /^[\p{Script=Hiragana}ー]+$/u;
const silent = /^[\p{Punctuation}\s]+$/u;
const containsPause = /[\p{Punctuation}\s]/u;
const particles = new Map([['は', 'わ'], ['へ', 'え'], ['を', 'お']]);
const joinExample = tokens => tokens.map(({ text }) => text).join('');

function japaneseFragments(text) {
  // A printed kana gloss describes the pronunciation of the preceding span.
  // Keeping it out of the spoken text avoids reading the same phrase twice.
  return text.replace(printedReading, ' ').match(japaneseSpan) ?? [];
}

test('Разметка покрывает ровно учебные японские строки из разрешённых полей', () => {
  const expected = new Set();

  for (const { context, points, examples } of course.lessons) {
    for (const { ja } of examples) expected.add(ja);
    for (const text of [context, ...points.flatMap(({ pattern, explanation }) => [pattern, explanation])]) {
      for (const fragment of japaneseFragments(text)) expected.add(fragment);
    }
  }

  for (const { words, kanji, grammar } of routes) {
    for (const { term, meaning, example, translation } of words.cards) {
      expected.add(term);
      expected.add(joinExample(example));
      for (const text of [meaning, translation]) {
        for (const fragment of japaneseFragments(text)) expected.add(fragment);
      }
    }
    for (const { meaning } of kanji.cards) {
      for (const fragment of japaneseFragments(meaning)) expected.add(fragment);
    }
    expected.add(joinExample(grammar.example));
    for (const text of [grammar.explanation, grammar.translation]) {
      for (const fragment of japaneseFragments(text)) expected.add(fragment);
    }
  }

  const actual = readings.lines.map(({ text }) => text);
  assert.deepEqual([...actual].sort(), [...expected].sort());
});

test('Записаны чтения каждого слова и каждого знака в карточках', () => {
  const cardTerms = routes.flatMap(({ words, kanji }) => [
    ...words.cards.map(({ term, reading }) => [term, reading]),
    ...kanji.cards.map(({ character, reading }) => [character, reading]),
  ]);
  assert.deepEqual(readings.terms, cardTerms);

  const lines = new Map(readings.lines.map(({ text, words }) => [text, words]));
  for (const { words } of routes) {
    for (const { term, reading } of words.cards) {
      assert.deepEqual(lines.get(term), [[term, reading]], term);
    }
  }
});

test('Фрагменты сохраняют исходную строку, частицы и паузы', () => {
  assert.deepEqual(Object.keys(readings).sort(), ['lines', 'terms', 'version']);
  assert.equal(readings.version, 'lesson-readings-v1');
  for (const line of readings.lines) {
    assert.deepEqual(Object.keys(line).sort(), ['text', 'words']);
    assert.ok(containsJapanese.test(line.text));
    assert.ok(Array.isArray(line.words) && line.words.length > 0);
    for (const word of line.words) {
      assert.ok(Array.isArray(word) && word.length === 2, line.text);
      const [surface, reading] = word;
      assert.ok(typeof surface === 'string' && surface.length > 0, line.text);
      if (silent.test(surface)) assert.equal(reading, '', line.text);
      else {
        assert.ok(!containsPause.test(surface), line.text);
        assert.ok(typeof reading === 'string' && hiragana.test(reading), line.text);
      }
      if (particles.has(surface)) assert.equal(reading, particles.get(surface), line.text);
    }
    assert.equal(line.words.map(([surface]) => surface).join(''), line.text);
  }
  assert.ok(readings.terms.every(([term, reading]) => containsJapanese.test(term) && hiragana.test(reading)));
});

test('Частицы выделены, спряжённые формы идут целиком', () => {
  const lines = new Map(readings.lines.map(({ text, words }) => [text, words]));
  assert.deepEqual(lines.get('私は高校生です。よろしくお願いします。').slice(0, 2), [['私', 'わたし'], ['は', 'わ']]);
  assert.deepEqual(lines.get('どこで会いますか。').slice(2, 4), [['会います', 'あいます'], ['か', 'か']]);
  assert.deepEqual(lines.get('すみません、アイスティーをください。').slice(2, 4), [['アイスティー', 'あいすてぃー'], ['を', 'お']]);
});
