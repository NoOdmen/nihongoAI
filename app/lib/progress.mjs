import { DatabaseSync } from 'node:sqlite';
import { migrateProgress } from './schema.mjs';
import { projectProgress } from './progress-state.mjs';
import { openCards } from './cards.mjs';
import { defaultStudyMinutes } from './study-plan.mjs';
import { openTutorLedger } from './tutor-ledger.mjs';
import { activateAnki, exportAnkiActivations } from './anki-activation.mjs';
import { openAnkiGlossary } from './anki-glossary.mjs';
import { openCardEditor } from './card-editor.mjs';
import { openCardCollections } from './card-collections.mjs';
import { openCardCandidates } from './card-candidates.mjs';
import { openLessonRouteProgress } from './lesson-route-progress.mjs';
import { openParticlePracticeProgress } from './particle-practice-progress.mjs';
import { openWishesProgress } from './wishes-progress.mjs';
import { openAnswerDrafts } from './answer-drafts.mjs';
import { openAnswerAssessments } from './answer-assessments.mjs';
import { routeTransferStatus } from './lesson-route-flow.mjs';
import { openRecoveryProgress } from './recovery-progress.mjs';
import { openRecoveryPracticeProgress } from './recovery-practice-progress.mjs';
import { openRecoveryTransferProgress } from './recovery-transfer-progress.mjs';
import { openSenseiCafeProgress } from './sensei-cafe-progress.mjs';
import { openSenseiConversationProgress } from './sensei-conversation-progress.mjs';
import { openSenseiListeningPreferences, openSenseiPreferences } from './sensei-preferences.mjs';
import { openSenseiRepairProgress } from './sensei-repair-progress.mjs';
import { isActiveAnswerMs, openLocalStudyActivity } from './study-activity.mjs';

const previousLevels = new Set(['unknown', 'N5', 'N4', 'N3', 'N2', 'N1']);
const requestUuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const contentId = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;
const transferDelayMs = 72 * 60 * 60 * 1000;
const isContentId = value => typeof value === 'string' && value.trim() === value && contentId.test(value);
const isLocalAnswer = value => typeof value === 'string' && value.length <= 240 &&
  value.isWellFormed() && Boolean(value.trim()) && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(value);
const isDate = value => value instanceof Date && Number.isFinite(value.getTime());

function isLocalExerciseAttempt({ requestId, exerciseId, contentVersion, answer, correct }, now) {
  return typeof requestId === 'string' && requestId.length === 36 && requestUuid.test(requestId) &&
    isContentId(exerciseId) && isContentId(contentVersion) && isLocalAnswer(answer) &&
    typeof correct === 'boolean' && isDate(now);
}

function sameExerciseAttempt(previous, { exerciseId, contentVersion, answer, correct }) {
  return previous.exerciseId === exerciseId && previous.contentVersion === contentVersion &&
    previous.answer === answer && previous.correct === Number(correct);
}

function binaryEvidence(statement, version) {
  if (!isContentId(version)) return new Map();
  return new Map(statement.all(version).map(({ exerciseId, correct }) => [exerciseId, correct === 1 ? 'correct' : 'incorrect']));
}

export function openProgress(path, course, lessonRoutes = new Map(), foundationQuestions) {
  const database = new DatabaseSync(path, { timeout: 5000, defensive: true });
  let cards;
  let cardCandidates;
  try {
    migrateProgress(database);
    database.exec('PRAGMA journal_mode = WAL');
    cards = openCards(database, course);
    cardCandidates = openCardCandidates(database, course);
    const firstSolvedLessons = database.prepare(`SELECT request_id, scope_id, created_at FROM attempts
      WHERE sequence IN (SELECT min(sequence) FROM attempts
        WHERE correct = 1 AND mode IN ('lesson', 'review') AND scope_id IS NOT NULL AND content_version = ?
        GROUP BY scope_id)
      ORDER BY sequence`);
    database.exec('BEGIN IMMEDIATE');
    try {
      for (const attempt of firstSolvedLessons.all(course.version)) {
        cardCandidates.offer(attempt.scope_id, attempt.request_id, new Date(attempt.created_at));
      }
      database.exec('COMMIT');
    } finally {
      if (database.isTransaction) database.exec('ROLLBACK');
    }
  } catch (error) {
    database.close();
    throw error;
  }

  const diagnosticQuestions = new Map(course.diagnostic.map(exercise => [exercise.id, exercise]));
  const diagnosticIds = new Set(diagnosticQuestions.keys());
  const lessonExercises = new Map(course.lessons.map(lesson => [lesson.id, lesson.exercises.map(({ id }) => id)]));
  const lessonIds = new Map([...lessonExercises].flatMap(([lessonId, ids]) => ids.map(id => [id, lessonId])));
  const history = database.prepare('SELECT sequence, exercise_id, mode, correct FROM attempts ORDER BY sequence');
  const findRequest = database.prepare('SELECT exercise_id, mode, correct FROM attempts WHERE request_id = ?');
  const latest = database.prepare('SELECT sequence, correct FROM attempts WHERE exercise_id = ? ORDER BY sequence DESC LIMIT 1');
  const insert = database.prepare(
    'INSERT INTO attempts (request_id, exercise_id, mode, correct, created_at, content_version, scope_id, active_answer_ms) ' +
      'VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  );
  const readProfile = database.prepare('SELECT id, created_at AS createdAt FROM profile_metadata WHERE singleton = 1');
  const readTutorAttempt = database.prepare(`
    SELECT profile.id AS profileId, attempt.request_id AS attemptId, attempt.mode, attempt.content_version AS contentVersion
    FROM profile_metadata AS profile
    LEFT JOIN (
      SELECT request_id, mode, content_version FROM attempts
      WHERE exercise_id = ? ORDER BY sequence DESC LIMIT 1
    ) AS attempt ON TRUE
    WHERE profile.singleton = 1
  `);
  const readRevision = database.prepare('SELECT revision FROM study_revision WHERE singleton = 1');
  const readStudyMinutes = database.prepare('SELECT minutes FROM study_preferences WHERE singleton = 1');
  const writeStudyMinutes = database.prepare(
    'INSERT INTO study_preferences (singleton, minutes) VALUES (1, ?) ' +
      'ON CONFLICT(singleton) DO UPDATE SET minutes = excluded.minutes WHERE minutes IS NOT excluded.minutes',
  );
  const readLearningEntry = database.prepare(`SELECT path, previous_level AS previousLevel,
    target_topic AS topicId, target_skill AS skillId FROM learning_entry WHERE singleton = 1`);
  const writeLearningEntry = database.prepare(`
    INSERT INTO learning_entry (singleton, path, previous_level, target_topic, target_skill) VALUES (1, ?, ?, ?, ?)
    ON CONFLICT(singleton) DO UPDATE SET path = excluded.path, previous_level = excluded.previous_level,
      target_topic = excluded.target_topic, target_skill = excluded.target_skill
    WHERE learning_entry.path IS NOT excluded.path OR learning_entry.previous_level IS NOT excluded.previous_level
      OR learning_entry.target_topic IS NOT excluded.target_topic OR learning_entry.target_skill IS NOT excluded.target_skill
  `);
  const exportRows = database.prepare(
    'SELECT sequence, request_id AS id, exercise_id AS exerciseId, mode, correct, ' +
      'created_at AS createdAt, content_version AS contentVersion, scope_id AS scopeId, active_answer_ms AS activeAnswerMs ' +
      'FROM attempts ORDER BY sequence',
  );
  const foundationSolved = database.prepare(`
    SELECT exercise_id AS exerciseId FROM foundation_attempts WHERE content_version = ? AND correct = 1
    GROUP BY exercise_id ORDER BY min(sequence)
  `);
  const foundationStateRows = database.prepare(`
    SELECT exercise_id AS exerciseId, max(sequence) AS revision,
      min(CASE WHEN correct = 1 THEN sequence END) AS solvedAt
    FROM foundation_attempts WHERE content_version = ? GROUP BY exercise_id ORDER BY solvedAt
  `);
  const foundationLatest = database.prepare(`
    SELECT max(sequence) AS revision FROM foundation_attempts WHERE content_version = ? AND exercise_id = ?
  `);
  const foundationExerciseSolved = database.prepare(`
    SELECT 1 FROM foundation_attempts WHERE content_version = ? AND exercise_id = ? AND correct = 1 LIMIT 1
  `);
  function foundationState(version) {
    const rows = foundationStateRows.all(version);
    return {
      solvedIds: rows.filter(row => row.solvedAt !== null).map(row => row.exerciseId),
      attemptRevisions: Object.fromEntries(rows.map(row => [row.exerciseId, row.revision])),
    };
  }
  const lastFoundationResults = database.prepare(`
    SELECT exercise_id AS exerciseId, correct FROM foundation_attempts
    WHERE sequence IN (SELECT max(sequence) FROM foundation_attempts WHERE content_version = ? GROUP BY exercise_id)
  `);
  const findFoundationRequest = database.prepare(`
    SELECT exercise_id AS exerciseId, content_version AS contentVersion, answer, correct
    FROM foundation_attempts WHERE request_id = ?
  `);
  const insertFoundationAttempt = database.prepare(`
    INSERT INTO foundation_attempts (request_id, exercise_id, content_version, answer, correct, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  const foundationRevealReceipt = database.prepare(`
    SELECT profile_id AS profileId, content_version AS version, target_id AS targetId,
      attempt_revision AS attemptRevision, glyphs, created_at AS createdAt
    FROM foundation_reveals WHERE request_id = ? AND kind = ?
  `);
  const insertFoundationReveal = database.prepare(`
    INSERT INTO foundation_reveals (request_id, kind, profile_id, content_version, target_id, attempt_revision, glyphs, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const exportFoundationRows = database.prepare(`
    SELECT sequence, request_id AS id, exercise_id AS exerciseId, content_version AS contentVersion, correct,
      created_at AS createdAt
    FROM foundation_attempts ORDER BY sequence
  `);
  const firstCorrect = database.prepare(`
    SELECT created_at AS createdAt FROM attempts
    WHERE exercise_id = ? AND correct = 1 AND mode IN ('lesson', 'review') ORDER BY sequence LIMIT 1
  `);
  const transferCompleted = database.prepare(`
    SELECT 1 FROM transfer_attempts WHERE content_version = ? AND lesson_id = ? AND exercise_id = ? AND correct = 1
  `);
  const lastTransferResults = database.prepare(`
    SELECT exercise_id AS exerciseId, correct FROM transfer_attempts
    WHERE sequence IN (SELECT max(sequence) FROM transfer_attempts WHERE content_version = ? GROUP BY exercise_id)
  `);
  const countTransfer = database.prepare(`
    SELECT count(*) AS attempts FROM transfer_attempts WHERE content_version = ? AND exercise_id = ?
  `);
  const transferRevision = (version, exerciseId) => countTransfer.get(version, exerciseId).attempts;
  const findTransferRequest = database.prepare(`
    SELECT lesson_id AS lessonId, exercise_id AS exerciseId, content_version AS contentVersion, answer, correct
    FROM transfer_attempts WHERE request_id = ?
  `);
  const insertTransferAttempt = database.prepare(`
    INSERT INTO transfer_attempts (request_id, lesson_id, exercise_id, content_version, answer, correct, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const exportTransferRows = database.prepare(`
    SELECT sequence, request_id AS id, lesson_id AS lessonId, exercise_id AS exerciseId, content_version AS contentVersion,
      correct, created_at AS createdAt
    FROM transfer_attempts ORDER BY sequence
  `);

  const answerDrafts = openAnswerDrafts(database);
  const answerAssessments = openAnswerAssessments(database);
  const lessonRouteProgress = openLessonRouteProgress(database, answerDrafts, answerAssessments);
  const particlePractice = openParticlePracticeProgress(database);
  const wishes = openWishesProgress(database, answerDrafts);
  const recoveryProgress = openRecoveryProgress(database, answerAssessments, foundationQuestions);
  const recoveryPracticeProgress = openRecoveryPracticeProgress(database);
  const recoveryTransferProgress = openRecoveryTransferProgress(database);
  const senseiCafeProgress = openSenseiCafeProgress(database, answerAssessments);
  const senseiConversationProgress = openSenseiConversationProgress(database);
  const senseiPreferences = openSenseiPreferences(database);
  const senseiListeningPreferences = openSenseiListeningPreferences(database);
  const senseiRepairProgress = openSenseiRepairProgress(database, course.version, lessonIds);
  function snapshot(context) {
    if (context) context.profileId = readProfile.get().id;
    const state = projectProgress(course, diagnosticIds, lessonIds, history.iterate(), context?.attemptRevisions);
    const guide = [];
    const now = new Date();
    for (const [lessonId, route] of lessonRoutes) {
      const saved = lessonRouteProgress.get(lessonId, route.version);
      if (!saved) continue;
      const { step, completedAt, reinforcement, delayed } = saved;
      const dueAt = routeTransferStatus(route, saved, now)?.dueAt ?? null;
      const { main, delayed: delayedAnswers, mistaken } = lessonRouteProgress.summary(lessonId, route.version);
      const questions = [...route.words.checks, ...route.kanji.checks, ...route.grammar.checks, route.reinforcement, route.delayed];
      const mistakes = questions.filter(question => mistaken.includes(question.id)).map(({ id, prompt, explanation }) =>
        ({ id, prompt, explanation, delayed: id === route.delayed.id }));
      guide.push([lessonId, { step, completedAt, dueAt, reinforcement, delayed, mainAnswers: main, delayedAnswers, mistakes }]);
      if (completedAt && !state.completed.includes(lessonId)) state.completed.push(lessonId);
      if (step !== 'intro' && !completedAt && (!state.lastLesson || state.completed.includes(state.lastLesson))) {
        state.lastLesson = lessonId;
      }
    }
    return guide.length ? { ...state, guide: Object.fromEntries(guide) } : state;
  }
  const studyMinutes = () => readStudyMinutes.get()?.minutes ?? defaultStudyMinutes;
  const cardEditor = openCardEditor(database);
  const cardCollections = openCardCollections(database);
  const ankiGlossary = openAnkiGlossary(database);

  function learningEntry() {
    const row = readLearningEntry.get();
    if (!row) return null;
    const { path, previousLevel, topicId, skillId } = row;
    return { path, previousLevel, ...(topicId && { target: { topicId, skillId } }) };
  }

  function setLearningEntry(input, guard) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
    const { path, previousLevel = null, target } = input;
    if (target !== undefined && (path !== 'returning' || previousLevel === 'unknown' ||
        !target || typeof target !== 'object' || Object.keys(target).length !== 2 ||
        !isContentId(target.topicId) || !isContentId(target.skillId))) return null;
    const valid = (path === 'beginner' && previousLevel === null) ||
      (path === 'returning' && previousLevels.has(previousLevel));
    if (!valid) return null;
    const write = () => writeLearningEntry.run(path, previousLevel, target?.topicId ?? null, target?.skillId ?? null);
    const selection = { path, previousLevel, ...(target && { target: { ...target } }) };
    if (!guard) { write(); return selection; }
    database.exec('BEGIN IMMEDIATE');
    try {
      const current = learningEntry();
      const same = value => Boolean(value && current && current.path === value.path &&
        current.previousLevel === value.previousLevel && current.target?.topicId === value.target?.topicId &&
        current.target?.skillId === value.target?.skillId);
      if (guard.profileId !== readProfile.get().id || !guard.contextMatches ||
          !(guard.previousEntry === null && current === null || same(guard.previousEntry) || same(selection))) {
        return false;
      }
      write();
      database.exec('COMMIT');
      return selection;
    } finally {
      if (database.isTransaction) database.exec('ROLLBACK');
    }
  }

  function foundationProgress(version) {
    if (!isContentId(version)) return [];
    return foundationSolved.all(version).map(({ exerciseId }) => exerciseId);
  }

  function canReplayFoundationReveal(previous, input, now) {
    if (!previous || previous.profileId !== input.profileId || previous.version !== input.version ||
        previous.targetId !== input.targetId || previous.attemptRevision !== input.attemptRevision ||
        previous.glyphs !== input.glyphs) return false;
    // Transport retries reuse the receipt. A later display needs a new request and a new pause.
    const age = now.getTime() - Date.parse(previous.createdAt);
    return age >= 0 && age <= 60_000;
  }

  function revealFoundationUnit({ requestId, profileId, version, unitId }, glyphs, available, blocked, now = new Date()) {
    database.exec('BEGIN IMMEDIATE');
    try {
      if (readProfile.get().id !== profileId || !available()) return null;
      if (blocked(glyphs)) return { active: true };
      const previous = foundationRevealReceipt.get(requestId, 'unit');
      if (previous) {
        return canReplayFoundationReveal(previous, { profileId, version, targetId: unitId, glyphs, attemptRevision: null }, now)
          ? { createdAt: previous.createdAt } : null;
      }
      const createdAt = now.toISOString();
      insertFoundationReveal.run(requestId, 'unit', profileId, version, unitId, null, glyphs, createdAt);
      database.exec('COMMIT');
      return { createdAt };
    } finally {
      if (database.isTransaction) database.exec('ROLLBACK');
    }
  }

  function recordFoundationAttempt(input, now = new Date(), requirement = null, reveal = null) {
    if (!isLocalExerciseAttempt(input ?? {}, now)) return false;
    const { requestId, exerciseId, contentVersion, answer, correct } = input;
    database.exec('BEGIN IMMEDIATE');
    try {
      if (input.profileId !== undefined && readProfile.get().id !== input.profileId) return false;
      const previous = findFoundationRequest.get(requestId);
      if (previous) {
        if (!sameExerciseAttempt(previous, input)) return false;
        if (!reveal) return true;
        if (reveal.blocked(reveal.glyphs)) return { active: true };
        return canReplayFoundationReveal(foundationRevealReceipt.get(requestId, 'answer'), {
          ...reveal, profileId: input.profileId, targetId: exerciseId, attemptRevision: input.attemptRevision,
        }, now);
      }
      const revision = foundationLatest.get(contentVersion, exerciseId).revision ?? 0;
      if (input.attemptRevision !== undefined && input.attemptRevision !== revision) return false;
      if (requirement) {
        const { probe, afterWrongProbe } = requirement;
        if ((probe && revision) || foundationExerciseSolved.get(contentVersion, exerciseId)) return false;
        if (afterWrongProbe && (!foundationLatest.get(contentVersion, afterWrongProbe).revision ||
            foundationExerciseSolved.get(contentVersion, afterWrongProbe))) return false;
      }
      if (reveal?.blocked(reveal.glyphs)) return { active: true };
      const createdAt = now.toISOString();
      insertFoundationAttempt.run(requestId, exerciseId, contentVersion, answer, Number(correct), createdAt);
      if (reveal) insertFoundationReveal.run(requestId, 'answer', input.profileId, reveal.version, exerciseId,
        input.attemptRevision, reveal.glyphs, createdAt);
      database.exec('COMMIT');
      return true;
    } finally {
      if (database.isTransaction) database.exec('ROLLBACK');
    }
  }

  function transferDueAt(lessonId) {
    const exercises = lessonExercises.get(lessonId);
    if (!exercises?.length) return null;
    let completedAt = -Infinity;
    for (const id of exercises) {
      const solved = firstCorrect.get(id);
      if (!solved) return null;
      const time = Date.parse(solved.createdAt);
      if (!Number.isFinite(time)) return null;
      completedAt = Math.max(completedAt, time);
    }
    const dueAt = new Date(completedAt + transferDelayMs);
    return isDate(dueAt) ? dueAt : null;
  }

  function transferState(contentVersion, lessonId, exerciseId, dueAt, now) {
    if (!dueAt || !isContentId(exerciseId)) return 'locked';
    if (transferCompleted.get(contentVersion, lessonId, exerciseId)) return 'complete';
    return now < dueAt ? 'waiting' : 'due';
  }

  function transferStatus(contentVersion, mapping, now = new Date()) {
    if (!isContentId(contentVersion) || !Array.isArray(mapping) || !isDate(now)) return [];
    return readSnapshot(() => {
      const dueByLesson = new Map();
      const statuses = mapping.map(item => {
        const { lessonId, exerciseId } = item ?? {};
        if (!dueByLesson.has(lessonId)) dueByLesson.set(lessonId, transferDueAt(lessonId));
        const dueAt = dueByLesson.get(lessonId);
        const status = transferState(contentVersion, lessonId, exerciseId, dueAt, now);
        return { lessonId, exerciseId, status, dueAt: status === 'locked' ? null : dueAt.toISOString() };
      });
      return statuses;
    });
  }

  function readSnapshot(read) {
    if (database.isTransaction) return read();
    database.exec('BEGIN');
    try {
      const result = read();
      database.exec('COMMIT');
      return result;
    } finally {
      if (database.isTransaction) database.exec('ROLLBACK');
    }
  }

  function recordTransferAttempt(input, now = new Date(), allowNew = () => true) {
    if (!isLocalExerciseAttempt(input ?? {}, now) || !isContentId(input.lessonId)) return false;
    const { requestId, lessonId, exerciseId, contentVersion, answer, correct } = input;
    database.exec('BEGIN IMMEDIATE');
    try {
      const previous = findTransferRequest.get(requestId);
      if (previous) return previous.lessonId === lessonId && sameExerciseAttempt(previous, input);
      if (input.attemptRevision !== undefined && input.attemptRevision !== transferRevision(contentVersion, exerciseId)) return false;
      if (!allowNew()) return false;
      const dueAt = transferDueAt(lessonId);
      if (transferState(contentVersion, lessonId, exerciseId, dueAt, now) !== 'due') return false;
      insertTransferAttempt.run(requestId, lessonId, exerciseId, contentVersion, answer, Number(correct), now.toISOString());
      database.exec('COMMIT');
      return true;
    } finally {
      if (database.isTransaction) database.exec('ROLLBACK');
    }
  }

  function record({ requestId, exerciseId, mode, correct, activeAnswerMs = null, textAnswer, particleAnswer,
    draft, assessment, attemptRevision, expectedProfile }) {
    database.exec('BEGIN IMMEDIATE');
    try {
      if (expectedProfile !== undefined && expectedProfile !== readProfile.get().id) return false;
      const previous = findRequest.get(requestId);
      const evaluated = { requestId, mode, exerciseId, version: course.version, assessment };
      const now = new Date();
      if (previous) {
        if (previous.exercise_id !== exerciseId || previous.mode !== mode || Boolean(previous.correct) !== correct ||
            !answerAssessments.record(evaluated, now, false)) return false;
      } else {
        if (activeAnswerMs !== null && !isActiveAnswerMs(activeAnswerMs)) return false;
        if (attemptRevision !== undefined && attemptRevision !== (latest.get(exerciseId)?.sequence ?? 0)) return false;
        if (mode === 'review' && latest.get(exerciseId)?.correct !== 0) return false;
        if (mode === 'diagnostic' && latest.get(exerciseId)) return false;
        if (typeof textAnswer === 'string' && draft && draft.generation !== null &&
            draft.generation !== answerDrafts.get({ mode, exerciseId, version: course.version }).generation) return false;
        if (!answerAssessments.record(evaluated, now)) return false;
        if (correct === null && assessment?.status === 'format') {
          database.exec('COMMIT');
          return true;
        }
        const scope = diagnosticIds.has(exerciseId) ? 'diagnostic' : lessonIds.get(exerciseId);
        insert.run(requestId, exerciseId, mode, Number(correct), now.toISOString(), course.version, scope, activeAnswerMs);
        if (mode === 'diagnostic' && particleAnswer !== undefined) {
          particlePractice.recordFact(mode, requestId, diagnosticQuestions.get(exerciseId), particleAnswer, now);
        }
        if (typeof textAnswer === 'string') {
          answerDrafts.consume({ mode, exerciseId, version: course.version, answer: textAnswer, draft });
        }
        if (correct && mode !== 'diagnostic') {
          cards.introduce(exerciseId, requestId, now);
          cardCandidates.offer(scope, requestId, now);
        }
      }
      database.exec('COMMIT');
      return true;
    } finally {
      if (database.isTransaction) database.exec('ROLLBACK');
    }
  }

  function exportHistory() {
    database.exec('BEGIN');
    try {
      const memory = cards.exportMemory();
      const anki = exportAnkiActivations(database);
      const editor = cardEditor.exportEditor();
      const collections = cardCollections.list();
      const candidates = cardCandidates.exportCandidates();
      const selectedEntry = learningEntry();
      const foundationAttempts = exportFoundationRows.all().map(row => ({ ...row, correct: Boolean(row.correct) }));
      const transferAttempts = exportTransferRows.all().map(row => ({ ...row, correct: Boolean(row.correct) }));
      const routes = lessonRouteProgress.exportHistory();
      const recovery = recoveryProgress.exportHistory();
      const recoveryPractice = recoveryPracticeProgress.exportHistory();
      const recoveryTransfers = recoveryTransferProgress.exportHistory();
      const senseiCafe = senseiCafeProgress.exportHistory();
      const senseiConversation = senseiConversationProgress.exportHistory();
      const savedSenseiPreferences = senseiPreferences.get();
      const savedListeningPreferences = senseiListeningPreferences.get();
      const wishesRevision = wishes.get().revision;
      const wishesHistory = wishesRevision ? { revision: wishesRevision } : wishes.hasHistory() ? { scoped: true } : null;
      const result = {
        formatVersion: 1,
        profile: readProfile.get(),
        attempts: exportRows.all().map(({ activeAnswerMs, ...row }) => ({
          ...row, correct: Boolean(row.correct),
          ...(activeAnswerMs === null ? {} : { activeAnswerMs }),
        })),
        memory: { ...memory, ...(anki ? { anki } : {}), ...(editor ? { editor } : {}), ...(candidates ? { candidates } : {}),
          ...(collections.length ? { collections } : {}) },
        preferences: { studyMinutes: studyMinutes(), ...(selectedEntry ? { learningEntry: selectedEntry } : {}) },
        ...(foundationAttempts.length ? { foundations: { attempts: foundationAttempts } } : {}),
        ...(transferAttempts.length ? { transfers: { attempts: transferAttempts } } : {}),
        ...(routes ? { lessonRoutes: routes } : {}),
        ...(recovery ? { recovery } : {}),
        ...(recoveryPractice ? { recoveryPractice } : {}),
        ...(recoveryTransfers ? { recoveryTransfers } : {}),
        ...(senseiCafe ? { senseiCafe } : {}),
        ...(senseiConversation ? { senseiConversation } : {}),
        ...(savedSenseiPreferences.revision ? { senseiPreferences: savedSenseiPreferences } : {}),
        ...(savedListeningPreferences.revision ? { senseiListeningPreferences: savedListeningPreferences } : {}),
        ...(wishesHistory ? { wishes: wishesHistory } : {}),
      };
      database.exec('COMMIT');
      return result;
    } finally {
      if (database.isTransaction) database.exec('ROLLBACK');
    }
  }

  return {
    snapshot,
    record,
    answerDrafts,
    answerAssessments,
    particlePractice,
    wishes,
    draftQuestionAvailable(mode, exerciseId) {
      if (mode === 'diagnostic') return !latest.get(exerciseId);
      if (mode === 'review') return latest.get(exerciseId)?.correct === 0;
      return true;
    },
    exportHistory,
    lookupTutorAttempt(exerciseId) {
      const { profileId = null, attemptId = null, mode, contentVersion } = readTutorAttempt.get(exerciseId) ?? {};
      return { profileId, attempt: attemptId === null ? null : { id: attemptId, mode, contentVersion } };
    },
    studyActivity: openLocalStudyActivity(database, readProfile),
    profileId: () => readProfile.get()?.id,
    listCards: cards.list,
    cardStudyQueue: () => cards.studyQueue(new Date(), cardCandidates.dailyLimit()),
    listNewCards(now = new Date()) {
      return cards.list(now, undefined, { newLimit: cards.newCardAllowance(now, cardCandidates.dailyLimit()) });
    },
    revealCard: cards.reveal,
    reviewCard(input, now) {
      return cards.review(input, now, input.newPractice ? cardCandidates.dailyLimit() : undefined);
    },
    correctCard: cards.correct,
    undoCardReview: cards.undo,
    offlinePreparationRevision: cards.offlinePreparationRevision,
    prepareOfflineCards: cards.prepareOffline,
    reviewOfflineCard: cards.reviewOffline,
    cardEditor,
    cardCollections,
    ankiGlossary,
    cardCandidates,
    activateAnki: projection => activateAnki(database, cards.introduceAnki, projection),
    tutorLedger: openTutorLedger(database),
    studyMinutes,
    setStudyMinutes(minutes, guard) {
      if (!guard) return writeStudyMinutes.run(minutes);
      database.exec('BEGIN IMMEDIATE');
      try {
        if (readProfile.get().id !== guard.profileId || studyMinutes() !== guard.previousMinutes) return false;
        writeStudyMinutes.run(minutes);
        database.exec('COMMIT');
        return true;
      } finally {
        if (database.isTransaction) database.exec('ROLLBACK');
      }
    },
    learningEntry,
    setLearningEntry,
    foundationProgress, foundationState,
    foundationEvidence: version => binaryEvidence(lastFoundationResults, version),
    recordFoundationAttempt, revealFoundationUnit,
    readSnapshot, stateRevision: () => readRevision.get().revision, transferRevision, transferStatus,
    transferEvidence: version => binaryEvidence(lastTransferResults, version),
    recordTransferAttempt,
    lessonRouteProgress,
    recoveryProgress,
    recoveryPracticeProgress,
    recoveryTransferProgress,
    senseiCafeProgress,
    senseiConversationProgress,
    senseiPreferences,
    senseiListeningPreferences,
    senseiRepairProgress,
    isReady: () => Boolean(readProfile.get()),
    close: () => database.close(),
  };
}
