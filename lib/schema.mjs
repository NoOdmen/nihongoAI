import { tutorLedgerSchema } from './tutor-ledger.mjs';

const migrations = [
  `CREATE TABLE attempts (
    sequence INTEGER PRIMARY KEY,
    request_id TEXT NOT NULL UNIQUE,
    exercise_id TEXT NOT NULL,
    mode TEXT NOT NULL CHECK (mode IN ('lesson', 'diagnostic', 'review')),
    correct INTEGER NOT NULL CHECK (correct IN (0, 1)),
    created_at TEXT NOT NULL
  ) STRICT;
  CREATE INDEX attempts_by_exercise ON attempts (exercise_id, sequence);`,
  `ALTER TABLE attempts ADD COLUMN content_version TEXT NOT NULL DEFAULT 'starter-v1';
  ALTER TABLE attempts ADD COLUMN scope_id TEXT;
  UPDATE attempts SET scope_id = CASE
    WHEN exercise_id GLOB 'diagnostic-*' THEN 'diagnostic'
    WHEN exercise_id GLOB 'introductions-*' THEN 'introductions'
    WHEN exercise_id GLOB 'cafe-order-*' THEN 'cafe-order'
    WHEN exercise_id GLOB 'meeting-plans-*' THEN 'meeting-plans'
  END;
  CREATE TABLE profile_metadata (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    id TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL
  ) STRICT;
  INSERT INTO profile_metadata (singleton, id, created_at)
  VALUES (1, lower(hex(randomblob(16))), COALESCE(
    (SELECT min(created_at) FROM attempts),
    strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  ));`,
  `CREATE TABLE fsrs_configs (
    id TEXT PRIMARY KEY,
    definition_json TEXT NOT NULL CHECK (json_valid(definition_json))
  ) STRICT;
  CREATE TABLE flashcards (
    id TEXT PRIMARY KEY,
    lesson_id TEXT NOT NULL,
    exercise_id TEXT NOT NULL,
    content_version TEXT NOT NULL,
    prompt TEXT NOT NULL,
    answer TEXT NOT NULL,
    introduced_by_attempt TEXT NOT NULL REFERENCES attempts(request_id),
    config_id TEXT NOT NULL REFERENCES fsrs_configs(id),
    revision INTEGER NOT NULL CHECK (revision >= 0),
    due_at TEXT NOT NULL,
    state_json TEXT NOT NULL CHECK (json_valid(state_json))
  ) STRICT;
  CREATE INDEX flashcards_by_due ON flashcards (due_at, id);
  CREATE TABLE flashcard_reviews (
    sequence INTEGER PRIMARY KEY,
    request_id TEXT NOT NULL UNIQUE,
    card_id TEXT NOT NULL REFERENCES flashcards(id),
    content_version TEXT NOT NULL,
    prior_revision INTEGER NOT NULL CHECK (prior_revision >= 0),
    config_id TEXT NOT NULL REFERENCES fsrs_configs(id),
    rating TEXT NOT NULL CHECK (rating IN ('again', 'hard', 'good', 'easy')),
    reviewed_at TEXT NOT NULL,
    log_json TEXT NOT NULL CHECK (json_valid(log_json)),
    result_json TEXT NOT NULL CHECK (json_valid(result_json)),
    UNIQUE (card_id, prior_revision)
  ) STRICT;`,
  `CREATE TABLE study_preferences (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    minutes INTEGER NOT NULL CHECK (minutes IN (10, 20, 30, 60, 90, 120))
  ) STRICT;`,
  tutorLedgerSchema,
  `ALTER TABLE flashcard_reviews ADD COLUMN state_before_json TEXT CHECK (json_valid(state_before_json));
  CREATE INDEX flashcard_reviews_by_card_sequence ON flashcard_reviews (card_id, sequence);
  CREATE TABLE flashcard_review_corrections (
    sequence INTEGER PRIMARY KEY,
    request_id TEXT NOT NULL UNIQUE,
    review_sequence INTEGER NOT NULL REFERENCES flashcard_reviews(sequence),
    prior_revision INTEGER NOT NULL CHECK (prior_revision > 0),
    previous_rating TEXT NOT NULL CHECK (previous_rating IN ('again', 'hard', 'good', 'easy')),
    rating TEXT NOT NULL CHECK (rating IN ('again', 'hard', 'good', 'easy') AND rating <> previous_rating),
    corrected_at TEXT NOT NULL,
    log_json TEXT NOT NULL CHECK (json_valid(log_json)),
    result_json TEXT NOT NULL CHECK (json_valid(result_json)),
    UNIQUE (review_sequence, prior_revision)
  ) STRICT;`,
];

export const progressSchemaVersion = migrations.length;

export function migrateProgress(database) {
  database.exec('BEGIN IMMEDIATE');
  try {
    const version = database.prepare('PRAGMA user_version').get().user_version;
    if (version < 0 || version > progressSchemaVersion) {
      throw new Error('Неподдерживаемая версия схемы профиля: ' + version);
    }

    for (let index = version; index < progressSchemaVersion; index++) {
      database.exec(migrations[index]);
      database.exec('PRAGMA user_version = ' + (index + 1));
    }

    // Earlier v1 builds created this index after committing the initial schema.
    if (version > 0) {
      database.exec('CREATE INDEX IF NOT EXISTS attempts_by_exercise ON attempts (exercise_id, sequence)');
    }
    database.exec('COMMIT');
  } finally {
    if (database.isTransaction) database.exec('ROLLBACK');
  }
}
