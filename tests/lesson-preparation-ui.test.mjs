import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { mountLessonPreparation } from '../public/lesson-preparation.js';
import {
  mountSenseiSession, preparationOrigin, readSenseiBudget, senseiSessionHref, studyStep,
} from '../public/sensei-session.js';

const course = { lessons: [] };
const grammar = {
  kind: 'recovery-practice', action: 'course', skillId: 'grammar', topicId: 'n4-requests-help-and-actions',
  blockId: 'practice-n4-minna-14-grammar', level: 'N4', purpose: 'n4-entry',
  title: 'Просьбы и помощь', reason: 'Следующий шаг курса.', minutes: 2,
};
const origin = '#/recovery-practice/' + grammar.blockId + '?from=course';
const budget = {
  duration: 20, remaining: 8, start: 18, run: '1797150000000-1caaef4f-2099-4095-9d26-af150f506c95',
  reviewOnly: false, finished: false,
};
const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('"', '&quot;');

const split = href => {
  const [path, query] = href.split('?');
  return [path, new URLSearchParams(query)];
};

test('Первый шаг курса открывает нужный раздел и сохраняет адрес грамматики N4', () => {
  for (const [phase, action, label] of [
    ['words', 'start', 'Изучить слова'], ['words', 'resume', 'Продолжить изучение слов'],
    ['kanji', 'start', 'Изучить кандзи'], ['kanji', 'resume', 'Продолжить изучение кандзи'],
  ]) {
    const next = studyStep({ ...grammar, preparation: { phase, action } }, course);
    const [path, params] = split(next.href);
    assert.equal(path, '#/lesson-preparation/' + grammar.topicId);
    assert.deepEqual([...params], [['origin', origin]]);
    assert.equal(preparationOrigin(params.get('origin'), id => id === grammar.blockId), origin);
    assert.equal(next.label, label);
    assert.equal(next.preparationTopicId, grammar.topicId);
  }
  assert.deepEqual(studyStep(grammar, course), { href: origin, label: 'Начать N4' });
});

test('Отсутствие подготовки, некорректная аннотация и обычная практика сохраняют прежние ссылки', () => {
  const preparation = { phase: 'words', action: 'start' };
  const n5Repair = { ...grammar, level: 'N5', topicId: 'n5-wishes-and-purpose', blockId: 'practice-n5-wishes-grammar' };
  for (const step of [
    n5Repair, { ...grammar, action: 'resume' }, { ...grammar, action: 'variation' },
    { ...grammar, skillId: 'reading' }, { ...grammar, topicId: 'another/#/route' }, { ...grammar, blockId: 'invalid/block' },
    { ...grammar, kind: 'recovery-check' },
  ]) assert.deepEqual(studyStep({ ...step, preparation }, course), studyStep(step, course));
  for (const invalid of [{ phase: 'complete', action: 'resume' }, { phase: 'words', action: 'repeat' }]) {
    assert.deepEqual(studyStep({ ...grammar, preparation: invalid }, course), studyStep(grammar, course));
  }
  const wishes = studyStep({ ...n5Repair, purpose: undefined, preparation }, course);
  assert.equal(wishes.label, 'Изучить слова');
  assert.equal(wishes.preparationTopicId, n5Repair.topicId);
  assert.equal(split(wishes.href)[1].get('origin'), '#/recovery-practice/' + n5Repair.blockId + '?from=course');
});

test('Sensei хранит бюджет и поручение грамматики внутри адреса возврата', () => {
  const step = '67d550c0-f31e-4af1-97b8-8d01c437d3c4';
  const binding = { ...budget, step, cost: 2, item: 0 };
  const next = studyStep({ ...grammar, preparation: { phase: 'kanji', action: 'resume' } }, course, binding);
  const [, params] = split(next.href);
  assert.deepEqual([...params.keys()], ['origin']);
  const target = params.get('origin');
  assert.equal(preparationOrigin(target, id => id === grammar.blockId), target);
  assert.deepEqual(readSenseiBudget(split(target)[1], 'session'), binding);
  assert.equal(studyStep(grammar, course, binding).href, target);
  assert.equal(preparationOrigin('https://outside.invalid/' + grammar.blockId, () => true), null);
  assert.equal(preparationOrigin(target, () => false), null);
});

test('Дополнительное продолжение переносит прежний блок в текущее занятие Sensei', () => {
  const saved = '#/recovery-practice/' + grammar.blockId + '?from=course&purpose=n4-entry&view=example';
  const nextRun = { ...budget, remaining: 5, run: '1797150000100-5ef61855-ea5a-471d-a517-318f533c40be' };
  const earlier = preparationOrigin(saved, () => true, {
    ...budget, step: '67d550c0-f31e-4af1-97b8-8d01c437d3c4', cost: 2, item: 0,
  });
  const next = preparationOrigin(earlier, id => id === grammar.blockId, nextRun);
  const [path, params] = split(next);
  assert.equal(path, split(saved)[0]);
  assert.equal(params.get('from'), 'course');
  assert.equal(params.get('purpose'), 'n4-entry');
  assert.equal(params.get('view'), 'example');
  assert.deepEqual(readSenseiBudget(params, 'session'), nextRun);
  assert.equal(params.has('step'), false);
  assert.equal(preparationOrigin(earlier, () => false, nextRun), null);
});

test('Sensei убирает дублирующее продолжение только рядом с видимой подготовкой', async () => {
  const preparation = { phase: 'words', action: 'resume' };
  const ready = { ...grammar, preparation };
  const other = { kind: 'cards', title: 'Карточки', reason: 'Время повторить.', minutes: 2, limit: 2 };
  for (const [steps, nextRecovery, suppressed, principal] of [
    [[ready], undefined, [grammar.topicId], 'Продолжить изучение слов'],
    [[other, ready], undefined, [], 'Повторить карточки'],
    [[other], ready, [grammar.topicId], 'Повторить карточки'],
    [[], ready, [grammar.topicId], 'Продолжить изучение слов'],
  ]) {
    const session = steps.length ? budget : { ...budget, remaining: 0 };
    const global = Object.getOwnPropertyDescriptors(globalThis);
    Object.assign(globalThis, {
      document: { activeElement: null }, location: { hash: senseiSessionHref(session) },
      window: new EventTarget(),
    });
    const root = { isConnected: true, addEventListener() {}, contains() { return false; } };
    const close = mountSenseiSession(root, {
      profileId: 'fixture', budget: session, escape, course,
      request: async () => ({
        profileId: 'fixture', duration: 20, minutes: session.remaining, durations: [20], steps, nextRecovery, ending: { status: 'time' },
        review: { errors: 0, cards: 0, transfers: 0 },
        preparations: [{ topicId: grammar.topicId }, { topicId: 'other-topic' }],
      }),
      preparationLinks(items, hiddenTopics, returnBudget) {
        assert.deepEqual(hiddenTopics.filter(Boolean), suppressed);
        assert.deepEqual(returnBudget, { ...session, step: undefined });
        return items.filter(({ topicId }) => !hiddenTopics.includes(topicId))
          .map(({ topicId }) => '<p data-resume-topic="' + topicId + '"></p>').join('');
      },
    });
    try {
      await setImmediate();
      assert.match(root.innerHTML, new RegExp('data-sensei-session-next>' + principal, 'u'));
      assert.match(root.innerHTML, /data-resume-topic="other-topic"/u);
      assert.equal(root.innerHTML.includes('data-resume-topic="' + grammar.topicId), !suppressed.length);
      const direct = root.innerHTML.match(/href="(#\/lesson-preparation\/[^"]+)"/u)?.[1];
      assert.equal(Boolean(direct), Boolean(suppressed.length));
      if (direct) {
        const returned = split(direct)[1].get('origin');
        const restored = readSenseiBudget(split(returned)[1], 'session');
        assert.equal(restored.remaining, session.remaining);
        assert.equal(restored.run, session.run);
        assert.equal(Boolean(restored.step), steps[0]?.kind === 'recovery-practice');
      }
    } finally {
      close();
      for (const key of ['document', 'location', 'window']) {
        if (global[key]) Object.defineProperty(globalThis, key, global[key]);
        else delete globalThis[key];
      }
    }
  }
});

test('Итог подготовки предлагает вернуться к грамматике по исходному адресу', async () => {
  const root = { isConnected: true, addEventListener() {}, setAttribute() {} };
  const response = {
    topicId: grammar.topicId, profileId: 'fixture', attemptContext: 'context', version: 'v1', revision: 1,
    phase: 'complete', step: 'summary', itemId: 'prep-summary', position: 0, total: 0, actions: [],
    stats: { answered: 0, correct: 0, skipped: 0, review: 0 },
  };
  const returned = studyStep(grammar, course, budget).href;
  const close = mountLessonPreparation(root, {
    topicId: grammar.topicId, title: grammar.title, continueHref: returned, origin: returned,
    continueLabel: 'Перейти к грамматике', profileId: 'fixture', request: async () => response, escape,
  });
  try {
    await setImmediate();
    assert.ok(root.innerHTML.includes('href="' + escape(returned) + '">Перейти к грамматике</a>'));
  } finally { close(); }
});
