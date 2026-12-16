import { createHash } from 'node:crypto';
import { isActiveAnswerMs, validRecoveryPlaybackMs } from './study-activity.mjs';

const contentId = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;
const requestUuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const statuses = new Set(['correct', 'incorrect', 'review']);
const isContentId = value => typeof value === 'string' && value.length <= 120 && contentId.test(value);
const isAnswer = value => typeof value === 'string' && value.length <= 240 &&
  value.isWellFormed() && Boolean(value.trim()) && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(value);

export function openRecoveryPracticeProgress(database) {
  const searchRequest = database.prepare(`
    SELECT block_id AS blockId, content_version AS contentVersion, answer_sha256 AS answerHash,
      status, voice_review AS voiceReview, created_at AS createdAt
    FROM recovery_practice_attempts WHERE request_id = ?
  `);
  const insert = database.prepare(`
    INSERT INTO recovery_practice_attempts
      (request_id, block_id, content_version, answer_sha256, status, review_answer, created_at, voice_review)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertAnswerTime = database.prepare(`
    INSERT INTO recovery_practice_answer_times (request_id, active_ms, answer_mode, playback_ms) VALUES (?, ?, ?, ?)
  `);
  const insertSpeechTime = database.prepare('INSERT INTO recovery_practice_speech_times (request_id, speech_ms) VALUES (?, ?)');
  const activeProfile = database.prepare('SELECT id FROM profile_metadata WHERE singleton = 1');
  const senseiReceipt = database.prepare(`
    SELECT profile_id AS profileId, run_id AS run, duration, start_minutes AS start
    FROM sensei_recovery_receipts WHERE request_id = ?
  `);
  const senseiRun = database.prepare(`
    SELECT min(duration) AS duration, min(start_minutes) AS start, sum(minutes) AS spent
    FROM sensei_recovery_receipts WHERE profile_id = ? AND run_id = ?
  `);
  const senseiCharged = database.prepare(`
    SELECT 1 FROM sensei_recovery_receipts
    WHERE profile_id = ? AND run_id = ? AND block_id = ? AND content_version = ? AND minutes > 0
    LIMIT 1
  `);
  const insertSenseiReceipt = database.prepare(`
    INSERT INTO sensei_recovery_receipts
      (request_id, profile_id, run_id, block_id, content_version, duration, start_minutes, minutes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const sameSenseiRun = (left, right) => left?.profileId === right?.profileId && left?.run === right?.run &&
    left?.duration === right?.duration && left?.start === right?.start;
  function senseiBalance({ profileId, run, duration, start }) {
    if (activeProfile.get()?.id !== profileId) return null;
    const saved = senseiRun.get(profileId, run);
    if (saved.duration === null) return { run, spent: 0 };
    return saved.duration === duration && saved.start === start ? { run, spent: saved.spent } : null;
  }
  const searchFirstCorrect = database.prepare(`
    SELECT created_at AS createdAt FROM recovery_practice_attempts
    WHERE block_id = ? AND content_version = ? AND status = 'correct' ORDER BY sequence LIMIT 1
  `);
  const passed = ({ id, version }) => Boolean(searchFirstCorrect.get(id, version));
  function firstCorrectAt(block) {
    const { id, version } = block ?? {};
    if (!isContentId(id) || !isContentId(version)) return null;
    return searchFirstCorrect.get(id, version)?.createdAt ?? null;
  }
  const searchRevision = database.prepare(`
    SELECT max(sequence) AS revision FROM recovery_practice_attempts
    WHERE block_id = ? AND content_version = ?
  `);
  const revision = (blockId, version) => searchRevision.get(blockId, version).revision ?? 0;
  const searchLatest = database.prepare(`
    SELECT status, created_at AS createdAt FROM recovery_practice_attempts
    WHERE block_id = ? AND content_version = ? AND (? OR voice_review = 0) ORDER BY sequence DESC LIMIT 1
  `);
  const reviewAnswers = database.prepare(`
    SELECT review_answer AS answer, created_at AS createdAt FROM recovery_practice_attempts
    WHERE block_id = ? AND content_version = ? AND review_answer IS NOT NULL ORDER BY sequence DESC
  `);
  const history = database.prepare(`
    SELECT sequence, request_id AS id, block_id AS blockId, content_version AS contentVersion,
      status, voice_review AS voiceReview, created_at AS createdAt, active_ms AS activeAnswerMs, answer_mode AS answerTimeMode,
      playback_ms AS playbackMs, speech_ms AS speechDurationMs
    FROM recovery_practice_attempts LEFT JOIN recovery_practice_answer_times USING (request_id)
    LEFT JOIN recovery_practice_speech_times USING (request_id)
    ORDER BY sequence
  `);

  function record(input, now = new Date()) {
    const { requestId, blockId, contentVersion, answer, status, activeAnswerMs, answerTimeMode = 'text', playbackMs,
      speechDurationMs, sensei, voiceReview = false } = input ?? {};
    if (typeof requestId !== 'string' || !requestUuid.test(requestId) ||
        !isContentId(blockId) || !isContentId(contentVersion) || !isAnswer(answer) || !statuses.has(status) ||
        typeof voiceReview !== 'boolean' ||
        voiceReview && (status !== 'review' || !answer.startsWith('voice:') || !requestUuid.test(answer.slice(6))) ||
        !(now instanceof Date) || !Number.isFinite(now.getTime())) return null;
    const answerHash = createHash('sha256').update(answer).digest('hex');
    const createdAt = now.toISOString();

    database.exec('BEGIN IMMEDIATE');
    try {
      const previous = searchRequest.get(requestId);
      if (previous) {
        if (previous.blockId !== blockId || previous.contentVersion !== contentVersion ||
            previous.answerHash !== answerHash || previous.status !== status || previous.voiceReview !== Number(voiceReview) ||
            !sameSenseiRun(senseiReceipt.get(requestId), sensei)) return null;
        const balance = sensei && senseiBalance(sensei);
        if (sensei && !balance) return null;
        return { status, createdAt: previous.createdAt, ...(balance && { sensei: balance }) };
      }

      if (input.attemptRevision !== undefined && input.attemptRevision !== revision(blockId, contentVersion)) return null;
      if ((speechDurationMs !== undefined && (!isActiveAnswerMs(speechDurationMs) ||
          activeAnswerMs !== undefined || status === 'review' && !voiceReview)) ||
          voiceReview && (activeAnswerMs !== undefined || sensei !== undefined) ||
          !validRecoveryPlaybackMs(playbackMs, activeAnswerMs, answerTimeMode) ||
          activeAnswerMs !== undefined && (!isActiveAnswerMs(activeAnswerMs) || !['text', 'listening'].includes(answerTimeMode))) return null;
      const balance = sensei && senseiBalance(sensei);
      if (sensei && (!balance || !Number.isSafeInteger(sensei.cost) || sensei.cost < 1)) return null;
      const cost = sensei && (senseiCharged.get(sensei.profileId, sensei.run, blockId, contentVersion) ? 0 : sensei.cost);
      if (sensei && balance.spent + cost > sensei.start) return null;
      const reviewAnswer = status === 'review' && !voiceReview ? answer : null;
      insert.run(requestId, blockId, contentVersion, answerHash, status, reviewAnswer, createdAt, Number(voiceReview));
      if (activeAnswerMs !== undefined) insertAnswerTime.run(requestId, activeAnswerMs, answerTimeMode, playbackMs ?? null);
      if (speechDurationMs !== undefined) insertSpeechTime.run(requestId, speechDurationMs);
      if (sensei) insertSenseiReceipt.run(requestId, sensei.profileId, sensei.run, blockId, contentVersion,
        sensei.duration, sensei.start, cost);
      database.exec('COMMIT');
      return { status, createdAt, ...(balance && { sensei: { ...balance, spent: balance.spent + cost } }) };
    } finally {
      if (database.isTransaction) database.exec('ROLLBACK');
    }
  }

  function latest(blockId, contentVersion, { includeVoiceReview = true } = {}) {
    if (!isContentId(blockId) || !isContentId(contentVersion)) return null;
    const row = searchLatest.get(blockId, contentVersion, Number(includeVoiceReview));
    return row ? { ...row } : null;
  }

  function replay(request) {
    const { requestId, blockId, contentVersion, answer } = request ?? {};
    if (typeof requestId !== 'string' || !requestUuid.test(requestId) || !isContentId(blockId) ||
        !isContentId(contentVersion) || !isAnswer(answer)) return null;
    const previous = searchRequest.get(requestId);
    if (!previous || previous.blockId !== blockId || previous.contentVersion !== contentVersion ||
        previous.answerHash !== createHash('sha256').update(answer).digest('hex')) return null;
    return { status: previous.status, createdAt: previous.createdAt };
  }

  function reviews(blockId, contentVersion) {
    if (!isContentId(blockId) || !isContentId(contentVersion)) return [];
    return reviewAnswers.all(blockId, contentVersion).map(row => ({ ...row }));
  }

  // Keep the reveal and the decision about an open check in the same write transaction.
  function revealGuidedInput({ requestId, profileId, attemptRevision }, block, lesson, now = new Date()) {
    if (typeof requestId !== 'string' || !requestUuid.test(requestId) ||
        !Number.isSafeInteger(attemptRevision) || attemptRevision < 0 ||
        lesson.blockId !== block.id || lesson.skillId !== block.skillId) return null;
    database.exec('BEGIN IMMEDIATE');
    try {
      if (database.prepare('SELECT id FROM profile_metadata WHERE singleton = 1').get()?.id !== profileId ||
          attemptRevision !== revision(block.id, block.version)) return null;
      const current = database.prepare(`SELECT json_extract(state_json, '$.step') AS step
        FROM recovery_events WHERE skill_id = ? ORDER BY sequence DESC LIMIT 1`).get(block.skillId);
      if (current?.step === 'question' || current?.step === 'feedback') return { active: true };
      const prior = database.prepare('SELECT * FROM recovery_guided_inputs WHERE request_id = ?').get(requestId);
      if (prior) {
        if (prior.profile_id !== profileId || prior.block_id !== block.id || prior.content_version !== lesson.version ||
            prior.attempt_revision !== attemptRevision || prior.skill_id !== block.skillId) return null;
        // A replay must not become a fresh hint just before the check unlocks.
        if (now.getTime() - Date.parse(prior.created_at) > 60_000) return null;
        return { createdAt: prior.created_at };
      }
      const createdAt = now.toISOString();
      database.prepare(`INSERT INTO recovery_guided_inputs
        (request_id, profile_id, block_id, skill_id, content_version, attempt_revision, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)`).run(requestId, profileId, block.id, block.skillId, lesson.version, attemptRevision, createdAt);
      database.exec('COMMIT');
      return { createdAt };
    } finally {
      if (database.isTransaction) database.exec('ROLLBACK');
    }
  }

  function exportHistory() {
    const attempts = history.all().map(({ activeAnswerMs, answerTimeMode, playbackMs, speechDurationMs, voiceReview, ...row }) => ({
      ...row, ...(voiceReview ? { voiceReview: true } : {}), ...(activeAnswerMs === null ? {} : { activeAnswerMs }),
      ...(answerTimeMode === 'listening' ? { answerTimeMode } : {}),
      ...(playbackMs === null ? {} : { playbackMs }),
      ...(speechDurationMs === null ? {} : { speechDurationMs }),
    }));
    const guidedInputs = database.prepare(`SELECT request_id AS id, block_id AS blockId, skill_id AS skillId,
      content_version AS contentVersion, attempt_revision AS attemptRevision, created_at AS createdAt
      FROM recovery_guided_inputs ORDER BY rowid`).all().map(row => ({ ...row }));
    return attempts.length || guidedInputs.length ? { attempts, ...(guidedInputs.length ? { guidedInputs } : {}) } : null;
  }

  return { record, latest, revision, replay, reviews, passed, firstCorrectAt, revealGuidedInput, exportHistory, senseiBalance };
}
