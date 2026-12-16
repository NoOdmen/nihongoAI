import { createHash, randomUUID } from 'node:crypto';
import { closeSync, openSync } from 'node:fs';
import { posix, win32 } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { grade } from './course.mjs';
import { gradeRecoveryPractice } from './recovery-practice.mjs';
import { openPersonalLessons, personalLessonSchema } from './knowledge-personal-lessons.mjs';
import { libraryReadingsSchema, openLibraryReadings } from './knowledge-readings.mjs';
import { libraryAudioSchema, openLibraryAudio } from './library-audio.mjs';
import { librarySearchExcerpt, librarySearchKinds, librarySearchPage, librarySearchTerms, matchesLibrarySearch } from './library-search.mjs';

export const knowledgeApplicationId = 0x4e4b4e57;
export const knowledgeSchemaVersion = 14;
const maxBytes = 16 * 1024 * 1024;
const maxFragments = 10_000;
const maxIssues = 1_000;
const maxEvidenceLength = 2_000;
const maxAnnotationLength = 2_000;
const maxPracticeQuestion = 600;
const maxPracticeOption = 240;
const maxPracticeAnswers = 16;
const maxPracticeExplanation = 2_000;
const voiceDraftLifetimeMs = 24 * 60 * 60 * 1000;
const practicePrefix = 'exercise-';
const maxCoverageChapterTitle = 200;
const maxCoverageAttribution = 400;
const maxAdaptationAuthor = 160;
const maxAdaptationText = 4_000;
const defaultLeaseMs = 5 * 60 * 1000;
const outputStatuses = new Set(['extracted', 'unsupported', 'failed']);
const codePattern = /^[a-z][a-z0-9_-]{0,63}$/u;
const isCode = value => typeof value === 'string' && value.trim() === value && codePattern.test(value);
const digest = value => createHash('sha256').update(value).digest('hex');
const sourceKey = (sha256, format) => 'source-' + digest(JSON.stringify([sha256, format]));
const isDigest = value => typeof value === 'string' && value.length === 64 && /^[0-9a-f]+$/u.test(value);
const atLeast = (value, min) => Number.isSafeInteger(value) && value >= min;
const anchorKey = (sha256, position) => JSON.stringify([sha256, position]);

function libraryRange(offset, limit) {
  return {
    offset: atLeast(offset, 0) ? offset : 0,
    limit: atLeast(limit, 1) ? Math.min(limit, 100) : 30,
  };
}

function libraryMetadata({ sourceId: id, displayName, format, sha256, reviewedAt }) {
  return { id, displayName, format, sha256, reviewedAt };
}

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

const reviewSchema = `
  CREATE TABLE knowledge_reviews (
    source_id TEXT NOT NULL REFERENCES knowledge_sources(id),
    revision INTEGER NOT NULL CHECK (revision > 0),
    job_id TEXT NOT NULL REFERENCES knowledge_jobs(id),
    review_token TEXT NOT NULL CHECK (length(review_token) = 64 AND review_token NOT GLOB '*[^0-9a-f]*'),
    evidence TEXT NOT NULL CHECK (length(evidence) BETWEEN 1 AND ${maxEvidenceLength}),
    reviewed_at TEXT NOT NULL,
    quarantined_at TEXT,
    PRIMARY KEY (source_id, revision)
  ) STRICT;
  CREATE UNIQUE INDEX knowledge_reviews_active_source ON knowledge_reviews (source_id) WHERE quarantined_at IS NULL;
`;

const annotationSchema = `
  CREATE TABLE knowledge_annotations (
    id TEXT NOT NULL,
    revision INTEGER NOT NULL CHECK (revision > 0),
    request_id TEXT NOT NULL UNIQUE,
    kind TEXT NOT NULL CHECK (kind IN ('note', 'bookmark')),
    source_id TEXT NOT NULL REFERENCES knowledge_sources(id),
    fragment_sha256 TEXT NOT NULL CHECK (length(fragment_sha256) = 64 AND fragment_sha256 NOT GLOB '*[^0-9a-f]*'),
    position_json TEXT NOT NULL CHECK (json_valid(position_json)),
    fragment_offset INTEGER NOT NULL CHECK (fragment_offset >= 0),
    text TEXT NOT NULL,
    archived INTEGER NOT NULL CHECK (archived IN (0, 1)),
    changed_at TEXT NOT NULL,
    PRIMARY KEY (id, revision),
    CHECK ((kind = 'bookmark' AND text = '') OR (kind = 'note' AND length(text) BETWEEN 1 AND ${maxAnnotationLength}))
  ) STRICT;
  CREATE INDEX knowledge_annotations_by_change ON knowledge_annotations (changed_at DESC, id);
  CREATE INDEX knowledge_annotations_by_source_change
    ON knowledge_annotations (source_id, changed_at DESC, id);
`;

const practiceAttemptSchema = `
  CREATE INDEX knowledge_practice_exercises_by_source ON knowledge_practice_exercises (source_id, created_at, id);
  CREATE TABLE knowledge_practice_attempts (
    request_id TEXT PRIMARY KEY,
    exercise_id TEXT NOT NULL REFERENCES knowledge_practice_exercises(id),
    version TEXT NOT NULL CHECK (length(version) = 64 AND version NOT GLOB '*[^0-9a-f]*'),
    answer TEXT NOT NULL CHECK (length(answer) BETWEEN 1 AND ${maxPracticeOption}),
    answered_at TEXT NOT NULL,
    result_json TEXT NOT NULL CHECK (json_valid(result_json))
  ) STRICT;
`;

export const legacyPracticeSchema = `
  CREATE TABLE knowledge_practice_exercises (
    id TEXT PRIMARY KEY,
    source_id TEXT NOT NULL REFERENCES knowledge_sources(id),
    fragment_sha256 TEXT NOT NULL CHECK (length(fragment_sha256) = 64 AND fragment_sha256 NOT GLOB '*[^0-9a-f]*'),
    position_json TEXT NOT NULL CHECK (json_valid(position_json)),
    question TEXT NOT NULL CHECK (length(question) BETWEEN 1 AND ${maxPracticeQuestion}),
    options_json TEXT NOT NULL CHECK (json_valid(options_json) AND json_array_length(options_json) BETWEEN 2 AND 6),
    expected TEXT NOT NULL CHECK (length(expected) BETWEEN 1 AND ${maxPracticeOption}),
    explanation TEXT NOT NULL CHECK (length(explanation) BETWEEN 1 AND ${maxPracticeExplanation}),
    created_at TEXT NOT NULL
  ) STRICT;
  ${practiceAttemptSchema}
`;

const practiceSchema = `
  CREATE TABLE knowledge_practice_exercises (
    id TEXT PRIMARY KEY,
    source_id TEXT NOT NULL REFERENCES knowledge_sources(id),
    fragment_sha256 TEXT NOT NULL CHECK (length(fragment_sha256) = 64 AND fragment_sha256 NOT GLOB '*[^0-9a-f]*'),
    position_json TEXT NOT NULL CHECK (json_valid(position_json)),
    question TEXT NOT NULL CHECK (length(question) BETWEEN 1 AND ${maxPracticeQuestion}),
    options_json TEXT CHECK (json_valid(options_json) AND json_array_length(options_json) BETWEEN 2 AND 6),
    expected TEXT CHECK (length(expected) BETWEEN 1 AND ${maxPracticeOption}),
    explanation TEXT NOT NULL CHECK (length(explanation) BETWEEN 1 AND ${maxPracticeExplanation}),
    created_at TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('choice', 'input')),
    answers_json TEXT CHECK (json_type(answers_json) = 'array' AND json_array_length(answers_json) BETWEEN 1 AND ${maxPracticeAnswers}),
    CHECK ((kind = 'choice' AND options_json IS NOT NULL AND expected IS NOT NULL AND answers_json IS NULL) OR
      (kind = 'input' AND options_json IS NULL AND expected IS NULL AND answers_json IS NOT NULL))
  ) STRICT;
  ${practiceAttemptSchema}
`;

const practiceMigration = `
  ALTER TABLE knowledge_practice_attempts RENAME TO knowledge_practice_attempts_v10;
  ALTER TABLE knowledge_practice_exercises RENAME TO knowledge_practice_exercises_v10;
  DROP INDEX knowledge_practice_exercises_by_source;
  ${practiceSchema}
  INSERT INTO knowledge_practice_exercises
    (id, source_id, fragment_sha256, position_json, question, options_json, expected, explanation, created_at, kind)
    SELECT id, source_id, fragment_sha256, position_json, question, options_json, expected, explanation, created_at, 'choice'
    FROM knowledge_practice_exercises_v10;
  INSERT INTO knowledge_practice_attempts (request_id, exercise_id, version, answer, answered_at, result_json)
    SELECT request_id, exercise_id, version, answer, answered_at, result_json FROM knowledge_practice_attempts_v10;
  DROP TABLE knowledge_practice_attempts_v10;
  DROP TABLE knowledge_practice_exercises_v10;
`;

const libraryVoiceDraftSchema = `
  CREATE TABLE knowledge_voice_drafts (
    id TEXT PRIMARY KEY,
    exercise_id TEXT NOT NULL,
    version TEXT NOT NULL CHECK (length(version) = 64 AND version NOT GLOB '*[^0-9a-f]*'),
    answer_digest TEXT NOT NULL CHECK (length(answer_digest) = 64 AND answer_digest NOT GLOB '*[^0-9a-f]*'),
    expires_at TEXT NOT NULL
  ) STRICT;
  CREATE INDEX knowledge_voice_drafts_by_expiration ON knowledge_voice_drafts (expires_at);
`;

const coverageSchema = `
  CREATE TABLE knowledge_coverage_links (
    id TEXT PRIMARY KEY,
    source_id TEXT NOT NULL REFERENCES knowledge_sources(id),
    topic_id TEXT NOT NULL,
    skill_id TEXT NOT NULL,
    chapter_title TEXT NOT NULL CHECK (length(chapter_title) BETWEEN 1 AND ${maxCoverageChapterTitle}),
    fragment_sha256 TEXT NOT NULL CHECK (length(fragment_sha256) = 64 AND fragment_sha256 NOT GLOB '*[^0-9a-f]*'),
    position_json TEXT NOT NULL CHECK (json_valid(position_json)),
    attribution TEXT NOT NULL CHECK (length(attribution) BETWEEN 1 AND ${maxCoverageAttribution}),
    review_version TEXT NOT NULL CHECK (length(review_version) = 64 AND review_version NOT GLOB '*[^0-9a-f]*'),
    linked_at TEXT NOT NULL
  ) STRICT;
  CREATE INDEX knowledge_coverage_links_by_topic ON knowledge_coverage_links (topic_id, skill_id, chapter_title, id);
`;

const adaptationEdition = { field: 'adaptation', table: 'knowledge_adaptation_revisions', permission: 'adaptation-permitted' };
const translationEdition = { field: 'translation', table: 'knowledge_translation_revisions', permission: 'translation-permitted' };

const textEditionSchema = ({ table, permission }) => `
  CREATE TABLE IF NOT EXISTS ${table} (
    source_id TEXT NOT NULL,
    source_sha256 TEXT NOT NULL REFERENCES knowledge_originals(sha256),
    review_revision INTEGER NOT NULL,
    fragment_sha256 TEXT NOT NULL CHECK (length(fragment_sha256) = 64 AND fragment_sha256 NOT GLOB '*[^0-9a-f]*'),
    position_json TEXT NOT NULL CHECK (json_type(position_json) = 'object'),
    revision INTEGER NOT NULL CHECK (revision > 0),
    request_id TEXT NOT NULL UNIQUE,
    request_sha256 TEXT NOT NULL CHECK (length(request_sha256) = 64 AND request_sha256 NOT GLOB '*[^0-9a-f]*'),
    revoked INTEGER NOT NULL CHECK (revoked IN (0, 1)),
    author TEXT CHECK (length(author) BETWEEN 1 AND ${maxAdaptationAuthor}),
    text TEXT CHECK (length(text) BETWEEN 1 AND ${maxAdaptationText}),
    sha256 TEXT CHECK (length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
    rights TEXT CHECK (rights IN ('author-owned', '${permission}')),
    rights_evidence TEXT CHECK (length(rights_evidence) BETWEEN 1 AND ${maxEvidenceLength}),
    offline_allowed INTEGER NOT NULL CHECK (offline_allowed IN (0, 1)),
    changed_at TEXT NOT NULL,
    PRIMARY KEY (source_id, fragment_sha256, position_json, revision),
    FOREIGN KEY (source_id, review_revision) REFERENCES knowledge_reviews(source_id, revision),
    CHECK ((revoked = 0 AND author IS NOT NULL AND text IS NOT NULL AND sha256 IS NOT NULL
      AND rights IS NOT NULL AND rights_evidence IS NOT NULL)
      OR (revoked = 1 AND author IS NULL AND text IS NULL AND sha256 IS NULL
      AND rights IS NULL AND rights_evidence IS NULL AND offline_allowed = 0))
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
    if (id === knowledgeApplicationId && version === knowledgeSchemaVersion) return;
    if (id === 0 && version === 0 && !database.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get()) {
      database.exec(schema);
    } else if (id !== knowledgeApplicationId || version < 1 || version >= knowledgeSchemaVersion) {
      throw new Error('Файл не является поддерживаемым хранилищем знаний NihongoAI.');
    }
    if (version < 2) database.exec(reviewSchema);
    if (version < 3) database.exec(annotationSchema);
    if (version < 4) database.exec(legacyPracticeSchema);
    if (version < 5) database.exec(coverageSchema);
    if (version < 6) {
      database.exec('ALTER TABLE knowledge_reviews ADD COLUMN scope_json TEXT CHECK(scope_json IS NULL OR json_valid(scope_json))');
    }
    if (version < 7) database.exec(textEditionSchema(adaptationEdition));
    if (version < 8) database.exec(personalLessonSchema);
    if (version < 9) {
      database.exec(`
        ALTER TABLE knowledge_personal_lesson_revisions
          ADD COLUMN folder TEXT NOT NULL DEFAULT '' CHECK (length(folder) <= 80);
        ALTER TABLE knowledge_personal_lesson_revisions
          ADD COLUMN tags_json TEXT NOT NULL DEFAULT '[]'
            CHECK (json_type(tags_json) = 'array' AND json_array_length(tags_json) <= 12);
      `);
    }
    if (version < 10) database.exec(libraryReadingsSchema);
    if (version < 11) database.exec(practiceMigration);
    if (version < 12) database.exec(textEditionSchema(translationEdition));
    if (version < 13) database.exec(libraryAudioSchema);
    if (version < 14) database.exec(libraryVoiceDraftSchema);
    database.exec(`PRAGMA application_id = ${knowledgeApplicationId}; PRAGMA user_version = ${knowledgeSchemaVersion}`);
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
  if (position?.kind === 'page' && atLeast(position.page, 1) && position.fragment === 'page-text') {
    return { kind: 'page', page: position.page, fragment: 'page-text' };
  }
  if (position?.kind === 'docx-paragraph' && atLeast(position.index, 1)) {
    return { kind: 'docx-paragraph', index: position.index };
  }
  throw new TypeError('Извлечённый фрагмент не содержит допустимой позиции.');
}

function extractionReport(extractorVersion, status, fragmentCount, issues) {
  if (!isCode(extractorVersion) || !outputStatuses.has(status) || !atLeast(fragmentCount, 0) ||
      fragmentCount > maxFragments || (status !== 'extracted' && fragmentCount !== 0) ||
      !Array.isArray(issues) || issues.length > maxIssues) {
    throw new TypeError('Некорректный результат извлечения источника.');
  }
  return {
    extractorVersion,
    status,
    fragmentCount,
    issues: Array.from(issues, issue => {
      const { code, line, page, paragraph } = issue ?? {};
      const coordinates = Object.entries({ line, page, paragraph }).filter(([, value]) => value !== undefined);
      if (!isCode(code) || coordinates.length > 1 || coordinates.some(([, value]) => !atLeast(value, 1))) {
        throw new TypeError('Некорректный код или координата в отчёте извлечения.');
      }
      return { code, ...Object.fromEntries(coordinates) };
    }),
  };
}

function reportFor(output) {
  const { extractorVersion, status, fragments, issues } = output ?? {};
  return extractionReport(extractorVersion, status, Array.isArray(fragments) ? fragments.length : null, issues);
}

function isFragmentText(text) {
  return typeof text === 'string' && text.isWellFormed() && Boolean(text.trim()) && !text.includes('\u0000');
}

function validRequest(id) {
  return typeof id === 'string' && id.length <= 128 && id.trim() === id && isFragmentText(id);
}

function fragmentOffsets(fragments) {
  const offsets = new Map();
  for (const [offset, { sha256, position }] of fragments.entries()) {
    const key = anchorKey(sha256, position);
    if (!offsets.has(key)) offsets.set(key, offset);
  }
  return offsets;
}

function docxReviewScope(input, snapshot) {
  if (snapshot.format !== 'docx' || !Array.isArray(input) || input.length === 0 ||
      input.length > snapshot.fragments.length) return null;
  const ranges = [];
  for (const range of input) {
    const { chapterTitle, startParagraph, endParagraph } = range ?? {};
    if (!isBoundedText(chapterTitle, maxCoverageChapterTitle) || !atLeast(startParagraph, 1) ||
        !atLeast(endParagraph, startParagraph)) return null;
    ranges.push({ chapterTitle: chapterTitle.trim(), startParagraph, endParagraph });
  }
  ranges.sort((left, right) => left.startParagraph - right.startParagraph);
  const paragraphs = snapshot.fragments.map(fragment => fragment.position.index).sort((left, right) => left - right);
  const allowed = new Set();
  let cursor = 0;
  let previousEnd = 0;
  for (const { startParagraph, endParagraph } of ranges) {
    if (startParagraph <= previousEnd) return null;
    while (cursor < paragraphs.length && paragraphs[cursor] < startParagraph) cursor++;
    const first = cursor;
    while (cursor < paragraphs.length && paragraphs[cursor] <= endParagraph) allowed.add(paragraphs[cursor++]);
    if (cursor === first) return null;
    previousEnd = endParagraph;
  }
  return { ranges, allowed };
}

function scopedReviewToken(baseToken, scopeJson) {
  return scopeJson === null ? baseToken : digest(JSON.stringify(['knowledge-docx-review-scope-v1', baseToken, scopeJson]));
}

function validDocumentPosition(format, position, reserved) {
  if (format !== 'pdf' && format !== 'docx') return position.kind === 'lines' || position.kind === 'time';
  const expectedKind = format === 'pdf' ? 'page' : 'docx-paragraph';
  const index = position.page ?? position.index;
  if (position.kind !== expectedKind || reserved.has(index)) return false;
  reserved.add(index);
  return true;
}

export function openKnowledgeStore(path, { bundledPractice = [] } = {}) {
  precreatePrivate(path);
  const database = new DatabaseSync(path, { defensive: true, enableForeignKeyConstraints: true, timeout: 5000 });
  try {
    initialize(database);
    return knowledgeStore(database, bundledPractice);
  } catch (error) {
    database.close();
    throw error;
  }
}

function knowledgeStore(database, bundledPractice) {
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
    length(original.bytes) AS size, source.status, source.rights,
    review.revision, review.evidence, review.reviewed_at AS reviewedAt, review.quarantined_at AS quarantinedAt
    FROM knowledge_sources source JOIN knowledge_originals original ON original.sha256 = source.sha256
    LEFT JOIN knowledge_reviews review ON review.source_id = source.id AND review.revision = (
      SELECT max(revision) FROM knowledge_reviews WHERE source_id = source.id
    )
    ORDER BY source.staged_at, source.id`);
  const jobs = database.prepare(`SELECT id, source_id AS sourceId, status, attempts, queued_at AS queuedAt,
    started_at AS startedAt, updated_at AS updatedAt, finished_at AS finishedAt, report_json
    FROM knowledge_jobs ORDER BY queued_at, id`);
  const reviewedSources = database.prepare(`SELECT source.id, source.display_name AS displayName,
    source.format, source.sha256, review.reviewed_at AS reviewedAt
    FROM knowledge_sources source JOIN knowledge_reviews review ON review.source_id = source.id
    WHERE review.quarantined_at IS NULL AND review.revision = (
      SELECT max(revision) FROM knowledge_reviews WHERE source_id = source.id
    )
    ORDER BY source.display_name, source.id LIMIT ? OFFSET ?`);
  const claimable = database.prepare(`SELECT id FROM knowledge_jobs
    WHERE status = 'queued' OR (status = 'running' AND lease_expires_at <= ?) ORDER BY queued_at, id LIMIT 1`);
  const takeLease = database.prepare(`UPDATE knowledge_jobs SET status = 'running', attempts = attempts + 1,
    lease_id = ?, lease_expires_at = ?, started_at = ?, updated_at = ? WHERE id = ?`);
  const leasedSource = database.prepare(`SELECT job.id AS jobId, job.source_id AS sourceId, source.format, source.sha256, original.bytes,
    job.lease_id AS leaseId, job.lease_expires_at AS leaseExpiresAt, job.attempts
    FROM knowledge_jobs job LEFT JOIN knowledge_sources source ON source.id = job.source_id
    LEFT JOIN knowledge_originals original ON original.sha256 = source.sha256 WHERE job.id = ?`);
  const activeLease = database.prepare(`SELECT source.format
    FROM knowledge_jobs job JOIN knowledge_sources source ON source.id = job.source_id
    WHERE job.id = ? AND job.status = 'running' AND job.lease_id = ? AND job.lease_expires_at > ?`);
  const insertFragment = database.prepare(`INSERT INTO knowledge_fragments
    (job_id, fragment_index, text, position_json, sha256) VALUES (?, ?, ?, ?, ?)`);
  const finishJob = database.prepare(`UPDATE knowledge_jobs SET status = ?, updated_at = ?, finished_at = ?,
    report_json = ?, lease_id = NULL, lease_expires_at = NULL WHERE id = ?`);
  const cancelJob = database.prepare(`UPDATE knowledge_jobs SET status = 'cancelled', updated_at = ?, finished_at = ?,
    lease_id = NULL, lease_expires_at = NULL WHERE id = ? AND status IN ('queued', 'running')`);
  const retryJob = database.prepare(`UPDATE knowledge_jobs SET status = 'queued', queued_at = ?, updated_at = ?,
    started_at = NULL, finished_at = NULL, report_json = NULL WHERE id = ?
      AND (status IN ('failed', 'cancelled') OR (status = 'completed' AND json_extract(report_json, '$.status') = 'unsupported'
        AND json_extract(report_json, '$.fragmentCount') = 0
        AND NOT EXISTS (SELECT 1 FROM knowledge_fragments WHERE job_id = knowledge_jobs.id)))`);
  const sourceExists = database.prepare('SELECT 1 FROM knowledge_sources WHERE id = ?');
  const extractedSource = database.prepare(`SELECT source.id AS sourceId, source.sha256, source.format,
    source.display_name AS displayName, original.bytes,
    job.id AS jobId, job.attempts, job.finished_at AS finishedAt, job.report_json
    FROM knowledge_sources source JOIN knowledge_originals original ON original.sha256 = source.sha256
    JOIN knowledge_jobs job ON job.source_id = source.id
    WHERE source.id = ? AND job.status = 'completed' AND json_extract(job.report_json, '$.status') = 'extracted'`);
  const storedFragments = database.prepare(`SELECT fragment_index AS fragmentIndex, CAST(text AS BLOB) AS bytes,
    position_json, sha256 FROM knowledge_fragments WHERE job_id = ? ORDER BY fragment_index`);
  const latestReview = database.prepare(`SELECT revision, job_id AS jobId, review_token AS reviewToken, evidence,
    reviewed_at AS reviewedAt, quarantined_at AS quarantinedAt, scope_json AS scopeJson
    FROM knowledge_reviews WHERE source_id = ? ORDER BY revision DESC LIMIT 1`);
  const insertReview = database.prepare(`INSERT INTO knowledge_reviews
    (source_id, revision, job_id, review_token, evidence, reviewed_at, scope_json) VALUES (?, ?, ?, ?, ?, ?, ?)`);
  const revokeReview = database.prepare(`UPDATE knowledge_reviews SET quarantined_at = ?
    WHERE source_id = ? AND revision = ? AND quarantined_at IS NULL`);

  function stage({ sha256, format, displayName, bytes }, now = new Date()) {
    if (!(bytes instanceof Uint8Array) || bytes.byteLength > maxBytes || !isDigest(sha256) || !isCode(format)) {
      throw new TypeError('Некорректный формат, SHA-256 или размер оригинала.');
    }
    const original = Buffer.from(bytes);
    if (digest(original) !== sha256) throw new Error('SHA-256 не совпадает с байтами оригинала.');
    const name = displayBasename(displayName);
    const time = now.toISOString();
    const sourceId = sourceKey(sha256, format);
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
      sources: sources.all().map(({ revision, evidence, reviewedAt, quarantinedAt, ...source }) => {
        if (revision === null) return source;
        const active = quarantinedAt === null;
        return {
          ...source,
          ...(active ? { status: 'reviewed', rights: 'local' } : {}),
          review: { revision, evidence, reviewedAt, quarantinedAt },
        };
      }),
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
      const source = activeLease.get(claim.jobId, claim.leaseId, time);
      if (!source) return false;
      const report = reportFor(output);
      const reserved = new Set();
      let totalBytes = 0;
      for (const [index, fragment] of output.fragments.entries()) {
        const text = fragment?.text;
        if (!isFragmentText(text)) {
          throw new TypeError('Извлечённый фрагмент не содержит допустимого текста.');
        }
        totalBytes += Buffer.byteLength(text, 'utf8');
        if (totalBytes > maxBytes) throw new TypeError('Объём извлечённых фрагментов превышает допустимый.');
        const position = fragmentPosition(fragment.position);
        if (!validDocumentPosition(source.format, position, reserved)) {
          throw new TypeError('Позиция фрагмента должна соответствовать формату и быть уникальной для PDF или DOCX.');
        }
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

  function verifiedSnapshot(sourceId, previous) {
    const source = extractedSource.get(sourceId);
    if (!source || sourceKey(source.sha256, source.format) !== sourceId ||
        source.bytes.byteLength > maxBytes || digest(source.bytes) !== source.sha256) return null;
    const fragments = [];
    try {
      const { extractorVersion, status, fragmentCount, issues } = JSON.parse(source.report_json);
      if (fragmentCount === 0) return null;
      const report = extractionReport(extractorVersion, status, fragmentCount, issues);
      // The generation advances on revocation so an old inspection cannot approve again.
      const generation = previous ? previous.revision - Number(previous.quarantinedAt === null) : 0;
      const token = createHash('sha256').update(JSON.stringify([
        sourceId, source.sha256, source.jobId, source.attempts, source.finishedAt, generation, report,
      ]));
      const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
      const reserved = new Set();
      let totalBytes = 0;
      for (const { fragmentIndex, bytes, position_json, sha256 } of storedFragments.iterate(source.jobId)) {
        totalBytes += bytes.byteLength;
        if (totalBytes > maxBytes || fragmentIndex !== fragments.length || fragmentIndex >= fragmentCount ||
            digest(bytes) !== sha256) return null;
        const text = decoder.decode(bytes);
        const position = fragmentPosition(JSON.parse(position_json));
        if (!isFragmentText(text) || !validDocumentPosition(source.format, position, reserved)) return null;
        fragments.push({ text, position, sha256 });
        token.update(JSON.stringify([position, sha256]));
      }
      if (fragments.length !== fragmentCount) return null;
      return {
        jobId: source.jobId, sourceId, sha256: source.sha256, displayName: source.displayName, format: source.format,
        reviewToken: token.digest('hex'), report, fragments,
      };
    } catch (error) {
      if (error instanceof SyntaxError || error instanceof TypeError) return null;
      throw error;
    }
  }

  function inspect(sourceId) {
    if (typeof sourceId !== 'string') return null;
    return transaction(database, 'BEGIN', () => {
      const snapshot = verifiedSnapshot(sourceId, latestReview.get(sourceId));
      if (!snapshot) return null;
      const { sha256, reviewToken, report, fragments } = snapshot;
      return { sourceId, sha256, reviewToken, report, fragments };
    });
  }

  function librarySources({ offset = 0, limit = 30 } = {}) {
    const range = libraryRange(offset, limit);
    const rows = reviewedSources.all(range.limit + 1, range.offset);
    const hasMore = rows.length > range.limit;
    if (hasMore) rows.pop();
    return { sources: rows.map(row => ({ ...row })), hasMore };
  }

  function verifiedLibrarySnapshot(sourceId) {
    const active = latestReview.get(sourceId);
    if (!active || active.quarantinedAt !== null) return null;
    const snapshot = verifiedSnapshot(sourceId, active);
    if (!snapshot || snapshot.jobId !== active.jobId ||
        scopedReviewToken(snapshot.reviewToken, active.scopeJson) !== active.reviewToken) return null;
    if (active.scopeJson === null) return { ...snapshot, reviewedAt: active.reviewedAt, reviewRevision: active.revision };
    let input;
    try {
      input = JSON.parse(active.scopeJson);
    } catch (error) {
      if (error instanceof SyntaxError) return null;
      throw error;
    }
    const scope = docxReviewScope(input, snapshot);
    if (!scope || JSON.stringify(scope.ranges) !== active.scopeJson) return null;
    return {
      ...snapshot,
      reviewToken: active.reviewToken,
      reviewRevision: active.revision,
      reviewedAt: active.reviewedAt,
      fragments: snapshot.fragments.filter(({ position }) => scope.allowed.has(position.index)),
    };
  }

  function resolveLibraryAnchors(references, { offset = 0, limit = 30 } = {}) {
    const range = libraryRange(offset, limit);
    return transaction(database, 'BEGIN', () => {
      const verified = new Map();
      const items = [];
      let skipped = 0;
      for (const reference of references) {
        const { sourceSha256, fragmentSha256, position } = reference;
        const sourceId = sourceKey(sourceSha256, 'docx');
        const canonical = adaptationAnchor({ sourceId, fragmentSha256, position });
        if (!canonical) continue;
        if (!verified.has(sourceId)) {
          const snapshot = verifiedLibrarySnapshot(sourceId);
          verified.set(sourceId, snapshot ? {
            source: { id: sourceId, displayName: snapshot.displayName },
            reviewRevision: snapshot.reviewRevision,
            offsets: fragmentOffsets(snapshot.fragments),
          } : null);
        }
        const entry = verified.get(sourceId);
        if (!entry?.offsets.has(anchorKey(canonical.fragmentSha256, canonical.position))) continue;
        if (skipped < range.offset) {
          skipped++;
          continue;
        }
        if (items.length === range.limit) return { items, hasMore: true };
        items.push({ reference, source: entry.source,
          anchor: { fragmentSha256, position: canonical.position, reviewRevision: entry.reviewRevision } });
      }
      return { items, hasMore: false };
    });
  }

  const adaptations = knowledgeTextEditions(database, verifiedLibrarySnapshot, adaptationEdition);
  const translations = knowledgeTextEditions(database, verifiedLibrarySnapshot, translationEdition);
  const libraryAudio = openLibraryAudio(database, transaction, adaptationAnchor, verifiedLibrarySnapshot);
  const { resolveLessonExercise, prepareReadingFragments, ...practice } =
    knowledgePractice(database, verifiedLibrarySnapshot, bundledPractice);
  const { annotateReadings, ...readings } = openLibraryReadings(database, adaptationAnchor, resolveReadingEdition);

  function resolveReadingEdition(anchor, { edition, adaptationRevision, adaptationSha256 }) {
    const snapshot = verifiedLibrarySnapshot(anchor.sourceId);
    if (!snapshot) return null;
    const index = fragmentOffsets(snapshot.fragments).get(anchorKey(anchor.fragmentSha256, anchor.position));
    if (index === undefined) return null;
    const fragment = snapshot.fragments[index];
    const binding = { sourceSha256: snapshot.sha256, reviewRevision: snapshot.reviewRevision };
    if (edition === 'original') return { ...binding, text: fragment.text };
    const [{ adaptation }] = adaptations.annotateFragments(snapshot, [fragment]);
    return adaptation?.revision === adaptationRevision && adaptation?.sha256 === adaptationSha256
      ? { ...binding, text: adaptation.text } : null;
  }

  function readingFragments(snapshot, fragments) {
    const annotated = annotateReadings(snapshot, adaptations.annotateFragments(snapshot, fragments));
    return libraryAudio.annotateFragments(snapshot, translations.annotateFragments(snapshot, annotated));
  }

  function resolvePersonalReference(reference, binding, cache) {
    const { sourceId, fragmentSha256, position, kind } = reference;
    if (!cache.has(sourceId)) {
      const snapshot = verifiedLibrarySnapshot(sourceId);
      cache.set(sourceId, snapshot && { snapshot, offsets: fragmentOffsets(snapshot.fragments) });
    }
    const entry = cache.get(sourceId);
    if (!entry) return null;
    const { snapshot, offsets } = entry;
    if (binding && (binding.sourceSha256 !== snapshot.sha256 || binding.reviewRevision !== snapshot.reviewRevision)) return null;
    const offset = offsets.get(anchorKey(fragmentSha256, position));
    if (offset === undefined) return null;
    if (kind === 'adaptation') {
      entry.withAdaptations ??= adaptations.annotateFragments(snapshot, snapshot.fragments);
      const adaptation = entry.withAdaptations[offset]?.adaptation;
      if (adaptation?.revision !== reference.adaptationRevision || adaptation?.sha256 !== reference.adaptationSha256) return null;
    }
    if (kind === 'exercise' && !resolveLessonExercise(reference, snapshot)) return null;
    return { sourceSha256: snapshot.sha256, reviewRevision: snapshot.reviewRevision, displayName: snapshot.displayName, offset };
  }

  function libraryPage(sourceId, { offset = 0, limit = 30, q = '', anchor, includePractice = false } = {}) {
    if (typeof sourceId !== 'string') return null;
    const range = libraryRange(offset, limit);
    const terms = librarySearchTerms(q ?? '');
    return transaction(database, 'BEGIN', () => {
      const snapshot = verifiedLibrarySnapshot(sourceId);
      if (!snapshot) return null;
      const readFragments = fragments => {
        const editions = readingFragments(snapshot, fragments);
        return includePractice ? prepareReadingFragments(snapshot, editions) : editions;
      };
      if (anchor) {
        const canonical = adaptationAnchor({ sourceId, ...anchor });
        if (!canonical || snapshot.reviewRevision !== anchor.reviewRevision) return null;
        const anchorOffset = fragmentOffsets(snapshot.fragments).get(anchorKey(canonical.fragmentSha256, canonical.position));
        if (anchorOffset === undefined) return null;
        return {
          source: libraryMetadata(snapshot),
          reviewRevision: snapshot.reviewRevision,
          fragments: readFragments([snapshot.fragments[anchorOffset]]),
          hasMore: false,
          total: 1,
          anchorOffset,
        };
      }
      const matches = terms.length ? snapshot.fragments.filter(({ text }) => matchesLibrarySearch(terms, text)) : snapshot.fragments;
      const end = range.offset + range.limit;
      return {
        source: libraryMetadata(snapshot),
        reviewRevision: snapshot.reviewRevision,
        fragments: readFragments(matches.slice(range.offset, end)),
        hasMore: end < matches.length,
        total: matches.length,
      };
    });
  }

  function libraryOfflineSnapshot(sourceId, { includeFragments = true, includeAdaptations = false, includeReadings = false,
    includeTranslations = false } = {}) {
    if (typeof sourceId !== 'string') return null;
    return transaction(database, 'BEGIN', () => {
      const snapshot = verifiedLibrarySnapshot(sourceId);
      if (!snapshot) return null;
      const originalVersion = digest(JSON.stringify([
        'knowledge-library-offline-v1', sourceId, snapshot.reviewToken, snapshot.reviewedAt,
      ]));
      let fragments = includeAdaptations
        ? adaptations.annotateFragments(snapshot, snapshot.fragments, { offline: true }) : snapshot.fragments;
      const edition = includeAdaptations ? fragments.flatMap(fragment => fragment.adaptation
        ? [[fragment.sha256, fragment.position, fragment.adaptation.revision, fragment.adaptation.sha256]] : []) : [];
      let version = edition.length
        ? originalVersion + '.' + digest(JSON.stringify(['knowledge-adaptations-offline-v1', edition]))
        : originalVersion;
      if (includeReadings) {
        fragments = annotateReadings(snapshot, fragments);
        const bindings = fragments.flatMap(({ sha256, position, readings, adaptation }) => {
          const adapted = adaptation?.readings;
          if (!readings && !adapted) return [];
          return [[sha256, position, readings ? [readings.revision, readings.sha256] : null,
            adapted ? [adapted.revision, adapted.sha256] : null]];
        });
        if (bindings.length) version += '.r' + digest(JSON.stringify(['knowledge-readings-offline-v1', bindings]));
      }
      if (includeTranslations) {
        fragments = translations.annotateFragments(snapshot, fragments, { offline: true });
        const bindings = fragments.flatMap(({ sha256, position, translation }) => translation
          ? [[sha256, position, translation.revision, translation.sha256]] : []);
        if (bindings.length) version += '.t' + digest(JSON.stringify(['knowledge-translations-offline-v1', bindings]));
      }
      return {
        source: libraryMetadata(snapshot),
        version,
        ...(includeFragments === true ? { fragments } : {}),
      };
    });
  }

  function review(input, now) {
    const { sourceId, reviewToken, evidence, scope: requestedScope } = input ?? {};
    const note = typeof evidence === 'string' ? evidence.trim() : null;
    if (typeof sourceId !== 'string' || !isDigest(reviewToken) || !isFragmentText(note) ||
        note.length > maxEvidenceLength) return null;
    return transaction(database, 'BEGIN IMMEDIATE', () => {
      const previous = latestReview.get(sourceId);
      const snapshot = verifiedSnapshot(sourceId, previous);
      if (!snapshot || snapshot.reviewToken !== reviewToken) return null;
      const scope = requestedScope === undefined ? null : docxReviewScope(requestedScope, snapshot);
      if (requestedScope !== undefined && !scope) return null;
      const scopeJson = scope ? JSON.stringify(scope.ranges) : null;
      const boundToken = scopedReviewToken(reviewToken, scopeJson);
      const active = previous?.quarantinedAt === null;
      if (active && (previous.reviewToken !== boundToken || previous.scopeJson !== scopeJson || previous.evidence !== note)) return null;
      const revision = active ? previous.revision : (previous?.revision ?? 0) + 1;
      const reviewedAt = active ? previous.reviewedAt : (now ?? new Date()).toISOString();
      if (!active) insertReview.run(sourceId, revision, snapshot.jobId, boundToken, note, reviewedAt, scopeJson);
      return {
        sourceId, status: 'reviewed', rights: 'local', revision, reviewedAt, evidence: note, alreadyReviewed: active,
        ...(scope ? { scope: scope.ranges } : {}),
      };
    });
  }

  function quarantine(sourceId, now) {
    if (typeof sourceId !== 'string') return null;
    return transaction(database, 'BEGIN IMMEDIATE', () => {
      if (!sourceExists.get(sourceId)) return null;
      const previous = latestReview.get(sourceId);
      const alreadyQuarantined = previous?.quarantinedAt !== null;
      const revision = previous?.revision ?? 0;
      const quarantinedAt = alreadyQuarantined ? previous?.quarantinedAt ?? null : (now ?? new Date()).toISOString();
      if (!alreadyQuarantined) revokeReview.run(quarantinedAt, sourceId, revision);
      return { sourceId, status: 'quarantined', rights: 'unknown', revision, quarantinedAt, alreadyQuarantined };
    });
  }

  const { searchNotes, ...annotations } = knowledgeAnnotations(database, verifiedLibrarySnapshot);
  const { searchPersonalLessons, ...personalLessons } = openPersonalLessons(database, resolvePersonalReference);

  function* searchMaterials(terms) {
    for (const { id } of reviewedSources.iterate(-1, 0)) {
      const snapshot = verifiedLibrarySnapshot(id);
      if (!snapshot) continue;
      const { displayName, reviewRevision } = snapshot;
      const source = { id, displayName };
      const titleMatches = matchesLibrarySearch(terms, displayName);
      if (titleMatches) yield { source };
      for (const { text, position, sha256: fragmentSha256 } of snapshot.fragments) {
        const fields = titleMatches ? [text] : [displayName, text];
        if (matchesLibrarySearch(terms, ...fields)) {
          yield { source, anchor: { fragmentSha256, position, reviewRevision }, excerpt: librarySearchExcerpt(text, terms) };
        }
      }
    }
  }

  function librarySearch({ q = '', kind = 'all', offset = 0, limit = 20 }) {
    const terms = librarySearchTerms(q);
    const categories = kind === 'all' ? librarySearchKinds : [kind];
    const searches = { materials: searchMaterials, notes: searchNotes, lessons: searchPersonalLessons };
    const range = libraryRange(offset, limit);
    return transaction(database, 'BEGIN', () => Object.fromEntries(categories.map(category => [
      category, librarySearchPage(terms.length ? searches[category](terms) : [], range),
    ])));
  }

  return {
    stage, list, claim, finish, cancel, retry, inspect, review, quarantine, librarySources, libraryPage, libraryOfflineSnapshot,
    resolveLibraryAnchors, librarySearch,
    ...annotations,
    ...practice,
    ...readings,
    ...personalLessons,
    ...knowledgeCoverage(database, verifiedLibrarySnapshot),
    publishAdaptation: adaptations.publishEdition,
    revokeAdaptation: adaptations.revokeEdition,
    adaptationStatus: adaptations.editionStatus,
    exportAdaptation: adaptations.exportEdition,
    publishTranslation: translations.publishEdition,
    revokeTranslation: translations.revokeEdition,
    translationStatus: translations.editionStatus,
    exportTranslation: translations.exportEdition,
    libraryAudioStatus: libraryAudio.status,
    publishLibraryAudio: libraryAudio.publish,
    revokeLibraryAudio: libraryAudio.revoke,
    readLibraryAudio: libraryAudio.read,
    close: () => database.close(),
  };
}

function knowledgeAnnotations(database, verifiedLibrarySnapshot) {
  const annotationFields = `item.id, item.revision, item.kind, item.source_id AS sourceId, source.display_name AS displayName,
    item.fragment_sha256 AS fragmentSha256, item.position_json AS positionJson, item.fragment_offset AS offset,
    item.text, item.archived, item.changed_at AS changedAt`;
  const annotationSources = `FROM knowledge_annotations item JOIN knowledge_sources source ON source.id = item.source_id`;
  const isLatest = `NOT EXISTS (
    SELECT 1 FROM knowledge_annotations newer WHERE newer.id = item.id AND newer.revision > item.revision
  )`;
  const latestAll = database.prepare(`SELECT ${annotationFields} ${annotationSources}
    WHERE (? = 1 OR item.archived = 0) AND ${isLatest} ORDER BY item.changed_at DESC, item.id LIMIT ? OFFSET ?`);
  const latestForSource = database.prepare(`SELECT ${annotationFields} ${annotationSources}
    WHERE item.source_id = ? AND (? = 1 OR item.archived = 0) AND ${isLatest}
    ORDER BY item.changed_at DESC, item.id LIMIT ? OFFSET ?`);
  const latestNotes = database.prepare(`SELECT ${annotationFields} ${annotationSources}
    WHERE item.kind = 'note' AND item.archived = 0 AND ${isLatest} ORDER BY item.changed_at DESC, item.id`);
  const latestById = database.prepare(`SELECT ${annotationFields} ${annotationSources}
    WHERE item.id = ? ORDER BY item.revision DESC LIMIT 1`);
  const historyById = database.prepare(`SELECT revision, text, archived, changed_at AS changedAt
    FROM knowledge_annotations WHERE id = ? ORDER BY revision DESC LIMIT ? OFFSET ?`);
  const revisionByRequest = database.prepare(`SELECT id, revision, text, archived FROM knowledge_annotations WHERE request_id = ?`);
  const addRevision = database.prepare(`INSERT INTO knowledge_annotations
    (id, revision, request_id, kind, source_id, fragment_sha256, position_json, fragment_offset, text, archived, changed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);

  const validRevision = revision => atLeast(revision, 0) && revision < Number.MAX_SAFE_INTEGER;
  const receipt = ({ id, revision, archived }) => ({ id, revision, archived: Boolean(archived) });

  function currentLocations(sourceId) {
    const snapshot = verifiedLibrarySnapshot(sourceId);
    return { offsets: fragmentOffsets(snapshot?.fragments ?? []), reviewRevision: snapshot?.reviewRevision };
  }

  function publicEntry(row, cache) {
    const { positionJson, ...entry } = row;
    const position = JSON.parse(positionJson);
    if (!cache.has(row.sourceId)) cache.set(row.sourceId, currentLocations(row.sourceId));
    const offset = cache.get(row.sourceId).offsets.get(anchorKey(row.fragmentSha256, position));
    return { ...entry, position, offset: offset ?? row.offset, archived: Boolean(row.archived), readable: offset !== undefined };
  }

  function annotationList({ sourceId, includeArchived = false, offset = 0, limit = 30 } = {}) {
    const range = libraryRange(offset, limit);
    return transaction(database, 'BEGIN', () => {
      const withArchived = Number(includeArchived === true);
      const rows = sourceId === undefined
        ? latestAll.all(withArchived, range.limit + 1, range.offset)
        : latestForSource.all(sourceId, withArchived, range.limit + 1, range.offset);
      const hasMore = rows.length > range.limit;
      if (hasMore) rows.pop();
      const cache = new Map();
      return { annotations: rows.map(row => publicEntry(row, cache)), hasMore };
    });
  }

  function* searchNotes(terms) {
    const cache = new Map();
    for (const row of latestNotes.iterate()) {
      if (!matchesLibrarySearch(terms, row.text)) continue;
      const { id, sourceId, displayName, fragmentSha256, position, readable } = publicEntry(row, cache);
      const item = { id, excerpt: librarySearchExcerpt(row.text, terms) };
      if (readable) {
        item.source = { id: sourceId, displayName };
        item.anchor = { fragmentSha256, position, reviewRevision: cache.get(sourceId).reviewRevision };
      }
      yield item;
    }
  }

  function annotation(id, { offset = 0, limit = 30 } = {}) {
    if (typeof id !== 'string') return null;
    const range = libraryRange(offset, limit);
    return transaction(database, 'BEGIN', () => {
      const current = latestById.get(id);
      if (!current) return null;
      const rows = historyById.all(id, range.limit + 1, range.offset);
      const hasMore = rows.length > range.limit;
      if (hasMore) rows.pop();
      return {
        annotation: publicEntry(current, new Map()),
        history: rows.map(row => ({ ...row, archived: Boolean(row.archived) })),
        hasMore,
      };
    });
  }

  function append(anchor, revision, requestId, text, archived, now) {
    const { id, kind, sourceId, fragmentSha256, positionJson, offset } = anchor;
    const changedAt = (now ?? new Date()).toISOString();
    addRevision.run(id, revision, requestId, kind, sourceId, fragmentSha256, positionJson, offset, text, Number(archived), changedAt);
    return { id, revision, archived };
  }

  function saveAnnotation(input, now) {
    const { sourceId, kind, fragmentSha256, position, revision, text = '', requestId } = input ?? {};
    if (typeof sourceId !== 'string' || (kind !== 'note' && kind !== 'bookmark') ||
        !isDigest(fragmentSha256) || !validRevision(revision) || !validRequest(requestId)) return null;
    const note = typeof text === 'string' ? text.trim() : null;
    if (kind === 'note' ? !isFragmentText(note) || note.length > maxAnnotationLength : text !== '') return null;
    let canonical;
    try {
      canonical = fragmentPosition(position);
    } catch (error) {
      if (error instanceof TypeError) return null;
      throw error;
    }
    const id = 'note-' + digest(JSON.stringify([sourceId, kind, fragmentSha256, canonical]));
    const positionJson = JSON.stringify(canonical);
    return transaction(database, 'BEGIN IMMEDIATE', () => {
      const previous = revisionByRequest.get(requestId);
      if (previous) {
        return previous.id === id && previous.revision === revision + 1 && previous.archived === 0 && previous.text === note
          ? receipt(previous) : null;
      }
      const current = latestById.get(id);
      if ((current?.revision ?? 0) !== revision) return null;
      if (current) return append(current, revision + 1, requestId, note, false, now);
      const offset = currentLocations(sourceId).offsets.get(anchorKey(fragmentSha256, canonical));
      if (offset === undefined) return null;
      return append({ id, kind, sourceId, fragmentSha256, positionJson, offset }, 1, requestId, note, false, now);
    });
  }

  function archiveAnnotation(input, now) {
    const { id, revision, requestId } = input ?? {};
    if (typeof id !== 'string' || !validRevision(revision) || !validRequest(requestId)) return null;
    return transaction(database, 'BEGIN IMMEDIATE', () => {
      const previous = revisionByRequest.get(requestId);
      if (previous) {
        return previous.id === id && previous.revision === revision + 1 && previous.archived === 1 ? receipt(previous) : null;
      }
      const current = latestById.get(id);
      if (!current || current.archived || current.revision !== revision) return null;
      return append(current, revision + 1, requestId, current.text, true, now);
    });
  }

  return { annotationList, annotation, saveAnnotation, archiveAnnotation, searchNotes };
}

function isBoundedText(text, maxLength) {
  return isFragmentText(text) && text.length <= maxLength && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(text);
}

function adaptationAnchor(input) {
  const { sourceId, fragmentSha256, position } = input ?? {};
  if (typeof sourceId !== 'string' || !sourceId.startsWith('source-') || !isDigest(sourceId.slice(7)) ||
      !isDigest(fragmentSha256)) return null;
  try {
    const canonical = fragmentPosition(position);
    return { sourceId, fragmentSha256, position: canonical, positionJson: JSON.stringify(canonical) };
  } catch (error) {
    if (error instanceof TypeError) return null;
    throw error;
  }
}

function textEditionFingerprint({ sourceId, sourceSha256, reviewRevision, fragmentSha256, positionJson }, expectedRevision, edition) {
  return digest(JSON.stringify([sourceId, sourceSha256, reviewRevision, fragmentSha256, positionJson, expectedRevision, edition]));
}

function knowledgeTextEditions(database, verifiedLibrarySnapshot, { field, table, permission }) {
  const fields = `source_id AS sourceId, source_sha256 AS sourceSha256, review_revision AS reviewRevision,
    fragment_sha256 AS fragmentSha256, position_json AS positionJson, request_sha256 AS requestSha256,
    revision, revoked, author, text, sha256, rights, rights_evidence AS rightsEvidence,
    offline_allowed AS offlineAllowed, changed_at AS changedAt`;
  const byRequest = database.prepare(`SELECT revision, revoked, request_sha256 AS requestSha256
    FROM ${table} WHERE request_id = ?`);
  const byAnchor = database.prepare(`SELECT ${fields} FROM ${table}
    WHERE source_id = ? AND fragment_sha256 = ? AND position_json = ? ORDER BY revision DESC LIMIT ? OFFSET ?`);
  const activeForSource = database.prepare(`SELECT ${fields}
    FROM ${table} AS a
    WHERE a.source_id = ? AND a.source_sha256 = ? AND a.review_revision = ? AND a.revoked = 0
      AND (? = 0 OR a.offline_allowed = 1)
      AND NOT EXISTS (
        SELECT 1 FROM ${table} AS newer
        WHERE newer.source_id = a.source_id AND newer.fragment_sha256 = a.fragment_sha256
          AND newer.position_json = a.position_json AND newer.revision > a.revision
      )`);
  const insert = database.prepare(`INSERT INTO ${table}
    (source_id, source_sha256, review_revision, fragment_sha256, position_json, revision, request_id, request_sha256,
      revoked, author, text, sha256, rights, rights_evidence, offline_allowed, changed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);

  function matchingSnapshot(anchor) {
    const snapshot = verifiedLibrarySnapshot(anchor.sourceId);
    return snapshot?.fragments.some(fragment =>
      fragment.sha256 === anchor.fragmentSha256 && JSON.stringify(fragment.position) === anchor.positionJson) ? snapshot : null;
  }

  function hasValidEdition(row) {
    const { text, author, sha256, rights, rightsEvidence, offlineAllowed } = row;
    if (!isBoundedText(text, maxAdaptationText) || !isBoundedText(author, maxAdaptationAuthor) || digest(text) !== sha256) return false;
    const edition = { author, text, rights, rightsEvidence, offlineAllowed: Boolean(offlineAllowed) };
    return textEditionFingerprint(row, row.revision - 1, edition) === row.requestSha256;
  }

  function isPublished(snapshot, row) {
    return Boolean(snapshot && row && !row.revoked && row.sourceSha256 === snapshot.sha256 &&
      row.reviewRevision === snapshot.reviewRevision && hasValidEdition(row));
  }

  function annotateFragments(snapshot, fragments, { offline = false } = {}) {
    const entries = new Map();
    for (const edition of activeForSource.all(snapshot.sourceId, snapshot.sha256, snapshot.reviewRevision, Number(offline))) {
      if (hasValidEdition(edition)) {
        const { fragmentSha256, positionJson, revision, sha256, author, text } = edition;
        entries.set(fragmentSha256 + positionJson, { revision, sha256, author, text });
      }
    }
    if (!entries.size) return fragments;
    return fragments.map(fragment => {
      const edition = entries.get(fragment.sha256 + JSON.stringify(fragment.position));
      return edition ? { ...fragment, [field]: edition } : fragment;
    });
  }

  function editionStatus(input) {
    const anchor = adaptationAnchor(input);
    if (!anchor) return { status: 'invalid' };
    const { sourceId, fragmentSha256, positionJson } = anchor;
    return transaction(database, 'BEGIN', () => {
      const snapshot = matchingSnapshot(anchor);
      const range = libraryRange(input.offset, input.limit);
      const latest = byAnchor.get(sourceId, fragmentSha256, positionJson, 1, 0);
      if (!snapshot && !latest) return { status: 'unavailable' };
      const rows = byAnchor.all(sourceId, fragmentSha256, positionJson, range.limit + 1, range.offset);
      return {
        status: 'ok', sourceSha256: snapshot?.sha256 ?? latest.sourceSha256,
        reviewRevision: snapshot?.reviewRevision ?? null, revision: latest?.revision ?? 0,
        active: isPublished(snapshot, latest),
        history: rows.slice(0, range.limit).map(({ revision, reviewRevision, revoked, author, sha256, rights, rightsEvidence,
          offlineAllowed, changedAt }) => ({
          revision, reviewRevision, revoked: Boolean(revoked), author, sha256, rights, rightsEvidence,
          offlineAllowed: Boolean(offlineAllowed), changedAt,
        })),
        hasMore: rows.length > range.limit,
      };
    });
  }

  function exportEdition(input) {
    const anchor = adaptationAnchor(input);
    if (!anchor) return { status: 'invalid' };
    const { sourceId, fragmentSha256, position, positionJson } = anchor;
    return transaction(database, 'BEGIN', () => {
      const snapshot = matchingSnapshot(anchor);
      const latest = byAnchor.get(sourceId, fragmentSha256, positionJson, 1, 0);
      if (!isPublished(snapshot, latest)) return { status: 'unavailable' };
      const { sourceSha256, reviewRevision, revision, sha256, author, text, rights, rightsEvidence, offlineAllowed } = latest;
      return { status: 'ok', formatVersion: 1, sourceId, sourceSha256, reviewRevision, position, fragmentSha256,
        revision, sha256, author, text, rights, rightsEvidence, offlineAllowed: Boolean(offlineAllowed) };
    });
  }

  function changeEdition(input, revoked, now = new Date()) {
    const anchor = adaptationAnchor(input);
    const { sourceSha256, reviewRevision, expectedRevision, requestId, author, text, rights, rightsEvidence,
      offlineAllowed } = input ?? {};
    if (!anchor || !isDigest(sourceSha256) || !atLeast(reviewRevision, 1) || !atLeast(expectedRevision, 0) ||
        expectedRevision === Number.MAX_SAFE_INTEGER || !validRequest(requestId)) return { status: 'invalid' };
    if (!revoked && (!isBoundedText(author, maxAdaptationAuthor) || /[\r\n\t]/u.test(author) ||
        !isBoundedText(text, maxAdaptationText) || !isBoundedText(rightsEvidence, maxEvidenceLength) ||
        !['author-owned', permission].includes(rights) || typeof offlineAllowed !== 'boolean' ||
        (field === 'translation' && !/\p{Script=Cyrillic}/u.test(text)))) {
      return { status: 'invalid' };
    }
    const { sourceId, fragmentSha256, positionJson } = anchor;
    const edition = revoked ? null : { author: author.trim(), text: text.trim(), rights, rightsEvidence: rightsEvidence.trim(), offlineAllowed };
    const requestSha256 = textEditionFingerprint({ ...anchor, sourceSha256, reviewRevision }, expectedRevision, edition);
    return transaction(database, 'BEGIN IMMEDIATE', () => {
      const replay = byRequest.get(requestId);
      if (replay) {
        return replay.requestSha256 === requestSha256
          ? { status: 'ok', revision: replay.revision, revoked: Boolean(replay.revoked), unchanged: true }
          : { status: 'conflict' };
      }
      const snapshot = matchingSnapshot(anchor);
      if (!snapshot) return { status: 'unavailable' };
      if (snapshot.sha256 !== sourceSha256 || snapshot.reviewRevision !== reviewRevision) return { status: 'conflict' };
      const latest = byAnchor.get(sourceId, fragmentSha256, positionJson, 1, 0);
      if ((latest?.revision ?? 0) !== expectedRevision || revoked && (!latest || latest.revoked)) return { status: 'conflict' };
      const revision = expectedRevision + 1;
      insert.run(sourceId, sourceSha256, reviewRevision, fragmentSha256, positionJson, revision, requestId, requestSha256,
        Number(revoked), edition?.author ?? null, edition?.text ?? null, edition && digest(edition.text), edition?.rights ?? null,
        edition?.rightsEvidence ?? null, Number(edition?.offlineAllowed === true), now.toISOString());
      return { status: 'ok', revision, revoked, unchanged: false };
    });
  }

  return {
    annotateFragments, editionStatus, exportEdition,
    publishEdition: (input, now) => changeEdition(input, false, now),
    revokeEdition: (input, now) => changeEdition(input, true, now),
  };
}

function practiceDefinition(input) {
  const { sourceId, fragmentSha256, position, question, options, expected, explanation, kind = 'choice', answers } = input ?? {};
  if (typeof sourceId !== 'string' || !isDigest(fragmentSha256) || !isBoundedText(question, maxPracticeQuestion) ||
      !isBoundedText(explanation, maxPracticeExplanation)) return null;
  let canonical;
  try {
    canonical = fragmentPosition(position);
  } catch (error) {
    if (error instanceof TypeError) return null;
    throw error;
  }
  const definition = { sourceId, fragmentSha256, position: canonical, question: question.trim(), explanation: explanation.trim(), kind };
  if (kind === 'input') {
    if (options !== undefined || expected !== undefined || !Array.isArray(answers) || !answers.length ||
        answers.length > maxPracticeAnswers) return null;
    const written = Array.from(answers);
    if (!written.every(answer => isBoundedText(answer, maxPracticeOption) &&
        gradeRecoveryPractice({ answers: [answer], reviewUnlisted: true }, answer) === 'correct')) return null;
    const accepted = written.map(answer => answer.trim());
    return new Set(accepted).size === accepted.length ? { ...definition, answers: accepted } : null;
  }
  if (kind !== 'choice' || !Array.isArray(options) || options.length < 2 || options.length > 6) return null;
  const choices = Array.from(options);
  if (!choices.every(option => isBoundedText(option, maxPracticeOption)) ||
      new Set(choices).size !== choices.length || !choices.includes(expected)) return null;
  return { ...definition, options: choices, expected };
}

function practiceId({ sourceId, fragmentSha256, position, question, options, expected, explanation, kind, answers }, bundled = false) {
  if (kind === 'input') return practicePrefix + digest(JSON.stringify([
    bundled ? 'knowledge-bundled-practice-written-v1' : 'knowledge-practice-written-v1',
    sourceId, fragmentSha256, position, question, answers, explanation,
  ]));
  return practicePrefix + digest(JSON.stringify([
    bundled ? 'knowledge-bundled-practice-definition-v1' : 'knowledge-practice-definition-v1',
    sourceId, fragmentSha256, position, question, options, expected, explanation,
  ]));
}

export function prepareBundledPractice({ sourceSha256, ...input }) {
  if (!isDigest(sourceSha256) || input.position?.kind !== 'docx-paragraph') return null;
  const exercise = practiceDefinition({ ...input, sourceId: sourceKey(sourceSha256, 'docx') });
  return exercise ? { ...exercise, id: practiceId(exercise, true), bundled: true } : null;
}

function knowledgePractice(database, verifiedLibrarySnapshot, bundledPractice) {
  const bundledById = new Map();
  const bundledBySource = new Map();
  for (const exercise of bundledPractice) {
    bundledById.set(exercise.id, exercise);
    if (exercise.followUp) bundledById.set(exercise.followUp.id, exercise.followUp);
    const items = bundledBySource.get(exercise.sourceId) ?? [];
    items.push(exercise);
    bundledBySource.set(exercise.sourceId, items);
  }
  const exerciseFields = `id, source_id AS sourceId, fragment_sha256 AS fragmentSha256, position_json,
    question, options_json, expected, explanation, kind, answers_json`;
  const exercisesBySource = database.prepare(`SELECT ${exerciseFields}
    FROM knowledge_practice_exercises WHERE source_id = ? ORDER BY created_at, id`);
  const exerciseById = database.prepare(`SELECT ${exerciseFields} FROM knowledge_practice_exercises WHERE id = ?`);
  const writeExercise = database.prepare(`INSERT INTO knowledge_practice_exercises
    (id, source_id, fragment_sha256, position_json, question, options_json, expected, explanation, created_at, kind, answers_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`);
  const attemptByRequest = database.prepare(`SELECT rowid AS sequence, exercise_id AS exerciseId, version, answer, result_json
    FROM knowledge_practice_attempts WHERE request_id = ?`);
  // The attempt revision follows insertion order even when the clock moves backward.
  const latestPracticeAttempt = database.prepare(`SELECT rowid AS sequence, request_id AS requestId, answer, result_json
    FROM knowledge_practice_attempts WHERE exercise_id = ? AND version = ? ORDER BY rowid DESC LIMIT 1`);
  const writeAttempt = database.prepare(`INSERT INTO knowledge_practice_attempts
    (request_id, exercise_id, version, answer, answered_at, result_json) VALUES (?, ?, ?, ?, ?, ?)`);
  const writeVoiceDraft = database.prepare(`INSERT INTO knowledge_voice_drafts
    (id, exercise_id, version, answer_digest, expires_at) VALUES (?, ?, ?, ?, ?)`);
  const purgeVoiceDrafts = database.prepare('DELETE FROM knowledge_voice_drafts WHERE expires_at <= ?');
  const takeVoiceDraft = database.prepare(`DELETE FROM knowledge_voice_drafts
    WHERE id = ? AND exercise_id = ? AND version = ? AND expires_at > ? RETURNING answer_digest`);
  const voiceDraftDigest = (id, text) => digest(JSON.stringify([id, text.trim()]));
  const answerModes = ['typed', 'dictated', 'dictated-edited', 'unknown'];
  const savedAnswerMode = `CASE json_extract(result_json, '$.answerMode')
    WHEN 'typed' THEN 'typed' WHEN 'dictated' THEN 'dictated'
    WHEN 'dictated-edited' THEN 'dictated-edited' ELSE 'unknown' END`;
  const reviewAttempts = database.prepare(`SELECT attempt.request_id AS requestId, attempt.exercise_id AS exerciseId,
    attempt.version, attempt.answer, attempt.answered_at AS answeredAt, ${savedAnswerMode} AS answerMode
    FROM knowledge_practice_attempts AS attempt JOIN knowledge_practice_exercises AS exercise ON exercise.id = attempt.exercise_id
    WHERE exercise.kind = 'input' AND json_extract(attempt.result_json, '$.kind') = 'input'
      AND json_extract(attempt.result_json, '$.status') = 'review'
      AND json_extract(attempt.result_json, '$.exerciseId') = attempt.exercise_id
      AND json_extract(attempt.result_json, '$.version') = attempt.version
    ORDER BY attempt.answered_at DESC, attempt.request_id`);
  const practiceHistorySelect = `WITH history AS (
    SELECT rowid AS sequence, request_id AS requestId, exercise_id AS exerciseId, version, answered_at AS answeredAt, result_json,
      json_extract(result_json, '$.source.reviewRevision') AS reviewRevision,
      CASE WHEN json_extract(result_json, '$.kind') = 'input' THEN 'input' END AS kind,
      CASE WHEN json_extract(result_json, '$.kind') = 'input' THEN ${savedAnswerMode} END AS answerMode,
      CASE WHEN json_extract(result_json, '$.stage') = 'follow-up' THEN 'follow-up' END AS savedStage,
      CASE WHEN json_type(result_json, '$.after') = 'text' THEN json_extract(result_json, '$.after') END AS recordedAfter,
      CASE
        WHEN json_extract(result_json, '$.kind') = 'input' AND json_extract(result_json, '$.status') IN ('correct', 'review')
          THEN json_extract(result_json, '$.status')
        WHEN json_type(result_json, '$.correct') = 'true' THEN 'correct'
        WHEN json_type(result_json, '$.correct') = 'false' THEN 'incorrect'
      END AS status
    FROM knowledge_practice_attempts
    WHERE json_extract(result_json, '$.exerciseId') = exercise_id AND json_extract(result_json, '$.version') = version
  )`;
  const practiceGroupKey = 'json_array(exerciseId, version, reviewRevision, kind, savedStage, recordedAfter)';
  const practiceHistoryPage = database.prepare(practiceHistorySelect + `
    SELECT * FROM history WHERE status IS NOT NULL AND (? IS NULL OR status = ?)
      AND (? IS NULL OR ${practiceGroupKey} IN (SELECT value FROM json_each(?)))
    ORDER BY sequence DESC LIMIT ? OFFSET ?`);
  const practiceHistoryCounts = database.prepare(practiceHistorySelect + `
    SELECT exerciseId, version, reviewRevision, kind, savedStage, recordedAfter, max(sequence) AS sequence,
      status, answerMode, count(*) AS total, ${practiceGroupKey} AS groupKey
    FROM history WHERE status IS NOT NULL
    GROUP BY exerciseId, version, reviewRevision, kind, savedStage, recordedAfter, status, answerMode`);
  const earlierWrongAttempt = database.prepare(`SELECT request_id AS requestId FROM knowledge_practice_attempts
    WHERE exercise_id = ? AND version = ? AND rowid < ? AND json_type(result_json, '$.correct') = 'false'
    ORDER BY rowid DESC LIMIT 1`);
  const readingErrors = database.prepare(`SELECT rowid AS sequence, request_id AS requestId, result_json, answered_at AS answeredAt
    FROM knowledge_practice_attempts WHERE exercise_id = ? AND version = ?
      AND json_type(result_json, '$.correct') = 'false'
      AND json_extract(result_json, '$.exerciseId') = exercise_id AND json_extract(result_json, '$.version') = version
      AND json_extract(result_json, '$.source.reviewRevision') = ?
    ORDER BY rowid`);

  function fromStored(row) {
    try {
      const { id, position_json, options_json, expected, answers_json, ...fields } = row;
      const options = fields.kind === 'choice' ? { options: JSON.parse(options_json), expected } :
        { answers: JSON.parse(answers_json) };
      const exercise = practiceDefinition({ ...fields, position: JSON.parse(position_json), ...options });
      if (!exercise) return null;
      if (practiceId(exercise) === id) return { id, ...exercise };
      return practiceId(exercise, true) === id ? { id, ...exercise, bundled: true } : null;
    } catch (error) {
      if (error instanceof SyntaxError) return null;
      throw error;
    }
  }

  function activeExercise(id) {
    const bundled = bundledById.get(id);
    if (bundled) return bundled;
    const row = exerciseById.get(id);
    const exercise = row && fromStored(row);
    return exercise?.bundled ? null : exercise;
  }

  function* activeExercises(sourceId) {
    const localIds = new Set();
    for (const row of exercisesBySource.iterate(sourceId)) {
      const exercise = fromStored(row);
      if (!exercise || exercise.bundled) continue;
      localIds.add(exercise.id);
      yield exercise;
    }
    for (const exercise of bundledBySource.get(sourceId) ?? []) {
      if (!localIds.has(practiceId(exercise))) yield exercise;
    }
  }

  function practiceVersion(exercise, snapshot) {
    const signature = [
      'knowledge-practice-answer-v1', exercise.id, snapshot.reviewToken, snapshot.reviewedAt,
    ];
    if (exercise.kind === 'input') signature.push(snapshot.reviewRevision);
    if (exercise.parentId) signature.push(exercise.parentId, snapshot.reviewRevision);
    return digest(JSON.stringify(signature));
  }

  function readingFollowUp(exercise, snapshot, attempt) {
    const { followUp } = exercise;
    if (!followUp || !attempt || JSON.parse(attempt.result_json)?.correct !== false) return undefined;
    const version = practiceVersion(followUp, snapshot);
    if (latestPracticeAttempt.get(followUp.id, version)) return undefined;
    return { exerciseId: followUp.id, version, after: attempt.requestId };
  }

  function canOpenPractice(exercise, snapshot, after) {
    if (!exercise.parentId) return after === undefined;
    if (!validRequest(after)) return false;
    const parent = bundledById.get(exercise.parentId);
    const trigger = attemptByRequest.get(after);
    return Boolean(parent?.followUp?.id === exercise.id && trigger?.exerciseId === parent.id &&
      trigger.version === practiceVersion(parent, snapshot) && JSON.parse(trigger.result_json)?.correct === false);
  }

  function readingAttemptTrigger(exercise, snapshot, result, sequence) {
    if (!exercise.parentId) return undefined;
    const parent = bundledById.get(exercise.parentId);
    return result.after ?? (parent && earlierWrongAttempt.get(parent.id,
      practiceVersion(parent, snapshot), sequence)?.requestId);
  }

  function publicPracticeResult(exercise, snapshot, result) {
    if (result.kind === 'input' && !answerModes.includes(result.answerMode)) return { ...result, answerMode: 'unknown' };
    return exercise.candidate && result.correct === false &&
      result.source?.reviewRevision === snapshot.reviewRevision ? { ...result, readingCandidate: true } : result;
  }

  function readingCandidateOffers() {
    return transaction(database, 'BEGIN', () => {
      const currentSources = new Map();
      const offers = [];
      for (const exercise of bundledById.values()) {
        if (!exercise.candidate) continue;
        const { id, sourceId, position, fragmentSha256 } = exercise;
        if (!currentSources.has(sourceId)) {
          const snapshot = verifiedLibrarySnapshot(sourceId);
          currentSources.set(sourceId, snapshot && { snapshot, offsets: fragmentOffsets(snapshot.fragments) });
        }
        const current = currentSources.get(sourceId);
        const offset = current?.offsets.get(anchorKey(fragmentSha256, position));
        if (offset === undefined) continue;
        const { snapshot } = current;
        const version = practiceVersion(exercise, snapshot);
        const { displayName, reviewRevision } = snapshot;
        for (const row of readingErrors.iterate(id, version, reviewRevision)) {
          const after = readingAttemptTrigger(exercise, snapshot, JSON.parse(row.result_json), row.sequence);
          if (!canOpenPractice(exercise, snapshot, after)) continue;
          offers.push({ sequence: row.sequence, offeredAt: row.answeredAt, ...exercise.candidate,
            sourceLabel: 'Разбор чтения · ' + displayName.slice(0, 200),
            reading: { requestId: row.requestId, exerciseId: id, version, ...(after ? { after } : {}),
              source: { id: sourceId, displayName, position, fragmentSha256, offset, reviewRevision } } });
          break;
        }
      }
      return offers.sort((first, second) => first.sequence - second.sequence).map(({ sequence, ...offer }) => offer);
    });
  }

  function persistExercise(exercise, now) {
    const { id, sourceId, fragmentSha256, position, question, options, expected, explanation, kind, answers } = exercise;
    const inserted = writeExercise.run(id, sourceId, fragmentSha256, JSON.stringify(position),
      question, options ? JSON.stringify(options) : null, expected ?? null, explanation, now.toISOString(),
      kind, answers ? JSON.stringify(answers) : null);
    if (inserted.changes === 1) return 'imported';
    const stored = exerciseById.get(id);
    return stored && fromStored(stored) ? 'unchanged' : 'unavailable';
  }

  function importPracticeExercise(input, now) {
    const exercise = practiceDefinition(input);
    if (!exercise) return { status: 'invalid' };
    const { sourceId, fragmentSha256, position } = exercise;
    const exerciseId = practiceId(exercise);
    return transaction(database, 'BEGIN IMMEDIATE', () => {
      const snapshot = verifiedLibrarySnapshot(sourceId);
      if (!snapshot || !fragmentOffsets(snapshot.fragments).has(anchorKey(fragmentSha256, position))) {
        return { status: 'unavailable' };
      }
      const status = persistExercise({ ...exercise, id: exerciseId }, now ?? new Date());
      return status === 'unavailable' ? { status } : { status, exerciseId };
    });
  }

  function publicExercise(exercise, snapshot, offsets, includeAttemptRevision) {
    const { id, fragmentSha256, position, question, options, kind } = exercise;
    const offset = offsets.get(anchorKey(fragmentSha256, position));
    if (offset === undefined) return null;
    const version = practiceVersion(exercise, snapshot);
    const latest = includeAttemptRevision || exercise.parentId || exercise.followUp
      ? latestPracticeAttempt.get(id, version) : null;
    const attempt = exercise.parentId || exercise.followUp ? latest : null;
    const followUp = readingFollowUp(exercise, snapshot, attempt);
    return { id, version, ...(includeAttemptRevision ? { attemptRevision: latest?.sequence ?? 0 } : {}),
      question: exercise.prompt ?? question,
      ...(kind === 'input' ? { kind } : { options }), anchor: { fragmentSha256, position, offset,
        ...(exercise.bundled ? { reviewRevision: snapshot.reviewRevision } : {}) },
      ...(followUp ? { followUp } : {}),
      ...(exercise.parentId ? { passage: exercise.passage,
        ...(attempt ? { savedResult: publicPracticeResult(exercise, snapshot, JSON.parse(attempt.result_json)) } : {}) } : {}) };
  }

  function prepareReadingFragments(snapshot, fragments) {
    const links = new Map(fragments.map(fragment => [anchorKey(fragment.sha256, fragment.position), []]));
    for (const exercise of activeExercises(snapshot.sourceId)) {
      const { id, fragmentSha256, position, question } = exercise;
      const matches = links.get(anchorKey(fragmentSha256, position));
      if (!matches) continue;
      const version = practiceVersion(exercise, snapshot);
      matches.push({ id, question, version, ...readingPreparationProgress(exercise, snapshot, version),
        anchor: { fragmentSha256, position, reviewRevision: snapshot.reviewRevision } });
    }
    return fragments.map(fragment => {
      const preparationExercises = links.get(anchorKey(fragment.sha256, fragment.position));
      return preparationExercises.length ? { ...fragment, preparationExercises } : fragment;
    });
  }

  function readingPreparationProgress(exercise, snapshot, version) {
    const saved = latestPracticeAttempt.get(exercise.id, version);
    if (!saved) return { status: 'ready' };
    const result = JSON.parse(saved.result_json);
    if (result?.exerciseId !== exercise.id || result.version !== version) return { status: 'unknown' };
    if (result.correct === true || result.status === 'correct') return { status: 'complete' };
    if (result.status === 'review') return { status: 'review', attempt: saved.requestId };
    if (result.correct !== false) return { status: 'unknown' };

    const followUp = readingFollowUp(exercise, snapshot, saved);
    if (followUp) return { status: 'incorrect', attempt: saved.requestId, followUp };
    if (exercise.followUp) {
      const next = latestPracticeAttempt.get(exercise.followUp.id, practiceVersion(exercise.followUp, snapshot));
      const nextResult = next?.sequence > saved.sequence && JSON.parse(next.result_json);
      if (nextResult?.correct === true) return { status: 'complete' };
    }
    return { status: 'incorrect', attempt: saved.requestId };
  }

  function resolveLessonExercise(reference, snapshot) {
    const exercise = activeExercise(reference.exerciseId);
    return Boolean(exercise && !exercise.parentId && exercise.sourceId === reference.sourceId &&
      anchorKey(exercise.fragmentSha256, exercise.position) === anchorKey(reference.fragmentSha256, reference.position) &&
      practiceVersion(exercise, snapshot) === reference.exerciseVersion);
  }

  function practiceExercises(sourceId, { offset = 0, limit = 30, exerciseId, version, after, attempt,
    includeAttemptRevision = false } = {}) {
    if (typeof sourceId !== 'string' || [after, attempt].some(value => value !== undefined &&
        (!exerciseId || !isDigest(version) || !validRequest(value)))) return null;
    const range = libraryRange(offset, limit);
    return transaction(database, 'BEGIN', () => {
      const snapshot = verifiedLibrarySnapshot(sourceId);
      if (!snapshot) return null;
      const offsets = fragmentOffsets(snapshot.fragments);
      if (exerciseId !== undefined) {
        const exercise = activeExercise(exerciseId);
        const entry = exercise?.sourceId === sourceId && canOpenPractice(exercise, snapshot, after) &&
          publicExercise(exercise, snapshot, offsets, includeAttemptRevision);
        if (!entry || (version !== undefined && version !== entry.version)) return null;
        if (attempt !== undefined) {
          const saved = attemptByRequest.get(attempt);
          if (saved?.exerciseId !== exerciseId || saved.version !== entry.version) return null;
          const result = JSON.parse(saved.result_json);
          if (result?.exerciseId !== exerciseId || result.version !== entry.version) return null;
          const historical = { ...entry, savedResult: publicPracticeResult(exercise, snapshot, result), savedAnswer: saved.answer };
          delete historical.followUp;
          const followUp = readingFollowUp(exercise, snapshot, { ...saved, requestId: attempt });
          if (followUp) historical.followUp = followUp;
          return { exercises: [historical], hasMore: false };
        }
        return { exercises: [entry], hasMore: false };
      }
      const exercises = [];
      let skipped = 0;
      for (const exercise of activeExercises(sourceId)) {
        const entry = publicExercise(exercise, snapshot, offsets, includeAttemptRevision);
        if (!entry) continue;
        if (skipped < range.offset) {
          skipped++;
          continue;
        }
        exercises.push(entry);
        if (exercises.length > range.limit) break;
      }
      const hasMore = exercises.length > range.limit;
      if (hasMore) exercises.pop();
      return { exercises, hasMore };
    });
  }

  function issueLibraryVoiceDraft({ sourceId, exerciseId, version, text, attemptRevision, draftVersion = version }, now = new Date()) {
    if (!isDigest(version) || !isDigest(draftVersion) || !isBoundedText(text, maxPracticeOption)) return null;
    return transaction(database, 'BEGIN IMMEDIATE', () => {
      const exercise = activeExercise(exerciseId);
      if (exercise?.kind !== 'input' || exercise.sourceId !== sourceId) return null;
      const snapshot = verifiedLibrarySnapshot(sourceId);
      if (!snapshot || !canOpenPractice(exercise, snapshot, undefined) || version !== practiceVersion(exercise, snapshot) ||
          !fragmentOffsets(snapshot.fragments).has(anchorKey(exercise.fragmentSha256, exercise.position))) return null;
      if (attemptRevision !== undefined && attemptRevision !== (latestPracticeAttempt.get(exerciseId, version)?.sequence ?? 0)) return null;
      const id = randomUUID();
      purgeVoiceDrafts.run(now.toISOString());
      const expiresAt = new Date(now.getTime() + voiceDraftLifetimeMs).toISOString();
      writeVoiceDraft.run(id, exerciseId, draftVersion, voiceDraftDigest(id, text), expiresAt);
      return id;
    });
  }

  function savedInputMode(voiceDraftId, exerciseId, version, answer, answeredAt) {
    if (voiceDraftId === undefined) return 'typed';
    const draft = takeVoiceDraft.get(voiceDraftId, exerciseId, version, answeredAt.toISOString());
    if (!draft) return 'unknown';
    return draft.answer_digest === voiceDraftDigest(voiceDraftId, answer) ? 'dictated' : 'dictated-edited';
  }

  function checkPracticeExercise(input, now) {
    const { exerciseId, version, requestId, answer, after, voiceDraftId, attemptRevision, draftVersion = version } = input ?? {};
    if (typeof exerciseId !== 'string' || !exerciseId.startsWith(practicePrefix) || !isDigest(exerciseId.slice(practicePrefix.length)) ||
        !isDigest(version) || !validRequest(requestId) || !isBoundedText(answer, maxPracticeOption) ||
        (after !== undefined && !validRequest(after)) ||
        (voiceDraftId !== undefined && (!validRequest(voiceDraftId) || !isDigest(draftVersion)))) return { status: 'invalid' };
    return transaction(database, 'BEGIN IMMEDIATE', () => {
      const exercise = activeExercise(exerciseId);
      if (!exercise) return { status: 'unavailable' };
      const { sourceId, fragmentSha256, position, options, expected, explanation, kind, answers } = exercise;
      const snapshot = verifiedLibrarySnapshot(sourceId);
      if (!snapshot) return { status: 'unavailable' };
      const offset = fragmentOffsets(snapshot.fragments).get(anchorKey(fragmentSha256, position));
      if (offset === undefined || !canOpenPractice(exercise, snapshot, after)) return { status: 'unavailable' };
      if (version !== practiceVersion(exercise, snapshot)) return { status: 'conflict' };

      const completed = attempt => {
        const result = publicPracticeResult(exercise, snapshot, JSON.parse(attempt.result_json));
        const followUp = readingFollowUp(exercise, snapshot, { ...attempt, requestId });
        return { status: 'ok', result: followUp ? { ...result, followUp } : result,
          ...(attemptRevision === undefined ? {} : { attemptRevision: attempt.sequence }) };
      };
      const previous = attemptByRequest.get(requestId);
      if (previous) {
        if (previous.exerciseId !== exerciseId || previous.version !== version || previous.answer !== answer) {
          return { status: 'conflict' };
        }
        return completed(previous);
      }
      const saved = latestPracticeAttempt.get(exerciseId, version);
      if (exercise.parentId && saved) return saved.answer === answer ? completed(saved) : { status: 'conflict' };
      if (attemptRevision !== undefined && attemptRevision !== (saved?.sequence ?? 0)) return { status: 'conflict' };
      const source = { id: sourceId, displayName: snapshot.displayName, position, fragmentSha256, offset };
      let result;
      if (kind === 'input') {
        const status = gradeRecoveryPractice({ answers, reviewUnlisted: true }, answer);
        if (status === null) return { status: 'invalid' };
        result = { exerciseId, version, kind, status, example: answers[0], explanation,
          source: { ...source, reviewRevision: snapshot.reviewRevision } };
      } else {
        const correct = grade({ kind: 'choice', options, answers: [expected] }, answer);
        if (correct === null) return { status: 'invalid' };
        result = { exerciseId, version, correct, expected, explanation, source: exercise.bundled ?
          { ...source, reviewRevision: snapshot.reviewRevision } : source };
        if (exercise.parentId) Object.assign(result, { stage: 'follow-up', after });
      }
      const answeredAt = now ?? new Date();
      if (exercise.bundled && persistExercise(exercise, answeredAt) === 'unavailable') return { status: 'unavailable' };
      if (kind === 'input') result.answerMode = savedInputMode(voiceDraftId, exerciseId, draftVersion, answer, answeredAt);
      const resultJson = JSON.stringify(result);
      const { lastInsertRowid } = writeAttempt.run(requestId, exerciseId, version, answer, answeredAt.toISOString(), resultJson);
      return completed({ sequence: lastInsertRowid, result_json: resultJson });
    });
  }

  function readingHistoryEntry(row, exercises, sources) {
    const { exerciseId, version, savedStage, kind, reviewRevision, recordedAfter, sequence } = row;
    if (!exercises.has(exerciseId)) exercises.set(exerciseId, activeExercise(exerciseId));
    const exercise = exercises.get(exerciseId);
    const stage = kind === 'input' ? 'written' : savedStage ?? (exercise?.parentId ? 'follow-up' : exercise ? 'initial' : 'unknown');
    if (!exercise) return { stage };
    const { sourceId, position, fragmentSha256 } = exercise;
    if (!sources.has(sourceId)) {
      const snapshot = verifiedLibrarySnapshot(sourceId);
      sources.set(sourceId, snapshot && { snapshot, offsets: fragmentOffsets(snapshot.fragments) });
    }
    const current = sources.get(sourceId);
    const offset = current?.offsets.get(anchorKey(fragmentSha256, position));
    if (offset === undefined || version !== practiceVersion(exercise, current.snapshot)) return { stage };
    const { snapshot } = current;
    if (reviewRevision !== null && reviewRevision !== snapshot.reviewRevision) return { stage };
    const after = readingAttemptTrigger(exercise, snapshot, { after: recordedAfter }, sequence);
    if (!canOpenPractice(exercise, snapshot, after)) return { stage };
    return { stage, exercise, snapshot, after, source: { id: sourceId, displayName: snapshot.displayName, position, fragmentSha256,
      offset, reviewRevision: snapshot.reviewRevision } };
  }

  function readingHistory({ offset = 0, limit = 30, status = null, stage = null, sourceId = null } = {}) {
    const range = libraryRange(offset, limit);
    return transaction(database, 'BEGIN', () => {
      const summary = { correct: 0, incorrect: 0, review: 0 };
      const stages = new Map();
      const modes = new Map();
      const materials = new Map();
      const unavailable = new Map();
      const exercises = new Map();
      const sources = new Map();
      const matchingGroups = new Set();
      const add = (totals, stage, row) => {
        if (!totals.has(stage)) totals.set(stage, { stage, correct: 0, incorrect: 0, review: 0 });
        totals.get(stage)[row.status] += row.total;
      };
      for (const row of practiceHistoryCounts.iterate()) {
        const entry = readingHistoryEntry(row, exercises, sources);
        const source = entry.source;
        summary[row.status] += row.total;
        add(stages, entry.stage, row);
        if (row.answerMode) {
          if (!modes.has(row.answerMode)) modes.set(row.answerMode, { mode: row.answerMode, correct: 0, incorrect: 0, review: 0 });
          modes.get(row.answerMode)[row.status] += row.total;
        }
        if (source) {
          if (!materials.has(source.id)) {
            materials.set(source.id, { source: { id: source.id, displayName: source.displayName }, stages: new Map() });
          }
          add(materials.get(source.id).stages, entry.stage, row);
        } else {
          add(unavailable, entry.stage, row);
        }
        if ((stage || sourceId) && (!stage || stage === entry.stage) && (!sourceId || sourceId === source?.id)) {
          matchingGroups.add(row.groupKey);
        }
      }
      const filter = stage || sourceId ? JSON.stringify([...matchingGroups]) : null;
      const rows = practiceHistoryPage.all(status, status, filter, filter, range.limit + 1, range.offset);
      const hasMore = rows.length > range.limit;
      if (hasMore) rows.pop();
      const attempts = rows.map(row => {
        const { requestId, exerciseId, version, answeredAt, status, answerMode } = row;
        const { stage, after, source, exercise, snapshot } = readingHistoryEntry(row, exercises, sources);
        const common = { requestId, exerciseId, version, answeredAt, status, stage, ...(answerMode ? { answerMode } : {}) };
        if (!source) return { ...common, available: false };
        const followUp = readingFollowUp(exercise, snapshot, row);
        return { ...common, available: true, question: exercise.prompt ?? exercise.question, source,
          ...(after ? { after } : {}), ...(followUp ? { followUp } : {}) };
      });
      const orderedStages = stats => ['initial', 'follow-up', 'written', 'unknown']
        .flatMap(stage => stats.has(stage) ? [stats.get(stage)] : []);
      const breakdown = { stages: orderedStages(stages), unavailable: orderedStages(unavailable),
        answerModes: answerModes.flatMap(mode => modes.has(mode) ? [modes.get(mode)] : []),
        materials: [...materials.values()].map(({ source, stages }) => ({ source, stages: orderedStages(stages) }))
          .sort((first, second) => first.source.displayName.localeCompare(second.source.displayName, 'ru') ||
            first.source.id.localeCompare(second.source.id)) };
      return { attempts, summary, breakdown, hasMore };
    });
  }

  function writtenReviews({ offset = 0, limit = 30 } = {}) {
    const range = libraryRange(offset, limit);
    return transaction(database, 'BEGIN', () => {
      const answers = [];
      const sources = new Map();
      let skipped = 0;
      for (const attempt of reviewAttempts.iterate()) {
        const row = exerciseById.get(attempt.exerciseId);
        const exercise = row && fromStored(row);
        if (exercise?.kind !== 'input' ||
            gradeRecoveryPractice({ answers: exercise.answers, reviewUnlisted: true }, attempt.answer) !== 'review') continue;
        if (skipped < range.offset) {
          skipped++;
          continue;
        }
        const { sourceId, fragmentSha256, position, question, explanation } = exercise;
        if (!sources.has(sourceId)) {
          const snapshot = verifiedLibrarySnapshot(sourceId);
          sources.set(sourceId, snapshot && { snapshot, offsets: fragmentOffsets(snapshot.fragments) });
        }
        const current = sources.get(sourceId);
        const anchorOffset = current?.offsets.get(anchorKey(fragmentSha256, position));
        if (anchorOffset === undefined || (exercise.bundled && !bundledById.has(exercise.id)) ||
            attempt.version !== practiceVersion(exercise, current.snapshot)) {
          answers.push({ ...attempt, available: false });
        } else {
          const { displayName, reviewRevision } = current.snapshot;
          answers.push({ ...attempt, available: true, source: {
            id: sourceId, displayName, position, fragmentSha256, offset: anchorOffset, reviewRevision,
          }, question, example: exercise.answers[0], explanation });
        }
        if (answers.length > range.limit) break;
      }
      const hasMore = answers.length > range.limit;
      if (hasMore) answers.pop();
      return { answers, hasMore };
    });
  }

  return { importPracticeExercise, practiceExercises, checkPracticeExercise, issueLibraryVoiceDraft, resolveLessonExercise,
    prepareReadingFragments, readingHistory, readingCandidateOffers, writtenReviews };
}

const coverageSlug = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;
const isCoverageSlug = id => typeof id === 'string' && id.length <= 120 && id.trim() === id && coverageSlug.test(id);

function coverageDefinition(input) {
  const { sourceId, topicId, skillId, chapterTitle, fragmentSha256, position, attribution } = input ?? {};
  if (typeof sourceId !== 'string' || !sourceId.startsWith('source-') || !isDigest(sourceId.slice('source-'.length)) ||
      !isCoverageSlug(topicId) || !isCoverageSlug(skillId) || !isDigest(fragmentSha256) ||
      !isBoundedText(chapterTitle, maxCoverageChapterTitle) || !isBoundedText(attribution, maxCoverageAttribution)) return null;
  let canonical;
  try {
    canonical = fragmentPosition(position);
  } catch (error) {
    if (error instanceof TypeError) return null;
    throw error;
  }
  return {
    sourceId, topicId, skillId, chapterTitle: chapterTitle.trim(), fragmentSha256,
    position: canonical, attribution: attribution.trim(),
  };
}

function coverageReviewVersion(snapshot) {
  return digest(JSON.stringify([
    'knowledge-coverage-review-v1', snapshot.sourceId, snapshot.reviewToken, snapshot.reviewedAt,
  ]));
}

function coverageId(link, reviewVersion) {
  const { sourceId, topicId, skillId, chapterTitle, fragmentSha256, position, attribution } = link;
  return 'coverage-' + digest(JSON.stringify([
    'knowledge-coverage-link-v1', sourceId, topicId, skillId, chapterTitle, fragmentSha256, position, attribution, reviewVersion,
  ]));
}

function knowledgeCoverage(database, verifiedLibrarySnapshot) {
  const linkFields = `id, source_id AS sourceId, topic_id AS topicId, skill_id AS skillId, chapter_title AS chapterTitle,
    fragment_sha256 AS fragmentSha256, position_json, attribution, review_version AS reviewVersion`;
  const linksByTopic = database.prepare(`SELECT ${linkFields} FROM knowledge_coverage_links
    ORDER BY topic_id, skill_id, chapter_title, id`);
  const linkById = database.prepare(`SELECT ${linkFields} FROM knowledge_coverage_links WHERE id = ?`);
  const writeLink = database.prepare(`INSERT INTO knowledge_coverage_links
    (id, source_id, topic_id, skill_id, chapter_title, fragment_sha256, position_json, attribution, review_version, linked_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`);

  function fromStored(row) {
    try {
      const { id, position_json, reviewVersion, ...fields } = row;
      const link = coverageDefinition({ ...fields, position: JSON.parse(position_json) });
      return link && coverageId(link, reviewVersion) === id ? { id, ...link, reviewVersion } : null;
    } catch (error) {
      if (error instanceof SyntaxError) return null;
      throw error;
    }
  }

  function importCoverageLink(input, now) {
    const link = coverageDefinition(input);
    if (!link) return { status: 'invalid' };
    const { sourceId, topicId, skillId, chapterTitle, fragmentSha256, position, attribution } = link;
    return transaction(database, 'BEGIN IMMEDIATE', () => {
      const snapshot = verifiedLibrarySnapshot(sourceId);
      if (!snapshot || !fragmentOffsets(snapshot.fragments).has(anchorKey(fragmentSha256, position))) {
        return { status: 'unavailable' };
      }
      const reviewVersion = coverageReviewVersion(snapshot);
      const linkId = coverageId(link, reviewVersion);
      const inserted = writeLink.run(linkId, sourceId, topicId, skillId, chapterTitle, fragmentSha256,
        JSON.stringify(position), attribution, reviewVersion, (now ?? new Date()).toISOString());
      if (inserted.changes === 1) return { status: 'imported', linkId };
      return fromStored(linkById.get(linkId)) ? { status: 'unchanged', linkId } : { status: 'unavailable' };
    });
  }

  function coverageLinks(topicSkills, { offset = 0, limit = 30 } = {}) {
    if (!(topicSkills instanceof Map) || topicSkills.size === 0) return { links: [], hasMore: false };
    const range = libraryRange(offset, limit);
    return transaction(database, 'BEGIN', () => {
      const sources = new Map();
      const links = [];
      let skipped = 0;
      for (const row of linksByTopic.iterate()) {
        const skills = topicSkills.get(row.topicId);
        if (!(skills instanceof Set) || !skills.has(row.skillId)) continue;
        const link = fromStored(row);
        if (!link) continue;
        const { id, sourceId, topicId, skillId, chapterTitle, attribution, fragmentSha256, position, reviewVersion } = link;
        if (!sources.has(sourceId)) {
          const snapshot = verifiedLibrarySnapshot(sourceId);
          sources.set(sourceId, snapshot ? {
            source: { ...libraryMetadata(snapshot), rights: 'local' },
            reviewVersion: coverageReviewVersion(snapshot),
            offsets: fragmentOffsets(snapshot.fragments),
          } : null);
        }
        const verified = sources.get(sourceId);
        if (!verified || verified.reviewVersion !== reviewVersion) continue;
        const fragmentOffset = verified.offsets.get(anchorKey(fragmentSha256, position));
        if (fragmentOffset === undefined) continue;
        if (skipped < range.offset) {
          skipped++;
          continue;
        }
        links.push({
          id, topicId, skillId, chapterTitle, attribution, source: verified.source,
          anchor: { fragmentSha256, position, offset: fragmentOffset },
        });
        if (links.length > range.limit) break;
      }
      const hasMore = links.length > range.limit;
      if (hasMore) links.pop();
      return { links, hasMore };
    });
  }

  return { importCoverageLink, coverageLinks };
}
