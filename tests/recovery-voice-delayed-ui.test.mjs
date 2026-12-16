import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setImmediate } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import { mountRecovery, voiceDelayedHref, voiceDelayedStatus } from '../public/recovery.js';
import { mountRecoveryPractice } from '../public/recovery-practice.js';
import { readSenseiBudget, studyStep } from '../public/sensei-session.js';

const wishes = { id: 'n5-wishes-and-purpose', title: 'Желания и цель движения', level: 'N5' };
const requests = { id: 'n4-requests-help-and-actions', title: 'Просьбы и помощь', level: 'N4' };
const common = { title: 'Навык', profileId: 'fixture', version: 'v47', revision: 3, attemptContext: 'context',
  coveredLevels: ['N5', 'N4'], startVersion: 'new-version', startRevision: 7 };
const purpose = 'voice-delayed';
const dueAt = '2026-12-19T10:00:00Z';
const omitted = 'Скрытый ключ';
const escape = text => String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
const target = (topic, status, remaining = status === 'due' ? 2 : 0) => ({
  ...topic, remaining, voiceDelayed: { status, dueAt: status === 'locked' ? null : dueAt },
});

function fixtureDOM(t) {
  class Element extends EventTarget {
    isConnected = true;
    focus() { document.activeElement = this; }
    pause() {}
    load() {}
    play() { return Promise.resolve(); }
    removeAttribute(key) { delete this[key]; }
    remove() {}
  }
  const document = Object.assign(new EventTarget(), {
    activeElement: null,
    visibilityState: 'hidden',
    hasFocus: () => false,
    createElement: () => new Element(),
  });
  const globals = { document, window: new EventTarget(), FormData: class {
    constructor(form) { this.values = form.values; }
    get(name) { return this.values.get(name); }
  } };
  for (const [name, value] of Object.entries(globals)) {
    const saved = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    t.after(() => saved ? Object.defineProperty(globalThis, name, saved) : delete globalThis[name]);
  }

  const handlers = new Map();
  const audioNodes = new Map();
  let activeMedia;
  const audioHost = Object.assign(new Element(), {
    querySelector(selector) {
      if (!audioNodes.has(selector)) audioNodes.set(selector, new Element());
      return audioNodes.get(selector);
    },
    append(media) { activeMedia = media; },
  });
  const form = Object.assign(new Element(), { querySelector: () => new Element() });
  const root = {
    isConnected: true, setAttribute() {},
    addEventListener(name, handler, { signal } = {}) {
      if (!handlers.has(name)) handlers.set(name, new Set());
      handlers.get(name).add(handler);
      signal?.addEventListener('abort', () => handlers.get(name).delete(handler), { once: true });
    },
    querySelector(selector) {
      if (selector === '.recovery-audio' && this.innerHTML.includes('class="recovery-audio"')) return audioHost;
      if (selector === '[data-recovery-form="answer"]' && this.innerHTML.includes('data-recovery-form="answer"')) return form;
      return null;
    },
  };
  return {
    root,
    media: () => activeMedia,
    click(action) {
      for (const handler of [...handlers.get('click')]) {
        handler({ target: { closest: () => ({ dataset: { recoveryAction: action } }) } });
      }
    },
    submit(form, answer = '') {
      for (const handler of [...handlers.get('submit')]) {
        handler({ target: { dataset: { recoveryForm: form }, values: new Map([['answer', answer]]) },
          preventDefault() {} });
      }
    },
    async listen() {
      audioHost.querySelector('[data-recovery-audio-action="play"]').dispatchEvent(new Event('click'));
      await setImmediate();
      assert.ok(activeMedia);
      activeMedia.dispatchEvent(new Event('ended'));
    },
  };
}

function openCheck(t, service, { topic = wishes, skillId = 'listening', scoped = true } = {}) {
  const ui = fixtureDOM(t);
  const close = mountRecovery(ui.root, {
    skillId, profileId: common.profileId, escape, feedbackSource: () => '<p>Не показывать источник.</p>',
    ...(scoped && { purpose, preferredLevel: topic.level, preferredTopic: topic.id }),
    request: service.request.bind(service),
  });
  t.after(close);
  return ui;
}

function serviceFor(initial) {
  return {
    view: initial, calls: [],
    async request(path, { method = 'GET', body }) {
      const command = body ? JSON.parse(body) : undefined;
      this.calls.push({ path, method, command });
      if (command && this.advance) this.view = await this.advance(command);
      return this.view;
    },
  };
}

function voiceQuestion(skillId, answered, topic = wishes) {
  return {
    ...common, skillId, step: 'question', purpose, targetTopic: topic, progress: { answered, limit: 2 },
    target: target(topic, 'active'),
    textAlternative: { blockId: 'hidden-example', skillId: 'reading' },
    question: { id: 'probe-' + answered, kind: 'choice', spoken: skillId === 'speaking', level: topic.level,
      prompt: 'Ответьте самостоятельно.', ja: omitted, options: ['Первый', 'Второй'],
      ...(skillId === 'listening' && { audio: { url: '/audio/recovery-private.mp3', durationMs: 1200, label: 'Авторская запись' } }) },
  };
}

test('Карта и план не предлагают начать вторую проверку или говорить без локального распознавания', () => {
  const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const start = app.indexOf('function n5WorkloadSkill(');
  const scope = { escape, voiceDelayedHref, voiceDelayedStatus, n5WorkloadStatus: new Map([['check', 'Нужна проверка']]) };
  runInNewContext(app.slice(start, app.indexOf('\n}', start) + 2), scope);
  const render = (voiceDelayed, extra = {}) => scope.n5WorkloadSkill({
    status: 'check', id: 'speaking', title: 'Говорение', freshProbes: 2, checkAvailable: true, voiceDelayed, ...extra,
  }, requests.id, requests.level);
  const due = { status: 'due', dueAt };
  const unavailable = render(due, { checkAvailable: false });
  assert.match(unavailable, /включите распознавание речи/u);
  assert.doesNotMatch(unavailable, /purpose=voice-delayed/u);
  const blocked = render({ ...due, pendingCheck: true });
  assert.match(blocked, /сначала завершите текущую проверку/u);
  assert.doesNotMatch(blocked, /purpose=voice-delayed/u);
  assert.match(render(due), /purpose=voice-delayed">Открыть отложенную проверку/u);
  const active = render({ status: 'active', dueAt }, { activeCheck: true });
  assert.match(active, /purpose=voice-delayed">Продолжить отложенную проверку/u);
  assert.equal(active.match(/href=/gu).length, 1);
});

test('Прямой маршрут отложенных проб ограничен слухом и речью двух тем', () => {
  const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const start = app.indexOf('function readRoute()');
  const scope = { location: {}, URLSearchParams, voiceDelayedHref, course: {} };
  runInNewContext(app.slice(start, app.indexOf('\n}', start) + 2), scope);
  for (const topic of [wishes, requests]) {
    for (const skillId of ['listening', 'speaking']) {
      const href = voiceDelayedHref({ skillId, level: topic.level, topicId: topic.id });
      scope.location.hash = href;
      assert.deepEqual(studyStep({ kind: 'recovery-check', action: 'resume', purpose, skillId,
        topicId: topic.id, level: topic.level }, {}), { href, label: 'Продолжить отложенную проверку' });
      const route = scope.readRoute();
      assert.equal(route.purpose, purpose);
      assert.equal(route.skillId, skillId);
      assert.equal(route.preferredTopic, topic.id);
    }
  }
  for (const hash of [
    '#/recovery/grammar?level=N5&topic=' + wishes.id + '&purpose=voice-delayed',
    '#/recovery/listening?level=N4&topic=' + wishes.id + '&purpose=voice-delayed',
    '#/recovery/speaking/extra?level=N4&topic=' + requests.id + '&purpose=voice-delayed',
    '#/recovery/speaking?level=N4&topic=another-topic&purpose=voice-delayed',
  ]) {
    scope.location.hash = hash;
    assert.equal(scope.readRoute().purpose, null);
  }
  scope.location.hash = '#/recovery/reading?level=N5&topic=n5-message-and-dialogue&purpose=n4-entry';
  assert.equal(scope.readRoute().purpose, 'n4-entry');
});

test('Учебный блок показывает срок, открывает готовую пробу и сохраняет непривязанное занятие Sensei', async t => {
  const run = '1797150000000-1caaef4f-2099-4095-9d26-af150f506c95';
  const sessionReturn = () => '#/sensei/session?minutes=20&remaining=7&run=' + run;
  for (const [topic, skillId, status] of [
    [wishes, 'listening', 'waiting'], [requests, 'speaking', 'due'], [wishes, 'speaking', 'active'],
    [requests, 'listening', 'complete'],
  ]) {
    const blockId = 'practice-' + topic.id + '-' + skillId;
    const root = { isConnected: true, setAttribute() {}, querySelector() { return null; }, addEventListener() {} };
    const close = mountRecoveryPractice(root, {
      blockId, escape, profileId: common.profileId, sessionReturn, glossaryButton: () => '',
      request: async () => ({ ...common, attemptRevision: 4, reviews: [], voiceDelayed: target(topic, status).voiceDelayed,
        block: { id: blockId, version: common.version, skillId, level: topic.level, topicId: topic.id,
          title: 'Блок навыка', topicTitle: topic.title, exercise: { id: 'exercise', prompt: 'Учебное задание.' },
          explanation: 'Объяснение', example: { ja: 'どうぞ。', ru: 'Пожалуйста.' } } }),
    });
    try {
      await setImmediate();
      assert.ok(root.innerHTML.includes('data-voice-delayed-status="' + status + '"'));
      if (status === 'waiting') assert.ok(root.innerHTML.includes('datetime="' + dueAt + '"'));
      const href = root.innerHTML.match(/data-open-voice-delayed href="([^"]+)"/u)?.[1]?.replaceAll('&amp;', '&');
      assert.equal(Boolean(href), ['due', 'active'].includes(status));
      if (href) {
        const [path, query] = href.split('?');
        const params = new URLSearchParams(query);
        assert.equal(path, '#/recovery/' + skillId);
        assert.equal(params.get('purpose'), purpose);
        assert.equal(params.get('topic'), topic.id);
        const budget = readSenseiBudget(params, 'session');
        assert.equal(budget.remaining, 7);
        assert.equal(budget.run, run);
        for (const key of ['step', 'proof', 'item', 'cost']) assert.equal(params.has(key), false);
      }
    } finally { close(); }
  }
});

test('В другой теме можно вернуться к отложенной проверке без выдачи вопроса', async t => {
  const service = serviceFor({ ...common, skillId: 'listening', step: 'resume', voiceDelayedResume: requests });
  const ui = openCheck(t, service);
  await setImmediate();
  assert.match(ui.root.innerHTML, /Продолжить отложенную проверку/u);
  assert.ok(ui.root.innerHTML.includes(requests.id));
  assert.doesNotMatch(ui.root.innerHTML, /data-recovery-form=/u);
});

test('Обычная активная проверка не заменяется готовой отложенной пробой', async t => {
  const data = voiceQuestion('listening', 0);
  const service = serviceFor({ ...data, purpose: undefined, target: target(wishes, 'due', 0), question: {
    ...data.question, prompt: 'Уже начатая обычная проверка.', ja: undefined,
  } });
  const ui = openCheck(t, service);
  await setImmediate();
  assert.match(ui.root.innerHTML, /Уже начатая обычная проверка/u);
  assert.match(ui.root.innerHTML, /Закончите текущую проверку/u);
  assert.doesNotMatch(ui.root.innerHTML, /Начать отложенную проверку|data-recovery-form="target"/u);
  ui.submit('target');
  await setImmediate();
  assert.equal(service.calls.length, 1);
});

test('Два слуховых задания открываются явным start и показывают только общий итог', async t => {
  const service = serviceFor({ ...common, skillId: 'listening', step: 'intro', target: target(wishes, 'due') });
  service.advance = cmd => {
    if (cmd.action === 'start') return voiceQuestion('listening', 0);
    if (cmd.action === 'answer') return { ...service.view, step: 'feedback', progress: { answered: service.view.progress.answered + 1, limit: 2 },
      feedback: { status: 'correct', expected: omitted, explanation: omitted, reviewAnswer: omitted, transcript: omitted,
        assessment: { entered: omitted }, source: { title: omitted } } };
    if (service.view.progress.answered === 1) return voiceQuestion('listening', 1);
    return { ...service.view, step: 'complete', result: { purpose, targetTopic: wishes, voiceDelayedOutcome: 'passed' },
      target: target(wishes, 'complete') };
  };
  const ui = openCheck(t, service);
  await setImmediate();
  assert.equal(service.calls[0].path, 'recovery?skill=listening&level=N5&topic=' + wishes.id + '&purpose=voice-delayed');
  assert.match(ui.root.innerHTML, /Начать отложенную проверку/u);
  ui.submit('target');
  await setImmediate();
  assert.equal(service.calls[1].command.action, 'start');
  assert.equal(service.calls[1].command.purpose, purpose);
  assert.equal(service.calls[1].command.revision, common.startRevision);
  assert.equal(service.calls[1].command.version, common.startVersion);
  for (const number of [1, 2]) {
    assert.match(ui.root.innerHTML, new RegExp('Задание ' + number + ' из 2', 'u'));
    assert.doesNotMatch(ui.root.innerHTML, /Скрытый ключ|hidden-example/u);
    ui.submit('answer', 'Первый');
    assert.equal(service.calls.at(-1).command.action, number === 1 ? 'start' : 'advance');
    await ui.listen();
    ui.submit('answer', 'Первый');
    await setImmediate();
    assert.equal(service.calls.at(-1).command.action, 'answer');
    assert.match(ui.root.innerHTML, /Ответ сохранён/u);
    assert.doesNotMatch(ui.root.innerHTML, /Верно|Скрытый ключ|Не показывать источник/u);
    ui.click('advance');
    await setImmediate();
    assert.equal(service.calls.at(-1).command.action, 'advance');
  }
  assert.match(ui.root.innerHTML, /Отложенная проверка пройдена/u);
  assert.doesNotMatch(ui.root.innerHTML, /Начать повторную проверку/u);
  assert.ok(service.calls.slice(2).every(call => !Object.hasOwn(call.command, 'purpose')));
});

test('Обычный URL продолжает уже открытую устную пару, а пропуск не становится зачётом', async t => {
  const data = voiceQuestion('speaking', 1, requests);
  const service = serviceFor(data);
  service.advance = ({ action }) => action === 'skip'
    ? { ...data, step: 'feedback', progress: { answered: 2, limit: 2 }, feedback: { status: 'skipped', skipReason: 'recognition' } }
    : { ...data, step: 'complete', target: target(requests, 'due'),
      result: { purpose, targetTopic: requests, voiceDelayedOutcome: 'failed' } };
  const ui = openCheck(t, service, { topic: requests, skillId: 'speaking', scoped: false });
  await setImmediate();
  assert.equal(service.calls[0].path, 'recovery?skill=speaking');
  assert.match(ui.root.innerHTML, /Отложенная проверка.*Задание 2 из 2/us);
  ui.submit('answer', '自行');
  assert.equal(service.calls.length, 1);
  ui.click('skip');
  await setImmediate();
  assert.equal(service.calls.at(-1).command.action, 'skip');
  assert.doesNotMatch(ui.root.innerHTML, /Верно|Зачёт/u);
  ui.click('advance');
  await setImmediate();
  assert.match(ui.root.innerHTML, /Отложенная проверка пока не пройдена/u);
});

test('После неуспеха вторая форма предлагается только при готовности', async t => {
  for (const state of ['due', 'exhausted']) {
    const service = serviceFor({ ...common, skillId: 'speaking', step: 'complete', purpose,
      target: target(requests, state), result: { purpose, targetTopic: requests, voiceDelayedOutcome: 'failed' } });
    const ui = openCheck(t, service, { topic: requests, skillId: 'speaking' });
    await setImmediate();
    assert.match(ui.root.innerHTML, /Отложенная проверка пока не пройдена/u);
    assert.equal(/Начать повторную проверку/u.test(ui.root.innerHTML), state === 'due');
  }
});

test('Прямая ссылка показывает доступность своей темы поверх прежних результатов', async t => {
  for (const [oldTopic, topic, outcome, status] of [
    [wishes, requests, 'passed', 'due'], [requests, wishes, 'failed', 'waiting'],
    [requests, requests, 'passed', 'due'],
  ]) {
    await t.test(topic.id + ' ' + outcome + ' ' + status, async inner => {
      const result = { purpose, targetTopic: oldTopic, voiceDelayedOutcome: outcome };
      const service = serviceFor({ ...common, skillId: 'listening', step: 'complete', purpose,
        result, history: [result], target: target(topic, status) });
      const ui = openCheck(inner, service, { topic });
      await setImmediate();
      const [screen, history] = ui.root.innerHTML.split('<details class="recovery-history');
      assert.match(screen, new RegExp(topic.title, 'u'));
      assert.doesNotMatch(screen, /Отложенная проверка (?:пока не )?пройдена|Начать повторную проверку/u);
      assert.match(history, new RegExp(oldTopic.title, 'u'));
      assert.equal(/Начать отложенную проверку/u.test(screen), status === 'due');
    });
  }
});

test('Устная проверка в срок объясняет недоступность распознавания без ложного запуска', async t => {
  const service = serviceFor({ ...common, skillId: 'speaking', step: 'intro',
    voice: { transcription: false }, target: target(requests, 'due', 0) });
  const ui = openCheck(t, service, { topic: requests, skillId: 'speaking' });
  await setImmediate();
  assert.match(ui.root.innerHTML, /включите распознавание речи на ПК/u);
  assert.match(ui.root.innerHTML, /Обновить доступность/u);
  assert.doesNotMatch(ui.root.innerHTML, /Доступны два свежих|data-recovery-form="target"/u);
  ui.submit('target');
  assert.equal(service.calls.length, 1);
  service.view = { ...service.view, voice: { transcription: true }, target: target(requests, 'due') };
  ui.click('reload');
  await setImmediate();
  assert.match(ui.root.innerHTML, /Начать отложенную проверку/u);
});
