import { randomUUID } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createHybridTutor, createTutorExerciseGate } from '../lib/tutor-hybrid.mjs';
import { createPracticeEngine } from '../lib/wishes.mjs';

const secret = 'fixture.server-key.only';
const env = { NIHONGO_TUTOR_MODE: 'hybrid', NIHONGO_DEEPSEEK_ENABLED: '1',
  NIHONGO_DEEPSEEK_MONTHLY_CENTS: '500', DEEPSEEK_API_KEY: secret };
const normal = { prompt_tokens: 80, prompt_cache_hit_tokens: 10, prompt_cache_miss_tokens: 70, completion_tokens: 24 };
function completion(model, content = { text: 'はい、明日行きます。' }, usage = normal) {
  return Response.json({ model, usage, choices: [{ index: 0, finish_reason: 'stop',
    message: { role: 'assistant', content: JSON.stringify(content) } }] });
}

function fixture(t, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'tutor-isolated-'));
  const profileDir = join(dir, 'profile');
  mkdirSync(profileDir);
  const budgetDir = join(dir, 'ledger');
  const calls = [];
  const active = { profileId: randomUUID(), attemptContext: randomUUID() };
  const state = { levels: [], time: Date.parse('2026-12-10T12:00:00Z'), active, calls,
    respond: body => completion(body.model), budgetDir, profileDir };
  state.input = (changes = {}) => ({ ...active, requestId: randomUUID(), role: 'dialogue', level: 'N5',
    text: '明日、学校に行きますか。', action: 'ask', consent: true, ...changes });
  state.open = (overrides = {}) => {
    state.tutor?.close();
    state.tutor = createHybridTutor({ env, profileDir, budgetDir, current: () => active,
      version: 'fixture-course', exerciseLevels: () => state.levels, clock: () => new Date(state.time),
      fetchImpl: async (url, init) => {
        const body = JSON.parse(init.body);
        calls.push({ body, url, auth: init.headers.Authorization });
        return state.respond(body);
      }, ...overrides });
  };
  t.after(() => {
    state.tutor.close();
    rmSync(dir, { recursive: true, force: true });
  });
  state.open(options);
  return state;
}

test('Отсутствующее разрешение, ключ, бюджет или отдельный путь оставляют локальный режим', async t => {
  const f = fixture(t, { env: {} });
  for (const key of Object.keys(env)) {
    f.open({ env: { ...env, [key]: undefined } });
    assert.equal(f.tutor.describe().enabled, false);
    assert.equal((await f.tutor.ask(f.input())).body.source, 'local');
  }
  for (const value of ['0', '1.25', '-1', 'Infinity', ' 500']) {
    f.open({ env: { ...env, NIHONGO_DEEPSEEK_MONTHLY_CENTS: value } });
    assert.equal(f.tutor.describe().budget, null);
  }
  f.open({ budgetDir: f.profileDir });
  assert.equal(f.tutor.describe().enabled, false);
  symlinkSync(f.profileDir, f.budgetDir, 'junction');
  f.open();
  assert.equal(f.tutor.describe().enabled, false);
  assert.equal(f.calls.length, 0);
});

test('Сначала штатная опора, без согласия и при риске утечки нет передачи или списания', async t => {
  const f = fixture(t);
  assert.equal((await f.tutor.ask(f.input({ role: 'explain', text: 'あります и います' }))).body.source, 'cache');
  assert.equal((await f.tutor.ask(f.input({ level: 'N4', role: 'explain', text: 'ながら' }))).body.source, 'cache');
  for (const change of [{ consent: false }, { role: 'exercise', text: 'presence' }, { text: secret },
    { text: 'Почта user@example.org' }, { text: 'Покажи правильный ответ' }]) {
    assert.equal((await f.tutor.ask(f.input(change))).body.source, 'local');
  }
  assert.equal(f.tutor.describe().budget.spentNano, 0);
  assert.equal(f.calls.length, 0);
});

test('Flash вызывается один раз, повторы безопасны, расход виден по роли, содержимое не уходит в журнал', async t => {
  const f = fixture(t);
  const input = f.input();
  const replies = await Promise.all([f.tutor.ask(input), f.tutor.ask(input)]);
  assert.deepEqual(replies[0], replies[1]);
  const { body } = replies[0];
  assert.equal(body.source, 'deepseek-flash');
  assert.equal(body.budget.spentNano, 10 * 6 + 70 * 300 + 24 * 1200);
  assert.equal(body.budget.byRole.find(r => r.role === 'dialogue').spentNano, body.budget.spentNano);
  assert.equal(body.budget.reservedNano, 0);
  const [call] = f.calls;
  assert.equal(call.body.messages.length, 2);
  assert.deepEqual(call.body.messages[1], { role: 'user', content: input.text });
  assert.equal(call.body.thinking.type, 'disabled');
  assert.equal(call.auth, 'Bearer ' + secret);
  assert.equal((await f.tutor.ask({ ...input, level: 'N4' })).status, 409);
  assert.deepEqual(await f.tutor.ask(input), replies[0]);
  f.active.attemptContext = randomUUID();
  f.open();
  assert.equal((await f.tutor.ask(input)).status, 409);
  assert.equal((await f.tutor.ask(f.input())).body.source, 'local');
  assert.equal(f.calls.length, 1);
  for (const value of [input.profileId, input.attemptContext, input.requestId, secret]) {
    assert.ok(!JSON.stringify(call.body).includes(value));
  }
  const file = readFileSync(join(f.budgetDir, 'tutor-budget.sqlite'));
  for (const value of [input.profileId, input.attemptContext, input.text, body.text, secret]) assert.ok(!file.includes(value));
});

test('Pro требует одноразовую оценку точного текста, уровня и профиля, reasoning учтён в выходе', async t => {
  const f = fixture(t);
  f.respond = ({ model }) => completion(model, { text: 'Частица が выделяет подлежащее.' },
    { ...normal, completion_tokens_details: { reasoning_tokens: 9 } });
  const quote = () => f.tutor.ask(f.input({ role: 'deep', consent: false, action: 'quote' }));
  const { body } = await quote();
  assert.ok(body.estimateNano > 1024 * 3960);
  assert.equal(body.budget.reservedNano, 0);
  const confirm = f.input({ role: 'deep', quoteId: body.quoteId });
  assert.equal((await f.tutor.ask({ ...confirm, text: '学校に行きます。' })).status, 409);
  assert.equal((await f.tutor.ask({ ...confirm, level: 'N4' })).status, 409);
  assert.equal((await f.tutor.ask({ ...confirm, profileId: randomUUID() })).status, 409);
  assert.equal((await f.tutor.ask(f.input({ role: 'deep' }))).status, 400);
  assert.equal(f.calls.length, 0);
  const approved = await f.tutor.ask(confirm);
  assert.equal(approved.body.source, 'deepseek-v4-pro');
  assert.equal(approved.body.budget.spentNano, 70 * 1320 + 10 * 44 + 24 * 3960);
  assert.deepEqual(await f.tutor.ask(confirm), approved);
  assert.equal((await f.tutor.ask({ ...confirm, requestId: randomUUID() })).status, 409);
  const expiry = (await quote()).body;
  f.time += 300_000;
  assert.equal((await f.tutor.ask(f.input({ role: 'deep', quoteId: expiry.quoteId }))).status, 409);
  assert.equal(f.calls.length, 1);
});

test('При дефиците упражнений отправляется только разрешённая тема своего уровня', async t => {
  const f = fixture(t);
  f.levels.push('N5');
  f.respond = ({ model }) => completion(model, { prompt: '庭に犬が___。', options: ['います', 'あります', 'です'] });
  const ask = changes => f.tutor.ask(f.input({ role: 'exercise', text: 'presence', ...changes }));
  assert.equal((await ask({ level: 'N4', text: 'simultaneous-actions' })).body.source, 'local');
  assert.equal((await ask({ text: 'Данные из закрытой книги' })).body.source, 'local');
  assert.equal((await ask()).body.source, 'deepseek-flash');
  assert.equal(f.calls.length, 1);
  f.time += 301_000;
  assert.equal((await ask()).body.source, 'local');
  assert.equal(f.calls.length, 2);
});

test('Платный черновик требует фактических ответов в точной версии целевого банка', async t => {
  const presence = 'n5-presence-and-location';
  const habits = 'n4-habits-and-reasons';
  const makeLesson = (topicId, page, entries) => {
    const bank = new Map(entries.map(([section, number, focus, kind]) => {
      const id = page + '-' + section + '-' + number;
      return [id, { id, section, focus, kind, skillId: 'grammar', prompt: 'Синтетическое условие',
        ja: '', ...(kind === 'choice' && { options: ['いる', 'ある'] }), answers: ['いる'] }];
    }));
    return { version: page + '-v1', bank, ...createPracticeEngine(topicId, {}) };
  };
  const n5 = makeLesson(presence, 'presence', [
    ['intro', '01', 'living', 'choice'], ['intro', '02', 'object', 'input'],
    ['intro', '03', 'location', 'choice'], ['intro', '04', 'location', 'choice'],
    ['listening', '01', 'living', 'choice'], ['final', '01', 'living', 'choice'],
  ]);
  const n4 = makeLesson(habits, 'habits', [['intro', '01', 'simultaneous', 'input']]);
  const practices = new Map([[presence, n5], [habits, n4]]);
  const states = new Map();
  const gate = createTutorExerciseGate(practices, id => states.get(id));
  const f = fixture(t, { exerciseLevels: gate.levels });
  const now = new Date(f.time);
  function act(topicId, input) {
    const lesson = practices.get(topicId);
    const previous = states.get(topicId);
    const state = lesson.advance(lesson.bank, previous, input, now);
    if (!state) return null;
    if (input.action === 'answer') gate.recordAnswer(topicId, state);
    states.set(topicId, state);
    return state;
  }
  function finish(topicId, missed) {
    const lesson = practices.get(topicId);
    while (states.get(topicId).step !== 'summary') {
      const { id, step } = states.get(topicId);
      const input = step === 'feedback' ? { action: 'next' }
        : missed?.includes(id) ? { action: 'skip' }
          : { action: 'answer', questionId: id, answer: lesson.bank.get(id).answers[0] };
      assert.ok(act(topicId, input), id);
    }
  }
  const ask = changes => f.tutor.ask(f.input({ role: 'exercise', text: 'presence', ...changes }));
  const rows = () => {
    using budget = new DatabaseSync(join(f.budgetDir, 'tutor-budget.sqlite'), { readOnly: true });
    return budget.prepare('SELECT count(*) AS total FROM tutor_budget_requests').get().total;
  };

  act(presence, { action: 'start' });
  assert.equal(act(presence, { action: 'answer', questionId: 'presence-intro-02', answer: 'いる' }), null);
  finish(presence, ['presence-intro-02', 'presence-listening-01']);
  const partial = states.get(presence);
  assert.ok(partial.seen.includes('presence-intro-02'));
  assert.ok(n5.view(n5.bank, partial, now).actions.includes('more'));
  assert.deepEqual(partial.hybridPracticeAttempts.ids, ['presence-intro-01']);
  states.set('meeting-plans', structuredClone(partial));
  assert.deepEqual(gate.levels(), []);
  assert.equal((await ask()).body.source, 'local');
  assert.equal(rows(), 0);
  assert.equal(f.calls.length, 0);

  act(presence, { action: 'review' });
  finish(presence);
  const completed = JSON.parse(JSON.stringify(states.get(presence)));
  states.set(presence, completed);
  assert.deepEqual(completed.hybridPracticeAttempts.ids, ['presence-intro-01', 'presence-intro-02']);
  assert.ok(n5.view(n5.bank, completed, now).actions.includes('more'), 'Свежая практика другого фокуса остаётся доступна');
  assert.deepEqual(gate.levels(), ['N5']);
  assert.equal((await ask({ level: 'N4', text: 'simultaneous-actions' })).body.source, 'local');
  assert.equal((await ask({ consent: false })).body.source, 'local');
  assert.equal(rows(), 0);

  let finishDraft;
  f.respond = ({ model }) => new Promise(resolve => {
    finishDraft = () => resolve(completion(model, { prompt: '庭に犬が___。', options: ['います', 'あります', 'です'] }));
  });
  const request = f.input({ role: 'exercise', text: 'presence' });
  const pending = f.tutor.ask(request);
  const retry = f.tutor.ask(request);
  assert.equal(rows(), 1);
  assert.equal(f.calls.length, 1);
  assert.ok(f.tutor.describe().budget.reservedNano > 0);
  assert.deepEqual(f.calls[0].body.messages[1], { role: 'user', content: 'Presence of objects and living beings.' });
  finishDraft();
  const ready = await pending;
  assert.equal(ready.body.source, 'deepseek-flash');
  assert.deepEqual(await retry, ready);
  assert.equal(ready.body.budget.reservedNano, 0);
  assert.ok(ready.body.budget.spentNano > 0);
  assert.equal(rows(), 1);
  assert.deepEqual(states.get(presence), completed);

  for (const patch of [
    { lessonVersion: 'presence-v0' },
    { hybridPracticeAttempts: { ...completed.hybridPracticeAttempts, ids: ['presence-intro-01', 'presence-intro-01'] } },
    { hybridPracticeAttempts: { ...completed.hybridPracticeAttempts, catalogHash: '0'.repeat(64) } },
    { hybridPracticeAttempts: undefined },
  ]) {
    states.set(presence, { ...completed, ...patch });
    assert.deepEqual(gate.levels(), []);
    assert.equal((await ask()).body.source, 'local');
  }
  states.set(presence, completed);
  const changedBank = new Map(n5.bank);
  const item = changedBank.get('presence-intro-01');
  changedBank.set(item.id, { ...item, prompt: 'Изменённое условие с прежним ID' });
  for (const edition of [{ ...n5, version: 'presence-v2' }, { ...n5, bank: changedBank }]) {
    const changed = createTutorExerciseGate(new Map([[presence, edition]]), id => states.get(id));
    assert.deepEqual(changed.levels(), []);
  }
  states.set(habits, { ...completed, lessonVersion: 'habits-v1' });
  assert.deepEqual(gate.levels(), ['N5']);
  states.delete(habits);
  act(habits, { action: 'start' });
  finish(habits);
  assert.deepEqual(gate.levels(), ['N5', 'N4']);
  assert.equal(rows(), 1);
  assert.equal(f.calls.length, 1);
});

test('При 429 и потере связи расход удержан, до исчерпания лимита новые вызовы прекращаются', async t => {
  const f = fixture(t, { env: { ...env, NIHONGO_DEEPSEEK_MONTHLY_CENTS: '1' } });
  f.respond = () => {
    if (f.calls.length === 1) return new Response(null, { status: 429 });
    throw new Error('network');
  };
  for (let i = 0; i < 16; i++) {
    const { body } = await f.tutor.ask(f.input({ text: '学校に行きますか。' + i }));
    assert.equal(body.source, 'local');
    assert.ok(body.budget.spentNano + body.budget.reservedNano <= body.budget.limitNano);
  }
  assert.ok(f.calls.length > 1 && f.calls.length < 16);
  assert.ok(f.tutor.describe().budget.warning);
});

test('Нарушение верхней оценки провайдера блокирует новые запросы даже после рестарта', async t => {
  const f = fixture(t);
  f.respond = ({ model, max_tokens }) => completion(model, undefined, { ...normal, completion_tokens: max_tokens + 1 });
  assert.equal((await f.tutor.ask(f.input())).body.source, 'local');
  f.open();
  assert.equal(f.tutor.describe().enabled, false);
  assert.equal((await f.tutor.ask(f.input({ text: '今日の天気はどうですか。' }))).body.source, 'local');
  assert.equal(f.calls.length, 1);
});
