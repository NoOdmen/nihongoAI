import { createHash } from 'node:crypto';
import { isSenseiAssessmentVersion } from './sensei-assessment.mjs';
import { senseiTransferItems } from './sensei-conversation-transfer.mjs';
import { freeOrderVersion } from './sensei-free-order.mjs';
import { meetingVersion } from './sensei-meeting.mjs';

const requestUuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const contentId = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;
const outcomes = new Set(['accepted', 'retry', 'review']);
const assessmentStepCount = 3;
const transferPrefix = 'sensei-transfer-';
const transferDelayMs = 72 * 60 * 60 * 1000;
const transferItems = new Map(senseiTransferItems.map(({ itemId, stepId, versions }) =>
  [itemId, { stepId, versionsJson: JSON.stringify(versions) }]));
const factOptionsByVersion = new Map([
  [freeOrderVersion, {
    drink: new Set(['iced-tea', 'hot-tea', 'iced-coffee', 'hot-coffee']),
    quantity: new Set([1, 2]),
    service: new Set(['here', 'takeaway']),
    sugar: new Set(['with', 'without']),
  }],
  [meetingVersion, {
    meetingPlace: new Set(['station-front', 'east-exit']),
    meetingTime: new Set([3, 4, 5]),
    meetingConfirmed: new Set(['confirmed']),
  }],
]);
const factKeys = [...factOptionsByVersion.values()].flatMap(options => Object.keys(options));
const factColumns = `order_drink AS drink, order_quantity AS quantity, order_service AS service, order_sugar AS sugar,
  meeting_place AS meetingPlace, meeting_time AS meetingTime, meeting_confirmed AS meetingConfirmed`;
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

function validPatch(patch, options = {}) {
  if (patch === undefined) return {};
  if (!patch || (Object.getPrototypeOf(patch) !== Object.prototype && Object.getPrototypeOf(patch) !== null) ||
      Object.entries(patch).some(([name, value]) => !Object.hasOwn(options, name) || !options[name].has(value))) return null;
  return Object.fromEntries(Object.keys(options).filter(name => Object.hasOwn(patch, name)).map(name => [name, patch[name]]));
}

function storedFacts(row, version) {
  const keys = Object.keys(factOptionsByVersion.get(version) ?? {});
  return Object.fromEntries(keys.filter(name => row?.[name] != null).map(name => [name, row[name]]));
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
      facts_patch_sha256 AS patchHash, assisted, coalesce(requested_assisted, assisted) AS requestedAssisted, outcome
    FROM sensei_conversation_attempts WHERE request_id = ?
  `);
  const countStepAttempts = database.prepare(`
    SELECT count(*) AS total FROM sensei_conversation_attempts WHERE session_id = ? AND step_id = ?
  `);
  const attemptRevision = (sessionId, stepId) => countStepAttempts.get(sessionId, stepId).total;
  const findAttemptStepConflict = database.prepare(`
    SELECT 1 FROM sensei_conversation_attempts
    WHERE session_id = ? AND ((step_index = ? AND step_id <> ?) OR (step_id = ? AND step_index <> ?))
    LIMIT 1
  `);
  const findHintStepConflict = database.prepare(`
    SELECT 1 FROM sensei_conversation_hints
    WHERE session_id = ? AND ((step_index = ? AND step_id <> ?) OR (step_id = ? AND step_index <> ?))
    LIMIT 1
  `);
  const findHintLevel = database.prepare(`
    SELECT coalesce(max(hint.level), 0) AS level FROM sensei_conversation_hints AS hint
      JOIN sensei_conversation_sessions AS session ON session.id = hint.session_id
    WHERE hint.session_id = ? AND hint.step_id = ? AND session.status = 'active'
      AND hint.step_index = session.step_index
  `);
  const insertHint = database.prepare(`
    INSERT INTO sensei_conversation_hints (session_id, step_id, step_index, level, created_at)
    VALUES (?, ?, ?, ?, ?)
  `);
  const insertAttempt = database.prepare(`
    INSERT INTO sensei_conversation_attempts
      (request_id, session_id, step_id, step_index, answer_sha256, assisted, outcome, created_at, facts_patch_sha256,
        requested_assisted)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const updateSession = database.prepare(`
    UPDATE sensei_conversation_sessions SET status = ?, step_index = ?, step_count = ?, completed_at = ?,
      order_drink = coalesce(?, order_drink), order_quantity = coalesce(?, order_quantity),
      order_service = coalesce(?, order_service), order_sugar = coalesce(?, order_sugar),
      meeting_place = coalesce(?, meeting_place), meeting_time = coalesce(?, meeting_time),
      meeting_confirmed = coalesce(?, meeting_confirmed)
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
  const exportHints = database.prepare(`
    SELECT sequence, session_id AS sessionId, step_id AS stepId, step_index AS stepIndex, level, created_at AS createdAt
    FROM sensei_conversation_hints ORDER BY sequence
  `);
  const reportAttempts = database.prepare(`
    SELECT step_id AS stepId, outcome, assisted
    FROM sensei_conversation_attempts WHERE session_id = ? ORDER BY sequence
  `);
  const reportPractice = database.prepare(`
    SELECT item_id AS itemId, count(*) AS attempts, max(correct) AS passed
    FROM sensei_conversation_practice_attempts WHERE session_id = ?
      AND item_id NOT LIKE '${transferPrefix}%'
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
  const findNextDifficulty = database.prepare(`
    SELECT session.id AS sessionId, session.completed_at AS completedAt
    FROM sensei_conversation_sessions AS session
    WHERE session.content_version IN (SELECT value FROM json_each(?)) AND session.status = 'completed'
      AND (? IS NULL OR session.completed_at > ?)
      AND EXISTS (
        SELECT 1 FROM sensei_conversation_attempts AS attempt
        WHERE attempt.session_id = session.id AND attempt.step_id = ?
          AND (attempt.outcome = 'retry' OR (attempt.outcome = 'accepted' AND attempt.assisted = 1))
      )
    ORDER BY session.completed_at, session.sequence LIMIT 1
  `);
  const findLastTransfer = database.prepare(`
    SELECT practice.session_id AS sessionId, practice.created_at AS passedAt, session.completed_at AS completedAt
    FROM sensei_conversation_practice_attempts AS practice
      JOIN sensei_conversation_sessions AS session ON session.id = practice.session_id
    WHERE practice.item_id = ? AND practice.correct = 1
      AND session.content_version IN (SELECT value FROM json_each(?)) AND session.status = 'completed'
    ORDER BY practice.created_at DESC, practice.sequence DESC LIMIT 1
  `);
  const findTransferSession = database.prepare(`
    SELECT 1 FROM sensei_conversation_sessions WHERE id = ? AND status = 'completed'
      AND content_version IN (SELECT value FROM json_each(?))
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
    return { session: session ? cursor(session) : null, facts: storedFacts(session, version) };
  }

  function report(version, sessionId) {
    if (!isContentId(version) || (sessionId !== undefined && !isUuid(sessionId))) return null;
    return transaction(() => {
      const session = sessionId === undefined ? findLatestCompleted.get(version) : findCompleted.get(version, sessionId);
      if (!session) return null;
      return {
        sessionId: session.sessionId,
        completedAt: session.completedAt,
        facts: storedFacts(session, version),
        attempts: reportAttempts.all(session.sessionId).map(row => ({ ...row, assisted: Boolean(row.assisted) })),
        practice: reportPractice.all(session.sessionId).map(row => ({ ...row, passed: Boolean(row.passed) })),
      };
    }, 'BEGIN');
  }

  function transferCycle(itemId, now) {
    const { stepId, versionsJson } = transferItems.get(itemId);
    const passed = findLastTransfer.get(itemId, versionsJson);
    const cutoff = passed?.passedAt ?? null;
    const open = findNextDifficulty.get(versionsJson, cutoff, cutoff, stepId);
    const anchor = open ?? passed;
    if (!anchor) return null;
    const due = new Date(Date.parse(anchor.completedAt) + transferDelayMs);
    if (!isDate(due)) return null;
    const status = !open ? 'complete' : now >= due ? 'due' : 'waiting';
    return { sessionId: anchor.sessionId, itemId, status, dueAt: due.toISOString() };
  }

  function transferSchedule(now = new Date()) {
    if (!isDate(now)) return [];
    const read = () => [...transferItems.keys()].map(itemId => transferCycle(itemId, now)).filter(Boolean);
    return database.isTransaction ? read() : transaction(read, 'BEGIN');
  }

  function dueTransfer(sessionId, itemId, now) {
    const scheduled = transferCycle(itemId, now);
    return scheduled?.sessionId === sessionId && scheduled.status === 'due';
  }

  function isTransferSession(sessionId, itemId) {
    return Boolean(findTransferSession.get(sessionId, transferItems.get(itemId).versionsJson));
  }

  function canSubmitTransfer(input, now = new Date()) {
    const { sessionId, itemId, requestId } = input ?? {};
    if (!isUuid(sessionId) || !isUuid(requestId) || !transferItems.has(itemId) || !isDate(now)) return false;
    return transaction(() => {
      if (!isTransferSession(sessionId, itemId)) return false;
      const previous = findPracticeRequest.get(requestId);
      if (previous) return previous.sessionId === sessionId && previous.itemId === itemId;
      return !findSessionId.get(requestId) && !findAttempt.get(requestId) && dueTransfer(sessionId, itemId, now);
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

  function hasStepConflict(sessionId, stepId, stepIndex) {
    const args = [sessionId, stepIndex, stepId, stepId, stepIndex];
    return findAttemptStepConflict.get(...args) || findHintStepConflict.get(...args);
  }

  function hintLevel(sessionId, stepId) {
    return isUuid(sessionId) && isContentId(stepId) ? findHintLevel.get(sessionId, stepId).level : 0;
  }

  function recordHint(input, now = new Date()) {
    const { version, sessionId, stepId, stepIndex, level } = input ?? {};
    if (!isContentId(version) || isSenseiAssessmentVersion(version) || !isUuid(sessionId) || !isContentId(stepId) ||
        !Number.isSafeInteger(stepIndex) || stepIndex < 0 || (level !== 1 && level !== 2) || !isDate(now)) return null;

    return transaction(() => {
      const latest = findCurrent.get(version);
      if (latest?.id !== sessionId || latest.status !== 'active' || latest.stepIndex !== stepIndex ||
          hasStepConflict(sessionId, stepId, stepIndex)) return null;
      const currentLevel = hintLevel(sessionId, stepId);
      if (level <= currentLevel) return currentLevel;
      if (level !== currentLevel + 1) return null;
      insertHint.run(sessionId, stepId, stepIndex, level, now.toISOString());
      return level;
    });
  }

  function submit(input, now = new Date()) {
    const { version, sessionId, stepId, stepIndex, stepCount, requestId, answer, assisted, result } = input ?? {};
    if (!isContentId(version) || !isUuid(sessionId) || !isContentId(stepId) || !isUuid(requestId) ||
        !Number.isSafeInteger(stepIndex) || stepIndex < 0 ||
        !Number.isSafeInteger(stepCount) || stepCount <= stepIndex ||
        !isAnswer(answer) || typeof assisted !== 'boolean' || !outcomes.has(result) || !isDate(now)) return null;
    const assessment = isSenseiAssessmentVersion(version);
    if (assessment && (assisted || stepCount !== assessmentStepCount)) return null;

    const options = factOptionsByVersion.get(version);
    const patch = validPatch(input.facts, options);
    if (!patch) return null;
    const hasFacts = Object.keys(patch).length > 0;
    if (hasFacts && result !== 'accepted') return null;
    const patchHash = hasFacts ? createHash('sha256').update(JSON.stringify(patch)).digest('hex') : null;
    const answerHash = createHash('sha256').update(answer).digest('hex');
    return transaction(() => {
      const latest = findCurrent.get(version);
      if (latest?.id !== sessionId || (latest.stepCount !== null && latest.stepCount !== stepCount)) return null;
      const selected = options ? storedFacts(latest, version) : undefined;

      const attempt = findAttempt.get(requestId);
      if (attempt) {
        return attempt.sessionId === sessionId && attempt.stepId === stepId && attempt.stepIndex === stepIndex &&
          attempt.answerHash === answerHash && attempt.patchHash === patchHash &&
          attempt.requestedAssisted === Number(assisted) && attempt.outcome === result
          ? receipt(latest, attempt, selected) : null;
      }

      if (latest.status !== 'active' || latest.stepIndex !== stepIndex || findSessionId.get(requestId) ||
          findPracticeRequest.get(requestId) ||
          hasStepConflict(sessionId, stepId, stepIndex)) return null;

      if (input.attemptRevision !== undefined && input.attemptRevision !== attemptRevision(sessionId, stepId)) return null;
      const effectiveAssisted = assisted || hintLevel(sessionId, stepId) > 0;
      if (assessment && effectiveAssisted) return null;
      const createdAt = now.toISOString();
      const nextIndex = assessment || result === 'accepted' ? stepIndex + 1 : stepIndex;
      const completed = nextIndex === stepCount;
      const status = completed ? 'completed' : 'active';
      insertAttempt.run(requestId, sessionId, stepId, stepIndex, answerHash, Number(effectiveAssisted), result,
        createdAt, patchHash, Number(assisted));
      updateSession.run(status, nextIndex, stepCount, completed ? createdAt : null,
        ...factKeys.map(key => patch[key] ?? null), sessionId);
      return receipt({ id: sessionId, status, stepIndex: nextIndex }, { outcome: result, stepId, assisted: effectiveAssisted },
        selected === undefined ? undefined : { ...selected, ...patch });
    });
  }

  function submitPractice(input, now = new Date()) {
    const { version, sessionId, requestId, itemId, optionId, correct } = input ?? {};
    if (!isContentId(version) || isSenseiAssessmentVersion(version) || !isUuid(sessionId) || !isUuid(requestId) ||
        !isContentId(itemId) || itemId.startsWith(transferPrefix) || !isContentId(optionId) ||
        typeof correct !== 'boolean' || !isDate(now)) return null;
    return recordPractice({ version, sessionId, requestId, itemId, correct, text: optionId, attemptRevision: input.attemptRevision }, now);
  }

  function submitTransfer(input, now = new Date()) {
    const { sessionId, requestId, itemId, answer, correct } = input ?? {};
    if (!isUuid(sessionId) || !isUuid(requestId) || !transferItems.has(itemId) ||
        !isAnswer(answer) || typeof correct !== 'boolean' || !isDate(now)) return null;
    return recordPractice({ sessionId, requestId, itemId, correct, text: answer, attemptRevision: input.attemptRevision }, now);
  }

  function recordPractice({ version, sessionId, requestId, itemId, correct, text, attemptRevision }, now) {
    // The existing option fingerprint column also stores fingerprints of transfer answers.
    const fingerprint = createHash('sha256').update(text).digest('hex');
    return transaction(() => {
      const transfer = version === undefined;
      if (transfer ? !isTransferSession(sessionId, itemId) : !findCompleted.get(version, sessionId)) return null;
      const previous = findPracticeRequest.get(requestId);
      const progress = findPracticeProgress.get(sessionId, itemId);
      if (previous) {
        return previous.sessionId === sessionId && previous.itemId === itemId &&
          previous.optionHash === fingerprint && previous.correct === Number(correct)
          ? { itemId, correct, attempts: progress.attempts, passed: Boolean(progress.passed) } : null;
      }

      if (attemptRevision !== undefined && attemptRevision !== progress.attempts) return null;
      if (progress.passed || findSessionId.get(requestId) || findAttempt.get(requestId)) return null;
      if (transfer && !dueTransfer(sessionId, itemId, now)) return null;
      insertPracticeAttempt.run(requestId, sessionId, itemId, fingerprint, Number(correct), now.toISOString());
      return { itemId, correct, attempts: progress.attempts + 1, passed: correct };
    });
  }

  function exportHistory() {
    return database.isTransaction ? readHistory() : transaction(readHistory, 'BEGIN');
  }

  function readHistory() {
    const sessions = exportSessions.all().map(row => {
      const selected = storedFacts(row, row.version);
      const session = { ...row };
      for (const key of factKeys) delete session[key];
      return Object.keys(selected).length > 0 ? { ...session, facts: selected } : session;
    });
    if (!sessions.length) return null;
    const activeAssessments = new Set(sessions.filter(session =>
      session.status === 'active' && isSenseiAssessmentVersion(session.version)).map(session => session.id));
    const attempts = exportAttempts.all().map(row => {
      const attempt = { ...row, assisted: Boolean(row.assisted) };
      if (activeAssessments.has(attempt.sessionId)) delete attempt.outcome;
      return attempt;
    });
    const practiceAttempts = exportPractice.all().map(row => ({ ...row, correct: Boolean(row.correct) }));
    const hints = exportHints.all();
    return {
      sessions,
      attempts,
      ...(practiceAttempts.length ? { practiceAttempts } : {}),
      ...(hints.length ? { hints } : {}),
    };
  }

  return { current, snapshot, report, attemptRevision, start, recordHint, hintLevel, submit, submitPractice, transferSchedule,
    transferRevision: (sessionId, itemId) => findPracticeProgress.get(sessionId, itemId).attempts,
    canSubmitTransfer, submitTransfer, exportHistory };
}
