import { senseiRepairVersion } from './sensei-repair.mjs';

const exercisePrefix = 'sensei-repair-';
const delayMs = 72 * 60 * 60 * 1000;
const requestUuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const isDate = value => value instanceof Date && Number.isFinite(value.getTime());
const isAnswer = value => typeof value === 'string' && value.length <= 240 && value.isWellFormed() &&
  Boolean(value.trim()) && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(value);

export function openSenseiRepairProgress(database, courseVersion, lessonIds) {
  const findCycle = database.prepare(`
    WITH local_history AS (
      SELECT sequence, request_id, mode, correct, created_at, lag(correct) OVER (ORDER BY sequence) AS prior_correct
      FROM attempts
      WHERE exercise_id = $exerciseId AND content_version = $courseVersion AND mode IN ('lesson', 'review')
        AND (scope_id IS NULL OR scope_id = $lessonId)
    ), corrections AS (
      SELECT sequence, request_id, created_at FROM local_history
      WHERE mode = 'review' AND correct = 1 AND prior_correct = 0
    ), last_pass AS (
      SELECT corrections.request_id, corrections.created_at, transfer.created_at AS passed_at
      FROM corrections JOIN transfer_attempts AS transfer
        ON transfer.exercise_id = $prefix || corrections.request_id
      WHERE transfer.content_version = $repairVersion AND transfer.lesson_id = $lessonId AND transfer.correct = 1
      ORDER BY transfer.created_at DESC, transfer.sequence DESC LIMIT 1
    ), pending AS (
      SELECT request_id, created_at FROM corrections
      WHERE NOT EXISTS (SELECT 1 FROM last_pass WHERE passed_at >= corrections.created_at)
      ORDER BY sequence LIMIT 1
    )
    SELECT request_id AS correctionId, created_at AS correctedAt, 0 AS passed FROM pending
    UNION ALL
    SELECT request_id, created_at, 1 FROM last_pass WHERE NOT EXISTS (SELECT 1 FROM pending)
  `);
  const findCorrection = database.prepare(`
    SELECT 1 FROM attempts WHERE request_id = ? AND exercise_id = ? AND content_version = ?
      AND mode = 'review' AND correct = 1 AND (scope_id IS NULL OR scope_id = ?)
  `);
  const findReceipt = database.prepare(`SELECT lesson_id AS lessonId, exercise_id AS exerciseId,
    content_version AS version, answer, correct FROM transfer_attempts WHERE request_id = ?`);
  const insertAttempt = database.prepare(`
    INSERT INTO transfer_attempts (request_id, lesson_id, exercise_id, content_version, answer, correct, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  function transaction(operation, begin) {
    database.exec(begin);
    try {
      const result = operation();
      database.exec('COMMIT');
      return result;
    } finally {
      if (database.isTransaction) database.exec('ROLLBACK');
    }
  }

  function pendingCheck(originalExerciseId, lessonId, now) {
    const prefix = `${exercisePrefix}${originalExerciseId}-`;
    const cycle = findCycle.get({ exerciseId: originalExerciseId, courseVersion, lessonId,
      prefix, repairVersion: senseiRepairVersion });
    if (!cycle) return null;
    const dueAt = new Date(Date.parse(cycle.correctedAt) + delayMs);
    if (!isDate(dueAt)) return null;
    return { originalExerciseId, exerciseId: prefix + cycle.correctionId,
      status: cycle.passed ? 'complete' : now < dueAt ? 'waiting' : 'due', dueAt: dueAt.toISOString() };
  }

  function schedule(exerciseIds, now = new Date()) {
    if (!Array.isArray(exerciseIds) || !isDate(now)) return [];
    const read = () => [...new Set(exerciseIds)].filter(id => lessonIds.has(id))
      .map(id => pendingCheck(id, lessonIds.get(id), now)).filter(Boolean);
    return database.isTransaction ? read() : transaction(read, 'BEGIN');
  }

  const count = database.prepare('SELECT count(*) AS attempts FROM transfer_attempts WHERE content_version = ? AND exercise_id = ?');
  const revision = exerciseId => count.get(senseiRepairVersion, exerciseId).attempts;

  function submit(input, now = new Date()) {
    const { originalExerciseId, exerciseId, requestId, answer, correct } = input ?? {};
    const lessonId = lessonIds.get(originalExerciseId);
    if (!lessonId || typeof exerciseId !== 'string' || typeof requestId !== 'string' || !requestUuid.test(requestId) ||
        !isAnswer(answer) || typeof correct !== 'boolean' || !isDate(now)) return false;
    const prefix = `${exercisePrefix}${originalExerciseId}-`;
    if (!exerciseId.startsWith(prefix) || exerciseId.length === prefix.length) return false;
    const correctionId = exerciseId.slice(prefix.length);

    return transaction(() => {
      const receipt = findReceipt.get(requestId);
      if (receipt) {
        return receipt.version === senseiRepairVersion && receipt.lessonId === lessonId && receipt.exerciseId === exerciseId &&
          receipt.answer === answer && receipt.correct === Number(correct) &&
          Boolean(findCorrection.get(correctionId, originalExerciseId, courseVersion, lessonId));
      }
      if (input.attemptRevision !== undefined && input.attemptRevision !== revision(exerciseId)) return false;
      const current = pendingCheck(originalExerciseId, lessonId, now);
      if (current?.exerciseId !== exerciseId || current.status !== 'due') return false;
      insertAttempt.run(requestId, lessonId, exerciseId, senseiRepairVersion, answer, Number(correct), now.toISOString());
      return true;
    }, 'BEGIN IMMEDIATE');
  }

  return { schedule, revision, submit };
}
