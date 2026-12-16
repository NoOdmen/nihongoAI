import { createHash, randomBytes } from 'node:crypto';
import pg from 'pg';
import { isDeepStrictEqual } from 'node:util';
import { fsrsConfig } from './fsrs.mjs';
import { projectProgress } from './progress-state.mjs';
import { defaultStudyMinutes, studyDurations } from './study-plan.mjs';
import { senseiRepairVersion } from './sensei-repair.mjs';
import { openPostgresTutorLedger, postgresTutorLedgerSchema } from './postgres-tutor-ledger.mjs';
import { isActiveAnswerMs } from './study-activity.mjs';

const profileQuery = 'SELECT id, created_at AS "createdAt" FROM nihongo_profile WHERE singleton = 1';
const attemptQuery = `SELECT sequence, request_id AS id, exercise_id AS "exerciseId", mode, correct,
  created_at AS "createdAt", content_version AS "contentVersion", scope_id AS "scopeId", active_answer_ms AS "activeAnswerMs"
  FROM nihongo_attempts ORDER BY sequence`;
const insertAttempt = `INSERT INTO nihongo_attempts
  (request_id, exercise_id, mode, correct, created_at, content_version, scope_id, sequence, active_answer_ms, assessment_hash)
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`;
const studyMinutesQuery = 'SELECT minutes FROM nihongo_study_preferences WHERE singleton = 1';
const writeStudyMinutes = 'INSERT INTO nihongo_study_preferences (singleton, minutes) VALUES (1, $1) ' +
  'ON CONFLICT (singleton) DO UPDATE SET minutes = excluded.minutes';

async function readStudyMinutes(client) {
  const { rows: [preferences] } = await client.query(studyMinutesQuery);
  return preferences?.minutes ?? defaultStudyMinutes;
}

async function transaction(pool, operation) {
  const client = await pool.connect();
  let brokenConnection;
  try {
    await client.query('BEGIN');
    const result = await operation(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch (rollbackError) { brokenConnection = rollbackError; }
    throw error;
  } finally {
    client.release(brokenConnection);
  }
}

async function initialize(client) {
  await client.query('SELECT pg_advisory_xact_lock(921053148)');
  await client.query(`CREATE TABLE IF NOT EXISTS nihongo_profile (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    id TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS nihongo_attempts (
    sequence BIGINT PRIMARY KEY CHECK (sequence > 0),
    request_id TEXT NOT NULL UNIQUE,
    exercise_id TEXT NOT NULL,
    mode TEXT NOT NULL CHECK (mode IN ('lesson', 'diagnostic', 'review')),
    correct BOOLEAN NOT NULL,
    created_at TEXT NOT NULL,
    content_version TEXT NOT NULL,
    scope_id TEXT
  );
  ALTER TABLE nihongo_attempts ADD COLUMN IF NOT EXISTS active_answer_ms INTEGER
    CHECK (active_answer_ms IS NULL OR active_answer_ms BETWEEN 1 AND 900000);
  ALTER TABLE nihongo_attempts ADD COLUMN IF NOT EXISTS assessment_hash TEXT;
  CREATE INDEX IF NOT EXISTS nihongo_attempts_by_exercise ON nihongo_attempts (exercise_id, sequence);
  CREATE TABLE IF NOT EXISTS nihongo_study_preferences (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    minutes INTEGER NOT NULL CHECK (minutes IN (10, 20, 30, 60, 90, 120))
  );
  ${postgresTutorLedgerSchema}`);
  await client.query('INSERT INTO nihongo_profile VALUES (1, $1, $2) ON CONFLICT (singleton) DO NOTHING',
    [randomBytes(16).toString('hex'), new Date().toISOString()]);
}

const localSections = new Map([
  ['lessonRoutes', 'четырёхэтапные уроки'], ['recovery', 'оценку навыков'],
  ['recoveryPractice', 'практику восстановления'], ['recoveryTransfers', 'отложенные проверки восстановления'],
  ['foundations', 'историю каны и первых фраз'], ['transfers', 'отложенные проверки'],
  ['senseiCafe', 'диалог с Sensei'], ['senseiConversation', 'многошаговый разговор с Sensei'],
  ['senseiPreferences', 'настройки Sensei'], ['senseiListeningPreferences', 'настройки аудирования Sensei'],
]);

function rejectLossyImport(input) {
  const losses = new Set();
  function inspect(value, supported, scope, known = new Map()) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      losses.add('неверный формат ' + scope);
      return;
    }
    for (const key of Object.keys(value)) {
      if (!supported.includes(key)) losses.add(known.get(key) ?? ('неизвестное поле ' + scope + '.' +
        (/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/u.test(key) ? key : '?')));
    }
  }
  inspect(input, ['formatVersion', 'profile', 'attempts', 'preferences', 'memory'], 'export', localSections);
  inspect(input?.profile, ['id', 'createdAt'], 'profile');
  if (input?.preferences !== undefined) {
    inspect(input.preferences, ['studyMinutes'], 'preferences', new Map([['learningEntry', 'выбор маршрута']]));
  }
  if (Array.isArray(input?.transfers?.attempts) && input.transfers.attempts.some(row => row?.contentVersion === senseiRepairVersion)) {
    losses.add('проверки разбора ошибок Sensei');
  }
  const memory = input?.memory;
  if (memory !== undefined) {
    inspect(memory, ['formatVersion', 'configs', 'cards', 'reviews', 'corrections', 'undos'], 'memory');
    if (memory?.formatVersion !== undefined && memory.formatVersion !== 1) losses.add('версию данных карточек');
    if (memory?.configs !== undefined && !isDeepStrictEqual(memory.configs, []) &&
        !isDeepStrictEqual(memory.configs, [{ id: fsrsConfig.id, definition: fsrsConfig.definition }])) losses.add('настройки FSRS');
    for (const key of ['cards', 'reviews', 'corrections', 'undos']) {
      if (memory?.[key] === undefined && ['corrections', 'undos'].includes(key)) continue;
      if (!isDeepStrictEqual(memory?.[key], [])) losses.add('карточки (memory.' + key + ')');
    }
  }
  if (Array.isArray(input?.attempts)) {
    for (const row of input.attempts) inspect(row, ['sequence', 'id', 'exerciseId', 'mode', 'correct',
      'createdAt', 'contentVersion', 'scopeId', 'activeAnswerMs'], 'attempts');
  }
  if (losses.size) throw new Error('Выгрузка содержит неподдерживаемые данные — ' + [...losses].join(', ') +
    '. Импорт остановлен. Сохраните резерв SQLite.');
}

export function normalizedHistory(input) {
  rejectLossyImport(input);
  const { profile, attempts } = input ?? {};
  const date = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/u.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
  if (input?.formatVersion !== 1 || typeof profile?.id !== 'string' || !/^[a-f0-9]{32}$/u.test(profile.id) ||
      !date(profile.createdAt) || !Array.isArray(attempts)) {
    throw new Error('Ожидается выгрузка истории NihongoAI формата 1.');
  }
  let previous = 0;
  const ids = new Set();
  const rows = attempts.map(row => {
    const { sequence, id, exerciseId, mode, correct, createdAt, contentVersion, scopeId, activeAnswerMs } = row ?? {};
    if (!Number.isSafeInteger(sequence) || sequence <= previous || typeof id !== 'string' ||
        !/^[a-f0-9-]{36}$/u.test(id) || ids.has(id) || typeof exerciseId !== 'string' || !exerciseId ||
        !['lesson', 'diagnostic', 'review'].includes(mode) || typeof correct !== 'boolean' || !date(createdAt) ||
        typeof contentVersion !== 'string' || !contentVersion || (scopeId !== null && typeof scopeId !== 'string') ||
        (Object.hasOwn(row ?? {}, 'activeAnswerMs') && !isActiveAnswerMs(activeAnswerMs))) {
      throw new Error('В выгрузке найдена несовместимая запись попытки.');
    }
    previous = sequence;
    ids.add(id);
    return { sequence, id, exerciseId, mode, correct, createdAt, contentVersion, scopeId,
      ...(activeAnswerMs === undefined ? {} : { activeAnswerMs }) };
  });
  const studyMinutes = input.preferences?.studyMinutes ?? defaultStudyMinutes;
  if (!studyDurations.includes(studyMinutes)) {
    throw new Error('В выгрузке указана неподдерживаемая длительность занятия.');
  }
  return { formatVersion: 1, profile: { id: profile.id, createdAt: profile.createdAt }, attempts: rows,
    preferences: { studyMinutes } };
}

function history(profile, rows, studyMinutes) {
  const attempts = rows.map(({ activeAnswerMs, ...row }) => ({
    ...row, sequence: Number(row.sequence),
    ...(activeAnswerMs === null ? {} : { activeAnswerMs }),
  }));
  return { formatVersion: 1, profile, attempts, preferences: { studyMinutes } };
}

export async function openPostgresProgress(connectionString, course) {
  const pool = new pg.Pool({ connectionString, connectionTimeoutMillis: 5000 });
  pool.on('error', error => console.error('Ошибка соединения PostgreSQL:', error.code ?? error.name));
  try {
    await transaction(pool, initialize);
  } catch (error) {
    await pool.end();
    throw error;
  }

  const diagnosticIds = new Set(course.diagnostic.map(exercise => exercise.id));
  const lessonIds = new Map(course.lessons.flatMap(lesson => lesson.exercises.map(exercise => [exercise.id, lesson.id])));

  async function snapshot(context) {
    const read = async client => {
      if (context) context.profileId = (await client.query(profileQuery + ' FOR SHARE')).rows[0].id;
      const { rows } = await client.query('SELECT sequence, exercise_id, mode, correct FROM nihongo_attempts ORDER BY sequence');
      return projectProgress(course, diagnosticIds, lessonIds, rows, context?.attemptRevisions);
    };
    return context ? transaction(pool, read) : read(pool);
  }

  function record({ requestId, exerciseId, mode, correct, activeAnswerMs = null, assessment, attemptRevision, expectedProfile }) {
    const hash = assessment ? createHash('sha256')
      .update(JSON.stringify([requestId, course.version, assessment.entered, assessment.status])).digest('hex') : null;
    return transaction(pool, async client => {
      const locked = await client.query(profileQuery + ' FOR UPDATE');
      if (expectedProfile !== undefined && expectedProfile !== locked.rows[0].id) return false;
      const { rows: [previous] } = await client.query(
        'SELECT exercise_id, mode, correct, assessment_hash FROM nihongo_attempts WHERE request_id = $1', [requestId]);
      if (previous) return previous.exercise_id === exerciseId && previous.mode === mode && previous.correct === correct &&
        (previous.assessment_hash === null || previous.assessment_hash === hash);
      if (activeAnswerMs !== null && !isActiveAnswerMs(activeAnswerMs)) return false;
      if (mode !== 'lesson' || attemptRevision !== undefined) {
        const { rows: [latest] } = await client.query(
          'SELECT sequence, correct FROM nihongo_attempts WHERE exercise_id = $1 ORDER BY sequence DESC LIMIT 1', [exerciseId]);
        if (attemptRevision !== undefined && attemptRevision !== Number(latest?.sequence ?? 0)) return false;
        if ((mode === 'review' && latest?.correct !== false) || (mode === 'diagnostic' && latest)) return false;
      }
      const { rows: [{ sequence }] } = await client.query('SELECT COALESCE(max(sequence), 0) + 1 AS sequence FROM nihongo_attempts');
      const scope = diagnosticIds.has(exerciseId) ? 'diagnostic' : lessonIds.get(exerciseId);
      await client.query(insertAttempt, [requestId, exerciseId, mode, correct, new Date().toISOString(),
        course.version, scope, sequence, activeAnswerMs, hash]);
      return true;
    });
  }

  function exportHistory() {
    return transaction(pool, async client => {
      const { rows: [profile] } = await client.query(profileQuery + ' FOR SHARE');
      return history(profile, (await client.query(attemptQuery)).rows, await readStudyMinutes(client));
    });
  }

  async function lookupTutorAttempt(exerciseId) {
    const { rows: [row] } = await pool.query(`
      SELECT profile.id AS "profileId", attempt.request_id AS "attemptId",
        attempt.mode, attempt.content_version AS "contentVersion"
      FROM nihongo_profile AS profile
      LEFT JOIN (
        SELECT request_id, mode, content_version FROM nihongo_attempts
        WHERE exercise_id = $1 ORDER BY sequence DESC LIMIT 1
      ) AS attempt ON TRUE
      WHERE profile.singleton = 1
    `, [exerciseId]);
    const { profileId = null, attemptId = null, mode, contentVersion } = row ?? {};
    return { profileId, attempt: attemptId === null ? null : { id: attemptId, mode, contentVersion } };
  }

  async function studyActivity({ from, through }) {
    const { rows } = await pool.query(`
      SELECT profile.id AS "profileId", attempt.created_at AS at,
        CASE attempt.mode WHEN 'diagnostic' THEN 'diagnostic' ELSE 'practice' END AS kind,
        attempt.active_answer_ms AS "activeAnswerMs", attempt.mode AS "paceKind", attempt.exercise_id AS "paceItem",
        attempt.content_version AS "paceVersion", attempt.request_id AS "paceId"
      FROM nihongo_profile AS profile LEFT JOIN nihongo_attempts AS attempt
        ON attempt.created_at BETWEEN $1 AND $2
      WHERE profile.singleton = 1
    `, [from, through]);
    return { profileId: rows[0].profileId, scope: 'classic', events: rows.filter(row => row.at !== null) };
  }

  function importHistory(input) {
    const imported = normalizedHistory(input);
    return transaction(pool, async client => {
      const { rows: [profile] } = await client.query(profileQuery + ' FOR UPDATE');
      const { rows } = await client.query(attemptQuery);
      if (JSON.stringify(history(profile, rows, await readStudyMinutes(client))) === JSON.stringify(imported)) return 0;
      if (rows.length) throw new Error('В PostgreSQL уже есть учебные попытки. Импорт отменён.');
      await client.query('UPDATE nihongo_profile SET id = $1, created_at = $2 WHERE singleton = 1',
        [imported.profile.id, imported.profile.createdAt]);
      await client.query(writeStudyMinutes, [imported.preferences.studyMinutes]);
      for (const row of imported.attempts) {
        await client.query(insertAttempt, [row.id, row.exerciseId, row.mode, row.correct, row.createdAt,
          row.contentVersion, row.scopeId, row.sequence, row.activeAnswerMs ?? null, null]);
      }
      const restored = history((await client.query(profileQuery)).rows[0],
        (await client.query(attemptQuery)).rows, await readStudyMinutes(client));
      if (!isDeepStrictEqual(restored, imported)) throw new Error('Проверка перенесённой истории не прошла. Импорт отменён.');
      return imported.attempts.length;
    });
  }

  const isReady = async () => (await pool.query(profileQuery)).rowCount === 1;
  const tutorLedger = openPostgresTutorLedger(operation => transaction(pool, async client => {
    await client.query(profileQuery + ' FOR UPDATE');
    return operation(client);
  }));
  return { snapshot, record, exportHistory, importHistory, lookupTutorAttempt, studyActivity, isReady,
    attemptProfile: async () => (await pool.query(profileQuery)).rows[0].id,
    tutorLedger,
    studyMinutes: () => readStudyMinutes(pool),
    setStudyMinutes: (minutes, guard) => transaction(pool, async client => {
      const { rows: [profile] } = await client.query(profileQuery + ' FOR UPDATE');
      if (guard && (profile.id !== guard.profileId || await readStudyMinutes(client) !== guard.previousMinutes)) return false;
      await client.query(writeStudyMinutes, [minutes]);
      return true;
    }),
    close: () => pool.end() };
}
