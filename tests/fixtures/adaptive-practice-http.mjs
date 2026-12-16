import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { progressFilename } from '../../lib/profile.mjs';
import { launch } from '../../scripts/qa-server.mjs';
import { practiceTopics } from '../../public/practice-topics.js';

const root = resolve(import.meta.dirname, '..', '..');

function forEachPractice(topics, label, scenario) {
  for (const { page: endpoint } of topics) {
    test(endpoint + ' · ' + label, t => scenario(t, endpoint));
  }
}

export function registerAdaptivePracticeHttpTests(part) {
  const midpoint = Math.floor(practiceTopics.length / 2);
  const topics = part === 1 ? practiceTopics.slice(0, midpoint) : practiceTopics.slice(midpoint);
  forEachPractice(topics, 'Сильный профиль проходит тренировку и новый контроль, два клиента дают одну запись', strongProfile);
  forEachPractice(topics, 'Профиль с подсказкой и ошибкой продолжает практику на незакрытых заданиях', assistedProfile);
  if (part === 1) test('Принятый письменный ответ виден при возобновлении разбора только в своём профиле и теме', profileIsolation);
}
const protectedSections = new Set(['final', 'delayed']);
const launchTime = '2026-12-13T04:00:00.000Z';

async function readBank(endpoint) {
  const catalogs = await Promise.all(['core', 'application', 'assessment', 'start'].map(async name =>
    JSON.parse(await readFile(join(root, 'knowledge', endpoint + '-' + name + '.json'), 'utf8'))));
  assert.ok(catalogs.every(catalog => typeof catalog.version === 'string' && Array.isArray(catalog.items)));
  const items = catalogs.flatMap(catalog => catalog.items);
  const byId = new Map(items.map(item => [item.id, item]));
  assert.equal(items.length, 117);
  assert.equal(byId.size, items.length);
  for (const section of protectedSections) assert.ok(items.some(item => item.section === section), section);
  return byId;
}

async function fixture(t, endpoint) {
  const profile = await mkdtemp(join(tmpdir(), 'nihongo-wishes-http-'));
  let server;
  t.after(async () => {
    await server?.stop();
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  async function start(instant = launchTime) {
    const port = server ? new URL(server.url).port : '0';
    await server?.stop();
    server = undefined;
    const script = `
      const RealDate = globalThis.Date;
      const now = RealDate.parse(${JSON.stringify(instant)});
      globalThis.Date = class extends RealDate {
        constructor(...args) { super(...(args.length ? args : [now])); }
        static now() { return now; }
      };
    `;
    server = await launch(root, profile, port, undefined, {
      NODE_OPTIONS: '--import=data:text/javascript,' + encodeURIComponent(script),
    });
  }
  async function request(body, path = endpoint) {
    const response = await fetch(server.url + '/api/' + path, {
      signal: AbortSignal.timeout(8000),
      ...(body === undefined ? {} : {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      }),
    });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return { status: response.status, data: await response.json() };
  }
  async function view(body) {
    const { status, data } = await request(body);
    assert.equal(status, 200, JSON.stringify(data));
    verifyView(data, endpoint);
    return data;
  }
  await start();
  return { start, request, view, profile };
}

function command(view, action, fields = {}) {
  const { profileId, attemptContext, version, revision } = view;
  return { profileId, attemptContext, version, revision, requestId: randomUUID(), action, ...fields };
}

function verifyView(data, endpoint) {
  assert.ok(typeof data.profileId === 'string' && data.profileId);
  assert.ok(typeof data.attemptContext === 'string' && data.attemptContext);
  assert.equal(data.version, endpoint + '-v1');
  assert.ok(Number.isSafeInteger(data.revision) && data.revision >= 0);
  assert.ok(['intro', 'question', 'feedback', 'summary'].includes(data.step), data.step);
  assert.ok(typeof data.title === 'string' && data.title.trim());
  assert.equal(typeof data.description, 'string');
  assert.ok(Array.isArray(data.actions) && data.actions.every(action => typeof action === 'string'));
  for (const field of ['unique', 'answered', 'independent', 'correct', 'total']) {
    assert.ok(Number.isSafeInteger(data.stats[field]) && data.stats[field] >= 0, field);
  }
  for (const field of ['passed', 'mastered']) assert.equal(typeof data.stats[field], 'boolean');
  if (data.dueAt !== undefined) assert.ok(Number.isFinite(Date.parse(data.dueAt)));
  assert.doesNotMatch(JSON.stringify(data), /"(?:answers|acceptedAnswers|answerKey|missed|focus)"\s*:/u);
  if (data.step === 'question') {
    const { id, section, skillId, kind, prompt, ja, options, audio } = data.question;
    for (const text of [id, section, skillId, prompt]) assert.ok(typeof text === 'string' && text.trim());
    assert.equal(typeof ja, 'string');
    assert.ok(['choice', 'input', 'speak'].includes(kind));
    if (kind === 'choice') assert.ok(Array.isArray(options) && options.length >= 2);
    if (audio) {
      assert.ok(typeof audio.url === 'string' && audio.url.startsWith('/'));
      assert.ok(typeof audio.label === 'string' && audio.label.trim());
    }
    assert.doesNotMatch(JSON.stringify(data), /"(?:expected|transcript|explanation|correctOption|correctIndex)"\s*:/u);
  }
}

function questionAction(bank, state) {
  const item = bank.get(state.question.id);
  assert.ok(item, 'Условие отсутствует в авторском банке — ' + state.question.id);
  assert.equal(state.question.kind, item.kind);
  assert.equal(state.question.section, item.section);
  assert.equal(state.question.skillId, item.skillId);
  if (item.kind === 'input' && protectedSections.has(item.section)) {
    const visible = state.question.prompt + '\n' + state.question.ja;
    assert.ok(item.answers.every(answer => answer.length < 6 || !visible.includes(answer)), item.id);
  }
  if (item.kind === 'speak') return command(state, 'reveal');
  assert.ok(typeof item.answers[0] === 'string' && item.answers[0]);
  return command(state, 'answer', { questionId: item.id, answer: item.answers[0] });
}

async function take(server, state, action, fields) {
  assert.ok(state.actions.includes(action), state.step + ' · ' + state.actions.join(', '));
  return server.view(command(state, action, fields));
}

function measure() {
  return { questions: new Set(), answers: 0, reveals: 0 };
}

function count(trace, state, action) {
  trace.questions.add(state.question.id);
  if (action === 'answer') trace.answers++;
  else if (action === 'reveal') trace.reveals++;
}

function assertSection(state, section) {
  if (section) {
    assert.equal(state.question.section, section, state.question.id);
    assert.ok(!state.actions.includes('help'), state.question.id);
  } else {
    assert.ok(!protectedSections.has(state.question.section), state.question.id);
  }
}

async function finish(server, bank, state, trace, section) {
  for (let transitions = 0; state.step !== 'summary'; transitions++) {
    assert.ok(transitions < bank.size * 3, 'Маршрут не вышел к итогам');
    if (state.step === 'feedback') {
      state = await take(server, state, 'next');
      continue;
    }
    assert.equal(state.step, 'question');
    assertSection(state, section);
    const input = questionAction(bank, state);
    assert.ok(state.actions.includes(input.action));
    count(trace, state, input.action);
    const before = state.stats.correct;
    state = await server.view(input);
    if (section) {
      assert.ok(['question', 'summary'].includes(state.step));
      assert.equal(state.help, undefined);
      assert.equal(state.feedback, undefined);
      if (state.step === 'question') {
        assert.equal(state.stats.correct, before);
        assert.equal(state.corrections, undefined);
      }
    } else {
      assert.equal(state.step, 'feedback');
      assert.equal(state.feedback.status, input.action === 'answer' ? 'correct' : 'self');
    }
  }
  return state;
}

function report(t, label, trace) {
  assert.ok(trace.questions.size > 0);
  assert.ok(trace.answers + trace.reveals >= trace.questions.size);
  t.diagnostic(label + ' · разных ' + trace.questions.size +
    ', отправок ответа ' + trace.answers + ', самопроверок речи ' + trace.reveals);
}

async function strongProfile(t, endpoint) {
  const bank = await readBank(endpoint);
  const server = await fixture(t, endpoint);
  const intro = await server.view();
  assert.equal(intro.step, 'intro');
  assert.equal(intro.profileId, (await server.request(undefined, 'session')).data.profileId);
  const first = await take(server, intro, 'start');
  assert.equal(first.step, 'question');
  assertSection(first);

  const protectedItem = [...bank.values()].find(item => item.section === 'final' && item.kind !== 'speak');
  assert.ok(protectedItem);
  const forged = command(first, 'answer', { questionId: protectedItem.id, answer: protectedItem.answers[0] });
  assert.equal((await server.request(forged)).status, 409);
  assert.deepEqual(await server.view(), first);

  const trace = measure();
  const input = questionAction(bank, first);
  const competing = { ...input, requestId: randomUUID() };
  const clients = [input, competing];
  const outcomes = await Promise.all(clients.map(body => server.request(body)));
  assert.deepEqual(outcomes.map(({ status }) => status).sort(), [200, 409]);
  const index = outcomes.findIndex(({ status }) => status === 200);
  const accepted = outcomes[index].data;
  verifyView(accepted, endpoint);
  count(trace, first, input.action);
  assert.equal(accepted.revision, first.revision + 1);
  assert.deepEqual(await server.view(clients[index]), accepted);
  assert.deepEqual(await server.view(), accepted);

  await server.start();
  const resumed = await server.view();
  assert.notEqual(resumed.attemptContext, accepted.attemptContext);
  assert.deepEqual(resumed, { ...accepted, attemptContext: resumed.attemptContext });
  assert.equal((await server.request(command(accepted, 'next'))).status, 409);
  assert.deepEqual(await server.view(), resumed);

  const result = await finish(server, bank, resumed, trace);
  report(t, 'Уверенное начало до первых итогов', trace);
  assert.ok(!result.actions.includes('delayed'));
  assert.equal((await server.request(command(result, 'delayed'))).status, 409);
  assert.deepEqual(await server.view(), result);

  const finalTrace = measure();
  const final = await finish(server, bank, await take(server, result, 'test'), finalTrace, 'final');
  report(t, 'Отдельный контроль', finalTrace);
  for (const id of finalTrace.questions) assert.ok(!trace.questions.has(id));
  assert.equal(final.stats.passed, true);
  assert.equal(Date.parse(final.dueAt) - Date.parse(launchTime), 72 * 60 * 60 * 1000);
  assert.ok(!final.actions.includes('delayed'));
  assert.equal((await server.request(command(final, 'delayed'))).status, 409);
  assert.deepEqual(await server.view(), final);

  await server.start(new Date(Date.parse(final.dueAt) - 1).toISOString());
  const beforeDue = await server.view();
  assert.equal(beforeDue.profileId, final.profileId);
  assert.equal(beforeDue.revision, final.revision);
  assert.equal(beforeDue.dueAt, final.dueAt);
  assert.ok(!beforeDue.actions.includes('delayed'));
  assert.equal((await server.request(command(beforeDue, 'delayed'))).status, 409);
  assert.deepEqual(await server.view(), beforeDue);

  await server.start(final.dueAt);
  const due = await server.view();
  assert.equal(due.profileId, final.profileId);
  assert.equal(due.revision, final.revision);
  const delayedTrace = measure();
  await finish(server, bank, await take(server, due, 'delayed'), delayedTrace, 'delayed');
  report(t, 'Отложенный самостоятельный контроль', delayedTrace);
  for (const id of delayedTrace.questions) {
    assert.ok(!trace.questions.has(id));
    assert.ok(!finalTrace.questions.has(id));
  }
}

async function assistedProfile(t, endpoint) {
  const bank = await readBank(endpoint);
  const server = await fixture(t, endpoint);
  const trace = measure();
  let state = await take(server, await server.view(), 'start');
  assertSection(state);
  const firstId = state.question.id;
  state = await take(server, state, 'help');
  assert.equal(state.step, 'question');
  assert.equal(state.question.id, firstId);
  assert.ok(state.help?.text && state.help.example && state.help.translation);

  const item = bank.get(firstId);
  assert.equal(item.kind, 'choice');
  const distractor = item.options.find(option => !item.answers.includes(option));
  assert.ok(distractor);
  count(trace, state, 'answer');
  state = await take(server, state, 'answer', { questionId: firstId, answer: distractor });
  assert.equal(state.step, 'feedback');
  assert.equal(state.feedback.status, 'incorrect');

  const result = await finish(server, bank, state, trace);
  report(t, 'С подсказкой и ошибкой до первых итогов', trace);
  assert.ok(trace.answers > 1, 'После ошибки нужен ещё хотя бы один оцениваемый ответ');
  assert.ok(result.stats.correct > 0);
  assert.ok(result.stats.independent < result.stats.answered);

  const continued = measure();
  await finish(server, bank, await take(server, result, 'more'), continued);
  report(t, 'Дополнительная практика', continued);
}

async function profileIsolation(t) {
  const endpoint = 'wishes';
  const server = await fixture(t, endpoint);
  const bank = await readBank(endpoint);
  let state = await take(server, await server.view(), 'start');
  while (state.step === 'question' && state.question.kind !== 'input') {
    state = await take(server, await take(server, state, 'skip'), 'next');
  }
  assert.equal(state.question.kind, 'input');
  const entered = '　' + bank.get(state.question.id).answers[0] + '\n';
  const submission = command(state, 'answer', { questionId: state.question.id, answer: entered });
  const accepted = await server.view(submission);
  assert.equal(accepted.feedback.status, 'correct');
  assert.equal(accepted.feedback.entered, entered);
  assert.deepEqual(await server.view(submission), accepted);
  const competing = { ...submission, requestId: randomUUID(), answer: '合成テストの別の入力' };
  assert.equal((await server.request(competing)).status, 409);
  assert.deepEqual(await server.view(), accepted);

  const scopedState = () => {
    using database = new DatabaseSync(join(server.profile, progressFilename), { readOnly: true });
    const row = database.prepare('SELECT state_json AS state FROM wishes_state WHERE lesson_key = ?')
      .get('n5-wishes-and-purpose');
    const receipts = database.prepare('SELECT * FROM wishes_receipts').all();
    assert.ok(!JSON.stringify(receipts).includes(JSON.stringify(entered)));
    return JSON.parse(row.state);
  };
  assert.equal(scopedState().feedback.entered, entered);
  assert.equal((await server.request(undefined, 'requests')).data.step, 'intro');
  assert.ok(!JSON.stringify((await server.request(undefined, 'progress/export')).data).includes(JSON.stringify(entered)));

  await server.start();
  const resumed = await server.view();
  assert.notEqual(resumed.attemptContext, accepted.attemptContext);
  assert.deepEqual(resumed, { ...accepted, attemptContext: resumed.attemptContext });
  const other = await fixture(t, endpoint);
  const otherView = await other.view();
  assert.notEqual(otherView.profileId, resumed.profileId);
  assert.equal(otherView.step, 'intro');
  assert.equal(otherView.feedback, undefined);
  assert.equal((await other.request({ ...submission, attemptContext: otherView.attemptContext })).data.code, 'profile_changed');

  const next = await take(server, resumed, 'next');
  assert.equal(next.feedback, undefined);
  assert.ok(!JSON.stringify(scopedState()).includes(JSON.stringify(entered)));
}
