import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { loadLearningContent } from '../lib/learning-content.mjs';
import { grammarRecoveryErrors, grammarRecoveryForms, grammarRecoveryTopicIds } from '../lib/recovery-flow.mjs';
import { buildLevelWorkload } from '../lib/n5-workload.mjs';
import { selectRecoveryNextStep } from '../lib/recovery-next-step.mjs';
import { recoveryPracticeKey } from '../lib/recovery-practice.mjs';
import { nextRecoveryPracticeVariant, recoveryPracticeForError } from '../lib/recovery-practice-variants.mjs';

const root = resolve(import.meta.dirname, '..');
const { recoveryBank: bank, recoveryPractice, recoveryVariants } = loadLearningContent(root);
const authored = JSON.parse(readFileSync(new URL('../knowledge/recovery-n4-minna-14-grammar.json', import.meta.url), 'utf8'));
const topicId = 'n4-requests-help-and-actions';
const skillId = 'grammar';
const level = 'N4';
const base = recoveryPractice.byTopicSkill.get(recoveryPracticeKey(topicId, skillId));
const errorAt = '2026-01-03T00:00:00.000Z';
const variantId = focus => 'practice-variant-' + topicId + '-repair-' + focus;
const practiceForError = (block, answer) => recoveryPracticeForError(recoveryVariants, block, answer);
const probe = offset => ({ topicId, skillId, level, exerciseId: authored.questions[offset].id, practice: false,
  status: 'incorrect', at: errorAt });
const correct = createdAt => ({ status: 'correct', createdAt });

test('Ошибки 01, 02 и 04 выбирают две целевые отработки без изменений основной очереди', () => {
  const cases = [[0, 'request', '呼んでください'], [1, 'offer', '掃除しましょうか'], [3, 'offer', '掃除しましょうか']];
  assert.equal(base.id, authored.blocks[0].id);
  assert.deepEqual(base.exercise, authored.blocks[0].exercise);
  for (const [offset, focus, expected] of cases) {
    const target = practiceForError(base, probe(offset));
    assert.equal(target.id, variantId(focus));
    assert.deepEqual(target.exercise.answers, [expected]);
    assert.ok(target.exercise.options.includes(expected));
    assert.ok(!authored.questions.some(question => question.prompt === target.exercise.prompt));
    assert.equal(practiceForError(base, { ...probe(offset), status: 'correct' }), base);
  }
  assert.equal(practiceForError(base, probe(2)), base);
  assert.equal(recoveryVariants.byBase.has(base.id), false);
  assert.equal(nextRecoveryPracticeVariant(recoveryVariants, base, () => correct(errorAt)), undefined);
  const old = recoveryPractice.byTopicSkill.get(recoveryPracticeKey('meeting-plans', skillId));
  const ordinary = nextRecoveryPracticeVariant(recoveryVariants, old, block => block === old && correct(errorAt));
  assert.equal(ordinary.id, 'practice-variant-meeting-plans-repair-meeting-reply');
});

test('План и нагрузка ждут верного результата именно назначенной отработки после ошибки', () => {
  const attempts = new Map([[base.id, correct('2026-01-05T00:00:00.000Z')]]);
  const getPractice = block => attempts.get(block.id);
  const evidence = [probe(1)];
  const history = { evidence, reviewedIds: new Set(evidence.map(answer => answer.exerciseId)) };
  const practice = recoveryPractice.byTopicSkill;
  const plan = () => selectRecoveryNextStep({ bank, skills: new Map([[skillId, 'Грамматика']]), practice, getPractice,
    practiceForError, getProgress: () => history });
  const workload = () => buildLevelWorkload({ level: { id: level, topics: [{ id: topicId, title: 'Просьбы и помощь',
    skills: [{ id: skillId, title: 'Грамматика' }] }] }, questions: bank.questions.values(), practice, getPractice,
    practiceForError, getEvidence: () => history, dueCards: 0, pace: [] }).topics[0].skills[0];
  const targetId = variantId('offer');
  for (const result of [undefined, correct('2026-01-02T00:00:00.000Z'), { status: 'incorrect', createdAt: errorAt }]) {
    attempts.set(targetId, result);
    assert.equal(plan().blockId, targetId);
    assert.equal(workload().status, 'practice');
    assert.equal(workload().practice.id, targetId);
  }
  attempts.set(targetId, correct('2026-01-04T00:00:00.000Z'));
  assert.equal(plan().action, 'recheck');
  assert.equal(workload().status, 'recheck');
});

test('Общая карта форм связывает пробы 13 и 14, подтверждение одной темы не закрывает ошибку в другой', () => {
  const wishes = 'n5-wishes-and-purpose';
  assert.deepEqual(grammarRecoveryTopicIds, [wishes, topicId,
    'n4-permission-and-state', 'n4-sequences-and-descriptions', 'n4-negative-requests-and-obligations']);
  const wishesForms = grammarRecoveryForms(wishes);
  assert.deepEqual(wishesForms.map(form => [form.id, form.probeIds.length]),
    [['item-action', 1], ['purpose', 2], ['question-negative', 1]]);
  assert.deepEqual(grammarRecoveryForms(topicId).map(form => [form.id, form.probeIds.length]),
    [['request', 1], ['offer', 2], ['ongoing', 1]]);
  assert.deepEqual(grammarRecoveryForms('unrelated'), []);
  for (const id of grammarRecoveryTopicIds) {
    for (const { probeIds } of grammarRecoveryForms(id)) {
      for (const probeId of probeIds) {
        const question = bank.questions.get(probeId);
        assert.equal(question?.topicId, id);
        assert.equal(question?.skillId, skillId);
      }
    }
  }
  const missed = { ...probe(0), topicId: wishes, level: 'N5', exerciseId: wishesForms[0].probeIds[0] };
  const n4Confirmed = [probe(0), probe(1)].map(answer => ({ ...answer, status: 'correct' }));
  assert.deepEqual(grammarRecoveryErrors(wishes, [missed, ...n4Confirmed]), [missed]);
  assert.deepEqual(grammarRecoveryErrors(topicId, [missed, ...n4Confirmed]), []);
});

// In these two lessons the second form is repeated by the fourth probe.
for (const id of ['n5-wishes-and-purpose', topicId]) {
  test('Последний ответ по каждой форме определяет подтверждение ' + id, () => {
    const { level, title } = bank.topics.get(id);
    const [first, repeated, third] = grammarRecoveryForms(id).map(form => form.probeIds);
    const probeIds = [...first, ...repeated, ...third];
    const answer = (exerciseId, status) => ({ topicId: id, skillId, level, exerciseId, status, practice: false, at: errorAt });
    const good = exerciseId => answer(exerciseId, 'correct');
    const bad = exerciseId => answer(exerciseId, 'incorrect');
    const practice = recoveryPractice.byTopicSkill;
    const passed = new Map();
    const snapshot = (evidence, reviewedIds = new Set(), activeExerciseId) => {
      const report = buildLevelWorkload({ level: { id: level, topics: [{ id, title,
        skills: [{ id: skillId, title: 'Грамматика' }] }] }, questions: bank.questions.values(), practice,
        getPractice: block => passed.get(block.id), practiceForError,
        getEvidence: () => ({ evidence, reviewedIds, activeExerciseId }), dueCards: 0, pace: [] });
      return { status: report.topics[0].skills[0].status, remaining: report.workload.checks.count };
    };

    const firstTwo = [good(first[0]), good(repeated[0])];
    assert.deepEqual(snapshot([]), { status: 'check', remaining: 3 });
    assert.deepEqual(snapshot(firstTwo), { status: 'check', remaining: 1 });
    // A previous skip returns the other probe on this form before the missing third construction.
    assert.deepEqual(snapshot([good(first[0]), good(repeated[1])]), { status: 'check', remaining: 2 });
    assert.deepEqual(snapshot(firstTwo, new Set(third), third[0]), { status: 'check', remaining: 1 });
    assert.deepEqual(snapshot([...firstTwo, good(third[0])]), { status: 'confirmed', remaining: 0 });

    const failed = [bad(first[0]), bad(repeated[0]), good(third[0]), good(repeated[1])];
    assert.deepEqual(grammarRecoveryErrors(id, failed), [failed[0]]);
    assert.deepEqual(snapshot(failed), { status: 'practice', remaining: 0 });
    const base = practice.get(recoveryPracticeKey(id, skillId));
    passed.set(practiceForError(base, failed[0]).id, correct('2026-01-04T00:00:00.000Z'));
    assert.deepEqual(snapshot(failed, new Set(probeIds)), { status: 'recheck', remaining: 2 });

    const retried = [bad(repeated[0]), good(first[0]), good(third[0]), good(repeated[1])];
    assert.deepEqual(grammarRecoveryErrors(id, retried), []);
    assert.deepEqual(snapshot(retried), { status: 'confirmed', remaining: 0 });
    assert.deepEqual(grammarRecoveryErrors(id, [...retried, bad(repeated[0])]), [bad(repeated[0])]);
    assert.deepEqual(snapshot([...retried, bad(repeated[0])]), { status: 'practice', remaining: 0 });
  });
}
