import { newSchedule, reviewSchedule } from './fsrs.mjs';

const ratings = [null, 'again', 'hard', 'good', 'easy'];
const hourMs = 3_600_000;
const dayMs = 24 * hourMs;
const maxTimestamp = Date.parse('9999-12-31T23:59:59.999Z');
const ineligible = reason => ({ status: 'ineligible', reason });
const inRange = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;
const signedInt = value => inRange(value, -2_147_483_648, 2_147_483_647);
const unsignedInt = value => inRange(value, 0, 4_294_967_295);
const isDecimalId = value => typeof value === 'string' && /^(?:0|[1-9]\d*)$/u.test(value);

function isInitialLearning(reviews) {
  return reviews[0]?.kind === 0 && reviews[0].lastInterval === 0;
}

function readHistory(rows, now) {
  let reviews = [];
  let previousTime = 0;
  let issue = null;
  const earlierCounts = [];
  for (const row of rows) {
    if (!isDecimalId(row?.id)) return ineligible('invalid-review-chronology');
    const time = Number(row.id);
    if (!inRange(time, previousTime + 1, now)) return ineligible('invalid-review-chronology');
    previousTime = time;
    if (!inRange(row.kind, 0, 5)) {
      issue ??= 'unsupported-review-kind';
      continue;
    }
    if (!unsignedInt(row.factor) || !signedInt(row.interval) || !signedInt(row.lastInterval) ||
        !inRange(row.ease, row.kind < 4 ? 1 : 0, row.kind < 4 ? 4 : 0)) {
      issue ??= 'invalid-review-event';
      continue;
    }

    if (row.kind === 4 && row.factor === 0) {
      if (row.interval !== 0) {
        issue ??= 'invalid-review-event';
        continue;
      }
      const hasStart = earlierCounts.length > 0 || reviews.length === 0 || isInitialLearning(reviews);
      earlierCounts.push(issue === null && hasStart ? reviews.length : null);
      reviews = [];
      issue = null;
    } else if (row.kind < 4 && (row.kind !== 3 || row.factor !== 0)) {
      reviews.push({ kind: row.kind, lastInterval: row.lastInterval, time, rating: ratings[row.ease] });
    }
  }
  return issue === null ? { reviews, earlierCounts } : ineligible(issue);
}

function matchesRepetitionCount(reps, count, earlierCounts) {
  // Anki can keep the card's counters when it resets a card to New.
  for (let index = earlierCounts.length - 1; count < reps && index >= 0; index--) {
    const earlier = earlierCounts[index];
    if (earlier === null) break;
    count += earlier;
  }
  return reps === count;
}

function timeZoneOffset(formatter, timestamp) {
  const name = formatter.formatToParts(timestamp).find(part => part.type === 'timeZoneName').value;
  if (name === 'GMT') return 0;
  const [, sign, hours, minutes = '0', seconds = '0'] = /^GMT([+-])(\d{2})(?::(\d{2}))?(?::(\d{2}))?$/u.exec(name);
  return (sign === '-' ? -1 : 1) * (Number(hours) * hourMs + Number(minutes) * 60_000 + Number(seconds) * 1000);
}

function dayDueAt(day, collection, options) {
  const { creationSeconds, creationOffsetMinutesWest } = collection;
  const rolloverHour = options.rolloverHour ?? collection.rolloverHour;
  if (creationSeconds == null || creationOffsetMinutesWest == null ||
      rolloverHour == null || options.timeZone == null) {
    return ineligible('missing-source-calendar');
  }
  if (!inRange(creationSeconds, 1, Math.floor(maxTimestamp / 1000)) ||
      !inRange(creationOffsetMinutesWest, -23 * 60, 23 * 60) || !inRange(rolloverHour, 0, 23) ||
      typeof options.timeZone !== 'string' || /^[+-]/u.test(options.timeZone)) {
    return ineligible('invalid-source-calendar');
  }

  let formatter;
  try {
    formatter = new Intl.DateTimeFormat('en-US', { timeZone: options.timeZone, timeZoneName: 'longOffset' });
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return ineligible('invalid-source-calendar');
  }

  // The creation offset anchors the calendar date. The due day's zone offset can differ.
  const creationLocal = creationSeconds * 1000 - creationOffsetMinutesWest * 60_000;
  const wallTime = (Math.floor(creationLocal / dayMs) + day) * dayMs + rolloverHour * hourMs;
  if (!inRange(wallTime, 0, maxTimestamp)) return ineligible('invalid-source-due');
  const offsets = new Set([-dayMs, 0, dayMs].map(delta => timeZoneOffset(formatter, wallTime + delta)));
  const candidates = [...offsets]
    .map(offset => wallTime - offset)
    .filter(time => timeZoneOffset(formatter, time) + time === wallTime);
  if (candidates.length !== 1) return ineligible('ambiguous-source-rollover');
  if (!inRange(candidates[0], 0, maxTimestamp)) return ineligible('invalid-source-due');
  return { time: candidates[0], dueKind: 'day' };
}

export function replayAnkiSchedule(source, collection, cardId, options, now = new Date()) {
  if (options?.sourceVersion !== '26.11' ||
      (collection?.schedulerVersion != null && collection.schedulerVersion !== 2)) {
    return ineligible('unsupported-source-scheduler');
  }
  if (!source || !isDecimalId(source.cardId) || source.cardId === '0' || !isDecimalId(source.originalDeckId) ||
      !signedInt(source.queue) || !signedInt(source.type) || !signedInt(source.originalDue) ||
      !signedInt(source.due) || !unsignedInt(source.reps) || !unsignedInt(source.interval) ||
      !Array.isArray(source.reviews)) {
    return ineligible('invalid-card-schedule');
  }
  if (source.originalDeckId !== '0' || source.queue === 4) return ineligible('active-filtered-card');
  if (source.queue < 0) return ineligible('inactive-source-card');
  if (source.type === 0 && source.queue === 0) return ineligible('new-source-card');
  const isLearning = (source.type === 1 || source.type === 3) && (source.queue === 1 || source.queue === 3);
  const isReview = source.type === 2 && source.queue === 2;
  if (source.originalDue !== 0 || (!isLearning && !isReview)) return ineligible('unsupported-card-schedule');

  const clock = now instanceof Date ? now.getTime() : NaN;
  if (!inRange(clock, 1, maxTimestamp)) return ineligible('invalid-review-chronology');
  const history = readHistory(source.reviews, clock);
  if (history.status === 'ineligible') return history;
  const { reviews, earlierCounts } = history;
  if (reviews.length === 0) return ineligible('empty-review-history');
  if ((!earlierCounts.length && !isInitialLearning(reviews)) ||
      !matchesRepetitionCount(source.reps, reviews.length, earlierCounts)) {
    return ineligible('incomplete-review-history');
  }

  const intraday = source.queue === 1;
  if (intraday && source.due <= 1_000_000_000) return ineligible('invalid-source-due');
  const due = intraday
    ? { time: source.due * 1000, dueKind: 'intraday' }
    : dayDueAt(source.due, collection ?? {}, options);
  if (due.status === 'ineligible') return due;
  if (due.time < reviews.at(-1).time) return ineligible('due-before-last-review');

  let state = newSchedule(cardId, new Date(reviews[0].time));
  for (const { time, rating } of reviews) {
    ({ state } = reviewSchedule(state, rating, new Date(time)));
  }
  const sourceDueAt = new Date(due.time).toISOString();
  return {
    status: 'restorable',
    state: { ...state, dueAt: sourceDueAt },
    replayedReviews: reviews.length,
    omittedEvents: source.reviews.length - reviews.length,
    sourceDueAt,
    dueKind: due.dueKind,
  };
}
