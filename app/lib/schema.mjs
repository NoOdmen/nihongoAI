import { tutorLedgerSchema } from './tutor-ledger.mjs';

const latestReferencedTableRebuildVersion = 50;
export const wishesStateMaxBytes = 256 * 1024;
export const legacyWishesLessonKey = 'n5-wishes-and-purpose';
export const wishesLessonKeyMaxLength = 120;

const wishesLessonKeyConstraint = `length(lesson_key) BETWEEN 1 AND ${wishesLessonKeyMaxLength} AND
  lesson_key GLOB '[a-z]*' AND lesson_key NOT GLOB '*[^a-z0-9-]*' AND
  lesson_key NOT GLOB '*--*' AND lesson_key NOT GLOB '*-' AND instr(lesson_key, char(0)) = 0`;

const cardCollectionFields = `id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  filter_json TEXT NOT NULL CHECK (json_type(filter_json) = 'object'),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991)`;
const legacyCardCollectionNames = ['id', 'name', 'filter_json', 'created_at', 'updated_at', 'revision'];
// SQLite's column metadata does not include CHECK constraints.
const normalizedSchemaSql = sql => sql.replace(
  /'(?:[^']|'')*'|"[a-z_]+"|`[a-z_]+`|\[[a-z_]+\]|\s+|[a-z_]+/giu,
  token => token.startsWith("'") ? token : token.replace(/[\s"`\[\]]/gu, '').toLowerCase(),
);
const legacyCardCollectionSqlKey = normalizedSchemaSql(`CREATE TABLE card_collections (${cardCollectionFields}) STRICT`);

export function verifyCardCollectionsSchema(database, version) {
  const table = database.prepare(`
    SELECT definition.sql, listing.ncol FROM pragma_table_list('card_collections') AS listing
    JOIN main.sqlite_schema AS definition ON definition.name = listing.name
    WHERE listing.schema = 'main' AND listing.type = 'table' AND listing.strict = 1 AND listing.wr = 0
      AND definition.type = 'table'
  `).get();
  const legacy = version === 45 && table?.ncol === legacyCardCollectionNames.length;
  const expected = legacy ? legacyCardCollectionNames : [...legacyCardCollectionNames, 'removed_at'];
  const columns = database.prepare(`
    SELECT name, type, [notnull], dflt_value, pk, hidden
    FROM pragma_table_xinfo('card_collections', 'main') ORDER BY cid
  `).all();
  if (table?.ncol !== expected.length || columns.length !== expected.length ||
      columns.some(({ name, type, notnull, dflt_value, pk, hidden }, index) =>
        name !== expected[index] || type !== (name === 'revision' ? 'INTEGER' : 'TEXT') ||
        notnull !== Number(name !== 'removed_at') || pk !== Number(name === 'id') || dflt_value !== null || hidden !== 0) ||
      (legacy && normalizedSchemaSql(table.sql) !== legacyCardCollectionSqlKey)) {
    throw new Error('Проверьте схему таблицы card_collections в профиле.');
  }
  return legacy;
}

const recoveryTransferAttemptFields = `sequence INTEGER PRIMARY KEY,
    request_id TEXT NOT NULL UNIQUE,
    topic_id TEXT NOT NULL,
    exercise_id TEXT NOT NULL,
    content_version TEXT NOT NULL,
    answer_sha256 TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('independent', 'review')),
    review_answer TEXT,
    created_at TEXT NOT NULL`;
const recoveryTransferReviewConstraint = "CHECK ((status = 'review') = (review_answer IS NOT NULL))";
const recoveryTransferPromptColumn = `prompt_sha256 TEXT
  CHECK (length(prompt_sha256) = 64 AND prompt_sha256 NOT GLOB '*[^0-9a-f]*' AND instr(prompt_sha256, char(0)) = 0)`;
const recoveryTransferPromptSchema = normalizedSchemaSql(`CREATE TABLE recovery_transfer_attempts (
  ${recoveryTransferAttemptFields}, ${recoveryTransferPromptColumn}, ${recoveryTransferReviewConstraint}
) STRICT`);

export function verifyRecoveryTransferPromptSchema(database) {
  const definition = database.prepare(`SELECT sql FROM main.sqlite_schema
    WHERE name = 'recovery_transfer_attempts' AND type = 'table'`).get();
  if (normalizedSchemaSql(definition?.sql ?? '') !== recoveryTransferPromptSchema) {
    throw new Error('В профиле нарушена схема prompt_sha256 истории переноса.');
  }
}

const recoveryPracticeFields = `sequence INTEGER PRIMARY KEY,
    request_id TEXT NOT NULL UNIQUE,
    block_id TEXT NOT NULL,
    content_version TEXT NOT NULL,
    answer_sha256 TEXT NOT NULL CHECK (length(answer_sha256) = 64),
    status TEXT NOT NULL CHECK (status IN ('correct', 'incorrect', 'review')),
    review_answer TEXT CHECK (review_answer IS NULL OR length(review_answer) BETWEEN 1 AND 240),
    created_at TEXT NOT NULL`;
const recoveryPracticeTable = name => `CREATE TABLE ${name} (
    ${recoveryPracticeFields},
    voice_review INTEGER NOT NULL DEFAULT 0 CHECK (voice_review IN (0, 1)),
    CHECK (voice_review = 0 OR status = 'review'),
    CHECK ((status = 'review' AND voice_review = 0) = (review_answer IS NOT NULL))
  ) STRICT`;
const recoveryPracticeIndex = 'CREATE INDEX recovery_practice_by_block ON recovery_practice_attempts (block_id, content_version, sequence)';
const recoveryPracticeRevisionTriggers = ['INSERT', 'UPDATE', 'DELETE'].map(verb => {
  const name = 'study_revision_recovery_practice_attempts_' + verb;
  return { name, sql: `CREATE TRIGGER ${name}
    AFTER ${verb} ON recovery_practice_attempts BEGIN
      UPDATE study_revision SET revision = revision + 1 WHERE singleton = 1;
    END` };
});
const recoveryPracticeSchema = [
  { type: 'table', name: 'recovery_practice_attempts', sql: recoveryPracticeTable('recovery_practice_attempts') },
  { type: 'index', name: 'recovery_practice_by_block', sql: recoveryPracticeIndex },
  ...recoveryPracticeRevisionTriggers.map(trigger => ({ ...trigger, type: 'trigger' })),
].map(({ type, name, sql }) => ({ type, name, sql: normalizedSchemaSql(sql) }));

export function verifyRecoveryPracticeReviewSchema(database) {
  const definition = database.prepare(`SELECT sql FROM main.sqlite_schema
    WHERE name = ? AND type = ? AND tbl_name = 'recovery_practice_attempts'`);
  const foreignKey = database.prepare(`SELECT 1 FROM pragma_foreign_key_list(?, 'main')
    WHERE "table" = 'recovery_practice_attempts' AND "from" = 'request_id' AND "to" = 'request_id'
      AND on_delete = 'CASCADE'`);
  if (recoveryPracticeSchema.some(({ type, name, sql }) => normalizedSchemaSql(definition.get(name, type)?.sql ?? '') !== sql) ||
      ['recovery_practice_answer_times', 'recovery_practice_speech_times', 'sensei_recovery_receipts']
        .some(table => !foreignKey.get(table))) {
    throw new Error('В профиле нарушена схема устного ответа на сверку.');
  }
}

function addRecoveryPracticeVoiceReview(database) {
  const columns = database.prepare('PRAGMA table_info(recovery_practice_attempts)').all();
  if (columns.some(({ name }) => name === 'voice_review')) return;
  const fields = 'sequence, request_id, block_id, content_version, answer_sha256, status, review_answer, created_at';
  database.exec(`${recoveryPracticeTable('recovery_practice_attempts_v50')};
    INSERT INTO recovery_practice_attempts_v50 (${fields})
      SELECT ${fields} FROM recovery_practice_attempts;
    DROP TABLE recovery_practice_attempts;
    ALTER TABLE recovery_practice_attempts_v50 RENAME TO recovery_practice_attempts;
    ${recoveryPracticeIndex};`);
  for (const { sql } of recoveryPracticeRevisionTriggers) database.exec(sql);
}

function addTypedCards(database) {
  for (const table of ['flashcards', 'flashcard_content_versions']) {
    const names = new Set(database.prepare(`PRAGMA table_info(${table})`).all().map(row => row.name));
    if (!names.has('card_type')) database.exec(`ALTER TABLE ${table} ADD COLUMN card_type TEXT NOT NULL DEFAULT 'text'
      CHECK (card_type IN ('text', 'kanji-reading', 'kanji-meaning', 'kanji-writing', 'cloze', 'grammar',
        'sentence-translation', 'error', 'similar-words', 'naturalness'))`);
    if (!names.has('direction')) database.exec(`ALTER TABLE ${table} ADD COLUMN direction TEXT NOT NULL DEFAULT 'custom'
      CHECK (direction IN ('custom', 'ja-ru', 'ru-ja') AND
        (direction = 'custom' OR card_type IN ('text', 'sentence-translation')))`);
    if (!names.has('details_json')) database.exec(`ALTER TABLE ${table} ADD COLUMN details_json TEXT
      CHECK (details_json IS NULL OR json_type(details_json) = 'object')`);
  }
  database.exec(`DROP TRIGGER IF EXISTS flashcard_content_version_on_insert;
    CREATE TRIGGER flashcard_content_version_on_insert AFTER INSERT ON flashcards
    BEGIN
      INSERT INTO flashcard_content_versions (
        card_id, content_version, prompt, answer, linked_lesson_id, source_label, created_at,
        card_type, direction, details_json
      ) VALUES (
        NEW.id, NEW.content_version, NEW.prompt, NEW.answer, NEW.linked_lesson_id, NEW.source_label,
        coalesce(
          (SELECT created_at FROM attempts WHERE request_id = NEW.introduced_by_attempt),
          (SELECT activated_at FROM anki_imports WHERE source_sha256 = NEW.anki_source_sha256),
          CASE WHEN NEW.origin_kind = 'manual' THEN NEW.due_at END,
          strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        ),
        NEW.card_type, NEW.direction, NEW.details_json
      );
    END;
    CREATE TABLE IF NOT EXISTS card_collections (
      ${cardCollectionFields},
      removed_at TEXT
    ) STRICT;`);
}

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
  `CREATE TABLE anki_imports (
    source_sha256 TEXT PRIMARY KEY,
    adapter_version INTEGER NOT NULL,
    activated_at TEXT NOT NULL,
    receipt_json TEXT NOT NULL CHECK (json_valid(receipt_json))
  ) STRICT;
  CREATE TABLE flashcards_v7 (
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
  INSERT INTO flashcards_v7 (
    id, lesson_id, exercise_id, content_version, prompt, answer, introduced_by_attempt, config_id, revision, due_at, state_json
  )
  SELECT
    id, lesson_id, exercise_id, content_version, prompt, answer, introduced_by_attempt, config_id, revision, due_at, state_json
  FROM flashcards;
  DROP TABLE flashcards;
  ALTER TABLE flashcards_v7 RENAME TO flashcards;
  CREATE INDEX flashcards_by_due ON flashcards (due_at, id);
  CREATE TABLE anki_import_cards (
    source_sha256 TEXT NOT NULL REFERENCES anki_imports(source_sha256),
    source_card_id TEXT NOT NULL,
    source_note_id TEXT NOT NULL,
    source_deck_id TEXT NOT NULL,
    source_guid TEXT,
    card_id TEXT REFERENCES flashcards(id),
    skip_reason TEXT,
    matched_card_id TEXT REFERENCES flashcards(id),
    PRIMARY KEY (source_sha256, source_card_id),
    CHECK ((card_id IS NULL) <> (skip_reason IS NULL)),
    CHECK (matched_card_id IS NULL OR skip_reason IS NOT NULL)
  ) STRICT;
  CREATE INDEX anki_import_cards_by_guid ON anki_import_cards (source_guid)
  WHERE card_id IS NOT NULL AND source_guid IS NOT NULL;`,
  `CREATE TABLE anki_memory_restorations (
    card_id TEXT PRIMARY KEY REFERENCES flashcards(id),
    source_sha256 TEXT NOT NULL,
    source_card_id TEXT NOT NULL,
    restored_at TEXT NOT NULL,
    source_version TEXT NOT NULL,
    time_zone TEXT,
    rollover_hour INTEGER CHECK (rollover_hour BETWEEN 0 AND 23),
    source_due_at TEXT NOT NULL,
    due_kind TEXT NOT NULL CHECK (due_kind IN ('intraday', 'day')),
    replayed_reviews INTEGER NOT NULL CHECK (replayed_reviews > 0),
    omitted_events INTEGER NOT NULL CHECK (omitted_events >= 0),
    state_json TEXT NOT NULL CHECK (json_valid(state_json)),
    UNIQUE (source_sha256, source_card_id),
    FOREIGN KEY (source_sha256, source_card_id) REFERENCES anki_import_cards(source_sha256, source_card_id)
  ) STRICT;`,
  `CREATE TABLE flashcards_v9 (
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
    origin_kind TEXT NOT NULL DEFAULT 'course',
    linked_lesson_id TEXT,
    source_label TEXT,
    paused_at TEXT,
    CHECK (
      (origin_kind = 'course' AND lesson_id IS NOT NULL AND exercise_id IS NOT NULL
        AND introduced_by_attempt IS NOT NULL AND anki_source_sha256 IS NULL)
      OR
      (origin_kind = 'anki' AND lesson_id IS NULL AND exercise_id IS NULL
        AND introduced_by_attempt IS NULL AND anki_source_sha256 IS NOT NULL)
      OR
      (origin_kind = 'manual' AND lesson_id IS NULL AND exercise_id IS NULL
        AND introduced_by_attempt IS NULL AND anki_source_sha256 IS NULL)
    )
  ) STRICT;
  INSERT INTO flashcards_v9 (
    id, lesson_id, exercise_id, content_version, prompt, answer, introduced_by_attempt, config_id, revision, due_at, state_json,
    anki_source_sha256, origin_kind
  )
  SELECT
    id, lesson_id, exercise_id, content_version, prompt, answer, introduced_by_attempt, config_id, revision, due_at, state_json,
    anki_source_sha256, CASE WHEN anki_source_sha256 IS NULL THEN 'course' ELSE 'anki' END
  FROM flashcards;
  DROP TABLE flashcards;
  ALTER TABLE flashcards_v9 RENAME TO flashcards;
  CREATE INDEX flashcards_by_due ON flashcards (due_at, id);
  ALTER TABLE flashcard_reviews ADD COLUMN early INTEGER NOT NULL DEFAULT 0 CHECK (early IN (0, 1));
  CREATE TABLE flashcard_content_versions (
    card_id TEXT NOT NULL REFERENCES flashcards(id),
    content_version TEXT NOT NULL,
    prompt TEXT NOT NULL,
    answer TEXT NOT NULL,
    linked_lesson_id TEXT,
    source_label TEXT,
    created_at TEXT NOT NULL,
    PRIMARY KEY (card_id, content_version)
  ) STRICT;
  INSERT INTO flashcard_content_versions (
    card_id, content_version, prompt, answer, linked_lesson_id, source_label, created_at
  )
  SELECT card.id, card.content_version, card.prompt, card.answer, card.linked_lesson_id, card.source_label,
    coalesce(attempt.created_at, source.activated_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  FROM flashcards card
  LEFT JOIN attempts attempt ON attempt.request_id = card.introduced_by_attempt
  LEFT JOIN anki_imports source ON source.source_sha256 = card.anki_source_sha256;
  CREATE TRIGGER flashcard_content_version_on_insert AFTER INSERT ON flashcards
  BEGIN
    INSERT INTO flashcard_content_versions (
      card_id, content_version, prompt, answer, linked_lesson_id, source_label, created_at
    ) VALUES (
      NEW.id, NEW.content_version, NEW.prompt, NEW.answer, NEW.linked_lesson_id, NEW.source_label,
      coalesce(
        (SELECT created_at FROM attempts WHERE request_id = NEW.introduced_by_attempt),
        (SELECT activated_at FROM anki_imports WHERE source_sha256 = NEW.anki_source_sha256),
        -- New manual cards are due at their creation time.
        CASE WHEN NEW.origin_kind = 'manual' THEN NEW.due_at END,
        strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      )
    );
  END;
  CREATE TABLE card_mutation_requests (
    request_id TEXT PRIMARY KEY,
    action TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    result_json TEXT NOT NULL CHECK (json_valid(result_json))
  ) STRICT;`,
  `CREATE TABLE flashcard_review_undos (
    request_id TEXT PRIMARY KEY,
    review_sequence INTEGER NOT NULL UNIQUE REFERENCES flashcard_reviews(sequence),
    prior_revision INTEGER NOT NULL CHECK (prior_revision > 0),
    undone_at TEXT NOT NULL,
    result_json TEXT NOT NULL CHECK (json_valid(result_json))
  ) STRICT;
  CREATE TABLE flashcard_offline_batches (
    id TEXT PRIMARY KEY,
    profile_id TEXT NOT NULL REFERENCES profile_metadata(id),
    prepared_at TEXT NOT NULL
  ) STRICT;
  CREATE TABLE flashcard_offline_items (
    batch_id TEXT NOT NULL REFERENCES flashcard_offline_batches(id),
    card_id TEXT NOT NULL REFERENCES flashcards(id),
    revision INTEGER NOT NULL CHECK (revision >= 0),
    content_version TEXT NOT NULL,
    PRIMARY KEY (batch_id, card_id)
  ) STRICT;
  ALTER TABLE flashcard_reviews ADD COLUMN prior_due_at TEXT;
  ALTER TABLE flashcard_reviews ADD COLUMN offline_batch_id TEXT REFERENCES flashcard_offline_batches(id);
  ALTER TABLE flashcard_reviews ADD COLUMN received_at TEXT CHECK ((offline_batch_id IS NULL) = (received_at IS NULL));`,
  `CREATE TABLE flashcard_candidates (
    id TEXT PRIMARY KEY,
    prompt TEXT NOT NULL,
    answer TEXT NOT NULL,
    source_version TEXT NOT NULL,
    lesson_id TEXT NOT NULL,
    source_label TEXT NOT NULL,
    introduced_by_attempt TEXT NOT NULL REFERENCES attempts(request_id),
    offered_at TEXT NOT NULL,
    decision TEXT CHECK (decision IN ('approved', 'dismissed')),
    decided_at TEXT,
    card_id TEXT UNIQUE REFERENCES flashcards(id),
    CHECK ((decision IS NULL) = (decided_at IS NULL)),
    CHECK ((decision IS 'approved') = (card_id IS NOT NULL))
  ) STRICT;
  CREATE INDEX flashcard_pending_candidates ON flashcard_candidates (offered_at, id) WHERE decision IS NULL;
  CREATE INDEX flashcard_approved_candidates ON flashcard_candidates (decided_at) WHERE decision = 'approved';
  CREATE TABLE flashcard_candidate_preferences (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    daily_limit INTEGER NOT NULL CHECK (daily_limit BETWEEN 0 AND 100)
  ) STRICT;`,
  `CREATE TABLE learning_entry (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    path TEXT NOT NULL CHECK (path IN ('beginner', 'returning')),
    previous_level TEXT CHECK (previous_level IN ('unknown', 'N5', 'N4', 'N3', 'N2', 'N1')),
    CHECK ((path = 'beginner' AND previous_level IS NULL) OR (path = 'returning' AND previous_level IS NOT NULL))
  ) STRICT;`,
  `CREATE TABLE foundation_attempts (
    sequence INTEGER PRIMARY KEY,
    request_id TEXT NOT NULL UNIQUE,
    exercise_id TEXT NOT NULL,
    content_version TEXT NOT NULL,
    answer TEXT NOT NULL,
    correct INTEGER NOT NULL CHECK (correct IN (0, 1)),
    created_at TEXT NOT NULL
  ) STRICT;
  CREATE INDEX foundation_correct_by_version ON foundation_attempts (content_version, exercise_id, sequence)
    WHERE correct = 1;`,
  `CREATE TABLE transfer_attempts (
    sequence INTEGER PRIMARY KEY,
    request_id TEXT NOT NULL UNIQUE,
    lesson_id TEXT NOT NULL,
    exercise_id TEXT NOT NULL,
    content_version TEXT NOT NULL,
    answer TEXT NOT NULL,
    correct INTEGER NOT NULL CHECK (correct IN (0, 1)),
    created_at TEXT NOT NULL
  ) STRICT;
  CREATE UNIQUE INDEX transfer_completed ON transfer_attempts (content_version, lesson_id, exercise_id)
    WHERE correct = 1;`,
  `CREATE TABLE lesson_route_events (
    request_id TEXT PRIMARY KEY,
    lesson_id TEXT NOT NULL,
    content_version TEXT NOT NULL,
    revision INTEGER NOT NULL CHECK (revision > 0),
    signature_sha256 TEXT NOT NULL CHECK (length(signature_sha256) = 64),
    part TEXT NOT NULL CHECK (part IN ('main', 'delayed')),
    state_json TEXT NOT NULL CHECK (json_type(state_json) = 'object'),
    feedback_json TEXT NOT NULL CHECK (json_type(feedback_json) IN ('object', 'null')),
    review_answer TEXT CHECK (review_answer IS NULL OR length(review_answer) BETWEEN 1 AND 240),
    created_at TEXT NOT NULL,
    UNIQUE (lesson_id, content_version, revision)
  ) STRICT;
  CREATE TABLE lesson_route_preferences (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    furigana_mode TEXT NOT NULL CHECK (furigana_mode IN ('always', 'unfamiliar', 'on-demand'))
  ) STRICT;`,
  `CREATE TABLE recovery_events (
    sequence INTEGER PRIMARY KEY,
    request_id TEXT NOT NULL UNIQUE,
    skill_id TEXT NOT NULL,
    content_version TEXT NOT NULL,
    revision INTEGER NOT NULL CHECK (revision > 0),
    signature_sha256 TEXT NOT NULL CHECK (length(signature_sha256) = 64),
    state_json TEXT NOT NULL CHECK (json_type(state_json) = 'object')
      CHECK (json_extract(state_json, '$.revision') IS revision),
    summary_json TEXT CHECK (summary_json IS NULL OR json_type(summary_json) = 'object'),
    created_at TEXT NOT NULL,
    UNIQUE (skill_id, content_version, revision)
  ) STRICT;
  CREATE INDEX recovery_completed_by_skill ON recovery_events (skill_id, sequence)
    WHERE summary_json IS NOT NULL;`,
  `CREATE TABLE recovery_practice_attempts (
    ${recoveryPracticeFields},
    CHECK ((status = 'review') = (review_answer IS NOT NULL))
  ) STRICT;
  CREATE INDEX recovery_practice_by_block ON recovery_practice_attempts (block_id, content_version, sequence);`,
  `CREATE TABLE sensei_cafe_attempts (
    sequence INTEGER PRIMARY KEY,
    request_id TEXT NOT NULL UNIQUE,
    scene_id TEXT NOT NULL,
    content_version TEXT NOT NULL,
    answer_sha256 TEXT NOT NULL CHECK (length(answer_sha256) = 64),
    correct INTEGER NOT NULL CHECK (correct IN (0, 1)),
    created_at TEXT NOT NULL
  ) STRICT;
  CREATE INDEX sensei_cafe_by_scene ON sensei_cafe_attempts (scene_id, content_version, sequence);`,
  `CREATE TABLE sensei_conversation_sessions (
    sequence INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    content_version TEXT NOT NULL,
    previous_id TEXT REFERENCES sensei_conversation_sessions(id),
    status TEXT NOT NULL CHECK (status IN ('active', 'completed')),
    step_index INTEGER NOT NULL CHECK (step_index >= 0),
    step_count INTEGER CHECK (step_count > 0),
    started_at TEXT NOT NULL,
    completed_at TEXT,
    CHECK (
      (status = 'active' AND completed_at IS NULL AND (step_count IS NULL OR step_index < step_count)) OR
      (status = 'completed' AND completed_at IS NOT NULL AND step_count IS NOT NULL AND step_index = step_count)
    )
  ) STRICT;
  CREATE INDEX sensei_conversation_by_version ON sensei_conversation_sessions (content_version, sequence);
  CREATE UNIQUE INDEX sensei_conversation_active ON sensei_conversation_sessions (content_version)
    WHERE status = 'active';
  CREATE TABLE sensei_conversation_attempts (
    sequence INTEGER PRIMARY KEY,
    request_id TEXT NOT NULL UNIQUE,
    session_id TEXT NOT NULL REFERENCES sensei_conversation_sessions(id),
    step_id TEXT NOT NULL,
    step_index INTEGER NOT NULL CHECK (step_index >= 0),
    answer_sha256 TEXT NOT NULL CHECK (length(answer_sha256) = 64),
    assisted INTEGER NOT NULL CHECK (assisted IN (0, 1)),
    outcome TEXT NOT NULL CHECK (outcome IN ('accepted', 'retry', 'review')),
    created_at TEXT NOT NULL
  ) STRICT;
  CREATE INDEX sensei_conversation_by_session ON sensei_conversation_attempts (session_id, step_index);
  CREATE UNIQUE INDEX sensei_conversation_accepted_step ON sensei_conversation_attempts (session_id, step_index)
    WHERE outcome = 'accepted';`,
  `ALTER TABLE sensei_conversation_sessions ADD COLUMN order_drink TEXT
    CHECK (order_drink IN ('iced-tea', 'hot-tea', 'iced-coffee', 'hot-coffee'));
  ALTER TABLE sensei_conversation_sessions ADD COLUMN order_quantity INTEGER
    CHECK (order_quantity IN (1, 2));
  ALTER TABLE sensei_conversation_sessions ADD COLUMN order_service TEXT
    CHECK (order_service IN ('here', 'takeaway'));
  ALTER TABLE sensei_conversation_sessions ADD COLUMN order_sugar TEXT
    CHECK (order_sugar IN ('with', 'without'));
  ALTER TABLE sensei_conversation_attempts ADD COLUMN facts_patch_sha256 TEXT
    CHECK (facts_patch_sha256 IS NULL OR (length(facts_patch_sha256) = 64 AND outcome = 'accepted'));`,
  `CREATE TABLE sensei_conversation_practice_attempts (
    sequence INTEGER PRIMARY KEY,
    request_id TEXT NOT NULL UNIQUE,
    session_id TEXT NOT NULL REFERENCES sensei_conversation_sessions(id),
    item_id TEXT NOT NULL,
    option_sha256 TEXT NOT NULL CHECK (length(option_sha256) = 64),
    correct INTEGER NOT NULL CHECK (correct IN (0, 1)),
    created_at TEXT NOT NULL
  ) STRICT;
  CREATE INDEX sensei_conversation_practice_by_item ON sensei_conversation_practice_attempts (session_id, item_id, sequence);
  CREATE UNIQUE INDEX sensei_conversation_practice_passed ON sensei_conversation_practice_attempts (session_id, item_id)
    WHERE correct = 1;`,
  `ALTER TABLE sensei_conversation_sessions ADD COLUMN meeting_place TEXT
    CHECK (meeting_place IN ('station-front', 'east-exit'));
  ALTER TABLE sensei_conversation_sessions ADD COLUMN meeting_time INTEGER
    CHECK (meeting_time IN (3, 4, 5));
  ALTER TABLE sensei_conversation_sessions ADD COLUMN meeting_confirmed TEXT
    CHECK (meeting_confirmed = 'confirmed');`,
  `ALTER TABLE sensei_conversation_attempts ADD COLUMN requested_assisted INTEGER
    CHECK (requested_assisted IN (0, 1) AND requested_assisted <= assisted);
  CREATE TABLE sensei_conversation_hints (
    sequence INTEGER PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sensei_conversation_sessions(id),
    step_id TEXT NOT NULL,
    step_index INTEGER NOT NULL CHECK (step_index >= 0),
    level INTEGER NOT NULL CHECK (level IN (1, 2)),
    created_at TEXT NOT NULL,
    UNIQUE (session_id, step_index, level)
  ) STRICT;
  CREATE INDEX sensei_conversation_hints_by_step ON sensei_conversation_hints (session_id, step_id);`,
  `CREATE TABLE sensei_preferences (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    focus TEXT NOT NULL CHECK (focus IN ('lesson', 'conversation', 'assessment', 'listening', 'pronunciation', 'review')),
    scene TEXT NOT NULL CHECK (scene IN ('any', 'cafe', 'meeting')),
    revision INTEGER NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
    updated_at TEXT NOT NULL
  ) STRICT;`,
  `ALTER TABLE sensei_cafe_attempts ADD COLUMN needs_review INTEGER NOT NULL DEFAULT 0
    CHECK (needs_review IN (0, 1) AND (needs_review = 0 OR correct = 0));`,
  `ALTER TABLE sensei_cafe_attempts ADD COLUMN criteria_json TEXT
    CHECK (criteria_json IS NULL OR (json_type(criteria_json) = 'array'
      AND json_array_length(criteria_json) BETWEEN 2 AND 3));`,
  `CREATE TABLE sensei_listening_preferences (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    show_japanese INTEGER NOT NULL CHECK (show_japanese IN (0, 1)),
    show_russian INTEGER NOT NULL CHECK (show_russian IN (0, 1)),
    choice_rate REAL NOT NULL CHECK (choice_rate IN (0.8, 1.0)),
    dictation_rate REAL NOT NULL CHECK (dictation_rate IN (0.8, 1.0)),
    comprehension_rate REAL NOT NULL CHECK (comprehension_rate IN (0.8, 1.0)),
    retell_rate REAL NOT NULL CHECK (retell_rate IN (0.8, 1.0)),
    revision INTEGER NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
    updated_at TEXT NOT NULL
  ) STRICT;`,
  `ALTER TABLE attempts ADD COLUMN active_answer_ms INTEGER
    CHECK (active_answer_ms IS NULL OR active_answer_ms BETWEEN 1 AND 900000);`,
  `CREATE TABLE IF NOT EXISTS lesson_route_answer_times (
    request_id TEXT PRIMARY KEY REFERENCES lesson_route_events(request_id) ON DELETE CASCADE,
    active_ms INTEGER NOT NULL CHECK (active_ms BETWEEN 1 AND 900000)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS flashcard_review_times (
    request_id TEXT PRIMARY KEY REFERENCES flashcard_reviews(request_id) ON DELETE CASCADE,
    active_ms INTEGER NOT NULL CHECK (active_ms BETWEEN 1 AND 900000)
  ) STRICT;`,
  `CREATE TABLE IF NOT EXISTS recovery_practice_answer_times (
    request_id TEXT PRIMARY KEY REFERENCES recovery_practice_attempts(request_id) ON DELETE CASCADE,
    active_ms INTEGER NOT NULL CHECK (active_ms BETWEEN 1 AND 900000)
  ) STRICT;`,
  `CREATE TABLE IF NOT EXISTS recovery_answer_times (
    request_id TEXT PRIMARY KEY REFERENCES recovery_events(request_id) ON DELETE CASCADE,
    active_ms INTEGER NOT NULL CHECK (active_ms BETWEEN 1 AND 900000)
  ) STRICT;`,
  addTypedCards,
  `CREATE TABLE IF NOT EXISTS recovery_transfer_attempts (
    ${recoveryTransferAttemptFields},
    ${recoveryTransferReviewConstraint}
  ) STRICT;
  CREATE INDEX IF NOT EXISTS recovery_transfer_by_check
    ON recovery_transfer_attempts (topic_id, exercise_id, content_version, sequence);
  CREATE UNIQUE INDEX IF NOT EXISTS recovery_transfer_one_independent
    ON recovery_transfer_attempts (topic_id, exercise_id, content_version) WHERE status = 'independent';`,
  `CREATE TABLE IF NOT EXISTS recovery_transfer_answer_times (
    request_id TEXT PRIMARY KEY REFERENCES recovery_transfer_attempts(request_id) ON DELETE CASCADE,
    active_ms INTEGER NOT NULL CHECK (active_ms BETWEEN 1 AND 900000)
  ) STRICT;`,
  function addRecoveryAnswerTimeModes(database) {
    for (const table of ['recovery_answer_times', 'recovery_practice_answer_times']) {
      const columns = database.prepare(`PRAGMA table_info(${table})`).all();
      if (columns.some(({ name }) => name === 'answer_mode')) continue;
      database.exec(`ALTER TABLE ${table} ADD COLUMN answer_mode TEXT NOT NULL DEFAULT 'text'
        CHECK (answer_mode IN ('text', 'listening'))`);
    }
  },
  function addRecoveryPlaybackTimes(database) {
    for (const table of ['recovery_answer_times', 'recovery_practice_answer_times']) {
      const columns = database.prepare(`PRAGMA table_info(${table})`).all();
      if (columns.some(({ name }) => name === 'playback_ms')) continue;
      database.exec(`ALTER TABLE ${table} ADD COLUMN playback_ms INTEGER
        CHECK (playback_ms BETWEEN 1 AND 900000)`);
    }
  },
  `CREATE TABLE IF NOT EXISTS recovery_speech_times (
    request_id TEXT PRIMARY KEY REFERENCES recovery_events(request_id) ON DELETE CASCADE,
    speech_ms INTEGER NOT NULL CHECK (speech_ms BETWEEN 1 AND 900000)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS recovery_practice_speech_times (
    request_id TEXT PRIMARY KEY REFERENCES recovery_practice_attempts(request_id) ON DELETE CASCADE,
    speech_ms INTEGER NOT NULL CHECK (speech_ms BETWEEN 1 AND 900000)
  ) STRICT;`,
  function addReadingCandidateOrigins(database) {
    const columns = database.prepare('PRAGMA table_info(flashcard_candidates)').all();
    if (columns.some(({ name }) => name === 'reading_origin_json')) return;
    database.exec(`
      ALTER TABLE flashcard_candidates RENAME TO flashcard_candidates_v37;
      CREATE TABLE flashcard_candidates (
        id TEXT PRIMARY KEY,
        prompt TEXT NOT NULL,
        answer TEXT NOT NULL,
        source_version TEXT NOT NULL,
        lesson_id TEXT,
        source_label TEXT NOT NULL,
        introduced_by_attempt TEXT REFERENCES attempts(request_id),
        offered_at TEXT NOT NULL,
        decision TEXT CHECK (decision IN ('approved', 'dismissed')),
        decided_at TEXT,
        card_id TEXT UNIQUE REFERENCES flashcards(id),
        reading_origin_json TEXT CHECK (json_type(reading_origin_json) IS 'object' OR reading_origin_json IS NULL),
        CHECK ((lesson_id IS NULL) = (reading_origin_json IS NOT NULL)),
        CHECK ((introduced_by_attempt IS NULL) = (reading_origin_json IS NOT NULL)),
        CHECK ((decision IS NULL) = (decided_at IS NULL)),
        CHECK ((decision IS 'approved') = (card_id IS NOT NULL))
      ) STRICT;
      INSERT INTO flashcard_candidates
        (id, prompt, answer, source_version, lesson_id, source_label, introduced_by_attempt, offered_at, decision, decided_at, card_id)
        SELECT id, prompt, answer, source_version, lesson_id, source_label, introduced_by_attempt, offered_at, decision, decided_at,
          card_id FROM flashcard_candidates_v37;
      DROP TABLE flashcard_candidates_v37;
      CREATE INDEX flashcard_pending_candidates ON flashcard_candidates (offered_at, id) WHERE decision IS NULL;
      CREATE INDEX flashcard_approved_candidates ON flashcard_candidates (decided_at) WHERE decision = 'approved';
    `);
  },
  `CREATE TABLE IF NOT EXISTS answer_drafts (
    mode TEXT NOT NULL CHECK (mode IN ('lesson', 'diagnostic', 'review', 'guided', 'guided-delayed')),
    exercise_id TEXT NOT NULL,
    content_version TEXT NOT NULL,
    revision INTEGER NOT NULL CHECK (revision > 0),
    generation INTEGER NOT NULL CHECK (generation >= 0),
    answer TEXT CHECK (length(answer) BETWEEN 1 AND 240),
    previous_answer TEXT CHECK (length(previous_answer) BETWEEN 1 AND 240),
    writer TEXT,
    PRIMARY KEY (mode, exercise_id)
  ) STRICT;`,
  `CREATE TABLE IF NOT EXISTS answer_assessments (
    request_id TEXT PRIMARY KEY,
    mode TEXT NOT NULL,
    exercise_id TEXT NOT NULL,
    content_version TEXT NOT NULL,
    entered TEXT NOT NULL CHECK (length(entered) BETWEEN 1 AND 240),
    status TEXT NOT NULL CHECK (status IN ('format', 'correct', 'incorrect', 'independent', 'assisted', 'review')),
    issues_json TEXT NOT NULL CHECK (json_type(issues_json) IS 'array'),
    created_at TEXT NOT NULL
  ) STRICT;`,
  database => {
    // A revision orders committed snapshots. One action may touch several rows.
    database.exec(`CREATE TABLE IF NOT EXISTS study_revision (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      revision INTEGER NOT NULL CHECK (revision >= 0)
    ) STRICT;
    INSERT OR IGNORE INTO study_revision VALUES (1, 0);`);
    const sources = [
      'attempts', 'answer_assessments', 'learning_entry', 'study_preferences',
      'foundation_attempts', 'transfer_attempts', 'lesson_route_events', 'lesson_route_preferences',
      'recovery_events', 'recovery_practice_attempts', 'recovery_transfer_attempts',
      'sensei_cafe_attempts', 'sensei_conversation_sessions', 'sensei_conversation_attempts',
      'sensei_conversation_practice_attempts', 'sensei_conversation_hints', 'sensei_preferences',
      'sensei_listening_preferences', 'flashcards', 'flashcard_reviews', 'flashcard_review_corrections',
      'flashcard_review_undos', 'flashcard_candidates', 'flashcard_candidate_preferences',
    ];
    for (const table of sources) {
      for (const verb of ['INSERT', 'UPDATE', 'DELETE']) {
        database.exec(`CREATE TRIGGER IF NOT EXISTS study_revision_${table}_${verb}
          AFTER ${verb} ON ${table} BEGIN
            UPDATE study_revision SET revision = revision + 1 WHERE singleton = 1;
          END`);
      }
    }
  },
  `CREATE TABLE IF NOT EXISTS recovery_guided_inputs (
    request_id TEXT PRIMARY KEY,
    profile_id TEXT NOT NULL,
    block_id TEXT NOT NULL,
    skill_id TEXT NOT NULL,
    content_version TEXT NOT NULL,
    attempt_revision INTEGER NOT NULL CHECK (attempt_revision >= 0),
    created_at TEXT NOT NULL
  ) STRICT;
  CREATE INDEX IF NOT EXISTS recovery_guided_inputs_by_skill
    ON recovery_guided_inputs (profile_id, skill_id, created_at);
  CREATE TRIGGER IF NOT EXISTS study_revision_recovery_guided_inputs_INSERT
    AFTER INSERT ON recovery_guided_inputs BEGIN
      UPDATE study_revision SET revision = revision + 1 WHERE singleton = 1;
    END;`,
  `CREATE TABLE IF NOT EXISTS foundation_reveals (
    request_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('unit', 'answer')),
    profile_id TEXT NOT NULL,
    content_version TEXT NOT NULL,
    target_id TEXT NOT NULL,
    attempt_revision INTEGER CHECK (attempt_revision >= 0),
    glyphs TEXT NOT NULL CHECK (length(glyphs) BETWEEN 1 AND 8),
    created_at TEXT NOT NULL,
    PRIMARY KEY (request_id, kind),
    CHECK ((kind = 'answer') = (attempt_revision IS NOT NULL))
  ) STRICT;
  CREATE INDEX IF NOT EXISTS foundation_reveals_by_profile_time ON foundation_reveals (profile_id, created_at);
  CREATE TRIGGER IF NOT EXISTS study_revision_foundation_reveals_INSERT
    AFTER INSERT ON foundation_reveals WHEN NEW.kind = 'unit' BEGIN
      UPDATE study_revision SET revision = revision + 1 WHERE singleton = 1;
    END;`,
  database => {
    const columns = database.prepare('PRAGMA table_info(learning_entry)').all();
    if (!columns.some(column => column.name === 'target_topic')) {
      database.exec(`ALTER TABLE learning_entry ADD COLUMN target_topic TEXT;
        ALTER TABLE learning_entry ADD COLUMN target_skill TEXT CHECK (
          (target_topic IS NULL AND target_skill IS NULL) OR
          (path = 'returning' AND previous_level <> 'unknown' AND
           target_topic IS NOT NULL AND target_skill IS NOT NULL AND
           length(target_topic) BETWEEN 1 AND 128 AND length(target_skill) BETWEEN 1 AND 128)
        );`);
    }
  },
  `CREATE TABLE IF NOT EXISTS particle_practice_facts (
    sequence INTEGER PRIMARY KEY,
    profile_id TEXT NOT NULL,
    source TEXT NOT NULL CHECK (source IN ('diagnostic', 'recovery')),
    request_id TEXT NOT NULL,
    exercise_id TEXT NOT NULL,
    outcome TEXT NOT NULL CHECK (outcome IN ('swap', 'correct')),
    expected TEXT NOT NULL CHECK (expected IN ('に', 'で')),
    created_at TEXT NOT NULL,
    UNIQUE (source, request_id)
  ) STRICT;
  CREATE INDEX IF NOT EXISTS particle_practice_facts_by_profile ON particle_practice_facts (profile_id, sequence);
  CREATE TABLE IF NOT EXISTS particle_practice_events (
    request_id TEXT PRIMARY KEY NOT NULL,
    profile_id TEXT NOT NULL,
    revision INTEGER NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
    fingerprint TEXT NOT NULL CHECK (length(fingerprint) = 64),
    fact_watermark INTEGER NOT NULL CHECK (fact_watermark >= 0),
    state_json TEXT NOT NULL CHECK (json_valid(state_json)),
    UNIQUE (profile_id, revision)
  ) STRICT;
  CREATE TRIGGER IF NOT EXISTS study_revision_particle_practice_facts_INSERT
    AFTER INSERT ON particle_practice_facts BEGIN
      UPDATE study_revision SET revision = revision + 1 WHERE singleton = 1;
    END;
  CREATE TRIGGER IF NOT EXISTS study_revision_particle_practice_events_INSERT
    AFTER INSERT ON particle_practice_events BEGIN
      UPDATE study_revision SET revision = revision + 1 WHERE singleton = 1;
    END;`,
  `CREATE TABLE IF NOT EXISTS wishes_state (
    profile_id TEXT PRIMARY KEY NOT NULL,
    revision INTEGER NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
    state_json TEXT NOT NULL CHECK (length(CAST(state_json AS BLOB)) <= ${wishesStateMaxBytes} AND json_type(state_json) = 'object')
  ) STRICT;
  CREATE TABLE IF NOT EXISTS wishes_receipts (
    profile_id TEXT NOT NULL,
    request_id TEXT NOT NULL,
    fingerprint TEXT NOT NULL CHECK (length(fingerprint) = 64),
    PRIMARY KEY (profile_id, request_id)
  ) STRICT;
  CREATE TRIGGER IF NOT EXISTS study_revision_wishes_receipts_INSERT
    AFTER INSERT ON wishes_receipts BEGIN
      UPDATE study_revision SET revision = revision + 1 WHERE singleton = 1;
    END;`,
  `DROP TRIGGER IF EXISTS study_revision_wishes_receipts_INSERT;
  ALTER TABLE wishes_state RENAME TO wishes_state_v46;
  ALTER TABLE wishes_receipts RENAME TO wishes_receipts_v46;
  CREATE TABLE wishes_state (
    profile_id TEXT NOT NULL,
    lesson_key TEXT NOT NULL CHECK (${wishesLessonKeyConstraint}),
    revision INTEGER NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
    state_json TEXT NOT NULL CHECK (length(CAST(state_json AS BLOB)) <= ${wishesStateMaxBytes} AND json_type(state_json) = 'object'),
    PRIMARY KEY (profile_id, lesson_key)
  ) STRICT;
  CREATE TABLE wishes_receipts (
    profile_id TEXT NOT NULL,
    lesson_key TEXT NOT NULL CHECK (${wishesLessonKeyConstraint}),
    request_id TEXT NOT NULL,
    fingerprint TEXT NOT NULL CHECK (length(fingerprint) = 64),
    PRIMARY KEY (profile_id, lesson_key, request_id)
  ) STRICT;
  INSERT INTO wishes_state (profile_id, lesson_key, revision, state_json)
    SELECT profile_id, '${legacyWishesLessonKey}', revision, state_json FROM wishes_state_v46;
  INSERT INTO wishes_receipts (profile_id, lesson_key, request_id, fingerprint)
    SELECT profile_id, '${legacyWishesLessonKey}', request_id, fingerprint FROM wishes_receipts_v46;
  DROP TABLE wishes_receipts_v46;
  DROP TABLE wishes_state_v46;
  CREATE TRIGGER study_revision_wishes_receipts_INSERT
    AFTER INSERT ON wishes_receipts BEGIN
      UPDATE study_revision SET revision = revision + 1 WHERE singleton = 1;
    END;`,
  `CREATE TABLE IF NOT EXISTS sensei_recovery_receipts (
    request_id TEXT PRIMARY KEY REFERENCES recovery_practice_attempts(request_id) ON DELETE CASCADE,
    profile_id TEXT NOT NULL,
    run_id TEXT NOT NULL,
    block_id TEXT NOT NULL,
    content_version TEXT NOT NULL,
    duration INTEGER NOT NULL CHECK (duration IN (5, 10, 20, 30, 60, 90, 120)),
    start_minutes INTEGER NOT NULL CHECK (start_minutes BETWEEN 0 AND duration),
    minutes INTEGER NOT NULL CHECK (minutes BETWEEN 0 AND start_minutes)
  ) STRICT;
  CREATE INDEX IF NOT EXISTS sensei_recovery_by_run ON sensei_recovery_receipts (profile_id, run_id);
  CREATE UNIQUE INDEX IF NOT EXISTS sensei_recovery_one_charge ON sensei_recovery_receipts
    (profile_id, run_id, block_id, content_version) WHERE minutes > 0;`,
  function addRecoveryTransferPromptHash(database) {
    const columns = database.prepare('PRAGMA table_info(recovery_transfer_attempts)').all();
    if (columns.some(({ name }) => name === 'prompt_sha256')) return;
    database.exec('ALTER TABLE recovery_transfer_attempts ADD COLUMN ' + recoveryTransferPromptColumn);
  },
  addRecoveryPracticeVoiceReview,
];

export const progressSchemaVersion = migrations.length;

export function migrateProgress(database) {
  // Rebuilding a referenced table requires disabling foreign keys before opening the transaction.
  const mayRebuild = database.prepare('PRAGMA user_version').get().user_version < latestReferencedTableRebuildVersion;
  const restoreForeignKeys = mayRebuild && database.prepare('PRAGMA foreign_keys').get().foreign_keys === 1;
  if (restoreForeignKeys) database.exec('PRAGMA foreign_keys = OFF');
  try {
    database.exec('BEGIN IMMEDIATE');
    try {
      const version = database.prepare('PRAGMA user_version').get().user_version;
      if (version < 0 || version > progressSchemaVersion) {
        throw new Error('Неподдерживаемая версия схемы профиля: ' + version);
      }

      // Some v45 profiles still have the six-column table without collection tombstones.
      if (version >= 32 && verifyCardCollectionsSchema(database, version)) {
        database.exec('ALTER TABLE card_collections ADD COLUMN removed_at TEXT');
      }

      for (let index = version; index < progressSchemaVersion; index++) {
        const migration = migrations[index];
        if (typeof migration === 'function') migration(database);
        else database.exec(migration);
        database.exec('PRAGMA user_version = ' + (index + 1));
      }

      verifyRecoveryTransferPromptSchema(database);
      verifyRecoveryPracticeReviewSchema(database);

      // Earlier v1 builds created this index after committing the initial schema.
      if (version > 0) {
        database.exec('CREATE INDEX IF NOT EXISTS attempts_by_exercise ON attempts (exercise_id, sequence)');
      }
      if (version < latestReferencedTableRebuildVersion && database.prepare('PRAGMA foreign_key_check').get()) {
        throw new Error('Миграция профиля нарушает целостность ссылок SQLite.');
      }
      database.exec('COMMIT');
    } finally {
      if (database.isTransaction) database.exec('ROLLBACK');
    }
  } finally {
    if (restoreForeignKeys) database.exec('PRAGMA foreign_keys = ON');
  }
}
