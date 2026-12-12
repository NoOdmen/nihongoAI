import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { progressFilename } from '../lib/profile.mjs';
import { launch } from '../scripts/qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const hint = () => ({ requestId: randomUUID(), exerciseId: 'introductions-topic', intent: 'hint' });

async function ask(server, input) {
  const response = await fetch(server.url + '/api/tutor', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  return { status: response.status, body: await response.json() };
}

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
    assert.equal((await ask(server, { ...request, intent: 'explain' })).status, 409);

    await server.stop();
    server = await launch(root, data);
    assert.deepEqual(await ask(server, request), reply);
    assert.deepEqual(await studyState(server), before);
  } finally {
    if (server) await server.stop();
    await rm(data, { force: true, recursive: true, maxRetries: 3 });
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
    assert.equal((await ask(server, { ...input, intent: 'explain' })).status, 409);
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
