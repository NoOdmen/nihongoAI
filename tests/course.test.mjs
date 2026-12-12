import assert from 'node:assert/strict';
import { test } from 'node:test';
import { grade, loadCourse, publicCourse, validateCourse } from '../lib/course.mjs';
import { assessCourseAnswer, normalizeClockHours } from '../lib/answer-format.mjs';
import { gradeRecoveryPractice } from '../lib/recovery-practice.mjs';

const course = loadCourse(new URL('../public/course.json', import.meta.url));

test('три связанных урока, две формы ответа и все ключи работают', () => {
  assert.equal(course.lessons.length, 3);
  assert.deepEqual(course.lessons.map(lesson => lesson.id), ['introductions', 'cafe-order', 'meeting-plans']);
  const allQuestions = [...course.diagnostic, ...course.lessons.flatMap(lesson => lesson.exercises)];
  assert.equal(allQuestions.length, 12);
  for (const lesson of course.lessons) {
    assert.deepEqual(new Set(lesson.exercises.map(question => question.kind)), new Set(['choice', 'input']));
  }
  for (const question of allQuestions) {
    for (const answer of question.answers) assert.equal(grade(question, answer), true, question.id);
    if (question.kind === 'choice') {
      for (const option of question.options.filter(option => option !== question.answers[0])) {
        assert.equal(grade(question, option), false, question.id);
      }
    }
  }
});

test('японский ввод допускает внешние пробелы, NFC и перечисленные варианты', () => {
  const question = course.lessons[0].exercises[1];
  assert.equal(grade(question, '　だいか\u3099くせいて\u3099す  '), true);
  assert.equal(grade(question, '大学生です。'), false);
  assert.equal(grade(question, '大学生 です'), false);
  assert.equal(grade(question, '大学生ですか'), false);
  assert.equal(grade(question, '  '), null);
});

test('запись в пропуске, чтение и язык проверяются по требованиям конкретного задания', () => {
  const [intro, cafe, meeting] = course.lessons;
  assert.deepEqual(assessCourseAnswer(intro.exercises[1], '大学生です。'), { status: 'format',
    assessment: { entered: '大学生です。', status: 'format', issues: ['terminal-punctuation'] } });
  assert.equal(assessCourseAnswer(intro.exercises[1], '大学生でした。').status, 'incorrect');
  assert.equal(assessCourseAnswer(intro.exercises[1], '大学生ですか。').status, 'incorrect');
  assert.deepEqual(assessCourseAnswer(intro.exercises[1], 'だいがくせいいです').assessment.issues, ['possible-duplicate']);
  assert.deepEqual(assessCourseAnswer(cafe.exercises[1], '下さい').assessment.issues, ['hiragana']);
  assert.deepEqual(assessCourseAnswer(meeting.exercises[2], 'に　で。').assessment.issues, ['spacing', 'terminal-punctuation']);
  assert.equal(assessCourseAnswer(meeting.exercises[2], 'でに。').status, 'incorrect');
  assert.deepEqual(assessCourseAnswer(meeting.exercises[0], 'ﾆ').assessment.issues, ['width', 'hiragana']);
  assert.equal(normalizeClockHours('二時から十二時まで、二時間半。'), '2時から12時まで、二時間半。');
  assert.equal(normalizeClockHours('百二時、二十五時。'), '百二時、二十五時。');

  const writing = { id: 'recovery-n5-write-leave-building-at-two', answers: ['二時にこの建物を出ます。'], reviewUnlisted: true };
  assert.equal(gradeRecoveryPractice(writing, '２時にこの建物を出ます。'), 'correct');
  assert.equal(gradeRecoveryPractice(writing, '三時にこの建物を出ます。'), 'review');
  assert.equal(gradeRecoveryPractice(writing, '２時にこの建物に入ります。'), 'review');
  assert.equal(gradeRecoveryPractice({ ...writing, id: 'other-exercise' }, '２時にこの建物を出ます。'), 'review');
});

test('валидация отклоняет повторные ID и ключи вне вариантов', () => {
  const invalid = structuredClone(course);
  invalid.diagnostic[0].id = invalid.lessons[0].id;
  assert.throws(() => validateCourse(invalid), /идентификатор/u);
  invalid.diagnostic[0] = { ...course.diagnostic[0], answers: ['вне списка'] };
  assert.throws(() => validateCourse(invalid), /варианты/u);
});

test('ключ и объяснение отсутствуют в начальных данных браузера', () => {
  const visible = publicCourse(course);
  const questions = [...visible.diagnostic, ...visible.lessons.flatMap(lesson => lesson.exercises)];
  assert.ok(questions.every(question => !('answers' in question) && !('explanation' in question)));
});
