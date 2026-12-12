import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { openProgress } from '../lib/progress.mjs';
import { progressSchemaVersion } from '../lib/schema.mjs';

const course = {
  version: 'test-v1',
  diagnostic: [{ id: 'diagnostic-first' }],
  lessons: [{ id: 'first', title: 'Пробный урок', exercises: [{ id: 'task-first' }], points: [], examples: [] }],
  cards: [{ id: 'card-first', lessonId: 'first', exerciseId: 'task-first', prompt: '猫', answer: 'кошка' }],
};

function workspace(t) {
  const directory = mkdtempSync(join(tmpdir(), 'nihongo-learning-entry-'));
  t.after(() => rmSync(directory, { recursive: true, force: true, maxRetries: 3 }));
  return directory;
}

function open(path) {
  const progress = openProgress(path, course);
  return { ...progress, [Symbol.dispose]: () => progress.close() };
}

test('миграция v43 сохраняет прежний выбор и не назначает тему без решения ученика', t => {
  const path = join(workspace(t), 'existing.sqlite');
  const old = { path: 'returning', previousLevel: 'N4' };
  let exported;
  {
    using profile = open(path);
    profile.setLearningEntry(old);
    profile.record({ requestId: 'earlier', exerciseId: 'diagnostic-first', mode: 'diagnostic', correct: false });
    exported = profile.exportHistory();
  }
  {
    using db = new DatabaseSync(path);
    db.exec('ALTER TABLE learning_entry DROP COLUMN target_skill; ALTER TABLE learning_entry DROP COLUMN target_topic; PRAGMA user_version=43');
  }
  using updated = open(path);
  assert.deepEqual(updated.learningEntry(), old);
  assert.deepEqual(updated.exportHistory(), exported);
  const next = { ...old, target: { topicId: 'n4-plain-forms-and-plans', skillId: 'writing' } };
  assert.deepEqual(updated.setLearningEntry(next), next);
  assert.deepEqual(updated.learningEntry(), next);
  assert.deepEqual(updated.setLearningEntry(old), old);
  assert.deepEqual(updated.exportHistory(), exported);
});

test('выбор учебного входа валидируется, повтор не пишет строку и профили изолированы', t => {
  const directory = workspace(t);
  const primaryPath = join(directory, 'primary.sqlite');
  using primary = open(primaryPath);
  using other = open(join(directory, 'other.sqlite'));
  assert.equal(primary.learningEntry(), null);
  const oldPreferences = { studyMinutes: primary.studyMinutes() };
  assert.deepEqual(primary.exportHistory().preferences, oldPreferences);
  for (const invalid of [
    null, 'beginner', [], {}, { path: 'continue' },
    { path: 'beginner', previousLevel: 'N5' },
    { path: 'returning' }, { path: 'returning', previousLevel: null },
    { path: 'returning', previousLevel: 'N0' }, { path: 'returning', previousLevel: 'n4' },
  ]) {
    assert.equal(primary.setLearningEntry(invalid), null);
  }
  assert.equal(primary.learningEntry(), null);
  assert.deepEqual(primary.exportHistory().preferences, oldPreferences);

  const entry = { path: 'returning', previousLevel: 'unknown' };
  assert.deepEqual(primary.setLearningEntry(entry), entry);
  using db = new DatabaseSync(primaryPath);
  db.exec(`CREATE TRIGGER reject_repeat BEFORE UPDATE ON learning_entry
    BEGIN SELECT RAISE(ABORT, 'unexpected update'); END;`);
  assert.deepEqual(primary.setLearningEntry(entry), entry);
  db.exec('DROP TRIGGER reject_repeat');
  assert.equal(db.prepare('SELECT count(*) AS total FROM learning_entry').get().total, 1);
  assert.equal(other.learningEntry(), null);

  for (const previousLevel of ['N5', 'N4', 'N3', 'N2', 'N1']) {
    assert.deepEqual(primary.setLearningEntry({ path: 'returning', previousLevel }), { path: 'returning', previousLevel });
  }
  const beginner = { path: 'beginner', previousLevel: null };
  assert.deepEqual(primary.setLearningEntry({ path: 'beginner' }), beginner);
  assert.deepEqual(primary.setLearningEntry(beginner), beginner);
  assert.deepEqual(primary.exportHistory().preferences, { ...oldPreferences, learningEntry: beginner });
  assert.throws(() => db.exec("UPDATE learning_entry SET previous_level = 'N5' WHERE singleton = 1"), /CHECK constraint failed/u);
  assert.throws(() => db.exec("UPDATE learning_entry SET path = 'returning' WHERE singleton = 1"), /CHECK constraint failed/u);
  using reopened = open(primaryPath);
  assert.deepEqual(reopened.learningEntry(), beginner);
  assert.equal(other.learningEntry(), null);
});

test('миграция v11 оставляет выбор пустым и сохраняет историю, профиль и память FSRS', t => {
  const path = join(workspace(t), 'progress.sqlite');
  let before;
  let beforeState;
  {
    using progress = open(path);
    progress.setStudyMinutes(20);
    assert.equal(progress.record({ requestId: 'diagnosis', exerciseId: 'diagnostic-first', mode: 'diagnostic', correct: false }), true);
    assert.equal(progress.record({ requestId: 'lesson', exerciseId: 'task-first', mode: 'lesson', correct: true }), true);
    const reviewTime = new Date(Date.now() + 60_000);
    const { id: cardId, contentVersion, revision } = progress.listCards(reviewTime).cards[0];
    assert.ok(progress.reviewCard({ requestId: 'first-review', cardId, contentVersion, revision, rating: 'good' }, reviewTime));
    before = progress.exportHistory();
    beforeState = progress.snapshot();
    assert.equal(before.attempts.length, 2);
    assert.equal(before.memory.reviews.length, 1);
  }
  {
    using legacy = new DatabaseSync(path);
    legacy.exec(`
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
      ALTER TABLE attempts DROP COLUMN active_answer_ms;
      PRAGMA user_version = 11;
    `);
  }
  const selected = { path: 'returning', previousLevel: 'N4' };
  {
    using migrated = open(path);
    assert.equal(migrated.learningEntry(), null);
    assert.deepEqual(migrated.exportHistory(), before);
    assert.deepEqual(migrated.snapshot(), beforeState);
    assert.deepEqual(migrated.setLearningEntry(selected), selected);
    assert.deepEqual(migrated.snapshot(), beforeState);
  }
  using verification = new DatabaseSync(path, { readOnly: true });
  assert.equal(verification.prepare('PRAGMA user_version').get().user_version, progressSchemaVersion);
  assert.deepEqual(verification.prepare('PRAGMA foreign_key_check').all(), []);
  using reopened = open(path);
  assert.deepEqual(reopened.learningEntry(), selected);
  assert.deepEqual(reopened.exportHistory(), {
    ...before, preferences: { ...before.preferences, learningEntry: selected },
  });
});
