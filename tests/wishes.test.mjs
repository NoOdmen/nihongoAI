import assert from 'node:assert/strict';
import test from 'node:test';
import { join, resolve } from 'node:path';
import { loadWishes, loadRequests } from '../lib/wishes-bank.mjs';
import { loadSourceRegistry } from '../lib/source-registry.mjs';
import { advanceWishes, wishesView, advanceRequests, requestsView } from '../lib/wishes.mjs';

const root = resolve(import.meta.dirname, '..');
const load = loader => loader(join(root, 'knowledge'), join(root, 'public/audio'),
  loadSourceRegistry(join(root, 'knowledge/sources.json')));
const wishes = load(loadWishes);
const requests = load(loadRequests);
const { bank } = wishes;

for (const [label, { bank, assets }, advance, present] of [
  ['I/2 13', wishes, advanceWishes, wishesView],
  ['I/2 14', requests, advanceRequests, requestsView],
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
    return { view, act, finish, delay: ms => { time = new Date(+time + ms); } };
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
