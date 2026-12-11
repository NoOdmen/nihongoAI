import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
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

    const setLimit = { action: 'set-limit', requestId: randomUUID(), dailyLimit: 2 };
    assert.equal((await request(first, path, setLimit)).status, 200);
    const approvals = candidates.slice(0, 2).map(card => ({ action: 'approve', requestId: randomUUID(), candidateId: card.id }));
    const outcomes = await Promise.all([request(first, path, approvals[0]), request(second, path, approvals[1])]);
    assert.deepEqual(outcomes.map(result => result.status).sort(), [200, 409]);
    const winner = outcomes.findIndex(result => result.status === 200);
    const result = outcomes[winner];
    const cardId = result.data.cardId;
    assert.deepEqual(await request(second, path, approvals[winner]), result);
    const approvedCard = await request(first, `cards/editor?cardId=${cardId}`);
    assert.equal(approvedCard.data.card.prompt, candidates[winner].prompt);
    assert.equal(approvedCard.data.card.sourceLabel, candidates[winner].sourceLabel);
    const afterApproval = (await request(first, path)).data.workload;
    assert.equal(afterApproval.activatedToday, 1);
    assert.equal(afterApproval.dueToday, 2);
    assert.equal(afterApproval.remaining, 0);

    const dismissed = { action: 'dismiss', requestId: randomUUID(), candidateId: candidates[2].id };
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
    assert.deepEqual(await request(recovered, path, approvals[winner]), result);
  } finally {
    await Promise.all([first, second, recovered].filter(Boolean).map(server => server.stop()));
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
});
