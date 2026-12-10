import { DatabaseSync } from 'node:sqlite';
import { migrateProgress } from './schema.mjs';
import { projectProgress } from './progress-state.mjs';
import { openCards } from './cards.mjs';
import { defaultStudyMinutes } from './study-plan.mjs';
import { openTutorLedger } from './tutor-ledger.mjs';
import { activateAnki, exportAnkiActivations } from './anki-activation.mjs';
import { openAnkiGlossary } from './anki-glossary.mjs';
import { openCardEditor } from './card-editor.mjs';
import { openCardCandidates } from './card-candidates.mjs';

const previousLevels = new Set(['unknown', 'N5', 'N4', 'N3', 'N2', 'N1']);
const requestUuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const foundationId = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;
const isFoundationId = value => typeof value === 'string' && value.trim() === value && foundationId.test(value);
const isFoundationAnswer = value => typeof value === 'string' && value.length <= 240 &&
  value.isWellFormed() && Boolean(value.trim()) && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(value);

export function openProgress(path, course) {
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

  const diagnosticIds = new Set(course.diagnostic.map(exercise => exercise.id));
  const lessonIds = new Map(course.lessons.flatMap(lesson =>
    lesson.exercises.map(exercise => [exercise.id, lesson.id])));
  const history = database.prepare('SELECT exercise_id, mode, correct FROM attempts ORDER BY sequence');
  const findRequest = database.prepare('SELECT exercise_id, mode, correct FROM attempts WHERE request_id = ?');
  const latest = database.prepare('SELECT correct FROM attempts WHERE exercise_id = ? ORDER BY sequence DESC LIMIT 1');
  const insert = database.prepare(
    'INSERT INTO attempts (request_id, exercise_id, mode, correct, created_at, content_version, scope_id) ' +
      'VALUES (?, ?, ?, ?, ?, ?, ?)',
  );
  const readProfile = database.prepare('SELECT id, created_at AS createdAt FROM profile_metadata WHERE singleton = 1');
  const readStudyMinutes = database.prepare('SELECT minutes FROM study_preferences WHERE singleton = 1');
  const writeStudyMinutes = database.prepare(
    'INSERT INTO study_preferences (singleton, minutes) VALUES (1, ?) ' +
      'ON CONFLICT(singleton) DO UPDATE SET minutes = excluded.minutes',
  );
  const readLearningEntry = database.prepare('SELECT path, previous_level AS previousLevel FROM learning_entry WHERE singleton = 1');
  const writeLearningEntry = database.prepare(`
    INSERT INTO learning_entry (singleton, path, previous_level) VALUES (1, ?, ?)
    ON CONFLICT(singleton) DO UPDATE SET path = excluded.path, previous_level = excluded.previous_level
    WHERE learning_entry.path IS NOT excluded.path OR learning_entry.previous_level IS NOT excluded.previous_level
  `);
  const exportRows = database.prepare(
    'SELECT sequence, request_id AS id, exercise_id AS exerciseId, mode, correct, ' +
      'created_at AS createdAt, content_version AS contentVersion, scope_id AS scopeId ' +
      'FROM attempts ORDER BY sequence',
  );
  const foundationSolved = database.prepare(`
    SELECT exercise_id AS exerciseId FROM foundation_attempts WHERE content_version = ? AND correct = 1
    GROUP BY exercise_id ORDER BY min(sequence)
  `);
  const findFoundationRequest = database.prepare(`
    SELECT exercise_id AS exerciseId, content_version AS contentVersion, answer, correct
    FROM foundation_attempts WHERE request_id = ?
  `);
  const insertFoundationAttempt = database.prepare(`
    INSERT INTO foundation_attempts (request_id, exercise_id, content_version, answer, correct, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  const exportFoundationRows = database.prepare(`
    SELECT sequence, request_id AS id, exercise_id AS exerciseId, content_version AS contentVersion, correct,
      created_at AS createdAt
    FROM foundation_attempts ORDER BY sequence
  `);

  const snapshot = () => projectProgress(course, diagnosticIds, lessonIds, history.iterate());
  const studyMinutes = () => readStudyMinutes.get()?.minutes ?? defaultStudyMinutes;
  const cardEditor = openCardEditor(database);
  const ankiGlossary = openAnkiGlossary(database);

  function learningEntry() {
    const row = readLearningEntry.get();
    return row ? { ...row } : null;
  }

  function setLearningEntry(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
    const { path, previousLevel = null } = input;
    const valid = (path === 'beginner' && previousLevel === null) ||
      (path === 'returning' && previousLevels.has(previousLevel));
    if (!valid) return null;
    writeLearningEntry.run(path, previousLevel);
    return { path, previousLevel };
  }

  function foundationProgress(version) {
    if (!isFoundationId(version)) return [];
    return foundationSolved.all(version).map(({ exerciseId }) => exerciseId);
  }

  function recordFoundationAttempt(input, now = new Date()) {
    const { requestId, exerciseId, contentVersion, answer, correct } = input ?? {};
    if (typeof requestId !== 'string' || requestId.length !== 36 || !requestUuid.test(requestId) ||
        !isFoundationId(exerciseId) || !isFoundationId(contentVersion) || !isFoundationAnswer(answer) ||
        typeof correct !== 'boolean' || !(now instanceof Date) || !Number.isFinite(now.getTime())) return false;
    database.exec('BEGIN IMMEDIATE');
    try {
      const previous = findFoundationRequest.get(requestId);
      if (previous) {
        return previous.exerciseId === exerciseId && previous.contentVersion === contentVersion &&
          previous.answer === answer && previous.correct === Number(correct);
      }
      insertFoundationAttempt.run(requestId, exerciseId, contentVersion, answer, Number(correct), now.toISOString());
      database.exec('COMMIT');
      return true;
    } finally {
      if (database.isTransaction) database.exec('ROLLBACK');
    }
  }

  function record({ requestId, exerciseId, mode, correct }) {
    database.exec('BEGIN IMMEDIATE');
    try {
      const previous = findRequest.get(requestId);
      if (previous) {
        if (previous.exercise_id !== exerciseId || previous.mode !== mode ||
            Boolean(previous.correct) !== correct) return false;
      } else {
        if (mode === 'review' && latest.get(exerciseId)?.correct !== 0) return false;
        if (mode === 'diagnostic' && latest.get(exerciseId)) return false;
        const scope = diagnosticIds.has(exerciseId) ? 'diagnostic' : lessonIds.get(exerciseId);
        const now = new Date();
        insert.run(requestId, exerciseId, mode, Number(correct), now.toISOString(), course.version, scope);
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
      const candidates = cardCandidates.exportCandidates();
      const selectedEntry = learningEntry();
      const foundationAttempts = exportFoundationRows.all().map(row => ({ ...row, correct: Boolean(row.correct) }));
      const result = {
        formatVersion: 1,
        profile: readProfile.get(),
        attempts: exportRows.all().map(row => ({ ...row, correct: Boolean(row.correct) })),
        memory: { ...memory, ...(anki ? { anki } : {}), ...(editor ? { editor } : {}), ...(candidates ? { candidates } : {}) },
        preferences: { studyMinutes: studyMinutes(), ...(selectedEntry ? { learningEntry: selectedEntry } : {}) },
        ...(foundationAttempts.length ? { foundations: { attempts: foundationAttempts } } : {}),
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
    exportHistory,
    profileId: () => readProfile.get()?.id,
    listCards: cards.list,
    revealCard: cards.reveal,
    reviewCard: cards.review,
    correctCard: cards.correct,
    undoCardReview: cards.undo,
    prepareOfflineCards: cards.prepareOffline,
    reviewOfflineCard: cards.reviewOffline,
    cardEditor,
    ankiGlossary,
    cardCandidates,
    activateAnki: projection => activateAnki(database, cards.introduceAnki, projection),
    tutorLedger: openTutorLedger(database),
    studyMinutes,
    setStudyMinutes: minutes => writeStudyMinutes.run(minutes),
    learningEntry,
    setLearningEntry,
    foundationProgress,
    recordFoundationAttempt,
    isReady: () => Boolean(readProfile.get()),
    close: () => database.close(),
  };
}
