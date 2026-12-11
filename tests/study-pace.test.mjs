import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildStudyPace } from '../lib/study-pace.mjs';

const firstWeekDay = '2026-12-05';
const local = { scope: 'local', firstWeekDay };
const classic = { scope: 'classic', firstWeekDay };
const sample = (item, date, durationMs, extra = {}) => ({
  kind: 'lesson', item, version: 'v1', date, at: date + 'T11:00:00.000Z',
  id: item, durationMs, ...extra,
});
const row = (result, days, kind = 'lesson') => result.periods[days].find(entry => entry.kind === kind);

test('темп использует первый замер в каждом периоде и считает новые версии отдельно', () => {
  const samples = [
    sample('a', '2026-12-04', 250),
    sample('a', firstWeekDay, 100),
    sample('a', '2026-12-08', 999, { id: 'later-a' }),
    sample('a', '2026-12-06', 200, { version: 'v2', id: 'a-v2' }),
    sample('b', firstWeekDay, 300),
    sample('c', '2026-12-07', 400),
    sample('d', '2026-12-11', 500),
  ];
  const result = buildStudyPace(samples, local);
  assert.deepEqual(row(result, 7), {
    kind: 'lesson', samples: 5, days: 4, estimate: { medianMs: 300, lowerMs: 200, upperMs: 400 },
  });
  assert.deepEqual(row(result, 30), {
    kind: 'lesson', samples: 5, days: 5, estimate: { medianMs: 300, lowerMs: 250, upperMs: 400 },
  });
  assert.deepEqual(buildStudyPace([...samples].reverse(), local), result);
});

test('темп разрешает совпадение времени по идентификатору и округляет интерполированные квартили', () => {
  const samples = [
    sample('same', firstWeekDay, 900, { id: 'b' }),
    sample('same', firstWeekDay, 10, { id: 'a' }),
    sample('next', firstWeekDay, 12),
    sample('third', '2026-12-06', 20),
    sample('fourth', '2026-12-06', 29),
    sample('fifth', '2026-12-07', 40),
    sample('sixth', '2026-12-07', 50),
  ];
  const result = buildStudyPace(samples, local);
  assert.deepEqual(row(result, 7).estimate, { medianMs: 25, lowerMs: 14, upperMs: 37 });
  assert.deepEqual(buildStudyPace([...samples].reverse(), local), result);
});

test('темп требует пять разных заданий в три разных дня', () => {
  const sameDay = Array.from({ length: 5 }, (_, i) => sample('item-' + i, '2026-12-05', 250));
  const fourItems = [
    ...sameDay.slice(0, 2),
    sample('item-2', '2026-12-06', 250),
    sample('item-3', '2026-12-07', 250),
    sample('item-3', '2026-12-08', 300, { id: 'retry' }),
  ];
  assert.deepEqual(row(buildStudyPace(sameDay, local), 7), { kind: 'lesson', samples: 5, days: 1, estimate: null });
  assert.deepEqual(row(buildStudyPace(fourItems, local), 7), { kind: 'lesson', samples: 4, days: 3, estimate: null });
});

test('тематические проверки имеют отдельные замеры от проверок пошаговых уроков', () => {
  const topicSamples = [
    sample('shared', firstWeekDay, 100, { kind: 'topicDelayed' }),
    sample('shared', '2026-12-06', 250, { kind: 'topicDelayed', id: 'later-shared' }),
    sample('shared', '2026-12-06', 200, { kind: 'topicDelayed', id: 'current-shared', version: 'v2' }),
    sample('next', '2026-12-07', 300, { kind: 'topicDelayed' }),
    sample('third', '2026-12-07', 400, { kind: 'topicDelayed' }),
  ];
  const companion = [
    sample('shared', firstWeekDay, 2000, { kind: 'delayed' }),
    sample('fifth', '2026-12-07', 4000, { kind: 'delayed' }),
  ];
  const incomplete = buildStudyPace([...topicSamples, ...companion], local);
  assert.deepEqual(row(incomplete, 7, 'topicDelayed'), { kind: 'topicDelayed', samples: 4, days: 3, estimate: null });
  const complete = buildStudyPace([
    ...topicSamples, ...companion, sample('fifth', '2026-12-07', 500, { kind: 'topicDelayed' }),
  ], local);
  for (const days of [7, 30]) {
    assert.deepEqual(row(complete, days, 'topicDelayed'), {
      kind: 'topicDelayed', samples: 5, days: 3,
      estimate: { medianMs: 300, lowerMs: 200, upperMs: 400 },
    });
    assert.deepEqual(row(complete, days, 'delayed'), { kind: 'delayed', samples: 2, days: 2, estimate: null });
  }
});

test('отчёт возвращает поддерживаемые виды в фиксированном порядке, включая пустые', () => {
  const samples = [sample('shared', firstWeekDay, 500, { kind: 'guided' }),
    sample('shared', firstWeekDay, 300, { kind: 'diagnostic' })];
  const localPace = buildStudyPace(samples, local);
  const classicPace = buildStudyPace(samples, classic);
  assert.equal(localPace.minimumSamples, 5);
  assert.equal(localPace.minimumDays, 3);
  for (const span of [7, 30]) {
    assert.deepEqual(localPace.periods[span].map(({ kind }) => kind),
      ['lesson', 'diagnostic', 'review', 'guided', 'delayed', 'topicDelayed', 'skillPractice', 'recoveryCheck',
        'listeningPractice', 'listeningCheck', 'listeningPracticeTotal', 'listeningCheckTotal',
        'speakingPractice', 'speakingCheck', 'cards']);
    assert.deepEqual(classicPace.periods[span].map(({ kind }) => kind), ['lesson', 'diagnostic', 'review']);
    assert.deepEqual(row(localPace, span, 'cards'), { kind: 'cards', samples: 0, days: 0, estimate: null });
    assert.deepEqual(row(localPace, span, 'guided'), { kind: 'guided', samples: 1, days: 1, estimate: null });
    assert.deepEqual(row(classicPace, span, 'diagnostic'), { kind: 'diagnostic', samples: 1, days: 1, estimate: null });
  }
});
