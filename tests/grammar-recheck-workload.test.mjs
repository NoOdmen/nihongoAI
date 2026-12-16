import assert from 'node:assert/strict';
import test from 'node:test';
import { resolve } from 'node:path';
import { loadLearningContent } from '../lib/learning-content.mjs';
import { buildLevelWorkload } from '../lib/n5-workload.mjs';
import { grammarRecoveryForms, grammarRecoveryTopicIds } from '../lib/recovery-flow.mjs';
import { grammarRecoveryRecheck } from '../lib/recovery-next-step.mjs';
import { recoveryPracticeKey } from '../lib/recovery-practice.mjs';
import { recoveryPracticeForError } from '../lib/recovery-practice-variants.mjs';

const { recoveryBank: bank, recoveryPractice, recoveryVariants } = loadLearningContent(resolve(import.meta.dirname, '..'));
const skillId = 'grammar';
const practice = recoveryPractice.byTopicSkill;
const practiceForError = (base, answer) => recoveryPracticeForError(recoveryVariants, base, answer);

for (const topicId of grammarRecoveryTopicIds) {
  test('План считает все доступные пары, а проверка открывает только ближайшую · ' + topicId, () => {
    const { level, title } = bank.topics.get(topicId);
    const forms = grammarRecoveryForms(topicId);
    const base = practice.get(recoveryPracticeKey(topicId, skillId));
    const passed = new Map();
    const getPractice = block => passed.get(block.id);
    const evidence = [];
    const reviewedIds = new Set();
    const history = { evidence, reviewedIds };
    const next = () => grammarRecoveryRecheck(bank.questions, base, history, { practiceForError, getPractice });
    const check = (status, count, active) => {
      const report = buildLevelWorkload({ level: { id: level, topics: [{ id: topicId, title,
        skills: [{ id: skillId, title: 'Грамматика' }] }] }, questions: bank.questions.values(), practice,
        getPractice, practiceForError, getEvidence: () => active ? { ...history, activeTopicId: topicId,
          activeRepairTopicIds: [topicId], activeGrammarCheck: true, activeGrammarRecheck: active } : history,
        dueCards: 0, pace: [] });
      const skill = report.topics[0].skills[0];
      assert.equal(skill.status, status);
      assert.equal(report.workload.checks.count, count);
      if (active) assert.equal(skill.grammarResults, undefined);
    };
    check('check', forms.length);
    for (const { id, probeIds } of forms) {
      for (const exerciseId of probeIds) {
        const miss = { exerciseId, level, topicId, skillId, practice: false, status: 'incorrect', at: '2026-01-03T00:00:00Z' };
        evidence.push(miss);
        reviewedIds.add(exerciseId);
        assert.equal(next(), undefined);
        const block = practiceForError(base, miss);
        if (topicId !== 'n4-requests-help-and-actions' || id !== 'ongoing') {
          assert.equal(block.id, 'practice-variant-' + topicId + '-repair-' + id);
        }
      }
    }
    check('practice', 0);
    for (const miss of evidence) passed.set(practiceForError(base, miss).id,
      { status: 'correct', createdAt: '2026-01-04T00:00:00Z' });
    check('recheck', forms.length * 2);
    for (const [index, form] of forms.entries()) {
      const pair = next().questionIds;
      assert.equal(pair.length, 2);
      assert.ok(pair.every(id => id.includes('-' + form.id + '-')));
      assert.deepEqual(pair.map(id => bank.questions.get(id).kind), ['choice', 'input']);
      const remaining = (forms.length - index) * 2;
      for (const [offset, id] of pair.entries()) {
        reviewedIds.add(id);
        check('check', remaining - offset, { topicId, remaining: 2 - offset });
      }
      check('check', remaining - 2, { topicId, remaining: 0 });
      evidence.push(...pair.map(exerciseId => ({ exerciseId, level, topicId, skillId, practice: false,
        status: 'correct', at: '2026-01-05T00:00:00Z' })));
      check(remaining === 2 ? 'confirmed' : 'recheck', remaining - 2);
    }
    assert.equal(next(), undefined);
  });
}
