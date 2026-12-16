import assert from 'node:assert/strict';
import test from 'node:test';
import { join, resolve } from 'node:path';
import { loadWishes, loadRequests, loadPractices } from '../lib/wishes-bank.mjs';
import { loadSourceRegistry } from '../lib/source-registry.mjs';
import { advanceWishes, wishesView, advanceRequests, requestsView, hasFreshFinal } from '../lib/wishes.mjs';

const root = resolve(import.meta.dirname, '..');
const load = loader => loader(join(root, 'knowledge'), join(root, 'public/audio'),
  loadSourceRegistry(join(root, 'knowledge/sources.json')));
const wishes = load(loadWishes);
const requests = load(loadRequests);
const { bank } = wishes;

for (const [label, { bank, assets }, advance, present] of [
  ['I/2 13', wishes, advanceWishes, wishesView],
  ['I/2 14', requests, advanceRequests, requestsView],
  ...[...load(loadPractices).values()].filter(engine => !['wishes', 'requests'].includes(engine.page))
    .map(engine => [engine.page, engine, engine.advance, engine.view]),
]) {
  function learner() {
    let state;
    let time = new Date('2026-01-02T10:00:00Z');
    const view = () => present(bank, state, time);
    function act(action, details = {}) {
      const next = advance(bank, state, { action, ...details }, time);
      assert.ok(next, action);
      state = next;
      return view();
    }
    function finish(mode, wrong = false) {
      act(mode);
      const ids = [];
      while (view().step !== 'summary') {
        assert.ok(ids.length < 60);
        const { question } = view();
        const item = bank.get(question.id);
        if (['final', 'delayed'].includes(item.section)) {
          assert.ok(!view().actions.includes('help'));
          assert.match(view().notice, /80%.*трёх целей.*письменный ответ/u);
          assert.equal(advance(bank, state, { action: 'more' }, time), null);
        }
        ids.push(item.id);
        if (item.kind === 'speak') act('reveal');
        else act('answer', { questionId: item.id, answer: wrong && item.kind === 'input' ? '別の答えです。' : item.answers[0] });
        if (['final', 'delayed'].includes(item.section)) {
          assert.ok(!view().feedback && !view().help);
          if (view().step !== 'summary') assert.ok(!view().corrections);
        } else act('next');
      }
      return ids;
    }
    return { view, act, finish, saved: () => structuredClone(state), delay: ms => { time = new Date(+time + ms); } };
  }

  test(label + ' · Владение требует независимых ответов по всем целям и новых задач спустя 72 часа', () => {
    assert.equal(assets.size, 10);
    assert.equal(bank.size, 117);
    const a = learner();
    const ids = a.finish('start');
    assert.equal(ids.length, 24);
    const exercises = ids.map(id => bank.get(id));
    assert.equal(exercises.filter(row => row.kind === 'input').length, 11);
    const translations = exercises.filter(row => row.section === 'translation');
    assert.deepEqual(translations.map(row => row.kind).sort(), ['choice', 'input', 'input']);
    assert.equal(exercises.filter(row => row.section === 'composition' && row.kind === 'input').length, 3);
    assert.equal(a.view().stats.mastered, false);
    assert.equal(a.view().stats.independent, 21);
    const final = a.finish('test');
    assert.equal(final.length, 9);
    assert.ok(final.every(id => bank.get(id).section === 'final'));
    assert.equal(a.view().stats.mastered, false);
    const extra = a.finish('more');
    a.delay(72 * 3600000 - 1);
    assert.ok(!a.view().actions.includes('delayed'));
    a.delay(1);
    const delayed = a.finish('delayed');
    assert.equal(delayed.length, 6);
    assert.ok(delayed.every(id => bank.get(id).section === 'delayed'));
    assert.equal(a.view().stats.mastered, true);
    assert.match(a.view().description, /письменными заданиями.*трём целям.*итоговой и отложенной проверках/u);
    assert.match(a.view().description, /слух и речь проверяются отдельно/u);
    assert.doesNotMatch(a.view().description, /применили все три конструкции/u);
    assert.equal(new Set([...ids, ...final, ...extra, ...delayed]).size, 45);
    assert.ok(!a.view().actions.includes('delayed'));
    assert.ok(a.view().actions.includes('more'));
  });

  test(label + ' · Сверка свободной фразы не даёт зачёт, повторная проверка не содержит прежних заданий', () => {
    const a = learner();
    a.finish('start');
    const failed = a.finish('test', true);
    assert.ok(!a.view().actions.includes('test'));
    assert.equal(a.view().dueAt, undefined);
    const extra = a.finish('more');
    assert.ok(extra.every(id => !['final', 'delayed'].includes(bank.get(id).section)));
    const retry = a.finish('test');
    assert.equal(new Set([...failed, ...retry]).size, 18);
    a.delay(72 * 3600000);
    const later = a.finish('delayed', true);
    assert.equal(a.view().stats.mastered, false);
    a.finish('more');
    assert.ok(!a.view().actions.includes('delayed'));
    a.delay(72 * 3600000);
    const last = a.finish('delayed');
    assert.equal(new Set([...later, ...last]).size, 12);
    assert.equal(a.view().stats.mastered, true);
  });

  test(label + ' · Ускорение сохраняет самостоятельное применение, а пропуски не дают результата', () => {
    const a = learner();
    const first = a.act('start');
    const fast = a.act('easy');
    assert.equal(fast.question.id, first.question.id);
    while (a.view().step === 'question') {
      a.act('skip');
      a.act('next');
    }
    assert.equal(a.view().stats.unique, 6);
    assert.equal(a.view().stats.independent, 0);
    assert.equal(a.view().stats.passed, false);
    assert.equal(a.view().stats.mastered, false);
    assert.ok(!a.view().actions.includes('test'));
    assert.ok(a.view().actions.includes('more'));
  });

  test(label + ' · Когда вся практика показана, разбор открывает вторую форму без повторного зачёта', () => {
    const a = learner();
    a.finish('start');
    while (a.view().actions.includes('more')) a.finish('more');
    assert.equal(a.view().stats.unique, 87);
    const failed = a.finish('test', true);
    const { correct, independent } = a.view().stats;
    a.finish('review');
    assert.equal(a.view().stats.correct, correct);
    assert.equal(a.view().stats.independent, independent);
    assert.equal(a.view().stats.finalPassed, false);
    const retry = a.finish('test');
    assert.equal(new Set([...failed, ...retry]).size, 18);
    assert.equal(a.view().stats.finalPassed, true);
  });

  test(label + ' · После исчерпания итоговых форм можно продолжить тренировку', () => {
    const a = learner();
    a.finish('start');
    const first = a.finish('test', true);
    assert.equal(hasFreshFinal(bank, a.saved()), true);
    a.finish('more');
    const second = a.finish('test', true);
    assert.equal(new Set([...first, ...second]).size, 18);
    assert.equal(hasFreshFinal(bank, a.saved()), false);
    assert.match(a.view().description, /Свежие задания проверки закончились/u);
    assert.deepEqual(a.view().actions, ['more', 'review']);
    a.finish('review');
    assert.ok(!a.view().actions.includes('test'));
  });

  test(label + ' · Срок сохраняется для второй попытки и исчезает после исчерпания', () => {
    const a = learner();
    const wait = 72 * 3600000;
    a.finish('start');
    a.finish('test');
    const firstDue = Date.parse(a.view().dueAt);
    a.delay(wait);
    const first = a.finish('delayed', true);
    const secondDue = a.view().dueAt;
    assert.equal(Date.parse(secondDue), firstDue + wait);
    a.finish('more');
    a.delay(wait - 1);
    assert.ok(!a.view().actions.includes('delayed'));
    a.delay(1);
    assert.ok(a.view().actions.includes('delayed'));
    const second = a.finish('delayed', true);
    assert.equal(new Set([...first, ...second]).size, 12);
    assert.equal(a.saved().dueAt, undefined);
    assert.equal(a.view().dueAt, undefined);
    assert.match(a.view().description, /Свежие задания проверки закончились/u);
    assert.deepEqual(a.view().actions, ['more', 'review']);

    const old = { ...a.saved(), dueAt: new Date(Date.parse(secondDue) + wait).toISOString() };
    const snapshot = structuredClone(old);
    const afterClaimedDate = new Date(Date.parse(old.dueAt) + 1);
    const recovered = present(bank, old, afterClaimedDate);
    assert.equal(recovered.dueAt, undefined);
    assert.match(recovered.description, /Свежие задания проверки закончились/u);
    assert.ok(recovered.actions.includes('review'));
    assert.ok(!recovered.actions.includes('delayed'));
    assert.deepEqual(old, snapshot);
    a.finish('review');
    a.delay(wait);
    assert.ok(!a.view().actions.includes('delayed'));
  });
}

test('Для контроля нужны полные фразы. Кана допустима, а смена смысла при склейке требует сверки', () => {
  for (const item of bank.values()) {
    if (!['final', 'delayed'].includes(item.section) || item.kind !== 'input') continue;
    assert.equal(item.ja, '');
    assert.ok(item.answers.every(text => !text.includes('＿')));
  }
  const result = (id, answer) => {
    const state = { step: 'question', id, mode: 'delayed', queue: ['wishes-delayed-10'], weak: [], run: [],
      seen: [id], roundCorrect: 0, correct: 0, independent: 0, answered: 0 };
    return advanceWishes(bank, state, { action: 'answer', questionId: id, answer }, new Date()).run[0].status;
  };
  assert.equal(result('wishes-final-03', 'いえにしんぶんをよみにかえります。'), 'correct');
  assert.equal(result('wishes-delayed-06', '今晩ごはんを食べたいですか？'), 'review');
  assert.equal(result('wishes-delayed-06', 'いま、晩ごはんを食べたいですか？'), 'correct');
});

function answerStatus(bank, advance, id, answer, lessonVersion) {
  const section = bank.get(id).section;
  const queued = [...bank.values()].find(item => item.section === section && item.id !== id).id;
  const state = { step: 'question', id, mode: section === 'final' ? 'test' : 'delayed',
    queue: [queued], weak: [], run: [], seen: [id], roundCorrect: 0, correct: 0, independent: 0, answered: 0,
    ...(lessonVersion ? { lessonVersion } : {}) };
  const next = advance(bank, state, { action: 'answer', questionId: id, answer }, new Date());
  return next.run[0];
}

test('Вопросительный знак меняет утверждение, а か сохраняет вопрос без знака', () => {
  for (const [bank, advance, version, statementId, questionId] of [
    [wishes.bank, advanceWishes, undefined, 'wishes-final-02', 'wishes-delayed-06'],
    [requests.bank, advanceRequests, 'requests-v1', 'requests-final-03', 'requests-final-02'],
  ]) {
    const statement = bank.get(statementId).answers[0].replace(/[。？?]+$/u, '');
    for (const ending of ['', '。', '!']) {
      assert.equal(answerStatus(bank, advance, statementId, statement + ending, version).status, 'correct');
    }
    for (const ending of ['？', '?', '？。', '?!']) {
      const row = answerStatus(bank, advance, statementId, statement + ending, version);
      assert.equal(row.status, 'review');
      assert.equal(row.correct, false);
    }
    const question = bank.get(questionId).answers[0].replace(/[。？?]+$/u, '');
    assert.match(question, /か$/u);
    for (const ending of ['', '。', '？']) {
      assert.equal(answerStatus(bank, advance, questionId, question + ending, version).status, 'correct');
    }
  }

  const id = 'requests-final-03';
  const original = requests.bank.get(id);
  const statement = original.answers[0];
  const topic = new Map(requests.bank).set(id, { ...original, answers: [statement + '？'] });
  assert.equal(answerStatus(topic, advanceRequests, id, statement + '?', 'requests-v1').status, 'correct');
  assert.equal(answerStatus(topic, advanceRequests, id, statement, 'requests-v1').status, 'review');
});
