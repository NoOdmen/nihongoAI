import { createHash } from 'node:crypto';
import { pcmSampleRate, pcmSampleWidth, readPcmWave } from './lesson-audio.mjs';

const digest = value => createHash('sha256').update(value).digest('hex');
const isDigest = value => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
const maximumDurationMs = 75_000;
const maximumWaveBytes = maximumDurationMs * pcmSampleRate * pcmSampleWidth / 1000 + 256;
const japanese = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const normalizeTranscript = text => text.normalize('NFC').trim().replace(/\s+/gu, ' ');
const bounded = (value, limit) => typeof value === 'string' && value.length <= limit && value.isWellFormed() &&
  Boolean(value.trim()) && !/[\x00-\x1f\x7f]/u.test(value);
const validTranscript = text => typeof text === 'string' && text.length <= 8_000 && text.isWellFormed() &&
  !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(text) && japanese.test(text);
const revisionAtLeast = (value, minimum) => Number.isSafeInteger(value) && value >= minimum;

export const libraryAudioSchema = `
  CREATE TABLE IF NOT EXISTS knowledge_fragment_audio_revisions (
    source_id TEXT NOT NULL,
    source_sha256 TEXT NOT NULL REFERENCES knowledge_originals(sha256),
    review_revision INTEGER NOT NULL,
    fragment_sha256 TEXT NOT NULL CHECK (length(fragment_sha256) = 64 AND fragment_sha256 NOT GLOB '*[^0-9a-f]*'),
    position_json TEXT NOT NULL CHECK (json_type(position_json) = 'object'),
    revision INTEGER NOT NULL CHECK (revision > 0),
    request_id TEXT NOT NULL UNIQUE,
    request_sha256 TEXT NOT NULL CHECK (length(request_sha256) = 64 AND request_sha256 NOT GLOB '*[^0-9a-f]*'),
    revoked INTEGER NOT NULL CHECK (revoked IN (0, 1)),
    author TEXT CHECK (length(author) BETWEEN 1 AND 160),
    label TEXT CHECK (length(label) BETWEEN 1 AND 200),
    kind TEXT CHECK (kind IN ('recording', 'synthetic')),
    rights TEXT CHECK (rights IN ('author-owned', 'audio-permitted')),
    rights_evidence TEXT CHECK (length(rights_evidence) BETWEEN 1 AND 2000),
    transcript_sha256 TEXT CHECK (length(transcript_sha256) = 64 AND transcript_sha256 NOT GLOB '*[^0-9a-f]*'),
    source_audio_sha256 TEXT CHECK (length(source_audio_sha256) = 64 AND source_audio_sha256 NOT GLOB '*[^0-9a-f]*'),
    audio_sha256 TEXT CHECK (length(audio_sha256) = 64 AND audio_sha256 NOT GLOB '*[^0-9a-f]*'),
    duration_ms INTEGER CHECK (duration_ms BETWEEN 1 AND ${maximumDurationMs}),
    bytes BLOB CHECK (length(bytes) BETWEEN 44 AND ${maximumWaveBytes}),
    changed_at TEXT NOT NULL,
    PRIMARY KEY (source_id, fragment_sha256, position_json, revision),
    FOREIGN KEY (source_id, review_revision) REFERENCES knowledge_reviews(source_id, revision),
    CHECK ((revoked = 0 AND author IS NOT NULL AND label IS NOT NULL AND kind IS NOT NULL AND rights IS NOT NULL
      AND rights_evidence IS NOT NULL AND transcript_sha256 IS NOT NULL AND source_audio_sha256 IS NOT NULL
      AND audio_sha256 IS NOT NULL AND duration_ms IS NOT NULL AND bytes IS NOT NULL)
      OR (revoked = 1 AND author IS NULL AND label IS NULL AND kind IS NULL AND rights IS NULL AND rights_evidence IS NULL
      AND transcript_sha256 IS NULL AND source_audio_sha256 IS NULL AND audio_sha256 IS NULL AND duration_ms IS NULL AND bytes IS NULL))
  ) STRICT;
`;

function waveDuration(wave) {
  const pcm = wave?.length <= maximumWaveBytes ? readPcmWave(wave) : null;
  const milliseconds = pcm ? pcm.length * 1000 / (pcmSampleRate * pcmSampleWidth) : 0;
  return milliseconds > 0 && milliseconds <= maximumDurationMs ? Math.max(1, Math.round(milliseconds)) : null;
}

function audioEdition(input, bytes) {
  const { author, label, kind, rights, rightsEvidence, transcript, sourceAudioSha256 } = input;
  if (!bounded(author, 160) || !bounded(label, 200) || !bounded(rightsEvidence, 2000) ||
      !['recording', 'synthetic'].includes(kind) || !['author-owned', 'audio-permitted'].includes(rights) ||
      !validTranscript(transcript) || !isDigest(sourceAudioSha256)) return null;
  const durationMs = waveDuration(bytes);
  if (!durationMs) return null;
  return { author: author.trim(), label: label.trim(), kind, rights, rightsEvidence: rightsEvidence.trim(),
    transcriptSha256: digest(normalizeTranscript(transcript)), sourceAudioSha256, sha256: digest(bytes), durationMs };
}

function editionContent({ author, label, kind, rights, rightsEvidence, transcriptSha256, sourceAudioSha256, sha256, durationMs }) {
  return { author, label, kind, rights, rightsEvidence, transcriptSha256, sourceAudioSha256, sha256, durationMs };
}

function editionFingerprint({ sourceId, sourceSha256, reviewRevision, fragmentSha256, positionJson }, expectedRevision, edition) {
  return digest(JSON.stringify([sourceId, sourceSha256, reviewRevision, fragmentSha256, positionJson, expectedRevision, edition]));
}

export function openLibraryAudio(database, transaction, canonicalAnchor, verifiedLibrarySnapshot) {
  const fields = `source_id AS sourceId, source_sha256 AS sourceSha256, review_revision AS reviewRevision,
    fragment_sha256 AS fragmentSha256, position_json AS positionJson, revision, revoked, request_sha256 AS requestSha256,
    author, label, kind, rights, rights_evidence AS rightsEvidence, transcript_sha256 AS transcriptSha256,
    source_audio_sha256 AS sourceAudioSha256, audio_sha256 AS sha256, duration_ms AS durationMs, changed_at AS changedAt`;
  const byRequest = database.prepare(`SELECT revision, revoked, request_sha256 AS requestSha256
    FROM knowledge_fragment_audio_revisions WHERE request_id = ?`);
  const byAnchor = database.prepare(`SELECT ${fields} FROM knowledge_fragment_audio_revisions
    WHERE source_id = ? AND fragment_sha256 = ? AND position_json = ? ORDER BY revision DESC LIMIT 1`);
  const forSource = database.prepare(`SELECT ${fields} FROM knowledge_fragment_audio_revisions AS audio
    WHERE source_id = ? AND source_sha256 = ? AND review_revision = ? AND revoked = 0
      AND NOT EXISTS (SELECT 1 FROM knowledge_fragment_audio_revisions AS newer
        WHERE newer.source_id = audio.source_id AND newer.fragment_sha256 = audio.fragment_sha256
          AND newer.position_json = audio.position_json AND newer.revision > audio.revision)`);
  const bytesFor = database.prepare(`SELECT bytes FROM knowledge_fragment_audio_revisions
    WHERE source_id = ? AND fragment_sha256 = ? AND position_json = ? AND revision = ?`);
  const insert = database.prepare(`INSERT INTO knowledge_fragment_audio_revisions
    (source_id, source_sha256, review_revision, fragment_sha256, position_json, revision, request_id, request_sha256, revoked,
      author, label, kind, rights, rights_evidence, transcript_sha256, source_audio_sha256, audio_sha256, duration_ms, bytes, changed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);

  function resolve(anchor) {
    const snapshot = verifiedLibrarySnapshot(anchor.sourceId);
    const fragment = snapshot?.fragments.find(fragment =>
      fragment.sha256 === anchor.fragmentSha256 && JSON.stringify(fragment.position) === anchor.positionJson);
    return fragment ? { snapshot, fragment } : null;
  }

  function activeFor(row, snapshot) {
    return row && snapshot && !row.revoked && row.sourceSha256 === snapshot.sha256 &&
      row.reviewRevision === snapshot.reviewRevision &&
      editionFingerprint(row, row.revision - 1, editionContent(row)) === row.requestSha256;
  }

  function annotateFragments(snapshot, fragments) {
    const recordings = new Map();
    for (const row of forSource.all(snapshot.sourceId, snapshot.sha256, snapshot.reviewRevision)) {
      if (!activeFor(row, snapshot)) continue;
      const { revision, sha256, durationMs, label, author, kind } = row;
      recordings.set(row.fragmentSha256 + row.positionJson, { revision, sha256, durationMs, label, author, kind });
    }
    if (!recordings.size) return fragments;
    return fragments.map(fragment => {
      const audio = recordings.get(fragment.sha256 + JSON.stringify(fragment.position));
      return audio ? { ...fragment, audio } : fragment;
    });
  }

  function status(input) {
    const anchor = canonicalAnchor(input);
    if (!anchor) return { status: 'invalid' };
    return transaction(database, 'BEGIN', () => {
      const current = resolve(anchor);
      const row = byAnchor.get(anchor.sourceId, anchor.fragmentSha256, anchor.positionJson);
      if (!current && !row) return { status: 'unavailable' };
      return { status: 'ok', sourceSha256: current?.snapshot.sha256 ?? row.sourceSha256,
        reviewRevision: current?.snapshot.reviewRevision ?? null, revision: row?.revision ?? 0,
        active: Boolean(activeFor(row, current?.snapshot)), ...(row && !row.revoked ? { edition: editionContent(row) } : {}) };
    });
  }

  function change(input, bytes, revoked, now = new Date()) {
    const anchor = canonicalAnchor(input);
    const { sourceSha256, reviewRevision, expectedRevision, requestId } = input ?? {};
    if (!anchor || !isDigest(sourceSha256) || !revisionAtLeast(reviewRevision, 1) ||
        !revisionAtLeast(expectedRevision, 0) || expectedRevision === Number.MAX_SAFE_INTEGER ||
        !bounded(requestId, 128) || requestId.trim() !== requestId) {
      return { status: 'invalid' };
    }
    const edition = revoked ? null : audioEdition(input, bytes);
    if (!revoked && !edition) return { status: 'invalid' };
    const { sourceId, fragmentSha256, positionJson } = anchor;
    const requestSha256 = editionFingerprint({ ...anchor, sourceSha256, reviewRevision }, expectedRevision, edition);
    return transaction(database, 'BEGIN IMMEDIATE', () => {
      const replay = byRequest.get(requestId);
      if (replay) return replay.requestSha256 === requestSha256
        ? { status: 'ok', revision: replay.revision, revoked: Boolean(replay.revoked), unchanged: true } : { status: 'conflict' };
      const current = resolve(anchor);
      if (!current) return { status: 'unavailable' };
      if (current.snapshot.sha256 !== sourceSha256 || current.snapshot.reviewRevision !== reviewRevision) return { status: 'conflict' };
      if (edition && edition.transcriptSha256 !== digest(normalizeTranscript(current.fragment.text))) return { status: 'invalid' };
      const latest = byAnchor.get(sourceId, fragmentSha256, positionJson);
      if ((latest?.revision ?? 0) !== expectedRevision || revoked && (!latest || latest.revoked)) return { status: 'conflict' };
      const revision = expectedRevision + 1;
      insert.run(sourceId, sourceSha256, reviewRevision, fragmentSha256, positionJson, revision, requestId, requestSha256,
        Number(revoked), edition?.author ?? null, edition?.label ?? null, edition?.kind ?? null, edition?.rights ?? null,
        edition?.rightsEvidence ?? null, edition?.transcriptSha256 ?? null, edition?.sourceAudioSha256 ?? null,
        edition?.sha256 ?? null, edition?.durationMs ?? null, revoked ? null : bytes, now.toISOString());
      return { status: 'ok', revision, revoked, unchanged: false };
    });
  }

  function read(input) {
    const anchor = canonicalAnchor(input);
    const { reviewRevision, revision, sha256 } = input ?? {};
    if (!anchor || !revisionAtLeast(reviewRevision, 1) || !revisionAtLeast(revision, 1) || !isDigest(sha256)) return null;
    return transaction(database, 'BEGIN', () => {
      const current = resolve(anchor);
      if (!current || reviewRevision !== current.snapshot.reviewRevision) return null;
      const { sourceId, fragmentSha256, positionJson } = anchor;
      const row = byAnchor.get(sourceId, fragmentSha256, positionJson);
      if (!activeFor(row, current.snapshot) || row.revision !== revision || row.sha256 !== sha256 ||
          row.transcriptSha256 !== digest(normalizeTranscript(current.fragment.text))) return null;
      const stored = bytesFor.get(sourceId, fragmentSha256, positionJson, revision)?.bytes;
      if (!stored) return null;
      const bytes = Buffer.from(stored);
      return digest(bytes) === sha256 && waveDuration(bytes) === row.durationMs ? bytes : null;
    });
  }

  return { annotateFragments, status, read, publish: (input, bytes, now) => change(input, bytes, false, now),
    revoke: (input, now) => change(input, null, true, now) };
}
