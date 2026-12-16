import { createHash } from 'node:crypto';
import { librarySearchExcerpt, matchesLibrarySearch } from './library-search.mjs';

const maxTitle = 160;
const maxText = 8000;
const maxReferences = 20;
const maxFolder = 80;
const maxTag = 40;
const maxTags = 12;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const digestPattern = /^[a-f0-9]{64}$/u;
const sourcePattern = /^source-[a-f0-9]{64}$/u;
const exercisePattern = /^exercise-[a-f0-9]{64}$/u;
const matches = (value, pattern) => typeof value === 'string' && value.trim() === value && pattern.test(value);
const atLeast = (value, minimum) => Number.isSafeInteger(value) && value >= minimum;
const isText = value => typeof value === 'string' && value.isWellFormed() &&
  !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(value);

export const personalLessonSchema = `
  CREATE TABLE knowledge_personal_lesson_revisions (
    id TEXT NOT NULL,
    revision INTEGER NOT NULL CHECK (revision > 0),
    request_id TEXT NOT NULL UNIQUE,
    request_sha256 TEXT NOT NULL CHECK (length(request_sha256) = 64 AND request_sha256 NOT GLOB '*[^0-9a-f]*'),
    title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND ${maxTitle}),
    text TEXT NOT NULL CHECK (length(text) <= ${maxText}),
    archived INTEGER NOT NULL CHECK (archived IN (0, 1)),
    changed_at TEXT NOT NULL,
    PRIMARY KEY (id, revision)
  ) STRICT;
  CREATE TABLE knowledge_personal_lesson_refs (
    lesson_id TEXT NOT NULL,
    revision INTEGER NOT NULL,
    ordinal INTEGER NOT NULL CHECK (ordinal BETWEEN 0 AND ${maxReferences - 1}),
    source_id TEXT NOT NULL REFERENCES knowledge_sources(id),
    source_sha256 TEXT NOT NULL CHECK (length(source_sha256) = 64 AND source_sha256 NOT GLOB '*[^0-9a-f]*'),
    review_revision INTEGER NOT NULL CHECK (review_revision > 0),
    fragment_sha256 TEXT NOT NULL CHECK (length(fragment_sha256) = 64 AND fragment_sha256 NOT GLOB '*[^0-9a-f]*'),
    position_json TEXT NOT NULL CHECK (json_type(position_json) = 'object'),
    kind TEXT NOT NULL CHECK (kind IN ('original', 'adaptation', 'exercise')),
    adaptation_revision INTEGER CHECK (adaptation_revision > 0),
    adaptation_sha256 TEXT CHECK (length(adaptation_sha256) = 64 AND adaptation_sha256 NOT GLOB '*[^0-9a-f]*'),
    exercise_id TEXT,
    exercise_version TEXT CHECK (length(exercise_version) = 64 AND exercise_version NOT GLOB '*[^0-9a-f]*'),
    PRIMARY KEY (lesson_id, revision, ordinal),
    FOREIGN KEY (lesson_id, revision) REFERENCES knowledge_personal_lesson_revisions(id, revision),
    FOREIGN KEY (source_id, review_revision) REFERENCES knowledge_reviews(source_id, revision),
    CHECK ((kind = 'adaptation' AND adaptation_revision IS NOT NULL AND adaptation_sha256 IS NOT NULL
      AND exercise_id IS NULL AND exercise_version IS NULL)
      OR (kind = 'exercise' AND exercise_id IS NOT NULL AND exercise_version IS NOT NULL
      AND adaptation_revision IS NULL AND adaptation_sha256 IS NULL)
      OR (kind = 'original' AND adaptation_revision IS NULL AND adaptation_sha256 IS NULL
      AND exercise_id IS NULL AND exercise_version IS NULL))
  ) STRICT;
`;

function fragmentPosition(position) {
  const { kind, startLine, endLine, startMs, endMs, page, fragment, index } = position ?? {};
  if (kind === 'lines' && atLeast(startLine, 1) && atLeast(endLine, startLine)) return { kind, startLine, endLine };
  if (kind === 'time' && atLeast(startMs, 0) && atLeast(endMs, startMs + 1)) return { kind, startMs, endMs };
  if (kind === 'page' && atLeast(page, 1) && fragment === 'page-text') return { kind, page, fragment };
  if (kind === 'docx-paragraph' && atLeast(index, 1)) return { kind, index };
  return null;
}

function lessonReference(input) {
  const { sourceId, fragmentSha256, kind, adaptationRevision, adaptationSha256, exerciseId, exerciseVersion } = input ?? {};
  const position = fragmentPosition(input?.position);
  if (!matches(sourceId, sourcePattern) || !matches(fragmentSha256, digestPattern) || !position) return null;
  const ref = { sourceId, fragmentSha256, position, kind };
  if (kind === 'original') return ref;
  if (kind === 'adaptation' && atLeast(adaptationRevision, 1) && matches(adaptationSha256, digestPattern)) {
    return { ...ref, adaptationRevision, adaptationSha256 };
  }
  if (kind === 'exercise' && matches(exerciseId, exercisePattern) && matches(exerciseVersion, digestPattern)) {
    return { ...ref, exerciseId, exerciseVersion };
  }
  return null;
}

function referenceKey(ref) {
  return JSON.stringify(ref);
}

function normalizeLabel(value) {
  return isText(value) && !/[\r\n\t\u2028\u2029]/u.test(value) ? value.normalize('NFC').trim() : null;
}

export function normalizePersonalLessonFolder(value) {
  const folder = normalizeLabel(value);
  return folder !== null && folder.length <= maxFolder ? folder : null;
}

export function normalizePersonalLessonTag(value) {
  const tag = normalizeLabel(value)?.toLowerCase().normalize('NFC');
  return tag && tag.length <= maxTag ? tag : null;
}

function normalizeTags(values) {
  if (!Array.isArray(values) || values.length > maxTags) return null;
  const tags = Array.from(values, normalizePersonalLessonTag);
  return tags.includes(null) ? null : [...new Set(tags)].sort();
}

function lessonDraft(input) {
  const { id, revision, requestId, title, text = '', references, archived = false, folder: rawFolder = '', tags: rawTags = [] } = input ?? {};
  if (!matches(id, uuid) || !matches(requestId, uuid) || !atLeast(revision, 0) || revision >= Number.MAX_SAFE_INTEGER ||
      !isText(title) || title.length > maxTitle || !title.trim() || /[\r\n\t]/u.test(title) ||
      !isText(text) || text.length > maxText || typeof archived !== 'boolean' ||
      !Array.isArray(references) || references.length > maxReferences) return null;
  const normalized = Array.from(references, lessonReference);
  if (normalized.includes(null) || new Set(normalized.map(referenceKey)).size !== normalized.length) return null;
  const folder = normalizePersonalLessonFolder(rawFolder);
  const tags = normalizeTags(rawTags);
  if (folder === null || tags === null) return null;
  return { id, revision, requestId, title: title.trim(), text: text.trim(), references: normalized, archived, folder, tags };
}

function pagination({ offset, limit } = {}) {
  return { offset: atLeast(offset, 0) ? offset : 0, limit: atLeast(limit, 1) ? Math.min(limit, 100) : 30 };
}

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

function summary(row) {
  const { revision, title, archived, changedAt, folder, tagsJson } = row;
  return { revision, title, archived: Boolean(archived), changedAt, folder, tags: JSON.parse(tagsJson) };
}

export function openPersonalLessons(database, resolveReference) {
  const summaryColumns = 'id, revision, title, archived, changed_at AS changedAt, folder, tags_json AS tagsJson';
  const latest = database.prepare(`SELECT ${summaryColumns}, text FROM knowledge_personal_lesson_revisions
    WHERE id = ? ORDER BY revision DESC LIMIT 1`);
  const byVersion = database.prepare(`SELECT ${summaryColumns}, text FROM knowledge_personal_lesson_revisions
    WHERE id = ? AND revision = ?`);
  const byRequest = database.prepare(`SELECT ${summaryColumns}, text, request_sha256 AS requestSha256
    FROM knowledge_personal_lesson_revisions WHERE request_id = ?`);
  const latestScope = `WITH scoped AS (SELECT ${summaryColumns}, text
    FROM knowledge_personal_lesson_revisions AS lesson
    WHERE (? = 1 OR archived = 0) AND NOT EXISTS (
      SELECT 1 FROM knowledge_personal_lesson_revisions AS newer WHERE newer.id = lesson.id AND newer.revision > lesson.revision
    ))`;
  const listLatest = database.prepare(`${latestScope}
    SELECT id, revision, title, archived, changedAt, folder, tagsJson FROM scoped
    WHERE (:folder IS NULL OR folder = :folder)
      AND (:tag IS NULL OR EXISTS (SELECT 1 FROM json_each(tagsJson) WHERE value = :tag))
    ORDER BY changedAt DESC, id LIMIT ? OFFSET ?`);
  const searchLatest = database.prepare(`${latestScope}
    SELECT id, title, text, folder, tagsJson FROM scoped ORDER BY changedAt DESC, id`);
  const listFacets = database.prepare(`${latestScope}
    SELECT 'folder' AS kind, folder AS value FROM scoped WHERE folder <> ''
    UNION
    SELECT 'tag', json_each.value FROM scoped, json_each(scoped.tagsJson)
    ORDER BY kind, value`);
  const historyById = database.prepare(`SELECT ${summaryColumns} FROM knowledge_personal_lesson_revisions
    WHERE id = ? ORDER BY revision DESC LIMIT ? OFFSET ?`);
  const referencesByVersion = database.prepare(`SELECT source_id AS sourceId, source_sha256 AS sourceSha256,
    review_revision AS reviewRevision, fragment_sha256 AS fragmentSha256, position_json AS positionJson, kind,
    adaptation_revision AS adaptationRevision, adaptation_sha256 AS adaptationSha256,
    exercise_id AS exerciseId, exercise_version AS exerciseVersion FROM knowledge_personal_lesson_refs
    WHERE lesson_id = ? AND revision = ? ORDER BY ordinal`);
  const addLesson = database.prepare(`INSERT INTO knowledge_personal_lesson_revisions
    (id, revision, request_id, request_sha256, title, text, archived, changed_at, folder, tags_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const addReference = database.prepare(`INSERT INTO knowledge_personal_lesson_refs
    (lesson_id, revision, ordinal, source_id, source_sha256, review_revision, fragment_sha256, position_json, kind,
      adaptation_revision, adaptation_sha256, exercise_id, exercise_version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);

  function referencesFor(row) {
    return referencesByVersion.all(row.id, row.revision).map(({ sourceSha256, reviewRevision, positionJson, ...reference }) => ({
      ref: lessonReference({ ...reference, position: JSON.parse(positionJson) }),
      binding: { sourceSha256, reviewRevision },
    }));
  }

  function projectedLesson(row, cache = new Map()) {
    const references = referencesFor(row).map(({ ref, binding }) => {
      const current = resolveReference(ref, binding, cache);
      if (!current || current.sourceSha256 !== binding.sourceSha256 || current.reviewRevision !== binding.reviewRevision) {
        return { ...ref, ...binding, available: false };
      }
      const { displayName, offset } = current;
      return { ...ref, ...binding, available: true, displayName, offset };
    });
    return { id: row.id, ...summary(row), text: row.text, references };
  }

  function savePersonalLesson(input, now = new Date()) {
    const draft = lessonDraft(input);
    if (!draft) return { status: 'invalid' };
    const { id, revision, requestId, title, text, references, archived, folder, tags } = draft;
    const signature = [id, revision, title, text, references, archived];
    if (folder || tags.length) signature.push(folder, tags);
    const requestSha256 = createHash('sha256').update(JSON.stringify(signature)).digest('hex');
    return transaction(database, 'BEGIN IMMEDIATE', () => {
      const replay = byRequest.get(requestId);
      if (replay) return replay.requestSha256 === requestSha256
        ? { status: 'ok', lesson: projectedLesson(replay) } : { status: 'conflict' };
      const prior = latest.get(id);
      if ((prior?.revision ?? 0) !== revision) return { status: 'conflict' };
      const retained = new Map(prior ? referencesFor(prior).map(({ ref, binding }) => [referenceKey(ref), binding]) : []);
      const cache = new Map();
      const bound = [];
      for (const ref of references) {
        const previous = retained.get(referenceKey(ref));
        const binding = previous ?? resolveReference(ref, undefined, cache);
        if (!binding || !matches(binding.sourceSha256, digestPattern) || !atLeast(binding.reviewRevision, 1)) {
          return { status: 'unavailable' };
        }
        bound.push(binding);
      }
      const next = revision + 1;
      addLesson.run(id, next, requestId, requestSha256, title, text, Number(archived), now.toISOString(), folder, JSON.stringify(tags));
      references.forEach((ref, ordinal) => {
        const { sourceSha256, reviewRevision } = bound[ordinal];
        addReference.run(id, next, ordinal, ref.sourceId, sourceSha256, reviewRevision, ref.fragmentSha256,
          JSON.stringify(ref.position), ref.kind, ref.adaptationRevision ?? null, ref.adaptationSha256 ?? null,
          ref.exerciseId ?? null, ref.exerciseVersion ?? null);
      });
      return { status: 'ok', lesson: projectedLesson(byVersion.get(id, next), cache) };
    });
  }

  function personalLessons(options = {}) {
    const { offset, limit } = pagination(options);
    const includeArchived = Number(options.includeArchived === true);
    const folder = options.folder === undefined ? null : normalizePersonalLessonFolder(options.folder);
    const tag = options.tag === undefined ? null : normalizePersonalLessonTag(options.tag);
    return transaction(database, 'BEGIN', () => {
      const filtersValid = (options.folder === undefined || folder !== null) && (options.tag === undefined || tag !== null);
      const rows = filtersValid ? listLatest.all({ folder, tag }, includeArchived, limit + 1, offset) : [];
      const result = { lessons: rows.slice(0, limit).map(row => ({ id: row.id, ...summary(row) })), hasMore: rows.length > limit };
      if (options.facets === true) {
        const facets = listFacets.all(includeArchived);
        result.folders = facets.filter(row => row.kind === 'folder').map(row => row.value);
        result.tags = facets.filter(row => row.kind === 'tag').map(row => row.value);
      }
      return result;
    });
  }

  function* searchPersonalLessons(terms) {
    for (const { id, title, text, folder, tagsJson } of searchLatest.iterate(0)) {
      const tags = JSON.parse(tagsJson);
      if (!matchesLibrarySearch(terms, title, text, folder, ...tags)) continue;
      const item = { id, title, folder, tags };
      if (text) item.excerpt = librarySearchExcerpt(text, terms);
      yield item;
    }
  }

  function requestedLesson(id, revision) {
    if (!matches(id, uuid) || (revision !== undefined && !atLeast(revision, 1))) return null;
    return revision === undefined ? latest.get(id) : byVersion.get(id, revision);
  }

  function personalLesson(id, options = {}) {
    const { offset, limit } = pagination(options);
    return transaction(database, 'BEGIN', () => {
      const row = requestedLesson(id, options.revision);
      if (!row) return null;
      const history = historyById.all(id, limit + 1, offset);
      return { lesson: projectedLesson(row), history: history.slice(0, limit).map(summary), hasMore: history.length > limit };
    });
  }

  function exportPersonalLesson(id, { revision } = {}) {
    return transaction(database, 'BEGIN', () => {
      const row = requestedLesson(id, revision);
      return row ? { formatVersion: 1, kind: 'personal-lesson', lesson: projectedLesson(row) } : null;
    });
  }

  return { savePersonalLesson, personalLessons, personalLesson, exportPersonalLesson, searchPersonalLessons };
}
