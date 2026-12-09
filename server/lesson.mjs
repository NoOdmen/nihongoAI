import { DatabaseSync } from 'node:sqlite';
import { getCurriculum } from './curriculum.mjs';
import { gradeCourseInput } from './course-grading.mjs';
import { gradePilotOpen } from './pilot-grading.mjs';

const pilotId = 'desuka-prototype';
const pilotVersion = '2';

const exercises = [
  {id:'choice', skill:'question-ka', type:'choice', prompt:'Как перевести «これは本ですか。»?', options:['Это книга?', 'Это книга.', 'Где книга?']},
  {id:'open', skill:'question-ka', type:'open', prompt:'Составьте вопрос «Это книга?» по-японски. Используйте これ, 本 и конструкцию は…ですか.'},
  {id:'review', skill:'question-ka', type:'open', prompt:'Повторение: напишите «Это кошка?» по-японски. Используйте これ, 猫 и конструкцию は…ですか.'}
];
const expected = {choice:['Это книга?']};
const feedback = {
  correct:'Частица か в конце обозначает вопрос.',
  incorrect:'Обратите внимание на か в конце: эта частица обозначает вопрос.',
  disputed:'Ответ не совпал с предусмотренными вариантами. Он может быть верным, но автоматическая проверка не может это определить.'
};

export function getLesson(lessonId = pilotId) {
  if (lessonId !== pilotId) {
    const item = getCurriculum().lessons.find(x => x.id === lessonId);
    if (!item) throw new RangeError('Unknown lesson');
    return {...item, version:item.version ?? '1', provenance:'Авторский учебный материал; требуется лингвистическая проверка.', exercises:item.exercises.map(({answerIndex,feedback,accepted,errors,...exercise}) => exercise)};
  }
  return {
    id:'desuka-prototype', version:pilotVersion, title:'Пробный урок: вопрос с ですか',
    goal:'Распознавать и задавать простой вежливый вопрос с ですか.',
    prerequisite:'Знакомство с これ, частицей は и конструкцией です.',
    provenance:'Объяснение и примеры составлены для урока. Правило сверено с разделом о вежливых вопросах у Тэ Кима.',
    explanation:'Добавьте か после です, чтобы оформить вежливый вопрос. Частица は обозначает тему и в этой роли читается «ва».',
    examples:[
      {japanese:'これは本ですか。', reading:'これは ほん ですか。', translation:'Это книга?'},
      {japanese:'これは鉛筆ですか。', reading:'これは えんぴつ ですか。', translation:'Это карандаш?'},
      {japanese:'これは水ですか。', reading:'これは みず ですか。', translation:'Это вода?'},
    ],
    exercises:structuredClone(exercises),
  };
}

function openDb(path) {
  const db = new DatabaseSync(path);
  try {
    db.exec(`PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS lesson_attempts (client_id TEXT PRIMARY KEY, exercise_id TEXT NOT NULL, answer TEXT NOT NULL, verdict TEXT NOT NULL, feedback TEXT NOT NULL, created_at TEXT NOT NULL, lesson_version TEXT NOT NULL, skill TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS lesson_pending (skill TEXT PRIMARY KEY, exercise_id TEXT NOT NULL, updated_at TEXT NOT NULL);`);
    const columns = db.prepare('PRAGMA table_info(lesson_attempts)').all().map(row => row.name);
    if (!columns.includes('lesson_version')) db.exec("ALTER TABLE lesson_attempts ADD COLUMN lesson_version TEXT NOT NULL DEFAULT '1'");
    if (!columns.includes('skill')) db.exec("ALTER TABLE lesson_attempts ADD COLUMN skill TEXT NOT NULL DEFAULT 'question-ka'");
    if (!columns.includes('lesson_id')) db.exec("ALTER TABLE lesson_attempts ADD COLUMN lesson_id TEXT NOT NULL DEFAULT 'desuka-prototype'");
    return db;
  } catch (error) { db.close(); throw error; }
}

export function submitAttempt(dbPath, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(k => !['clientId','exerciseId','answer','lessonId','expectedLessonVersion'].includes(k)) || typeof input.clientId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(input.clientId) || typeof input.answer !== 'string' || !input.answer.trim() || input.answer.length > 500) throw new RangeError('Invalid attempt');
  const lessonId = input.lessonId === undefined ? pilotId : input.lessonId;
  const currentLesson = getLesson(lessonId);
  if (input.expectedLessonVersion !== undefined && (typeof input.expectedLessonVersion !== 'string' || input.expectedLessonVersion.length > 64)) throw new RangeError('Invalid lesson version');
  const courseLesson = lessonId === pilotId ? null : getCurriculum().lessons.find(item => item.id === lessonId);
  const exercise = (courseLesson ? courseLesson.exercises : exercises).find(item => item.id === input.exerciseId);
  if (!exercise || !['choice','input','open'].includes(exercise.type) || (courseLesson && exercise.type === 'open') || (exercise.type === 'choice' && !exercise.options.includes(input.answer))) throw new RangeError('Invalid exercise or choice');
  const db = openDb(dbPath);
  try {
    db.exec('BEGIN IMMEDIATE');
    try {
      const old = db.prepare('SELECT * FROM lesson_attempts WHERE client_id=?').get(input.clientId);
      if (old) {
        if (old.lesson_id !== lessonId || old.exercise_id !== input.exerciseId || old.answer !== input.answer) { const error = new Error('Attempt ID already used'); error.code = 'ID_CONFLICT'; throw error; }
        db.exec('COMMIT');
        return {clientId:old.client_id, exerciseId:old.exercise_id, answer:old.answer, verdict:old.verdict, feedback:old.feedback, createdAt:old.created_at, lessonVersion:old.lesson_version, skill:old.skill, lessonId:old.lesson_id, replayed:true};
      }
      if (input.expectedLessonVersion !== undefined && input.expectedLessonVersion !== currentLesson.version) { const error = new RangeError('Lesson version changed'); error.code = 'LESSON_VERSION_MISMATCH'; throw error; }
      if (courseLesson) {
        const grading = exercise.type === 'input' ? gradeCourseInput(exercise,input.answer) : {verdict:exercise.options[exercise.answerIndex] === input.answer ? 'correct' : 'incorrect',feedback:exercise.feedback};
        const {verdict,feedback:resultFeedback}=grading;
        const createdAt = new Date().toISOString(), skill = lessonId;
        db.prepare('INSERT INTO lesson_attempts (client_id,exercise_id,answer,verdict,feedback,created_at,lesson_version,skill,lesson_id) VALUES (?,?,?,?,?,?,?,?,?)').run(input.clientId, exercise.id, input.answer, verdict, resultFeedback, createdAt, currentLesson.version, skill, lessonId);
        db.exec('COMMIT');
        return {clientId:input.clientId,exerciseId:exercise.id,answer:input.answer,verdict,feedback:resultFeedback,createdAt,lessonVersion:currentLesson.version,skill,lessonId,replayed:false};
      }
      const grading = exercise.type === 'choice' ? {verdict:expected.choice.includes(input.answer) ? 'correct' : 'incorrect'} : gradePilotOpen(exercise.id,input.answer);
      const verdict = grading.verdict, resultFeedback = grading.feedback ?? feedback[verdict];
      const createdAt = new Date().toISOString();
      db.prepare('INSERT INTO lesson_attempts (client_id,exercise_id,answer,verdict,feedback,created_at,lesson_version,skill) VALUES (?,?,?,?,?,?,?,?)').run(input.clientId, exercise.id, input.answer, verdict, resultFeedback, createdAt, pilotVersion, exercise.skill);
      if (verdict === 'incorrect') db.prepare('INSERT INTO lesson_pending VALUES (?,?,?) ON CONFLICT(skill) DO UPDATE SET exercise_id=excluded.exercise_id, updated_at=excluded.updated_at').run(exercise.skill, 'review', createdAt);
      else if (verdict === 'correct' && exercise.id === 'review') db.prepare('DELETE FROM lesson_pending WHERE skill=?').run(exercise.skill);
      db.exec('COMMIT');
      return {clientId:input.clientId, exerciseId:exercise.id, answer:input.answer, verdict, feedback:resultFeedback, createdAt, lessonVersion:pilotVersion, skill:exercise.skill, lessonId, replayed:false};
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  } finally { db.close(); }
}

export function getLessonState(dbPath, lessonId = pilotId) {
  getLesson(lessonId);
  const db = openDb(dbPath);
  try {
    const attempts = db.prepare('SELECT client_id AS clientId, exercise_id AS exerciseId, answer, verdict, feedback, created_at AS createdAt, lesson_version AS lessonVersion, skill, lesson_id AS lessonId FROM lesson_attempts WHERE lesson_id=? ORDER BY rowid').all(lessonId).map(row => ({...row}));
    const pending = lessonId === pilotId ? db.prepare('SELECT skill, exercise_id AS exerciseId, updated_at AS updatedAt FROM lesson_pending ORDER BY skill').all().map(row => ({...row})) : [];
    return {attempts, pending};
  } finally { db.close(); }
}

export function getCurriculumProgress(dbPath) {
  const db = openDb(dbPath);
  try {
    const correct = new Set(db.prepare("SELECT DISTINCT lesson_id,lesson_version,exercise_id FROM lesson_attempts WHERE verdict='correct'").all().map(row => `${row.lesson_id}\0${row.lesson_version}\0${row.exercise_id}`));
    const completed = new Set();
    const lessons = getCurriculum().lessons.map(lesson => {
      const correctExercises = lesson.exercises.filter(exercise => correct.has(`${lesson.id}\0${lesson.version ?? '1'}\0${exercise.id}`)).length;
      const done = correctExercises === lesson.exercises.length && lesson.exercises.length > 0;
      const available = lesson.prerequisites.every(id => completed.has(id));
      if (done) completed.add(lesson.id);
      return {id:lesson.id,completed:done,correctExercises,totalExercises:lesson.exercises.length,available};
    });
    return {completedLessonIds:[...completed], recommendedLessonId:lessons.find(item => item.available && !item.completed)?.id ?? null, lessons};
  } finally { db.close(); }
}
