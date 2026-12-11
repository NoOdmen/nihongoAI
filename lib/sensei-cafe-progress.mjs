import { createHash } from 'node:crypto';

const contentId = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;
const requestUuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const isContentId = value => typeof value === 'string' && value.length <= 120 && contentId.test(value);
const isAnswer = value => typeof value === 'string' && value.length <= 240 &&
  value.isWellFormed() && Boolean(value.trim()) && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(value);
const answerResult = 'CASE WHEN needs_review = 1 THEN NULL ELSE correct END AS correct';
const resultValue = value => value === null ? null : Boolean(value);

export function openSenseiCafeProgress(database) {
  const searchRequest = database.prepare(`
    SELECT scene_id AS sceneId, content_version AS contentVersion, answer_sha256 AS answerHash,
      ${answerResult}, created_at AS createdAt
    FROM sensei_cafe_attempts WHERE request_id = ?
  `);
  const insert = database.prepare(`
    INSERT INTO sensei_cafe_attempts (request_id, scene_id, content_version, answer_sha256, correct, needs_review, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const searchLatest = database.prepare(`
    SELECT ${answerResult}, created_at AS createdAt FROM sensei_cafe_attempts
    WHERE scene_id = ? AND content_version = ? ORDER BY sequence DESC LIMIT 1
  `);
  const history = database.prepare(`
    SELECT sequence, request_id AS id, scene_id AS sceneId, content_version AS contentVersion,
      ${answerResult}, created_at AS createdAt
    FROM sensei_cafe_attempts ORDER BY sequence
  `);

  function record(input, now = new Date()) {
    const { requestId, sceneId, contentVersion, answer, correct } = input ?? {};
    if (typeof requestId !== 'string' || !requestUuid.test(requestId) ||
        !isContentId(sceneId) || !isContentId(contentVersion) || !isAnswer(answer) ||
        (correct !== null && typeof correct !== 'boolean') ||
        !(now instanceof Date) || !Number.isFinite(now.getTime())) return null;
    const answerHash = createHash('sha256').update(answer).digest('hex');
    const createdAt = now.toISOString();

    database.exec('BEGIN IMMEDIATE');
    try {
      const previous = searchRequest.get(requestId);
      if (previous) {
        return previous.sceneId === sceneId && previous.contentVersion === contentVersion &&
          previous.answerHash === answerHash && resultValue(previous.correct) === correct
          ? { correct, createdAt: previous.createdAt } : null;
      }

      insert.run(requestId, sceneId, contentVersion, answerHash, Number(correct), Number(correct === null), createdAt);
      database.exec('COMMIT');
      return { correct, createdAt };
    } finally {
      if (database.isTransaction) database.exec('ROLLBACK');
    }
  }

  function latest(sceneId, contentVersion) {
    if (!isContentId(sceneId) || !isContentId(contentVersion)) return null;
    const row = searchLatest.get(sceneId, contentVersion);
    return row ? { correct: resultValue(row.correct), createdAt: row.createdAt } : null;
  }

  function exportHistory() {
    const attempts = history.all().map(row => ({ ...row, correct: resultValue(row.correct) }));
    return attempts.length ? { attempts } : null;
  }

  return { record, latest, exportHistory };
}
