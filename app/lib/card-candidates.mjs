import { createHash } from 'node:crypto';
import { fsrsConfig, newSchedule } from './fsrs.mjs';

const defaultDailyLimit = 20;
const dayMs = 86_400_000;
const candidatePrefix = 'candidate-';
const normalize = text => text.normalize('NFKC').trim().replace(/\s+/gu, ' ');
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const normalizedPair = (prompt, answer) => [normalize(prompt), normalize(answer)];

function withReadingOrigin({ readingOrigin, ...row }) {
  return readingOrigin ? { ...row, reading: JSON.parse(readingOrigin) } : row;
}

function candidateRevision(row) {
  return digest([row.prompt, row.answer, row.source_version, row.lesson_id, row.source_label,
    row.introduced_by_attempt, row.offered_at, row.reading_origin_json]);
}

function publicCandidate(row) {
  return withReadingOrigin({ id: row.id, prompt: row.prompt, answer: row.answer, lessonId: row.lesson_id,
    sourceLabel: row.source_label, readingOrigin: row.reading_origin_json, candidateRevision: candidateRevision(row) });
}

function firstReadingOffers(offers) {
  const firstOffers = new Map();
  for (const offer of offers) {
    const id = candidatePrefix + digest(normalizedPair(offer.prompt, offer.answer));
    if (!firstOffers.has(id)) firstOffers.set(id, { ...offer, origin: JSON.stringify(offer.reading) });
  }
  return firstOffers;
}

function lessonSources(lesson) {
  const examples = lesson.examples.map(({ ja, ru }) => ({
    prompt: ja, answer: ru, sourceLabel: `Пример из урока «${lesson.title}»`,
  }));
  const rules = lesson.points.map(({ pattern, explanation }) => ({
    prompt: pattern, answer: explanation, sourceLabel: `Правило из урока «${lesson.title}»`,
  }));
  return [...examples, ...rules].flatMap(source => {
    if (typeof source.prompt !== 'string' || typeof source.answer !== 'string') return [];
    const pair = normalizedPair(source.prompt, source.answer);
    return pair.every(Boolean) ? [{ ...source, id: candidatePrefix + digest(pair) }] : [];
  });
}

export function openCardCandidates(database, course) {
  const currentProfile = database.prepare('SELECT id FROM profile_metadata WHERE singleton = 1');
  const matchesProfile = profileId => profileId === undefined || currentProfile.get()?.id === profileId;
  const sources = new Map(course.lessons.map(lesson => [lesson.id, lessonSources(lesson)]));
  const insertCandidate = database.prepare(`INSERT INTO flashcard_candidates
    (id, prompt, answer, source_version, lesson_id, source_label, introduced_by_attempt, offered_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`);
  const insertReadingCandidate = database.prepare(`INSERT INTO flashcard_candidates
    (id, prompt, answer, source_version, source_label, offered_at, reading_origin_json)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET source_version = excluded.source_version, source_label = excluded.source_label,
      offered_at = excluded.offered_at, reading_origin_json = excluded.reading_origin_json
    WHERE decision IS NULL AND reading_origin_json IS NOT NULL AND reading_origin_json <> excluded.reading_origin_json`);
  const pending = database.prepare(`SELECT * FROM flashcard_candidates WHERE decision IS NULL
      AND (reading_origin_json IS NULL OR reading_origin_json IN (SELECT value FROM json_each(?)))
    ORDER BY offered_at, id LIMIT ? OFFSET ?`);
  const getCandidate = database.prepare('SELECT * FROM flashcard_candidates WHERE id = ?');
  const writeDecision = database.prepare(`UPDATE flashcard_candidates SET decision = ?, decided_at = ?, card_id = ?
    WHERE id = ? AND decision IS NULL`);
  const exportRows = database.prepare(`SELECT id, prompt, answer, source_version AS sourceVersion,
    lesson_id AS lessonId, source_label AS sourceLabel, introduced_by_attempt AS introducedByAttempt, offered_at AS offeredAt,
    decision, decided_at AS decidedAt, card_id AS cardId, reading_origin_json AS readingOrigin
    FROM flashcard_candidates ORDER BY offered_at, id`);
  const preference = database.prepare('SELECT daily_limit AS dailyLimit FROM flashcard_candidate_preferences WHERE singleton = 1');
  const setPreference = database.prepare(`INSERT INTO flashcard_candidate_preferences (singleton, daily_limit) VALUES (1, ?)
    ON CONFLICT(singleton) DO UPDATE SET daily_limit = excluded.daily_limit`);
  const countActivated = database.prepare(`SELECT count(*) AS total FROM flashcard_candidates
    WHERE decision = 'approved' AND decided_at >= ? AND decided_at < ?`);
  const countDue = database.prepare(`SELECT
    CASE WHEN due_at < ? THEN ? ELSE substr(due_at, 1, 10) END AS date, count(*) AS due
    FROM flashcards WHERE paused_at IS NULL AND due_at < ? GROUP BY date`);
  const cardTexts = database.prepare('SELECT prompt, answer FROM flashcards');
  const addConfig = database.prepare(`INSERT INTO fsrs_configs (id, definition_json) VALUES (?, ?)
    ON CONFLICT(id) DO NOTHING`);
  const addCard = database.prepare(`INSERT INTO flashcards
    (id, content_version, prompt, answer, linked_lesson_id, source_label, config_id, due_at, state_json, revision, origin_kind)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'manual') ON CONFLICT(id) DO NOTHING`);
  const readRequest = database.prepare('SELECT action, fingerprint, result_json FROM card_mutation_requests WHERE request_id = ?');
  const insertRequest = database.prepare(`INSERT INTO card_mutation_requests
    (request_id, action, fingerprint, result_json) VALUES (?, ?, ?, ?)`);
  const lastLimitRequest = database.prepare(`SELECT rowid AS revision FROM card_mutation_requests
    WHERE action = 'candidate-set-limit' ORDER BY rowid DESC LIMIT 1`);
  const reviewRequest = database.prepare(`SELECT 1 FROM flashcard_reviews WHERE request_id = ?
    UNION ALL SELECT 1 FROM flashcard_review_corrections WHERE request_id = ?
    UNION ALL SELECT 1 FROM flashcard_review_undos WHERE request_id = ? LIMIT 1`);
  const dailyLimit = () => preference.get()?.dailyLimit ?? defaultDailyLimit;
  const limitRevision = () => lastLimitRequest.get()?.revision ?? 0;

  function offer(lessonId, attemptId, now) {
    const time = now.toISOString();
    for (const { id, prompt, answer, sourceLabel } of sources.get(lessonId) ?? []) {
      insertCandidate.run(id, prompt, answer, course.version, lessonId, sourceLabel, attemptId, time);
    }
  }

  function workload(now) {
    const today = now.toISOString().slice(0, 10);
    const midnight = new Date(`${today}T00:00:00.000Z`).getTime();
    const boundaries = Array.from({ length: 8 }, (_, day) => new Date(midnight + day * dayMs).toISOString());
    const dueByDate = new Map(countDue.all(boundaries[0], today, boundaries[7]).map(({ date, due }) => [date, due]));
    const forecast = boundaries.slice(0, 7).map(boundary => {
      const date = boundary.slice(0, 10);
      return { date, due: dueByDate.get(date) ?? 0 };
    });
    const limit = dailyLimit();
    const activatedToday = countActivated.get(boundaries[0], boundaries[1]).total;
    const dueToday = forecast[0].due;
    const remaining = Math.max(0, Math.min(limit - activatedToday, limit - dueToday));
    return { dailyLimit: limit, activatedToday, dueToday, remaining, forecast };
  }

  function list({ offset = 0, limit = 20 } = {}, now = new Date(), readingOffers = [], profileId) {
    const offers = firstReadingOffers(readingOffers);
    database.exec(offers.size ? 'BEGIN IMMEDIATE' : 'BEGIN');
    try {
      if (!matchesProfile(profileId)) return { error: 'stale_session' };
      for (const [id, { prompt, answer, sourceLabel, offeredAt, reading, origin }] of offers) {
        insertReadingCandidate.run(id, prompt, answer, reading.version, sourceLabel, offeredAt, origin);
      }
      const candidates = pending.all(JSON.stringify([...offers.values()].map(({ origin }) => origin)), limit + 1, offset);
      const hasMore = candidates.length > limit;
      if (hasMore) candidates.pop();
      const result = { candidates: candidates.map(publicCandidate), hasMore, workload: workload(now), limitRevision: limitRevision() };
      database.exec('COMMIT');
      return result;
    } finally {
      if (database.isTransaction) database.exec('ROLLBACK');
    }
  }

  function createApproved(candidate, now) {
    const [prompt, answer] = normalizedPair(candidate.prompt, candidate.answer);
    for (const existing of cardTexts.iterate()) {
      const [existingPrompt, existingAnswer] = normalizedPair(existing.prompt, existing.answer);
      if (existingPrompt === prompt && existingAnswer === answer) return { error: 'duplicate' };
    }
    if (workload(now).remaining === 0) return { error: 'limit' };
    const cardId = 'approved-' + candidate.id.slice(candidatePrefix.length);
    const state = newSchedule(cardId, now);
    addConfig.run(fsrsConfig.id, JSON.stringify(fsrsConfig.definition));
    const { changes } = addCard.run(cardId, candidate.source_version, candidate.prompt, candidate.answer,
      candidate.lesson_id, candidate.source_label, fsrsConfig.id, state.dueAt, JSON.stringify(state));
    return changes === 1 ? { cardId } : { error: 'changed' };
  }

  function decide(action, input, now, readingOffers) {
    const candidate = getCandidate.get(input.candidateId);
    if (!candidate || candidate.decision !== null ||
        (input.candidateRevision !== undefined && candidateRevision(candidate) !== input.candidateRevision)) return { error: 'changed' };
    if (action === 'approve' && candidate.reading_origin_json &&
        firstReadingOffers(readingOffers).get(candidate.id)?.origin !== candidate.reading_origin_json) {
      return { error: 'source' };
    }
    const decision = action === 'approve' ? 'approved' : 'dismissed';
    const approval = action === 'approve' ? createApproved(candidate, now) : { cardId: null };
    if (approval.error) return approval;
    const { cardId } = approval;
    if (writeDecision.run(decision, now.toISOString(), cardId, candidate.id).changes !== 1) return { error: 'changed' };
    return { candidateId: candidate.id, status: decision, cardId };
  }

  function mutate(action, normalizedBody, now = new Date(), readingOffers = []) {
    if (action !== 'approve' && action !== 'dismiss' && action !== 'set-limit') return { error: 'changed' };
    const { requestId, candidateId, dailyLimit: requestedLimit, profileId, receiptOnly } = normalizedBody;
    const setLimit = action === 'set-limit';
    const requestAction = 'candidate-' + action;
    const value = setLimit ? requestedLimit : candidateId;
    const revision = setLimit ? normalizedBody.limitRevision : normalizedBody.candidateRevision;
    const fingerprint = digest(revision === undefined ? value : [value, revision]);
    database.exec(receiptOnly ? 'BEGIN' : 'BEGIN IMMEDIATE');
    try {
      if (!matchesProfile(profileId)) return { error: 'stale_session' };
      const previous = readRequest.get(requestId);
      if (previous) {
        const sameRequest = previous.fingerprint === fingerprint || (receiptOnly && previous.fingerprint === digest(value));
        return previous.action === requestAction && sameRequest
          ? JSON.parse(previous.result_json) : { error: 'changed' };
      }
      if (receiptOnly) return { error: 'changed' };
      if (reviewRequest.get(requestId, requestId, requestId)) return { error: 'changed' };
      let result;
      if (setLimit) {
        if (revision !== undefined && revision !== limitRevision()) return { error: 'stale_limit' };
        if (requestedLimit !== dailyLimit()) setPreference.run(requestedLimit);
        result = { dailyLimit: requestedLimit };
      } else {
        result = decide(action, normalizedBody, now, readingOffers);
      }
      if (result.error) return result;
      insertRequest.run(requestId, requestAction, fingerprint, JSON.stringify(result));
      database.exec('COMMIT');
      return result;
    } finally {
      if (database.isTransaction) database.exec('ROLLBACK');
    }
  }

  function exportCandidates() {
    const savedPreference = preference.get();
    const candidates = exportRows.all().map(withReadingOrigin);
    if (savedPreference || candidates.length || limitRevision() > 0) return {
      dailyLimit: savedPreference?.dailyLimit ?? defaultDailyLimit,
      candidates,
    };
  }

  return { offer, list, mutate, exportCandidates, dailyLimit };
}
