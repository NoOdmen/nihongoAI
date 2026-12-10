import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { migrateProgress, progressSchemaVersion } from '../lib/schema.mjs';

function seedV8(database) {
  migrateProgress(database);
  database.exec(readFileSync(new URL('./fixtures/profile-flashcards-v8.sql', import.meta.url), 'utf8'));
  database.exec(`
    INSERT INTO attempts (request_id, exercise_id, mode, correct, created_at)
    VALUES ('attempt-1', 'exercise', 'lesson', 1, '2026-01-01T10:00:00.000Z');
    INSERT INTO fsrs_configs VALUES ('config', '{}');
    INSERT INTO anki_imports VALUES ('synthetic-sha', 1, '2026-01-02T10:00:00.000Z', '{}');
    INSERT INTO flashcards VALUES
      ('course-card', 'lesson', 'exercise', 'course-1', '問', '答', 'attempt-1', 'config', 0,
        '2026-01-01T10:00:00.000Z', '{}', NULL),
      ('anki-card', NULL, NULL, 'anki-1', '例', '答', NULL, 'config', 1,
        '2026-01-03T10:00:00.000Z', '{"reps":2}', 'synthetic-sha');
    INSERT INTO anki_import_cards VALUES ('synthetic-sha', '1', '2', '3', 'sample-guid', 'anki-card', NULL, NULL);
    INSERT INTO anki_memory_restorations
    VALUES ('anki-card', 'synthetic-sha', '1', '2026-01-02T11:00:00.000Z', '26.11', NULL, NULL,
      '2026-01-03T10:00:00.000Z', 'intraday', 2, 0, '{"reps":2}');
  `);
}

test('миграция v8 сохраняет восстановленную память Anki и создаёт исходные версии карточек', () => {
  using database = new DatabaseSync(':memory:');
  seedV8(database);
  const restorations = database.prepare('SELECT * FROM anki_memory_restorations');
  const importLinks = database.prepare('SELECT * FROM anki_import_cards');
  const oldRestorations = restorations.all();
  const oldLinks = importLinks.all();
  migrateProgress(database);
  assert.equal(database.prepare('PRAGMA user_version').get().user_version, progressSchemaVersion);
  assert.equal(database.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
  assert.deepEqual(database.prepare('PRAGMA foreign_key_check').all(), []);
  assert.deepEqual(restorations.all(), oldRestorations);
  assert.deepEqual(importLinks.all(), oldLinks);
  const origins = database.prepare('SELECT id, origin_kind, linked_lesson_id FROM flashcards ORDER BY id').all();
  assert.deepEqual(origins.map(Object.values), [['anki-card', 'anki', null], ['course-card', 'course', null]]);
  const versions = database.prepare(`
    SELECT card_id, content_version, prompt, answer, created_at
    FROM flashcard_content_versions ORDER BY card_id
  `);
  assert.deepEqual(versions.all().map(Object.values), [
    ['anki-card', 'anki-1', '例', '答', '2026-01-02T10:00:00.000Z'],
    ['course-card', 'course-1', '問', '答', '2026-01-01T10:00:00.000Z'],
  ]);
  assert.throws(() => database.exec("DELETE FROM flashcards WHERE id = 'anki-card'"), /FOREIGN KEY constraint failed/u);
  assert.throws(() => database.exec("UPDATE flashcards SET origin_kind = 'manual' WHERE id = 'anki-card'"),
    /CHECK constraint failed/u);

  database.exec(`
    INSERT INTO flashcards (
      id, content_version, prompt, answer, config_id, revision, due_at, state_json, origin_kind, linked_lesson_id, source_label
    ) VALUES ('manual-card', 'manual-1', '言葉', 'слово', 'config', 0, '2026-01-04T10:00:00.000Z', '{}',
      'manual', 'linked-lesson', 'Личная заметка');
  `);
  const manual = database.prepare(`
    SELECT content_version, prompt, answer, linked_lesson_id, source_label, created_at
    FROM flashcard_content_versions WHERE card_id = 'manual-card'
  `).get();
  assert.deepEqual(Object.values(manual), [
    'manual-1', '言葉', 'слово', 'linked-lesson', 'Личная заметка', '2026-01-04T10:00:00.000Z',
  ]);
});
