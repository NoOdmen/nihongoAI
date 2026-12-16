import { createHash } from 'node:crypto';
import { recoveryKanaQuestionRevealId, recoveryProbePauseMs } from './recovery-flow.mjs';
import { recoveryKanaOriginalIdPrefix } from './recovery-kana-independent.mjs';
import { foundationKanaRevealId, foundationResultKana } from './foundations-course.mjs';
import { isActiveAnswerMs, validRecoveryPlaybackMs } from './study-activity.mjs';

const contentId = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;
const requestUuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const isContentId = value => typeof value === 'string' && value.length <= 120 && contentId.test(value);
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const maximumHistoryLimit = 50;

export function openRecoveryProgress(database, answerAssessments, foundationQuestions) {
  const readProfile = database.prepare('SELECT id FROM profile_metadata WHERE singleton = 1');
  const latest = database.prepare(`
    SELECT revision, state_json AS stateJson FROM recovery_events
    WHERE skill_id = ? AND content_version = ? ORDER BY revision DESC LIMIT 1
  `);
  const latestEdition = database.prepare(`
    SELECT content_version AS version, state_json AS stateJson FROM recovery_events
    WHERE skill_id = ? ORDER BY sequence DESC LIMIT 1
  `);
  const requestById = database.prepare(`
    SELECT skill_id AS skillId, content_version AS version, revision,
      signature_sha256 AS fingerprint, state_json AS stateJson
    FROM recovery_events WHERE request_id = ?
  `);
  const insert = database.prepare(`
    INSERT INTO recovery_events
      (request_id, skill_id, content_version, revision, signature_sha256, state_json, summary_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertAnswerTime = database.prepare(`
    INSERT INTO recovery_answer_times (request_id, active_ms, answer_mode, playback_ms) VALUES (?, ?, ?, ?)
  `);
  const insertSpeechTime = database.prepare('INSERT INTO recovery_speech_times (request_id, speech_ms) VALUES (?, ?)');
  const skillSessions = database.prepare(`
    SELECT content_version AS version, summary_json AS summaryJson
    FROM recovery_events WHERE skill_id = ? AND summary_json IS NOT NULL
      AND json_extract(state_json, '$.purpose') IS NOT 'voice-delayed'
    ORDER BY sequence DESC LIMIT ?
  `);
  const latestSkillSummary = database.prepare(`
    SELECT content_version AS version, summary_json AS summaryJson
    FROM recovery_events
    WHERE skill_id = ? AND summary_json IS NOT NULL
      AND json_extract(state_json, '$.purpose') IS NOT 'voice-delayed'
      AND (json_type(summary_json, '$.targetTopic') IS 'object') = ?
      AND (? = 0 OR EXISTS (
        SELECT 1 FROM json_each(summary_json, '$.attempts') AS attempt
        WHERE json_type(attempt.value, '$.practice') IS 'false'
          AND json_extract(attempt.value, '$.status') IN ('correct', 'incorrect')
      ))
    ORDER BY sequence DESC LIMIT 1
  `);
  const reviewedExercises = database.prepare(`
    SELECT DISTINCT json_extract(event.summary_json, attempt.fullkey || '.exerciseId') AS exerciseId
    FROM recovery_events event, json_each(event.summary_json, '$.attempts') attempt
    WHERE event.skill_id = ? AND event.summary_json IS NOT NULL
      AND json_type(event.summary_json, '$.attempts') = 'array'
      AND (json_extract(event.summary_json, attempt.fullkey || '.status') IN ('correct', 'incorrect') OR
        (event.skill_id <> 'speaking' AND json_extract(event.summary_json, attempt.fullkey || '.status') = 'review'))
    ORDER BY exerciseId
  `);
  const probeReveals = database.prepare(`
    WITH recent AS (
      SELECT skill_id, content_version, revision, created_at, state_json
      FROM recovery_events WHERE skill_id = ?1 AND created_at > ?2
    ), reveals AS (
      SELECT CASE json_extract(state_json, '$.step')
        WHEN 'question' THEN json_extract(state_json, '$.exerciseId')
        ELSE json_extract(state_json, '$.feedback.exerciseId')
      END AS exerciseId, created_at
      FROM recent
      WHERE json_type(state_json, '$.feedback.expected') = 'text' OR
        json_extract(state_json, '$.feedback.exerciseId') = ?3 OR (
          json_extract(state_json, '$.step') = 'question' AND json_extract(state_json, '$.exerciseId') = ?3
        )
      UNION ALL
      SELECT json_extract(previous.state_json, '$.feedback.exerciseId'), recent.created_at
      FROM recent JOIN recovery_events previous ON previous.skill_id = recent.skill_id
        AND previous.content_version = recent.content_version AND previous.revision = recent.revision - 1
      WHERE json_extract(recent.state_json, '$.step') IN ('question', 'complete')
        AND json_extract(previous.state_json, '$.step') = 'feedback'
        AND (json_type(previous.state_json, '$.feedback.expected') = 'text' OR
          json_extract(previous.state_json, '$.feedback.exerciseId') = ?3)
      UNION ALL
      SELECT block_id, created_at FROM recovery_guided_inputs
      WHERE profile_id = (SELECT id FROM profile_metadata WHERE singleton = 1) AND skill_id = ?1 AND created_at > ?2
    )
    SELECT exerciseId, MAX(created_at) AS at FROM reveals GROUP BY exerciseId
  `);
  const legacyKanaExposure = database.prepare(`
    SELECT json_extract(state_json, '$.exerciseId') AS exerciseId,
      MAX(created_at) AS at, content_version AS bankVersion
    FROM recovery_events
    WHERE skill_id = 'kana' AND content_version = 'recovery-v26' AND
      json_extract(state_json, '$.step') IN ('question', 'feedback') AND json_extract(state_json, '$.exerciseId') LIKE ?
    GROUP BY exerciseId
  `);
  const foundationReveals = database.prepare(`
    SELECT glyphs, MAX(created_at) AS at FROM foundation_reveals
    WHERE profile_id = (SELECT id FROM profile_metadata WHERE singleton = 1) AND created_at > ?
    GROUP BY glyphs
  `);
  const previousFoundationAnswers = foundationQuestions && database.prepare(`
    SELECT attempt.exercise_id AS exerciseId, attempt.content_version AS version, MAX(attempt.created_at) AS at
    FROM foundation_attempts attempt
    WHERE attempt.content_version = 'foundations-reading-v1' AND attempt.created_at > ? AND NOT EXISTS (
      SELECT 1 FROM foundation_reveals reveal WHERE reveal.request_id = attempt.request_id AND reveal.kind = 'answer'
    )
    GROUP BY attempt.exercise_id, attempt.content_version
  `);
  const allSessions = database.prepare(`
    SELECT skill_id AS skillId, content_version AS version, summary_json AS summaryJson
    FROM recovery_events WHERE summary_json IS NOT NULL ORDER BY sequence
  `);
  const allEvents = database.prepare(`
    SELECT skill_id AS skillId, content_version AS version, revision, created_at AS createdAt,
      summary_json IS NOT NULL AS completed, active_ms AS activeAnswerMs, answer_mode AS answerTimeMode,
      playback_ms AS playbackMs, speech_ms AS speechDurationMs
    FROM recovery_events LEFT JOIN recovery_answer_times USING (request_id)
    LEFT JOIN recovery_speech_times USING (request_id) ORDER BY sequence
  `);

  const voiceDelayedHistory = database.prepare(`
    SELECT json_extract(state_json, '$.voiceDelayedQuestionIds') AS pairJson,
      json_extract(state_json, '$.step') AS step,
      json_extract(state_json, '$.result.voiceDelayedOutcome') AS outcome
    FROM recovery_events WHERE skill_id = ?
      AND json_extract(state_json, '$.purpose') = 'voice-delayed'
      AND json_extract(state_json, '$.targetTopicId') = ?
      AND json_type(state_json, '$.voiceDelayedQuestionIds') = 'array'
    ORDER BY sequence DESC
  `);

  function get(skillId, version) {
    if (!isContentId(skillId) || !isContentId(version)) return null;
    const row = latest.get(skillId, version);
    return row ? JSON.parse(row.stateJson) : null;
  }

  function getLatest(skillId) {
    if (!isContentId(skillId)) return null;
    const row = latestEdition.get(skillId);
    return row ? { version: row.version, state: JSON.parse(row.stateJson) } : null;
  }

  function record(skillId, version, request, update, now = new Date()) {
    const { profileId, requestId, expectedRevision, signature, activeAnswerMs, answerTimeMode = 'text', playbackMs } = request ?? {};
    if (!isContentId(skillId) || !isContentId(version) || typeof requestId !== 'string' ||
        !requestUuid.test(requestId) || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0 ||
        expectedRevision === Number.MAX_SAFE_INTEGER || typeof signature !== 'string' || !signature.length ||
        signature.length > 4096 || typeof update !== 'function' ||
        !(now instanceof Date) || !Number.isFinite(now.getTime())) return null;
    const revision = expectedRevision + 1;
    const fingerprint = createHash('sha256').update(signature).digest('hex');
    const createdAt = now.toISOString();

    database.exec('BEGIN IMMEDIATE');
    try {
      if (profileId !== undefined && readProfile.get()?.id !== profileId) return null;
      const previous = requestById.get(requestId);
      if (previous) {
        return previous.skillId === skillId && previous.version === version &&
          previous.revision === revision && previous.fingerprint === fingerprint
          ? { state: JSON.parse(previous.stateJson) } : null;
      }

      const current = latest.get(skillId, version);
      if ((current?.revision ?? 0) !== expectedRevision || !validRecoveryPlaybackMs(playbackMs, activeAnswerMs, answerTimeMode) ||
          (activeAnswerMs !== undefined && (!isActiveAnswerMs(activeAnswerMs) ||
            skillId === 'speaking' || answerTimeMode !== (skillId === 'listening' ? 'listening' : 'text')))) return null;
      const currentState = current ? JSON.parse(current.stateJson) : null;
      const outcome = update(currentState, now);
      if (outcome === null) return null;
      const { state, summary = null, speechDurationMs } = outcome;
      if (!isObject(state) || (summary !== null && !isObject(summary))) {
        throw new TypeError('Переоценка навыка вернула некорректное состояние.');
      }

      const { feedback } = state;
      if (answerAssessments && !answerAssessments.record({ requestId, mode: 'recovery', exerciseId: feedback?.exerciseId,
        version, assessment: feedback?.assessment }, now)) return null;
      let savedState = state;
      if (answerAssessments && feedback?.assessment) {
        const { assessment, ...details } = feedback;
        savedState = { ...state, feedback: { ...details, assessmentId: requestId } };
      }
      const stateJson = JSON.stringify({ ...savedState, revision });
      insert.run(requestId, skillId, version, revision, fingerprint,
        stateJson, summary === null ? null : JSON.stringify(summary), createdAt);
      if (currentState?.step === 'question' && state.step === 'feedback' &&
          feedback && feedback.exerciseId === currentState.exerciseId) {
        const assessed = feedback.practice === false && ['correct', 'incorrect'].includes(feedback.status);
        if (assessed && activeAnswerMs !== undefined) {
          insertAnswerTime.run(requestId, activeAnswerMs, answerTimeMode, playbackMs ?? null);
        } else if (skillId === 'speaking' && (assessed || feedback.status === 'review') && isActiveAnswerMs(speechDurationMs)) {
          insertSpeechTime.run(requestId, speechDurationMs);
        }
      }
      database.exec('COMMIT');
      return { state: JSON.parse(stateJson) };
    } finally {
      if (database.isTransaction) database.exec('ROLLBACK');
    }
  }

  function history(skillId, limit = 10) {
    if (!isContentId(skillId) || !Number.isSafeInteger(limit) || limit < 1) return [];
    return skillSessions.all(skillId, Math.min(limit, maximumHistoryLimit))
      .map(({ version, summaryJson }) => ({ ...JSON.parse(summaryJson), version }));
  }

  function latestSummary(skillId, options) {
    const targeted = options?.targeted;
    if (!isContentId(skillId) || typeof targeted !== 'boolean') return null;
    const row = latestSkillSummary.get(skillId, Number(targeted), Number(options.requireIndependentAnswer === true));
    return row ? { ...JSON.parse(row.summaryJson), version: row.version } : null;
  }

  function voiceDelayedPairs(skillId, topicId) {
    if (!['listening', 'speaking'].includes(skillId) || !isContentId(topicId)) return [];
    const pairs = new Map();
    for (const { pairJson, step, outcome } of voiceDelayedHistory.iterate(skillId, topicId)) {
      const questionIds = JSON.parse(pairJson);
      if (questionIds.length !== 2 || !questionIds.every(isContentId) || questionIds[0] === questionIds[1]) continue;
      let status;
      if (step === 'question' || step === 'feedback') status = 'active';
      else if (step === 'complete' && (outcome === 'passed' || outcome === 'failed')) status = outcome;
      else continue;
      const key = JSON.stringify(questionIds);
      const previous = pairs.get(key);
      if (previous && (previous.status !== 'active' || status === 'active')) continue;
      pairs.set(key, { topicId, skillId, questionIds, status });
    }
    return [...pairs.values()];
  }

  function reviewedExerciseIds(skillId) {
    if (!isContentId(skillId)) return [];
    return reviewedExercises.all(skillId).map(({ exerciseId }) => exerciseId).filter(isContentId);
  }

  function recentProbeReveals(skillId, now) {
    if (!isContentId(skillId)) return [];
    const cutoff = new Date(now.getTime() - recoveryProbePauseMs).toISOString();
    const recent = probeReveals.all(skillId, cutoff, recoveryKanaQuestionRevealId);
    if (skillId !== 'kana') return recent;
    const foundations = foundationReveals.all(cutoff);
    // Earlier editions returned the expected answer even on an incorrect attempt.
    for (const { exerciseId, version, at } of previousFoundationAnswers?.all(cutoff) ?? []) {
      const question = foundationQuestions.get(exerciseId);
      if (question?.source.version === version) foundations.push({ glyphs: foundationResultKana(question.exercise), at });
    }
    const exposed = foundations.flatMap(({ glyphs, at }) => [...glyphs].map(glyph => ({
      exerciseId: foundationKanaRevealId(glyph), at,
    })));
    // The v26 question ID was itself a clue, so the role still needs a replacement after the pause.
    return [...recent, ...exposed, ...legacyKanaExposure.all(recoveryKanaOriginalIdPrefix + '%')];
  }

  function exportHistory() {
    const events = allEvents.all().map(({ activeAnswerMs, answerTimeMode, playbackMs, speechDurationMs, ...row }) => ({
      ...row, completed: Boolean(row.completed), ...(activeAnswerMs === null ? {} : { activeAnswerMs }),
      ...(answerTimeMode === 'listening' ? { answerTimeMode } : {}),
      ...(playbackMs === null ? {} : { playbackMs }),
      ...(speechDurationMs === null ? {} : { speechDurationMs }),
    }));
    if (!events.length) return null;
    const sessions = allSessions.all()
      .map(({ skillId, version, summaryJson }) => ({ ...JSON.parse(summaryJson), skillId, version }));
    return { sessions, events };
  }

  return { get, getLatest, record, history, latestSummary, voiceDelayedPairs, reviewedExerciseIds, recentProbeReveals, exportHistory };
}
