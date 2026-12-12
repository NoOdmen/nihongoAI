import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { backupProfile, restoreProfile } from '../lib/backup.mjs';
import { loadCourse } from '../lib/course.mjs';
import { launch } from '../scripts/qa-server.mjs';
import { bindAttempt } from './fixtures/attempt.mjs';

const root = resolve(import.meta.dirname, '..');

async function request(server, path, input, status = 200) {
  const response = await fetch(`${server.url}/api/${path}`, input === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  });
  const body = await response.json();
  assert.equal(response.status, status, JSON.stringify(body));
  assert.equal(response.headers.get('cache-control'), 'no-store');
  return body;
}

async function home(server) {
  const result = await request(server, 'study-plan?mode=today&home=1');
  const { state, attemptRevisions, stateRevision, attemptContext } = await request(server, 'session');
  assert.equal(result.stateRevision, stateRevision);
  assert.equal(result.attemptContext, attemptContext);
  assert.deepEqual(result.homeSnapshot.state, state);
  assert.deepEqual(result.homeSnapshot.attemptRevisions, attemptRevisions);
  return result;
}

test('после восстановления старые ответы другого клиента не возвращают очередь, свежий ответ сохраняется', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-study-route-restore-'));
  const source = join(workspace, 'source');
  const backup = join(workspace, 'backup');
  const restored = join(workspace, 'restored');
  const exportPath = 'progress/export';
  const exerciseId = 'introductions-topic';
  let server, isolated;
  const prepare = (exerciseId, mode, answer) =>
    bindAttempt(server.url, { requestId: randomUUID(), exerciseId, mode, answer });
  const send = (input, status) => request(server, 'attempts', input, status);
  try {
    server = await launch(root, source);
    const port = new URL(server.url).port;
    isolated = await launch(root, join(workspace, 'isolated'));
    const isolatedBefore = await request(isolated, exportPath);
    const course = loadCourse(join(root, 'public', 'course.json'));
    const [lesson, nextLesson] = course.lessons;
    for (const { id, answers } of course.diagnostic) {
      assert.equal((await send(await prepare(id, 'diagnostic', answers[0]))).result.correct, true);
    }
    for (const { id, answers } of lesson.exercises) {
      const answer = id === exerciseId ? 'を' : answers[0];
      assert.equal((await send(await prepare(id, 'lesson', answer))).result.correct, id !== exerciseId);
    }

    const before = await home(server);
    const savedExport = await request(server, exportPath);
    assert.notEqual(savedExport.profile.id, isolatedBefore.profile.id);
    assert.equal(before.steps[0].kind, 'errors');
    assert.deepEqual(before.homeSnapshot.state.pending, [exerciseId]);
    const delayed = await prepare(exerciseId, 'review', 'を');
    const oldCorrection = await prepare(exerciseId, 'review', 'は');
    await backupProfile(source, backup);

    const beforeRestore = await send(oldCorrection);
    assert.equal(beforeRestore.result.correct, true);
    assert.deepEqual(beforeRestore.state.pending, []);
    await send(delayed, 409);
    await server.stop();

    await restoreProfile(backup, restored);
    server = await launch(root, restored, port);
    assert.deepEqual(await request(server, exportPath), savedExport);
    const rolledBack = await home(server);
    assert.notEqual(rolledBack.attemptContext, before.attemptContext);
    assert.equal(rolledBack.stateRevision, before.stateRevision);
    assert.ok(rolledBack.stateRevision < beforeRestore.stateRevision);
    assert.equal(rolledBack.homeSnapshot.attemptRevisions[exerciseId], delayed.attemptRevision);
    assert.equal(rolledBack.steps[0].kind, 'errors');

    for (const stale of [delayed, oldCorrection]) {
      assert.equal((await send(stale, 409)).code, 'stale_session');
    }
    assert.deepEqual(await request(server, exportPath), savedExport);

    const fresh = await prepare(exerciseId, 'review', 'は');
    assert.equal((await request(isolated, 'attempts', fresh, 409)).code, 'stale_session');
    const actual = await send(fresh);
    assert.equal(actual.result.correct, true);
    assert.deepEqual(actual.state.pending, []);
    assert.deepEqual(actual.state.completed, [lesson.id]);
    assert.deepEqual(await send(fresh), actual);
    assert.equal((await send(delayed, 409)).code, 'stale_session');

    const latest = await home(server);
    assert.equal(latest.stateRevision, actual.stateRevision);
    assert.equal(latest.steps[0].lessonId, nextLesson.id);
    assert.ok(!latest.steps.some(step => step.kind === 'errors'));
    const exported = await request(server, exportPath);
    assert.deepEqual(exported.attempts.map(({ id }) => id), [...savedExport.attempts.map(({ id }) => id), fresh.requestId]);
    assert.deepEqual(await request(isolated, exportPath), isolatedBefore);

    await server.stop();
    server = await launch(root, restored, port);
    const reopened = await home(server);
    assert.notEqual(reopened.attemptContext, latest.attemptContext);
    assert.equal(reopened.stateRevision, latest.stateRevision);
    assert.deepEqual(reopened.steps, latest.steps);
    assert.deepEqual(await request(server, exportPath), exported);
  } finally {
    await Promise.all([server?.stop(), isolated?.stop()]);
    await rm(workspace, { force: true, recursive: true, maxRetries: 3 });
  }
});
