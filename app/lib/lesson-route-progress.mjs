import { createHash } from 'node:crypto';
import { isActiveAnswerMs } from './study-activity.mjs';

const furiganaModes = new Set(['always', 'unfamiliar', 'on-demand']);
const defaultFuriganaMode = 'unfamiliar';
const contentId = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;
const requestUuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const evaluationStatuses = new Set(['correct', 'incorrect', 'independent', 'assisted', 'review']);
const isContentId = value => typeof value === 'string' && value.length <= 120 && contentId.test(value);
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function storedOutcome({ stateJson, feedbackJson }) {
  return { state: JSON.parse(stateJson), feedback: JSON.parse(feedbackJson) };
}

export function openLessonRouteProgress(database, answerDrafts, answerAssessments) {
  const latest = database.prepare(`
    SELECT state_json AS stateJson, revision FROM lesson_route_events
    WHERE lesson_id = ? AND content_version = ? ORDER BY revision DESC LIMIT 1
  `);
  const findRequest = database.prepare(`
    SELECT lesson_id AS lessonId, content_version AS version, revision,
      signature_sha256 AS fingerprint, state_json AS stateJson, feedback_json AS feedbackJson
    FROM lesson_route_events WHERE request_id = ?
  `);
  const insert = database.prepare(`
    INSERT INTO lesson_route_events (request_id, lesson_id, content_version, revision, signature_sha256,
      part, state_json, feedback_json, review_answer, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertAnswerTime = database.prepare('INSERT INTO lesson_route_answer_times (request_id, active_ms) VALUES (?, ?)');
  const readPreference = database.prepare('SELECT furigana_mode AS mode FROM lesson_route_preferences WHERE singleton = 1');
  const readPreferenceProfile = database.prepare('SELECT id FROM profile_metadata WHERE singleton = 1');
  const readStudyRevision = database.prepare('SELECT revision FROM study_revision WHERE singleton = 1');
  const writePreference = database.prepare(`
    INSERT INTO lesson_route_preferences (singleton, furigana_mode) VALUES (1, ?)
    ON CONFLICT(singleton) DO UPDATE SET furigana_mode = excluded.furigana_mode
    WHERE lesson_route_preferences.furigana_mode <> excluded.furigana_mode
  `);
  const queuedReviews = database.prepare(`
    SELECT review_answer AS answer, created_at AS createdAt, part
    FROM lesson_route_events WHERE lesson_id = ? AND content_version = ? AND review_answer IS NOT NULL
    ORDER BY revision
  `);
  const currentRoutes = database.prepare(`
    SELECT event.lesson_id AS lessonId, event.content_version AS version, event.revision, event.state_json AS stateJson
    FROM lesson_route_events event
    JOIN (SELECT lesson_id, content_version, max(revision) AS revision
      FROM lesson_route_events GROUP BY lesson_id, content_version) head
    USING (lesson_id, content_version, revision)
    ORDER BY event.lesson_id, event.content_version
  `);
  const eventHistory = database.prepare(`
    SELECT lesson_id AS lessonId, content_version AS version, revision,
      created_at AS createdAt, part, review_answer IS NOT NULL AS needsReview, active_ms AS activeAnswerMs
    FROM lesson_route_events LEFT JOIN lesson_route_answer_times USING (request_id)
    ORDER BY lesson_id, content_version, revision
  `);
  const routeResults = database.prepare(`
    SELECT part, json_extract(feedback_json, '$.source.fragmentId') AS exerciseId,
      json_extract(feedback_json, '$.status') AS status
    FROM lesson_route_events WHERE lesson_id = ? AND content_version = ?
    ORDER BY revision
  `);

  function get(lessonId, version) {
    if (!isContentId(lessonId) || !isContentId(version)) return null;
    const row = latest.get(lessonId, version);
    return row ? JSON.parse(row.stateJson) : null;
  }

  function record(lessonId, version, request, update, now = new Date()) {
    const { requestId, expectedRevision, signature, activeAnswerMs, draftAnswer } = request ?? {};
    if (!isContentId(lessonId) || !isContentId(version) || typeof requestId !== 'string' ||
        !requestUuid.test(requestId) || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0 ||
        typeof signature !== 'string' || !signature.length || signature.length > 4096 || typeof update !== 'function' ||
        !(now instanceof Date) || !Number.isFinite(now.getTime())) return null;
    const fingerprint = createHash('sha256').update(signature).digest('hex');
    const createdAt = now.toISOString();

    database.exec('BEGIN IMMEDIATE');
    try {
      const previous = findRequest.get(requestId);
      if (previous) {
        return previous.lessonId === lessonId && previous.version === version &&
          previous.revision === expectedRevision + 1 && previous.fingerprint === fingerprint
          ? storedOutcome(previous) : null;
      }

      const current = latest.get(lessonId, version);
      if ((current?.revision ?? 0) !== expectedRevision ||
          (activeAnswerMs !== undefined && !isActiveAnswerMs(activeAnswerMs))) return null;
      const outcome = update(current ? JSON.parse(current.stateJson) : null, now);
      if (outcome === null) return null;
      const { state, feedback = null, reviewAnswer = null } = outcome;
      const part = (feedback?.part ?? draftAnswer?.part) === 'delayed' ? 'delayed' : 'main';
      const evaluation = outcome.format ?? feedback?.assessment;
      if (answerAssessments && !answerAssessments.record({
        requestId, version, mode: part === 'main' ? 'guided' : 'guided-delayed',
        exerciseId: outcome.exerciseId ?? feedback?.source?.fragmentId, assessment: evaluation,
      }, now)) return null;
      if (outcome.format) {
        database.exec('COMMIT');
        return { state, format: outcome.format };
      }
      if (!isObject(state) || (feedback !== null && !isObject(feedback)) ||
          (reviewAnswer !== null && (typeof reviewAnswer !== 'string' || !reviewAnswer.trim() ||
            reviewAnswer.length > 240 || !reviewAnswer.isWellFormed() || reviewAnswer.includes('\0')))) {
        throw new TypeError('Маршрут урока вернул некорректное состояние.');
      }
      const revision = expectedRevision + 1;
      let savedState = state;
      let savedFeedback = feedback;
      if (answerAssessments && feedback?.assessment) {
        const { assessment, ...details } = feedback;
        savedFeedback = { ...details, assessmentId: requestId };
        savedState = { ...state, [part === 'main' ? 'feedback' : 'delayedFeedback']: savedFeedback };
      }
      const stateJson = JSON.stringify({ ...savedState, revision });
      const feedbackJson = JSON.stringify(savedFeedback);
      insert.run(requestId, lessonId, version, revision, fingerprint, part, stateJson, feedbackJson, reviewAnswer, createdAt);
      if (isContentId(feedback?.source?.fragmentId) && draftAnswer) {
        answerDrafts?.consume({ mode: part === 'main' ? 'guided' : 'guided-delayed',
          exerciseId: feedback.source.fragmentId, version, answer: draftAnswer.answer, draft: draftAnswer.draft });
      }
      if (activeAnswerMs !== undefined && isContentId(feedback?.source?.fragmentId) && evaluationStatuses.has(feedback.status)) {
        insertAnswerTime.run(requestId, activeAnswerMs);
      }
      database.exec('COMMIT');
      return storedOutcome({ stateJson, feedbackJson });
    } finally {
      if (database.isTransaction) database.exec('ROLLBACK');
    }
  }

  function furiganaMode() {
    return readPreference.get()?.mode ?? defaultFuriganaMode;
  }

  function setFuriganaMode(mode, guard) {
    if (!furiganaModes.has(mode)) return null;
    const change = () => {
      if (guard && (readPreferenceProfile.get()?.id !== guard.profileId || readStudyRevision.get().revision !== guard.stateRevision)) return null;
      writePreference.run(mode);
      return mode;
    };
    if (!guard || database.isTransaction) return change();
    database.exec('BEGIN IMMEDIATE');
    try {
      const saved = change();
      if (saved) database.exec('COMMIT');
      return saved;
    } finally {
      if (database.isTransaction) database.exec('ROLLBACK');
    }
  }

  function reviews(lessonId, version) {
    if (!isContentId(lessonId) || !isContentId(version)) return [];
    return queuedReviews.all(lessonId, version).map(row => ({ ...row }));
  }

  function evidence(lessonId, version) {
    const results = new Map();
    if (!isContentId(lessonId) || !isContentId(version)) return results;
    for (const { exerciseId, status } of routeResults.iterate(lessonId, version)) {
      if (isContentId(exerciseId) && evaluationStatuses.has(status)) {
        results.set(exerciseId, status === 'independent' ? 'correct' : status);
      }
    }
    return results;
  }

  function summary(lessonId, version) {
    const main = { correct: 0, independent: 0, assisted: 0, incorrect: 0, review: 0 };
    const delayed = { ...main };
    const latestAnswers = new Map();
    for (const { part, exerciseId, status } of routeResults.iterate(lessonId, version)) {
      if (!evaluationStatuses.has(status)) continue;
      (part === 'delayed' ? delayed : main)[status]++;
      if (isContentId(exerciseId)) latestAnswers.set(exerciseId, status);
    }
    return { main, delayed,
      mistaken: [...latestAnswers].filter(([, status]) => status === 'incorrect').map(([id]) => id) };
  }

  function exportHistory() {
    const preference = readPreference.get();
    const routes = currentRoutes.all().map(({ stateJson, ...route }) => {
      const state = JSON.parse(stateJson);
      for (const key of ['feedback', 'delayedFeedback']) {
        if (state[key]) delete state[key].assessmentId;
      }
      return { ...route, state };
    });
    if (!preference && !routes.length) return null;
    const events = eventHistory.all().map(({ activeAnswerMs, ...row }) => ({
      ...row, needsReview: Boolean(row.needsReview), ...(activeAnswerMs === null ? {} : { activeAnswerMs }),
    }));
    return { furiganaMode: preference?.mode ?? defaultFuriganaMode, routes, events };
  }

  return { get, record, furiganaMode, setFuriganaMode, reviews, evidence, summary, exportHistory };
}
