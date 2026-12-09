import test from 'node:test';
import assert from 'node:assert/strict';
import { getCurriculum } from '../server/curriculum.mjs';

test('starter curriculum has navigable prerequisites and answerable choices', () => {
  const course = getCurriculum();
  const lessons = new Set(), exercises = new Set();
  assert.equal(course.status,'review_needed');
  assert.ok(course.lessons.length >= 2);
  for (const lesson of course.lessons) {
    assert.ok(!lessons.has(lesson.id));
    for (const prerequisite of lesson.prerequisites) assert.ok(lessons.has(prerequisite), `Missing or cyclic prerequisite ${prerequisite}`);
    lessons.add(lesson.id);
    assert.ok(lesson.sources.length && lesson.examples.length && lesson.exercises.length);
    for (const example of lesson.examples) assert.ok(example.japanese && example.reading && example.translation);
    for (const exercise of lesson.exercises) {
      assert.ok(!exercises.has(exercise.id)); exercises.add(exercise.id);
      assert.ok(Number.isInteger(exercise.answerIndex) && exercise.answerIndex >= 0 && exercise.answerIndex < exercise.options.length);
      assert.equal(new Set(exercise.options).size,exercise.options.length);
    }
  }
  course.lessons.length = 0;
  assert.ok(getCurriculum().lessons.length > 0);
});

test('new action lessons follow the existing sequence and have stable answer keys', () => {
  const lessons = getCurriculum().lessons;
  const byId = new Map(lessons.map(lesson => [lesson.id,lesson]));
  const expected = [
    ['starter-polite-verbs','starter-possessive-no',['飲みます。','Ем / буду есть.']],
    ['starter-object-wo','starter-polite-verbs',['Книга.','水を飲みます。']],
    ['starter-verb-negative','starter-object-wo',['水を飲みません。','読みません']],
    ['starter-time-ni','starter-verb-negative',['В семь часов.','Читаю книгу в восемь.']]
  ];
  for (const [id,prerequisite,answers] of expected) {
    const lesson = byId.get(id);
    assert.ok(lesson.prerequisites.includes(prerequisite));
    assert.deepEqual(lesson.exercises.map(item => item.options[item.answerIndex]),answers);
    assert.ok(lesson.examples.every(item => item.japanese && item.reading && item.translation));
    assert.ok(lesson.sources.every(item => item.locator && item.status));
  }
});
