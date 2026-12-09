import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/main.mjs';

test('lesson endpoint saves an attempt and returns it after server restart', async t => {
  const dataRoot = await mkdtemp(join(tmpdir(), 'nihongo-lesson-http-'));
  let server;
  t.after(async () => {
    if (server?.listening) await new Promise(resolve => server.close(resolve));
    await rm(dataRoot, {recursive:true, force:true});
  });
  async function start() {
    server = createApp({dataRoot});
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${server.address().port}/api/v1/lesson`;
  }
  const path = await start();
  const {lesson, state} = await (await fetch(path)).json();
  assert.equal(lesson.exercises.length, 3);
  assert.equal(state.attempts.length, 0);
  const payload = {clientId:'attempt-1', exerciseId:'choice', answer:lesson.exercises[0].options[0]};
  const submit = (body, headers = {}) => fetch(path + '/attempt', {
    method:'POST', headers:{'Content-Type':'application/json', ...headers}, body:JSON.stringify(body),
  });
  assert.equal((await submit(payload, {Origin:'http://example.test'})).status, 403);
  assert.equal((await submit({})).status, 400);
  const response = await submit(payload);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).state.attempts.length, 1);
  assert.equal((await (await submit(payload)).json()).attempt.replayed, true);
  await new Promise(resolve => server.close(resolve));
  const reopened = await (await fetch(await start())).json();
  assert.equal(reopened.state.attempts[0].clientId, payload.clientId);
  assert.equal(reopened.state.attempts.length, 1);
});
