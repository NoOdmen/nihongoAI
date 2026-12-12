import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { backupProfile, restoreProfile } from '../lib/backup.mjs';
import { progressFilename } from '../lib/profile.mjs';
import { migrateProgress } from '../lib/schema.mjs';
import { launch } from '../scripts/qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const path = 'cards/candidates';

async function request(server, endpoint, body) {
  const response = await fetch(`${server.url}/api/${endpoint}`, body === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: response.status, data: await response.json() };
}

function context({ profileId, attemptContext }) {
  return { profileId, attemptContext };
}

function decide(snapshot, candidate, action) {
  return { ...context(snapshot), action, requestId: randomUUID(),
    candidateId: candidate.id, candidateRevision: candidate.candidateRevision };
}

function setLimit(snapshot, dailyLimit) {
  return { ...context(snapshot), action: 'set-limit', requestId: randomUUID(), dailyLimit, limitRevision: snapshot.limitRevision };
}

test('предложения из прежнего профиля сохраняются после миграции, работы двух серверов и восстановления', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nihongo-candidates-http-'));
  const backup = join(directory, 'backup');
  const restored = join(directory, 'restored');
  let first, second, recovered;
  try {
    const seed = randomUUID();
    const database = new DatabaseSync(join(directory, progressFilename));
    try {
      migrateProgress(database);
      database.exec(`
        DROP TABLE sensei_listening_preferences;
        DROP TABLE sensei_preferences;
        DROP TABLE sensei_conversation_hints;
        DROP TABLE sensei_conversation_practice_attempts;
        DROP TABLE sensei_conversation_attempts;
        DROP TABLE sensei_conversation_sessions;
        DROP TABLE sensei_cafe_attempts;
        DROP TABLE recovery_practice_attempts;
        DROP TABLE recovery_events;
        DROP TABLE lesson_route_events;
        DROP TABLE lesson_route_preferences;
        DROP TABLE transfer_attempts;
        DROP TABLE foundation_attempts;
        DROP TABLE learning_entry;
        DROP TABLE flashcard_candidates;
        DROP TABLE flashcard_candidate_preferences;
        ALTER TABLE attempts DROP COLUMN active_answer_ms;
        PRAGMA user_version = 10;
      `);
      database.prepare(`INSERT INTO attempts
        (request_id, exercise_id, mode, correct, created_at, content_version, scope_id)
        VALUES (?, 'introductions-topic', 'lesson', 1, '2026-01-02T03:04:05.000Z', 'starter-v1', 'introductions')`).run(seed);
    } finally {
      database.close();
    }

    first = await launch(root, directory);
    second = await launch(root, directory);
    assert.equal((await request(first, `${path}?limit=101`)).status, 400);
    assert.equal((await request(first, path, { action: 'set-limit', requestId: randomUUID(), dailyLimit: 101 })).status, 400);
    const initial = await request(first, path);
    assert.equal(initial.status, 200);
    const { candidates, workload } = initial.data;
    assert.ok(candidates.length > 2);
    assert.ok(candidates.some(card => card.prompt === 'はじめまして。ミラです。'));
    assert.deepEqual(new Set(candidates.map(card => card.lessonId)), new Set(['introductions']));
    assert.equal(workload.forecast.length, 7);
    assert.equal(workload.dueToday, 1);
    assert.equal((await request(first, `${path}?limit=1&offset=1`)).data.candidates[0].id, candidates[1].id);
    const currentCards = (await request(first, 'cards')).data.cards;
    assert.deepEqual(currentCards.map(card => card.id), ['card-introductions-topic']);

    assert.equal((await request(first, path, setLimit(initial.data, 2))).status, 200);
    const secondView = (await request(second, path)).data;
    assert.equal(secondView.profileId, initial.data.profileId);
    assert.notEqual(secondView.attemptContext, initial.data.attemptContext);
    const approvals = [decide(initial.data, candidates[0], 'approve'), decide(secondView, secondView.candidates[1], 'approve')];
    const outcomes = await Promise.all([request(first, path, approvals[0]), request(second, path, approvals[1])]);
    assert.deepEqual(outcomes.map(result => result.status).sort(), [200, 409]);
    const winner = outcomes.findIndex(result => result.status === 200);
    const result = outcomes[winner];
    const cardId = result.data.cardId;
    const acceptingServer = [first, second][winner];
    const peerServer = [second, first][winner];
    const peerView = [secondView, initial.data][winner];
    assert.deepEqual(await request(acceptingServer, path, approvals[winner]), result);
    assert.equal((await request(peerServer, path, approvals[winner])).data.code, 'stale_session');
    assert.deepEqual(await request(peerServer, path, { ...approvals[winner], ...context(peerView), receiptOnly: true }), result);
    const approvedCard = await request(first, `cards/editor?cardId=${cardId}`);
    assert.equal(approvedCard.data.card.prompt, candidates[winner].prompt);
    assert.equal(approvedCard.data.card.sourceLabel, candidates[winner].sourceLabel);
    const afterApproval = (await request(first, path)).data.workload;
    assert.equal(afterApproval.activatedToday, 1);
    assert.equal(afterApproval.dueToday, 2);
    assert.equal(afterApproval.remaining, 0);

    const dismissed = decide(secondView, secondView.candidates[2], 'dismiss');
    assert.equal((await request(second, path, dismissed)).status, 200);
    const savedExport = (await request(first, 'progress/export')).data.memory.candidates;
    assert.equal(savedExport.dailyLimit, 2);
    assert.ok(savedExport.candidates.every(candidate => candidate.introducedByAttempt === seed));
    assert.equal(savedExport.candidates.find(candidate => candidate.cardId === cardId).decision, 'approved');
    assert.equal(savedExport.candidates.find(candidate => candidate.id === dismissed.candidateId).decision, 'dismissed');
    await backupProfile(directory, backup);
    await restoreProfile(backup, restored);
    recovered = await launch(root, restored);
    assert.deepEqual((await request(recovered, 'progress/export')).data.memory.candidates, savedExport);
    const recoveredView = (await request(recovered, path)).data;
    assert.equal(recoveredView.profileId, initial.data.profileId);
    assert.equal((await request(recovered, path, approvals[winner])).data.code, 'stale_session');
    assert.deepEqual(await request(recovered, path, { ...approvals[winner], ...context(recoveredView), receiptOnly: true }), result);
  } finally {
    await Promise.all([first, second, recovered].filter(Boolean).map(server => server.stop()));
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('кандидаты и лимит остаются в своём профиле при А → Б → восстановленный А на одном адресе', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'nihongo-candidate-context-'));
  const original = join(directory, 'a');
  const other = join(directory, 'b');
  const backup = join(directory, 'backup');
  const restored = join(directory, 'restored');
  const opening = randomUUID();
  const legacyRequest = randomUUID();
  let server;
  t.after(async () => {
    await server?.stop();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  });
  const prepare = async profile => {
    await mkdir(profile);
    using db = new DatabaseSync(join(profile, progressFilename));
    migrateProgress(db);
    db.prepare(`INSERT INTO attempts (request_id, exercise_id, mode, correct, created_at, content_version, scope_id)
      VALUES (?, 'introductions-topic', 'lesson', 1, '2026-01-02T03:04:05.000Z', 'starter-v1', 'introductions')`).run(opening);
    db.prepare(`INSERT INTO flashcard_candidate_preferences (singleton, daily_limit) VALUES (1, 20)`).run();
    const fingerprint = createHash('sha256').update('20').digest('hex');
    db.prepare(`INSERT INTO card_mutation_requests (request_id, action, fingerprint, result_json)
      VALUES (?, 'candidate-set-limit', ?, '{"dailyLimit":20}')`).run(legacyRequest, fingerprint);
  };
  await Promise.all([prepare(original), prepare(other)]);
  server = await launch(root, original);
  const origin = server.url;
  const port = new URL(origin).port;
  let activeProfile = original;
  const switchProfile = async profile => {
    await server.stop();
    server = undefined;
    server = await launch(root, profile, port);
    activeProfile = profile;
    assert.equal(server.url, origin);
  };
  const list = async () => {
    const result = await request(server, path);
    assert.equal(result.status, 200);
    return result.data;
  };
  const post = input => request(server, path, input);
  const journal = () => {
    using db = new DatabaseSync(join(activeProfile, progressFilename), { readOnly: true, timeout: 5000 });
    return db.prepare(`SELECT rowid, request_id, action, fingerprint, result_json FROM card_mutation_requests ORDER BY rowid`).all();
  };
  const storable = async () => ({ memory: (await request(server, 'progress/export')).data.memory, journal: journal() });

  const first = await list();
  assert.equal(first.workload.dailyLimit, 20);
  assert.equal(first.candidates.length >= 3, true);
  const originalChoice = [decide(first, first.candidates[0], 'approve'), decide(first, first.candidates[1], 'dismiss'),
    setLimit(first, 0), setLimit(first, 20)];
  const before = await storable();
  await backupProfile(original, backup);
  for (const input of originalChoice.slice(0, 3)) assert.equal((await post(input)).status, 200);
  assert.equal((await list()).workload.dailyLimit, 0);

  const checkStale = async () => {
    const baseline = await storable();
    for (const input of originalChoice) {
      const result = await post(input);
      assert.equal(result.status, 409);
      assert.equal(result.data.code, 'stale_session');
    }
    assert.deepEqual(await storable(), baseline);
  };
  await switchProfile(other);
  const foreign = await list();
  assert.notEqual(foreign.profileId, first.profileId);
  assert.equal(foreign.limitRevision, first.limitRevision);
  assert.deepEqual(foreign.candidates, first.candidates);
  await checkStale();
  assert.equal((await list()).workload.dailyLimit, 20);

  await restoreProfile(backup, restored);
  await switchProfile(restored);
  const fresh = await list();
  assert.equal(fresh.profileId, first.profileId);
  assert.notEqual(fresh.attemptContext, first.attemptContext);
  assert.equal(fresh.limitRevision, first.limitRevision);
  assert.deepEqual(fresh.candidates, first.candidates);
  assert.deepEqual(await storable(), before);
  await checkStale();
  for (const input of originalChoice.slice(0, 3)) {
    assert.equal((await post({ ...input, ...context(fresh), receiptOnly: true })).status, 409);
  }
  const legacy = { ...context(fresh), action: 'set-limit', requestId: legacyRequest, dailyLimit: 20 };
  assert.equal((await post(legacy)).status, 409);
  assert.deepEqual(await post({ ...legacy, receiptOnly: true }), { status: 200, data: { dailyLimit: 20 } });
  const unbound = { action: 'set-limit', requestId: randomUUID(), dailyLimit: 0 };
  assert.equal((await post(unbound)).data.code, 'stale_session');
  assert.equal((await post({ ...unbound, ...context(fresh) })).data.code, 'stale_limit');
  assert.deepEqual(await storable(), before);

  const noop = setLimit(fresh, 20);
  const noopReceipt = await post(noop);
  assert.deepEqual(noopReceipt, { status: 200, data: { dailyLimit: 20 } });
  assert.deepEqual(await post(noop), noopReceipt);
  const afterNoop = await list();
  assert.ok(afterNoop.limitRevision > fresh.limitRevision);
  assert.deepEqual((await storable()).memory, before.memory);
  assert.equal(journal().length, before.journal.length + 1);
  assert.equal((await post(setLimit(fresh, 15))).data.code, 'stale_limit');

  const alternatives = [15, 17].map(limit => setLimit(afterNoop, limit));
  const replies = await Promise.all(alternatives.map(post));
  assert.deepEqual(replies.map(result => result.status).sort(), [200, 409]);
  const winner = replies.findIndex(result => result.status === 200);
  const acknowledged = await list();
  assert.equal(acknowledged.workload.dailyLimit, alternatives[winner].dailyLimit);
  assert.equal(journal().length, before.journal.length + 2);
  assert.deepEqual(await post(alternatives[winner]), replies[winner]);
  assert.equal((await post({ ...alternatives[winner], limitRevision: acknowledged.limitRevision })).status, 409);
  assert.equal((await post(setLimit(acknowledged, 20))).status, 200);
  assert.equal((await list()).workload.dailyLimit, 20);
  const journalAfterLimits = journal();
  assert.equal((await post(setLimit(afterNoop, 0))).data.code, 'stale_limit');
  assert.deepEqual(journal(), journalAfterLimits);

  const oldChoice = fresh.candidates[2];
  {
    using db = new DatabaseSync(join(restored, progressFilename), { timeout: 5000 });
    db.prepare('UPDATE flashcard_candidates SET source_version = ? WHERE id = ?').run('starter-v2', oldChoice.id);
  }
  const beforeStaleSource = await storable();
  for (const action of ['approve', 'dismiss']) {
    const stale = await post(decide(fresh, oldChoice, action));
    assert.equal(stale.status, 409);
    assert.equal(stale.data.code, 'changed');
  }
  assert.deepEqual(await storable(), beforeStaleSource);
  const latest = await list();
  const revised = latest.candidates.find(candidate => candidate.id === oldChoice.id);
  assert.notEqual(revised.candidateRevision, oldChoice.candidateRevision);
  const approval = decide(latest, revised, 'approve');
  const approved = await post(approval);
  assert.equal(approved.status, 200);
  assert.deepEqual(await post(approval), approved);
  const { candidateRevision: omittedRevision, ...unproven } = approval;
  assert.equal((await post({ ...unproven, receiptOnly: true })).status, 409);
  assert.equal((await post({ ...approval, requestId: randomUUID() })).status, 409);
  const difference = (await storable()).memory.cards.length - beforeStaleSource.memory.cards.length;
  assert.equal(difference, 1);
});
