import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { normalizeAnswer } from '../lib/course.mjs';
import { loadLearningContent } from '../lib/learning-content.mjs';
import { gradeRecoveryPractice, publicRecoveryPractice, recoveryPracticeKey } from '../lib/recovery-practice.mjs';
import { nextRecoveryPracticeVariant, recoveryPracticeForError } from '../lib/recovery-practice-variants.mjs';

const root = resolve(import.meta.dirname, '..');
const { recoveryBank, recoveryPractice, recoveryVariants } = loadLearningContent(root);
const topicId = 'n5-wishes-and-purpose';
const base = recoveryPractice.byTopicSkill.get(recoveryPracticeKey(topicId, 'grammar'));
const readKnowledge = file => JSON.parse(readFileSync(new URL('../knowledge/' + file + '.json', import.meta.url), 'utf8'));
const authored = readKnowledge('recovery-n5-wishes-grammar');
const cases = new Map([
  ['item-and-action', 'item-action'],
  ['trip-for-lunch', 'purpose'],
  ['question-and-negative', 'question-negative'],
  ['trip-for-a-friend', 'purpose'],
]);
const getRepair = (probeId, status) => recoveryPracticeForError(recoveryVariants, base, { exerciseId: probeId, status });
const repairId = suffix => 'practice-variant-' + topicId + '-repair-' + suffix;

test('Четыре ошибки урока 13 назначают три целевые отработки без изменения обычной практики', () => {
  assert.equal(base.id, authored.blocks[0].id);
  assert.deepEqual(base.exercise, authored.blocks[0].exercise);
  assert.equal(recoveryVariants.byBase.has(base.id), false);
  assert.equal(nextRecoveryPracticeVariant(recoveryVariants, base, () => ({ status: 'correct' })), undefined);
  for (const [probe, repair] of cases) {
    const id = 'recovery-n5-wishes-grammar-' + probe;
    assert.ok(authored.questions.some(question => question.id === id));
    assert.equal(getRepair(id, 'incorrect').id, repairId(repair));
    for (const status of ['correct', 'review', 'skipped']) assert.equal(getRepair(id, status), base);
  }
  assert.equal(getRepair('recovery-n4-minna-14-grammar-01', 'incorrect'), base);
});

test('Отработки урока 13 имеют свежие условия и проверяемые ответы', () => {
  const closed = [
    ...[...recoveryBank.questions.values()].filter(question => question.topicId === topicId),
    ...readKnowledge('wishes-assessment').items,
    ...readKnowledge('recovery-n5-wishes-transfer').units.map(unit => unit.exercise),
  ];
  const oldPrompts = new Set(closed.map(question => normalizeAnswer(question.prompt)));
  const oldKeys = new Set(closed.flatMap(question => question.answers).map(normalizeAnswer));
  for (const suffix of new Set(cases.values())) {
    const { block } = recoveryVariants.byId.get(repairId(suffix));
    const { exercise } = block;
    assert.ok(!oldPrompts.has(normalizeAnswer(exercise.prompt)));
    assert.ok(!oldKeys.has(normalizeAnswer(exercise.answers[0])));
    assert.equal(gradeRecoveryPractice(exercise, exercise.answers[0]), 'correct');
    for (const distractor of exercise.options.filter(option => option !== exercise.answers[0])) {
      assert.equal(gradeRecoveryPractice(exercise, distractor), 'incorrect');
    }
    const publicExercise = publicRecoveryPractice(block).exercise;
    assert.equal(publicExercise.answers, undefined);
    assert.equal(publicExercise.explanation, undefined);
  }
  const { exercise } = recoveryVariants.byId.get(repairId('purpose')).block;
  assert.equal(exercise.ja, '午後は楽器店へ＿＿。');
  assert.deepEqual(exercise.answers, ['ピアノを見に行きます']);
  assert.ok(exercise.options.includes('バスで行きます'));
  assert.match(exercise.explanation, /ピアノを見に обозначает цель похода\./u);
});
