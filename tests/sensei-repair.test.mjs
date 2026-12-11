import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { grade, loadCourse } from '../lib/course.mjs';
import { gradeSenseiRepair, senseiRepairHint, senseiRepairIds, senseiRepairUnit, senseiRepairVersion }
  from '../lib/sensei-repair.mjs';

const courseFile = fileURLToPath(new URL('../public/course.json', import.meta.url));
const exercises = loadCourse(courseFile).lessons.flatMap(lesson => lesson.exercises);
const samples = [
  ['introductions-topic', '姉は先生です。', 'あねはせんせいです', '姉を先生です。'],
  ['introductions-affirmative', '留学生です。', 'りゅうがくせいです', '留学生ですか。'],
  ['introductions-question', '医者ですか。', 'いしゃですか？', '医者です。'],
  ['cafe-order-object', '切符をください。', 'きっぷを下さい', '切符にください。'],
  ['cafe-order-request', 'りんごをください。', 'リンゴを下さい', 'りんごを買いました。'],
  ['cafe-order-water', 'はがきをください。', '葉書を下さい', 'はがきにください。'],
  ['meeting-plans-time', '午後七時に始めましょう。', '午後７時に始めましょう', '午後七時で始めましょう。'],
  ['meeting-plans-place', '教室で昼ご飯を食べましょう。', 'きょうしつでひるごはんをたべましょう',
    '教室を昼ご飯を食べましょう。'],
  ['meeting-plans-combine', '午後二時に音楽室で練習しましょう。', '午後２時に音楽室で練習しましょう',
    '午後二時で音楽室に練習しましょう。'],
];

const compact = value => value.normalize('NFKC').replace(/[\p{Punctuation}\s]/gu, '');

test('альтернативное объяснение и перенос есть у каждого из девяти заданий курса', () => {
  assert.equal(senseiRepairVersion, 'sensei-repair-v1');
  assert.equal(new Set(senseiRepairIds).size, 9);
  assert.deepEqual(senseiRepairIds, exercises.map(exercise => exercise.id));
  assert.deepEqual(samples.map(([id]) => id), senseiRepairIds);

  for (const original of exercises) {
    const hint = senseiRepairHint(original.id);
    const unit = senseiRepairUnit(original.id);
    assert.deepEqual(Object.keys(hint).sort(), ['example', 'explanation', 'title', 'translation']);
    assert.deepEqual(Object.keys(unit).sort(), ['intro', 'ja', 'prompt', 'title']);
    assert.ok(Object.values(hint).every(value => typeof value === 'string' && value.trim()));
    assert.ok(Object.values(unit).every(value => typeof value === 'string' && value.trim()));
    assert.match(hint.example, /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u, original.id);
    assert.match(hint.translation, /\p{Script=Cyrillic}/u, original.id);
    assert.notEqual(hint.explanation, original.explanation);
    assert.notEqual(hint.explanation, original.tutorHint);
    assert.notEqual(unit.prompt, original.prompt);
    assert.notEqual(unit.ja, original.ja);
    const publicHint = compact(Object.values(hint).join(' '));
    for (const oldAnswer of original.answers) {
      assert.ok(!publicHint.includes(compact(oldAnswer)), original.id + ' раскрывает исходный ответ ' + oldAnswer);
      assert.equal(grade(original, oldAnswer), true);
    }
  }
  assert.deepEqual(loadCourse(courseFile).lessons.flatMap(lesson => lesson.exercises), exercises);
});

test('отложенный перенос принимает заданные записи, отчётливо отличает ошибку и скрывает ключи до ответа', () => {
  for (const [id, canonical, variant, other] of samples) {
    const scored = gradeSenseiRepair(id, canonical);
    assert.deepEqual(Object.keys(scored).sort(), ['correct', 'expected', 'explanation']);
    assert.equal(scored.correct, true, id);
    assert.equal(scored.expected, canonical, id);
    assert.deepEqual(gradeSenseiRepair(id, '　' + variant + ' '), scored, id);
    assert.deepEqual(gradeSenseiRepair(id, other), { ...scored, correct: false }, id);

    const hint = senseiRepairHint(id);
    const unit = senseiRepairUnit(id);
    const publicText = compact([...Object.values(hint), ...Object.values(unit)].join(' '));
    for (const spelling of [canonical, variant]) {
      assert.ok(!publicText.includes(compact(spelling)), id + ' раскрывает отложенный ответ ' + spelling);
    }
    assert.ok(!publicText.includes(compact(scored.explanation)), id);
  }
});

test('неизвестное задание и непригодный формат ответа не дают результата', () => {
  for (const unknown of [null, 'toString', 'diagnostic-1']) {
    assert.equal(senseiRepairHint(unknown), null);
    assert.equal(senseiRepairUnit(unknown), null);
    assert.equal(gradeSenseiRepair(unknown, 'はい。'), null);
  }
  for (const malformed of [null, [], 42, '', '　 ', 'あ'.repeat(241), '\uD800', 'あ\nい', 'あ\x00い']) {
    assert.equal(gradeSenseiRepair(senseiRepairIds[0], malformed), null);
  }
});
