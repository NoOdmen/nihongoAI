import { createHash, randomUUID } from 'node:crypto';
import { closeSync, openSync } from 'node:fs';
import { posix, win32 } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const applicationId = 0x4e4b4e57;
const schemaVersion = 1;
const maxBytes = 16 * 1024 * 1024;
const maxFragments = 10_000;
const maxIssues = 1_000;
const defaultLeaseMs = 5 * 60 * 1000;
const outputStatuses = new Set(['extracted', 'unsupported', 'failed']);
const codePattern = /^[a-z][a-z0-9_-]{0,63}$/u;
const isCode = value => typeof value === 'string' && value.trim() === value && codePattern.test(value);
const digest = value => createHash('sha256').update(value).digest('hex');
const isDigest = value => typeof value === 'string' && value.length === 64 && /^[0-9a-f]+$/u.test(value);
const atLeast = (value, min) => Number.isSafeInteger(value) && value >= min;

const schema = `
  CREATE TABLE knowledge_originals (
    sha256 TEXT PRIMARY KEY CHECK (length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
    bytes BLOB NOT NULL CHECK (length(bytes) <= ${maxBytes})
  ) STRICT;
  CREATE TABLE knowledge_sources (
    id TEXT PRIMARY KEY,
    sha256 TEXT NOT NULL REFERENCES knowledge_originals(sha256),
    format TEXT NOT NULL,
    display_name TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'quarantined' CHECK (status = 'quarantined'),
    rights TEXT NOT NULL DEFAULT 'unknown' CHECK (rights = 'unknown'),
    staged_at TEXT NOT NULL,
    UNIQUE (sha256, format)
  ) STRICT;
  CREATE TABLE knowledge_jobs (
    id TEXT PRIMARY KEY,
    source_id TEXT NOT NULL UNIQUE REFERENCES knowledge_sources(id),
    status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'completed', 'failed', 'cancelled')),
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    queued_at TEXT NOT NULL,
    started_at TEXT,
    updated_at TEXT NOT NULL,
    finished_at TEXT,
    lease_id TEXT,
    lease_expires_at TEXT,
    report_json TEXT CHECK (json_valid(report_json)),
    CHECK ((lease_id IS NULL) = (lease_expires_at IS NULL)),
    CHECK ((status = 'running') = (lease_id IS NOT NULL)),
    CHECK ((status IN ('completed', 'failed', 'cancelled')) = (finished_at IS NOT NULL)),
    CHECK ((status IN ('completed', 'failed')) = (report_json IS NOT NULL))
  ) STRICT;
  CREATE INDEX knowledge_jobs_by_queue ON knowledge_jobs (queued_at, id) WHERE status IN ('queued', 'running');
  CREATE TABLE knowledge_fragments (
    job_id TEXT NOT NULL REFERENCES knowledge_jobs(id),
    fragment_index INTEGER NOT NULL CHECK (fragment_index >= 0),
    text TEXT NOT NULL CHECK (length(text) > 0),
    position_json TEXT NOT NULL CHECK (json_valid(position_json)),
    sha256 TEXT NOT NULL CHECK (length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
    PRIMARY KEY (job_id, fragment_index)
  ) STRICT;
`;

function transaction(database, begin, run) {
  database.exec(begin);
  try {
    const result = run();
    database.exec('COMMIT');
    return result;
  } finally {
    if (database.isTransaction) database.exec('ROLLBACK');
  }
}

function precreatePrivate(path) {
  if (path === ':memory:') return;
  try {
    closeSync(openSync(path, 'wx', 0o600));
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
}

function initialize(database) {
  transaction(database, 'BEGIN IMMEDIATE', () => {
    const { user_version: version } = database.prepare('PRAGMA user_version').get();
    const { application_id: id } = database.prepare('PRAGMA application_id').get();
    if (id === applicationId && version === schemaVersion) return;
    if (id !== 0 || version !== 0 || database.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get()) {
      throw new Error('Файл не является поддерживаемым хранилищем знаний NihongoAI.');
    }
    database.exec(schema);
    database.exec(`PRAGMA application_id = ${applicationId}; PRAGMA user_version = ${schemaVersion}`);
  });
  database.exec('PRAGMA journal_mode = WAL');
}

function displayBasename(value) {
  if (typeof value !== 'string' || !value.isWellFormed()) throw new TypeError('Укажите имя источника.');
  const name = win32.basename(posix.basename(value)).trim();
  if (!name || name === '.' || name === '..' || /[\x00-\x1f\x7f]/u.test(name)) {
    throw new TypeError('Укажите корректное имя файла источника.');
  }
  return name;
}

function fragmentPosition(position) {
  if (position?.kind === 'lines') {
    const { startLine, endLine } = position;
    if (atLeast(startLine, 1) && atLeast(endLine, startLine)) return { kind: 'lines', startLine, endLine };
  }
  if (position?.kind === 'time') {
    const { startMs, endMs } = position;
    if (atLeast(startMs, 0) && atLeast(endMs, startMs + 1)) return { kind: 'time', startMs, endMs };
  }
  throw new TypeError('Извлечённый фрагмент не содержит допустимой позиции.');
}

function reportFor(output) {
  const { extractorVersion, status, fragments, issues } = output ?? {};
  if (!isCode(extractorVersion) || !outputStatuses.has(status) ||
      !Array.isArray(fragments) || fragments.length > maxFragments ||
      (status !== 'extracted' && fragments.length !== 0) || !Array.isArray(issues) || issues.length > maxIssues) {
    throw new TypeError('Некорректный результат извлечения источника.');
  }
  return {
    extractorVersion,
    status,
    fragmentCount: fragments.length,
    issues: Array.from(issues, issue => {
      const { code, line } = issue ?? {};
      if (!isCode(code) || (line !== undefined && !atLeast(line, 1))) {
        throw new TypeError('Некорректный код или номер строки в отчёте извлечения.');
      }
      return line === undefined ? { code } : { code, line };
    }),
  };
}

export function openKnowledgeStore(path) {
  precreatePrivate(path);
  const database = new DatabaseSync(path, { defensive: true, enableForeignKeyConstraints: true, timeout: 5000 });
  try {
    initialize(database);
    return knowledgeStore(database);
  } catch (error) {
    database.close();
    throw error;
  }
}

function knowledgeStore(database) {
  const findSourceJob = database.prepare(`SELECT source.id AS sourceId, job.id AS jobId, job.status
    FROM knowledge_sources source JOIN knowledge_jobs job ON job.source_id = source.id
    WHERE source.sha256 = ? AND source.format = ?`);
  const insertOriginal = database.prepare(`INSERT INTO knowledge_originals (sha256, bytes) VALUES (?, ?)
    ON CONFLICT(sha256) DO NOTHING`);
  const storedOriginal = database.prepare('SELECT bytes FROM knowledge_originals WHERE sha256 = ?');
  const insertSource = database.prepare(`INSERT INTO knowledge_sources (id, sha256, format, display_name, staged_at)
    VALUES (?, ?, ?, ?, ?)`);
  const insertJob = database.prepare(`INSERT INTO knowledge_jobs (id, source_id, status, queued_at, updated_at)
    VALUES (?, ?, 'queued', ?, ?)`);
  const sources = database.prepare(`SELECT source.id, source.sha256, source.display_name AS displayName, source.format,
    length(original.bytes) AS size, source.status, source.rights
    FROM knowledge_sources source JOIN knowledge_originals original ON original.sha256 = source.sha256
    ORDER BY source.staged_at, source.id`);
  const jobs = database.prepare(`SELECT id, source_id AS sourceId, status, attempts, queued_at AS queuedAt,
    started_at AS startedAt, updated_at AS updatedAt, finished_at AS finishedAt, report_json
    FROM knowledge_jobs ORDER BY queued_at, id`);
  const claimable = database.prepare(`SELECT id FROM knowledge_jobs
    WHERE status = 'queued' OR (status = 'running' AND lease_expires_at <= ?) ORDER BY queued_at, id LIMIT 1`);
  const takeLease = database.prepare(`UPDATE knowledge_jobs SET status = 'running', attempts = attempts + 1,
    lease_id = ?, lease_expires_at = ?, started_at = ?, updated_at = ? WHERE id = ?`);
  const leasedSource = database.prepare(`SELECT job.id AS jobId, job.source_id AS sourceId, source.format, source.sha256, original.bytes,
    job.lease_id AS leaseId, job.lease_expires_at AS leaseExpiresAt, job.attempts
    FROM knowledge_jobs job LEFT JOIN knowledge_sources source ON source.id = job.source_id
    LEFT JOIN knowledge_originals original ON original.sha256 = source.sha256 WHERE job.id = ?`);
  const hasLease = database.prepare(`SELECT 1 FROM knowledge_jobs
    WHERE id = ? AND status = 'running' AND lease_id = ? AND lease_expires_at > ?`);
  const insertFragment = database.prepare(`INSERT INTO knowledge_fragments
    (job_id, fragment_index, text, position_json, sha256) VALUES (?, ?, ?, ?, ?)`);
  const finishJob = database.prepare(`UPDATE knowledge_jobs SET status = ?, updated_at = ?, finished_at = ?,
    report_json = ?, lease_id = NULL, lease_expires_at = NULL WHERE id = ?`);
  const cancelJob = database.prepare(`UPDATE knowledge_jobs SET status = 'cancelled', updated_at = ?, finished_at = ?,
    lease_id = NULL, lease_expires_at = NULL WHERE id = ? AND status IN ('queued', 'running')`);
  const retryJob = database.prepare(`UPDATE knowledge_jobs SET status = 'queued', queued_at = ?, updated_at = ?,
    started_at = NULL, finished_at = NULL, report_json = NULL WHERE id = ? AND status IN ('failed', 'cancelled')`);

  function stage({ sha256, format, displayName, bytes }, now = new Date()) {
    if (!(bytes instanceof Uint8Array) || bytes.byteLength > maxBytes || !isDigest(sha256) || !isCode(format)) {
      throw new TypeError('Некорректный формат, SHA-256 или размер оригинала.');
    }
    const original = Buffer.from(bytes);
    if (digest(original) !== sha256) throw new Error('SHA-256 не совпадает с байтами оригинала.');
    const name = displayBasename(displayName);
    const time = now.toISOString();
    const sourceId = 'source-' + digest(JSON.stringify([sha256, format]));
    return transaction(database, 'BEGIN IMMEDIATE', () => {
      if (insertOriginal.run(sha256, original).changes === 0 && !original.equals(storedOriginal.get(sha256).bytes)) {
        throw new Error('Сохранённый оригинал не совпадает с исходными байтами.');
      }
      const previous = findSourceJob.get(sha256, format);
      if (previous) return { ...previous, alreadyStaged: true };
      const jobId = randomUUID();
      insertSource.run(sourceId, sha256, format, name, time);
      insertJob.run(jobId, sourceId, time, time);
      return { sourceId, jobId, status: 'queued', alreadyStaged: false };
    });
  }

  function list() {
    return transaction(database, 'BEGIN', () => ({
      sources: sources.all().map(source => ({ ...source })),
      jobs: jobs.all().map(({ report_json, ...job }) => ({ ...job, report: report_json === null ? null : JSON.parse(report_json) })),
    }));
  }

  function claim(now, leaseMs = defaultLeaseMs) {
    if (!atLeast(leaseMs, 1)) throw new TypeError('Укажите положительный срок аренды задачи.');
    return transaction(database, 'BEGIN IMMEDIATE', () => {
      const current = now ?? new Date();
      const time = current.toISOString();
      const expiresAt = new Date(current.getTime() + leaseMs).toISOString();
      const job = claimable.get(time);
      if (!job) return null;
      takeLease.run(randomUUID(), expiresAt, time, time, job.id);
      const { bytes, ...lease } = leasedSource.get(job.id);
      if (!bytes || bytes.byteLength > maxBytes || digest(bytes) !== lease.sha256) {
        const report = {
          extractorVersion: 'knowledge-integrity-v1',
          status: 'failed',
          fragmentCount: 0,
          issues: [{ code: 'original_hash_mismatch' }],
        };
        finishJob.run('failed', time, time, JSON.stringify(report), lease.jobId);
        return { jobId: lease.jobId, sourceId: lease.sourceId, report };
      }
      return { ...lease, bytes: Buffer.from(bytes) };
    });
  }

  function finish(claim, output, now) {
    if (typeof claim?.jobId !== 'string' || typeof claim.leaseId !== 'string') return false;
    return transaction(database, 'BEGIN IMMEDIATE', () => {
      const time = (now ?? new Date()).toISOString();
      if (!hasLease.get(claim.jobId, claim.leaseId, time)) return false;
      const report = reportFor(output);
      let totalBytes = 0;
      for (const [index, fragment] of output.fragments.entries()) {
        const text = fragment?.text;
        if (typeof text !== 'string' || !text.isWellFormed() || !text.trim() || text.includes('\u0000')) {
          throw new TypeError('Извлечённый фрагмент не содержит допустимого текста.');
        }
        totalBytes += Buffer.byteLength(text, 'utf8');
        if (totalBytes > maxBytes) throw new TypeError('Объём извлечённых фрагментов превышает допустимый.');
        const position = fragmentPosition(fragment.position);
        insertFragment.run(claim.jobId, index, text, JSON.stringify(position), digest(text));
      }
      const status = report.status === 'failed' ? 'failed' : 'completed';
      finishJob.run(status, time, time, JSON.stringify(report), claim.jobId);
      return true;
    });
  }

  function cancel(jobId, now = new Date()) {
    const time = now.toISOString();
    return typeof jobId === 'string' && cancelJob.run(time, time, jobId).changes === 1;
  }

  function retry(jobId, now = new Date()) {
    const time = now.toISOString();
    return typeof jobId === 'string' && retryJob.run(time, time, jobId).changes === 1;
  }

  return { stage, list, claim, finish, cancel, retry, close: () => database.close() };
}
