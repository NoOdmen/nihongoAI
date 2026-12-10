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
