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

const preparationQuestion = {
  topicId: grammar.topicId, profileId: 'draft-fixture', attemptContext: 'preparation-context', version: 'v1',
  phase: 'words', step: 'question', itemId: 'prep-first', position: 1, total: 3, revision: 1,
  actions: ['answer', 'skip', 'skip-phase'], question: { kind: 'input', prompt: 'Введите чтение.' },
};
const answerText = '新聞';
const nextQuestion = { ...preparationQuestion, itemId: 'prep-second', position: 2, revision: 2 };
const answerCopy = /data-preparation-previous-draft/u;
const retryButton = /data-preparation-action="retry"/u;

function preparationBrowser(t, blocked = false) {
  const contents = new Map();
  const localStorage = blocked ? {
    get length() { throw new Error('Storage disabled'); },
    setItem() { throw new Error('Storage disabled'); },
  } : {
    get length() { return contents.size; },
    key(index) { return [...contents.keys()][index]; },
    getItem: key => contents.get(key) ?? null,
    setItem: (key, value) => contents.set(key, value),
    removeItem: key => contents.delete(key),
  };
  const globals = { localStorage, FormData: class {
    constructor(form) { this.form = form; }
    get(name) { return this.form[name]; }
  } };
  for (const [key, value] of Object.entries(globals)) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    t.after(() => descriptor ? Object.defineProperty(globalThis, key, descriptor) : delete globalThis[key]);
  }
  return contents;
}

function preparationService() {
  const posts = [];
  return {
    view: preparationQuestion, posts,
    async request(path, { method, body }) {
      if (method !== 'POST') return this.read?.() ?? this.view;
      posts.push(body);
      return this.submit?.(JSON.parse(body)) ?? this.view;
    },
  };
}

function openPreparation(t, service, options = {}) {
  const selected = { textContent: '', selected: false, value: answerText, focus() {}, select() { this.selected = true; } };
  const selectors = new Map([['[data-preparation-previous-draft] textarea', selected]]);
  const root = {
    isConnected: true, addEventListener(name, handler) { handlers.set(name, handler); },
    setAttribute(name, value) { if (name === 'aria-busy') this.busy = value === 'true'; },
    querySelector(selector) { return selectors.get(selector); },
  };
  const handlers = new Map();
  const close = mountLessonPreparation(root, {
    ...preparationQuestion, title: grammar.title, continueHref: '#/today', sessionContext: () => 'app-context',
    request: service.request.bind(service), escape, ...options,
  });
  t.after(close);
  return {
    root, close, selected,
    emit(name, value, options = {}) {
      handlers.get(name)?.({ target: { name: 'answer', value }, ...options });
    },
    submit(answer) {
      handlers.get('submit')({ target: { matches: () => true, answer }, preventDefault() {} });
    },
    click(action) {
      handlers.get('click')({ target: { closest: () => ({ dataset: { preparationAction: action } }) } });
    },
    async ready() {
      for (let checks = 0; root.busy && checks < 100; checks++) await setImmediate();
      assert.equal(root.busy, false);
    },
  };
}

test('Подготовка сохраняет завершённый ввод IME, открывает тот же вопрос и не отправляет ввод автоматически', async t => {
  const local = preparationBrowser(t);
  const service = preparationService();
  for (const phase of ['words', 'kanji']) {
    service.view = { ...preparationQuestion, phase };
    const tab = openPreparation(t, service);
    await tab.ready();
    tab.emit('compositionstart', 'しん');
    tab.emit('input', 'しん', { isComposing: true });
    tab.emit('keydown', 'しん', { key: 'Enter', isComposing: true });
    tab.submit('しん');
    assert.equal(local.size, 0);
    tab.emit('compositionend', answerText);
    tab.emit('keydown', answerText, { key: 'Enter', keyCode: 229, isComposing: false });
    tab.submit(answerText);
    assert.equal(service.posts.length, 0);
    assert.match([...local.values()][0], new RegExp(answerText, 'u'));
    tab.close();

    const returned = openPreparation(t, service);
    await returned.ready();
    assert.match(returned.root.innerHTML, /value="新聞"/u);
    assert.match(returned.root.innerHTML, /Черновик сохранён в этом браузере/u);
    assert.doesNotMatch(returned.root.innerHTML, retryButton);
    assert.equal(service.posts.length, 0);
    returned.close();
    local.clear();
  }
});

test('После потери связи перезапуск повторяет ровно прежний POST только по явной команде', async t => {
  const local = preparationBrowser(t);
  const service = preparationService();
  const proof = '2.' + 'a'.repeat(64);
  const origin = '#/recovery-practice/' + grammar.blockId + '?from=course&proof=' + proof;
  service.submit = () => { throw new TypeError('Network unavailable'); };
  const tab = openPreparation(t, service, { origin });
  await tab.ready();
  tab.emit('input', answerText);
  tab.submit(answerText);
  await tab.ready();
  assert.match(tab.root.innerHTML, retryButton);
  const [submitted] = service.posts;
  assert.match(JSON.parse(submitted).requestId, /^[a-f0-9-]{36}$/u);
  assert.equal(JSON.parse(submitted).origin, origin);
  assert.ok([...local.values()].every(value => !value.includes(origin) && !value.includes(proof)));
  tab.close();

  const returned = openPreparation(t, service, { origin });
  await returned.ready();
  assert.match(returned.root.innerHTML, retryButton);
  assert.match(returned.root.innerHTML, /value="新聞" disabled/u);
  assert.deepEqual(service.posts, [submitted]);
  service.submit = () => { service.view = nextQuestion; return service.view; };
  returned.click('retry');
  await returned.ready();
  assert.deepEqual(service.posts, [submitted, submitted]);
  assert.equal(local.size, 0);
  assert.doesNotMatch(returned.root.innerHTML, /新聞|data-preparation-action="retry"/u);
});

test('Прежнюю строку можно только скопировать при смене задания, запуска, редакции, ревизии или адреса повтора', async t => {
  preparationBrowser(t);
  const service = preparationService();
  const origin = '#/recovery-practice/' + grammar.blockId + '?from=course';
  service.submit = () => { throw new TypeError('Network unavailable'); };
  const tab = openPreparation(t, service, { origin });
  await tab.ready();
  tab.submit(answerText);
  await tab.ready();
  tab.close();

  for (const [patch, anotherOrigin] of [
    [{ itemId: 'prep-other' }, origin], [{ attemptContext: 'other-context' }, origin],
    [{ version: 'v2' }, origin], [{ revision: 2 }, origin], [{}, origin + '&remaining=7'],
  ]) {
    service.view = { ...preparationQuestion, ...patch };
    const returned = openPreparation(t, service, { origin: anotherOrigin });
    await returned.ready();
    assert.match(returned.root.innerHTML, answerCopy);
    assert.match(returned.root.innerHTML, /value=""\s*>/u);
    assert.doesNotMatch(returned.root.innerHTML, retryButton);
    returned.click('copy-draft');
    assert.equal(returned.selected.selected, true);
    assert.equal(service.posts.length, 1);
    returned.close();
  }
  for (const patch of [{ profileId: 'other-profile' }, { topicId: 'another-topic' }]) {
    service.view = { ...preparationQuestion, ...patch };
    const isolated = openPreparation(t, service, patch);
    await isolated.ready();
    assert.doesNotMatch(isolated.root.innerHTML, /新聞|data-preparation-previous-draft|data-preparation-action="retry"/u);
    isolated.close();
  }
});

test('409 оставляет свою строку для копирования и сохраняет более новые черновики других окон', async t => {
  const local = preparationBrowser(t);
  const service = preparationService();
  const response = Promise.withResolvers();
  service.submit = () => response.promise;
  const first = openPreparation(t, service);
  await first.ready();
  first.submit(answerText);
  service.view = nextQuestion;
  const second = openPreparation(t, service);
  await second.ready();
  second.emit('input', 'としょかん');
  service.view = { ...nextQuestion, itemId: 'prep-third', position: 3, revision: 3 };
  const third = openPreparation(t, service);
  await third.ready();
  third.emit('input', 'えき');
  response.reject(Object.assign(new Error(), { status: 409, code: 'preparation_changed' }));
  await first.ready();
  assert.match(first.root.innerHTML, answerCopy);
  assert.match(first.root.innerHTML, /新聞/u);
  assert.match(first.root.innerHTML, /value=""\s*>/u);
  assert.doesNotMatch(first.root.innerHTML, retryButton);
  assert.ok([...local.values()].some(value => value.includes('としょかん')));
  assert.ok([...local.values()].some(value => value.includes('えき')));
  const returned = openPreparation(t, service);
  await returned.ready();
  assert.match(returned.root.innerHTML, /value="えき"/u);
  assert.equal(service.posts.length, 1);
});

test('409 без смены вопроса закрывает старую отправку после повторного открытия', async t => {
  preparationBrowser(t);
  const service = preparationService();
  service.submit = () => { throw Object.assign(new Error(), { status: 409, code: 'preparation_changed' }); };
  const tab = openPreparation(t, service);
  await tab.ready();
  tab.submit(answerText);
  await tab.ready();
  assert.match(tab.root.innerHTML, answerCopy);
  assert.match(tab.root.innerHTML, /value=""\s*>/u);
  tab.close();

  const returned = openPreparation(t, service);
  await returned.ready();
  assert.match(returned.root.innerHTML, answerCopy);
  assert.doesNotMatch(returned.root.innerHTML, retryButton);
  assert.match(returned.root.innerHTML, /value=""\s*>/u);
  assert.equal(service.posts.length, 1);
});

test('После 409 и обрыва GET копирование доступно только для подтверждённого профиля', async t => {
  preparationBrowser(t);
  const service = preparationService();
  const offline = () => { throw new TypeError('Network unavailable'); };
  for (const [code, firstRead, copy] of [
    ['preparation_changed', offline, true],
    ['profile_changed', offline, false],
    ['preparation_changed', () => ({ ...preparationQuestion, profileId: 'other-profile' }), false],
    ['preparation_changed', () => { throw Object.assign(new Error(), { status: 401 }); }, false],
  ]) {
    service.read = undefined;
    const tab = openPreparation(t, service, { refreshSession: async () => {} });
    await tab.ready();
    service.submit = () => {
      service.read = () => {
        service.read = offline;
        return firstRead();
      };
      throw Object.assign(new Error(), { status: 409, code });
    };
    tab.submit(answerText);
    await tab.ready();
    assert.match(tab.root.innerHTML, /Не удалось загрузить подготовку/u);
    assert.equal(answerCopy.test(tab.root.innerHTML), copy);
    assert.doesNotMatch(tab.root.innerHTML, retryButton);
    tab.close();
  }
});

test('Отклонённый ответ можно исправить после перезапуска, используя новый UUID', async t => {
  preparationBrowser(t);
  const service = preparationService();
  service.submit = () => { throw Object.assign(new Error(), { status: 400 }); };
  const tab = openPreparation(t, service);
  await tab.ready();
  tab.submit(answerText);
  await tab.ready();
  assert.match(tab.root.innerHTML, /Действие отклонено/u);
  tab.close();

  const returned = openPreparation(t, service);
  await returned.ready();
  assert.match(returned.root.innerHTML, /value="新聞"\s*>/u);
  assert.doesNotMatch(returned.root.innerHTML, retryButton);
  assert.equal(service.posts.length, 1);
  service.submit = () => { service.view = nextQuestion; return service.view; };
  returned.submit('しんぶん');
  await returned.ready();
  const [before, after] = service.posts.map(body => JSON.parse(body));
  assert.notEqual(after.requestId, before.requestId);
  assert.equal(after.answer, 'しんぶん');
});

test('После двух пропусков панель копирования показывает последний введённый текст', async t => {
  preparationBrowser(t);
  const service = preparationService();
  const tab = openPreparation(t, service);
  await tab.ready();
  const third = { ...nextQuestion, itemId: 'prep-third', position: 3, revision: 3 };
  for (const [draft, next] of [[answerText, nextQuestion], ['としょかん', third]]) {
    service.submit = () => { service.view = next; return service.view; };
    tab.emit('input', draft);
    tab.click('skip');
    await tab.ready();
    assert.match(tab.root.innerHTML, new RegExp(draft + '</textarea>', 'u'));
    assert.match(tab.root.innerHTML, /value=""\s*>/u);
  }
  assert.doesNotMatch(tab.root.innerHTML, /新聞/u);
  assert.deepEqual(service.posts.map(body => JSON.parse(body).action), ['skip', 'skip']);
});

test('Позднее подтверждение удаляет только отправленный черновик', async t => {
  const local = preparationBrowser(t);
  const service = preparationService();
  const response = Promise.withResolvers();
  service.submit = () => response.promise;
  const first = openPreparation(t, service);
  await first.ready();
  first.submit(answerText);
  service.view = nextQuestion;
  const second = openPreparation(t, service);
  await second.ready();
  second.emit('input', 'としょかん');
  response.resolve(nextQuestion);
  await first.ready();
  assert.ok([...local.values()].some(value => value.includes('としょかん')));
  assert.ok([...local.values()].every(value => !value.includes(answerText)));
  assert.equal(service.posts.length, 1);
});

test('Без доступа к localStorage ответ и точный повтор остаются доступны в открытой вкладке', async t => {
  preparationBrowser(t, true);
  const service = preparationService();
  service.submit = () => { throw new TypeError('Network unavailable'); };
  const tab = openPreparation(t, service);
  await tab.ready();
  tab.emit('input', answerText);
  tab.submit(answerText);
  await tab.ready();
  assert.match(tab.root.innerHTML, /Черновик доступен в этой вкладке/u);
  assert.match(tab.root.innerHTML, retryButton);
  tab.click('retry');
  await tab.ready();
  assert.equal(service.posts.length, 2);
  assert.equal(service.posts[1], service.posts[0]);
});
