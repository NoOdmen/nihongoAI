import { createHash } from 'node:crypto';

const contentId = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;
const requestUuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const isContentId = value => typeof value === 'string' && value.length <= 120 && contentId.test(value);
const isAnswer = value => typeof value === 'string' && value.length <= 240 &&
  value.isWellFormed() && Boolean(value.trim()) && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(value);
const answerResult = 'CASE WHEN needs_review = 1 THEN NULL ELSE correct END AS correct';
const resultValue = value => value === null ? null : Boolean(value);
const criteriaStatuses = new Set(['matched', 'different', 'review']);

function validCriteria(criteria, correct) {
  if (!Array.isArray(criteria) || criteria.length < 2 || criteria.length > 3 ||
      !Array.from(criteria).every(status => criteriaStatuses.has(status))) return false;
  if (correct === true) return criteria.every(status => status === 'matched');
  if (correct === false) return criteria.includes('different') && !criteria.includes('review');
  return true;
}

function publicResult({ correct, criteriaJson, createdAt, ...metadata }) {
  return { ...metadata, correct: resultValue(correct),
    ...(criteriaJson === null ? {} : { criteria: JSON.parse(criteriaJson) }), createdAt };
}

export function openSenseiCafeProgress(database, answerAssessments) {
  const readProfile = database.prepare('SELECT id FROM profile_metadata WHERE singleton = 1');
  const searchRequest = database.prepare(`
    SELECT scene_id AS sceneId, content_version AS contentVersion, answer_sha256 AS answerHash,
      ${answerResult}, criteria_json AS criteriaJson, created_at AS createdAt
    FROM sensei_cafe_attempts WHERE request_id = ?
  `);
  const insert = database.prepare(`
    INSERT INTO sensei_cafe_attempts (request_id, scene_id, content_version, answer_sha256,
      correct, needs_review, criteria_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const count = database.prepare('SELECT count(*) AS attempts FROM sensei_cafe_attempts WHERE scene_id = ? AND content_version = ?');
  const revision = (sceneId, version) => count.get(sceneId, version).attempts;
  const searchLatest = database.prepare(`
    SELECT ${answerResult}, request_id AS requestId, criteria_json AS criteriaJson, created_at AS createdAt FROM sensei_cafe_attempts
    WHERE scene_id = ? AND content_version = ? ORDER BY sequence DESC LIMIT 1
  `);
  const history = database.prepare(`
    SELECT sequence, request_id AS id, scene_id AS sceneId, content_version AS contentVersion,
      ${answerResult}, criteria_json AS criteriaJson, created_at AS createdAt
    FROM sensei_cafe_attempts ORDER BY sequence
  `);
  const firstAttempts = database.prepare(`
    SELECT attempt.sequence, scene_id AS sceneId, content_version AS contentVersion, ${answerResult}
    FROM sensei_cafe_attempts AS attempt
    JOIN (
      SELECT min(sequence) AS sequence
      FROM sensei_cafe_attempts
      WHERE content_version IN (SELECT value FROM json_each(?))
      GROUP BY scene_id, content_version
    ) AS first_attempt ON attempt.sequence = first_attempt.sequence
    ORDER BY attempt.sequence
  `);

  function record(input, now = new Date()) {
    const { profileId, requestId, sceneId, contentVersion, answer, correct, criteria, assessment } = input ?? {};
    if (typeof requestId !== 'string' || !requestUuid.test(requestId) ||
        !isContentId(sceneId) || !isContentId(contentVersion) || !isAnswer(answer) ||
        (correct !== null && typeof correct !== 'boolean') ||
        (criteria !== undefined && !validCriteria(criteria, correct)) ||
        !(now instanceof Date) || !Number.isFinite(now.getTime())) return null;
    const answerHash = createHash('sha256').update(answer).digest('hex');
    const criteriaJson = criteria === undefined ? null : JSON.stringify(criteria);
    const createdAt = now.toISOString();

    database.exec('BEGIN IMMEDIATE');
    try {
      if (profileId !== undefined && readProfile.get()?.id !== profileId) return null;
      const previous = searchRequest.get(requestId);
      const evaluated = { requestId, mode: 'dictation', exerciseId: sceneId, version: contentVersion, assessment };
      if (previous) {
        return previous.sceneId === sceneId && previous.contentVersion === contentVersion &&
          previous.answerHash === answerHash && resultValue(previous.correct) === correct && previous.criteriaJson === criteriaJson
          ? withAssessment(publicResult({ correct, criteriaJson, createdAt: previous.createdAt }), requestId) : null;
      }

      if (input.attemptRevision !== undefined && input.attemptRevision !== revision(sceneId, contentVersion)) return null;
      if (answerAssessments && !answerAssessments.record(evaluated, now)) return null;
      insert.run(requestId, sceneId, contentVersion, answerHash, Number(correct), Number(correct === null), criteriaJson, createdAt);
      database.exec('COMMIT');
      return withAssessment(publicResult({ correct, criteriaJson, createdAt }), requestId);
    } finally {
      if (database.isTransaction) database.exec('ROLLBACK');
    }
  }

  function latest(sceneId, contentVersion) {
    if (!isContentId(sceneId) || !isContentId(contentVersion)) return null;
    const row = searchLatest.get(sceneId, contentVersion);
    if (!row) return null;
    const { requestId, ...data } = row;
    return withAssessment(publicResult(data), requestId);
  }

  function withAssessment(result, requestId) {
    const assessment = answerAssessments?.get(requestId);
    return assessment ? { ...result, assessment } : result;
  }

  function exportHistory() {
    const attempts = history.all().map(publicResult);
    return attempts.length ? { attempts } : null;
  }

  function listeningEvidence(versions) {
    if (!Array.isArray(versions) || !versions.length || !versions.every(isContentId)) return [];
    return firstAttempts.all(JSON.stringify(versions)).map(row => ({ ...row, correct: resultValue(row.correct) }));
  }

  return { record, latest, revision, exportHistory, listeningEvidence };
}
