import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pipeline } from 'node:stream/promises';
import { cardDetailFields } from '../public/card-format.js';
import { progressFilename } from './profile.mjs';
import { progressSchemaVersion } from './schema.mjs';

const maxProjectionBytes = 64 * 1024 * 1024;

class AnkiExportError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

function exportBack(back, details) {
  const lines = [];
  for (const { key, label } of cardDetailFields) {
    const value = details?.[key];
    if (typeof value === 'string' && value.trim()) lines.push(label + ' — ' + value);
  }
  return lines.length ? back + '\n\n' + lines.join('\n') : back;
}

function readProjection(database) {
  const version = database.prepare('PRAGMA user_version').get().user_version;
  if (version < 1 || version > progressSchemaVersion) {
    throw new AnkiExportError('unsupported_schema');
  }
  if (database.prepare('PRAGMA integrity_check(1)').get().integrity_check !== 'ok' ||
      database.prepare('PRAGMA foreign_key_check').get()) {
    throw new AnkiExportError('invalid_profile');
  }
  database.prepare('SELECT sequence, request_id, exercise_id, mode, correct, created_at FROM attempts LIMIT 0');
  if (version === 1) throw new AnkiExportError('no_cards');

  database.prepare('SELECT content_version, scope_id FROM attempts LIMIT 0');
  const encoding = database.prepare('PRAGMA encoding').get().encoding.toLowerCase();
  const decoder = new TextDecoder(encoding, { fatal: true, ignoreBOM: true });
  const profile = database.prepare('SELECT CAST(id AS BLOB) AS id FROM profile_metadata WHERE singleton = 1').get();
  const profileId = decoder.decode(profile?.id);
  if (!profileId) throw new AnkiExportError('invalid_profile');
  if (version === 2) throw new AnkiExportError('no_cards');

  const fsrsSchedules = database.prepare('SELECT count(*) AS total FROM flashcards').get().total;
  const reviewEvents = database.prepare('SELECT count(*) AS total FROM flashcard_reviews').get().total;
  const reviewCorrections = version >= 6
    ? database.prepare('SELECT count(*) AS total FROM flashcard_review_corrections').get().total : 0;
  const ankiSourceLinks = version >= 7
    ? database.prepare('SELECT count(*) AS total FROM anki_import_cards').get().total : 0;
  const reviewUndos = version >= 10
    ? database.prepare('SELECT count(*) AS total FROM flashcard_review_undos').get().total : 0;
  if (!fsrsSchedules) throw new AnkiExportError('no_cards');

  const projection = {
    formatVersion: 1,
    cards: [],
    omitted: { fsrsSchedules, reviewEvents, reviewCorrections, ankiSourceLinks, reviewUndos },
  };
  const typedCards = version >= 32;
  let projectionBytes = Buffer.byteLength(JSON.stringify(projection));
  // In UTF-16 ASCII can occupy twice as many bytes in SQLite as in UTF-8 JSON.
  const textByteLimit = encoding === 'utf-8' ? maxProjectionBytes : 2 * maxProjectionBytes;
  const oversized = database.prepare(`
    SELECT 1 FROM flashcards
    WHERE length(CAST(prompt AS BLOB)) + length(CAST(answer AS BLOB))
      ${typedCards ? '+ coalesce(length(CAST(details_json AS BLOB)), 0)' : ''} > ?
    LIMIT 1
  `).get(textByteLimit);
  if (oversized) throw new AnkiExportError('projection_too_large');

  // node:sqlite truncates TEXT at NUL. Fetch stored bytes to retain the complete field.
  const rows = database.prepare(`
    SELECT CAST(id AS BLOB) AS id, CAST(prompt AS BLOB) AS front, CAST(answer AS BLOB) AS back,
      ${typedCards ? 'CAST(details_json AS BLOB)' : 'NULL'} AS details
    FROM flashcards ORDER BY id
  `);
  for (const row of rows.iterate()) {
    const nativeId = decoder.decode(row.id);
    if (!nativeId || row.front === null || row.back === null) {
      throw new AnkiExportError('invalid_profile');
    }
    const details = row.details === null ? null : JSON.parse(decoder.decode(row.details));
    const card = {
      id: createHash('sha256').update(JSON.stringify([profileId, nativeId])).digest('hex'),
      front: decoder.decode(row.front),
      back: exportBack(decoder.decode(row.back), details),
    };
    projectionBytes += Buffer.byteLength(JSON.stringify(card)) + Number(projection.cards.length > 0);
    if (projectionBytes > maxProjectionBytes) throw new AnkiExportError('projection_too_large');
    projection.cards.push(card);
  }
  return projection;
}

export function readAnkiExport(profileDir) {
  let database;
  try {
    database = new DatabaseSync(join(resolve(profileDir), progressFilename), {
      readOnly: true, defensive: true, timeout: 5000,
    });
    database.exec('BEGIN');
    const projection = readProjection(database);
    database.exec('COMMIT');
    return projection;
  } catch (error) {
    if (error instanceof AnkiExportError) throw error;
    throw new AnkiExportError('invalid_profile');
  } finally {
    database?.close();
  }
}

function quoteCsv(value) {
  return '"' + value.replaceAll('"', '""') + '"';
}

function* csvRows(cards) {
  yield '#separator:Comma\n#html:false\n#notetype:NihongoAI Text\n#columns:ID,Front,Back\n';
  for (const { id, front, back } of cards) {
    yield [id, front, back].map(quoteCsv).join(',') + '\n';
  }
}

export function writeAnkiCsv(cards, destination) {
  return pipeline(csvRows(cards), createWriteStream(destination, { flags: 'wx', mode: 0o600 }));
}
