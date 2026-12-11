import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { launch } from '../scripts/qa-server.mjs';
import { backupProfile, restoreProfile } from '../lib/backup.mjs';
import { progressFilename } from '../lib/profile.mjs';

const root = resolve(import.meta.dirname, '..');
const catalog = JSON.parse(await readFile(join(root, 'knowledge', 'recovery-transfer.json'), 'utf8'));
const check = catalog.units[0];
const skills = ['grammar', 'reading', 'writing'];
const dueDelay = 72 * 60 * 60 * 1000;
const today = 'study-plan?mode=today';
const blocks = await Promise.all(skills.map(async skill => {
  const file = join(root, 'knowledge', 'recovery-n5-reference-' + skill + '.json');
  return JSON.parse(await readFile(file, 'utf8')).blocks[0];
}));

async function request(server, path, body, status = 200) {
  const response = await fetch(server.url + '/api/' + path, body === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await response.json();
  assert.equal(response.status, status, JSON.stringify(data));
  assert.equal(response.headers.get('cache-control'), 'no-store');
  return data;
}

const scheduled = schedule => schedule.find(row => row.exerciseId === check.exercise.id);

test('Отложенная проверка N5 после трёх блоков появляется в «Сегодня» один раз и переживает восстановление', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-recovery-transfer-http-'));
  const profile = join(workspace, 'profile');
  const peerProfile = join(workspace, 'peer');
  let server = await launch(root, profile);
  let peer;
  const get = path => request(server, path);
  const post = (path, data, status) => request(server, path, data, status);
  try {
    const { profileId } = await get('session');
    const snapshot = await get('progress/export');
    const initial = await get('transfers');
    const attempt = {
      profileId, version: initial.version, checkVersion: catalog.version,
      exerciseId: check.exercise.id, answer: check.exercise.answers[0],
    };
    assert.equal(scheduled(initial.schedule), undefined);
    await post('transfers', { ...attempt, requestId: randomUUID() }, 409);

    const firstPractice = [];
    for (const [index, published] of blocks.entries()) {
      const { block } = await get('recovery-practice?block=' + published.id);
      const payload = {
        profileId, blockId: block.id, version: block.version, exerciseId: block.exercise.id,
        requestId: randomUUID(), answer: published.exercise.answers[0],
      };
      if (published.skillId === 'writing') {
        const unlisted = await post('recovery-practice', { ...payload, requestId: randomUUID(),
          answer: '私にはそう見えます。' });
        assert.equal(unlisted.feedback.status, 'review');
        assert.equal(unlisted.delayedCheck.status, 'locked');
      }
      const outcome = await post('recovery-practice', payload);
      firstPractice.push({ ...payload, at: outcome.feedback.createdAt });
      assert.equal(outcome.feedback.status, 'correct');
      assert.equal(outcome.delayedCheck.status, index < blocks.length - 1 ? 'locked' : 'waiting');
    }

    const waiting = scheduled((await get('transfers')).schedule);
    assert.equal(waiting.status, 'waiting');
    const newest = Math.max(...firstPractice.map(item => Date.parse(item.at)));
    assert.equal(waiting.dueAt, new Date(newest + dueDelay).toISOString());
    assert.equal((await get(today)).transfers.nextDueAt, waiting.dueAt);
    assert.ok(!(await get(today)).steps.some(step => step.kind === 'transfers'));
    await post('transfers', { ...attempt, requestId: randomUUID() }, 409);
    const repeatPractice = await post('recovery-practice', { ...firstPractice[2], requestId: randomUUID() });
    assert.equal(repeatPractice.delayedCheck.dueAt, waiting.dueAt);

    await server.stop();
    const latestFirst = new Date(Date.now() - dueDelay - 3000).toISOString();
    {
      using database = new DatabaseSync(join(profile, progressFilename));
      const change = database.prepare('UPDATE recovery_practice_attempts SET created_at = ? WHERE request_id = ?');
      for (const { requestId } of firstPractice) assert.equal(change.run(latestFirst, requestId).changes, 1);
    }
    server = await launch(root, profile);
    const plan = await get(today);
    assert.deepEqual(plan.transfers, { due: 1, nextDueAt: null });
    assert.equal(plan.steps.filter(step => step.kind === 'transfers').length, 1);
    assert.equal(plan.steps[0].kind, 'transfers');
    assert.equal(plan.steps[0].limit, 1);
    const opened = await get('transfers');
    assert.equal(scheduled(opened.schedule).status, 'due');
    const unit = opened.units.find(item => item.id === check.topicId);
    assert.deepEqual(unit.examples, []);
    assert.equal(unit.exercises[0].checkVersion, catalog.version);
    assert.equal(Object.hasOwn(unit.exercises[0], 'answers'), false);
    assert.equal(Object.hasOwn(unit.exercises[0], 'explanation'), false);
    peer = await launch(root, peerProfile);
    assert.equal(scheduled((await request(peer, 'transfers')).schedule), undefined);
    await request(peer, 'transfers', { ...attempt, requestId: randomUUID() }, 409);
    await post('transfers', { ...attempt, checkVersion: 'other-version', requestId: randomUUID() }, 409);
    await post('transfers', { ...attempt, answer: 'Слишком далеко', requestId: randomUUID() }, 400);

    const unknownAnswer = 'あのマフラーの持ち主はどなたですか。';
    const pending = { ...attempt, answer: unknownAnswer, requestId: randomUUID() };
    const review = await post('transfers', pending);
    assert.deepEqual(review.result, { correct: false, status: 'review' });
    assert.ok(!review.solvedIds.includes(check.exercise.id));
    assert.deepEqual(await post('transfers', pending), review);
    const afterReview = await get('transfers');
    assert.equal(scheduled(afterReview.schedule).status, 'due');
    assert.equal(scheduled(afterReview.schedule).result.status, 'review');
    assert.equal(JSON.stringify(afterReview.schedule).includes(unknownAnswer), false);
    assert.equal(afterReview.units.find(item => item.id === unit.id).review.answer, unknownAnswer);
    const reviewedExport = await get('progress/export');
    assert.equal(reviewedExport.recoveryTransfers.attempts.length, 1);
    assert.equal(JSON.stringify(reviewedExport).includes(unknownAnswer), false);
    let activity = await get('study-activity?timeZone=UTC');
    const date = scheduled(afterReview.schedule).result.createdAt.slice(0, 10);
    assert.equal(activity.days.find(day => day.date === date).delayedChecks.review, 1);

    const correct = { ...attempt, requestId: randomUUID() };
    const accepted = await post('transfers', correct);
    assert.equal(accepted.result.status, 'independent');
    assert.ok(accepted.solvedIds.includes(check.exercise.id));
    assert.deepEqual(await post('transfers', correct), accepted);
    await post('transfers', { ...correct, requestId: randomUUID() }, 409);
    assert.ok(!(await get(today)).steps.some(step => step.kind === 'transfers'));
    const completed = scheduled((await get('transfers')).schedule);
    assert.equal(completed.status, 'complete');
    const history = await get('progress/export');
    assert.deepEqual(history.recoveryTransfers.attempts.map(({ status }) => status), ['review', 'independent']);
    assert.deepEqual(history.memory, snapshot.memory);
    assert.deepEqual(history.attempts, snapshot.attempts);
    activity = await get('study-activity?timeZone=UTC');
    const completionDay = activity.days.find(day => day.date === completed.result.createdAt.slice(0, 10));
    assert.equal(completionDay.delayedChecks.independent, 1);
    assert.equal(completionDay.delayedChecks.review, 0);

    const backup = join(workspace, 'backup');
    const restoredProfile = join(workspace, 'restored');
    await backupProfile(profile, backup);
    await restoreProfile(backup, restoredProfile);
    await server.stop();
    server = await launch(root, restoredProfile);
    assert.deepEqual(scheduled((await get('transfers')).schedule), completed);
    assert.deepEqual(await get('progress/export'), history);
    assert.ok(!(await get(today)).steps.some(step => step.kind === 'transfers'));
  } finally {
    await Promise.all([server?.stop(), peer?.stop()]);
    await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
  }
});
