import { buildStudyPace } from './study-pace.mjs';

const dayMs = 24 * 60 * 60 * 1000;
const periodDays = 30;
const activityKinds = new Set(['practice', 'diagnostic', 'cards']);
const delayedStatuses = new Set(['independent', 'assisted', 'review', 'incorrect']);

export function isActiveAnswerMs(value) {
  return Number.isSafeInteger(value) && value >= 1 && value <= 900_000;
}

export function validRecoveryPlaybackMs(playbackMs, activeAnswerMs, answerTimeMode) {
  return playbackMs === undefined ||
    (answerTimeMode === 'listening' && isActiveAnswerMs(playbackMs) && isActiveAnswerMs(activeAnswerMs));
}

export function studyActivityPeriod(timeZone, now = new Date()) {
  if (typeof timeZone !== 'string' || !/^[a-z][a-z0-9_+./-]{0,99}$/iu.test(timeZone)) return null;
  let dateFormat;
  try {
    dateFormat = new Intl.DateTimeFormat('sv-SE', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    });
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
  const today = Date.parse(dateFormat.format(now) + 'T00:00:00Z');
  const firstDay = today - (periodDays - 1) * dayMs;
  const firstWeekDay = new Date(today - 6 * dayMs).toISOString().slice(0, 10);
  // The range covers the earliest calendar day in any supported time zone.
  const from = new Date(firstDay - dayMs).toISOString();
  const through = now.toISOString();
  const cutoff = now.getTime();

  function summarize({ profileId, scope, events, delayedResults = [] }) {
    const days = new Map(Array.from({ length: periodDays }, (_, index) => {
      const date = new Date(firstDay + index * dayMs).toISOString().slice(0, 10);
      return [date, { date, practice: 0, diagnostic: 0, cards: 0 }];
    }));
    function dayFor(at) {
      const time = Date.parse(at);
      return Number.isFinite(time) && time <= cutoff ? days.get(dateFormat.format(time)) : undefined;
    }
    const paceSamples = [];
    for (const { kind, at, activeAnswerMs, activeReviewMs, paceKind, paceItem, paceVersion, paceId, playbackMs,
      speechDurationMs } of events) {
      const day = dayFor(at);
      const counted = activityKinds.has(kind);
      if (!day || !counted && kind !== 'recoveryCheck') continue;
      if (counted) day[kind]++;
      const listening = paceKind === 'listeningCheck' || paceKind === 'listeningPractice';
      const paired = listening && isActiveAnswerMs(playbackMs) && isActiveAnswerMs(activeAnswerMs);
      if (isActiveAnswerMs(activeAnswerMs)) {
        const timeKey = listening ? 'listeningTime' : 'answerTime';
        const answerTime = day[timeKey] ??= { attempts: 0, activeMs: 0 };
        answerTime.attempts++;
        answerTime.activeMs += activeAnswerMs;
        if (paired) {
          answerTime.playedAttempts = (answerTime.playedAttempts ?? 0) + 1;
          answerTime.playbackMs = (answerTime.playbackMs ?? 0) + playbackMs;
        }
      }
      if (isActiveAnswerMs(activeReviewMs)) {
        const cardTime = day.cardTime ??= { reviews: 0, activeMs: 0 };
        cardTime.reviews++;
        cardTime.activeMs += activeReviewMs;
      }
      if (isActiveAnswerMs(speechDurationMs)) {
        const speakingTime = day.speakingTime ??= { attempts: 0, speechMs: 0 };
        speakingTime.attempts++;
        speakingTime.speechMs += speechDurationMs;
      }
      const durationMs = speechDurationMs ?? activeAnswerMs ?? activeReviewMs;
      if (paceKind && paceItem && paceVersion && paceId && isActiveAnswerMs(durationMs)) {
        const identity = { date: day.date, item: paceItem, version: paceVersion, at, id: paceId };
        paceSamples.push({ ...identity, kind: paceKind, durationMs });
        if (paired) paceSamples.push({ ...identity, kind: paceKind + 'Total', durationMs: activeAnswerMs + playbackMs });
      }
    }
    for (const { at, status, activeAnswerMs } of delayedResults) {
      const day = dayFor(at);
      if (!day || !delayedStatuses.has(status)) continue;
      const checks = day.delayedChecks ??= {
        independent: 0, assisted: 0, review: 0, incorrect: 0, measured: 0, activeMs: 0,
      };
      checks[status]++;
      if (isActiveAnswerMs(activeAnswerMs)) {
        checks.measured++;
        checks.activeMs += activeAnswerMs;
      }
    }
    const pace = buildStudyPace(paceSamples, { scope, firstWeekDay });
    return { formatVersion: 1, profileId, scope, timeZone, days: [...days.values()], pace };
  }

  return { from, through, summarize };
}

export function openLocalStudyActivity(database, readProfile) {
  const events = database.prepare(`
    SELECT kind, at, activeAnswerMs, activeReviewMs, paceKind, paceItem, paceVersion, paceId, playbackMs, speechDurationMs FROM (
      SELECT CASE mode WHEN 'diagnostic' THEN 'diagnostic' ELSE 'practice' END AS kind,
        created_at AS at, active_answer_ms AS activeAnswerMs, NULL AS activeReviewMs,
        mode AS paceKind, exercise_id AS paceItem, content_version AS paceVersion, request_id AS paceId,
        NULL AS playbackMs, NULL AS speechDurationMs
      FROM attempts
      UNION ALL
      SELECT 'practice', created_at, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL FROM foundation_attempts
      UNION ALL
      SELECT 'practice', created_at, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL FROM transfer_attempts
      UNION ALL
      SELECT 'practice', attempt.created_at, timing.active_ms, NULL, 'topicDelayed',
        attempt.exercise_id, attempt.content_version, attempt.request_id, NULL, NULL
      FROM recovery_transfer_attempts AS attempt
      LEFT JOIN recovery_transfer_answer_times AS timing USING (request_id)
      UNION ALL
      SELECT 'practice', created_at, timing.active_ms, NULL,
        CASE part WHEN 'delayed' THEN 'delayed' ELSE 'guided' END,
        lesson_id || '/' || json_extract(feedback_json, '$.source.fragmentId'), content_version, request_id, NULL, NULL
      FROM lesson_route_events
      LEFT JOIN lesson_route_answer_times AS timing USING (request_id)
      WHERE json_type(feedback_json, '$.source.fragmentId') = 'text'
        AND json_extract(feedback_json, '$.status') IN ('correct', 'incorrect', 'assisted', 'independent', 'review')
      UNION ALL
      SELECT 'practice', created_at, timing.active_ms, NULL,
        CASE WHEN speech.speech_ms IS NOT NULL THEN 'speakingPractice'
          WHEN timing.answer_mode = 'listening' THEN 'listeningPractice' ELSE 'skillPractice' END,
        block_id, content_version, request_id, timing.playback_ms, speech.speech_ms
      FROM recovery_practice_attempts
      LEFT JOIN recovery_practice_answer_times AS timing USING (request_id)
      LEFT JOIN recovery_practice_speech_times AS speech USING (request_id)
      UNION ALL
      SELECT 'diagnostic', created_at, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL
      FROM recovery_events WHERE summary_json IS NOT NULL
      UNION ALL
      SELECT 'recoveryCheck', event.created_at, timing.active_ms, NULL, timing.pace_kind,
        json_extract(event.state_json, '$.feedback.exerciseId'), event.content_version, event.request_id,
        timing.playback_ms, timing.speech_ms
      FROM (
        SELECT request_id, active_ms, playback_ms, NULL AS speech_ms,
          CASE answer_mode WHEN 'listening' THEN 'listeningCheck' ELSE 'recoveryCheck' END AS pace_kind
        FROM recovery_answer_times
        UNION ALL
        SELECT request_id, NULL, NULL, speech_ms, 'speakingCheck' FROM recovery_speech_times
      ) AS timing JOIN recovery_events AS event USING (request_id)
      UNION ALL
      SELECT 'cards', reviewed_at, NULL, timing.active_ms, 'cards', card_id, content_version, review.request_id, NULL, NULL
      FROM flashcard_reviews AS review
      LEFT JOIN flashcard_review_times AS timing USING (request_id)
      WHERE NOT EXISTS (SELECT 1 FROM flashcard_review_undos WHERE review_sequence = review.sequence)
    ) WHERE at BETWEEN ? AND ?
  `);
  const delayedChecks = database.prepare(`
    SELECT event.created_at AS at, json_extract(event.feedback_json, '$.status') AS status,
      timing.active_ms AS activeAnswerMs
    FROM lesson_route_events AS event
    JOIN (
      SELECT lesson_id, content_version, MAX(revision) AS revision
      FROM lesson_route_events
      WHERE part = 'delayed' AND created_at BETWEEN ? AND ?
        AND json_type(feedback_json, '$.source.fragmentId') = 'text'
        AND json_extract(feedback_json, '$.status') IN ('independent', 'assisted', 'review', 'incorrect')
      GROUP BY lesson_id, content_version
    ) AS latest USING (lesson_id, content_version, revision)
    LEFT JOIN lesson_route_answer_times AS timing USING (request_id)
  `);
  const recoveryDelayedChecks = database.prepare(`
    SELECT attempt.created_at AS at, attempt.status AS status, timing.active_ms AS activeAnswerMs
    FROM recovery_transfer_attempts AS attempt
    JOIN (
      SELECT MAX(sequence) AS sequence FROM recovery_transfer_attempts
      WHERE created_at BETWEEN ? AND ?
      GROUP BY topic_id, exercise_id, content_version
    ) AS latest USING (sequence)
    LEFT JOIN recovery_transfer_answer_times AS timing USING (request_id)
  `);
  return ({ from, through }) => {
    database.exec('BEGIN');
    try {
      const result = {
        profileId: readProfile.get().id, scope: 'local',
        events: events.all(from, through),
        delayedResults: [...delayedChecks.all(from, through), ...recoveryDelayedChecks.all(from, through)],
      };
      database.exec('COMMIT');
      return result;
    } finally {
      if (database.isTransaction) database.exec('ROLLBACK');
    }
  };
}
