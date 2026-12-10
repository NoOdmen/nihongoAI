import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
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

test('параллельные тайм-ауты исчерпывают условный лимит и не запускаются повторно после рестарта', async () => {
  const data = await mkdtemp(join(tmpdir(), 'nihongo-tutor-limit-'));
  let server;
  try {
    server = await launch(root, data, '0', 'simulated-timeout');
    const requests = Array.from({ length: 5 }, hint);
    const responses = await Promise.all(requests.map(request => ask(server, request)));
    assert.ok(responses.every(response => response.status === 200 && response.body.source === 'local'));
    assert.deepEqual(responses.map(response => response.body.reason).sort(),
      ['budget', 'timeout', 'timeout', 'timeout', 'timeout']);
    await server.stop();
    server = await launch(root, data, '0', 'simulated-ok');
    assert.deepEqual(await Promise.all(requests.map(request => ask(server, request))), responses);
    assert.equal((await ask(server, hint())).body.reason, 'budget');
    assert.equal((await studyState(server)).attempts, 0);
  } finally {
    if (server) await server.stop();
    await rm(data, { force: true, recursive: true, maxRetries: 3 });
  }
});
