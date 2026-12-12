import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { backup, DatabaseSync } from 'node:sqlite';
import { chmod, link, mkdir, mkdtemp, readFile, rm, rmdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { progressFilename } from './profile.mjs';
import { progressSchemaVersion } from './schema.mjs';
import { knowledgeApplicationId, knowledgeSchemaVersion } from './knowledge-store.mjs';

const profileSnapshot = { filename: progressFilename, verifySchema: verifyProfileSchema };
const knowledgeSnapshot = { filename: 'knowledge.sqlite', verifySchema: verifyKnowledgeSchema, privateFiles: true };

function verifyProfileSchema(database) {
  const version = database.prepare('PRAGMA user_version').get().user_version;
  if (version < 1 || version > progressSchemaVersion) {
    throw new Error('Неподдерживаемая версия схемы профиля: ' + version);
  }
  database.prepare('SELECT sequence, request_id, exercise_id, mode, correct, created_at FROM attempts LIMIT 0');
  if (version >= 2) {
    database.prepare('SELECT content_version, scope_id FROM attempts LIMIT 0');
    const profile = database.prepare('SELECT id FROM profile_metadata WHERE singleton = 1').get();
    if (!profile) throw new Error('В копии отсутствуют метаданные профиля.');
  }
  if (version >= 3) {
    database.prepare('SELECT id, definition_json FROM fsrs_configs LIMIT 0');
    database.prepare('SELECT id, config_id, due_at, state_json FROM flashcards LIMIT 0');
    database.prepare('SELECT sequence, request_id, rating, log_json, result_json FROM flashcard_reviews LIMIT 0');
  }
  if (version >= 4) {
    database.prepare('SELECT minutes FROM study_preferences WHERE singleton = 1');
  }
  if (version >= 5) {
    database.prepare('SELECT request_id, reserved_units, charged_units, result_json FROM tutor_requests LIMIT 0');
  }
  if (version >= 6) {
    database.prepare('SELECT state_before_json FROM flashcard_reviews LIMIT 0');
    database.prepare('SELECT review_sequence, previous_rating, rating, corrected_at FROM flashcard_review_corrections LIMIT 0');
  }
  if (version >= 7) {
    database.prepare('SELECT lesson_id, exercise_id, introduced_by_attempt, anki_source_sha256 FROM flashcards LIMIT 0');
    database.prepare('SELECT source_sha256, adapter_version, activated_at, receipt_json FROM anki_imports LIMIT 0');
    database.prepare(`
      SELECT source_sha256, source_card_id, source_note_id, source_deck_id, source_guid, card_id, skip_reason, matched_card_id
      FROM anki_import_cards LIMIT 0
    `);
    if (version >= 8) {
      database.prepare(`SELECT card_id, source_sha256, source_card_id, source_due_at, state_json
        FROM anki_memory_restorations LIMIT 0`);
    }
    if (version >= 9) {
      database.prepare('SELECT origin_kind, linked_lesson_id, source_label, paused_at FROM flashcards LIMIT 0');
      database.prepare('SELECT early FROM flashcard_reviews LIMIT 0');
      database.prepare(`
        SELECT card_id, content_version, prompt, answer, linked_lesson_id, source_label, created_at
        FROM flashcard_content_versions LIMIT 0
      `);
      database.prepare('SELECT request_id, action, fingerprint, result_json FROM card_mutation_requests LIMIT 0');
      const versionTrigger = database.prepare(`
        SELECT 1 FROM sqlite_schema WHERE type = 'trigger' AND name = 'flashcard_content_version_on_insert'
          AND tbl_name = 'flashcards'
      `).get();
      if (!versionTrigger) throw new Error('В копии отсутствует триггер записи начальной версии карточки.');
    }
    if (version >= 10) {
      database.prepare('SELECT prior_due_at, offline_batch_id, received_at FROM flashcard_reviews LIMIT 0');
      database.prepare('SELECT request_id, review_sequence, prior_revision, undone_at, result_json FROM flashcard_review_undos LIMIT 0');
      database.prepare('SELECT id, profile_id, prepared_at FROM flashcard_offline_batches LIMIT 0');
      database.prepare('SELECT batch_id, card_id, revision, content_version FROM flashcard_offline_items LIMIT 0');
    }
    if (version >= 11) {
      database.prepare(`SELECT id, prompt, answer, source_version, lesson_id, source_label,
        introduced_by_attempt, offered_at, decision, decided_at, card_id FROM flashcard_candidates LIMIT 0`);
      database.prepare('SELECT singleton, daily_limit FROM flashcard_candidate_preferences LIMIT 0');
    }
    if (version >= 12) {
      database.prepare('SELECT singleton, path, previous_level FROM learning_entry LIMIT 0');
    }
    if (version >= 13) {
      database.prepare(`SELECT sequence, request_id, exercise_id, content_version, answer, correct, created_at
        FROM foundation_attempts LIMIT 0`);
    }
    if (version >= 14) {
      database.prepare(`SELECT sequence, request_id, lesson_id, exercise_id, content_version, answer, correct, created_at
        FROM transfer_attempts LIMIT 0`);
    }
    if (version >= 15) {
      database.prepare(`SELECT request_id, lesson_id, content_version, revision, signature_sha256, part,
        state_json, feedback_json, review_answer, created_at FROM lesson_route_events LIMIT 0`);
      database.prepare('SELECT singleton, furigana_mode FROM lesson_route_preferences LIMIT 0');
    }
    if (version >= 16) {
      database.prepare(`SELECT sequence, request_id, skill_id, content_version, revision, signature_sha256,
        state_json, summary_json, created_at FROM recovery_events LIMIT 0`);
    }
    if (version >= 17) {
      database.prepare(`SELECT sequence, request_id, block_id, content_version, answer_sha256, status,
        review_answer, created_at FROM recovery_practice_attempts LIMIT 0`);
    }
    if (version >= 18) {
      database.prepare(`SELECT sequence, request_id, scene_id, content_version, answer_sha256, correct,
        created_at FROM sensei_cafe_attempts LIMIT 0`);
    }
    if (version >= 19) {
      database.prepare(`SELECT sequence, id, content_version, previous_id, status, step_index, step_count,
        started_at, completed_at FROM sensei_conversation_sessions LIMIT 0`);
      database.prepare(`SELECT sequence, request_id, session_id, step_id, step_index, answer_sha256, assisted,
        outcome, created_at FROM sensei_conversation_attempts LIMIT 0`);
    }
    if (version >= 20) {
      database.prepare(`SELECT order_drink, order_quantity, order_service, order_sugar
        FROM sensei_conversation_sessions LIMIT 0`);
      database.prepare('SELECT facts_patch_sha256 FROM sensei_conversation_attempts LIMIT 0');
    }
    if (version >= 21) {
      database.prepare(`SELECT sequence, request_id, session_id, item_id, option_sha256, correct, created_at
        FROM sensei_conversation_practice_attempts LIMIT 0`);
    }
    if (version >= 22) {
      database.prepare('SELECT meeting_place, meeting_time, meeting_confirmed FROM sensei_conversation_sessions LIMIT 0');
    }
    if (version >= 23) {
      database.prepare('SELECT requested_assisted FROM sensei_conversation_attempts LIMIT 0');
      database.prepare(`SELECT sequence, session_id, step_id, step_index, level, created_at
        FROM sensei_conversation_hints LIMIT 0`);
    }
    if (version >= 24) {
      database.prepare('SELECT singleton, focus, scene, revision, updated_at FROM sensei_preferences LIMIT 0');
    }
    if (version >= 25) {
      database.prepare('SELECT needs_review FROM sensei_cafe_attempts LIMIT 0');
    }
    if (version >= 26) {
      database.prepare('SELECT criteria_json FROM sensei_cafe_attempts LIMIT 0');
    }
    if (version >= 27) {
      database.prepare(`SELECT singleton, show_japanese, show_russian, choice_rate, dictation_rate, comprehension_rate,
        retell_rate, revision, updated_at FROM sensei_listening_preferences LIMIT 0`);
    }
    if (version >= 28) {
      database.prepare('SELECT active_answer_ms FROM attempts LIMIT 0');
    }
    if (version >= 29) {
      database.prepare('SELECT request_id, active_ms FROM lesson_route_answer_times LIMIT 0');
      database.prepare('SELECT request_id, active_ms FROM flashcard_review_times LIMIT 0');
    }
    if (version >= 30) {
      database.prepare('SELECT request_id, active_ms FROM recovery_practice_answer_times LIMIT 0');
    }
    if (version >= 31) {
      database.prepare('SELECT request_id, active_ms FROM recovery_answer_times LIMIT 0');
    }
    if (version >= 32) {
      database.prepare('SELECT card_type, direction, details_json FROM flashcards LIMIT 0');
      database.prepare('SELECT card_type, direction, details_json FROM flashcard_content_versions LIMIT 0');
      database.prepare('SELECT id, name, filter_json, created_at, updated_at, revision, removed_at FROM card_collections LIMIT 0');
    }
    if (version >= 33) {
      database.prepare(`SELECT sequence, request_id, topic_id, exercise_id, content_version,
        answer_sha256, status, review_answer, created_at FROM recovery_transfer_attempts LIMIT 0`);
    }
    if (version >= 34) {
      database.prepare('SELECT request_id, active_ms FROM recovery_transfer_answer_times LIMIT 0');
    }
    if (version >= 35) {
      database.prepare('SELECT answer_mode FROM recovery_answer_times LIMIT 0');
      database.prepare('SELECT answer_mode FROM recovery_practice_answer_times LIMIT 0');
    }
    if (version >= 36) {
      database.prepare('SELECT playback_ms FROM recovery_answer_times LIMIT 0');
      database.prepare('SELECT playback_ms FROM recovery_practice_answer_times LIMIT 0');
    }
    if (version >= 37) {
      database.prepare('SELECT request_id, speech_ms FROM recovery_speech_times LIMIT 0');
      database.prepare('SELECT request_id, speech_ms FROM recovery_practice_speech_times LIMIT 0');
    }
    if (version >= 38) {
      database.prepare('SELECT reading_origin_json FROM flashcard_candidates LIMIT 0');
    }
    if (version >= 39) {
      database.prepare('SELECT mode, exercise_id, content_version, revision, generation, answer, previous_answer, writer FROM answer_drafts LIMIT 0');
    }
    if (version >= 40) {
      database.prepare('SELECT request_id, mode, exercise_id, content_version, entered, status, issues_json, created_at FROM answer_assessments LIMIT 0');
    }
    verifyForeignKeys(database);
  }
}

function verifyKnowledgeSchema(database) {
  const { application_id: applicationId } = database.prepare('PRAGMA application_id').get();
  if (applicationId !== knowledgeApplicationId) {
    throw new Error('Копия SQLite не является хранилищем знаний NihongoAI.');
  }
  const { user_version: version } = database.prepare('PRAGMA user_version').get();
  if (version < 1 || version > knowledgeSchemaVersion) {
    throw new Error('Неподдерживаемая версия схемы хранилища знаний: ' + version);
  }

  const tables = [
    ['knowledge_originals', 'sha256, bytes'],
    ['knowledge_sources', 'id, sha256, format, display_name, status, rights, staged_at'],
    ['knowledge_jobs', 'id, source_id, status, attempts, queued_at, started_at, updated_at, finished_at, lease_id, lease_expires_at, report_json'],
    ['knowledge_fragments', 'job_id, fragment_index, text, position_json, sha256'],
  ];
  if (version >= 2) {
    const reviewColumns = 'source_id, revision, job_id, review_token, evidence, reviewed_at, quarantined_at';
    tables.push(['knowledge_reviews', version >= 6 ? reviewColumns + ', scope_json' : reviewColumns]);
  }
  if (version >= 3) {
    tables.push(['knowledge_annotations',
      'id, revision, request_id, kind, source_id, fragment_sha256, position_json, fragment_offset, text, archived, changed_at']);
  }
  if (version >= 4) {
    const exerciseColumns = 'id, source_id, fragment_sha256, position_json, question, options_json, expected, explanation, created_at';
    tables.push(
      ['knowledge_practice_exercises', version >= 11 ? exerciseColumns + ', kind, answers_json' : exerciseColumns],
      ['knowledge_practice_attempts', 'request_id, exercise_id, version, answer, answered_at, result_json'],
    );
  }
  if (version >= 5) {
    tables.push(['knowledge_coverage_links',
      'id, source_id, topic_id, skill_id, chapter_title, fragment_sha256, position_json, attribution, review_version, linked_at']);
  }
  const textEditionColumns = 'source_id, source_sha256, review_revision, fragment_sha256, position_json, revision, request_id, request_sha256, revoked, author, text, sha256, rights, rights_evidence, offline_allowed, changed_at';
  if (version >= 7) tables.push(['knowledge_adaptation_revisions', textEditionColumns]);
  if (version >= 12) tables.push(['knowledge_translation_revisions', textEditionColumns]);
  if (version >= 13) tables.push(['knowledge_fragment_audio_revisions',
    'source_id, source_sha256, review_revision, fragment_sha256, position_json, revision, request_id, request_sha256, revoked, author, label, kind, rights, rights_evidence, transcript_sha256, source_audio_sha256, audio_sha256, duration_ms, bytes, changed_at']);
  if (version >= 14) tables.push(['knowledge_voice_drafts', 'id, exercise_id, version, answer_digest, expires_at']);
  if (version >= 8) {
    const revisionColumns = 'id, revision, request_id, request_sha256, title, text, archived, changed_at';
    tables.push(
      ['knowledge_personal_lesson_revisions', version >= 9 ? revisionColumns + ', folder, tags_json' : revisionColumns],
      ['knowledge_personal_lesson_refs',
        'lesson_id, revision, ordinal, source_id, source_sha256, review_revision, fragment_sha256, position_json, kind, adaptation_revision, adaptation_sha256, exercise_id, exercise_version'],
    );
  }
  if (version >= 10) {
    tables.push(['knowledge_reading_revisions',
      'source_id, source_sha256, review_revision, fragment_sha256, position_json, edition, adaptation_revision, adaptation_sha256, revision, request_id, request_sha256, revoked, spans_json, sha256, evidence, changed_at']);
  }
  const findTable = database.prepare("SELECT 1 FROM sqlite_schema WHERE name = ? AND type = 'table'");
  for (const [table, columns] of tables) {
    if (!findTable.get(table)) throw new Error('В копии отсутствует таблица хранилища знаний: ' + table);
    database.prepare(`SELECT ${columns} FROM ${table} LIMIT 0`);
  }
  verifyForeignKeys(database);
}

function verifyForeignKeys(database) {
  if (database.prepare('PRAGMA foreign_key_check').get()) {
    throw new Error('Копия SQLite содержит повреждённые ссылки.');
  }
}

function validateNewSnapshot(path, verifySchema) {
  const database = new DatabaseSync(path, { defensive: true });
  try {
    // Close the snapshot as a standalone SQLite file before publishing it.
    database.exec('PRAGMA journal_mode = DELETE');
    verifySnapshot(database, verifySchema);
  } finally {
    database.close();
  }
}

function verifySnapshot(database, verifySchema) {
  verifySchema(database);
  if (database.prepare('PRAGMA journal_mode').get().journal_mode !== 'delete') {
    throw new Error('Ожидается самостоятельный снимок SQLite без WAL.');
  }
  const checks = database.prepare('PRAGMA integrity_check').all();
  if (checks.length !== 1 || checks[0].integrity_check !== 'ok') {
    throw new Error('Копия SQLite не прошла проверку целостности.');
  }
}

async function publishSnapshot(destinationDir, { filename, privateFiles }, prepare) {
  const destination = resolve(destinationDir);
  const parent = dirname(destination);
  await mkdir(parent, { recursive: true });
  const staging = await mkdtemp(join(parent, '.nihongo-copy-'));
  try {
    const files = await prepare(staging);
    try {
      await mkdir(destination, privateFiles ? { mode: 0o700 } : undefined);
    } catch (error) {
      if (error.code === 'EEXIST') throw new Error('Выберите новый каталог: ' + destination);
      throw error;
    }

    const published = [];
    try {
      for (const file of files) {
        const path = join(destination, file);
        await link(join(staging, file), path);
        published.push(path);
      }
    } catch (error) {
      for (const path of published) await rm(path, { force: true }).catch(() => {});
      await rmdir(destination).catch(() => {});
      throw error;
    }
    return join(destination, filename);
  } finally {
    await rm(staging, { recursive: true, force: true, maxRetries: 3 });
  }
}

async function backupDatabase(sourceDir, destinationDir, snapshot) {
  const { filename, verifySchema, privateFiles } = snapshot;
  const checksumFilename = filename + '.sha256';
  const path = join(resolve(sourceDir), filename);
  return publishSnapshot(destinationDir, snapshot, async staging => {
    const stagedPath = join(staging, filename);
    const source = new DatabaseSync(path, { readOnly: true, timeout: 5000, defensive: true });
    try {
      await backup(source, stagedPath);
    } finally {
      source.close();
    }
    validateNewSnapshot(stagedPath, verifySchema);
    if (privateFiles) await chmod(stagedPath, 0o600);

    const digest = createHash('sha256');
    for await (const chunk of createReadStream(stagedPath)) digest.update(chunk);
    await writeFile(join(staging, checksumFilename), digest.digest('hex') + '\n', {
      flag: 'wx', ...(privateFiles && { mode: 0o600 }),
    });
    return [checksumFilename, filename];
  });
}

async function restoreDatabase(sourceDir, destinationDir, snapshot) {
  const { filename, verifySchema, privateFiles } = snapshot;
  const checksumFilename = filename + '.sha256';
  const source = resolve(sourceDir);
  const expected = await readFile(join(source, checksumFilename), 'utf8').catch(error => {
    if (error.code === 'ENOENT') throw new Error('В копии отсутствует файл ' + checksumFilename + '.');
    throw error;
  });
  if (!/^[\da-f]{64}(?:\r?\n)?$/u.test(expected)) {
    throw new Error('Неверный формат SHA-256 резервной копии.');
  }

  return publishSnapshot(destinationDir, snapshot, async staging => {
    const digest = createHash('sha256');
    const stagedPath = join(staging, filename);
    await pipeline(
      createReadStream(join(source, filename)),
      new Transform({
        transform(chunk, _encoding, done) {
          digest.update(chunk);
          done(null, chunk);
        },
      }),
      createWriteStream(stagedPath, { flags: 'wx', ...(privateFiles && { mode: 0o600 }) }),
    );
    if (digest.digest('hex') !== expected.trim()) {
      throw new Error('SHA-256 резервной копии не совпадает. Профиль не восстановлен.');
    }

    const database = new DatabaseSync(stagedPath, { defensive: true });
    try {
      // SQLite's integrity_check skips CHECK constraints in read-only mode.
      // Use query_only to protect the private staged copy while checking them.
      database.exec('PRAGMA query_only = ON');
      verifySnapshot(database, verifySchema);
    } finally {
      database.close();
    }
    return [filename];
  });
}

export function backupProfile(sourceDir, destinationDir) {
  return backupDatabase(sourceDir, destinationDir, profileSnapshot);
}

export function restoreProfile(sourceDir, destinationDir) {
  return restoreDatabase(sourceDir, destinationDir, profileSnapshot);
}

export function backupKnowledge(sourceDir, destinationDir) {
  return backupDatabase(sourceDir, destinationDir, knowledgeSnapshot);
}

export function restoreKnowledge(sourceDir, destinationDir) {
  return restoreDatabase(sourceDir, destinationDir, knowledgeSnapshot);
}
