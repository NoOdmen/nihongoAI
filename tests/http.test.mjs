import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { launch } from '../scripts/qa-server.mjs';

test('очередь, завершение урока и идемпотентность сохраняются в новой сессии сервера', async () => {
  const data = await mkdtemp(join(tmpdir(), 'nihongo-api-'));
  const root = resolve(import.meta.dirname, '..');
  let server;
  async function send(exerciseId, mode, answer, requestId = randomUUID()) {
    const response = await fetch(server.url + '/api/attempts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ exerciseId, mode, answer, requestId }),
    });
    return { status: response.status, ...(await response.json()) };
  }

  try {
    server = await launch(root, data);
    assert.equal((await fetch(server.url)).status, 200);
    const initial = await (await fetch(server.url + '/api/session')).json();
    assert.equal(initial.state.attempts, 0);
    const id = 'introductions-topic';
    const requestId = randomUUID();
    const error = await send(id, 'lesson', 'を', requestId);
    assert.equal(error.result.correct, false);
    assert.equal(error.result.expected, 'は');
    assert.ok(error.result.explanation);
    assert.deepEqual(error.state.pending, [id]);

    const duplicate = await send(id, 'lesson', 'を', requestId);
    assert.equal(duplicate.state.attempts, 1);
    assert.equal((await send(id, 'lesson', 'は', requestId)).status, 409);
    assert.equal((await send(id, 'lesson', '', randomUUID())).status, 400);
    assert.equal((await send('introductions-question', 'review', 'ですか')).status, 409);
    const good = await send('introductions-affirmative', 'lesson', 'だいがくせいです');
    assert.equal(good.result.correct, true);
    assert.deepEqual(good.state.pending, [id]);
    assert.equal((await send('introductions-question', 'lesson', 'ですか')).result.correct, true);
    await server.stop();

    server = await launch(root, data);
    const restored = await (await fetch(server.url + '/api/session')).json();
    assert.equal(restored.state.attempts, 3);
    assert.deepEqual(restored.state.pending, [id]);
    const reviews = await Promise.all([send(id, 'review', 'は'), send(id, 'review', 'は')]);
    assert.deepEqual(reviews.map(result => result.status).sort(), [200, 409]);
    const review = reviews.find(result => result.status === 200);
    assert.equal(review.result.correct, true);
    assert.deepEqual(review.state.pending, []);
    assert.deepEqual(review.state.completed, ['introductions']);
    await server.stop();

    server = await launch(root, data);
    const final = await (await fetch(server.url + '/api/session')).json();
    assert.deepEqual(final.state, review.state);
    const exportResponse = await fetch(server.url + '/api/progress/export');
    assert.equal(exportResponse.headers.get('content-disposition'), 'attachment; filename="nihongoai-progress.json"');
    const exported = await exportResponse.json();
    assert.equal(exported.formatVersion, 1);
    assert.match(exported.profile.id, /^[a-f0-9]{32}$/u);
    assert.deepEqual(exported.attempts.map(attempt => attempt.id).slice(0, 1), [requestId]);
    assert.deepEqual(exported.attempts.map(attempt => attempt.sequence), [1, 2, 3, 4]);
    assert.equal(exported.attempts[0].correct, false);
    assert.equal(exported.attempts[3].mode, 'review');
    for (const attempt of exported.attempts) {
      assert.equal(attempt.contentVersion, 'starter-v1');
      assert.equal(attempt.scopeId, 'introductions');
      assert.ok(!('answer' in attempt));
    }
    await server.stop();
    server = await launch(root, data);
    assert.deepEqual(await (await fetch(server.url + '/api/progress/export')).json(), exported);
  } finally {
    if (server) await server.stop();
    await rm(data, { force: true, recursive: true, maxRetries: 3 });
  }
});
