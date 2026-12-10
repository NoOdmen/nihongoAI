import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { access, appendFile, copyFile, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { backupKnowledge, restoreKnowledge } from '../lib/backup.mjs';
import { openKnowledgeStore } from '../lib/knowledge-store.mjs';

const filename = 'knowledge.sqlite';
const checksumFilename = filename + '.sha256';
const start = Date.parse('2026-01-03T08:00:00.000Z');
const time = milliseconds => new Date(start + milliseconds);
const digest = value => createHash('sha256').update(value).digest('hex');
const databasePath = directory => join(directory, filename);
const fingerprint = async directory => digest(await readFile(databasePath(directory))) + '\n';

async function workspace(t) {
  const directory = await mkdtemp(join(tmpdir(), 'nihongo-knowledge-backup-'));
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 3 }));
  return directory;
}

function stage(store, name, text, now) {
  const bytes = Buffer.from(text);
  return store.stage({ sha256: digest(bytes), format: 'txt', displayName: name + '.txt', bytes }, now);
}

function result(text) {
  return {
    extractorVersion: 'synthetic-v1', status: 'extracted', issues: [],
    fragments: [{ text, position: { kind: 'lines', startLine: 1, endLine: 1 } }],
  };
}

function contents(path, version = 2) {
  using database = new DatabaseSync(path, { readOnly: true });
  assert.equal(database.prepare('PRAGMA application_id').get().application_id, 0x4e4b4e57);
  assert.equal(database.prepare('PRAGMA user_version').get().user_version, version);
  const tables = ['knowledge_originals', 'knowledge_sources', 'knowledge_jobs', 'knowledge_fragments'];
  if (version === 2) tables.push('knowledge_reviews');
  return Object.fromEntries(tables.map(table => [table, database.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()]));
}

function assertStandalone(path) {
  using database = new DatabaseSync(path, { readOnly: true });
  assert.equal(database.prepare('PRAGMA journal_mode').get().journal_mode, 'delete');
  assert.equal(database.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  assert.deepEqual(database.prepare('PRAGMA foreign_key_check').all(), []);
}

test('онлайн-резерв знаний включает изменения из WAL, историю проверки и действующую аренду', async t => {
  const directory = await workspace(t);
  const source = join(directory, 'source');
  const backup = join(directory, 'backups', 'snapshot');
  const restored = join(directory, 'restored');
  await mkdir(source);
  await writeFile(join(source, 'progress.sqlite'), 'Синтетический файл прогресса');
  const store = openKnowledgeStore(databasePath(source));
  try {
    const text = '架空教材';
    const checked = stage(store, 'checked', text, time(0));
    const first = store.claim(time(1));
    assert.equal(first.jobId, checked.jobId);
    assert.equal(store.finish(first, result(text), time(2)), true);
    const view = store.inspect(checked.sourceId);
    assert.ok(view.reviewToken);
    assert.ok(store.review({ sourceId: checked.sourceId, reviewToken: view.reviewToken,
      evidence: 'Авторская синтетика для проверки резерва' }, time(3)));

    const active = stage(store, 'active', '別の資料', time(4));
    const lease = store.claim(time(5), 1_000);
    assert.equal(lease.jobId, active.jobId);
    assert.ok((await stat(databasePath(source) + '-wal')).size > 0);
    const original = contents(databasePath(source));
    assert.equal(original.knowledge_reviews.length, 1);
    assert.equal(original.knowledge_jobs.find(job => job.id === active.jobId).lease_id, lease.leaseId);
    assert.equal(await backupKnowledge(source, backup), databasePath(backup));
    assert.deepEqual((await readdir(backup)).sort(), [filename, checksumFilename]);
    assert.equal(await readFile(join(backup, checksumFilename), 'utf8'), await fingerprint(backup));
    assertStandalone(databasePath(backup));
    assert.deepEqual(contents(databasePath(backup)), original);
    await assert.rejects(backupKnowledge(source, backup), /новый каталог/u);
    assert.deepEqual(contents(databasePath(backup)), original);
    if (process.platform !== 'win32') {
      assert.equal((await stat(backup)).mode & 0o077, 0);
      assert.equal((await stat(databasePath(backup))).mode & 0o077, 0);
      assert.equal((await stat(join(backup, checksumFilename))).mode & 0o077, 0);
    }

    stage(store, 'later', 'Запись после резервирования', time(6));
    assert.equal(await restoreKnowledge(backup, restored), databasePath(restored));
    assert.deepEqual(await readdir(restored), [filename]);
    assertStandalone(databasePath(restored));
    const restoredBytes = await readFile(databasePath(restored));
    assert.deepEqual(restoredBytes, await readFile(databasePath(backup)));
    assert.deepEqual(contents(databasePath(restored)), original);
    if (process.platform !== 'win32') {
      assert.equal((await stat(restored)).mode & 0o077, 0);
      assert.equal((await stat(databasePath(restored))).mode & 0o077, 0);
    }
    await assert.rejects(restoreKnowledge(backup, restored), /новый каталог/u);
    assert.deepEqual(await readFile(databasePath(restored)), restoredBytes);

    const recovered = openKnowledgeStore(databasePath(restored));
    try {
      assert.equal(recovered.claim(time(1_004)), null);
      const resumed = recovered.claim(time(1_005));
      assert.equal(resumed.jobId, active.jobId);
      assert.equal(resumed.attempts, 2);
      assert.notEqual(resumed.leaseId, lease.leaseId);
      assert.equal(recovered.finish(resumed, result('別の資料'), time(1_006)), true);
      assert.equal(recovered.claim(time(1_007)), null);
    } finally {
      recovered.close();
    }
    assert.equal(await readFile(join(source, 'progress.sqlite'), 'utf8'), 'Синтетический файл прогресса');
    assert.equal(store.list().jobs.find(job => job.id === active.jobId).status, 'running');
    assert.equal(store.list().jobs.length, 3);
  } finally {
    store.close();
  }
});

test('установленная схема знаний v1 восстанавливается побайтно и мигрирует при открытии', async t => {
  const directory = await workspace(t);
  const source = join(directory, 'v1');
  const backup = join(directory, 'snapshot');
  const restored = join(directory, 'restored');
  await mkdir(source);
  const store = openKnowledgeStore(databasePath(source));
  try {
    stage(store, 'earlier', 'Материал старой базы', time(0));
  } finally {
    store.close();
  }
  {
    using database = new DatabaseSync(databasePath(source));
    database.exec('DROP TABLE knowledge_reviews; PRAGMA user_version = 1');
  }
  const before = contents(databasePath(source), 1);
  await backupKnowledge(source, backup);
  await restoreKnowledge(backup, restored);
  assert.deepEqual(contents(databasePath(source), 1), before);
  assert.deepEqual(contents(databasePath(restored), 1), before);
  assert.deepEqual(await readFile(databasePath(restored)), await readFile(databasePath(backup)));
  const migrated = openKnowledgeStore(databasePath(restored));
  try {
    assert.equal(migrated.list().jobs.length, 1);
    assert.deepEqual(contents(databasePath(restored)), { ...before, knowledge_reviews: [] });
  } finally {
    migrated.close();
  }
});

test('повреждённые или несовместимые копии знаний не публикуются', async t => {
  const directory = await workspace(t);
  const source = join(directory, 'source');
  const backup = join(directory, 'snapshot');
  await mkdir(source);
  const store = openKnowledgeStore(databasePath(source));
  try {
    stage(store, 'fixture', 'Синтетический материал', time(0));
  } finally {
    store.close();
  }
  await backupKnowledge(source, backup);

  const cases = [
    { key: 'hash', reason: /SHA-256 резервной копии не совпадает/u },
    { key: 'application-id', sql: 'PRAGMA application_id = 0', reason: /не является хранилищем знаний/u },
    { key: 'version', sql: 'PRAGMA user_version = 3', reason: /Неподдерживаемая версия схемы хранилища знаний/u },
    { key: 'reviews', sql: 'DROP TABLE knowledge_reviews', reason: /knowledge_reviews/u },
    { key: 'foreign-key', sql: 'DELETE FROM knowledge_originals', reason: /повреждённые ссылки/u },
    { key: 'integrity', sql: 'PRAGMA ignore_check_constraints = ON; UPDATE knowledge_jobs SET attempts = -1',
      reason: /не прошла проверку целостности/u },
    { key: 'wal', sql: 'PRAGMA journal_mode = WAL', reason: /самостоятельный снимок SQLite без WAL/u },
  ];
  for (const { key, sql, reason } of cases) {
    await t.test(key, async () => {
      const candidate = join(directory, key);
      const restored = join(directory, key + '-restored');
      await mkdir(candidate);
      await copyFile(databasePath(backup), databasePath(candidate));
      if (sql) {
        using database = new DatabaseSync(databasePath(candidate), { enableForeignKeyConstraints: false });
        database.exec(sql);
      } else {
        await appendFile(databasePath(candidate), 'tampered');
      }
      const checksum = await fingerprint(sql ? candidate : backup);
      await writeFile(join(candidate, checksumFilename), checksum);
      await assert.rejects(restoreKnowledge(candidate, restored), reason);
      await assert.rejects(access(restored), { code: 'ENOENT' });
      if (key === 'application-id' || key === 'reviews' || key === 'integrity') {
        await assert.rejects(backupKnowledge(candidate, restored), reason);
        await assert.rejects(access(restored), { code: 'ENOENT' });
      }
    });
  }
});
