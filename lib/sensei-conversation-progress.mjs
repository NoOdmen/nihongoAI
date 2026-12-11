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

  function write(operation) {
    database.exec('BEGIN IMMEDIATE');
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

  function start(input, now = new Date()) {
    const { version, requestId, previousId } = input ?? {};
    if (!isContentId(version) || !isUuid(requestId) ||
        (previousId !== null && !isUuid(previousId)) || !isDate(now)) return null;

    return write(() => {
      const latest = findCurrent.get(version);
      if (latest?.id === requestId) return latest.previousId === previousId ? cursor(latest) : null;
      if (latest?.status === 'active' || (latest?.id ?? null) !== previousId ||
          findSessionId.get(requestId) || findAttempt.get(requestId)) return null;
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
    return write(() => {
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

  function exportHistory() {
    const sessions = exportSessions.all().map(({ drink, quantity, service, sugar, ...session }) => {
      const selected = storedFacts({ drink, quantity, service, sugar });
      return Object.keys(selected).length > 0 ? { ...session, facts: selected } : session;
    });
    return sessions.length ? {
      sessions,
      attempts: exportAttempts.all().map(row => ({ ...row, assisted: Boolean(row.assisted) })),
    } : null;
  }

  return { current, snapshot, start, submit, exportHistory };
}
