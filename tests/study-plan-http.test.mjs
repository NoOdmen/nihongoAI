import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { launch } from '../scripts/qa-server.mjs';

const root = resolve(import.meta.dirname, '..');

async function json(url, path, method = 'GET', body) {
  const response = await fetch(url + '/api/' + path, {
    method,
    ...(body === undefined ? {} : {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  });
  return { status: response.status, body: await response.json() };
}

test('план адаптируется к диагностике, ошибкам и карточкам и помнит длительность после рестарта', async () => {
  const data = await mkdtemp(join(tmpdir(), 'nihongo-plan-http-'));
  let server;
  const plan = async () => {
    const response = await json(server.url, 'study-plan');
    assert.equal(response.status, 200);
    return response.body;
  };
  const record = async (exerciseId, mode, answer) => {
    const response = await json(server.url, 'attempts', 'POST', { exerciseId, mode, answer, requestId: randomUUID() });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return response.body;
  };
  try {
    server = await launch(root, data);
    const initial = await plan();
    assert.equal(initial.minutes, 60);
    assert.equal(initial.steps[0].kind, 'diagnostic');
    assert.ok(initial.remainingMinutes > 0);

    for (const invalid of ['10', 17, -1, null]) {
      assert.equal((await json(server.url, 'study-plan', 'PUT', { minutes: invalid })).status, 400);
    }
    assert.equal((await plan()).minutes, 60);
    const saved = await json(server.url, 'study-plan', 'PUT', { minutes: 10 });
    assert.equal(saved.status, 200);
    assert.equal(saved.body.minutes, 10);
    await record('diagnostic-introductions', 'diagnostic', 'を・です');
    await record('diagnostic-cafe-order', 'diagnostic', 'を');
    await record('diagnostic-meeting-plans', 'diagnostic', 'に・で');
    const diagnosed = await plan();
    assert.ok(!diagnosed.steps.some(step => step.kind === 'diagnostic'));
    assert.equal(diagnosed.steps.find(step => step.kind === 'lesson').lessonId, 'introductions');

    await record('introductions-topic', 'lesson', 'を');
    const afterError = await plan();
    assert.ok(afterError.steps.some(step => step.kind === 'errors'));
    assert.equal(afterError.steps.find(step => step.kind === 'lesson').lessonId, 'introductions');
    assert.ok(afterError.usedMinutes <= 10);

    const fixed = await record('introductions-topic', 'review', 'は');
    assert.deepEqual(fixed.state.pending, ['diagnostic-introductions']);
    const afterFix = await plan();
    assert.equal(afterFix.steps.find(step => step.kind === 'cards').limit, 1);
    assert.equal(afterFix.usedMinutes + afterFix.remainingMinutes, 10);

    const { body: exported } = await json(server.url, 'progress/export');
    assert.equal(exported.preferences.studyMinutes, 10);
    await server.stop();
    server = await launch(root, data);
    assert.deepEqual(await plan(), afterFix);

    const longer = await json(server.url, 'study-plan', 'PUT', { minutes: 30 });
    assert.equal(longer.status, 200);
    assert.ok(longer.body.steps.filter(step => step.kind === 'lesson').length >
      afterFix.steps.filter(step => step.kind === 'lesson').length);
  } finally {
    if (server) await server.stop();
    await rm(data, { force: true, recursive: true, maxRetries: 3 });
  }
});
