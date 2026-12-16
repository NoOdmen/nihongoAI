import { createHash } from 'node:crypto';
import {
  applyParticlePracticeAction, classifyParticlePracticeFact, particlePracticeVersion,
  particlePracticeView, startParticlePractice,
} from './particle-practice.mjs';

export function openParticlePracticeProgress(database) {
  const profile = database.prepare('SELECT id FROM profile_metadata WHERE singleton = 1');
  const latest = database.prepare(`
    SELECT revision, fact_watermark AS factWatermark, state_json AS stateJson
    FROM particle_practice_events WHERE profile_id = ? ORDER BY revision DESC LIMIT 1
  `);
  const receipt = database.prepare(`
    SELECT profile_id AS profileId, revision, fingerprint
    FROM particle_practice_events WHERE request_id = ?
  `);
  const factsAfter = database.prepare(`
    SELECT sequence, exercise_id AS exerciseId, outcome, expected, created_at AS at
    FROM particle_practice_facts WHERE profile_id = ? AND sequence > ? ORDER BY sequence
  `);
  const insertFact = database.prepare(`
    INSERT INTO particle_practice_facts
      (profile_id, source, request_id, exercise_id, outcome, expected, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const insertEvent = database.prepare(`
    INSERT INTO particle_practice_events
      (request_id, profile_id, revision, fingerprint, fact_watermark, state_json)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  function recordFact(source, requestId, exercise, answer, now) {
    const fact = classifyParticlePracticeFact(exercise, answer, { independent: true, at: now });
    if (!fact) return;
    if (!database.isTransaction) throw new Error('Свидетельство ошибки должно сохраняться вместе с принятым ответом.');
    insertFact.run(profile.get().id, source, requestId, fact.exerciseId, fact.outcome, fact.expected, fact.at);
  }

  function load(profileId) {
    const head = latest.get(profileId);
    return head ? { state: JSON.parse(head.stateJson), revision: head.revision, factWatermark: head.factWatermark }
      : { state: null, revision: 0, factWatermark: 0 };
  }

  function viewOf(head, canStart, now) {
    const { state, revision } = head;
    if (!state) return { version: particlePracticeVersion, revision, step: canStart ? 'intro' : 'unavailable',
      actions: canStart ? ['start'] : [] };
    const view = particlePracticeView(state, now);
    return canStart && view.step === 'complete' ? { ...view, actions: ['start'] } : view;
  }

  function candidate(profileId, head, now) {
    if (head.state && head.state.step !== 'complete') return null;
    const facts = factsAfter.all(profileId, head.factWatermark).filter(fact => fact.at <= now.toISOString());
    const state = startParticlePractice(facts, now);
    return state ? { state: { ...state, revision: head.revision + 1 }, factWatermark: facts.at(-1).sequence } : null;
  }

  function getView(now = new Date()) {
    const profileId = profile.get().id;
    const head = load(profileId);
    return viewOf(head, Boolean(candidate(profileId, head, now)), now);
  }

  function record(input, now = new Date()) {
    if (input?.version !== particlePracticeVersion || !Number.isSafeInteger(input.revision) ||
        input.revision < 0 || input.revision === Number.MAX_SAFE_INTEGER) return null;
    const { profileId, attemptContext, requestId, version, revision, action, questionId, answer } = input;
    const fingerprint = createHash('sha256').update(JSON.stringify([
      attemptContext, version, revision, action, questionId, answer,
    ])).digest('hex');
    database.exec('BEGIN IMMEDIATE');
    try {
      if (profile.get().id !== profileId) return null;
      const head = load(profileId);
      const previous = receipt.get(requestId);
      if (previous) {
        return previous.profileId === profileId && previous.revision === head.revision && previous.fingerprint === fingerprint
          ? viewOf(head, Boolean(candidate(profileId, head, now)), now) : null;
      }
      if (revision !== head.revision) return null;
      const next = action === 'start'
        ? candidate(profileId, head, now)
        : { state: applyParticlePracticeAction(head.state, input, now), factWatermark: head.factWatermark };
      if (!next?.state) {
        const view = head.state && particlePracticeView(head.state, now);
        const answering = action === 'answer' && view?.question?.id === questionId &&
          now.getTime() >= Date.parse(head.state.updatedAt);
        return answering ? { invalidAnswer: true } : null;
      }
      insertEvent.run(requestId, profileId, next.state.revision, fingerprint, next.factWatermark, JSON.stringify(next.state));
      const view = viewOf(next, Boolean(candidate(profileId, { ...next, revision: next.state.revision }, now)), now);
      database.exec('COMMIT');
      return view;
    } finally {
      if (database.isTransaction) database.exec('ROLLBACK');
    }
  }

  return { getView, record, recordFact };
}
