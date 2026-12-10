import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { launch } from '../scripts/qa-server.mjs';

const root = resolve(import.meta.dirname, '..');

test('Ответ по кане сохраняется один раз, а тренажёр продолжает с оставшихся заданий', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-foundations-http-'));
  const profile = join(workspace, 'student');
  let server, peer;
  async function get(path, instance = server) {
    const response = await fetch(instance.url + '/api/' + path);
    assert.equal(response.status, 200);
    return response.json();
  }
  async function submit(body, instance = server) {
    const response = await fetch(instance.url + '/api/foundations', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return { status: response.status, data: await response.json() };
  }
  try {
    server = await launch(root, profile);
    const before = await get('progress/export');
    const { profileId, version, units, solvedIds } = await get('foundations');
    assert.deepEqual(solvedIds, []);
    assert.equal(units.length, 3);
    assert.equal(profileId, (await get('session')).profileId);
    const options = units[0].exercises[0].options;
    assert.ok(options.includes('あ'));
    const body = { profileId, version, exerciseId: 'hiragana-letter-a', answer: 'あ', requestId: randomUUID() };
    assert.equal((await submit({ ...body, answer: 'unknown' })).status, 400);
    assert.equal((await submit({ ...body, version: 'foundations-v0' })).status, 409);
    assert.equal((await submit({ ...body, exerciseId: 'unknown' })).status, 404);
    const wrong = { ...body, requestId: randomUUID(), answer: options.find(option => option !== 'あ') };
    const incorrect = await submit(wrong);
    assert.equal(incorrect.status, 200);
    assert.equal(incorrect.data.result.correct, false);
    assert.deepEqual(incorrect.data.solvedIds, []);
    const [accepted, replay] = await Promise.all([submit(body), submit(body)]);
    assert.equal(accepted.status, 200);
    assert.deepEqual(replay, accepted);
    assert.equal(accepted.data.result.correct, true);
    assert.equal(accepted.data.result.expected, 'あ');
    assert.deepEqual(accepted.data.result.source.position, { kind: 'json-pointer', pointer: '/units/0/exercises/0' });
    assert.deepEqual(accepted.data.solvedIds, ['hiragana-letter-a']);
    assert.equal((await submit({ ...body, answer: wrong.answer })).status, 409);
    const history = await get('progress/export');
    assert.deepEqual(history.attempts, before.attempts);
    assert.deepEqual(history.memory, before.memory);
    assert.deepEqual(history.foundations.attempts.map(({ id, correct }) => ({ id, correct })), [
      { id: wrong.requestId, correct: false }, { id: body.requestId, correct: true },
    ]);
    assert.ok(history.foundations.attempts.every(item => !Object.hasOwn(item, 'answer')));

    peer = await launch(root, join(workspace, 'peer'));
    assert.equal((await submit(body, peer)).status, 409);
    assert.deepEqual((await get('foundations', peer)).solvedIds, []);
    const port = new URL(server.url).port;
    await server.stop();
    server = await launch(root, profile, port);
    assert.deepEqual((await get('foundations')).solvedIds, ['hiragana-letter-a']);
    assert.deepEqual(await submit(body), accepted);
  } finally {
    await Promise.all([server?.stop(), peer?.stop()]);
    await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
  }
});
