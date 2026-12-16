import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { practiceResumeHref, readSenseiBudget, recordSenseiWork, senseiBalance, studyStep } from '../public/sensei-session.js';
import { mountWishes } from '../public/wishes.js';

const topicId = 'n4-negative-requests-and-obligations';
const page = 'obligations';
const answer = '庭に入らないでください。';
const escape = text => String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;');
const emptyDraft = { text: null, previousText: null, revision: 0, generation: 0 };

function practiceView({ revision = 1, id = 'obligations-final-1', step = 'question', section = 'final', questionRound = 1, ...rest } = {}) {
  return {
    profileId: 'draft-fixture', attemptContext: 'practice-generation', version: page + '-v1',
    revision, title: 'Отрицательная просьба и обязанность', description: 'Самостоятельное задание', step,
    actions: step === 'question' ? ['answer', 'skip'] : [],
    question: step === 'question' ? { id, section, kind: 'input', prompt: id } : undefined,
    ...(step === 'question' && { questionRound }),
    stats: { unique: 1, total: 3, answered: 0, independent: 0, correct: 0, passed: false, mastered: false },
    ...rest,
  };
}

class FixtureElement extends EventTarget {
  constructor(document) {
    super();
    this.ownerDocument = document;
    this.isConnected = true;
    this.value = '';
  }
  focus() { this.ownerDocument.activeElement = this; }
  select() { this.selected = true; }
  matches(selector) { return selector.includes('textarea') && this.name === 'answer'; }
  setSelectionRange(start, end, direction) {
    Object.assign(this, { selectionStart: start, selectionEnd: end, selectionDirection: direction });
  }
}

function frame() {
  const document = { defaultView: new EventTarget() };
  const root = new FixtureElement(document);
  let html, field, panel, previous, copyStatus;
  const copied = [];
  document.defaultView.navigator = { clipboard: { async writeText(text) { copied.push(text); } } };
  const panelSelectors = ['[data-draft-status]', 'details', 'textarea', '[data-draft-copy]',
    '[data-draft-keep]', '[data-draft-use]', '[data-draft-reload]'];
  Object.defineProperty(root, 'innerHTML', {
    get: () => html,
    set(value) {
      if (field) field.isConnected = false;
      html = value;
      field = panel = previous = copyStatus = null;
      const saved = /data-wishes-previous-draft open>[\s\S]*?<textarea[^>]*>\n([\s\S]*?)<\/textarea>/u.exec(value);
      if (saved) {
        previous = new FixtureElement(document);
        previous.value = saved[1].replaceAll('&lt;', '<').replaceAll('&amp;', '&');
        copyStatus = new FixtureElement(document);
      }
      if (!value.includes('data-wishes-draft')) return;
      field = Object.assign(new FixtureElement(document), { name: 'answer' });
      panel = { querySelector: selector => elements.get(selector) };
      const elements = new Map(panelSelectors.map(selector => [selector, new FixtureElement(document)]));
    },
  });
  const events = new Map();
  root.addEventListener = (name, listener) => events.set(name, listener);
  root.setAttribute = () => {};
  root.querySelectorAll = () => [];
  root.contains = item => Boolean(item && item === field);
  root.querySelector = selector => {
    if (selector === '[data-wishes-answer] textarea[name="answer"]') return field;
    if (selector === '[data-wishes-draft]') return panel;
    if (selector === '[data-wishes-previous-draft] textarea') return previous;
    if (selector === '[data-wishes-copy-status]') return copyStatus;
    return null;
  };
  return {
    root, window: document.defaultView, copied,
    field: () => field, previous: () => previous, copyStatus: () => copyStatus,
    copyPrevious() { events.get('click')({ target: { closest: () => ({ dataset: { wishesCopyDraft: '' } }) } }); },
    input(text, isComposing = false) {
      field.value = text;
      field.dispatchEvent(Object.assign(new Event('input'), { isComposing }));
    },
    compose(type) {
      field.dispatchEvent(new Event(type));
      events.get(type)?.();
    },
    click(action) { events.get('click')({ target: { closest: () => ({ dataset: { wishesAction: action } }) } }); },
    submit() {
      events.get('submit')({ target: { matches: () => true, querySelector: () => null, answer: field.value },
        preventDefault() {} });
    },
  };
}

function storageFor(saved = new Map()) {
  return {
    get length() { return saved.size; },
    key(index) { return [...saved.keys()][index] ?? null; },
    getItem: key => saved.get(key) ?? null,
    setItem(key, value) { saved.set(key, value); this[key] = value; },
    removeItem(key) { saved.delete(key); delete this[key]; },
  };
}

function browser(t) {
  const saved = new Map();
  const localStorage = storageFor(saved);
  const globals = { localStorage, window: null, FormData: class {
    constructor(form) { this.form = form; }
    get(name) { return this.form[name]; }
  } };
  for (const [key, value] of Object.entries(globals)) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    t.after(() => descriptor ? Object.defineProperty(globalThis, key, descriptor) : delete globalThis[key]);
  }
  return saved;
}

function service() {
  let active = practiceView();
  const drafts = new Map();
  const calls = [];
  return {
    calls,
    setView(data) { active = data; },
    setDraft(id, data) { drafts.set(id, data); },
    async request(path, { method = 'GET', body } = {}) {
      const input = body ? JSON.parse(body) : undefined;
      calls.push({ method, path, input });
      if (method === 'PUT') {
        if (input.exerciseId !== active.question?.id || input.questionRound !== active.questionRound) {
          throw Object.assign(new Error('Шаг сменился'), { status: 409, code: 'stale_question' });
        }
        const previous = drafts.get(input.exerciseId) ?? emptyDraft;
        const draft = { ...previous, text: input.text, revision: previous.revision + 1 };
        drafts.set(input.exerciseId, draft);
        return { draft };
      }
      if (path.startsWith('answer-draft?')) {
        const search = new URLSearchParams(path.split('?')[1]);
        const id = search.get('exerciseId');
        return id === active.question?.id && Number(search.get('questionRound')) === active.questionRound
          ? { draft: drafts.get(id) ?? emptyDraft, available: true }
          : { draft: emptyDraft, available: false };
      }
      return active;
    },
  };
}

function open(t, request, options = {}) {
  const client = frame();
  globalThis.window = client.window;
  const close = mountWishes(client.root, { topicId, profileId: 'draft-fixture', escape, request,
    sessionContext: () => 'app-context', refreshSession: async () => {}, ...options });
  t.after(close);
  return { ...client, close };
}

test('Отложить ответ, открыть со второго устройства и явно отправить с квитанцией', async t => {
  const local = browser(t);
  const server = service();
  const desktop = open(t, server.request);
  await setImmediate();
  const [load, fetchDraft] = server.calls;
  assert.equal(load.path, page);
  const binding = {
    profileId: 'draft-fixture', mode: 'practice', lessonId: topicId, exerciseId: 'obligations-final-1',
    version: 'obligations-v1', attemptContext: 'practice-generation', questionRound: 1,
  };
  assert.deepEqual(Object.fromEntries(new URLSearchParams(fetchDraft.path.split('?')[1])), { ...binding, questionRound: '1' });
  desktop.input(answer);
  desktop.close();
  await setImmediate();
  const draftWrite = server.calls.find(item => item.method === 'PUT');
  const { text, revision, writer, ...writtenBinding } = draftWrite.input;
  assert.deepEqual(writtenBinding, binding);
  assert.equal(text, answer);
  assert.equal(revision, 0);
  assert.match(writer, /^[0-9a-f-]{36}$/u);
  assert.ok(server.calls.every(call => call.method !== 'POST'));

  local.clear();
  const mobile = open(t, server.request);
  await setImmediate();
  assert.equal(mobile.field().value, answer);
  server.setView(practiceView({ revision: 2, step: 'summary' }));
  mobile.submit();
  await setImmediate();
  const submitted = server.calls.find(item => item.method === 'POST').input;
  assert.equal(submitted.answer, answer);
  assert.deepEqual(submitted.draft, { profileId: binding.profileId, revision: 1, generation: 0, writer, questionRound: 1 });
  assert.match(mobile.root.innerHTML, /Итоги практики/u);
  assert.equal(local.size, 0);
});

const firstTraining = 'obligations-composition-1';
const secondTraining = 'obligations-composition-2';
const trainingView = (id = firstTraining, revision = 1) => practiceView({ id, revision, section: 'composition' });

function seedLocalDraft(saved, id, fields, { profileId = 'draft-fixture', lessonId = topicId } = {}) {
  const version = page + '-v1', attemptContext = 'practice-generation', questionRound = 1;
  const key = JSON.stringify(['nihongo-answer-draft', profileId, 'practice', lessonId, id, version, attemptContext, questionRound]);
  saved.set(key, JSON.stringify({ version, attemptContext, questionRound, ...emptyDraft, dirty: true, ...fields }));
  return key;
}

test('Перезапуск после офлайн IME и ответа на другом устройстве предлагает только явное копирование', async t => {
  const saved = browser(t);
  const originalStorage = localStorage;
  const server = service();
  server.setView(trainingView());
  const entered = '「<例>&」庭に入らないでください。';
  const saves = [];
  const first = open(t, (path, options) => {
    if (options.method === 'PUT') {
      saves.push(JSON.parse(options.body));
      throw new Error('Вкладка офлайн');
    }
    return server.request(path, options);
  });
  await setImmediate();
  first.compose('compositionstart');
  first.input(entered, true);
  assert.equal(saved.size, 0);
  first.compose('compositionend');
  first.window.dispatchEvent(new Event('pagehide'));
  first.close();
  await setImmediate();
  assert.ok([...saved.values()].some(value => JSON.parse(value).text === entered));
  assert.ok(saves.length && saves.every(write => write.exerciseId === firstTraining));

  globalThis.localStorage = storageFor();
  const other = open(t, (path, options) => {
    if (options.method === 'POST') server.setView(trainingView(secondTraining, 2));
    return server.request(path, options);
  });
  await setImmediate();
  other.input('ここに置かないでください。');
  other.submit();
  await setImmediate();
  other.close();
  globalThis.localStorage = originalStorage;

  const reopened = open(t, server.request);
  await setImmediate();
  assert.equal(reopened.field().value, '');
  assert.equal(reopened.previous().value, entered);
  assert.match(reopened.root.innerHTML, /&lt;例>&amp;/u);
  const storedBeforeCopy = [...saved];
  const callsBeforeCopy = server.calls.length;
  assert.deepEqual(reopened.copied, []);
  reopened.copyPrevious();
  await setImmediate();
  assert.deepEqual(reopened.copied, [entered]);
  assert.equal(reopened.copyStatus().textContent, 'Текст скопирован.');
  assert.equal(reopened.field().value, '');
  assert.deepEqual([...saved], storedBeforeCopy);
  assert.equal(server.calls.length, callsBeforeCopy);
  assert.equal(server.calls.filter(call => call.method === 'POST').length, 1);
});

test('Поиск читает только ключи своей темы и профиля и восстанавливает текущий черновик как обычно', async t => {
  const saved = browser(t);
  const foreign = seedLocalDraft(saved, 'obligations-other-1', { text: '別の利用者。', editedAt: 900 }, { profileId: 'different-profile' });
  const unrelated = seedLocalDraft(saved, 'permissions-other-1', { text: '別の練習。', editedAt: 950 }, { lessonId: 'other-topic' });
  seedLocalDraft(saved, 'obligations-synced-1', { text: '同期済み。', dirty: false, editedAt: 999 });
  seedLocalDraft(saved, 'obligations-older-1', { text: '前の練習。', editedAt: 1 });
  const currentText = 'ここで待たなくてもいいです。';
  seedLocalDraft(saved, secondTraining, { text: currentText, editedAt: 200 });
  const getCurrent = localStorage.getItem;
  const readKeys = [];
  localStorage.getItem = key => { readKeys.push(key); return getCurrent(key); };
  const server = service();
  server.setView(trainingView(secondTraining, 2));
  let context = 'app-context';
  const client = open(t, server.request, { sessionContext: () => context });
  await setImmediate();
  assert.equal(client.field().value, currentText);
  assert.equal(client.previous().value, '前の練習。');
  assert.ok(!readKeys.includes(foreign) && !readKeys.includes(unrelated));
  assert.doesNotMatch(client.root.innerHTML, /同期済み|別の利用者|別の練習/u);
  context = 'changed-profile';
  client.copyPrevious();
  assert.deepEqual(client.copied, []);
  client.close();

  seedLocalDraft(saved, 'obligations-legacy-1', { text: '前の未送信。' }, { profileId: 'different-profile' });
  const oldProfileView = service();
  oldProfileView.setView(trainingView(secondTraining, 2));
  const other = open(t, oldProfileView.request, { profileId: 'different-profile' });
  await setImmediate();
  assert.doesNotMatch(other.root.innerHTML, /前の未送信|前の練習/u);
  assert.equal(other.field(), null);
});

test('При открытии final, delayed и итогов предыдущие задания не ищутся, текущий ввод восстанавливается', async t => {
  const saved = browser(t);
  const prior = 'これは別の問題の答えです。';
  seedLocalDraft(saved, firstTraining, { text: prior });
  const currentAnswer = 'ここでたばこを吸ってはいけません。';
  let enumerations = 0;
  const keyAt = localStorage.key;
  localStorage.key = index => { enumerations++; return keyAt(index); };
  for (const section of ['final', 'delayed']) {
    const id = 'obligations-' + section + '-2';
    seedLocalDraft(saved, id, { text: currentAnswer });
    const server = service();
    server.setView(practiceView({ id, section, revision: 2 }));
    const current = open(t, server.request);
    await setImmediate();
    assert.equal(current.field().value, currentAnswer);
    assert.equal(current.previous(), null);
    current.close();
  }
  const done = service();
  done.setView(practiceView({ step: 'summary' }));
  const summary = open(t, done.request);
  await setImmediate();
  assert.match(summary.root.innerHTML, /Итоги практики/u);
  assert.equal(summary.previous(), null);
  assert.equal(enumerations, 0);
});

test('Пустой текущий черновик не скрывает локальный вариант из другой вкладки после перезапуска', async t => {
  const saved = browser(t);
  const server = service();
  server.setView(trainingView());
  const offline = (path, options) => {
    if (options.method === 'PUT') throw new Error('Вкладка офлайн');
    return server.request(path, options);
  };
  const first = open(t, offline);
  const second = open(t, offline);
  const third = open(t, offline);
  await setImmediate();
  first.input(answer);
  second.input('少し待ってください。');
  second.input(' ');
  third.input('読んでください。');
  third.input('');
  first.close();
  second.close();
  third.close();
  await setImmediate();
  assert.ok([...saved.values()].some(value => JSON.parse(value).archived === answer));
  server.setView(trainingView(secondTraining, 2));
  const reopened = open(t, server.request);
  await setImmediate();
  assert.equal(reopened.previous().value, answer);
  assert.equal(reopened.field().value, '');
});

test('Смена шага не стирает ни один из двух локальных вариантов из соседних вкладок', async t => {
  const local = browser(t);
  const server = service();
  server.setView(trainingView());
  const offline = (path, options) => {
    if (options.method === 'PUT') throw new Error('Вкладка офлайн');
    return server.request(path, options);
  };
  const first = open(t, offline);
  const second = open(t, offline);
  await setImmediate();
  first.input(answer);
  const otherAnswer = 'ここで止まらないでください。';
  second.input(otherAnswer);
  const [key, snapshot] = [...local].find(([, value]) => JSON.parse(value).text === otherAnswer);
  assert.equal(JSON.parse(snapshot).archived, answer);

  server.setView(trainingView(secondTraining, 2));
  second.window.dispatchEvent(new Event('online'));
  await setImmediate();
  assert.equal(second.field().value, '');
  assert.equal(second.previous().value, otherAnswer);
  assert.equal(local.get(key), snapshot);
  assert.ok(server.calls.every(call => call.method !== 'POST'));
});

test('Подтверждение после чтения из соседней вкладки удаляет только принятый ввод', async t => {
  const local = browser(t);
  const server = service();
  server.setView(trainingView());
  const requests = Promise.withResolvers();
  const first = open(t, (path, options) => {
    if (options.method === 'POST') return requests.promise;
    if (options.method === 'PUT') throw new Error('Отдельное сохранение офлайн');
    return server.request(path, options);
  });
  await setImmediate();
  first.input(answer);
  first.submit();

  // Reading another tab's draft is not a new edit, even when it updates server metadata.
  server.setDraft(firstTraining, { ...emptyDraft, revision: 1 });
  const reader = open(t, server.request);
  await setImmediate();
  assert.equal(reader.field().value, answer);
  reader.close();
  await setImmediate();
  const next = trainingView(secondTraining, 2);
  server.setView(next);
  requests.resolve(next);
  await setImmediate();
  assert.ok(![...local.values()].some(value => JSON.parse(value).text === answer));
  assert.equal(first.previous(), null);
});

test('Подтверждение из одной вкладки сохраняет одинаковый, но более свежий ввод другой вкладки', async t => {
  const local = browser(t);
  const server = service();
  server.setView(trainingView());
  const accepted = Promise.withResolvers();
  const first = open(t, (path, options) => {
    if (options.method === 'POST') return accepted.promise;
    return server.request(path, options);
  });
  const other = open(t, (path, options) => {
    if (options.method === 'PUT') throw new Error('Вкладка офлайн');
    return server.request(path, options);
  });
  await setImmediate();
  first.input(answer);
  first.submit();
  other.input(answer);
  const [key, newer] = [...local].find(([, value]) => JSON.parse(value).text === answer);
  other.close();
  const next = trainingView(secondTraining, 2);
  server.setView(next);
  accepted.resolve(next);
  await setImmediate();
  assert.equal(local.get(key), newer);
  assert.equal(first.field().value, '');
});

test('Недоступное хранилище не мешает открывать вопрос и отправлять текущий ответ', async t => {
  browser(t);
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true, get() { throw new Error('Хранилище недоступно'); },
  });
  const server = service();
  server.setView(trainingView());
  const client = open(t, (path, options) => {
    if (options.method === 'POST') server.setView(practiceView({ revision: 2, step: 'summary' }));
    return server.request(path, options);
  });
  await setImmediate();
  assert.equal(client.previous(), null);
  client.input(answer);
  client.submit();
  await setImmediate();
  assert.equal(server.calls.find(call => call.method === 'POST').input.answer, answer);
  assert.match(client.root.innerHTML, /Итоги практики/u);
});

test('Возврат с IME не перерисовывает поле, смена вопроса оставляет отдельный текст для копирования', async t => {
  browser(t);
  const server = service();
  const mobile = open(t, server.request);
  await setImmediate();
  const before = mobile.field();
  before.focus();
  before.setSelectionRange(1, 2, 'forward');
  mobile.compose('compositionstart');
  mobile.input(answer, true);
  mobile.window.dispatchEvent(new Event('focus'));
  mobile.submit();
  await setImmediate();
  assert.equal(server.calls.length, 2);
  assert.equal(mobile.field(), before);
  mobile.compose('compositionend');
  await setImmediate();
  assert.ok(server.calls.some((item, index) => index > 1 && item.path === page));
  assert.equal(mobile.field(), before);
  assert.equal(before.value, answer);

  server.setView(practiceView({ revision: 2, description: 'Проверка продолжается',
    help: { text: 'Не показывать эту подсказку' } }));
  mobile.window.dispatchEvent(new Event('focus'));
  await setImmediate();
  const refreshed = mobile.field();
  assert.notEqual(refreshed, before);
  assert.equal(refreshed.value, answer);
  assert.equal(refreshed.ownerDocument.activeElement, refreshed);
  assert.equal(refreshed.selectionEnd, 2);
  assert.doesNotMatch(mobile.root.innerHTML, /Не показывать эту подсказку/u);

  server.setView(practiceView({ revision: 3, id: 'obligations-final-2' }));
  mobile.window.dispatchEvent(new Event('pageshow'));
  await setImmediate();
  assert.equal(mobile.field().value, '');
  assert.match(mobile.root.innerHTML, /data-wishes-previous-draft/u);
  assert.ok(mobile.root.innerHTML.includes(answer));
  assert.ok(server.calls.every(call => call.method !== 'POST'));
});

test('Явный сетевой retry сохраняет весь POST, а 409 оставляет текст прежнего вопроса', async t => {
  browser(t);
  const server = service();
  const sent = [];
  const client = open(t, async (path, options) => {
    if (options?.method !== 'POST') return server.request(path, options);
    sent.push(options.body);
    if (sent.length === 1) throw new Error('Временный обрыв');
    server.setView(practiceView({ revision: 2, id: 'obligations-final-2' }));
    throw Object.assign(new Error('Шаг сменился'), { status: 409, code: 'wishes_changed' });
  });
  await setImmediate();
  client.input(answer);
  client.submit();
  await setImmediate();
  assert.match(client.root.innerHTML, /Повторить отправку/u);
  client.window.dispatchEvent(new Event('focus'));
  await setImmediate();
  assert.equal(sent.length, 1);
  client.click('retry');
  await setImmediate();
  assert.deepEqual(sent, [sent[0], sent[0]]);
  assert.equal(client.field().value, '');
  assert.ok(client.root.innerHTML.includes(answer));
  assert.match(client.root.innerHTML, /data-wishes-copy-draft/u);
  assert.doesNotMatch(client.root.innerHTML, /Повторить отправку/u);
});

test('Запоздалый GET текущего вопроса не отменяет подтверждённый ответ', async t => {
  browser(t);
  const server = service();
  const previous = practiceView();
  let deliver;
  const client = open(t, async (path, options) => {
    if (path === page && !options?.method && deliver === undefined && server.calls.length) {
      return new Promise(resolve => { deliver = resolve; });
    }
    return server.request(path, options);
  });
  await setImmediate();
  client.window.dispatchEvent(new Event('focus'));
  await setImmediate();
  assert.equal(typeof deliver, 'function');
  client.input(answer);
  server.setView(practiceView({ revision: 2, step: 'summary' }));
  client.submit();
  await setImmediate();
  deliver(previous);
  await setImmediate();
  assert.match(client.root.innerHTML, /Итоги практики/u);
  assert.doesNotMatch(client.root.innerHTML, /data-wishes-answer/u);
});

test('Новая редакция из фонового GET закрывает старую форму с сохранением текста', async t => {
  browser(t);
  const server = service();
  const client = open(t, server.request);
  await setImmediate();
  client.input(answer);
  server.setView(practiceView({ version: 'obligations-v2', attemptContext: 'new-edition' }));
  client.window.dispatchEvent(new Event('focus'));
  await setImmediate();
  assert.equal(client.field(), null);
  assert.match(client.root.innerHTML, /Редакция практики изменилась/u);
  assert.match(client.root.innerHTML, /data-wishes-action="reload-page"/u);
  assert.ok(client.root.innerHTML.includes(answer));
  assert.ok(server.calls.every(call => call.method !== 'POST'));
});

test('Старое поколение не затирает несинхронизированный локальный черновик нового поколения', async t => {
  const local = browser(t);
  const oldServer = service();
  const newServer = service();
  newServer.setView(practiceView({ attemptContext: 'restored-generation' }));
  const offlineDraft = server => (path, options) => {
    if (path === 'answer-draft') throw new Error('Временно нет синхронизации черновиков');
    return server.request(path, options);
  };
  const oldWindow = open(t, offlineDraft(oldServer));
  const restoredAnswer = 'ここで待たなくてもいいです。';
  const newWindow = open(t, offlineDraft(newServer));
  await setImmediate();
  newWindow.input(restoredAnswer);
  oldWindow.input(answer);
  newWindow.close();
  await setImmediate();
  const cachedDrafts = [...local.values()].map(item => JSON.parse(item)).filter(row => row.text);
  assert.equal(cachedDrafts.length, 2);
  const reloaded = open(t, offlineDraft(newServer));
  await setImmediate();
  assert.equal(reloaded.field().value, restoredAnswer);
  assert.ok(!reloaded.root.innerHTML.includes(answer));
});

test('Stale PUT ждёт конца IME и перечитывает шаг после запоздалого снимка', async t => {
  browser(t);
  const server = service();
  const started = Promise.withResolvers();
  const save = Promise.withResolvers();
  const staleView = Promise.withResolvers();
  let delayed = false;
  const client = open(t, async (path, options) => {
    if (options?.method === 'PUT') {
      started.resolve(options.signal);
      return save.promise;
    }
    if (path === page && delayed) {
      delayed = false;
      return staleView.promise;
    }
    return server.request(path, options);
  });
  await setImmediate();
  client.input(answer);
  assert.ok(await started.promise instanceof AbortSignal);
  delayed = true;
  client.window.dispatchEvent(new Event('focus'));
  await setImmediate();
  const composingField = client.field();
  const committed = answer + '危ないです。';
  client.compose('compositionstart');
  client.input(committed, true);
  server.setView(practiceView({ revision: 2, id: 'obligations-final-2' }));
  save.reject(Object.assign(new Error('Шаг сменился'), { status: 409, code: 'stale_question' }));
  await setImmediate();
  assert.equal(client.field(), composingField);
  assert.ok(!composingField.readOnly);
  client.compose('compositionend');
  staleView.resolve(practiceView());
  await setImmediate();
  assert.equal(client.field().value, '');
  assert.match(client.root.innerHTML, /obligations-final-2/u);
  assert.match(client.root.innerHTML, /data-wishes-previous-draft/u);
  assert.ok(client.root.innerHTML.includes(committed));
  assert.ok(server.calls.every(call => call.method !== 'POST'));
  client.close();
  server.setView(trainingView(secondTraining, 3));
  const reopened = open(t, server.request);
  await setImmediate();
  assert.equal(reopened.field().value, '');
  assert.equal(reopened.previous().value, committed);
  assert.ok(server.calls.every(call => call.method !== 'POST'));
});

test('Ответ старой редакции не прерывает IME, начатый после фонового запроса', async t => {
  browser(t);
  const server = service();
  let release;
  const client = open(t, async (path, options) => {
    if (path === page && server.calls.length === 2 && !release) {
      return new Promise(resolve => { release = resolve; });
    }
    return server.request(path, options);
  });
  await setImmediate();
  client.window.dispatchEvent(new Event('focus'));
  await setImmediate();
  const original = client.field();
  client.compose('compositionstart');
  client.input(answer, true);
  const edition = practiceView({ version: 'obligations-v2', attemptContext: 'new-edition' });
  server.setView(edition);
  release(edition);
  await setImmediate();
  assert.equal(client.field(), original);
  assert.equal(original.value, answer);
  client.compose('compositionend');
  await setImmediate();
  assert.equal(client.field(), null);
  assert.ok(client.root.innerHTML.includes(answer));
});

test('Новое поколение того же вопроса восстанавливает допустимый черновик и сохраняет старый текст отдельно', async t => {
  browser(t);
  const server = service();
  const client = open(t, server.request);
  await setImmediate();
  const originalField = client.field();
  client.input(answer);
  server.setView(practiceView({ revision: 6 }));
  const otherAnswer = '大きな声で話さないでください。';
  server.setDraft('obligations-final-1', { ...emptyDraft, text: otherAnswer, generation: 1, revision: 3 });
  client.window.dispatchEvent(new Event('focus'));
  await setImmediate();
  assert.notEqual(client.field(), originalField);
  assert.equal(client.field().value, otherAnswer);
  assert.match(client.root.innerHTML, /data-wishes-previous-draft/u);
  assert.ok(client.root.innerHTML.includes(answer));
  assert.doesNotMatch(client.root.innerHTML, /data-wishes-action="answer" disabled/u);
});

test('Повторная выдача того же вопроса оставляет ввод прошлого окна для копирования', async t => {
  browser(t);
  const server = service();
  const saved = 'ここに置かないでください。';
  const id = 'obligations-final-1';
  server.setDraft(id, { ...emptyDraft, text: saved, revision: 1 });
  server.setView(practiceView({ questionRound: 1 }));
  const client = open(t, server.request);
  await setImmediate();
  assert.equal(client.field().value, saved);
  client.input(answer);
  server.setView(practiceView({ revision: 9, questionRound: 2 }));
  client.window.dispatchEvent(new Event('focus'));
  await setImmediate();
  assert.equal(client.field().value, saved);
  assert.match(client.root.innerHTML, /data-wishes-previous-draft/u);
  assert.ok(client.root.innerHTML.includes(answer));
  const reads = server.calls.filter(call => call.path.startsWith('answer-draft?'));
  assert.deepEqual(new Set(reads.map(call => new URLSearchParams(call.path.split('?')[1]).get('questionRound'))), new Set(['1', '2']));
});

test('Локальный черновик прежней версии без номера выдачи доступен для копирования', async t => {
  const local = browser(t);
  const scope = { version: page + '-v1', attemptContext: 'practice-generation' };
  const identity = ['nihongo-answer-draft', 'draft-fixture', 'practice', topicId, 'obligations-final-1'];
  local.set(JSON.stringify(identity), JSON.stringify(scope));
  local.set(JSON.stringify([...identity, scope.version, scope.attemptContext]),
    JSON.stringify({ ...scope, text: answer, revision: 1, generation: 0, dirty: true }));
  const server = service();
  const saved = 'ここに置かないでください。';
  server.setDraft('obligations-final-1', { ...emptyDraft, text: saved, revision: 1 });
  const client = open(t, server.request);
  await setImmediate();
  assert.equal(client.field().value, saved);
  const cached = JSON.parse(local.get(JSON.stringify([...identity, scope.version, scope.attemptContext, 1])));
  assert.equal(cached.archived, answer);
  assert.equal(cached.dirty, false);
});

test('Пропущенный вопрос с тем же поколением снова доступен, если его явно открыл другой клиент', async t => {
  browser(t);
  const server = service();
  let connection = true;
  const client = open(t, (path, options) => {
    if (path === page && !connection) throw new Error('Временно не удалось сверить шаг');
    return server.request(path, options);
  });
  await setImmediate();
  client.input(answer);
  connection = false;
  server.setView(practiceView({ revision: 2, id: 'obligations-final-2' }));
  client.window.dispatchEvent(new Event('online'));
  await setImmediate();
  assert.ok(client.field().readOnly);
  connection = true;
  const existingAnswer = 'ここに置かないでください。';
  server.setDraft('obligations-final-1', { ...emptyDraft, text: existingAnswer, revision: 1 });
  server.setView(practiceView({ revision: 9 }));
  client.window.dispatchEvent(new Event('focus'));
  await setImmediate();
  assert.equal(client.field().value, existingAnswer);
  assert.ok(!client.field().readOnly);
  assert.ok(client.root.innerHTML.includes(answer));
  assert.doesNotMatch(client.root.innerHTML, /data-wishes-action="answer" disabled/u);
});

test('Подтверждённый retry удаляет отправленный ответ после извещения о смене вопроса', async t => {
  const local = browser(t);
  const server = service();
  const sent = [];
  const client = open(t, async (path, options) => {
    if (options?.method !== 'POST') return server.request(path, options);
    sent.push(options.body);
    if (sent.length === 1) {
      server.setView(practiceView({ revision: 2, step: 'summary' }));
      throw new Error('Потерян ответ сервера');
    }
    return server.request(path, options);
  });
  await setImmediate();
  client.input(answer);
  client.submit();
  await setImmediate();
  client.window.dispatchEvent(new Event('online'));
  await setImmediate();
  assert.ok([...local.values()].some(item => JSON.parse(item).archived === answer));
  client.click('retry');
  await setImmediate();
  assert.deepEqual(sent, [sent[0], sent[0]]);
  assert.match(client.root.innerHTML, /Итоги практики/u);
  assert.equal(local.size, 0);
});

test('Подтверждённый ответ в итоге передаёт остаток Sensei другому браузеру ровно один раз', async t => {
  browser(t);
  const profile = 'draft-fixture';
  const budget = { duration: 20, remaining: 7, start: 17, run: Date.now() + '-' + crypto.randomUUID(),
    step: crypto.randomUUID(), item: 0, cost: 2 };
  const courseFinal = 'final';
  const returnHref = practiceResumeHref(page, '#/' + page + '?course=final', () => false, budget);
  const server = service();
  const commands = [];
  const desktop = open(t, async (path, options) => {
    if (options.method !== 'POST') return server.request(path, options);
    commands.push(JSON.parse(options.body));
    if (commands.length === 1) throw new Error('Потеря подтверждения');
    return practiceView({ revision: 2, step: 'summary' });
  }, { budget, returnHref, courseFinal, onAnswer: id => recordSenseiWork(profile, budget, id) });
  await setImmediate();
  desktop.input(answer);
  desktop.submit();
  await setImmediate();
  assert.equal(commands.length, 1);
  assert.equal(senseiBalance(profile, budget).remaining, 7);
  desktop.click('retry');
  await setImmediate();
  assert.equal(commands.length, 2);
  assert.deepEqual(commands[0], commands[1]);
  const saved = new URLSearchParams(commands[1].returnHref.split('?')[1]);
  assert.equal(saved.get('course'), courseFinal);
  assert.equal(saved.has('step'), false);
  assert.equal(saved.get('remaining'), '5');
  assert.equal(senseiBalance(profile, budget).remaining, 5);
  assert.equal(senseiBalance('other', budget).remaining, 7);
  recordSenseiWork(profile, budget, 'another-question');
  assert.equal(senseiBalance(profile, budget).remaining, 5);
  desktop.close();
  browser(t);
  const resumed = readSenseiBudget(saved, 'session');
  assert.equal(resumed.run, budget.run);
  assert.equal(senseiBalance(profile, resumed).remaining, 5);
  const next = { ...resumed, step: crypto.randomUUID(), item: 1, cost: 2 };
  recordSenseiWork(profile, next, 'first');
  recordSenseiWork(profile, next, 'first');
  assert.equal(senseiBalance(profile, next).remaining, 4);
  recordSenseiWork(profile, next, 'second');
  assert.equal(senseiBalance(profile, next).remaining, 3);
});

test('Открытая вкладка получает новый остаток с вопросом того же занятия, другой запуск изолирован', async t => {
  browser(t);
  const server = service();
  const budget = { duration: 20, remaining: 7, start: 17, run: Date.now() + '-' + crypto.randomUUID(),
    step: crypto.randomUUID(), item: 0, cost: 2 };
  const courseFinal = 'final';
  const base = '#/' + page + '?course=final';
  const link = input => practiceResumeHref(page, base, () => false, input);
  const other = { ...budget, remaining: 1, run: Date.now() + '-' + crypto.randomUUID() };
  const updated = { ...budget, remaining: 5 };
  server.setView(practiceView({ returnHref: link(other) }));
  const seen = [];
  const desktop = open(t, async (path, options) => {
    if (options.method !== 'POST') return server.request(path, options);
    seen.push(JSON.parse(options.body));
    return practiceView({ revision: 3, step: 'summary' });
  }, { budget, returnHref: link(budget), courseFinal,
    onRemaining: remaining => { budget.remaining = remaining; },
    onAnswer: id => recordSenseiWork('draft-fixture', budget, id) });
  await setImmediate();
  assert.equal(budget.remaining, 7);
  server.setView(practiceView({ revision: 2, id: 'obligations-final-2', returnHref: link(updated) }));
  desktop.close.refresh();
  await setImmediate();
  assert.equal(budget.remaining, 5);
  desktop.input(answer);
  desktop.submit();
  await setImmediate();
  assert.equal(seen.length, 1);
  assert.equal(seen[0].questionId, 'obligations-final-2');
  assert.equal(seen[0].returnHref, link({ ...budget, remaining: 3 }));
  assert.equal(senseiBalance('draft-fixture', budget).remaining, 3);

  const step = { kind: 'course-final', topicId, level: 'N4', action: 'course',
    practice: { page, action: 'resume', phase: 'question', returnHref: seen[0].returnHref } };
  assert.equal(studyStep(step).href, seen[0].returnHref);
  assert.equal(studyStep(step, {}, other).href, studyStep({ ...step, practice: { ...step.practice, returnHref: undefined } }, {}, other).href);
  for (const bad of [link(other).replace('obligations', 'requests'), link(other) + '&step=' + budget.step, 'https://example.test/']) {
    assert.equal(studyStep({ ...step, practice: { ...step.practice, returnHref: bad } }).href, base);
  }
});

for (const retry of [false, true]) {
  test(retry ? 'Точный повтор принимает меньший остаток с сервера после ответа на другом устройстве'
    : 'Запоздалая квитанция из соседней вкладки не списывает уже учтённые две минуты', async t => {
    browser(t);
    const profile = 'draft-fixture';
    const budget = { duration: 20, remaining: 7, start: 17, run: Date.now() + '-' + crypto.randomUUID(),
      step: crypto.randomUUID(), item: 0, cost: 2 };
    const link = remaining => practiceResumeHref(page, '#/' + page + '?course=final', () => false, { ...budget, remaining });
    const server = service();
    const commands = [];
    const ack = Promise.withResolvers();
    const tab = open(t, async (path, options) => {
      if (options.method !== 'POST') return server.request(path, options);
      commands.push(JSON.parse(options.body));
      if (retry && commands.length === 1) throw new Error('Потеря подтверждения');
      return ack.promise;
    }, { budget, returnHref: link(7), courseFinal: 'final',
      onRemaining: remaining => { budget.remaining = remaining; },
      onAnswer: (id, after) => recordSenseiWork(profile, budget, id, after) });
    await setImmediate();
    tab.input(answer);
    tab.submit();
    await setImmediate();
    assert.equal(commands[0].returnHref, link(5));
    if (retry) {
      tab.click('retry');
      await setImmediate();
      assert.deepEqual(commands[0], commands[1]);
    } else {
      recordSenseiWork(profile, { ...budget, remaining: 5, step: crypto.randomUUID() }, 'newer', 3);
    }
    ack.resolve(practiceView({ revision: retry ? 4 : 2, step: 'summary', returnHref: link(retry ? 3 : 5) }));
    await setImmediate();
    assert.equal(senseiBalance(profile, budget).remaining, 3);
    assert.ok(tab.root.innerHTML.includes('remaining=3'));
    assert.equal(senseiBalance(profile, { ...budget, remaining: 7 }).remaining, 3);
  });
}

test('Позднее подтверждение итога сохраняет уже учтённые серверные минуты обычного блока', async t => {
  browser(t);
  const profile = 'draft-fixture';
  const budget = { duration: 20, remaining: 7, start: 17, run: Date.now() + '-' + crypto.randomUUID(),
    step: crypto.randomUUID(), item: 0, cost: 2 };
  const old = { ...budget };
  const link = value => practiceResumeHref(page, '#/' + page + '?course=final', () => false, value);
  const server = service();
  const ack = Promise.withResolvers();
  const commands = [];
  const tab = open(t, async (path, options) => {
    if (options.method !== 'POST') return server.request(path, options);
    commands.push(JSON.parse(options.body));
    if (commands.length === 1) throw new Error('Потеря подтверждения');
    return ack.promise;
  }, { budget, returnHref: link(budget), courseFinal: 'final',
    onRemaining: (remaining, spent) => Object.assign(budget, { remaining, spent }),
    onAnswer: (id, after) => recordSenseiWork(profile, budget, id, after) });
  await setImmediate();
  tab.input(answer);
  tab.submit();
  await setImmediate();
  assert.equal(commands[0].returnHref, link({ ...old, remaining: 5 }));
  tab.click('retry');
  await setImmediate();
  assert.deepEqual(commands[0], commands[1]);
  ack.resolve(practiceView({ revision: 3, step: 'summary', returnHref: link({ ...old, remaining: 3, spent: 2 }) }));
  await setImmediate();
  assert.equal(budget.remaining, 3);
  assert.equal(budget.spent, 2);
  assert.match(tab.root.innerHTML, /remaining=3/u);
  assert.match(tab.root.innerHTML, /spent=2/u);
  assert.equal(senseiBalance(profile, old).remaining, 3);
  assert.equal(senseiBalance(profile, { ...old, remaining: 3, spent: 2 }, 2).remaining, 3);
});

test('Локальные расходы между двумя серверными блоками сохраняются при чтении старого адреса', t => {
  browser(t);
  const profile = 'mixed-budget';
  const old = { duration: 60, remaining: 60, start: 60, run: Date.now() + '-' + crypto.randomUUID() };
  const local = budget => ({ ...budget, step: crypto.randomUUID(), item: 1, cost: 1 });
  recordSenseiWork(profile, local(old), 'first');
  const afterServer = senseiBalance(profile, old, 2);
  assert.equal(afterServer.remaining, 57);
  assert.equal(afterServer.spent, 2);
  recordSenseiWork(profile, local(afterServer), 'second');
  const beforeNext = senseiBalance(profile, old);
  assert.equal(beforeNext.remaining, 56);
  assert.equal(beforeNext.spent, 2);
  const confirmed = senseiBalance(profile, old, 4);
  assert.equal(confirmed.remaining, 54);
  assert.equal(senseiBalance(profile, confirmed, 4).remaining, 54);
  assert.deepEqual(senseiBalance(profile, beforeNext, 4), confirmed);
  recordSenseiWork(profile, local(confirmed), 'after-snapshot');
  const rolledBack = senseiBalance(profile, confirmed, 2);
  assert.equal(rolledBack.remaining, 55);
  assert.equal(rolledBack.spent, 2);
  for (let reload = 0; reload < 2; reload++) {
    const localBudget = senseiBalance(profile, rolledBack);
    assert.equal(localBudget.remaining, 53);
    assert.equal(localBudget.spent, 4);
    assert.deepEqual(senseiBalance(profile, localBudget, 2), rolledBack);
  }

  const short = { ...old, run: Date.now() + '-' + crypto.randomUUID(), remaining: 3 };
  const exhausted = senseiBalance(profile, short, 4);
  assert.equal(exhausted.remaining, 0);
  const href = practiceResumeHref(page, '#/' + page + '?course=final', () => false, exhausted);
  const portable = readSenseiBudget(new URLSearchParams(href.split('?')[1]), 'session');
  assert.equal(portable.cap, 3);
  assert.equal(senseiBalance(profile, portable, 4).remaining, 0);
  const restored = senseiBalance(profile, portable, 2);
  assert.equal(restored.remaining, 1);
  assert.equal(restored.cap, undefined);
  assert.deepEqual(senseiBalance(profile, restored, 2), restored);
});
