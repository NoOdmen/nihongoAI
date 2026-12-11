const dayMs = 24 * 60 * 60 * 1000;
const periodDays = 30;
const activityKinds = new Set(['practice', 'diagnostic', 'cards']);

export function isActiveAnswerMs(value) {
  return Number.isSafeInteger(value) && value >= 1 && value <= 900_000;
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
  // The range covers the earliest calendar day in any supported time zone.
  const from = new Date(firstDay - dayMs).toISOString();
  const through = now.toISOString();
  const cutoff = now.getTime();

  function summarize({ profileId, scope, events }) {
    const days = new Map(Array.from({ length: periodDays }, (_, index) => {
      const date = new Date(firstDay + index * dayMs).toISOString().slice(0, 10);
      return [date, { date, practice: 0, diagnostic: 0, cards: 0 }];
    }));
    for (const { kind, at, activeAnswerMs, activeReviewMs } of events) {
      const time = Date.parse(at);
      if (!activityKinds.has(kind) || !Number.isFinite(time) || time > cutoff) continue;
      const day = days.get(dateFormat.format(time));
      if (!day) continue;
      day[kind]++;
      if (isActiveAnswerMs(activeAnswerMs)) {
        const answerTime = day.answerTime ??= { attempts: 0, activeMs: 0 };
        answerTime.attempts++;
        answerTime.activeMs += activeAnswerMs;
      }
      if (isActiveAnswerMs(activeReviewMs)) {
        const cardTime = day.cardTime ??= { reviews: 0, activeMs: 0 };
        cardTime.reviews++;
        cardTime.activeMs += activeReviewMs;
      }
    }
    return { formatVersion: 1, profileId, scope, timeZone, days: [...days.values()] };
  }

  return { from, through, summarize };
}

export function openLocalStudyActivity(database, readProfile) {
  const events = database.prepare(`
    SELECT kind, at, activeAnswerMs, activeReviewMs FROM (
      SELECT CASE mode WHEN 'diagnostic' THEN 'diagnostic' ELSE 'practice' END AS kind,
        created_at AS at, active_answer_ms AS activeAnswerMs, NULL AS activeReviewMs
      FROM attempts
      UNION ALL
      SELECT 'practice', created_at, NULL, NULL FROM foundation_attempts
      UNION ALL
      SELECT 'practice', created_at, NULL, NULL FROM transfer_attempts
      UNION ALL
      SELECT 'practice', created_at, timing.active_ms, NULL FROM lesson_route_events
      LEFT JOIN lesson_route_answer_times AS timing USING (request_id)
      WHERE json_type(feedback_json, '$.source.fragmentId') = 'text'
        AND json_extract(feedback_json, '$.status') IN ('correct', 'incorrect', 'assisted', 'independent', 'review')
      UNION ALL
      SELECT 'practice', created_at, NULL, NULL FROM recovery_practice_attempts
      UNION ALL
      SELECT 'diagnostic', created_at, NULL, NULL FROM recovery_events WHERE summary_json IS NOT NULL
      UNION ALL
      SELECT 'cards', reviewed_at, NULL, timing.active_ms FROM flashcard_reviews AS review
      LEFT JOIN flashcard_review_times AS timing USING (request_id)
      WHERE NOT EXISTS (SELECT 1 FROM flashcard_review_undos WHERE review_sequence = review.sequence)
    ) WHERE at BETWEEN ? AND ?
  `);
  return ({ from, through }) => ({
    profileId: readProfile.get().id, scope: 'local', events: events.iterate(from, through),
  });
}
