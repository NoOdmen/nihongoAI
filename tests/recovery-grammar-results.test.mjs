import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { grammarRecheckQuestions, grammarRecoveryConfirmedForms, grammarRecoveryErrors, grammarRecoveryForms,
  grammarRecoveryResults, isGrammarRecheckId } from '../lib/recovery-flow.mjs';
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

for (const { lesson, topicId, forms } of [
  { lesson: 15, topicId: 'n4-permission-and-state', forms: [
    ['permission', ['01'], 'Разрешение'],
    ['prohibition', ['02'], 'Запрет'],
    ['state', ['03', '04'], 'Состояние и владение'],
  ] },
  { lesson: 16, topicId: 'n4-sequences-and-descriptions', forms: [
    ['sequence', ['01'], 'Последовательность действий'],
    ['after', ['02'], 'Действие после другого действия'],
    ['part', ['03'], 'Предмет и его часть'],
    ['attributes', ['04'], 'Соединение признаков'],
  ] },
  { lesson: 17, topicId: 'n4-negative-requests-and-obligations', forms: [
    ['refrain', ['01'], 'Просьба воздержаться от действия'],
    ['obligation', ['02'], 'Обязанность'],
    ['optional', ['03'], 'Необязательное действие'],
    ['deadline', ['04'], 'Крайний срок'],
  ] },
]) {
  const ordinary = 'recovery-n4-minna-' + lesson + '-grammar-';
  const file = new URL('../knowledge/' + ordinary.slice(0, -1) + '.json', import.meta.url);
  const { questions } = JSON.parse(readFileSync(file, 'utf8'));
  const allIds = forms.map(([id]) => id);

  test('Minna ' + lesson + ' · формы соответствуют вопросам и подписаны в итогах', () => {
    const expected = forms.map(([id, suffixes]) => ({ id, probeIds: suffixes.map(suffix => ordinary + suffix) }));
    assert.deepEqual(grammarRecoveryForms(topicId), expected);
    assert.deepEqual(questions.map(({ id, topicId: topic }) => [id, topic]),
      expected.flatMap(form => form.probeIds.map(id => [id, topicId])));
  });

  for (const [form, suffixes, label] of forms) {
    test('Minna ' + lesson + ' · независимая пара закрывает только форму ' + form, () => {
      const pair = ['choice', 'input'].map((kind, index) => ({
        id: 'grammar-minna-' + lesson + '-' + form + '-0' + (index + 1), kind,
        topicId, level: 'N4', skillId: 'grammar', independentOnly: true,
      }));
      const pairBank = new Map(pair.map(question => [question.id, question]));
      assert.ok(pair.every(({ id }) => isGrammarRecheckId(id)));
      assert.deepEqual(grammarRecheckQuestions(pairBank, topicId, ordinary + suffixes[0]), pair);
      assert.equal(grammarRecheckQuestions(pairBank, 'n4-requests-help-and-actions', pair[0].id), undefined);
      const answer = (exerciseId, status, extra) => ({ topicId, level: 'N4', practice: false, exerciseId, status, ...extra });
      const evidence = questions.map(({ id }) => answer(id, 'incorrect'));
      const choice = answer(pair[0].id, 'correct');
      const written = answer(pair[1].id, 'correct');
      const crossTopic = { ...written, topicId: 'n4-requests-help-and-actions' };
      const confirmed = history => [...grammarRecoveryConfirmedForms(topicId, history)];
      assert.deepEqual(confirmed([...evidence, choice]), []);
      assert.deepEqual(confirmed([...evidence, written]), []);
      assert.deepEqual(confirmed([...evidence, choice, crossTopic]), []);
      assert.deepEqual(confirmed([...evidence, choice, { ...written, practice: true }]), []);
      assert.deepEqual(confirmed([...evidence, choice, { ...written, status: 'incorrect' }]), []);
      assert.deepEqual(confirmed([...evidence, { ...choice, status: 'skipped' }, written]), []);

      const completed = [...evidence, choice, written];
      assert.deepEqual(confirmed(completed), [form]);
      assert.equal(grammarRecoveryErrors(topicId, completed).length, allIds.length - 1);
      const rows = grammarRecoveryResults(topicId, completed);
      assert.deepEqual(rows.find(row => row.id === form), { id: form, answered: suffixes.length + 2, correct: 2 });
      assert.ok(rows.filter(row => row.id !== form).every(row => row.correct === 0));
      assert.ok(grammarResultsMarkup(rows).includes('<li>' + label + ' · <strong>верно 2 из ' + (suffixes.length + 2)));
    });
  }
}
