import { createHash } from 'node:crypto';
import { isActiveAnswerMs } from './study-activity.mjs';

const delayMs = 72 * 60 * 60 * 1000;
const contentId = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;
const requestUuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const isContentId = value => typeof value === 'string' && value.length <= 120 && contentId.test(value);
const isTime = value => value instanceof Date && Number.isFinite(value.getTime());
const isAnswer = value => typeof value === 'string' && value.length <= 240 &&
  value.isWellFormed() && Boolean(value.trim()) && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(value);
const validCheck = check => isContentId(check?.topicId) && isContentId(check.exercise?.id) &&
  isContentId(check.version) && Array.isArray(check.requiredBlocks) && check.requiredBlocks.length > 0 &&
  check.requiredBlocks.every(block => isContentId(block?.id) && isContentId(block.version));

export function openRecoveryTransferProgress(database) {
  const firstCorrect = database.prepare(`
    SELECT created_at AS createdAt FROM recovery_practice_attempts
    WHERE block_id = ? AND content_version = ? AND status = 'correct' ORDER BY sequence LIMIT 1
  `);
  const latest = database.prepare(`
    SELECT status, created_at AS createdAt FROM recovery_transfer_attempts
    WHERE topic_id = ? AND exercise_id = ? AND content_version = ? ORDER BY sequence DESC LIMIT 1
  `);
  const searchReview = database.prepare(`
    SELECT review_answer AS answer, created_at AS createdAt FROM recovery_transfer_attempts
    WHERE topic_id = ? AND exercise_id = ? AND content_version = ? AND status = 'review'
    ORDER BY sequence DESC LIMIT 1
  `);
  const findRequest = database.prepare(`
    SELECT topic_id AS topicId, exercise_id AS exerciseId, content_version AS version,
      answer_sha256 AS answerHash, status, created_at AS createdAt
    FROM recovery_transfer_attempts WHERE request_id = ?
  `);
  const insert = database.prepare(`
    INSERT INTO recovery_transfer_attempts
      (request_id, topic_id, exercise_id, content_version, answer_sha256, status, review_answer, created_at, prompt_sha256)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertAnswerTime = database.prepare('INSERT INTO recovery_transfer_answer_times (request_id, active_ms) VALUES (?, ?)');
  const history = database.prepare(`
    SELECT sequence, request_id AS id, topic_id AS topicId, exercise_id AS exerciseId,
      content_version AS version, status, created_at AS createdAt, active_ms AS activeAnswerMs, prompt_sha256 AS promptSha256
    FROM recovery_transfer_attempts LEFT JOIN recovery_transfer_answer_times USING (request_id)
    ORDER BY sequence
  `);

  function status(check, now = new Date()) {
    const locked = { status: 'locked', dueAt: null };
    if (!validCheck(check) || !isTime(now)) return locked;
    let lastFirstCorrect = -Infinity;
    for (const { id, version } of check.requiredBlocks) {
      const completed = firstCorrect.get(id, version);
      if (!completed) return locked;
      lastFirstCorrect = Math.max(lastFirstCorrect, Date.parse(completed.createdAt));
    }
    const due = new Date(lastFirstCorrect + delayMs);
    if (!isTime(due)) return locked;
    const dueAt = due.toISOString();
    const row = latest.get(check.topicId, check.exercise.id, check.version);
    if (row?.status === 'independent') return { status: 'complete', dueAt, result: { ...row } };
    if (now < due) return { status: 'waiting', dueAt };
    return { status: 'due', dueAt, ...(row ? { result: { ...row } } : {}) };
  }

  function schedule(checks, now = new Date()) {
    return Array.from(checks, check => status(check, now));
  }

  function latestReview(check) {
    if (!validCheck(check)) return null;
    const row = searchReview.get(check.topicId, check.exercise.id, check.version);
    return row ? { ...row } : null;
  }

  const count = database.prepare(`
    SELECT count(*) AS attempts FROM recovery_transfer_attempts
    WHERE topic_id = ? AND exercise_id = ? AND content_version = ?
  `);
  const revision = check => count.get(check.topicId, check.exercise.id, check.version).attempts;

  function record(check, request, now = new Date()) {
    const { requestId, answer, status: outcome, activeAnswerMs } = request ?? {};
    if (!validCheck(check) || !isTime(now) || typeof requestId !== 'string' || !requestUuid.test(requestId) ||
        !isAnswer(answer) || (outcome !== 'independent' && outcome !== 'review')) return null;
    const { topicId, exercise: { id: exerciseId, prompt }, version } = check;
    const answerHash = createHash('sha256').update(answer).digest('hex');
    const createdAt = now.toISOString();

    database.exec('BEGIN IMMEDIATE');
    try {
      const previous = findRequest.get(requestId);
      if (previous) {
        return previous.topicId === topicId && previous.exerciseId === exerciseId && previous.version === version &&
          previous.answerHash === answerHash && previous.status === outcome
          ? { status: outcome, createdAt: previous.createdAt } : null;
      }
      if (activeAnswerMs !== undefined && !isActiveAnswerMs(activeAnswerMs)) return null;
      if (request.attemptRevision !== undefined && request.attemptRevision !== revision(check)) return null;
      if (status(check, now).status !== 'due') return null;
      if (typeof prompt !== 'string' || !prompt.isWellFormed() || !prompt.trim()) return null;
      const promptSha256 = createHash('sha256').update(prompt, 'utf8').digest('hex');
      insert.run(requestId, topicId, exerciseId, version, answerHash, outcome, outcome === 'review' ? answer : null,
        createdAt, promptSha256);
      if (activeAnswerMs !== undefined) insertAnswerTime.run(requestId, activeAnswerMs);
      database.exec('COMMIT');
      return { status: outcome, createdAt };
    } finally {
      if (database.isTransaction) database.exec('ROLLBACK');
    }
  }

  function exportHistory() {
    const attempts = history.all().map(({ activeAnswerMs, promptSha256, ...row }) => ({
      ...row, ...(activeAnswerMs === null ? {} : { activeAnswerMs }),
      ...(promptSha256 === null ? { promptEvidence: 'legacy' } : { promptSha256 }),
    }));
    return attempts.length ? { attempts } : null;
  }

  return { status, schedule, latestReview, revision, record, exportHistory };
}
