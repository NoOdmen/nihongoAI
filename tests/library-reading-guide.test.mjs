import assert from 'node:assert/strict';
import test from 'node:test';
import { describeLibraryReading, readingGuideFor, recommendLibraryStudy } from '../public/library-reading-guide.js';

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

test('Подготовка выбирает следующий локальный формат по данным фрагмента и ученика', () => {
  const topic = { id: 'm-place', title: 'Место действия', level: 'N5' };
  const grammar = [{ topic }];
  const guide = { uniqueReadings: 2, unconfirmedReadings: 1 };
  const confirmedGuide = { ...guide, unconfirmedReadings: 0 };
  const fresh = { id: 'new', status: 'ready' };
  const incorrect = { id: 'answered', status: 'incorrect', attempt: 'a' };
  const followUp = { ...incorrect, followUp: { exerciseId: 'follow-up', version: 'v', after: 'a' } };
  const review = { id: 'written', status: 'review', attempt: 'b' };
  const complete = { id: 'answered', status: 'complete' };
  const choose = (status, extra, options = {}) => recommendLibraryStudy({
    grammar, guide, exercises: [fresh],
    grammarChecks: [{ topicId: topic.id, status, remaining: 1, ...extra }], ...options,
  });
  assert.deepEqual(choose('needs-review', { resume: true, practiceId: 'practice' }),
    { kind: 'diagnostic', topic, reason: 'resume' });
  assert.deepEqual(choose('needs-review', { practiceId: 'practice', remaining: 0 }),
    { kind: 'practice', topic, reason: 'needs-review', practiceId: 'practice' });
  assert.deepEqual(choose('needs-review', {}),
    { kind: 'grammar', topic, reason: 'needs-review' });
  assert.deepEqual(choose('unchecked', {}, { exercises: [fresh, followUp] }),
    { kind: 'follow-up', exercise: followUp, reason: 'retry-in-new-context' });
  assert.deepEqual(choose('unchecked', {}, { exercises: [fresh, incorrect, review] }),
    { kind: 'review', exercise: review, reason: 'written-review' });
  assert.deepEqual(choose('unchecked', {}, { exercises: [fresh, incorrect] }),
    { kind: 'review', exercise: incorrect, reason: 'previous-error' });
  assert.deepEqual(choose('unchecked', {}), { kind: 'readings', count: 1, reason: 'unconfirmed-readings' });
  assert.deepEqual(choose('partial', {}, { guide: confirmedGuide }),
    { kind: 'diagnostic', topic, reason: 'partial' });
  assert.deepEqual(choose('partial', { remaining: 0 }, { guide: confirmedGuide }),
    { kind: 'exercise', exercise: fresh, reason: 'ready-exercise' });
  assert.deepEqual(choose('unchecked', {}, { guide: confirmedGuide, exercises: [] }),
    { kind: 'diagnostic', topic, reason: 'unchecked' });
  assert.deepEqual(choose('confirmed', {}, { guide: confirmedGuide, exercises: [complete] }),
    { kind: 'read', reason: 'completed-exercise' });
  assert.deepEqual(choose('confirmed', {}, { guide: confirmedGuide, exercises: [] }),
    { kind: 'read', reason: 'confirmed-material' });
  assert.deepEqual(choose('needs-review', { resume: true }, { cached: true, exercises: [review] }),
    { kind: 'readings', reason: 'readings-available' });
  assert.deepEqual(choose('uncovered', {}, { guide: { uniqueReadings: 1, unconfirmedReadings: null }, exercises: [] }),
    { kind: 'readings', reason: 'readings-available' });
  assert.deepEqual(choose('uncovered', {}, { guide: null, exercises: [] }),
    { kind: 'grammar', topic, reason: 'grammar-available' });
  assert.equal(recommendLibraryStudy({ exercises: [{ id: 'x' }], grammarChecks: [{ topicId: topic.id, resume: true }] }), null);
});
