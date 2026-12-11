import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { backupProfile, restoreProfile } from '../lib/backup.mjs';
import { progressFilename } from '../lib/profile.mjs';
import { migrateProgress, progressSchemaVersion } from '../lib/schema.mjs';

function seedV6(database) {
  // Reuse the unchanged tables and reconstruct the v6 flashcards definition.
  migrateProgress(database);
  database.exec(readFileSync(new URL('./fixtures/profile-flashcards-v6.sql', import.meta.url), 'utf8'));
  database.exec(`
    INSERT INTO attempts (sequence, request_id, exercise_id, mode, correct, created_at, content_version, scope_id)
    VALUES (5, 'attempt-5', 'exercise', 'lesson', 1, '2026-01-01', 'starter-v1', 'lesson');
    INSERT INTO fsrs_configs VALUES ('config', '{"test":true}');
    INSERT INTO flashcards
    VALUES ('card', 'lesson', 'exercise', 'starter-v1', '問', '答', 'attempt-5', 'config', 2, '2026-01-07', '{"due":7}');
    INSERT INTO flashcard_reviews
    VALUES (8, 'review-8', 'card', 'starter-v1', 0, 'config', 'good', '2026-01-02', '{"good":true}', '{}', '{"due":2}');
    INSERT INTO flashcard_review_corrections
    VALUES (13, 'correction-13', 8, 1, 'good', 'easy', '2026-01-02', '{"easy":true}', '{}');
  `);
}

function readHistory(database) {
  return {
    attempts: database.prepare(`SELECT sequence, request_id, exercise_id, mode, correct, created_at, content_version, scope_id
      FROM attempts`).all(),
    configs: database.prepare('SELECT * FROM fsrs_configs').all(),
    cards: database.prepare(`
      SELECT id, lesson_id, exercise_id, content_version, prompt, answer, introduced_by_attempt, config_id, revision, due_at, state_json
      FROM flashcards
    `).all(),
    reviews: database.prepare(`SELECT sequence, request_id, card_id, content_version, prior_revision, config_id,
      rating, reviewed_at, log_json, result_json, state_before_json FROM flashcard_reviews`).all(),
    corrections: database.prepare('SELECT * FROM flashcard_review_corrections').all(),
  };
}

test('резервная копия v6 восстанавливается и мигрирует без потери карточки, оценки и поправки', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-anki-schema-'));
  try {
    const source = join(workspace, 'source');
    const snapshot = join(workspace, 'snapshot');
    const restored = join(workspace, 'restored');
    await mkdir(source);
    let before;
    {
      using database = new DatabaseSync(join(source, progressFilename));
      seedV6(database);
      before = readHistory(database);
    }

    await backupProfile(source, snapshot);
    const path = await restoreProfile(snapshot, restored);
    using database = new DatabaseSync(path);
    assert.equal(database.prepare('PRAGMA user_version').get().user_version, 6);
    migrateProgress(database);
    migrateProgress(database);
    assert.equal(database.prepare('PRAGMA user_version').get().user_version, progressSchemaVersion);
    assert.equal(database.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
    assert.deepEqual(database.prepare('PRAGMA foreign_key_check').all(), []);
    assert.deepEqual(readHistory(database), before);
    assert.equal(database.prepare('SELECT active_answer_ms FROM attempts').get().active_answer_ms, null);
    assert.equal(database.prepare('SELECT early FROM flashcard_reviews').get().early, 0);
    assert.equal(database.prepare('SELECT anki_source_sha256 FROM flashcards').get().anki_source_sha256, null);
    assert.throws(() => database.exec("DELETE FROM flashcards WHERE id = 'card'"), /FOREIGN KEY constraint failed/u);
  } finally {
    await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('сбой проверки ссылок откатывает перестроение карточек v6 и восстанавливает контроль ссылок', () => {
  using database = new DatabaseSync(':memory:');
  seedV6(database);
  database.exec(`
    PRAGMA foreign_keys = OFF;
    UPDATE flashcard_reviews SET card_id = 'missing-card';
    PRAGMA foreign_keys = ON;
  `);
  const before = readHistory(database);
  assert.throws(() => migrateProgress(database), /целостность ссылок/u);
  assert.equal(database.isTransaction, false);
  assert.equal(database.prepare('PRAGMA user_version').get().user_version, 6);
  assert.equal(database.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
  assert.deepEqual(readHistory(database), before);
  assert.throws(() => database.prepare('SELECT * FROM anki_imports'), /no such table/u);
  assert.throws(() => database.exec("UPDATE flashcard_reviews SET card_id = 'other-missing-card'"), /FOREIGN KEY constraint failed/u);

  database.exec("UPDATE flashcard_reviews SET card_id = 'card'");
  migrateProgress(database);
  assert.deepEqual(database.prepare('PRAGMA foreign_key_check').all(), []);
});

test('конкурентная запись оставляет схему и контроль ссылок доступными для повторной миграции', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-anki-lock-'));
  try {
    const path = join(workspace, progressFilename);
    using writer = new DatabaseSync(path);
    using contender = new DatabaseSync(path, { timeout: 0 });
    seedV6(writer);
    writer.exec('BEGIN IMMEDIATE');

    assert.throws(() => migrateProgress(contender), /database is locked/u);
    assert.equal(contender.prepare('PRAGMA user_version').get().user_version, 6);
    assert.equal(contender.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
    assert.equal(contender.isTransaction, false);

    writer.exec('COMMIT');
    migrateProgress(contender);
    migrateProgress(writer);
    assert.equal(writer.prepare('PRAGMA user_version').get().user_version, progressSchemaVersion);
    assert.deepEqual(writer.prepare('PRAGMA foreign_key_check').all(), []);
  } finally {
    await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
  }
});
