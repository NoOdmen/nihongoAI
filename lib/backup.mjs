import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { backup, DatabaseSync } from 'node:sqlite';
import { link, mkdir, mkdtemp, readFile, rm, rmdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { progressFilename } from './profile.mjs';
import { progressSchemaVersion } from './schema.mjs';

const checksumFilename = progressFilename + '.sha256';

function verifySchema(database) {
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
    if (database.prepare('PRAGMA foreign_key_check').get()) {
      throw new Error('Копия SQLite содержит повреждённые ссылки.');
    }
  }
}

function validateNewSnapshot(path) {
  const database = new DatabaseSync(path, { defensive: true });
  try {
    // Close the snapshot as a standalone SQLite file before publishing it.
    database.exec('PRAGMA journal_mode = DELETE');
    verifySchema(database);
    verifyIntegrity(database);
  } finally {
    database.close();
  }
}

function verifyIntegrity(database) {
  const checks = database.prepare('PRAGMA integrity_check').all();
  if (checks.length !== 1 || checks[0].integrity_check !== 'ok') {
    throw new Error('Копия SQLite не прошла проверку целостности.');
  }
}

async function stageProfile(destinationDir, prepare) {
  const destination = resolve(destinationDir);
  const parent = dirname(destination);
  await mkdir(parent, { recursive: true });
  const staging = await mkdtemp(join(parent, '.nihongo-copy-'));
  try {
    const files = await prepare(staging);
    try {
      await mkdir(destination);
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
    return join(destination, progressFilename);
  } finally {
    await rm(staging, { recursive: true, force: true, maxRetries: 3 });
  }
}

export async function backupProfile(sourceDir, destinationDir) {
  const path = join(resolve(sourceDir), progressFilename);
  return stageProfile(destinationDir, async staging => {
    const stagedPath = join(staging, progressFilename);
    const source = new DatabaseSync(path, { readOnly: true, timeout: 5000, defensive: true });
    try {
      await backup(source, stagedPath);
    } finally {
      source.close();
    }
    validateNewSnapshot(stagedPath);

    const digest = createHash('sha256');
    for await (const chunk of createReadStream(stagedPath)) digest.update(chunk);
    await writeFile(join(staging, checksumFilename), digest.digest('hex') + '\n', { flag: 'wx' });
    return [checksumFilename, progressFilename];
  });
}

export async function restoreProfile(sourceDir, destinationDir) {
  const source = resolve(sourceDir);
  const expected = await readFile(join(source, checksumFilename), 'utf8').catch(error => {
    if (error.code === 'ENOENT') throw new Error('В копии отсутствует файл ' + checksumFilename + '.');
    throw error;
  });
  if (!/^[\da-f]{64}(?:\r?\n)?$/u.test(expected)) {
    throw new Error('Неверный формат SHA-256 резервной копии.');
  }

  return stageProfile(destinationDir, async staging => {
    const digest = createHash('sha256');
    const stagedPath = join(staging, progressFilename);
    await pipeline(
      createReadStream(join(source, progressFilename)),
      new Transform({
        transform(chunk, _encoding, done) {
          digest.update(chunk);
          done(null, chunk);
        },
      }),
      createWriteStream(stagedPath, { flags: 'wx' }),
    );
    if (digest.digest('hex') !== expected.trim()) {
      throw new Error('SHA-256 резервной копии не совпадает. Профиль не восстановлен.');
    }

    const database = new DatabaseSync(stagedPath, { readOnly: true, defensive: true });
    try {
      verifySchema(database);
      if (database.prepare('PRAGMA journal_mode').get().journal_mode !== 'delete') {
        throw new Error('Ожидается самостоятельный снимок SQLite без WAL.');
      }
      verifyIntegrity(database);
    } finally {
      database.close();
    }
    return [progressFilename];
  });
}
