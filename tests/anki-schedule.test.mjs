import assert from 'node:assert/strict';
import test from 'node:test';
import { replayAnkiSchedule } from '../lib/anki-schedule.mjs';
import { newSchedule, reviewSchedule } from '../lib/fsrs.mjs';

const cardId = 'anki:sample';
const now = new Date('2026-12-10T17:00:00.000Z');
const collection = {
  creationSeconds: 1795899600,
  creationOffsetMinutesWest: -420,
  rolloverHour: null,
  schedulerVersion: null,
};
const options = { sourceVersion: '26.11', timeZone: 'Asia/Krasnoyarsk', rolloverHour: 4 };

function row(id, ease, kind, factor, interval, lastInterval) {
  return { id: String(id), ease, kind, factor, interval, lastInterval };
}

function source(fields) {
  return {
    cardId: '1796921634834', type: 1, queue: 1, due: 1796921699, reps: 1, interval: 0,
    originalDue: 0, originalDeckId: '0',
    reviews: [row(1796921634878, 1, 0, 0, -60, 0)],
    ...fields,
  };
}

function replay(input, config = options, metadata = collection) {
  return replayAnkiSchedule(input, metadata, cardId, config, now);
}

function expectedState(reviews, dueAt) {
  let state = newSchedule(cardId, new Date(reviews[0][0]));
  for (const [timestamp, rating] of reviews) {
    state = reviewSchedule(state, rating, new Date(timestamp)).state;
  }
  return { ...state, dueAt };
}

test('физические образцы Anki 26.11 сохраняют сроки очередей 1, 2 и 3 при replay в FSRS-7', () => {
  const cases = [
    [source(), '2026-12-10T16:54:59.000Z', 'intraday', 'again'],
    [source({
      queue: 3, due: 12, reviews: [row(1796921634895, 2, 0, 0, 1, 0)],
    }), '2026-12-10T21:00:00.000Z', 'day', 'hard'],
    [source({
      queue: 3, due: 12, reviews: [row(1796921634911, 3, 0, 0, 1, 0)],
    }), '2026-12-10T21:00:00.000Z', 'day', 'good'],
    [source({
      type: 2, queue: 2, due: 14, interval: 3, reviews: [row(1796921634926, 4, 0, 2500, 3, 0)],
    }), '2026-12-12T21:00:00.000Z', 'day', 'easy'],
  ];
  for (const [input, sourceDueAt, dueKind, rating] of cases) {
    const config = dueKind === 'intraday' ? { sourceVersion: '26.11' } : options;
    const metadata = dueKind === 'intraday' ? {} : collection;
    assert.deepEqual(replay(input, config, metadata), {
      status: 'restorable',
      state: expectedState([[Number(input.reviews[0].id), rating]], sourceDueAt),
      replayedReviews: 1,
      omittedEvents: 0,
      sourceDueAt,
      dueKind,
    });
  }
});

test('обычная переучка, ранняя оценка и ручной срок учитываются по назначению событий', () => {
  const input = source({
    type: 2, queue: 2, due: 19, reps: 4, interval: 8,
    reviews: [
      row(1796921784098, 4, 0, 2500, 5, 0),
      row(1796921784200, 1, 1, 2300, -600, 5),
      row(1796921784216, 3, 2, 2300, 1, -600),
      row(1796921784217, 3, 3, 0, 0, 1),
      row(1796921784218, 2, 3, 2300, 2, 1),
      row(1796921784219, 0, 4, 2300, 8, 2),
      row(1796921784220, 0, 5, 2300, 8, 8),
    ],
  });
  const sourceDueAt = '2026-12-17T21:00:00.000Z';
  const result = replay(input);
  assert.deepEqual(result, {
    status: 'restorable',
    state: expectedState([
      [1796921784098, 'easy'], [1796921784200, 'again'], [1796921784216, 'good'],
      [1796921784218, 'hard'],
    ], sourceDueAt),
    replayedReviews: 4,
    omittedEvents: 3,
    sourceDueAt,
    dueKind: 'day',
  });
  const next = reviewSchedule(result.state, 'good', new Date(result.sourceDueAt));
  assert.equal(next.state.reps, 5);
  assert.equal(next.log.dueAt, sourceDueAt);
});

test('последний явный сброс начинает replay заново при сброшенном или сохранённом счётчике Anki', () => {
  const input = source({
    queue: 3, due: 12,
    reviews: [
      row(1796921634975, 4, 0, 2500, 3, 0),
      row(1796921635027, 0, 4, 0, 0, 3),
      row(1796921635041, 3, 0, 0, 1, 0),
    ],
  });
  for (const reps of [1, 2]) {
    const result = replay({ ...input, reps });
    assert.equal(result.status, 'restorable');
    assert.equal(result.replayedReviews, 1);
    assert.equal(result.omittedEvents, 2);
    assert.deepEqual(result.state, expectedState([[1796921635041, 'good']], result.sourceDueAt));
  }
  assert.deepEqual(replay({ ...input, reps: 3 }), { status: 'ineligible', reason: 'incomplete-review-history' });
  const resetAfterOldHistory = source({
    type: 2, queue: 2, due: 14, interval: 3,
    reviews: [
      row(1796921634975, 4, 9, 2500, 3, 0),
      row(1796921635027, 0, 4, 0, 0, 3),
      row(1796921635033, 0, 4, 2500, 3, 0),
      row(1796921635041, 3, 1, 2500, 3, 3),
    ],
  });
  const recovered = replay(resetAfterOldHistory);
  assert.equal(recovered.status, 'restorable');
  assert.equal(recovered.omittedEvents, 3);
  assert.deepEqual(recovered.state, expectedState([[1796921635041, 'good']], recovered.sourceDueAt));
  assert.deepEqual(replay({ ...resetAfterOldHistory, reps: 2 }), {
    status: 'ineligible', reason: 'incomplete-review-history',
  });
});

test('дневной срок привязан к дате создания и использует смещение зоны в день повторения', () => {
  const input = source({
    type: 2, queue: 2, due: 2, interval: 2,
    reviews: [row(Date.parse('2026-03-06T15:00:00Z'), 4, 0, 2500, 2, 0)],
  });
  const metadata = {
    creationSeconds: Date.parse('2026-03-07T04:30:00Z') / 1000,
    creationOffsetMinutesWest: 300,
    rolloverHour: 4,
    schedulerVersion: 2,
  };
  const config = { sourceVersion: '26.11', timeZone: 'America/New_York' };
  assert.equal(replay(input, config, metadata).sourceDueAt, '2026-03-08T08:00:00.000Z');
  assert.equal(replay(input, { ...config, rolloverHour: 23 }, metadata).sourceDueAt, '2026-03-09T03:00:00.000Z');
  assert.deepEqual(replay(input, { ...config, rolloverHour: 2 }, metadata), {
    status: 'ineligible', reason: 'ambiguous-source-rollover',
  });
  const autumn = {
    ...metadata, creationSeconds: Date.parse('2026-10-30T16:00:00Z') / 1000,
    creationOffsetMinutesWest: 240,
  };
  assert.deepEqual(replay(input, { ...config, rolloverHour: 1 }, autumn), {
    status: 'ineligible', reason: 'ambiguous-source-rollover',
  });
  const recent = { ...metadata, creationSeconds: Date.parse('2026-03-10T12:00:00Z') / 1000 };
  assert.equal(replay({ ...input, due: -2 }, config, recent).sourceDueAt, '2026-03-08T08:00:00.000Z');
});

test('неполные и противоречивые исходные данные исключают перенос расписания', () => {
  const cases = [
    [source({ queue: -1 }), options, collection, 'inactive-source-card'],
    [source({ originalDeckId: '23' }), options, collection, 'active-filtered-card'],
    [source({ type: 0, queue: 0 }), options, collection, 'new-source-card'],
    [source({ type: 2, queue: 1 }), options, collection, 'unsupported-card-schedule'],
    [source(), {}, collection, 'unsupported-source-scheduler'],
    [source(), options, { ...collection, schedulerVersion: 1 }, 'unsupported-source-scheduler'],
    [source({ reviews: [] }), options, collection, 'empty-review-history'],
    [source({ reps: 2 }), options, collection, 'incomplete-review-history'],
    [source({ reviews: [row(1796921634878, 1, 0, 0, -60, -10)] }), options, collection, 'incomplete-review-history'],
    [source({ reviews: [row(1796921634878, 1, 9, 0, -60, 0)] }), options, collection, 'unsupported-review-kind'],
    [source({ reviews: [row(1796921634878, 0, 0, 0, -60, 0)] }), options, collection, 'invalid-review-event'],
    [source({ reviews: [row(1796921634878, 4, 4, 0, 0, 3)] }), options, collection, 'invalid-review-event'],
    [source({ reviews: [row(1796921634878, 1, 0, 0, -60, 0), row(1796921634878, 3, 0, 0, -60, -60)] }),
      options, collection, 'invalid-review-chronology'],
    [source({ reviews: [row(now.getTime() + 1, 1, 0, 0, -60, 0)] }), options, collection, 'invalid-review-chronology'],
    [source({ due: 1796921634 }), options, collection, 'due-before-last-review'],
    [source({ due: 12 }), options, collection, 'invalid-source-due'],
    [source({ queue: 3, due: 12 }), { sourceVersion: '26.11' }, collection, 'missing-source-calendar'],
    [source({ queue: 3, due: 12 }), options, { ...collection, creationOffsetMinutesWest: null }, 'missing-source-calendar'],
    [source({ queue: 3, due: 12 }), { ...options, timeZone: 'Not/A_Timezone' }, collection, 'invalid-source-calendar'],
  ];
  for (const [input, config, metadata, reason] of cases) {
    assert.deepEqual(replay(input, config, metadata), { status: 'ineligible', reason });
  }
});
