import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import test from 'node:test';
import { mountTutorHybrid } from '../public/tutor-hybrid.js';

class Control extends EventTarget {
  constructor(value = '') {
    super();
    this.value = value;
    this.checked = false;
  }
  trigger(type) { this.dispatchEvent(new Event(type, { cancelable: true })); }
  focus() {}
}

const profileId = 'synthetic-profile';
const attemptContext = 'synthetic-context';
const budget = {
  limitNano: 5e9, spentNano: 100e6, reservedNano: 0, warning: false,
  byRole: [{ role: 'explain', spentNano: 100e6, reservedNano: 0 }],
};
const config = { profileId, attemptContext, enabled: true, budget, exerciseAvailable: false, exerciseLevels: [] };
const localResponse = { source: 'local', text: 'Пример', budget };
const quoteResponse = { ...localResponse, quoteId: 'synthetic-quote', estimateNano: 1200 };

async function fixture(t, changes = {}) {
  const selectors = new Map();
  const root = {
    isConnected: true,
    innerHTML: '',
    replaceChildren() { this.innerHTML = ''; },
    querySelector(key) {
      if (!selectors.has(key)) selectors.set(key, new Control());
      return selectors.get(key);
    },
  };
  const form = root.querySelector('form');
  const local = root.querySelector('[value="local"]');
  const remote = root.querySelector('[value="remote"]');
  local.checked = true;
  const role = new Control('dialogue');
  const level = new Control('N5');
  const text = new Control();
  const consent = new Control();
  form.elements = { role, level, text, consent };
  const node = name => root.querySelector('[data-hybrid-' + name + ']');
  const requests = [];
  const responses = [];
  let refreshed = 0;
  const close = mountTutorHybrid(root, {
    profileId, attemptContext,
    async refreshSession() { refreshed++; },
    async request(path, options) {
      assert.equal(path, 'tutor/hybrid');
      assert.equal(options.cache, 'no-store');
      if (!options.method) return { ...config, ...changes };
      requests.push({ ...JSON.parse(options.body), signal: options.signal });
      return responses.length ? responses.shift()() : localResponse;
    },
  });
  t.after(close);
  await setImmediate();
  const change = (control, value) => {
    control.value = value;
    control.trigger(control === text ? 'input' : 'change');
  };
  return { root, form, node, local, remote, role, level, text, consent, requests, responses, change, close,
    get refreshed() { return refreshed; },
    enableRemote() { local.checked = false; remote.checked = true; remote.trigger('change'); },
    agree() { consent.checked = true; consent.trigger('change'); },
    async submit() { form.trigger('submit'); await setImmediate(); },
    async click(name) { node(name).trigger('click'); await setImmediate(); },
  };
}

test('локальный режим по умолчанию использует только вручную введённый текст и не просит согласия', async t => {
  const ui = await fixture(t);
  assert.equal(ui.text.value, '');
  assert.equal(ui.local.checked, true);
  assert.equal(ui.node('permission').hidden, true);
  assert.match(ui.root.innerHTML, /maxlength="500" autocomplete="off"/u);
  ui.change(ui.text, '  お茶をください。 ');
  await ui.submit();
  const [{ requestId, signal, ...body }] = ui.requests;
  assert.match(requestId, /^[0-9a-f-]{36}$/u);
  assert.equal(signal.aborted, false);
  assert.deepEqual(body, { profileId, attemptContext, role: 'dialogue', level: 'N5', text: '  お茶をください。 ',
    consent: false, action: 'ask' });
  assert.equal(ui.node('source').textContent, 'Локальный Sensei');
});

test('согласие одноразовое, сбрасывается при правках и требуется снова после ошибки сети', async t => {
  const ui = await fixture(t);
  ui.enableRemote();
  ui.change(ui.text, 'お茶をください。');
  await ui.submit();
  assert.equal(ui.requests.length, 0);
  for (const [control, value] of [[ui.text, 'お水をください。'], [ui.role, 'feedback'], [ui.level, 'N4']]) {
    ui.agree();
    ui.change(control, value);
    assert.equal(ui.consent.checked, false);
  }
  ui.agree();
  ui.responses.push(() => { throw new Error('сырой ответ поставщика'); });
  await ui.submit();
  assert.doesNotMatch(ui.node('error').textContent, /поставщика/u);
  assert.equal(ui.consent.checked, false);
  await ui.submit();
  assert.equal(ui.requests.length, 1);
  ui.agree();
  await ui.submit();
  assert.equal(ui.requests[0].requestId, ui.requests[1].requestId);
  assert.equal(ui.requests[1].consent, true);
  assert.equal(ui.consent.checked, false);
});

test('5xx и неполный ответ сохраняют ID повтора и оценку Pro', async t => {
  const ui = await fixture(t);
  ui.change(ui.text, '京都に行くつもりです。');
  ui.enableRemote();
  ui.responses.push(() => quoteResponse);
  await ui.click('quote');
  for (const fail of [
    () => { throw Object.assign(new Error(), { status: 503 }); },
    () => ({ source: 'deepseek-v4-pro', text: 'Пример без сведений о бюджете' }),
  ]) {
    ui.agree();
    ui.responses.push(fail);
    await ui.click('confirm');
    assert.equal(ui.node('confirm').hidden, false);
    assert.equal(ui.consent.checked, false);
    assert.equal(ui.node('confirm').disabled, true);
  }
  ui.agree();
  let finish;
  ui.responses.push(() => new Promise(resolve => { finish = resolve; }));
  await ui.click('confirm');
  assert.equal(ui.consent.disabled, true);
  finish({ ...localResponse, source: 'deepseek-v4-pro' });
  await setImmediate();
  const attempts = ui.requests.slice(1);
  assert.equal(new Set(attempts.map(({ requestId }) => requestId)).size, 1);
  assert.ok(attempts.every(({ quoteId }) => quoteId === 'synthetic-quote'));
  assert.equal(ui.node('source').textContent, 'DeepSeek V4 Pro');
});

test('Pro требует локальной оценки с consent:false и отдельного подтверждения', async t => {
  const ui = await fixture(t);
  ui.change(ui.text, '京都に行くつもりです。');
  ui.enableRemote();
  ui.agree();
  ui.responses.push(() => quoteResponse);
  await ui.click('quote');
  assert.equal(ui.requests[0].action, 'quote');
  assert.equal(ui.requests[0].consent, false);
  assert.equal(ui.requests[0].role, 'deep');
  assert.equal(ui.consent.checked, false);
  assert.equal(ui.node('confirm').disabled, true);
  assert.match(ui.node('estimate').textContent, /Верхняя оценка стоимости/u);
  await ui.click('confirm');
  assert.equal(ui.requests.length, 1);
  ui.agree();
  await ui.submit();
  assert.equal(ui.requests.length, 1);
  ui.responses.push(() => ({ ...localResponse, source: 'deepseek-v4-pro' }));
  await ui.click('confirm');
  assert.deepEqual(ui.requests.map(({ role, action, consent, quoteId, text }) => ({ role, action, consent, quoteId, text })), [
    { role: 'deep', action: 'quote', consent: false, quoteId: undefined, text: '京都に行くつもりです。' },
    { role: 'deep', action: 'ask', consent: true, quoteId: 'synthetic-quote', text: '京都に行くつもりです。' },
  ]);
  assert.equal(ui.node('source').textContent, 'DeepSeek V4 Pro');
  assert.equal(ui.node('confirm').hidden, true);
});

test('изменение уровня отменяет оценку, уход и отмена прерывают ожидание', async t => {
  const ui = await fixture(t);
  ui.change(ui.text, '京都に行くつもりです。');
  ui.enableRemote();
  ui.responses.push(() => quoteResponse);
  await ui.click('quote');
  ui.agree();
  ui.change(ui.level, 'N4');
  await ui.click('confirm');
  assert.equal(ui.requests.length, 1);
  for (const leave of [false, true]) {
    let finish;
    ui.responses.push(() => new Promise(resolve => { finish = resolve; }));
    await ui.click('quote');
    const request = ui.requests.at(-1);
    if (leave) ui.close();
    else await ui.click('cancel');
    assert.equal(request.signal.aborted, true);
    finish(quoteResponse);
    await setImmediate();
    assert.equal(ui.node('confirm').hidden, true);
  }
  assert.equal(ui.text.value, '');
  assert.equal(ui.root.innerHTML, '');
});

test('упражнение передаёт только фиксированную тему уровня и сохраняет черновик других ролей', async t => {
  const ui = await fixture(t, { exerciseAvailable: true, exerciseLevels: ['N4'] });
  ui.enableRemote();
  const draft = '  駅で勉強する。\n<b>Пример</b> ';
  ui.change(ui.text, draft);
  assert.equal(ui.node('preview').textContent, draft);
  assert.match(ui.node('consent-label').textContent, /проверен и обезличен/u);
  ui.agree();
  ui.change(ui.role, 'exercise');
  assert.equal(ui.consent.checked, false);
  assert.equal(ui.node('text-field').hidden, true);
  assert.equal(ui.text.disabled, true);
  assert.match(ui.node('topic').textContent, /あります и います/u);
  assert.equal(ui.node('preview').textContent, '');
  assert.equal(ui.node('quote').hidden, true);
  assert.equal(ui.node('exercise').hidden, false);
  await ui.click('quote');
  assert.equal(ui.requests.length, 0);
  await ui.submit();
  assert.equal(ui.requests[0].text, 'presence');
  assert.equal(ui.requests[0].consent, false);
  ui.change(ui.level, 'N4');
  assert.match(ui.node('topic').textContent, /Два действия с ながら/u);
  assert.equal(ui.node('exercise').hidden, true);
  assert.match(ui.node('consent-label').textContent, /только тему «Два действия с ながら»/u);
  await ui.submit();
  assert.equal(ui.requests.length, 1);
  ui.agree();
  ui.responses.push(() => ({ ...localResponse, source: 'deepseek-flash' }));
  await ui.submit();
  assert.equal(ui.requests[1].text, 'simultaneous-actions');
  assert.equal(ui.requests[1].consent, true);
  assert.match(ui.node('answer-title').textContent, /Черновик упражнения/u);
  assert.match(ui.node('source').textContent, /Без зачёта/u);
  ui.change(ui.role, 'feedback');
  assert.equal(ui.node('text-field').hidden, false);
  assert.equal(ui.text.disabled, false);
  assert.equal(ui.node('topic').hidden, true);
  assert.equal(ui.text.value, draft);
  assert.equal(ui.node('preview').textContent, draft);
  assert.equal(ui.consent.checked, false);
});

test('без ключа и при исчерпании бюджета пользователь сохраняет локальную помощь', async t => {
  const disabled = await fixture(t, { enabled: false, budget: null });
  assert.equal(disabled.node('external').hidden, true);
  assert.equal(disabled.node('budget').hidden, true);
  assert.match(disabled.node('availability').textContent, /ключ не настроен/u);

  const ui = await fixture(t, { budget: { ...budget, spentNano: 4e9, warning: true } });
  assert.match(ui.node('warning').textContent, /80%/u);
  ui.enableRemote();
  ui.change(ui.text, 'お茶をください。');
  ui.agree();
  ui.responses.push(() => ({ ...localResponse, budget: { ...budget, spentNano: 4e9, reservedNano: 1e9, warning: true } }));
  await ui.submit();
  assert.match(ui.node('warning').textContent, /лимит исчерпан/u);
  assert.equal(ui.remote.disabled, true);
  assert.equal(ui.local.checked, true);
  await ui.submit();
  assert.equal(ui.requests.at(-1).consent, false);
});

test('при stale_session черновик очищается и контекст запрашивается заново', async t => {
  const ui = await fixture(t);
  ui.enableRemote();
  ui.change(ui.text, 'お茶をください。');
  ui.agree();
  ui.responses.push(() => { throw Object.assign(new Error(), { status: 409, code: 'stale_session' }); });
  await ui.submit();
  assert.equal(ui.text.value, '');
  assert.equal(ui.consent.checked, false);
  assert.equal(ui.local.checked, true);
  assert.equal(ui.refreshed, 1);
  assert.equal(ui.node('reload').hidden, false);
});
