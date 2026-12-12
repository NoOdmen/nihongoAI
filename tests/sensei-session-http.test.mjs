import { entryGuard, planChange } from './fixtures/plan.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { launch } from '../scripts/qa-server.mjs';
import { bindAttempt } from './fixtures/attempt.mjs';

const root = resolve(import.meta.dirname, '..');
const course = JSON.parse(await readFile(join(root, 'public', 'course.json'), 'utf8'));
const endpoint = 'sensei-session';

async function call(server, path, body, method = 'POST') {
  const options = body === undefined ? undefined : {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  };
  const response = await fetch(server.url + '/api/' + path, options);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  return { status: response.status, data: await response.json() };
}

async function ok(server, path, body, method) {
  const { status, data } = await call(server, path, body, method);
  assert.equal(status, 200, JSON.stringify(data));
  return data;
}

test('Оценка времени Sensei ограничивает задания и сохраняет ручную длительность после перезапуска', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'nihongo-session-http-'));
  let server;
  try {
    server = await launch(root, temp);
    const opening = await ok(server, endpoint);
    const original = await ok(server, 'progress/export');
    assert.equal(opening.profileId, original.profile.id);
    assert.equal(opening.duration, 60);
    assert.equal(opening.minutes, 60);
    assert.deepEqual(opening.durations, [5, 10, 20, 30, 60, 90, 120]);
    for (const suffix of ['minutes=05', 'minutes=4', 'minutes=Infinity', 'minutes=7', 'minutes=0',
      'remaining=', 'minutes=5&remaining=6', 'minutes=5&remaining=-1', 'minutes=5&remaining=1.5',
      'minutes=5&remaining=00', 'minutes=5&minutes=10', 'minutes=5&remaining=1&remaining=2']) {
      assert.equal((await call(server, endpoint + '?' + suffix)).status, 400, suffix);
    }
    const short = await ok(server, endpoint + '?minutes=5');
    assert.equal(short.duration, 5);
    assert.equal(short.usedMinutes, 4);
    assert.equal(short.remainingMinutes, 1);
    assert.deepEqual(short.steps.map(({ kind, minutes, limit }) => [kind, minutes, limit]), [['diagnostic', 4, 2]]);
    assert.deepEqual(await ok(server, 'progress/export'), original);

    for (const question of course.diagnostic.slice(0, short.steps[0].limit)) {
      await ok(server, 'attempts', await bindAttempt(server.url,
        { requestId: randomUUID(), exerciseId: question.id, mode: 'diagnostic', answer: question.answers[0] }));
    }
    for (const remaining of [0, 1]) {
      const exhausted = await ok(server, endpoint + '?minutes=5&remaining=' + remaining);
      assert.equal(exhausted.duration, 5);
      assert.equal(exhausted.minutes, remaining);
      assert.equal(exhausted.usedMinutes, 0);
      assert.deepEqual(exhausted.steps, []);
    }
    const replanned = await ok(server, endpoint + '?minutes=10&remaining=2');
    assert.deepEqual(replanned.steps.map(({ kind, minutes, limit }) => [kind, minutes, limit]), [['diagnostic', 2, 1]]);
    const question = course.lessons[0].exercises[0];
    await ok(server, 'attempts', await bindAttempt(server.url,
      { requestId: randomUUID(), exerciseId: question.id, mode: 'lesson', answer: question.answers[0] }));
    const smallLesson = await ok(server, endpoint + '?minutes=5');
    assert.deepEqual(smallLesson.steps.map(({ kind, minutes, exerciseId, lessonId }) => [kind, minutes, exerciseId, lessonId]),
      [['exercise', 2, course.lessons[0].exercises[1].id, course.lessons[0].id]]);
    const full = await ok(server, endpoint + '?minutes=10');
    assert.equal(full.steps[0].kind, 'lesson');
    assert.equal(full.steps[0].lessonId, course.lessons[0].id);
    const manual = await ok(server, 'study-plan?mode=today&minutes=5');
    assert.equal(manual.minutes, 60);
    assert.equal(manual.durations.includes(5), false);
    assert.equal((await call(server, 'study-plan?mode=today', { minutes: 5 }, 'PUT')).status, 400);
    await ok(server, 'study-plan', await planChange(server, 30), 'PUT');
    await server.stop();
    server = await launch(root, temp);
    assert.equal((await ok(server, endpoint)).duration, 30);
    const updated = await ok(server, endpoint + '?minutes=5');
    assert.ok(updated.stateRevision > smallLesson.stateRevision);
    assert.notEqual(updated.attemptContext, smallLesson.attemptContext);
    assert.deepEqual(updated, { ...smallLesson, stateRevision: updated.stateRevision, attemptContext: updated.attemptContext });
    assert.equal((await ok(server, 'study-plan')).minutes, 30);
    assert.equal((await ok(server, 'progress/export')).preferences.studyMinutes, 30);
  } finally {
    await server?.stop();
    await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('Короткое занятие новичка берёт посильную порцию каны', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'nihongo-session-beginner-'));
  let server;
  try {
    server = await launch(root, temp);
    const { profileId } = await ok(server, 'session');
    await ok(server, 'learning-entry', { ...await entryGuard(server), profileId, path: 'beginner', previousLevel: null }, 'PUT');
    const before = await ok(server, 'progress/export');
    const plan = await ok(server, endpoint + '?minutes=5');
    assert.deepEqual(plan.steps.map(({ kind, minutes, limit }) => [kind, minutes, limit]), [['foundations', 4, 2]]);
    assert.deepEqual(await ok(server, 'progress/export'), before);
    const today = await ok(server, 'study-plan?mode=today');
    assert.equal(today.minutes, 60);
    assert.deepEqual(today.steps.map(({ kind, minutes, limit }) => [kind, minutes, limit]), [['foundations', 6, 3]]);
  } finally {
    await server?.stop();
    await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
