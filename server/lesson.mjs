import { DatabaseSync } from 'node:sqlite';

const exercises = [
  {id:'choice', skill:'question-ka', type:'choice', prompt:'Как перевести «これは本ですか。»?', options:['Это книга?', 'Это книга.', 'Где книга?']},
  {id:'open', skill:'question-ka', type:'open', prompt:'Напишите по-японски: «Это книга?» Используйте これ и 本.'},
  {id:'review', skill:'question-ka', type:'open', prompt:'Повторение: напишите по-японски «Это кошка?» Используйте これ и 猫.'}
];
const normalize = value => value.normalize('NFKC').replace(/\s/gu, '').replace(/[。？?！!]+$/u, '');
const expected = {choice:['Это книга?'], open:['これは本ですか','これはほんですか'], review:['これは猫ですか','これはねこですか']};
const knownIncorrect = {open:['これは本です','これはほんです'], review:['これは猫です','これはねこです']};
const feedback = {
  correct:'Частица か в конце обозначает вопрос.',
  incorrect:'Обратите внимание на か в конце: эта частица обозначает вопрос.',
  disputed:'Ответ не совпал с предусмотренными вариантами. Он может быть верным, но автоматическая проверка не может это определить.'
};

export function getLesson() {
  return {
    id:'desuka-prototype', version:'1', title:'Пробный урок: вопрос с ですか',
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
    return db;
  } catch (error) { db.close(); throw error; }
}

export function submitAttempt(dbPath, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(k => !['clientId','exerciseId','answer'].includes(k)) || typeof input.clientId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(input.clientId) || typeof input.answer !== 'string' || !input.answer.trim() || input.answer.length > 500) throw new RangeError('Invalid attempt');
  const exercise = exercises.find(item => item.id === input.exerciseId);
  if (!exercise || (exercise.type === 'choice' && !exercise.options.includes(input.answer))) throw new RangeError('Invalid exercise or choice');
  const db = openDb(dbPath);
  try {
    db.exec('BEGIN IMMEDIATE');
    try {
      const old = db.prepare('SELECT * FROM lesson_attempts WHERE client_id=?').get(input.clientId);
      if (old) {
        if (old.exercise_id !== input.exerciseId || old.answer !== input.answer) { const error = new Error('Attempt ID already used'); error.code = 'ID_CONFLICT'; throw error; }
        db.exec('COMMIT');
        return {clientId:old.client_id, exerciseId:old.exercise_id, answer:old.answer, verdict:old.verdict, feedback:old.feedback, createdAt:old.created_at, lessonVersion:old.lesson_version, skill:old.skill, replayed:true};
      }
      const correct = expected[exercise.id].some(value => exercise.type === 'choice' ? value === input.answer : normalize(value) === normalize(input.answer));
      const incorrect = exercise.type === 'choice' || (knownIncorrect[exercise.id] ?? []).some(value => normalize(value) === normalize(input.answer));
      const verdict = correct ? 'correct' : incorrect ? 'incorrect' : 'disputed';
      const createdAt = new Date().toISOString();
      db.prepare('INSERT INTO lesson_attempts (client_id,exercise_id,answer,verdict,feedback,created_at,lesson_version,skill) VALUES (?,?,?,?,?,?,?,?)').run(input.clientId, exercise.id, input.answer, verdict, feedback[verdict], createdAt, '1', exercise.skill);
      if (verdict === 'incorrect') db.prepare('INSERT INTO lesson_pending VALUES (?,?,?) ON CONFLICT(skill) DO UPDATE SET exercise_id=excluded.exercise_id, updated_at=excluded.updated_at').run(exercise.skill, 'review', createdAt);
      else if (verdict === 'correct' && exercise.id === 'review') db.prepare('DELETE FROM lesson_pending WHERE skill=?').run(exercise.skill);
      db.exec('COMMIT');
      return {clientId:input.clientId, exerciseId:exercise.id, answer:input.answer, verdict, feedback:feedback[verdict], createdAt, lessonVersion:'1', skill:exercise.skill, replayed:false};
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  } finally { db.close(); }
}

export function getLessonState(dbPath) {
  const db = openDb(dbPath);
  try {
    const attempts = db.prepare('SELECT client_id AS clientId, exercise_id AS exerciseId, answer, verdict, feedback, created_at AS createdAt, lesson_version AS lessonVersion, skill FROM lesson_attempts ORDER BY rowid').all().map(row => ({...row}));
    const pending = db.prepare('SELECT skill, exercise_id AS exerciseId, updated_at AS updatedAt FROM lesson_pending ORDER BY skill').all().map(row => ({...row}));
    return {attempts, pending};
  } finally { db.close(); }
}
