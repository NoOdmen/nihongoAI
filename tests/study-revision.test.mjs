import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { migrateProgress, progressSchemaVersion } from '../lib/schema.mjs';

test('Версия учебного состояния следует транзакциям SQLite и сохраняет старые попытки', () => {
  using db = new DatabaseSync(':memory:');
  migrateProgress(db);
  const read = () => db.prepare('SELECT revision FROM study_revision').get().revision;
  const insert = db.prepare("INSERT INTO foundation_attempts(request_id,exercise_id,content_version,answer,correct,created_at) VALUES (?, 'a','v1','あ',1,'2026-01-01')");
  assert.equal(read(), 0);
  db.exec('BEGIN IMMEDIATE');
  insert.run('discard');
  assert.equal(read(), 1);
  db.exec('ROLLBACK');
  assert.equal(read(), 0);
  insert.run('saved');
  assert.equal(read(), 1);
  db.exec("UPDATE foundation_attempts SET correct = 0");
  assert.equal(read(), 2);
  migrateProgress(db);
  assert.equal(read(), 2);
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type='trigger' AND name GLOB 'study_revision_*'").all()) {
    db.exec('DROP TRIGGER ' + name);
  }
  db.exec('DROP TABLE study_revision; PRAGMA user_version = ' + (progressSchemaVersion - 1));
  migrateProgress(db);
  assert.equal(db.prepare('SELECT request_id FROM foundation_attempts').get().request_id, 'saved');
  assert.equal(read(), 0);
  db.exec('DELETE FROM foundation_attempts');
  assert.equal(read(), 1);
});
