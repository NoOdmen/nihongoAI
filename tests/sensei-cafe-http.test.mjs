import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { launch } from '../scripts/qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const source = JSON.parse(await readFile(join(root, 'knowledge', 'sensei-cafe.json'), 'utf8'));

async function call(server, path, input) {
  const response = await fetch(server.url + '/api/' + path, input === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  });
  assert.equal(response.headers.get('cache-control'), 'no-store');
  return { status: response.status, data: await response.json() };
}

async function ok(server, path, input) {
  const response = await call(server, path, input);
  assert.equal(response.status, 200, JSON.stringify(response.data));
  return response.data;
}

test('Реплика и подсказка доступны без попытки, а явная отправка сохраняется один раз', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-sensei-cafe-http-'));
  const profile = join(workspace, 'profile');
  let server = await launch(root, profile);
  let peer;
  try {
    const before = await ok(server, 'progress/export');
    const initial = await ok(server, 'sensei-cafe');
    assert.deepEqual(initial.scene.opening, source.opening);
    assert.equal(initial.feedback, null);
    assert.equal(Object.hasOwn(initial, 'hint'), false);
    assert.equal(Object.hasOwn(initial.scene.exercise, 'answers'), false);
    assert.deepEqual(await ok(server, 'sensei-cafe'), initial);

    const help = await ok(server, 'sensei-cafe?hint=1');
    assert.equal(help.hint, source.exercise.hint);
    assert.deepEqual(help.scene, initial.scene);
    assert.equal(help.feedback, null);
    assert.deepEqual(await ok(server, 'progress/export'), before);

    const envelope = {
      attemptContext: initial.attemptContext, attemptRevision: initial.attemptRevision,
      profileId: initial.profileId, sceneId: initial.scene.id, version: initial.scene.version,
      exerciseId: initial.scene.exercise.id, requestId: randomUUID(),
    };
    assert.equal((await call(server, 'sensei-cafe', { ...envelope, answer: '  ' })).status, 400);
    assert.deepEqual(await ok(server, 'progress/export'), before);

    const answer = { ...envelope, answer: source.exercise.answers[0] };
    const [saved, retry] = await Promise.all([ok(server, 'sensei-cafe', answer), ok(server, 'sensei-cafe', answer)]);
    assert.deepEqual(saved, retry);
    assert.equal(saved.feedback.correct, true);
    assert.equal(saved.attemptRevision, 1);
    assert.equal((await call(server, 'sensei-cafe', { ...answer, requestId: randomUUID() })).status, 409);
    assert.deepEqual(saved.scene.closing, source.closing);
    assert.equal(saved.feedback.source.position.pointer, '/exercise');
    assert.equal((await call(server, 'sensei-cafe', { ...answer, answer: 'コーヒーをください。' })).status, 409);

    const after = await ok(server, 'progress/export');
    assert.deepEqual(after.attempts, before.attempts);
    assert.deepEqual(after.memory, before.memory);
    assert.deepEqual(after.preferences, before.preferences);
    assert.equal(after.senseiCafe.attempts.length, 1);
    assert.equal(after.senseiCafe.attempts[0].id, envelope.requestId);
    assert.equal(Object.hasOwn(after.senseiCafe.attempts[0], 'answer'), false);

    await server.stop();
    server = await launch(root, profile);
    const reopened = await ok(server, 'sensei-cafe');
    assert.notEqual(reopened.attemptContext, saved.attemptContext);
    assert.deepEqual(reopened, { ...saved, attemptContext: reopened.attemptContext });
    assert.equal((await call(server, 'sensei-cafe', answer)).status, 409);
    assert.deepEqual(await ok(server, 'sensei-cafe', { ...answer, attemptContext: reopened.attemptContext }), reopened);
    peer = await launch(root, join(workspace, 'peer'));
    assert.equal((await call(peer, 'sensei-cafe', answer)).status, 409);
    assert.equal((await ok(peer, 'sensei-cafe')).feedback, null);
  } finally {
    await Promise.all([server.stop(), peer?.stop()]);
    await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
  }
});
