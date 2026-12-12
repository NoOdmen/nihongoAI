import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { launch } from '../scripts/qa-server.mjs';
import { bindAttempt } from './fixtures/attempt.mjs';

const root = resolve(import.meta.dirname, '..');

test('Оба учебных входа переживают перезапуск, а выбор сохраняется только в своём профиле', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-learning-entry-http-'));
  const profile = join(workspace, 'student');
  let server, peer;
  async function get(path, instance = server) {
    const response = await fetch(instance.url + '/api/' + path);
    assert.equal(response.status, 200);
    return response.json();
  }
  async function submit(method, path, body, instance = server) {
    const response = await fetch(instance.url + '/api/' + path, {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return { status: response.status, data: await response.json() };
  }
  const select = (body, instance) => submit('PUT', 'learning-entry', body, instance);
  try {
    server = await launch(root, profile);
    const { profileId, attemptContext } = await get('session');
    assert.deepEqual(await get('learning-entry'), { profileId, learningEntry: null });
    assert.equal((await get('session')).learningEntry, null);
    assert.equal(await get('progress/export').then(({ preferences }) => Object.hasOwn(preferences, 'learningEntry')), false);
    assert.equal((await select({ path: 'beginner' })).status, 400);
    assert.equal((await select({ profileId, path: 'beginner', previousLevel: 'N1' })).status, 400);
    assert.equal((await select({ profileId, path: 'returning', previousLevel: null })).status, 400);
    assert.equal((await select({ profileId, path: 'returning', previousLevel: 'N6' })).status, 400);

    const beginner = { path: 'beginner', previousLevel: null };
    const beginnerBody = { profileId, attemptContext, previousEntry: null, ...beginner };
    assert.equal((await select({ profileId, ...beginner })).status, 409);
    assert.deepEqual(await select(beginnerBody), { status: 200, data: { profileId, learningEntry: beginner } });
    assert.deepEqual(await select(beginnerBody), { status: 200, data: { profileId, learningEntry: beginner } });
    assert.deepEqual((await get('session')).learningEntry, beginner);

    const attempt = await submit('POST', 'attempts', await bindAttempt(server.url, {
      requestId: randomUUID(), exerciseId: 'introductions-topic', mode: 'lesson', answer: 'は',
    }));
    assert.equal(attempt.status, 200);
    assert.equal(attempt.data.result.correct, true);
    const before = await get('progress/export');
    assert.equal(before.attempts.length, 1);
    const returning = { path: 'returning', previousLevel: 'unknown' };
    assert.deepEqual(await select({ profileId, attemptContext, previousEntry: beginner, ...returning }), { status: 200, data: { profileId, learningEntry: returning } });
    assert.equal((await select(beginnerBody)).status, 409);
    const after = await get('progress/export');
    assert.deepEqual(after.attempts, before.attempts);
    assert.deepEqual(after.memory, before.memory);
    assert.deepEqual(after.preferences.learningEntry, returning);

    peer = await launch(root, join(workspace, 'peer'));
    assert.equal((await select({ profileId, ...beginner }, peer)).status, 409);
    assert.equal((await get('session', peer)).learningEntry, null);
    const port = new URL(server.url).port;
    await server.stop();
    server = await launch(root, profile, port);
    assert.deepEqual(await get('learning-entry'), { profileId, learningEntry: returning });
    const known = { path: 'returning', previousLevel: 'N4' };
    assert.equal((await select({ profileId, attemptContext, previousEntry: returning, ...known })).status, 409);
    const refreshed = await get('session');
    assert.deepEqual(await select({ profileId, attemptContext: refreshed.attemptContext, previousEntry: returning, ...known }), { status: 200, data: { profileId, learningEntry: known } });
    assert.deepEqual((await get('session')).learningEntry, known);
    assert.deepEqual((await get('progress/export')).memory, before.memory);
  } finally {
    await Promise.all([server?.stop(), peer?.stop()]);
    await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
  }
});
