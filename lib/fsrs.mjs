import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { DefaultScheduler, FSRSVersion, Rating, State } from 'ts-fsrs';
import { FSRS7_DEFAULT_WEIGHTS } from 'ts-fsrs/models/fsrs-7';

const engineVersion = 'v6.0.1';
const model = 'fsrs-7';
const weightsHash = '7b1ade8f792310a739b07be88927f96ba176dba56696bd7f603d79190bf6a9f1';
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const options = Object.freeze({
  version: 'FSRS-7',
  weights: Object.freeze([...FSRS7_DEFAULT_WEIGHTS]),
  desiredRetention: 0.9,
  enableShortTerm: true,
  learningSteps: Object.freeze(['1m', '10m']),
  relearningSteps: Object.freeze(['10m']),
  allowModelOverride: true,
  enableFuzz: false,
  maximumInterval: 36500,
  graduatingInterval: 1,
  clearStatsOnForget: true,
  fractionalDays: true,
});

if (FSRSVersion !== engineVersion || options.weights.length !== 34 || hash(options.weights) !== weightsHash) {
  throw new Error('Версия или веса установленного ts-fsrs не соответствуют конфигурации NihongoAI');
}

const scheduler = await DefaultScheduler(options);
const { version, ...expectedConfig } = options;
const retentionByRating = {
  [Rating.Again]: options.desiredRetention,
  [Rating.Hard]: options.desiredRetention,
  [Rating.Good]: options.desiredRetention,
  [Rating.Easy]: options.desiredRetention,
};
if (scheduler.definition.model.name !== model ||
    !isDeepStrictEqual(scheduler.config, { ...expectedConfig, desiredRetention: retentionByRating })) {
  throw new Error(`Установленный ts-fsrs не поддерживает заданную конфигурацию ${version}`);
}

// Этот порядок полей определяет ID конфигурации, который хранится в SQLite.
const definition = Object.freeze({
  engine: 'ts-fsrs',
  engineVersion,
  model,
  stateFormatVersion: 1,
  options,
  weightsHash,
});
export const fsrsConfig = Object.freeze({ id: hash(definition), definition });

const ratings = Object.freeze({ again: Rating.Again, hard: Rating.Hard, good: Rating.Good, easy: Rating.Easy });
const statusByState = Object.freeze({
  [State.New]: 'new',
  [State.Learning]: 'learning',
  [State.Review]: 'review',
  [State.Relearning]: 'learning',
});

function assertCardId(cardId) {
  if (typeof cardId !== 'string' || cardId.trim().length === 0) {
    throw new TypeError('Требуется непустой идентификатор карточки');
  }
}

function assertDate(value) {
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
    throw new TypeError('Требуется корректная дата FSRS');
  }
}

function parseDate(value, field) {
  if (typeof value !== 'string') throw new TypeError(`Некорректная дата FSRS в поле ${field}`);
  const date = new Date(value);
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== value) {
    throw new TypeError(`Некорректная дата FSRS в поле ${field}`);
  }
  return date;
}

function assertCard(card) {
  const { cardId, state, scheduleStatus, reps, lapses, learningStep, stability, stabilityFast, difficulty,
    lastReviewAt, dueAt, scheduledDays } = card;
  assertCardId(cardId);
  if (!scheduler.schema.card.safeParse(card).success ||
      scheduleStatus !== statusByState[state] ||
      !Number.isSafeInteger(reps) || !Number.isSafeInteger(lapses) || !Number.isSafeInteger(learningStep) ||
      lapses > reps || !Number.isFinite(scheduledDays) || scheduledDays < 0 ||
      (lastReviewAt !== null && dueAt < lastReviewAt)) {
    throw new TypeError('Повреждено сохранённое состояние карточки FSRS');
  }
  const validMemory = state === State.New
    ? lastReviewAt === null && reps === 0 && stability === 0 && stabilityFast === 0 && difficulty === 0
    : lastReviewAt !== null && reps > 0 && stability > 0 && stabilityFast > 0 && difficulty >= 1 && difficulty <= 10;
  if (!validMemory) throw new TypeError('Повреждено сохранённое состояние памяти карточки FSRS');
}

function serializeDates(record) {
  return {
    ...record,
    configId: fsrsConfig.id,
    dueAt: record.dueAt.toISOString(),
    lastReviewAt: record.lastReviewAt?.toISOString() ?? null,
  };
}

export function newSchedule(cardId, now) {
  assertCardId(cardId);
  assertDate(now);
  return serializeDates(scheduler.newCard({ cardId, now }));
}

export function reviewSchedule(state, rating, now) {
  assertDate(now);
  if (typeof rating !== 'string' || !Object.hasOwn(ratings, rating)) {
    throw new TypeError('Недопустимая оценка карточки FSRS');
  }
  if (state?.configId !== fsrsConfig.id) {
    throw new TypeError('Несовместимая конфигурация карточки FSRS');
  }
  const { configId, dueAt, lastReviewAt, ...fields } = state;
  const card = {
    ...fields,
    dueAt: parseDate(dueAt, 'dueAt'),
    lastReviewAt: lastReviewAt === null ? null : parseDate(lastReviewAt, 'lastReviewAt'),
  };
  assertCard(card);
  if (card.lastReviewAt !== null && now < card.lastReviewAt) {
    throw new RangeError('Дата оценки предшествует предыдущей оценке карточки FSRS');
  }
  const { card: updated, revlog } = scheduler.review({ card, grade: ratings[rating], now });
  assertCard(updated);
  return {
    state: serializeDates(updated),
    log: { ...serializeDates(revlog), reviewTime: revlog.reviewTime.toISOString() },
  };
}
