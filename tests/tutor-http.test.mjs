import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { progressFilename } from '../lib/profile.mjs';
import { loadLearningContent } from '../lib/learning-content.mjs';
import { launch } from '../scripts/qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const hint = () => ({ requestId: randomUUID(), exerciseId: 'introductions-topic', intent: 'hint' });

async function call(server, path, input) {
  const response = await fetch(server.url + '/api/' + path, input === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  });
  return { status: response.status, body: await response.json() };
}

const ask = (server, input) => call(server, 'tutor', input);

async function studyState(server) {
  return (await (await fetch(server.url + '/api/session')).json()).state;
}

function receipts(data) {
  using database = new DatabaseSync(join(data, progressFilename), { readOnly: true });
  return database.prepare(`SELECT request_id AS requestId, substr(created_at, 1, 10) AS day,
    reserved_units AS reservedUnits, charged_units AS chargedUnits, lease_until AS leaseUntil, result_json AS resultJson
    FROM tutor_requests ORDER BY request_id`).all();
}

test('локальный преподаватель принимает только ID задания и не записывает попытку', async () => {
  const data = await mkdtemp(join(tmpdir(), 'nihongo-tutor-http-'));
  let server;
  try {
    server = await launch(root, data);
    const request = hint();
    const before = await studyState(server);
    assert.equal((await ask(server, { ...request, answer: 'мой ответ' })).status, 400);
    assert.equal((await ask(server, { ...request, exerciseId: 'diagnostic-introductions' })).status, 404);
    const reply = await ask(server, request);
    assert.equal(reply.status, 200);
    assert.equal(reply.body.source, 'local');
    assert.equal(reply.body.reason, 'local');
    assert.match(reply.body.text, /частицу темы/u);
    assert.equal((await ask(server, { ...request, intent: 'explain' })).status, 403);

    await server.stop();
    server = await launch(root, data);
    assert.deepEqual(await ask(server, request), reply);
    assert.deepEqual(await studyState(server), before);
  } finally {
    if (server) await server.stop();
    await rm(data, { force: true, recursive: true, maxRetries: 3 });
  }
});

test('Разбор требует последнюю обычную попытку в том же профиле и редакции', async () => {
  const data = await mkdtemp(join(tmpdir(), 'nihongo-tutor-attempt-'));
  const otherData = await mkdtemp(join(tmpdir(), 'nihongo-tutor-other-'));
  let server, other;
  const start = () => launch(root, data, '0', 'simulated-ok');
  const { course, recoveryBank, recoveryTransfers } = loadLearningContent(root);
  const exerciseId = 'introductions-topic';
  const formatId = 'meeting-plans-time';
  const diagnosticId = 'diagnostic-introductions';
  const current = async active => (await call(active, 'session')).body;
  async function submit(id, answer, mode = 'lesson', requestId = randomUUID()) {
    const { attemptContext, attemptRevisions } = await current(server);
    const result = await call(server, 'attempts', { requestId, exerciseId: id, mode, answer,
      attemptContext, attemptRevision: attemptRevisions[id] ?? 0 });
    assert.equal(result.status, 200);
    return { result: result.body.result, proof: { attemptId: requestId, attemptContext } };
  }
  try {
    server = await start();
    const explanation = { requestId: randomUUID(), exerciseId, intent: 'explain' };
    const before = await call(server, 'progress/export');
    const { attemptContext } = await current(server);
    const forged = { ...explanation, attemptId: randomUUID(), attemptContext };
    assert.equal((await ask(server, explanation)).status, 403);
    assert.equal((await ask(server, forged)).status, 403);
    assert.equal((await ask(server, { ...forged, answer: 'は' })).status, 400);
    assert.equal((await ask(server, { ...forged, mode: 'lesson' })).status, 400);
    assert.deepEqual(receipts(data), []);
    assert.deepEqual(await call(server, 'progress/export'), before);

    const format = await submit(formatId, 'ニ');
    assert.equal(format.result.status, 'format');
    assert.equal((await ask(server, { ...explanation, exerciseId: formatId, ...format.proof })).status, 403);
    const diagnostic = await submit(diagnosticId, course.diagnostic.find(item => item.id === diagnosticId).answers[0], 'diagnostic');
    assert.equal((await ask(server, { ...explanation, ...diagnostic.proof })).status, 403);
    for (const id of [diagnosticId, recoveryBank.questions.keys().next().value, recoveryTransfers.byExercise.keys().next().value]) {
      assert.equal((await ask(server, { ...hint(), exerciseId: id })).status, 404);
      assert.equal((await ask(server, { ...explanation, exerciseId: id, ...diagnostic.proof })).status, 404);
    }

    const failed = await submit(exerciseId, 'を');
    assert.equal(failed.result.correct, false);
    const failedInput = { ...explanation, ...failed.proof };
    const afterFailed = await call(server, 'progress/export');
    const explained = await ask(server, failedInput);
    assert.equal(explained.status, 200);
    assert.equal(explained.body.source, 'simulated');
    assert.ok(explained.body.text.endsWith(failed.result.explanation));
    assert.deepEqual(await ask(server, failedInput), explained);
    assert.equal((await ask(server, { ...failedInput, exerciseId: formatId })).status, 403);
    assert.deepEqual(await call(server, 'progress/export'), afterFailed);
    assert.equal(receipts(data).length, 1);

    const correct = await submit(exerciseId, 'は', 'review');
    assert.equal(correct.result.correct, true);
    const correctInput = { ...explanation, requestId: randomUUID(), ...correct.proof };
    assert.equal((await ask(server, failedInput)).status, 403);
    assert.equal((await ask(server, { ...correctInput, requestId: failedInput.requestId })).status, 409);
    const afterCorrect = await call(server, 'progress/export');
    assert.equal((await ask(server, correctInput)).status, 200);
    assert.deepEqual(await call(server, 'progress/export'), afterCorrect);

    other = await launch(root, otherData);
    const otherBefore = await call(other, 'progress/export');
    assert.equal((await ask(other, correctInput)).status, 403);
    assert.equal((await ask(other, { ...correctInput, attemptContext: (await current(other)).attemptContext })).status, 403);
    assert.deepEqual(await call(other, 'progress/export'), otherBefore);
    assert.deepEqual(receipts(otherData), []);

    await server.stop();
    server = await start();
    assert.equal((await ask(server, correctInput)).status, 403);
    const refreshed = { ...correctInput, attemptContext: (await current(server)).attemptContext };
    assert.equal((await ask(server, refreshed)).status, 409);
    assert.equal((await ask(server, { ...refreshed, requestId: randomUUID() })).status, 200);
    assert.deepEqual(await call(server, 'progress/export'), afterCorrect);

    await server.stop();
    const legacy = { ...explanation, requestId: randomUUID() };
    {
      using database = new DatabaseSync(join(data, progressFilename));
      const fingerprint = createHash('sha256').update(JSON.stringify([exerciseId, 'explain'])).digest('hex');
      database.prepare(`INSERT INTO tutor_requests (request_id, fingerprint, created_at, reserved_units, charged_units, result_json)
        VALUES (?, ?, ?, 0, 0, ?)`).run(legacy.requestId, fingerprint, new Date().toISOString(), JSON.stringify(explained));
    }
    server = await start();
    const legacyBefore = receipts(data);
    assert.equal((await ask(server, legacy)).status, 403);
    assert.equal((await ask(server, { ...legacy, ...correct.proof, attemptContext: (await current(server)).attemptContext })).status, 409);
    assert.deepEqual(receipts(data), legacyBefore);

    for (const [version, mode] of [['starter-old', 'review'], [course.version, 'diagnostic']]) {
      await server.stop();
      {
        using database = new DatabaseSync(join(data, progressFilename));
        database.prepare('UPDATE attempts SET content_version = ?, mode = ? WHERE request_id = ?')
          .run(version, mode, correct.proof.attemptId);
      }
      server = await start();
      const latestContext = (await current(server)).attemptContext;
      for (const proof of [correct.proof, failed.proof]) {
        const request = { ...explanation, requestId: randomUUID(), ...proof, attemptContext: latestContext };
        assert.equal((await ask(server, request)).status, 403);
      }
      assert.deepEqual(receipts(data), legacyBefore);
    }
  } finally {
    await server?.stop();
    await other?.stop();
    await rm(data, { force: true, recursive: true, maxRetries: 3 });
    await rm(otherData, { force: true, recursive: true, maxRetries: 3 });
  }
});

test('параллельные тайм-ауты соблюдают условный лимит и не запускаются повторно после рестарта', async () => {
  const data = await mkdtemp(join(tmpdir(), 'nihongo-tutor-limit-'));
  let server;
  try {
    server = await launch(root, data, '0', 'simulated-timeout');
    const requests = Array.from({ length: 5 }, hint);
    const responses = await Promise.all(requests.map(request => ask(server, request)));
    assert.ok(responses.every(response => response.status === 200 && response.body.source === 'local'));
    await server.stop();
    const stored = receipts(data);
    const byId = new Map(stored.map(row => [row.requestId, row]));
    assert.equal(stored.length, requests.length);
    const spent = new Map();
    for (const [index, response] of responses.entries()) {
      const { reason } = response.body;
      assert.ok(['timeout', 'budget'].includes(reason));
      const row = byId.get(requests[index].requestId);
      assert.deepEqual(JSON.parse(row.resultJson), response);
      assert.equal(row.leaseUntil, null);
      assert.equal(row.reservedUnits, reason === 'timeout' ? 6 : 0);
      // The deadline can elapse before the provider starts. Such timeouts cost nothing.
      assert.ok(row.chargedUnits === 0 || reason === 'timeout' && row.chargedUnits === 6);
      spent.set(row.day, (spent.get(row.day) ?? 0) + row.chargedUnits);
    }
    assert.ok([...spent.values()].every(units => units <= 24));
    server = await launch(root, data, '0', 'simulated-ok');
    assert.deepEqual(await Promise.all(requests.map(request => ask(server, request))), responses);
    assert.deepEqual(receipts(data), stored);
    if (spent.get(new Date().toISOString().slice(0, 10)) === 24) {
      assert.equal((await ask(server, hint())).body.reason, 'budget');
    }
    assert.equal((await studyState(server)).attempts, 0);
  } finally {
    if (server) await server.stop();
    await rm(data, { force: true, recursive: true, maxRetries: 3 });
  }
});

test('режим qwen-shadow работает через HTTP с локальным двойником и выдаёт авторскую подсказку сразу', async () => {
  const data = await mkdtemp(join(tmpdir(), 'nihongo-tutor-shadow-'));
  const model = 'qwen3.5:4b';
  const digest = 'd8b0f5e9760cd1682034f292d7ef72ec46f432149be0df7574bf2d6e92e38c04';
  const generation = Promise.withResolvers();
  const responseGate = Promise.withResolvers();
  const calls = [];
  async function exported(server) {
    const response = await fetch(server.url + '/api/progress/export');
    assert.equal(response.status, 200);
    return response.json();
  }
  const ollama = createServer(async (request, response) => {
    calls.push(request.url);
    response.setHeader('content-type', 'application/json');
    if (request.url === '/api/tags') {
      response.end(JSON.stringify({ models: [{ name: model, model, digest }] }));
    } else if (request.url === '/api/show') {
      response.end(JSON.stringify({ capabilities: ['completion'] }));
    } else if (request.url === '/api/generate') {
      let payload = '';
      request.setEncoding('utf8');
      for await (const chunk of request) payload += chunk;
      generation.resolve(payload);
      await responseGate.promise;
      response.end(JSON.stringify({ model, done: true, done_reason: 'stop', response: '{"id":"meeting-time"}' }));
    } else {
      response.writeHead(404).end();
    }
  });
  let server;
  try {
    await new Promise(resolve => ollama.listen(0, '127.0.0.1', resolve));
    const env = { NIHONGO_TUTOR_OLLAMA_PORT: String(ollama.address().port) };
    server = await launch(root, data, '0', 'qwen-shadow', env);
    const before = await studyState(server);
    const historyBefore = await exported(server);
    const input = { ...hint(), exerciseId: 'meeting-plans-time' };
    const result = await ask(server, input);
    assert.equal(result.status, 200);
    assert.equal(result.body.source, 'local');
    assert.equal(result.body.reason, 'local');
    assert.match(result.body.text, /во сколько/u);
    const { promise: evidence, reject } = generation;
    const deadline = setTimeout(reject, 3000, new Error('Вызов до тестового Ollama не дошёл.'));
    let payload;
    try { payload = JSON.parse(await evidence); }
    finally { clearTimeout(deadline); }
    assert.equal(payload.model, model);
    assert.equal(payload.keep_alive, 0);
    assert.doesNotMatch(payload.prompt, /に|で/u);
    assert.equal(payload.prompt.includes(input.requestId), false);
    assert.equal(payload.prompt.includes(result.body.text), false);
    assert.deepEqual(await ask(server, input), result);
    assert.equal((await ask(server, { ...input, intent: 'explain' })).status, 403);
    assert.equal((await ask(server, { ...input, answer: 'личные данные' })).status, 400);
    assert.deepEqual(await studyState(server), before);
    assert.deepEqual(await exported(server), historyBefore);
    responseGate.resolve();

    await server.stop();
    server = await launch(root, data, '0', 'qwen-shadow', env);
    assert.deepEqual(await ask(server, input), result);
    assert.deepEqual(await studyState(server), before);
    assert.deepEqual(await exported(server), historyBefore);
    assert.deepEqual(calls, ['/api/tags', '/api/show', '/api/generate']);
    const [receipt] = receipts(data);
    assert.equal(receipt.chargedUnits, 0);
    assert.deepEqual(JSON.parse(receipt.resultJson), result);
  } finally {
    responseGate.resolve();
    if (server) await server.stop();
    ollama.closeAllConnections();
    await new Promise(resolve => ollama.close(resolve));
    await rm(data, { force: true, recursive: true, maxRetries: 3 });
  }
});
