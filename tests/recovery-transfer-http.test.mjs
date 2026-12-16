import { planChange } from './fixtures/plan.mjs';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { launch } from '../scripts/qa-server.mjs';
import { practiceBinding } from './fixtures/recovery-practice.mjs';
import { backupProfile, restoreProfile } from '../lib/backup.mjs';
import { progressFilename } from '../lib/profile.mjs';

const root = resolve(import.meta.dirname, '..');
const catalog = JSON.parse(await readFile(join(root, 'knowledge', 'recovery-transfer.json'), 'utf8'));
const check = catalog.units[0];
const skills = ['grammar', 'reading', 'writing'];
const dueDelay = 72 * 60 * 60 * 1000;
const today = 'study-plan?mode=today';
const practiceBlocks = topic => Promise.all(skills.map(async skill => {
  const file = join(root, 'knowledge', 'recovery-n5-' + topic + '-' + skill + '.json');
  return JSON.parse(await readFile(file, 'utf8')).blocks[0];
}));
const blocks = await practiceBlocks('reference');

async function request(server, path, body, status = 200, method = 'POST') {
  const response = await fetch(server.url + '/api/' + path, body === undefined ? undefined : {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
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
      profileId, attemptRevision: 0, attemptContext: initial.attemptContext, version: initial.version, checkVersion: catalog.version,
      exerciseId: check.exercise.id, answer: check.exercise.answers[0],
    };
    assert.equal(scheduled(initial.schedule), undefined);
    await post('transfers', { ...attempt, requestId: randomUUID() }, 409);

    const firstPractice = [];
    for (const [index, published] of blocks.entries()) {
      const path = 'recovery-practice?block=' + published.id;
      const view = await get(path);
      const { block } = view;
      const payload = {
        profileId, blockId: block.id, version: block.version, exerciseId: block.exercise.id,
        requestId: randomUUID(), answer: published.exercise.answers[0], ...practiceBinding(view),
      };
      if (published.skillId === 'writing') {
        const unlisted = await post('recovery-practice', { ...payload, requestId: randomUUID(),
          answer: '私にはそう見えます。' });
        assert.equal(unlisted.feedback.status, 'review');
        assert.equal(unlisted.delayedCheck.status, 'locked');
        Object.assign(payload, practiceBinding(await get(path)));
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
    const repeatedBlock = firstPractice[2];
    const ready = await get('recovery-practice?block=' + repeatedBlock.blockId);
    const repeatPractice = await post('recovery-practice', {
      ...repeatedBlock, requestId: randomUUID(), ...practiceBinding(ready),
    });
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
    await post('transfers', { ...attempt, requestId: randomUUID() }, 409);
    attempt.attemptContext = opened.attemptContext;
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
    await post('transfers', { ...attempt, activeAnswerMs: 900_001, requestId: randomUUID() }, 400);

    const unknownAnswer = 'あのマフラーの持ち主はどなたですか。';
    const promptSha256 = createHash('sha256').update(unit.exercises[0].prompt, 'utf8').digest('hex');
    const pending = { ...attempt, answer: unknownAnswer, requestId: randomUUID(), activeAnswerMs: 3000,
      prompt: 'Подменённое условие', promptSha256: '0'.repeat(64) };
    const review = await post('transfers', pending);
    assert.deepEqual(review.result, { correct: false, status: 'review' });
    assert.ok(!review.solvedIds.includes(check.exercise.id));
    assert.deepEqual(await post('transfers', { ...pending, activeAnswerMs: 12_000 }), review);
    await post('transfers', { ...pending, requestId: randomUUID() }, 409);
    const afterReview = await get('transfers');
    attempt.attemptRevision = afterReview.attemptRevisions[attempt.exerciseId];
    assert.equal(attempt.attemptRevision, 1);
    assert.equal(scheduled(afterReview.schedule).status, 'due');
    assert.equal(scheduled(afterReview.schedule).result.status, 'review');
    assert.equal(JSON.stringify(afterReview.schedule).includes(unknownAnswer), false);
    assert.equal(afterReview.units.find(item => item.id === unit.id).review.answer, unknownAnswer);
    const reviewedExport = await get('progress/export');
    assert.equal(reviewedExport.recoveryTransfers.attempts.length, 1);
    assert.equal(reviewedExport.recoveryTransfers.attempts[0].activeAnswerMs, 3000);
    assert.equal(reviewedExport.recoveryTransfers.attempts[0].promptSha256, promptSha256);
    assert.equal(JSON.stringify(reviewedExport).includes(unknownAnswer), false);
    let activity = await get('study-activity?timeZone=UTC');
    const date = scheduled(afterReview.schedule).result.createdAt.slice(0, 10);
    const reviewDay = activity.days.find(day => day.date === date);
    assert.equal(reviewDay.delayedChecks.review, 1);
    assert.equal(reviewDay.delayedChecks.activeMs, 3000);
    assert.deepEqual(reviewDay.answerTime, { attempts: 1, activeMs: 3000 });
    const { workload } = await get('n5-workload?timeZone=UTC');
    assert.deepEqual(workload.lessons.topicDelayedTime, { count: 1, samples: 1, days: 1, estimate: null });

    const correct = { ...attempt, requestId: randomUUID(), activeAnswerMs: 5000 };
    const accepted = await post('transfers', correct);
    assert.equal(accepted.result.status, 'independent');
    assert.ok(accepted.solvedIds.includes(check.exercise.id));
    assert.deepEqual(await post('transfers', correct), accepted);
    await post('transfers', { ...correct, requestId: randomUUID() }, 409);
    assert.ok(!(await get(today)).steps.some(step => step.kind === 'transfers'));
    const completed = scheduled((await get('transfers')).schedule);
    assert.equal(completed.status, 'complete');
    const history = await get('progress/export');
    assert.deepEqual(history.recoveryTransfers.attempts.map(({ status, activeAnswerMs, promptSha256 }) =>
      [status, activeAnswerMs, promptSha256]), [['review', 3000, promptSha256], ['independent', 5000, promptSha256]]);
    assert.deepEqual(history.memory, snapshot.memory);
    assert.deepEqual(history.attempts, snapshot.attempts);
    activity = await get('study-activity?timeZone=UTC');
    const completionDay = activity.days.find(day => day.date === completed.result.createdAt.slice(0, 10));
    assert.equal(completionDay.delayedChecks.independent, 1);
    assert.equal(completionDay.delayedChecks.review, 0);
    assert.equal(completionDay.delayedChecks.activeMs, 5000);
    assert.equal(activity.days.reduce((total, day) => total + (day.answerTime?.activeMs ?? 0), 0), 8000);
    assert.equal(activity.pace.periods[30].find(item => item.kind === 'topicDelayed').samples, 1);

    const backup = join(workspace, 'backup');
    const restoredProfile = join(workspace, 'restored');
    await backupProfile(profile, backup);
    await restoreProfile(backup, restoredProfile);
    await server.stop();
    server = await launch(root, restoredProfile);
    assert.deepEqual(scheduled((await get('transfers')).schedule), completed);
    assert.deepEqual(await get('progress/export'), history);
    assert.deepEqual((await get('study-activity?timeZone=UTC')).pace, activity.pace);
    assert.ok(!(await get(today)).steps.some(step => step.kind === 'transfers'));
  } finally {
    await Promise.all([server?.stop(), peer?.stop()]);
    await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('Двенадцать проверок N5 делят бюджет «Сегодня» и сохраняются под своими версиями', async () => {
  const profile = await mkdtemp(join(tmpdir(), 'nihongo-recovery-joint-transfers-'));
  const suffixes = [
    'location', 'preference', 'invitation', 'journey', 'routine', 'identity',
    'comparison', 'quantity', 'adjective', 'means', 'place',
  ];
  const loaded = await Promise.all(suffixes.map(async suffix => JSON.parse(await readFile(
    join(root, 'knowledge', 'recovery-transfer-' + suffix + '.json'), 'utf8'))));
  const catalogs = [...loaded, catalog];
  const exercises = new Set(catalogs.map(item => item.units[0].exercise.id));
  const newBlocks = await Promise.all(suffixes.map(practiceBlocks));
  const topicChecks = schedule => schedule.filter(row => exercises.has(row.exerciseId));
  let server = await launch(root, profile);
  const get = path => request(server, path);
  const post = (path, data, status) => request(server, path, data, status);
  const assertWorkload = async (status, count) => {
    const snapshot = await get('n5-workload?timeZone=Asia%2FKrasnoyarsk');
    assert.equal(snapshot.workload.lessons.topicDelayed, count);
    for (const { units: [authored] } of catalogs) {
      const { topicTransfer } = snapshot.topics.find(topic => topic.id === authored.topicId);
      assert.equal(topicTransfer.id, authored.exercise.id);
      assert.equal(topicTransfer.status, status);
    }
  };
  try {
    const { profileId } = await get('session');
    const practiceRequests = [];
    for (const published of [...blocks, ...newBlocks.flat()]) {
      const view = await get('recovery-practice?block=' + published.id);
      const { block } = view;
      const requestId = randomUUID();
      const result = await post('recovery-practice', {
        profileId, blockId: block.id, version: block.version, exerciseId: block.exercise.id,
        requestId, answer: published.exercise.answers[0], ...practiceBinding(view),
      });
      assert.equal(result.feedback.status, 'correct');
      practiceRequests.push(requestId);
    }
    const waiting = (await get('transfers')).schedule;
    assert.deepEqual(topicChecks(waiting).map(row => row.status), Array(catalogs.length).fill('waiting'));
    await assertWorkload('waiting', catalogs.length);

    await server.stop();
    {
      const dayMs = 86_400_000;
      const now = Date.now();
      const then = new Date(now - 7 * dayMs).toISOString();
      using database = new DatabaseSync(join(profile, progressFilename));
      const age = database.prepare('UPDATE recovery_practice_attempts SET created_at = ? WHERE request_id = ?');
      for (const id of practiceRequests) assert.equal(age.run(then, id).changes, 1);
      const saveReview = database.prepare(`
        INSERT INTO recovery_transfer_attempts
          (request_id, topic_id, exercise_id, content_version, answer_sha256, status, review_answer, created_at)
        VALUES (?, ?, ?, ?, 'fixture-hash', 'review', 'テスト', ?)
      `);
      const saveTime = database.prepare('INSERT INTO recovery_transfer_answer_times (request_id, active_ms) VALUES (?, ?)');
      for (const [index, { version, units: [authored] }] of catalogs.slice(0, 5).entries()) {
        const requestId = randomUUID();
        const date = new Date(now - (1 + index % 3) * dayMs).toISOString();
        saveReview.run(requestId, authored.topicId, authored.exercise.id, version, date);
        saveTime.run(requestId, (index + 1) * 1000);
      }
      const { units: [authored] } = catalogs[0];
      const retired = randomUUID();
      saveReview.run(retired, authored.topicId, authored.exercise.id, 'retired-workload-test-v1', then);
      saveTime.run(retired, 80_000);
    }
    server = await launch(root, profile);
    const shortPlan = await request(server, today, await planChange(server, 10), 200, 'PUT');
    assert.deepEqual(shortPlan.transfers, { due: catalogs.length, nextDueAt: null });
    await assertWorkload('due', catalogs.length);
    const { workload } = await get('n5-workload?timeZone=UTC');
    assert.deepEqual(workload.lessons.topicDelayedTime, {
      count: 12, samples: 5, days: 3, estimate: { medianMs: 36_000, lowerMs: 24_000, upperMs: 48_000 },
    });
    assert.equal(workload.lessons.delayed.samples, 0);
    const activity = await get('study-activity?timeZone=UTC');
    assert.equal(activity.pace.periods[30].find(item => item.kind === 'topicDelayed').samples, 6);
    const plannedChecks = shortPlan.steps.filter(step => step.kind === 'transfers');
    assert.equal(plannedChecks.length, 1);
    assert.equal(plannedChecks[0].limit, 5);
    assert.equal(plannedChecks[0].limit + shortPlan.deferred.transfers, catalogs.length);
    const opened = await get('transfers');
    const resolved = [];
    for (const { version, units: [authored] } of catalogs) {
      const { exercises: [exercise], examples } = opened.units.find(unit => unit.id === authored.topicId);
      assert.deepEqual(examples, []);
      assert.equal(exercise.checkVersion, version);
      assert.equal(Object.hasOwn(exercise, 'answers'), false);
      const attempt = {
        profileId, attemptRevision: opened.attemptRevisions[exercise.id], attemptContext: opened.attemptContext, version: opened.version, checkVersion: version,
        exerciseId: exercise.id, answer: authored.exercise.answers[0], requestId: randomUUID(),
      };
      const otherVersion = catalogs.find(item => item.version !== version).version;
      await post('transfers', { ...attempt, checkVersion: otherVersion }, 409);
      if (authored.exercise.id === 'recovery-transfer-n5-location') {
        const answer = 'ベンチのすぐ近くに猫が一匹います。ケージは椅子の裏側です。';
        const pending = await post('transfers', { ...attempt, answer, requestId: randomUUID() });
        assert.equal(pending.result.status, 'review');
        attempt.attemptRevision = pending.attemptRevision;
        assert.equal((await get(today)).transfers.due, catalogs.length);
      }
      const result = await post('transfers', attempt);
      assert.equal(result.result.status, 'independent');
      assert.deepEqual(await post('transfers', attempt), result);
      resolved.push({ topicId: authored.topicId, version });
      assert.equal((await get(today)).transfers?.due ?? 0, catalogs.length - resolved.length);
    }
    await server.stop();
    server = await launch(root, profile);
    assert.equal((await get(today)).minutes, 10);
    const history = (await get('progress/export')).recoveryTransfers.attempts.filter(row => row.status === 'independent');
    assert.deepEqual(history.map(({ topicId, version }) => ({ topicId, version })), resolved);
    assert.deepEqual(topicChecks((await get('transfers')).schedule).map(row => row.status),
      Array(catalogs.length).fill('complete'));
    await assertWorkload('complete', 0);
  } finally {
    await server?.stop();
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('N2 и N1 назначают отложенное письмо по своим навыкам и сохраняют разбор и результат', async () => {
  const profile = await mkdtemp(join(tmpdir(), 'nihongo-advanced-writing-transfer-'));
  const loadCatalog = async file => JSON.parse(await readFile(join(root, 'knowledge', file), 'utf8'));
  let server;
  const get = path => request(server, path);
  const post = (path, data, status) => request(server, path, data, status);
  try {
    const [checks, advanced, expansion] = await Promise.all([
      loadCatalog('recovery-transfer-advanced-writing.json'),
      loadCatalog('recovery-practice-advanced.json'),
      loadCatalog('recovery-expansion-n3-n1.json'),
    ]);
    const [n2, n1] = checks.units;
    const authored = [
      [n2, ['grammar', 'reading', 'writing']], [n1, ['reading', 'writing']],
    ];
    const unknown = '試行では平日に待ち時間が短くなったものの、他館や休日まで同じ結果になるかは確認されていません。';
    server = await launch(root, profile);
    const { profileId } = await get('session');
    const before = await get('progress/export');
    let { version, attemptContext, attemptRevisions } = await get('transfers');
    const answerPayload = ({ exercise }, answer = exercise.answers[0]) => ({
      profileId, attemptContext, attemptRevision: attemptRevisions[exercise.id] ?? 0, version, checkVersion: checks.version, exerciseId: exercise.id, requestId: randomUUID(), answer,
    });
    const row = (snapshot, unit) => snapshot.schedule.find(item => item.exerciseId === unit.exercise.id);
    const toAge = [];
    for (const [unit, requiredSkills] of authored) {
      assert.equal(row(await get('transfers'), unit), undefined);
      await post('transfers', answerPayload(unit), 409);
      const first = [];
      for (const [index, skill] of requiredSkills.entries()) {
        const published = [...advanced.blocks, ...expansion.blocks].find(block =>
          block.topicId === unit.topicId && block.skillId === skill);
        const view = await get('recovery-practice?block=' + published.id);
        const { block } = view;
        const payload = { profileId, blockId: block.id, version: block.version, exerciseId: block.exercise.id,
          answer: published.exercise.answers[0], requestId: randomUUID(), ...practiceBinding(view) };
        const recorded = await post('recovery-practice', payload);
        assert.equal(recorded.feedback.status, 'correct');
        assert.deepEqual(recorded.delayedCheck.requiredSkills, requiredSkills);
        assert.equal(recorded.delayedCheck.status, index < requiredSkills.length - 1 ? 'locked' : 'waiting');
        first.push({ ...payload, at: recorded.feedback.createdAt });
      }
      const dueAt = new Date(Math.max(...first.map(item => Date.parse(item.at))) + dueDelay).toISOString();
      assert.equal(row(await get('transfers'), unit).dueAt, dueAt);
      await post('transfers', answerPayload(unit), 409);
      const repeatedBlock = first.at(-1);
      const ready = await get('recovery-practice?block=' + repeatedBlock.blockId);
      const repeat = await post('recovery-practice', {
        ...repeatedBlock, requestId: randomUUID(), ...practiceBinding(ready),
      });
      assert.equal(repeat.delayedCheck.dueAt, dueAt);
      toAge.push(...first.map(({ requestId }) => requestId));
    }
    assert.ok(!(await get(today)).steps.some(step => step.kind === 'transfers'));
    await server.stop();
    {
      using database = new DatabaseSync(join(profile, progressFilename));
      const earlier = new Date(Date.now() - dueDelay - 5000).toISOString();
      const update = database.prepare('UPDATE recovery_practice_attempts SET created_at = ? WHERE request_id = ?');
      for (const id of toAge) assert.equal(update.run(earlier, id).changes, 1);
    }
    server = await launch(root, profile);
    const due = await get('transfers');
    assert.deepEqual((await get(today)).transfers, { due: 2, nextDueAt: null });
    for (const [unit] of authored) {
      assert.equal(row(due, unit).status, 'due');
      const publicUnit = due.units.find(item => item.id === unit.topicId);
      assert.equal(publicUnit.intro, unit.intro);
      assert.deepEqual(publicUnit.exercises[0], { id: unit.exercise.id, kind: 'input',
        prompt: unit.exercise.prompt, ja: '', checkVersion: checks.version, multiline: true });
    }
    attemptContext = due.attemptContext;
    const reviewPayload = answerPayload(n1, unknown);
    const review = await post('transfers', reviewPayload);
    assert.deepEqual(review.result, { correct: false, status: 'review' });
    assert.deepEqual(await post('transfers', reviewPayload), review);
    await server.stop();
    server = await launch(root, profile);
    const reopened = await get('transfers');
    ({ attemptContext, attemptRevisions } = reopened);
    assert.equal(row(reopened, n1).result.status, 'review');
    assert.equal(reopened.units.find(item => item.id === n1.topicId).review.answer, unknown);
    assert.equal(row(reopened, n2).status, 'due');
    for (const [index, [unit]] of authored.entries()) {
      const accepted = await post('transfers', answerPayload(unit, unit.exercise.answers[1]));
      assert.equal(accepted.result.status, 'independent');
      assert.equal(row(await get('transfers'), unit).status, 'complete');
      assert.equal((await get(today)).transfers?.due ?? 0, authored.length - index - 1);
    }
    const history = await get('progress/export');
    assert.deepEqual(history.recoveryTransfers.attempts.map(({ topicId, status }) => [topicId, status]), [
      [n1.topicId, 'review'], [n2.topicId, 'independent'], [n1.topicId, 'independent'],
    ]);
    assert.deepEqual(history.memory, before.memory);
    assert.deepEqual(history.attempts, before.attempts);
  } finally {
    await server?.stop();
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  }
});
