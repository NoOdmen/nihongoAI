import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { mountRecoverySpeaking, mountSenseiVoice } from '../public/sensei-voice.js';
import { mountRecovery } from '../public/recovery.js';
import { mountRecoveryPractice } from '../public/recovery-practice.js';

const profileId = 'synthetic-profile';
const ticket = 'eaa7a74f-13d9-4ebe-9b82-a41993042c74';
const transcript = 'この道を通ってもいいですか。';
const sample = '非公開の例文';
const limits = { maximumBytes: 1200, maximumSeconds: 2, transcription: true };
const observation = { durationMs: 1250, pauseCount: 0, pauseMs: 0, longestPauseMs: 0 };
const voiceView = { profileId, ticket, reviewOnly: true, text: transcript, observation };
const reviewed = { status: 'review', explanation: 'Реплика сохранена для сверки.' };
const scope = { version: 'v47', profileId, attemptContext: 'context' };
const question = { id: 'speaking-example', level: 'N4', spoken: true, kind: 'input', prompt: 'Спросите устно.' };
const escape = text => String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;');

class Element extends EventTarget {
  children = [];
  focus() { document.activeElement = this; }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  pause() {}
  load() {}
  removeAttribute(name) { delete this[name]; }
  remove() { this.removed = true; }
}

function microphone(t) {
  const document = { body: new Element(), createElement: () => Object.assign(new Element(), { dataset: {} }) };
  document.activeElement = document.body;
  class Recorder extends EventTarget {
    mimeType = 'audio/webm';
    state = 'inactive';
    static isTypeSupported() { return true; }
    start() { this.state = 'recording'; }
    stop() {
      this.state = 'inactive';
      queueMicrotask(() => {
        this.dispatchEvent(Object.assign(new Event('dataavailable'), { data: new Blob(['synthetic'], { type: this.mimeType }) }));
        this.dispatchEvent(new Event('stop'));
      });
    }
  }
  const navigator = { mediaDevices: { async getUserMedia() {
    const track = Object.assign(new EventTarget(), {
      readyState: 'live', stop() { this.readyState = 'ended'; },
    });
    return { getTracks: () => [track], getAudioTracks: () => [track] };
  } } };
  for (const [name, value] of Object.entries({ navigator, document, MediaRecorder: Recorder })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    t.after(() => previous ? Object.defineProperty(globalThis, name, previous) : delete globalThis[name]);
  }
}

function voiceHost() {
  const panel = new Element();
  const elements = new Map([['.sensei-voice-panel', panel]]);
  const buttons = new Map();
  let listener;
  panel.addEventListener = (name, handler, { signal }) => {
    if (name !== 'click') return;
    listener = handler;
    signal.addEventListener('abort', () => { listener = undefined; }, { once: true });
  };
  panel.contains = item => [...elements.values(), ...buttons.values()].includes(item);
  return {
    isConnected: true,
    set innerHTML(markup) {
      for (const match of markup.matchAll(/data-voice="([^"]+)"([^>]*)>([^<]*)/gu)) {
        const [, voice, attrs, textContent] = match;
        buttons.set(voice, Object.assign(new Element(), { dataset: { voice }, hidden: attrs.includes('hidden'), textContent }));
      }
    },
    querySelector(selector) {
      if (!elements.has(selector)) elements.set(selector, new Element());
      return elements.get(selector);
    },
    querySelectorAll: () => [...buttons.values()],
    button: action => buttons.get(action),
    click(action) { listener?.({ target: { closest: () => buttons.get(action) } }); },
  };
}

async function capture(host) {
  host.button('start').focus();
  host.click('start');
  await setImmediate();
  host.button('stop').focus();
  host.click('stop');
  await setImmediate();
  host.button('recognize').focus();
  host.click('recognize');
  await setImmediate();
}

test('Сверка подтверждается только явно, а отказ от неверной расшифровки использует прежний путь', async t => {
  microphone(t);
  const host = voiceHost();
  const confirmed = [];
  const skipped = [];
  const voice = mountRecoverySpeaking(host, {
    ...scope, limits, exerciseId: question.id, revision: 3,
    request: async (_path, { body }) => { assert.ok(body instanceof Blob); return voiceView; },
    onConfirm: (...args) => confirmed.push(args), onSkipRejected: () => skipped.push(true),
  });
  t.after(() => voice.close());
  await capture(host);
  assert.equal(host.querySelector('.sensei-voice-transcript').textContent, transcript);
  assert.equal(host.querySelector('[data-voice-observation]').hidden, false);
  assert.equal(host.button('insert').textContent, 'Подтвердить и сохранить на сверку');
  assert.equal(document.activeElement, host.button('insert'));
  assert.equal(host.button('reject').hidden, false);
  assert.match(host.querySelector('.sensei-voice-unscored').textContent, /не влияет на оценку/u);
  assert.deepEqual(confirmed, []);
  host.click('reject');
  assert.equal(host.button('insert').hidden, true);
  assert.equal(host.button('skip-rejected').hidden, false);
  assert.equal(host.querySelector('.sensei-voice-unscored').hidden, true);
  host.click('insert');
  assert.deepEqual(confirmed, []);
  host.click('skip-rejected');
  assert.deepEqual(skipped, [true]);

  host.click('recognize');
  await setImmediate();
  host.click('insert');
  host.click('insert');
  assert.deepEqual(confirmed, [[ticket]]);
  assert.equal(host.querySelector('.sensei-voice-preview').hidden, true);
});

test('Прежние ответы распознавания сохраняют подтверждение и отказ, а закрытый шаг теряет билет', async t => {
  microphone(t);
  for (const [data, confirmVisible, canReject] of [
    [{ profileId, text: transcript, ticket: null }, false, true],
    [{ profileId, text: transcript, ticket }, true, true],
    [{ profileId, text: transcript, ticket: null, reviewOnly: true }, false, false],
    [{ ...voiceView, profileId: 'other-profile' }, false, false],
  ]) {
    const host = voiceHost();
    const confirmed = [];
    const voice = mountRecoverySpeaking(host, {
      ...scope, limits, exerciseId: question.id, revision: 3,
      request: async () => data, onConfirm: value => confirmed.push(value),
    });
    try {
      await capture(host);
      assert.equal(host.button('insert').hidden, !confirmVisible);
      assert.equal(host.button('reject').hidden, !canReject);
      assert.equal(host.button('insert').textContent, 'Подтвердить распознавание');
      if (confirmVisible) assert.equal(host.querySelector('.sensei-voice-unscored').hidden, true);
      voice.discard();
      assert.equal(host.querySelector('.sensei-voice-preview').hidden, true);
      host.click('insert');
      assert.deepEqual(confirmed, []);
    } finally { voice.close(); }
  }

  const delayed = Promise.withResolvers();
  const old = voiceHost();
  const confirmed = [];
  const voice = mountRecoverySpeaking(old, {
    ...scope, limits, revision: 3, exerciseId: question.id,
    request: () => delayed.promise, onConfirm: value => confirmed.push(value),
  });
  await capture(old);
  voice.close();
  delayed.resolve(voiceView);
  await setImmediate();
  old.click('insert');
  assert.deepEqual(confirmed, []);
  assert.equal(old.querySelector('.sensei-voice-preview').hidden, true);
});

test('Обычная диктовка по-прежнему вставляет текст в черновик', async t => {
  microphone(t);
  const host = voiceHost();
  const texts = [];
  const voice = mountSenseiVoice(host, {
    profileId, limits, onTranscript: value => texts.push(value),
    request: async path => {
      assert.equal(path, 'sensei-cafe/transcribe');
      return { profileId, text: transcript, observation };
    },
  });
  t.after(() => voice.close());
  await capture(host);
  assert.equal(host.button('insert').textContent, 'Вставить текст');
  assert.equal(host.querySelector('.sensei-voice-unscored').hidden, true);
  assert.deepEqual(texts, []);
  host.click('insert');
  assert.deepEqual(texts, [transcript]);
});

function recoveryHost() {
  const handlers = new Map();
  let html, voice;
  return {
    isConnected: true, setAttribute() {},
    get innerHTML() { return html; },
    set innerHTML(markup) {
      html = markup;
      voice = markup.includes('class="recovery-speaking"') ? voiceHost() : undefined;
    },
    querySelector(selector) { return selector === '.recovery-speaking' ? voice : null; },
    addEventListener(name, handler) { handlers.set(name, handler); },
    voice: () => voice,
    click(action, scope) {
      handlers.get('click')({ target: { closest: selector => selector === '[data-' + scope + '-action]'
        ? { dataset: { [scope + 'Action']: action } } : null } });
    },
  };
}

test('Диагностика повторяет только команду с билетом и отдельно показывает счёт сверки', async t => {
  microphone(t);
  const host = recoveryHost();
  const commands = [];
  const data = { ...scope, coveredLevels: ['N4'], skillId: 'speaking', title: 'Говорение', revision: 3,
    step: 'question', question, progress: { answered: 0, limit: 1 }, voice: limits };
  const result = { attempts: [{ status: 'review', reviewAnswer: transcript }],
    checkedBands: [{ level: 'N4', correct: 0, incorrect: 0, skipped: 0, review: 1 }] };
  const close = mountRecovery(host, {
    profileId, skillId: 'speaking', escape, feedbackSource: () => '',
    request: async (path, { method, body, headers }) => {
      if (path === 'recovery/speaking-preview') {
        assert.equal(headers['X-Nihongo-Revision'], '3');
        assert.equal(headers['X-Nihongo-Exercise-Id'], question.id);
        return voiceView;
      }
      if (method !== 'POST') return data;
      const command = JSON.parse(body);
      commands.push(command);
      if (commands.length === 1) throw new TypeError('Network unavailable');
      if (command.action === 'speak') return { ...data, step: 'feedback', revision: 4,
        feedback: { ...reviewed, expected: sample, reviewAnswer: transcript } };
      return { ...data, step: 'complete', revision: 5, result, history: [result] };
    },
  });
  t.after(close);
  await setImmediate();
  await capture(host.voice());
  assert.deepEqual(commands, []);
  host.voice().click('insert');
  await setImmediate();
  assert.match(host.innerHTML, /Повторить отправку/u);
  host.click('retry', 'recovery');
  await setImmediate();
  assert.deepEqual(commands[0], commands[1]);
  assert.deepEqual(commands[0], {
    ...scope, skillId: 'speaking', revision: 3, requestId: commands[0].requestId,
    action: 'speak', exerciseId: question.id, ticket,
  });
  assert.match(host.innerHTML, /class="lesson-route-example">\s*<p class="feedback-title">Устный ответ на сверке.*?Отметка сохранена без зачёта/us);
  assert.doesNotMatch(host.innerHTML, /Верно|Разберём ответ|Ваш ответ|Пример ответа|非公開|この道/u);

  host.click('advance', 'recovery');
  await setImmediate();
  assert.match(host.innerHTML, /верно 0 · к разбору 0 · пропущено 0\s*· нужна сверка 1/u);
  assert.match(host.innerHTML, /Реплики на сверке не входят в оценку навыка/u);
  assert.match(host.innerHTML, /История проверок.*Нужна сверка 1/us);
  assert.doesNotMatch(host.innerHTML, /この道/u);
});

test('Учебный блок отправляет билет обычной командой и оставляет повтор доступным после сверки', async t => {
  microphone(t);
  const host = recoveryHost();
  const commands = [];
  const blockId = 'practice-n4-speaking';
  const data = { ...scope, reviews: [], attemptRevision: 7, voice: limits,
    block: { id: blockId, version: scope.version, skillId: 'speaking', title: 'Говорение',
      level: 'N4', topicTitle: 'Просьбы', topicId: 'synthetic-topic', exercise: question,
      explanation: 'Объяснение', example: { ja: 'どうぞ。', ru: 'Пожалуйста.' } },
    route: { position: 1, total: 2, next: { id: 'practice-next', title: 'Следующий шаг' } },
  };
  const close = mountRecoveryPractice(host, {
    blockId, fromCourse: true, profileId, escape, feedbackSource: () => '', glossaryButton: () => '',
    request: async (path, { method, body, headers }) => {
      if (path === 'recovery/speaking-preview') {
        assert.equal(headers['X-Nihongo-Block-Id'], blockId);
        return voiceView;
      }
      if (method !== 'POST') return data;
      commands.push(JSON.parse(body));
      return { ...data, attemptRevision: 8, feedback: { ...reviewed, expected: sample },
        reviews: [{ answer: 'voice:' + ticket, createdAt: '2026-01-03T00:00:00Z' }] };
    },
  });
  t.after(close);
  await setImmediate();
  host.click('start', 'practice');
  await capture(host.voice());
  host.voice().click('insert');
  await setImmediate();
  assert.deepEqual(commands, [{
    ...scope, blockId, exerciseId: question.id, ticket, attemptRevision: 7, requestId: commands[0]?.requestId,
  }]);
  assert.match(host.innerHTML, /class="lesson-route-example" id="recovery-practice-focus"[^>]*>\s*<p class="feedback-title">Устный ответ на сверке.*?Отметка сохранена без зачёта/us);
  assert.match(host.innerHTML, /Попробовать ещё раз/u);
  assert.doesNotMatch(host.innerHTML, /Верно|Разберём ответ|非公開|voice:|この道/u);
});

test('Прежний верный устный ответ сохраняет маршрут при новой сверке', async t => {
  const blockId = 'practice-n4-speaking';
  const topic = { id: 'synthetic-topic', title: 'Просьбы', level: 'N4' };
  for (const [fromCourse, spoken, previousCorrect, advances] of [
    [true, true, true, true], [false, true, true, true], [true, true, false, false],
    [false, true, false, false], [true, false, true, false],
  ]) {
    const host = recoveryHost();
    const skillId = spoken ? 'speaking' : 'writing';
    const data = { ...scope, reviews: [], attemptRevision: 7, feedback: { ...reviewed, previousCorrect },
      recheck: { ...topic, remaining: 1, active: false },
      block: { id: blockId, version: scope.version, skillId, title: 'Учебный блок',
        level: topic.level, topicTitle: topic.title, topicId: topic.id, exercise: { ...question, spoken } },
      route: { position: 1, total: 2, next: { id: 'practice-next', title: 'Следующий шаг' } },
    };
    const close = mountRecoveryPractice(host, {
      blockId, fromCourse, profileId, escape, feedbackSource: () => '', request: async () => data,
    });
    t.after(close);
    await setImmediate();
    assert.equal(/Проверить тему самостоятельно/u.test(host.innerHTML), advances);
    assert.equal(/class="button primary" href="#\/recovery-practice\/practice-next(?:\?from=course)?"/u.test(host.innerHTML), advances);
    if (spoken) {
      assert.match(host.innerHTML, /class="lesson-route-example"[^>]*>\s*<p class="feedback-title">Устный ответ на сверке/u);
      assert.match(host.innerHTML, /Отметка сохранена без зачёта/u);
    } else assert.match(host.innerHTML, /Ответ сохранён для разбора/u);
  }
});
