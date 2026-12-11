import assert from 'node:assert/strict';
import test from 'node:test';
import { describeLibraryReading, readingGuideFor } from '../public/library-reading-guide.js';

test('Ориентир считает позиции кандзи и точные пары только внутри проверенного примера', () => {
  const text = 'Q.\t𠮷野へ。山山崎。';
  const editorial = { effort: 'basic', reason: 'Учебная реплика.', range: { start: 3, end: 11 } };
  const readings = { spans: [
    { start: 3, end: 6, reading: 'よしの' },
    { start: 8, end: 9, reading: 'やま' },
    { start: 9, end: 10, reading: 'やま' },
  ] };
  const known = new Set([JSON.stringify(['山', 'やま'])]);
  assert.deepEqual(describeLibraryReading({ text, readings }, [{ readingGuide: editorial }], known), {
    japaneseCount: 6, kanjiCount: 5, markedKanji: 4, uniqueReadings: 2, unconfirmedReadings: 1,
    editorial, grammarCount: 1,
  });
  const clipped = { ...editorial, range: { start: 5, end: 10 } };
  const description = describeLibraryReading({ text, readings }, [{ readingGuide: clipped }]);
  assert.equal(description.kanjiCount, 3);
  assert.equal(description.markedKanji, 2);
  assert.equal(description.uniqueReadings, 1);
  assert.equal(description.unconfirmedReadings, null);
});

test('Написание с другим чтением, непроверенный текст и неверный диапазон не подтверждают знакомство', () => {
  const text = '生、生。';
  const readings = { spans: [{ start: 0, end: 1, reading: 'なま' }, { start: 2, end: 3, reading: 'せい' }] };
  const known = new Set([JSON.stringify(['生', 'なま'])]);
  const result = describeLibraryReading({ text, readings }, [], known);
  assert.equal(result.uniqueReadings, 2);
  assert.equal(result.unconfirmedReadings, 1);
  assert.equal(result.editorial, null);
  assert.equal(describeLibraryReading({ text }), null);
  assert.equal(describeLibraryReading({ text: 'A textbook heading' }, [{ title: 'Пояснение' }]), null);
  assert.equal(readingGuideFor({ effort: 'basic', reason: 'Частичный знак.', range: { start: 1, end: 3 } }, '𠮷野'), null);
});
