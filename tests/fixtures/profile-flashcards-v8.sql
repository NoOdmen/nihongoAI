PRAGMA foreign_keys = OFF;
ALTER TABLE attempts DROP COLUMN active_answer_ms;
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
DROP TABLE flashcard_review_undos;
DROP TABLE flashcard_offline_items;
ALTER TABLE flashcard_reviews DROP COLUMN received_at;
ALTER TABLE flashcard_reviews DROP COLUMN offline_batch_id;
ALTER TABLE flashcard_reviews DROP COLUMN prior_due_at;
DROP TABLE flashcard_offline_batches;
DROP TRIGGER flashcard_content_version_on_insert;
DROP TABLE flashcard_content_versions;
DROP TABLE card_mutation_requests;
ALTER TABLE flashcard_reviews DROP COLUMN early;
CREATE TABLE flashcards_v8 (
  id TEXT PRIMARY KEY,
  lesson_id TEXT,
  exercise_id TEXT,
  content_version TEXT NOT NULL,
  prompt TEXT NOT NULL,
  answer TEXT NOT NULL,
  introduced_by_attempt TEXT REFERENCES attempts(request_id),
  config_id TEXT NOT NULL REFERENCES fsrs_configs(id),
  revision INTEGER NOT NULL CHECK (revision >= 0),
  due_at TEXT NOT NULL,
  state_json TEXT NOT NULL CHECK (json_valid(state_json)),
  anki_source_sha256 TEXT REFERENCES anki_imports(source_sha256),
  CHECK (
    (anki_source_sha256 IS NULL AND lesson_id IS NOT NULL AND exercise_id IS NOT NULL AND introduced_by_attempt IS NOT NULL)
    OR
    (anki_source_sha256 IS NOT NULL AND lesson_id IS NULL AND exercise_id IS NULL AND introduced_by_attempt IS NULL)
  )
) STRICT;
INSERT INTO flashcards_v8
SELECT id, lesson_id, exercise_id, content_version, prompt, answer, introduced_by_attempt,
  config_id, revision, due_at, state_json, anki_source_sha256
FROM flashcards;
DROP TABLE flashcards;
ALTER TABLE flashcards_v8 RENAME TO flashcards;
CREATE INDEX flashcards_by_due ON flashcards (due_at, id);
PRAGMA user_version = 8;
PRAGMA foreign_keys = ON;
