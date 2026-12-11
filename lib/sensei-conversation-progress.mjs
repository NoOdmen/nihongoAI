import { createHash } from 'node:crypto';
import { freeOrderVersion } from './sensei-free-order.mjs';

const requestUuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const contentId = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;
const outcomes = new Set(['accepted', 'retry', 'review']);
const factOptions = {
  drink: new Set(['iced-tea', 'hot-tea', 'iced-coffee', 'hot-coffee']),
  quantity: new Set([1, 2]),
  service: new Set(['here', 'takeaway']),
  sugar: new Set(['with', 'without']),
};
const factKeys = Object.keys(factOptions);
const factColumns = 'order_drink AS drink, order_quantity AS quantity, order_service AS service, order_sugar AS sugar';
const isUuid = value => typeof value === 'string' && requestUuid.test(value);
const isContentId = value => typeof value === 'string' && value.length <= 120 && contentId.test(value);
const isDate = value => value instanceof Date && Number.isFinite(value.getTime());
const isAnswer = value => typeof value === 'string' && value.length <= 240 &&
  value.isWellFormed() && Boolean(value.trim()) && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(value);

function cursor({ id, status, stepIndex }) {
  return { id, status, stepIndex };
}

function receipt(session, { outcome, stepId, assisted }, facts) {
  return { session: cursor(session), feedback: { outcome, stepId, assisted: Boolean(assisted) },
    ...(facts === undefined ? {} : { facts }) };
}

function validPatch(patch) {
  if (patch === undefined) return {};
  if (!patch || (Object.getPrototypeOf(patch) !== Object.prototype && Object.getPrototypeOf(patch) !== null) ||
      Object.entries(patch).some(([name, value]) => !Object.hasOwn(factOptions, name) || !factOptions[name].has(value))) return null;
  return Object.fromEntries(factKeys.filter(name => Object.hasOwn(patch, name)).map(name => [name, patch[name]]));
}

function storedFacts(row) {
  return Object.fromEntries(factKeys.filter(name => row?.[name] != null).map(name => [name, row[name]]));
}

export function openSenseiConversationProgress(database) {
  const findCurrent = database.prepare(`
    SELECT id, status, step_index AS stepIndex, step_count AS stepCount, previous_id AS previousId, ${factColumns}
    FROM sensei_conversation_sessions WHERE content_version = ? ORDER BY sequence DESC LIMIT 1
  `);
  const findSessionId = database.prepare('SELECT 1 FROM sensei_conversation_sessions WHERE id = ?');
  const completedSessions = `
    SELECT id AS sessionId, completed_at AS completedAt, ${factColumns}
    FROM sensei_conversation_sessions WHERE content_version = ? AND status = 'completed'
  `;
  const findLatestCompleted = database.prepare(completedSessions + 'ORDER BY sequence DESC LIMIT 1');
  const findCompleted = database.prepare(completedSessions + 'AND id = ?');
  const insertSession = database.prepare(`
    INSERT INTO sensei_conversation_sessions (id, content_version, previous_id, status, step_index, started_at)
    VALUES (?, ?, ?, 'active', 0, ?)
  `);
  const findAttempt = database.prepare(`
    SELECT session_id AS sessionId, step_id AS stepId, step_index AS stepIndex, answer_sha256 AS answerHash,
      facts_patch_sha256 AS patchHash, assisted, outcome FROM sensei_conversation_attempts WHERE request_id = ?
  `);
  const findStepConflict = database.prepare(`
    SELECT 1 FROM sensei_conversation_attempts
    WHERE session_id = ? AND ((step_index = ? AND step_id <> ?) OR (step_id = ? AND step_index <> ?))
    LIMIT 1
  `);
  const insertAttempt = database.prepare(`
    INSERT INTO sensei_conversation_attempts
      (request_id, session_id, step_id, step_index, answer_sha256, assisted, outcome, created_at, facts_patch_sha256)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const updateSession = database.prepare(`
    UPDATE sensei_conversation_sessions SET status = ?, step_index = ?, step_count = ?, completed_at = ?,
      order_drink = coalesce(?, order_drink), order_quantity = coalesce(?, order_quantity),
      order_service = coalesce(?, order_service), order_sugar = coalesce(?, order_sugar)
    WHERE id = ?
  `);
  const exportSessions = database.prepare(`
    SELECT id, content_version AS version, previous_id AS previousId, status, step_index AS stepIndex,
      step_count AS stepCount, started_at AS startedAt, completed_at AS completedAt, ${factColumns}
    FROM sensei_conversation_sessions ORDER BY sequence
  `);
  const exportAttempts = database.prepare(`
    SELECT sequence, request_id AS id, session_id AS sessionId, step_id AS stepId, step_index AS stepIndex,
      assisted, outcome, created_at AS createdAt
    FROM sensei_conversation_attempts ORDER BY sequence
  `);
  const reportAttempts = database.prepare(`
    SELECT step_id AS stepId, outcome, assisted
    FROM sensei_conversation_attempts WHERE session_id = ? ORDER BY sequence
  `);
  const reportPractice = database.prepare(`
    SELECT item_id AS itemId, count(*) AS attempts, max(correct) AS passed
    FROM sensei_conversation_practice_attempts WHERE session_id = ?
    GROUP BY item_id ORDER BY min(sequence)
  `);
  const findPracticeRequest = database.prepare(`
    SELECT session_id AS sessionId, item_id AS itemId, option_sha256 AS optionHash, correct
    FROM sensei_conversation_practice_attempts WHERE request_id = ?
  `);
  const findPracticeProgress = database.prepare(`
    SELECT count(*) AS attempts, max(correct) AS passed
    FROM sensei_conversation_practice_attempts WHERE session_id = ? AND item_id = ?
  `);
  const insertPracticeAttempt = database.prepare(`
    INSERT INTO sensei_conversation_practice_attempts (request_id, session_id, item_id, option_sha256, correct, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  const exportPractice = database.prepare(`
    SELECT sequence, request_id AS id, session_id AS sessionId, item_id AS itemId, correct, created_at AS createdAt
    FROM sensei_conversation_practice_attempts ORDER BY sequence
  `);

  function transaction(operation, begin = 'BEGIN IMMEDIATE') {
    database.exec(begin);
    try {
      const result = operation();
      database.exec('COMMIT');
      return result;
    } finally {
      if (database.isTransaction) database.exec('ROLLBACK');
    }
  }

  function current(version) {
    const session = isContentId(version) ? findCurrent.get(version) : null;
    return session ? cursor(session) : null;
  }

  function snapshot(version) {
    const session = isContentId(version) ? findCurrent.get(version) : null;
    return { session: session ? cursor(session) : null, facts: storedFacts(session) };
  }

  function report(version, sessionId) {
    if (!isContentId(version) || (sessionId !== undefined && !isUuid(sessionId))) return null;
    return transaction(() => {
      const session = sessionId === undefined ? findLatestCompleted.get(version) : findCompleted.get(version, sessionId);
      if (!session) return null;
      return {
        sessionId: session.sessionId,
        completedAt: session.completedAt,
        facts: storedFacts(session),
        attempts: reportAttempts.all(session.sessionId).map(row => ({ ...row, assisted: Boolean(row.assisted) })),
        practice: reportPractice.all(session.sessionId).map(row => ({ ...row, passed: Boolean(row.passed) })),
      };
    }, 'BEGIN');
  }

  function start(input, now = new Date()) {
    const { version, requestId, previousId } = input ?? {};
    if (!isContentId(version) || !isUuid(requestId) ||
        (previousId !== null && !isUuid(previousId)) || !isDate(now)) return null;

    return transaction(() => {
      const latest = findCurrent.get(version);
      if (latest?.id === requestId) return latest.previousId === previousId ? cursor(latest) : null;
      if (latest?.status === 'active' || (latest?.id ?? null) !== previousId ||
          findSessionId.get(requestId) || findAttempt.get(requestId) || findPracticeRequest.get(requestId)) return null;
      insertSession.run(requestId, version, previousId, now.toISOString());
      return { id: requestId, status: 'active', stepIndex: 0 };
    });
  }

  function submit(input, now = new Date()) {
    const { version, sessionId, stepId, stepIndex, stepCount, requestId, answer, assisted, result } = input ?? {};
    if (!isContentId(version) || !isUuid(sessionId) || !isContentId(stepId) || !isUuid(requestId) ||
        !Number.isSafeInteger(stepIndex) || stepIndex < 0 ||
        !Number.isSafeInteger(stepCount) || stepCount <= stepIndex ||
        !isAnswer(answer) || typeof assisted !== 'boolean' || !outcomes.has(result) || !isDate(now)) return null;

    const patch = validPatch(input.facts);
    if (!patch) return null;
    const hasFacts = Object.keys(patch).length > 0;
    if (hasFacts && (result !== 'accepted' || version !== freeOrderVersion)) return null;
    const patchHash = hasFacts ? createHash('sha256').update(JSON.stringify(patch)).digest('hex') : null;
    const answerHash = createHash('sha256').update(answer).digest('hex');
    return transaction(() => {
      const latest = findCurrent.get(version);
      if (latest?.id !== sessionId || (latest.stepCount !== null && latest.stepCount !== stepCount)) return null;
      const selected = version === freeOrderVersion ? storedFacts(latest) : undefined;

      const attempt = findAttempt.get(requestId);
      if (attempt) {
        return attempt.sessionId === sessionId && attempt.stepId === stepId && attempt.stepIndex === stepIndex &&
          attempt.answerHash === answerHash && attempt.patchHash === patchHash &&
          attempt.assisted === Number(assisted) && attempt.outcome === result
          ? receipt(latest, attempt, selected) : null;
      }

      if (latest.status !== 'active' || latest.stepIndex !== stepIndex || findSessionId.get(requestId) ||
          findPracticeRequest.get(requestId) ||
          findStepConflict.get(sessionId, stepIndex, stepId, stepId, stepIndex)) return null;

      const createdAt = now.toISOString();
      const nextIndex = result === 'accepted' ? stepIndex + 1 : stepIndex;
      const completed = nextIndex === stepCount;
      const status = completed ? 'completed' : 'active';
      insertAttempt.run(requestId, sessionId, stepId, stepIndex, answerHash, Number(assisted), result, createdAt, patchHash);
      updateSession.run(status, nextIndex, stepCount, completed ? createdAt : null,
        ...factKeys.map(key => patch[key] ?? null), sessionId);
      return receipt({ id: sessionId, status, stepIndex: nextIndex }, { outcome: result, stepId, assisted },
        selected === undefined ? undefined : { ...selected, ...patch });
    });
  }

  function submitPractice(input, now = new Date()) {
    const { version, sessionId, requestId, itemId, optionId, correct } = input ?? {};
    if (!isContentId(version) || !isUuid(sessionId) || !isUuid(requestId) ||
        !isContentId(itemId) || !isContentId(optionId) || typeof correct !== 'boolean' || !isDate(now)) return null;
    const optionHash = createHash('sha256').update(optionId).digest('hex');
    return transaction(() => {
      if (!findCompleted.get(version, sessionId)) return null;
      const previous = findPracticeRequest.get(requestId);
      const progress = findPracticeProgress.get(sessionId, itemId);
      if (previous) {
        return previous.sessionId === sessionId && previous.itemId === itemId &&
          previous.optionHash === optionHash && previous.correct === Number(correct)
          ? { itemId, correct, attempts: progress.attempts, passed: Boolean(progress.passed) } : null;
      }

      if (progress.passed || findSessionId.get(requestId) || findAttempt.get(requestId)) return null;
      insertPracticeAttempt.run(requestId, sessionId, itemId, optionHash, Number(correct), now.toISOString());
      return { itemId, correct, attempts: progress.attempts + 1, passed: correct };
    });
  }

  function exportHistory() {
    const sessions = exportSessions.all().map(({ drink, quantity, service, sugar, ...session }) => {
      const selected = storedFacts({ drink, quantity, service, sugar });
      return Object.keys(selected).length > 0 ? { ...session, facts: selected } : session;
    });
    if (!sessions.length) return null;
    const practiceAttempts = exportPractice.all().map(row => ({ ...row, correct: Boolean(row.correct) }));
    return {
      sessions,
      attempts: exportAttempts.all().map(row => ({ ...row, assisted: Boolean(row.assisted) })),
      ...(practiceAttempts.length ? { practiceAttempts } : {}),
    };
  }

  return { current, snapshot, report, start, submit, submitPractice, exportHistory };
}
