import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { migrateProgress, progressSchemaVersion } from '../lib/schema.mjs';

const version = database => database.prepare('PRAGMA user_version').get().user_version;

function seedV1(database) {
  database.exec(`
    CREATE TABLE attempts (
      sequence INTEGER PRIMARY KEY,
      request_id TEXT NOT NULL UNIQUE,
      exercise_id TEXT NOT NULL,
      mode TEXT NOT NULL CHECK (mode IN ('lesson', 'diagnostic', 'review')),
      correct INTEGER NOT NULL CHECK (correct IN (0, 1)),
      created_at TEXT NOT NULL
    ) STRICT;
    PRAGMA user_version = 1;
    INSERT INTO attempts VALUES (1, 'legacy-test', 'introductions-topic', 'lesson', 1, '2026-01-01T00:00:00.000Z');
    INSERT INTO attempts VALUES (2, 'legacy-unknown', 'old-exercise', 'review', 0, '2026-01-02T00:00:00.000Z');`);
}

test('миграция v1 → v2 сохраняет ID и даты попыток и назначает постоянный ID профиля', () => {
  using database = new DatabaseSync(':memory:');
  seedV1(database);
  const oldFields = database.prepare('SELECT sequence, request_id, exercise_id, mode, correct, created_at FROM attempts ORDER BY sequence');
  const legacyRows = oldFields.all();
  migrateProgress(database);
  assert.equal(version(database), progressSchemaVersion);
  assert.deepEqual(oldFields.all(), legacyRows);
  const events = database.prepare('SELECT content_version, scope_id FROM attempts ORDER BY sequence').all();
  assert.deepEqual(events.map(event => [event.content_version, event.scope_id]), [
    ['starter-v1', 'introductions'],
    ['starter-v1', null],
  ]);
  const profile = database.prepare('SELECT * FROM profile_metadata WHERE singleton = 1');
  const initial = profile.get();
  assert.match(initial.id, /^[a-f0-9]{32}$/u);
  assert.equal(initial.created_at, legacyRows[0].created_at);
  migrateProgress(database);
  assert.deepEqual(profile.get(), initial);
});

test('сбой миграции v1 → v2 сохраняет прежнюю схему и возможность повторной попытки', () => {
  using database = new DatabaseSync(':memory:');
  seedV1(database);
  database.exec('CREATE TABLE profile_metadata (other TEXT)');
  assert.throws(() => migrateProgress(database), { code: 'ERR_SQLITE_ERROR' });
  assert.equal(version(database), 1);
  const columns = database.prepare('PRAGMA table_info(attempts)').all();
  assert.equal(columns.some(column => column.name === 'content_version'), false);
  assert.equal(database.prepare('SELECT count(*) AS count FROM attempts').get().count, 2);
  database.exec('DROP TABLE profile_metadata');
  migrateProgress(database);
  assert.equal(version(database), progressSchemaVersion);
});

test('миграция создаёт схему, а повторный запуск сохраняет прежние попытки', () => {
  using database = new DatabaseSync(':memory:');
  migrateProgress(database);
  assert.equal(version(database), progressSchemaVersion);
  database.exec(`
    INSERT INTO attempts (request_id, exercise_id, mode, correct, created_at)
    VALUES ('legacy-test', 'introductions-topic', 'lesson', 1, '2026-01-01T00:00:00.000Z');
    DROP INDEX attempts_by_exercise;`);
  const before = database.prepare('SELECT * FROM attempts').all();
  migrateProgress(database);
  assert.deepEqual(database.prepare('SELECT * FROM attempts').all(), before);
  assert.ok(database.prepare('SELECT name FROM sqlite_schema WHERE name = ?').get('attempts_by_exercise'));
});

test('ошибка после первого оператора миграции откатывает схему и её версию', () => {
  using database = new DatabaseSync(':memory:');
  database.exec('CREATE TABLE attempts_by_exercise (other TEXT)');
  assert.throws(() => migrateProgress(database), { code: 'ERR_SQLITE_ERROR' });
  assert.equal(version(database), 0);
  const tables = database.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all();
  assert.deepEqual(tables.map(table => table.name), ['attempts_by_exercise']);
  assert.equal(database.isTransaction, false);
});

test('более новая версия профиля отклоняется без изменения', () => {
  using database = new DatabaseSync(':memory:');
  const nextVersion = progressSchemaVersion + 1;
  database.exec('PRAGMA user_version = ' + nextVersion);
  assert.throws(() => migrateProgress(database), /Неподдерживаемая версия/u);
  assert.equal(version(database), nextVersion);
  assert.equal(database.isTransaction, false);
});

test('Устная сверка v50 сохраняет старые попытки и дочерние связи после отката и повторной миграции', () => {
  using db = new DatabaseSync(':memory:');
  migrateProgress(db);
  db.exec(`
    PRAGMA foreign_keys = OFF;
    CREATE TABLE recovery_practice_attempts_v49 (
      sequence INTEGER PRIMARY KEY,
      request_id TEXT NOT NULL UNIQUE,
      block_id TEXT NOT NULL,
      content_version TEXT NOT NULL,
      answer_sha256 TEXT NOT NULL CHECK (length(answer_sha256) = 64),
      status TEXT NOT NULL CHECK (status IN ('correct', 'incorrect', 'review')),
      review_answer TEXT CHECK (review_answer IS NULL OR length(review_answer) BETWEEN 1 AND 240),
      created_at TEXT NOT NULL,
      CHECK ((status = 'review') = (review_answer IS NOT NULL))
    ) STRICT;
    DROP TABLE recovery_practice_attempts;
    ALTER TABLE recovery_practice_attempts_v49 RENAME TO recovery_practice_attempts;
    CREATE TABLE recovery_practice_by_block (other TEXT);
    INSERT INTO recovery_practice_attempts VALUES
      (5, 'previous-writing', 'writing-block', 'v1', printf('%064x', 1), 'review', '日本語です', '2026-01-02T03:04:05.000Z'),
      (9, 'previous-speech', 'speech-block', 'v1', printf('%064x', 2), 'correct', NULL, '2026-01-02T03:04:05.000Z');
    INSERT INTO recovery_practice_answer_times (request_id, active_ms) VALUES ('previous-writing', 1800);
    INSERT INTO recovery_practice_speech_times VALUES ('previous-speech', 900);
    INSERT INTO sensei_recovery_receipts
      SELECT 'previous-writing', id, 'old-run', 'writing-block', 'v1', 20, 20, 2 FROM profile_metadata;
    UPDATE study_revision SET revision = 17 WHERE singleton = 1;
    PRAGMA user_version = 49;
    PRAGMA foreign_keys = ON;
  `);
  const tables = ['recovery_practice_attempts', 'recovery_practice_answer_times',
    'recovery_practice_speech_times', 'sensei_recovery_receipts'];
  const snapshot = () => tables.map(table => db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all());
  const before = snapshot();
  const foreignKeys = () => db.prepare('PRAGMA foreign_keys').get().foreign_keys;
  assert.throws(() => migrateProgress(db), /recovery_practice_by_block/u);
  assert.equal(version(db), 49);
  assert.equal(foreignKeys(), 1);
  assert.deepEqual(snapshot(), before);
  assert.equal(db.prepare("SELECT name FROM sqlite_schema WHERE name = 'recovery_practice_attempts_v50'").get(), undefined);

  db.exec('DROP TABLE recovery_practice_by_block');
  migrateProgress(db);
  assert.equal(version(db), progressSchemaVersion);
  assert.equal(foreignKeys(), 1);
  const [attempts, ...children] = snapshot();
  assert.deepEqual(attempts.map(({ voice_review, ...row }) => {
    assert.equal(voice_review, 0);
    return row;
  }), before[0].map(row => ({ ...row })));
  assert.deepEqual(children, before.slice(1));
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  const revision = () => db.prepare('SELECT revision FROM study_revision').get().revision;
  assert.equal(revision(), 17);

  const record = db.prepare(`INSERT INTO recovery_practice_attempts
    (request_id, block_id, content_version, answer_sha256, status, review_answer, created_at, voice_review)
    VALUES ('new-speech', 'speech-block', 'v1', printf('%064x', 3), ?, ?, '2026-01-03T03:04:05.000Z', ?)`);
  assert.throws(() => record.run('review', null, 0), /CHECK constraint failed/u);
  assert.throws(() => record.run('review', '文字', 1), /CHECK constraint failed/u);
  assert.throws(() => record.run('correct', null, 1), /CHECK constraint failed/u);
  record.run('review', null, 1);
  const saved = db.prepare("SELECT sequence, status, review_answer FROM recovery_practice_attempts WHERE request_id = 'new-speech'").get();
  assert.deepEqual({ ...saved }, { sequence: 10, status: 'review', review_answer: null });
  assert.equal(revision(), 18);
  db.exec("DELETE FROM recovery_practice_attempts WHERE request_id = 'previous-writing'");
  assert.equal(db.prepare('SELECT count(*) AS count FROM recovery_practice_answer_times').get().count, 0);
  assert.equal(db.prepare('SELECT count(*) AS count FROM sensei_recovery_receipts').get().count, 0);
  assert.equal(db.prepare('SELECT count(*) AS count FROM recovery_practice_speech_times').get().count, 1);
  assert.equal(revision(), 19);
});
