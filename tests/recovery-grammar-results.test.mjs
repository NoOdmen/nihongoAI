import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { grammarRecoveryForms, grammarRecoveryResults } from '../lib/recovery-flow.mjs';
import { buildLevelWorkload } from '../lib/n5-workload.mjs';
import { grammarResultsMarkup } from '../public/recovery.js';

for (const [file, level, first, repeated, last] of [
  ['n5-wishes', 'N5', 'item-action', 'purpose', 'question-negative'],
  ['n4-minna-14', 'N4', 'request', 'offer', 'ongoing'],
]) {
  const { questions } = JSON.parse(readFileSync(new URL('../knowledge/recovery-' + file + '-grammar.json', import.meta.url), 'utf8'));
  const topicId = questions[0].topicId;
  const probe = (index, status, extra) => ({ topicId, exerciseId: questions[index].id, level, practice: false, status, ...extra });
  const result = (...answers) => grammarRecoveryResults(topicId, answers);
  const evidence = [probe(0, 'incorrect'), probe(1, 'incorrect'), probe(2, 'correct'), probe(3, 'correct')];

  test(level + ' · две верные пробы не приписывают владение всем конструкциям', () => {
    const ids = grammarRecoveryForms(topicId).flatMap(row => row.probeIds).sort();
    assert.deepEqual(ids, questions.map(item => item.id).sort());
    assert.deepEqual(result(...evidence), [
      { id: first, answered: 1, correct: 0 },
      { id: repeated, answered: 2, correct: 1 },
      { id: last, answered: 1, correct: 1 },
    ]);
    const rendered = grammarResultsMarkup(result(...evidence));
    assert.match(rendered, /верно 0 из 1/);
    assert.match(rendered, /верно 1 из 2/);
    assert.match(rendered, /верно 1 из 1/);
    assert.match(grammarResultsMarkup(result(evidence[0])), /пока нет ответа/);
  });

  test(level + ' · считаем каждый вопрос один раз, без пропусков, подсказок и чужих данных', () => {
    const excluded = [probe(0, 'correct', { practice: true }), probe(1, 'skipped'), probe(2, 'review'),
      probe(0, 'correct', { level: 'N1' }), probe(0, 'correct', { topicId: 'other' }),
      probe(1, 'correct', { exerciseId: 'unrelated' })];
    assert.equal(result(...excluded), undefined);
    assert.deepEqual(result(...evidence, ...excluded), result(...evidence));
    assert.deepEqual(result(...evidence, probe(0, 'correct'))[0], { id: first, answered: 1, correct: 1 });
  });

  test(level + ' · в оценке нагрузки результаты видны только после завершения проверки', () => {
    const workload = extra => buildLevelWorkload({
      level: { id: level, topics: [{ id: topicId, title: level, skills: [{ id: 'grammar', title: 'Грамматика' }] }] },
      questions: questions.map(item => ({ ...item, level })), practice: new Map(),
      getEvidence: () => ({ evidence, reviewedIds: [], ...extra }), getPractice: () => null,
      voiceAvailable: true, dueCards: 0, pace: [],
    }).topics[0].skills[0];
    assert.notEqual(workload().status, 'confirmed');
    assert.equal(workload({ evidence: [...evidence, probe(0, 'correct')] }).status, 'confirmed');
    const resolved = workload({ evidence: [probe(0, 'correct'), probe(2, 'correct'), probe(1, 'incorrect'), probe(3, 'correct')] });
    assert.equal(resolved.freshProbes, 0);
    assert.equal(resolved.status, 'confirmed');
    assert.deepEqual(resolved.grammarResults[1], { id: repeated, answered: 2, correct: 1 });
    assert.deepEqual(workload().grammarResults, result(...evidence));
    assert.equal(workload({ activeTopicId: topicId }).grammarResults, undefined);
    assert.equal(workload({ activeRepairTopicIds: [topicId] }).grammarResults, undefined);
  });
}

test('Старое представление и неверные счётчики не добавляют разметку', () => {
  for (const bad of [undefined, [], [null], [{ id: '<img>', answered: 1, correct: 1 }],
    [{ id: 'offer', answered: 1, correct: 2 }]]) assert.equal(grammarResultsMarkup(bad), '');
});
