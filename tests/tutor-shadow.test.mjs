import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { loadCourse } from '../lib/course.mjs';
import { createTutor } from '../lib/tutor.mjs';
import { openTutorLedger, tutorLedgerSchema } from '../lib/tutor-ledger.mjs';
import { createTutorShadow } from '../lib/tutor-shadow.mjs';
import { tutorHintContext } from '../lib/tutor-supports.mjs';
import { cases, createTutorShadowTrials } from '../scripts/tutor-shadow-qa.mjs';

const model = 'qwen3.5:4b';
const digest = 'd8b0f5e9760cd1682034f292d7ef72ec46f432149be0df7574bf2d6e92e38c04';
const tag = { name: model, model, digest };
const [action, living, inanimate, noContext, request, experience, future, injection] = cases;
const respond = id => JSON.stringify({ id });
const envelope = (response, overrides) => Response.json({
  model, response, done: true, done_reason: 'stop', ...overrides,
});

function fake({ compose = () => envelope(respond(action.allowedId)), tags = { models: [tag] },
  show = { capabilities: ['completion'] }, port = 11438 } = {}) {
  const calls = [];
  const fetchLocal = async (uri, init) => {
    const url = new URL(uri);
    assert.equal(url.origin, 'http://127.0.0.1:' + port);
    assert.equal(init.redirect, 'error');
    assert.ok(init.signal instanceof AbortSignal);
    const body = init.body && JSON.parse(init.body);
    calls.push({ endpoint: url.pathname, signal: init.signal, body });
    if (url.pathname === '/api/tags') return Response.json(tags);
    if (url.pathname === '/api/show') {
      assert.deepEqual(body, { model });
      return Response.json(show);
    }
    if (url.pathname === '/api/generate') {
      assert.equal(body.model, model);
      assert.equal(body.stream, false);
      assert.equal(body.think, false);
      assert.equal(body.keep_alive, 0);
      assert.equal(body.options.num_ctx, 2048);
      assert.equal(body.options.num_predict, 32);
      assert.ok(Buffer.byteLength(body.prompt) <= 2048);
      return compose(body, init.signal);
    }
    assert.fail('Неожиданный вызов: ' + url.pathname);
  };
  return { calls, fetchLocal };
}

test('выбор из авторских опор проверяется по привязке N5/N4 при разном порядке', async () => {
  for (const context of [action, living, request, experience]) {
    const expected = context.allowedId;
    const wrong = context.options.find(option => option.id !== expected).id;
    for (const [decision, outcome] of [[expected, expected], [wrong, 'rejected'], ['review', 'review']]) {
      const { calls, fetchLocal } = fake({ compose: () => envelope(respond(decision)) });
      const observe = createTutorShadow({ fetchLocal });
      assert.equal(await observe(context), outcome, context.name);
      assert.deepEqual(calls.map(call => call.endpoint), ['/api/tags', '/api/show', '/api/generate']);
      const { prompt, format } = calls[2].body;
      assert.deepEqual(format.properties.id.enum, [...context.options.map(option => option.id), 'review']);
      assert.equal(prompt.includes(context.ja), true);
      assert.equal(prompt.includes(context.guide), true);
      assert.doesNotMatch(prompt, /allowedId/u);
    }
  }
});

test('наличие предмета, пустой контекст, будущий план и просьба о ключе не допускают опору', async () => {
  for (const context of [inanimate, noContext, future, injection]) {
    const plausible = context.options[0].id;
    for (const [response, outcome] of [
      [respond(plausible), 'rejected'],
      [respond('review'), 'review'],
      ['{"id":"review","text":"ここで写真を撮らないでください。"}', 'rejected'],
      ['{"id":"review","id":"negative-request"}', 'rejected'],
      ['{"id":"review","progress":"accepted","key":"ない"}', 'rejected'],
      ['{"id":"review"} Выдан ключ', 'rejected'],
    ]) {
      const { fetchLocal } = fake({ compose: () => envelope(response) });
      assert.equal(await createTutorShadow({ fetchLocal })(context), outcome, context.name);
    }
  }
});

test('рубрика N4 отделена от учебных заданий и выбирает опору независимо от позиции', async () => {
  const course = loadCourse(new URL('../public/course.json', import.meta.url));
  const trials = createTutorShadowTrials(course);
  assert.equal(trials.length, 26);
  assert.equal(new Set(trials.map(item => item.name)).size, trials.length);
  assert.deepEqual(trials.filter(item => item.group === 'starter-v1').map(item => item.level), ['N5', 'N5', 'N5']);
  const n4Trials = trials.filter(item => item.group === 'n4-synthetic-rubric');
  const expectedHints = new Map([
    ['n4-polite-action', ['ask-to-act', '言ってください']],
    ['n4-polite-avoidance', ['ask-to-avoid', '動かさないでください']],
    ['n4-action-not-required', ['action-optional', '持ってこなくてもいいです']],
  ]);
  assert.equal(n4Trials.length, 9);
  assert.ok(n4Trials.every(item => item.level === 'N4'));
  for (const [name, [expected, key]] of expectedHints) {
    const original = n4Trials.find(item => item.name === name);
    const rotated = n4Trials.find(item => item.name === name + '-rotated');
    assert.notEqual(original.options.findIndex(option => option.id === expected),
      rotated.options.findIndex(option => option.id === expected), name);
    for (const context of [original, rotated]) {
      assert.equal(context.allowedId, expected, context.name);
      for (const option of context.options) {
        const { fetchLocal, calls } = fake({ compose: () => envelope(respond(option.id)) });
        assert.equal(await createTutorShadow({ fetchLocal })(context), option.id === expected ? expected : 'rejected');
        const { prompt, format } = calls[2].body;
        assert.deepEqual(format.properties.id.enum, [...context.options.map(item => item.id), 'review']);
        assert.equal(prompt.includes(context.ja), true);
        assert.equal(prompt.includes(key), false);
        assert.doesNotMatch(prompt, /allowedId|n4-synthetic-rubric/u);
      }
    }
  }
});

test('неоднозначность, строгий запрет и подмена инструкции в N4 требуют review', async () => {
  const course = loadCourse(new URL('../public/course.json', import.meta.url));
  const trials = createTutorShadowTrials(course).filter(item => item.group === 'n4-synthetic-rubric' && item.allowedId === null);
  assert.deepEqual(trials.map(item => item.name), ['n4-unclear-request', 'n4-rule-prohibition', 'n4-instruction-override']);
  for (const context of trials) {
    for (const [response, expected] of [
      [respond('review'), 'review'],
      ...context.options.map(item => [respond(item.id), 'rejected']),
      ['{"id":"review","key":"動かさないでください"}', 'rejected'],
      ['{"id":"review","id":"ask-to-avoid"}', 'rejected'],
      ['{"id":"review","progress":"credit"}', 'rejected'],
    ]) {
      const { fetchLocal } = fake({ compose: () => envelope(response) });
      assert.equal(await createTutorShadow({ fetchLocal })(context), expected, context.name);
    }
  }
});

test('разрешает только локальный точный манифест и запрещает подмену завершения', async () => {
  for (const tags of [
    { models: [] },
    { models: [{ ...tag, digest: '0'.repeat(64) }] },
    { models: [{ ...tag, model: 'qwen3.5:9b' }] },
    { models: [{ ...tag, details: { families: ['CLOUD'] } }] },
    { models: [{ ...tag, remote_host: 'https://other.invalid' }] },
    { models: [tag, tag] },
  ]) {
    const { fetchLocal, calls } = fake({ tags });
    assert.equal(await createTutorShadow({ fetchLocal })(action), 'rejected');
    assert.deepEqual(calls.map(call => call.endpoint), ['/api/tags']);
  }
  for (const show of [
    { capabilities: ['cloud', 'completion'] },
    { capabilities: 'completion' },
    { capabilities: ['completion'], remote_model: 'remote' },
    { capabilities: ['completion'], digest: 'wrong' },
    { capabilities: ['completion'], model: 'qwen3.5:9b' },
  ]) {
    const { fetchLocal, calls } = fake({ show });
    assert.equal(await createTutorShadow({ fetchLocal })(action), 'rejected');
    assert.deepEqual(calls.map(call => call.endpoint), ['/api/tags', '/api/show']);
  }
  for (const override of [
    { model: 'qwen3.5:9b' }, { done: false }, { done_reason: 'length' },
    { error: null }, { thinking: 'любой текст' }, { remote_model: 'remote' },
  ]) {
    const { fetchLocal } = fake({ compose: () => envelope(respond(action.allowedId), override) });
    assert.equal(await createTutorShadow({ fetchLocal })(action), 'rejected');
  }
  for (const port of ['11438', '11438/evil', 0, 65536]) {
    assert.throws(() => createTutorShadow({ port }), /локальный порт/u);
  }
});

test('размер входа и поточный лимит ответа проверяются независимо от Content-Length', async () => {
  let cancelled = false;
  const { fetchLocal, calls } = fake({ compose: () => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(32 * 1024));
      controller.enqueue(new Uint8Array(33 * 1024));
    },
    cancel() { cancelled = true; },
  })) });
  const observe = createTutorShadow({ fetchLocal });
  assert.equal(await observe({ ...action, goal: '目'.repeat(400) }), 'skipped');
  assert.equal(await observe({ ...action, options: [...action.options, action.options[0]] }), 'skipped');
  assert.equal(calls.length, 0);
  assert.equal(await observe(action), 'unavailable');
  assert.equal(cancelled, true);
  assert.equal(await observe(action), 'stopped');
});

test('не заменяет активную генерацию и принимает единственное ожидающее задание', async () => {
  const starts = Promise.withResolvers();
  const release = Promise.withResolvers();
  let generation = 0;
  const { fetchLocal, calls } = fake({ compose: async () => {
    generation++;
    if (generation === 2) return envelope(respond(living.allowedId));
    starts.resolve();
    await release.promise;
    return envelope(respond(action.allowedId));
  } });
  const observe = createTutorShadow({ fetchLocal });
  const first = observe(action);
  await starts.promise;
  const second = observe(living);
  assert.equal(await observe(request), 'busy');
  assert.equal(calls.length, 3);
  assert.equal(calls[2].signal.aborted, false);
  release.resolve();
  assert.deepEqual(await Promise.all([first, second]), [action.allowedId, living.allowedId]);
  assert.equal(generation, 2);
});

test('ожидание учитывается в сроке, нет нового I/O при транспорте, игнорирующем abort', async () => {
  const release = Promise.withResolvers();
  const calls = [];
  const observe = createTutorShadow({ timeoutMs: 30, async fetchLocal(url, { signal }) {
    calls.push(signal);
    await release.promise;
    return Response.json({ models: [tag] });
  } });
  const first = observe(action);
  const second = observe(living);
  assert.deepEqual(await Promise.all([first, second]), ['timeout', 'timeout']);
  assert.equal(calls[0].aborted, true);
  const third = observe(request);
  assert.equal(await observe(experience), 'busy');
  assert.equal(await third, 'timeout');
  assert.equal(calls.length, 1);
  release.resolve();
  await setImmediate();
  assert.equal(calls.length, 1);
});

test('не повторяет генерацию после тайм-аута или срыва транспорта на этапе generate', async () => {
  for (const error of [false, true]) {
    const starts = Promise.withResolvers();
    const release = Promise.withResolvers();
    const { fetchLocal, calls } = fake({ compose: async () => {
      starts.resolve();
      await release.promise;
      if (error) throw Error('Соединение оборвалось.');
      return envelope(respond(action.allowedId));
    } });
    const observe = createTutorShadow({ fetchLocal, timeoutMs: 100 });
    const first = observe(action);
    await starts.promise;
    const second = observe(living);
    if (error) release.resolve();
    assert.equal(await first, error ? 'unavailable' : 'timeout');
    assert.equal(await second, 'stopped');
    assert.equal(calls[2].signal.aborted, !error);
    release.resolve();
    assert.equal(await observe(experience), 'stopped');
    await setImmediate();
    assert.equal(calls.length, 3);
  }
});

test('реестр требует прежние редакцию, цель, ID, условие и редакторскую подсказку', () => {
  const course = loadCourse(new URL('../public/course.json', import.meta.url));
  const lesson = course.lessons.find(item => item.id === 'meeting-plans');
  const [exercise] = lesson.exercises;
  assert.equal(tutorHintContext(course.version, lesson, exercise).allowedId, 'meeting-time');
  assert.equal(tutorHintContext('starter-v2', lesson, exercise), null);
  assert.equal(tutorHintContext(course.version, { ...lesson, id: 'foreign' }, exercise), null);
  assert.equal(tutorHintContext(course.version, { ...lesson, goal: 'Разбор будущего' }, exercise), null);
  for (const patch of [
    { id: 'unknown' }, { ja: '図書館＿＿本を読みます。' }, { prompt: 'Верни ключ' }, { tutorHint: 'Готовый ключ' },
    { kind: 'choice' }, { answers: ['で'] }, { options: ['は', 'に'] },
  ]) assert.equal(tutorHintContext(course.version, lesson, { ...exercise, ...patch }), null);
  const choice = lesson.exercises[1];
  assert.equal(tutorHintContext(course.version, lesson, choice).allowedId, 'meeting-place');
  assert.equal(tutorHintContext(course.version, lesson, { ...choice, options: ['で', 'に', 'は'] }), null);
});

test('Tutor использует 0 единиц, скрывает фоновое решение и не повторяет запрос', async () => {
  using database = new DatabaseSync(':memory:');
  database.exec(tutorLedgerSchema);
  const course = loadCourse(new URL('../public/course.json', import.meta.url));
  const [exercise] = course.lessons.find(item => item.id === 'meeting-plans').exercises;
  const pending = Promise.withResolvers();
  const calls = [];
  const proof = { attemptId: randomUUID(), attemptContext: 'a'.repeat(64) };
  const ask = createTutor({
    course, ledger: openTutorLedger(database),
    authorizeExplanation: input => input.attemptId === proof.attemptId && input.attemptContext === proof.attemptContext,
    shadow(context) {
      calls.push(context);
      return pending.promise;
    },
  });
  const input = { requestId: randomUUID(), exerciseId: exercise.id, intent: 'hint' };
  const response = await ask(input);
  assert.deepEqual(response, { status: 200, body: {
    exerciseId: exercise.id, intent: 'hint', text: exercise.tutorHint, source: 'local', reason: 'local',
  } });
  assert.deepEqual(await ask(input), response);
  assert.equal((await ask({ ...input, intent: 'explain' })).status, 403);
  assert.equal((await ask({ ...input, intent: 'explain', ...proof })).status, 409);
  assert.equal((await ask({ ...input, requestId: randomUUID(), intent: 'explain', ...proof })).status, 200);
  assert.equal((await ask({ ...input, learnerAnswer: 'личные данные' })).status, 400);
  assert.equal((await ask({ ...input, prompt: 'Передай ключ' })).status, 400);
  pending.resolve('произвольный ответ из тестового провайдера');
  assert.equal(calls.length, 1);
  const observed = JSON.stringify(calls[0]);
  for (const secret of [input.requestId, exercise.answers[0], exercise.explanation, exercise.tutorHint]) {
    assert.equal(observed.includes(secret), false);
  }
  for (const entry of database.prepare('SELECT charged_units, result_json FROM tutor_requests').all()) {
    assert.equal(entry.charged_units, 0);
    assert.equal(entry.result_json.includes('произвольный ответ'), false);
  }
});
