import { createHash } from 'node:crypto';

const digest = value => createHash('sha256').update(value).digest('hex');
const isDigest = value => typeof value === 'string' && value.length === 64 && /^[0-9a-f]{64}$/u.test(value);
const atLeast = (value, minimum) => Number.isSafeInteger(value) && value >= minimum;
const kana = /^[\p{Script=Hiragana}\p{Script=Katakana}ー]+$/u;
const kanji = /\p{Unified_Ideograph}/u;
const maxEvidenceLength = 2000;

export const libraryReadingsSchema = `
  CREATE TABLE knowledge_reading_revisions (
    source_id TEXT NOT NULL REFERENCES knowledge_sources(id),
    source_sha256 TEXT NOT NULL CHECK (length(source_sha256) = 64 AND source_sha256 NOT GLOB '*[^0-9a-f]*'),
    review_revision INTEGER NOT NULL CHECK (review_revision > 0),
    fragment_sha256 TEXT NOT NULL CHECK (length(fragment_sha256) = 64 AND fragment_sha256 NOT GLOB '*[^0-9a-f]*'),
    position_json TEXT NOT NULL CHECK (json_type(position_json) = 'object'),
    edition TEXT NOT NULL CHECK (edition IN ('original', 'adaptation')),
    adaptation_revision INTEGER NOT NULL,
    adaptation_sha256 TEXT NOT NULL,
    revision INTEGER NOT NULL CHECK (revision > 0),
    request_id TEXT NOT NULL UNIQUE,
    request_sha256 TEXT NOT NULL CHECK (length(request_sha256) = 64 AND request_sha256 NOT GLOB '*[^0-9a-f]*'),
    revoked INTEGER NOT NULL CHECK (revoked IN (0, 1)),
    spans_json TEXT CHECK (json_type(spans_json) = 'array'),
    sha256 TEXT CHECK (length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
    evidence TEXT CHECK (length(evidence) BETWEEN 1 AND ${maxEvidenceLength}),
    changed_at TEXT NOT NULL,
    PRIMARY KEY (source_id, fragment_sha256, position_json, edition, adaptation_revision, adaptation_sha256, revision),
    FOREIGN KEY (source_id, review_revision) REFERENCES knowledge_reviews(source_id, revision),
    CHECK ((edition = 'original' AND adaptation_revision = 0 AND adaptation_sha256 = '')
      OR (edition = 'adaptation' AND adaptation_revision > 0 AND length(adaptation_sha256) = 64
        AND adaptation_sha256 NOT GLOB '*[^0-9a-f]*')),
    CHECK ((revoked = 0 AND spans_json IS NOT NULL AND sha256 IS NOT NULL AND evidence IS NOT NULL)
      OR (revoked = 1 AND spans_json IS NULL AND sha256 IS NULL AND evidence IS NULL))
  ) STRICT;
`;

function readingEdition(input) {
  const { edition, adaptationRevision, adaptationSha256 } = input ?? {};
  if (edition === 'original' && adaptationRevision === undefined && adaptationSha256 === undefined) return { edition };
  if (edition === 'adaptation' && atLeast(adaptationRevision, 1) && isDigest(adaptationSha256)) {
    return { edition, adaptationRevision, adaptationSha256 };
  }
  return null;
}

function normalizeSpans(raw) {
  if (!Array.isArray(raw) || !raw.length) return null;
  const spans = [];
  let priorEnd = 0;
  for (const item of raw) {
    const { start, end, reading: rawReading } = item ?? {};
    if (!atLeast(start, priorEnd) || !atLeast(end, start + 1) ||
        typeof rawReading !== 'string' || !rawReading.isWellFormed()) return null;
    const reading = rawReading.normalize('NFC');
    if (reading.trim() !== reading || !kana.test(reading)) return null;
    spans.push({ start, end, reading });
    priorEnd = end;
  }
  return spans;
}

function spansMatchText(spans, text) {
  return typeof text === 'string' && text.isWellFormed() && spans.every(({ start, end }) => {
    if (end > text.length) return false;
    const selected = text.slice(start, end);
    return selected.isWellFormed() && !/\s/u.test(selected) && kanji.test(selected);
  });
}

function normalizeEvidence(value) {
  if (typeof value !== 'string' || !value.isWellFormed() || value.length > maxEvidenceLength ||
      /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(value)) return null;
  return value.trim() || null;
}

function isRequestId(value) {
  return typeof value === 'string' && value.length <= 128 && value.isWellFormed() &&
    value.trim() === value && Boolean(value) && !/[\x00-\x1f\x7f]/u.test(value);
}

function anchorKey({ fragmentSha256, positionJson }, { edition, adaptationRevision = 0, adaptationSha256 = '' }) {
  return [fragmentSha256, positionJson, edition, adaptationRevision, adaptationSha256];
}

function fingerprint(anchor, edition, binding, revision, spans, evidence) {
  return digest(JSON.stringify([anchor.sourceId, binding.sourceSha256, binding.reviewRevision,
    ...anchorKey(anchor, edition), revision, spans, evidence]));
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

export function openLibraryReadings(database, normalizeAnchor, resolveEdition) {
  const fields = `source_id AS sourceId, source_sha256 AS sourceSha256, review_revision AS reviewRevision,
    fragment_sha256 AS fragmentSha256, position_json AS positionJson, edition, adaptation_revision AS adaptationRevision,
    adaptation_sha256 AS adaptationSha256, revision, request_sha256 AS requestSha256, revoked,
    spans_json AS spansJson, sha256, evidence`;
  const latest = database.prepare(`SELECT ${fields} FROM knowledge_reading_revisions
    WHERE source_id = ? AND fragment_sha256 = ? AND position_json = ? AND edition = ?
      AND adaptation_revision = ? AND adaptation_sha256 = ? ORDER BY revision DESC LIMIT 1`);
  const byRequest = database.prepare(`SELECT revision, revoked, request_sha256 AS requestSha256
    FROM knowledge_reading_revisions WHERE request_id = ?`);
  const activeForSource = database.prepare(`SELECT ${fields} FROM knowledge_reading_revisions AS readings
    WHERE source_id = ? AND source_sha256 = ? AND review_revision = ? AND revoked = 0
      AND NOT EXISTS (
        SELECT 1 FROM knowledge_reading_revisions AS newer
        WHERE newer.source_id = readings.source_id AND newer.fragment_sha256 = readings.fragment_sha256
          AND newer.position_json = readings.position_json AND newer.edition = readings.edition
          AND newer.adaptation_revision = readings.adaptation_revision AND newer.adaptation_sha256 = readings.adaptation_sha256
          AND newer.revision > readings.revision
      )`);
  const insert = database.prepare(`INSERT INTO knowledge_reading_revisions
    (source_id, source_sha256, review_revision, fragment_sha256, position_json, edition, adaptation_revision,
      adaptation_sha256, revision, request_id, request_sha256, revoked, spans_json, sha256, evidence, changed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);

  function publishedSpans(row) {
    if (!row || row.revoked || !isDigest(row.sha256) || digest(row.spansJson) !== row.sha256) return null;
    let spans;
    try {
      spans = normalizeSpans(JSON.parse(row.spansJson));
    } catch (error) {
      if (error instanceof SyntaxError) return null;
      throw error;
    }
    return spans && normalizeEvidence(row.evidence) === row.evidence &&
      fingerprint(row, row, row, row.revision - 1, spans, row.evidence) === row.requestSha256 ? spans : null;
  }

  function publishedReadings(row, text) {
    const spans = publishedSpans(row);
    return spans && spansMatchText(spans, text) ? { revision: row.revision, sha256: row.sha256, spans } : null;
  }

  function readingStatus(input) {
    const anchor = normalizeAnchor(input);
    const edition = readingEdition(input);
    if (!anchor || !edition) return { status: 'invalid' };
    return transaction(database, 'BEGIN', () => {
      const current = resolveEdition(anchor, edition);
      const row = latest.get(anchor.sourceId, ...anchorKey(anchor, edition));
      if (!current && !row) return { status: 'unavailable' };
      return {
        status: 'ok', sourceSha256: current?.sourceSha256 ?? row.sourceSha256,
        reviewRevision: current?.reviewRevision ?? null, revision: row?.revision ?? 0,
        active: Boolean(current && row && row.sourceSha256 === current.sourceSha256 &&
          row.reviewRevision === current.reviewRevision && publishedReadings(row, current.text)),
      };
    });
  }

  function changeReadings(input, revoked, now = new Date()) {
    const anchor = normalizeAnchor(input);
    const edition = readingEdition(input);
    const { sourceSha256, reviewRevision, expectedRevision, requestId } = input ?? {};
    const spans = revoked ? null : normalizeSpans(input?.spans);
    const evidence = revoked ? null : normalizeEvidence(input?.evidence);
    if (!anchor || !edition || !isDigest(sourceSha256) || !atLeast(reviewRevision, 1) ||
        !atLeast(expectedRevision, 0) || expectedRevision >= Number.MAX_SAFE_INTEGER ||
        !isRequestId(requestId) || !revoked && (!spans || !evidence) ||
        !(now instanceof Date) || !Number.isFinite(now.getTime())) return { status: 'invalid' };
    const requestSha256 = fingerprint(anchor, edition, input, expectedRevision, spans, evidence);
    return transaction(database, 'BEGIN IMMEDIATE', () => {
      const replay = byRequest.get(requestId);
      if (replay) return replay.requestSha256 === requestSha256
        ? { status: 'ok', revision: replay.revision, revoked: Boolean(replay.revoked), unchanged: true } : { status: 'conflict' };
      const current = resolveEdition(anchor, edition);
      if (!current) return { status: 'unavailable' };
      if (current.sourceSha256 !== sourceSha256 || current.reviewRevision !== reviewRevision) return { status: 'conflict' };
      const key = anchorKey(anchor, edition);
      const row = latest.get(anchor.sourceId, ...key);
      if ((row?.revision ?? 0) !== expectedRevision || revoked && (!row || row.revoked)) return { status: 'conflict' };
      if (!revoked && !spansMatchText(spans, current.text)) return { status: 'invalid' };
      const revision = expectedRevision + 1;
      const spansJson = spans ? JSON.stringify(spans) : null;
      insert.run(anchor.sourceId, sourceSha256, reviewRevision, ...key, revision, requestId, requestSha256,
        Number(revoked), spansJson, spansJson === null ? null : digest(spansJson), evidence, now.toISOString());
      return { status: 'ok', revision, revoked, unchanged: false };
    });
  }

  function annotateReadings(snapshot, fragments) {
    const editions = new Map(activeForSource.all(snapshot.sourceId, snapshot.sha256, snapshot.reviewRevision)
      .map(row => [JSON.stringify(anchorKey(row, row)), row]));
    if (!editions.size) return fragments;
    return fragments.map(({ readings: oldReadings, adaptation, ...fragment }) => {
      const anchor = { fragmentSha256: fragment.sha256, positionJson: JSON.stringify(fragment.position) };
      const original = editions.get(JSON.stringify(anchorKey(anchor, { edition: 'original' })));
      const readings = publishedReadings(original, fragment.text);
      const originalFragment = readings ? { ...fragment, readings } : fragment;
      if (!adaptation) return originalFragment;
      const { readings: oldAdaptedReadings, ...adapted } = adaptation;
      const row = editions.get(JSON.stringify(anchorKey(anchor, {
        edition: 'adaptation', adaptationRevision: adapted.revision, adaptationSha256: adapted.sha256,
      })));
      const adaptedReadings = publishedReadings(row, adapted.text);
      return { ...originalFragment, adaptation: adaptedReadings ? { ...adapted, readings: adaptedReadings } : adapted };
    });
  }

  return {
    publishReadings: (input, now) => changeReadings(input, false, now),
    revokeReadings: (input, now) => changeReadings(input, true, now),
    readingStatus,
    annotateReadings,
  };
}
