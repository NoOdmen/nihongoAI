import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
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
