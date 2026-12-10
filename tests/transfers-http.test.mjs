import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { progressFilename } from '../lib/profile.mjs';
import { launch } from '../scripts/qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const hour = 3600000;

async function call(server, path, payload, method = payload === undefined ? 'GET' : 'POST') {
  const response = await fetch(server.url + '/api/' + path, {
    method,
    ...(payload === undefined ? {} : {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  });
  assert.equal(response.headers.get('cache-control'), 'no-store');
  return { status: response.status, data: await response.json() };
}

function ageCompletedLesson(profile, date) {
  using database = new DatabaseSync(join(profile, progressFilename));
  const update = database.prepare("UPDATE attempts SET created_at = ? WHERE mode = 'lesson' AND scope_id = 'introductions' AND correct = 1");
  assert.equal(update.run(date).changes, 3);
}

test('Отложенная проверка открывается по сроку и повтор ответа сохраняет прежний прогресс', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-transfers-http-'));
  const profile = join(workspace, 'profile');
  let server, peer;
  const get = async path => {
    const response = await call(server, path);
    assert.equal(response.status, 200);
    return response.data;
  };
  const post = (body, instance = server) => call(instance, 'transfers', body);
  const schedule = data => data.schedule.find(item => item.lessonId === 'introductions');
  try {
    server = await launch(root, profile);
    const locked = await get('transfers');
    const { profileId } = await get('session');
    assert.equal(locked.profileId, profileId);
    assert.deepEqual(locked.units, []);
    assert.deepEqual(locked.solvedIds, []);
    assert.equal(locked.schedule.length, 3);
    assert.ok(locked.schedule.every(item => item.status === 'locked' && item.dueAt === null));
    const answer = { profileId, version: locked.version, exerciseId: schedule(locked).exerciseId, answer: 'ですか', requestId: randomUUID() };
    assert.equal((await post(answer)).status, 409);

    for (const [exerciseId, value] of [
      ['introductions-topic', 'は'],
      ['introductions-affirmative', '大学生です'],
      ['introductions-question', 'ですか'],
    ]) {
      const saved = await call(server, 'attempts', { exerciseId, mode: 'lesson', answer: value, requestId: randomUUID() });
      assert.equal(saved.status, 200);
      assert.equal(saved.data.result.correct, true);
    }

    const now = Date.now();
    ageCompletedLesson(profile, new Date(now - 71 * hour).toISOString());
    const waiting = await get('transfers');
    const dueAt = new Date(now + hour).toISOString();
    assert.deepEqual(schedule(waiting), { ...schedule(locked), status: 'waiting', dueAt });
    assert.deepEqual(waiting.units, []);
    assert.equal((await post(answer)).status, 409);
    assert.deepEqual((await get('study-plan?mode=today')).transfers, { due: 0, nextDueAt: dueAt });
    assert.ok(!(await get('study-plan?mode=today')).steps.some(step => step.kind === 'transfers'));

    ageCompletedLesson(profile, new Date(now - 73 * hour).toISOString());
    const ready = await get('transfers');
    assert.equal(schedule(ready).status, 'due');
    assert.equal(schedule(ready).dueAt, new Date(now - hour).toISOString());
    assert.deepEqual(ready.units.map(unit => unit.id), ['introductions']);
    const [question] = ready.units[0].exercises;
    assert.equal(question.id, answer.exerciseId);
    assert.equal(Object.hasOwn(question, 'answers'), false);
    assert.equal(Object.hasOwn(question, 'explanation'), false);
    const today = await get('study-plan?mode=today');
    assert.deepEqual(today.transfers, { due: 1, nextDueAt: null });
    assert.equal(today.steps.find(step => step.kind === 'transfers').limit, 1);
    assert.equal((await call(server, 'study-plan?mode=today', { minutes: 20 }, 'PUT')).status, 200);
    assert.equal((await get('study-plan')).minutes, 20);
    assert.equal((await post({ ...answer, version: 'transfers-v0' })).status, 409);
    const before = await get('progress/export');

    const wrong = await post({ ...answer, requestId: randomUUID(), answer: 'です' });
    assert.equal(wrong.status, 200);
    assert.equal(wrong.data.result.correct, false);
    assert.deepEqual(wrong.data.solvedIds, []);
    assert.equal(schedule(await get('transfers')).status, 'due');
    const [accepted, replay] = await Promise.all([post(answer), post(answer)]);
    assert.equal(accepted.status, 200);
    assert.deepEqual(replay, accepted);
    assert.equal(accepted.data.profileId, profileId);
    assert.equal(accepted.data.result.correct, true);
    assert.equal(accepted.data.result.expected, answer.answer);
    assert.equal(accepted.data.result.source.chapterId, 'introductions');
    assert.equal(accepted.data.result.source.position.kind, 'json-pointer');
    assert.deepEqual(accepted.data.solvedIds, [question.id]);
    assert.equal((await post({ ...answer, answer: 'です' })).status, 409);
    assert.equal((await post({ ...answer, requestId: randomUUID() })).status, 409);
    const done = await get('transfers');
    assert.equal(schedule(done).status, 'complete');
    assert.deepEqual(done.units, []);
    assert.deepEqual(done.solvedIds, [question.id]);

    peer = await launch(root, join(workspace, 'peer'));
    assert.notEqual((await call(peer, 'session')).data.profileId, profileId);
    assert.equal((await post(answer, peer)).status, 409);
    assert.deepEqual((await call(peer, 'transfers')).data.solvedIds, []);
    await server.stop();
    server = await launch(root, profile);
    assert.deepEqual(await get('transfers'), done);
    assert.deepEqual(await post(answer), accepted);
    const restored = await get('progress/export');
    assert.deepEqual(restored.attempts, before.attempts);
    assert.deepEqual(restored.memory, before.memory);
    assert.deepEqual(restored.preferences, before.preferences);
    assert.deepEqual(restored.transfers.attempts.map(item => item.correct), [false, true]);
    assert.ok(restored.transfers.attempts.every(item => !Object.hasOwn(item, 'answer')));
  } finally {
    await Promise.all([server?.stop(), peer?.stop()]);
    await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
  }
});
