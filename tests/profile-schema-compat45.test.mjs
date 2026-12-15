import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { backupProfile, restoreProfile, transferLocalProfile } from '../lib/backup.mjs';
import { loadCourse } from '../lib/course.mjs';
import { openKnowledgeStore } from '../lib/knowledge-store.mjs';
import { openProgress } from '../lib/progress.mjs';
import { progressFilename } from '../lib/profile.mjs';
import { migrateProgress, progressSchemaVersion } from '../lib/schema.mjs';

const course = loadCourse(join(import.meta.dirname, '..', 'public', 'course.json'));
const time = '2026-01-15T12:00:00.000Z';
const legacyColumns = 'id, name, filter_json, created_at, updated_at, revision';
const legacyDefinition = `CREATE TABLE card_collections (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  filter_json TEXT NOT NULL CHECK (json_type(filter_json) = 'object'),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991)
) STRICT;`;
const collection = { id: 'legacy-test', name: 'Синтетическая подборка', filter: { q: 'かさ' }, revision: 3 };
const checksum = bytes => createHash('sha256').update(bytes).digest('hex');

async function workspace(t) {
  const path = await mkdtemp(join(tmpdir(), 'nihongo-compat45-'));
  t.after(() => rm(path, { recursive: true, force: true, maxRetries: 3 }));
  return path;
}

async function makeProfile(directory, { version = 45, definition, seed = false } = {}) {
  await mkdir(directory);
  const path = join(directory, progressFilename);
  using db = new DatabaseSync(path);
  migrateProgress(db);
  if (version === 45) {
    // All v46/v47 schema changes are confined to these two tables and their trigger.
    db.exec('DROP TABLE wishes_receipts; DROP TABLE wishes_state; PRAGMA user_version = 45;');
  }
  if (definition !== undefined) db.exec('DROP TABLE card_collections; ' + definition);
  if (seed) {
    db.prepare('INSERT INTO card_collections (' + legacyColumns + ') VALUES (?, ?, ?, ?, ?, ?)')
      .run(collection.id, collection.name, JSON.stringify(collection.filter), time, time, collection.revision);
    db.prepare(`INSERT INTO attempts (request_id, exercise_id, mode, correct, created_at, content_version, scope_id)
      VALUES (?, ?, 'diagnostic', 1, ?, ?, 'diagnostic')`)
      .run('10000000-0000-4000-8000-000000000001', course.diagnostic[0].id, time, course.version);
    db.exec("INSERT INTO learning_entry (singleton, path, previous_level) VALUES (1, 'returning', 'N4')");
    db.prepare(`INSERT INTO particle_practice_facts
      (profile_id, source, request_id, exercise_id, outcome, expected, created_at)
      SELECT id, 'diagnostic', ?, 'synthetic-particle', 'swap', 'に', ? FROM profile_metadata`)
      .run('10000000-0000-4000-8000-000000000002', time);
  }
  return path;
}

function readProfile(path) {
  using db = new DatabaseSync(path, { readOnly: true });
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  assert.equal(db.prepare('PRAGMA foreign_key_check').get(), undefined);
  const columns = db.prepare('PRAGMA table_info(card_collections)').all().map(row => row.name);
  return {
    version: db.prepare('PRAGMA user_version').get().user_version,
    hasTombstone: columns.includes('removed_at'),
    profile: db.prepare('SELECT * FROM profile_metadata').get(),
    collections: db.prepare('SELECT ' + legacyColumns + ' FROM card_collections ORDER BY id').all(),
    attempts: db.prepare('SELECT * FROM attempts ORDER BY sequence').all(),
    entry: db.prepare('SELECT * FROM learning_entry').get(),
    particles: db.prepare('SELECT * FROM particle_practice_facts ORDER BY sequence').all(),
    studyRevision: db.prepare('SELECT * FROM study_revision').get(),
  };
}

test('точная старая v45 без removed_at копируется только для чтения и после восстановления открывается без потерь', async t => {
  const root = await workspace(t);
  const source = join(root, 'source');
  const snapshot = join(root, 'snapshot');
  const restored = join(root, 'restored');
  const legacy = await makeProfile(source, { definition: legacyDefinition, seed: true });
  openKnowledgeStore(join(source, 'knowledge.sqlite')).close();
  const original = checksum(await readFile(legacy));
  const before = readProfile(legacy);
  assert.equal(before.version, 45);
  assert.equal(before.hasTombstone, false);
  assert.equal(before.collections.length, 1);
  assert.equal(before.attempts.length, 1);
  assert.equal(before.particles.length, 1);

  await transferLocalProfile(source, snapshot, false);
  assert.equal(checksum(await readFile(legacy)), original);
  assert.deepEqual(readProfile(legacy), before);
  const saved = join(snapshot, progressFilename);
  const manifest = JSON.parse(await readFile(join(snapshot, 'profile-backup.json'), 'utf8'));
  const part = manifest.parts.find(({ filename }) => filename === progressFilename);
  assert.equal(part.schema, 45);
  assert.equal(part.sha256, checksum(await readFile(saved)));
  assert.deepEqual(readProfile(saved), before);

  await transferLocalProfile(snapshot, restored, true);
  const restoredPath = join(restored, progressFilename);
  assert.equal(checksum(await readFile(restoredPath)), part.sha256);
  assert.deepEqual(readProfile(restoredPath), before);

  const opened = openProgress(restoredPath, course);
  try {
    assert.deepEqual(opened.cardCollections.list(), [collection]);
    const history = opened.exportHistory();
    assert.equal(history.profile.id, before.profile.id);
    assert.deepEqual(history.memory.collections, [collection]);
    assert.equal(history.attempts[0].exerciseId, course.diagnostic[0].id);
    assert.deepEqual(history.preferences.learningEntry, { path: 'returning', previousLevel: 'N4' });
  } finally {
    opened.close();
  }
  assert.deepEqual(readProfile(restoredPath), { ...before, version: progressSchemaVersion, hasTombstone: true });
  assert.equal(checksum(await readFile(legacy)), original);
  assert.equal(checksum(await readFile(saved)), part.sha256);
});

test('полная v45 и текущая схема сохраняют существующие удалённые подборки', async t => {
  const root = await workspace(t);
  const source = join(root, 'source');
  const snapshot = join(root, 'snapshot');
  const restored = join(root, 'restored');
  const path = await makeProfile(source, { seed: true });
  {
    using db = new DatabaseSync(path);
    db.prepare('UPDATE card_collections SET removed_at = ? WHERE id = ?').run(time, collection.id);
  }
  await backupProfile(source, snapshot);
  const restoredPath = await restoreProfile(snapshot, restored);
  const opened = openProgress(restoredPath, course);
  try {
    assert.deepEqual(opened.cardCollections.list(), []);
  } finally {
    opened.close();
  }
  const current = await backupProfile(restored, join(root, 'current'));
  using db = new DatabaseSync(current, { readOnly: true });
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, progressSchemaVersion);
  assert.deepEqual({ ...db.prepare('SELECT id, revision, removed_at FROM card_collections').get() },
    { id: collection.id, revision: collection.revision, removed_at: time });
});

test('ошибка после добавления removed_at откатывает совместимость вместе с обновлением схемы', () => {
  using db = new DatabaseSync(':memory:');
  migrateProgress(db);
  db.exec('DROP TABLE card_collections; ' + legacyDefinition);
  db.exec('DROP TABLE wishes_receipts; DROP TABLE wishes_state; PRAGMA user_version = 45;');
  db.exec('CREATE TABLE wishes_receipts_v46 (marker TEXT) STRICT');
  db.prepare('INSERT INTO card_collections (' + legacyColumns + ') VALUES (?, ?, ?, ?, ?, ?)')
    .run(collection.id, collection.name, JSON.stringify(collection.filter), time, time, collection.revision);
  const original = db.prepare('SELECT * FROM card_collections').all();

  assert.throws(() => migrateProgress(db), /wishes_receipts_v46/u);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 45);
  assert.deepEqual(db.prepare('SELECT * FROM card_collections').all(), original);
  assert.equal(db.prepare("SELECT name FROM pragma_table_info('card_collections') WHERE name = 'removed_at'").get(),
    undefined);
  assert.equal(db.prepare("SELECT name FROM sqlite_schema WHERE name = 'wishes_state'").get(), undefined);
});

test('повреждённая таблица подборок отклоняется без публикации или частичной миграции', async t => {
  const root = await workspace(t);
  const cases = [
    { label: 'нет таблицы', definition: '' },
    { label: 'нет обязательного поля', definition: legacyDefinition.replace('  name TEXT NOT NULL,\n', '') },
    { label: 'неверный тип', definition: legacyDefinition.replace('revision INTEGER', 'revision TEXT') },
    { label: 'нет ограничения CHECK', definition: legacyDefinition.replace(" CHECK (json_type(filter_json) = 'object')", '') },
    { label: 'изменён строковый литерал CHECK', definition: legacyDefinition.replace("'object'", "'OBJECT'") },
    { label: 'CHECK на другой колонке', definition: legacyDefinition.replace('json_type(filter_json)', 'json_type(name)') },
    { label: 'маскировка сгенерированным полем', definition: legacyDefinition.replace(
      '  updated_at TEXT NOT NULL,', '  updated_at TEXT NOT NULL AS (created_at),') },
    { label: 'потерян removed_at в текущей версии', version: progressSchemaVersion, definition: legacyDefinition },
    { label: 'неверный тип removed_at в текущей версии', version: progressSchemaVersion,
      definition: legacyDefinition.replace('\n) STRICT;', ',\n  removed_at INTEGER\n) STRICT;') },
  ];
  for (const [index, { label, ...shape }] of cases.entries()) {
    await t.test(label, async () => {
      const fixture = join(root, String(index));
      const source = join(fixture, 'source');
      await mkdir(fixture);
      const path = await makeProfile(source, shape);
      const before = checksum(await readFile(path));
      await writeFile(join(source, progressFilename + '.sha256'), before + '\n');

      await assert.rejects(backupProfile(source, join(fixture, 'backup')), /card_collections/u);
      await assert.rejects(restoreProfile(source, join(fixture, 'restored')), /card_collections/u);
      assert.throws(() => openProgress(path, course), /card_collections/u);
      assert.deepEqual(await readdir(fixture), ['source']);
      assert.equal(checksum(await readFile(path)), before);
    });
  }
});
