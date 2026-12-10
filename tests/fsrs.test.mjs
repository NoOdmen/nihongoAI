import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { fsrsConfig, newSchedule, reviewSchedule } from '../lib/fsrs.mjs';

const start = '2026-01-01T00:00:00.000Z';
const cardId = 'original:starter-card';
const jsonRoundTrip = value => JSON.parse(JSON.stringify(value));
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const freshCard = () => newSchedule(cardId, new Date(start));

function assertMemory(card, stability, stabilityFast, difficulty) {
  for (const [field, expected] of Object.entries({ stability, stabilityFast, difficulty })) {
    assert.ok(Math.abs(card[field] - expected) <= 1e-8, `${field}: ${card[field]} ≠ ${expected}`);
  }
}

test('конфигурация FSRS-7 хранит полный набор параметров и имеет постоянный ID', () => {
  const { engine, engineVersion, model, stateFormatVersion, options, weightsHash } = fsrsConfig.definition;
  assert.equal(engine, 'ts-fsrs');
  assert.equal(engineVersion, 'v6.0.1');
  assert.equal(model, 'fsrs-7');
  assert.equal(stateFormatVersion, 1);
  const { weights, ...rules } = options;
  assert.equal(weights.length, 34);
  assert.equal(weightsHash, '7b1ade8f792310a739b07be88927f96ba176dba56696bd7f603d79190bf6a9f1');
  assert.equal(hash(weights), weightsHash);
  assert.deepEqual(rules, {
    version: 'FSRS-7',
    desiredRetention: 0.9,
    enableShortTerm: true,
    learningSteps: ['1m', '10m'],
    relearningSteps: ['10m'],
    allowModelOverride: true,
    enableFuzz: false,
    maximumInterval: 36500,
    graduatingInterval: 1,
    clearStatsOnForget: true,
    fractionalDays: true,
  });
  assert.equal(fsrsConfig.id, '3a023d5b54ce56eabc810487b33c4ea3f9d083b898e3f66fbe82d26b3da53f40');
  assert.equal(hash(jsonRoundTrip(fsrsConfig.definition)), fsrsConfig.id);
  for (const value of [fsrsConfig, fsrsConfig.definition, options, weights, options.learningSteps, options.relearningSteps]) {
    assert.ok(Object.isFrozen(value));
  }
});

test('новая карточка сохраняет время открытия и null для предыдущей оценки', () => {
  assert.deepEqual(jsonRoundTrip(freshCard()), {
    cardId,
    configId: fsrsConfig.id,
    state: 0,
    scheduleStatus: 'new',
    dueAt: start,
    lastReviewAt: null,
    stability: 0,
    stabilityFast: 0,
    difficulty: 0,
    reps: 0,
    lapses: 0,
    scheduledDays: 0,
    learningStep: 0,
  });
});

test('четыре первые оценки дают эталонные переходы FSRS-7', () => {
  const fixtures = [
    ['again', 1, 1, 'learning', '2026-01-01T00:01:00.000Z', 0.1104, 0.08832, 6.1686],
    ['hard', 2, 1, 'learning', '2026-01-01T14:20:20.645Z', 2.2395, 1.7916, 5.26127831],
    ['good', 3, 2, 'review', '2026-01-05T18:39:55.164Z', 3.9221, 3.13768, 3.53072398],
    ['easy', 4, 2, 'review', '2026-02-23T20:52:05.937Z', 11.7841, 9.42728, 1],
  ];
  const initial = Object.freeze(freshCard());
  for (const [rating, grade, status, scheduleStatus, dueAt, ...memory] of fixtures) {
    const { state, log } = reviewSchedule(initial, rating, new Date(start));
    assert.deepEqual([state.state, state.scheduleStatus, state.dueAt, state.lastReviewAt, state.reps, state.lapses],
      [status, scheduleStatus, dueAt, start, 1, 0]);
    assertMemory(state, ...memory);
    assert.deepEqual([log.rating, log.state, log.scheduleStatus, log.dueAt, log.lastReviewAt, log.reviewTime],
      [grade, 0, 'new', start, null, start]);
    assert.equal(state.configId, fsrsConfig.id);
    assert.equal(log.configId, fsrsConfig.id);
    assert.deepEqual(jsonRoundTrip({ state, log }), { state, log });
  }
});

test('повтор после Again остаётся на втором шаге обучения', () => {
  const first = reviewSchedule(freshCard(), 'again', new Date(start)).state;
  const { state, log } = reviewSchedule(jsonRoundTrip(first), 'good', new Date(first.dueAt));
  assert.deepEqual([state.state, state.learningStep, state.dueAt, state.reps, state.lapses],
    [1, 1, '2026-01-01T00:28:28.020Z', 2, 0]);
  assert.deepEqual([log.rating, log.state, log.dueAt, log.lastReviewAt, log.reviewTime],
    [3, 1, first.dueAt, start, '2026-01-01T00:01:00.000Z']);
  assertMemory(state, 0.41502251, 10.26968277, 6.109214);
});

test('просрочка и повторное обучение воспроизводятся из JSON', () => {
  const fixtures = [
    ['good', start, '2026-01-05T18:39:55.164Z', 2, 'review', 0, 3.9221, 3.13768, 3.53072398],
    ['good', '2026-01-05T18:39:55.164Z', '2026-01-31T22:40:53.903Z', 2, 'review', 0,
      10.93837435, 175.07668401, 3.49771674],
    ['good', '2026-02-03T22:40:53.903Z', '2026-05-11T02:51:16.273Z', 2, 'review', 0,
      31.67669873, 611.93126131, 3.46503957],
    ['again', '2026-05-11T02:51:16.273Z', '2026-05-11T20:04:26.276Z', 3, 'learning', 1,
      5.40895995, 1.27188085, 8.72439952],
    ['good', '2026-05-11T20:04:26.276Z', '2026-05-14T21:45:15.455Z', 2, 'review', 1,
      8.35690357, 34.54645159, 8.63945553],
  ];
  let card = freshCard();
  for (const [index, [rating, time, dueAt, status, scheduleStatus, lapses, ...memory]] of fixtures.entries()) {
    const { state, log } = reviewSchedule(jsonRoundTrip(card), rating, new Date(time));
    assert.deepEqual([state.state, state.scheduleStatus, state.dueAt, state.lastReviewAt, state.reps, state.lapses],
      [status, scheduleStatus, dueAt, time, index + 1, lapses]);
    assert.deepEqual([log.dueAt, log.lastReviewAt, log.reviewTime],
      [card.dueAt, card.lastReviewAt, time]);
    assert.equal(log.rating, rating === 'again' ? 1 : 3);
    assertMemory(state, ...memory);
    card = state;
  }
});

test('планировщик отклоняет несовместимые конфигурации, повреждённые состояния и неверные оценки', () => {
  const now = new Date(start);
  const card = freshCard();
  assert.throws(() => newSchedule(' ', now), /идентификатор/u);
  assert.throws(() => newSchedule(cardId, start), /дата/u);
  assert.throws(() => reviewSchedule(card, 'again', new Date(NaN)), /дата/u);
  for (const rating of ['invalid', 'constructor', 3, null]) {
    assert.throws(() => reviewSchedule(card, rating, now), /оценка/u);
  }
  assert.throws(() => reviewSchedule(null, 'easy', now), /конфигурация/u);
  assert.throws(() => reviewSchedule({ ...card, configId: 'old' }, 'easy', now), /конфигурация/u);
  for (const fields of [
    { dueAt: '2026-02-30T00:00:00.000Z' },
    { dueAt: '2026-01-01T00:00:00' },
    { lastReviewAt: undefined },
    { state: 2 },
    { lapses: 1 },
    { reps: 1 },
    { stability: 0.1 },
    { stabilityFast: NaN },
    { scheduledDays: undefined },
    { learningStep: -1 },
  ]) {
    assert.throws(() => reviewSchedule({ ...card, ...fields }, 'easy', now), TypeError);
  }
  const learning = reviewSchedule(card, 'again', now).state;
  assert.throws(() => reviewSchedule({ ...learning, lastReviewAt: null }, 'good', now), /состояние/u);
  assert.throws(() => reviewSchedule(learning, 'good', new Date(now.getTime() - 1)), /предшествует/u);
});

test('расчёт с явным UTC-временем совпадает в разных системных зонах', () => {
  const moduleUrl = new URL('../lib/fsrs.mjs', import.meta.url).href;
  const script = `
    import { newSchedule, reviewSchedule } from ${JSON.stringify(moduleUrl)};
    const now = new Date('2026-01-01T00:00:00.000Z');
    const first = reviewSchedule(newSchedule('test', now), 'again', now);
    const result = reviewSchedule(first.state, 'good', new Date(first.state.dueAt));
    console.log(JSON.stringify(result));
  `;
  const outputs = ['UTC', 'Asia/Krasnoyarsk'].map(TZ => {
    const { status, stderr, stdout } = spawnSync(process.execPath, ['--input-type=module', '--eval', script], {
      env: { ...process.env, TZ },
      encoding: 'utf8',
    });
    assert.equal(status, 0, stderr);
    return JSON.parse(stdout);
  });
  assert.deepEqual(...outputs);
  assert.equal(outputs[0].state.dueAt, '2026-01-01T00:28:28.020Z');
});
