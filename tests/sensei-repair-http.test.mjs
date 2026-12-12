import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { backupProfile, restoreProfile } from '../lib/backup.mjs';
import { launch } from '../scripts/qa-server.mjs';
import { bindAttempt } from './fixtures/attempt.mjs';

const root = resolve(import.meta.dirname, '..');
const repair = 'sensei-repair';
const originalExerciseId = 'introductions-topic';
const how = repair + '?exerciseId=' + originalExerciseId;
const day = 24 * 60 * 60 * 1000;

test('Разбор Sensei сохраняет исправление и назначает одну отдельную проверку в новой ситуации', async () => {
  const profile = await mkdtemp(join(tmpdir(), 'nihongo-repair-http-'));
  let server;
  try {
    server = await launch(root, profile);
    async function call(path, body, method = 'POST') {
      const options = body === undefined ? undefined : {
        method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      };
      const response = await fetch(server.url + '/api/' + path, options);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      return { status: response.status, data: await response.json() };
    }
    async function ok(path, body, method) {
      const { status, data } = await call(path, body, method);
      assert.equal(status, 200, JSON.stringify(data));
      return data;
    }
    const { profileId, repairExerciseIds } = await ok('session');
    assert.equal(repairExerciseIds.length, 9);
    const emptyQueue = await ok(repair);
    assert.equal(emptyQueue.profileId, profileId);
    assert.match(emptyQueue.attemptContext, /^[a-f0-9]{64}$/u);
    assert.deepEqual(emptyQueue.items, []);
    assert.equal((await call(how)).status, 409);
    const wrongOriginal = await bindAttempt(server.url,
      { requestId: randomUUID(), exerciseId: originalExerciseId, mode: 'lesson', answer: 'を' });
    assert.equal((await ok('attempts', wrongOriginal)).result.correct, false);
    await ok('attempts', await bindAttempt(server.url,
      { requestId: randomUUID(), exerciseId: 'diagnostic-introductions', mode: 'diagnostic', answer: 'を・です' }));
    const queue = await ok(repair);
    assert.deepEqual(queue.items.map(item => item.id), [originalExerciseId]);
    assert.equal(queue.items[0].kind, 'choice');
    assert.deepEqual(Object.keys(queue.items[0]).sort(), ['id', 'ja', 'kind', 'lessonTitle', 'options', 'prompt']);
    const { attemptContext: workspaceContext } = await ok('sensei-workspace');
    const recommendation = await ok('sensei-workspace', { profileId, attemptContext: workspaceContext,
      focus: 'review', scene: 'any', revision: 0 }, 'PUT');
    assert.equal(recommendation.recommendation.actionId, 'repair-errors');

    const before = await ok('progress/export');
    const alternative = await ok(how);
    assert.equal(alternative.exerciseId, originalExerciseId);
    assert.equal(alternative.attemptContext, queue.attemptContext);
    assert.equal(alternative.attemptRevision, queue.attemptRevisions[originalExerciseId]);
    assert.equal(alternative.stateRevision, (await ok(repair)).stateRevision);
    assert.equal(alternative.hint.example, '母も医者です。');
    assert.ok(!JSON.stringify(alternative).includes('私は高校生です'));
    assert.deepEqual(await ok(how), alternative);
    assert.equal((await call(repair + '?exerciseId=diagnostic-introductions')).status, 404);
    assert.deepEqual(await ok('progress/export'), before);

    const patch = { profileId, exerciseId: originalExerciseId, requestId: randomUUID(), answer: 'を',
      attemptContext: queue.attemptContext, attemptRevision: queue.attemptRevisions[originalExerciseId] };
    const missingContext = await call(repair, { ...patch, attemptContext: undefined });
    assert.equal(missingContext.status, 409);
    assert.equal(missingContext.data.code, 'stale_session');
    assert.equal((await call(repair, { ...patch, attemptRevision: undefined })).status, 409);
    assert.deepEqual(await ok('progress/export'), before);
    const competing = { ...patch, requestId: randomUUID() };
    const results = await Promise.all([call(repair, patch), call(repair, competing)]);
    assert.deepEqual(results.map(result => result.status).sort(), [200, 409]);
    const winner = results[0].status === 200 ? patch : competing;
    const wrong = results.find(result => result.status === 200).data;
    const replayWrong = await ok(repair, winner);
    assert.deepEqual(wrong, replayWrong);
    assert.equal(wrong.result.correct, false);
    assert.equal(wrong.followup, null);
    assert.equal(Object.hasOwn(wrong.result, 'expected'), false);
    assert.ok(wrong.stateRevision > queue.stateRevision);
    assert.ok(wrong.attemptRevisions[originalExerciseId] > patch.attemptRevision);
    assert.equal((await call(repair, { ...patch, profileId: randomUUID() })).status, 409);
    const afterWrong = await ok('progress/export');
    assert.equal(afterWrong.attempts.length, before.attempts.length + 1);
    assert.equal(afterWrong.attempts.at(-1).id, winner.requestId);
    assert.deepEqual(afterWrong.memory, before.memory);

    const correction = { ...patch, requestId: randomUUID(), answer: 'は',
      attemptRevision: wrong.attemptRevisions[originalExerciseId] };
    const [corrected, replayCorrected] = await Promise.all([ok(repair, correction), ok(repair, correction)]);
    assert.deepEqual(corrected, replayCorrected);
    assert.equal(corrected.result.correct, true);
    assert.deepEqual(corrected.items, []);
    assert.deepEqual(corrected.state.pending, ['diagnostic-introductions']);
    assert.ok(corrected.stateRevision > wrong.stateRevision);
    const deliveredLate = await ok(repair, winner);
    assert.deepEqual(deliveredLate.result, wrong.result);
    assert.equal(deliveredLate.stateRevision, corrected.stateRevision);
    assert.deepEqual(deliveredLate.items, corrected.items);
    assert.deepEqual(deliveredLate.state, corrected.state);
    assert.equal((await call(how)).status, 409);
    const after = await ok('progress/export');
    const anchor = after.attempts.find(item => item.id === correction.requestId);
    assert.deepEqual(after.attempts.slice(0, before.attempts.length), before.attempts);
    assert.equal(after.attempts.length, before.attempts.length + 2);
    assert.equal(anchor.mode, 'review');
    assert.deepEqual(corrected.followup, { exerciseId: 'sensei-repair-' + originalExerciseId + '-' + correction.requestId,
      status: 'waiting', dueAt: new Date(Date.parse(anchor.createdAt) + 3 * day).toISOString() });

    const waiting = await ok('transfers');
    const item = waiting.schedule.find(entry => entry.senseiRepair === originalExerciseId);
    assert.equal(item.status, 'waiting');
    assert.ok(!waiting.units.some(unit => unit.id === item.exerciseId));
    const followup = { profileId, attemptRevision: 0, attemptContext: waiting.attemptContext, version: waiting.version, exerciseId: item.exerciseId,
      answer: '姉は先生です。', requestId: randomUUID() };
    assert.equal((await call('transfers', followup)).status, 409);
    {
      using db = new DatabaseSync(join(profile, 'progress.sqlite'), { timeout: 5000 });
      db.prepare('UPDATE attempts SET created_at = ? WHERE request_id = ?')
        .run(new Date(Date.now() - 3 * day - 5000).toISOString(), correction.requestId);
    }
    await server.stop();
    server = await launch(root, profile);
    const aged = await ok('progress/export');
    const today = await ok('study-plan?mode=today');
    assert.equal(today.transfers.due, 1);
    const due = await ok('transfers');
    followup.attemptContext = due.attemptContext;
    const unit = due.units.find(entry => entry.id === item.exerciseId);
    assert.ok(unit);
    assert.equal(unit.exercises.length, 1);
    assert.equal(unit.exercises[0].id, followup.exerciseId);
    assert.ok(!JSON.stringify(unit).includes(followup.answer));
    const failure = await ok('transfers', { ...followup, requestId: randomUUID(), answer: '姉を先生です。' });
    assert.equal(failure.result.correct, false);
    assert.equal(Object.hasOwn(failure.result, 'expected'), false);
    assert.equal((await ok('study-plan?mode=today')).transfers.due, 1);
    assert.equal((await call('transfers', { ...followup, requestId: randomUUID(), answer: '姉を先生です。' })).status, 409);
    followup.attemptRevision = failure.attemptRevision;
    assert.equal(followup.attemptRevision, 1);
    const [passed, replayPassed] = await Promise.all([ok('transfers', followup), ok('transfers', followup)]);
    assert.deepEqual(passed, replayPassed);
    assert.equal(passed.result.correct, true);
    assert.ok(passed.solvedIds.includes(item.exerciseId));
    assert.equal((await call('transfers', { ...followup, requestId: randomUUID() })).status, 409);
    const final = await ok('progress/export');
    assert.deepEqual(final.attempts, aged.attempts);
    assert.deepEqual(final.memory, aged.memory);
    assert.deepEqual(final.transfers.attempts.map(({ contentVersion, correct }) => [contentVersion, correct]),
      [['sensei-repair-v1', false], ['sensei-repair-v1', true]]);
    assert.equal((await ok('transfers')).schedule.find(entry => entry.exerciseId === item.exerciseId).status, 'complete');
  } finally {
    await server?.stop();
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('Разбор Sensei отклоняет форму из поколения резервной копии при прежнем профиле и ревизии', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-repair-restore-'));
  const profile = join(workspace, 'profile');
  const backup = join(workspace, 'backup');
  const restored = join(workspace, 'restored');
  let server;
  const request = (path, body) => fetch(server.url + '/api/' + path, body && {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const read = async path => {
    const response = await request(path);
    assert.equal(response.status, 200);
    return response.json();
  };
  try {
    server = await launch(root, profile);
    const mistake = await bindAttempt(server.url, {
      requestId: randomUUID(), exerciseId: originalExerciseId, mode: 'lesson', answer: 'を',
    });
    assert.equal((await request('attempts', mistake)).status, 200);
    const queue = await read(repair);
    const before = await read('progress/export');
    const oldForm = { profileId: queue.profileId, attemptContext: queue.attemptContext,
      attemptRevision: queue.attemptRevisions[originalExerciseId], exerciseId: originalExerciseId, requestId: randomUUID(), answer: 'は' };
    await backupProfile(profile, backup);
    assert.equal((await request(repair, oldForm)).status, 200);
    assert.deepEqual((await read(repair)).items, []);
    await server.stop();
    await restoreProfile(backup, restored);
    server = await launch(root, restored);
    const current = await read(repair);
    assert.equal(current.profileId, oldForm.profileId);
    assert.equal(current.stateRevision, queue.stateRevision);
    assert.equal(current.attemptRevisions[originalExerciseId], oldForm.attemptRevision);
    assert.notEqual(current.attemptContext, oldForm.attemptContext);
    const stale = await request(repair, oldForm);
    assert.equal(stale.status, 409);
    assert.equal((await stale.json()).code, 'stale_session');
    assert.deepEqual(await read(repair), current);
    assert.deepEqual(await read('progress/export'), before);
    const renewed = await request(repair, { ...oldForm, requestId: randomUUID(), attemptContext: current.attemptContext });
    assert.equal(renewed.status, 200);
    assert.equal((await renewed.json()).result.correct, true);
  } finally {
    await server?.stop();
    await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
