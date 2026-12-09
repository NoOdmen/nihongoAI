import { DatabaseSync } from 'node:sqlite';

const diagnostic = {
  id:'starter-skills', version:'1', title:'Проверка начальных навыков',
  coverage:'Пять отдельных навыков начальной программы. Это не определение уровня JLPT и не диагностика 12 глав Minna; соответствие главам не установлено. Авторские задания ожидают лингвистической проверки.',
  items:[
    {id:'topic',skill:'Тема и утверждение',lessonId:'starter-topic-copula',prompt:'Как перевести «これは水です。»?',options:['Это вода.','Это кошка.','Это вода?'],answer:'Это вода.',feedback:'水（みず） — вода; です оформляет вежливое утверждение.'},
    {id:'negative',skill:'Отрицание',lessonId:'starter-negative-copula',prompt:'Что означает «これは猫ではありません。»?',options:['Это кошка.','Это не кошка.','Это кошка?'],answer:'Это не кошка.',feedback:'ではありません выражает вежливое отрицание.'},
    {id:'question',skill:'Вопрос с か',lessonId:'starter-question-ka',prompt:'Какая фраза означает «Это книга?»?',options:['これは本です。','これは本ではありません。','これは本ですか。'],answer:'これは本ですか。',feedback:'В этом вопросе か стоит после です.'},
    {id:'also',skill:'Частица も',lessonId:'starter-also-mo',prompt:'これは水です。それも水です。 Что сообщает второе предложение?',options:['То тоже вода.','То не вода.','То вода?'],answer:'То тоже вода.',feedback:'も добавляет значение «тоже».'},
    {id:'possession',skill:'Связь с の',lessonId:'starter-possessive-no',prompt:'Как перевести «友達の本»?',options:['друг книги','книга друга','тоже книга'],answer:'книга друга',feedback:'友達 — друг, 本 — книга; の связывает владельца и предмет.'}
  ]
};

export function getDiagnostic() {
  return {...diagnostic,items:diagnostic.items.map(({answer,feedback,...item}) => structuredClone(item))};
}

function openDb(path) {
  const db = new DatabaseSync(path);
  try {
    db.exec(`PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS diagnostic_attempts (client_id TEXT PRIMARY KEY, answers_json TEXT NOT NULL, result_json TEXT NOT NULL);`);
    return db;
  } catch (error) { db.close(); throw error; }
}

export function submitDiagnostic(dbPath, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(k => !['clientId','answers'].includes(k)) || typeof input.clientId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(input.clientId) || !Array.isArray(input.answers) || input.answers.length !== diagnostic.items.length) throw new RangeError('Invalid diagnostic submission');
  const choices = new Map();
  for (const entry of input.answers) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) || Object.keys(entry).some(k => !['itemId','answer'].includes(k))) throw new RangeError('Invalid answer');
    const item = diagnostic.items.find(x => x.id === entry.itemId);
    if (!item || choices.has(item.id) || !item.options.includes(entry.answer)) throw new RangeError('Invalid answer');
    choices.set(item.id,entry.answer);
  }
  const canonical = JSON.stringify(diagnostic.items.map(item => ({itemId:item.id,answer:choices.get(item.id)})));
  const db = openDb(dbPath);
  try {
    db.exec('BEGIN IMMEDIATE');
    try {
      const old = db.prepare('SELECT answers_json,result_json FROM diagnostic_attempts WHERE client_id=?').get(input.clientId);
      if (old) {
        if (old.answers_json !== canonical) {const error = new Error('Diagnostic ID already used'); error.code='ID_CONFLICT'; throw error;}
        db.exec('COMMIT'); return {...JSON.parse(old.result_json),replayed:true};
      }
      const results = diagnostic.items.map(item => ({itemId:item.id,skill:item.skill,lessonId:item.lessonId,correct:choices.get(item.id) === item.answer,feedback:item.feedback}));
      const result = {clientId:input.clientId,diagnosticId:diagnostic.id,version:diagnostic.version,createdAt:new Date().toISOString(),coverage:diagnostic.coverage,results,correctCount:results.filter(x => x.correct).length,totalCount:results.length,recommendedLessonId:results.find(x => !x.correct)?.lessonId ?? null};
      db.prepare('INSERT INTO diagnostic_attempts VALUES (?,?,?)').run(input.clientId,canonical,JSON.stringify(result));
      db.exec('COMMIT'); return {...result,replayed:false};
    } catch (error) {db.exec('ROLLBACK'); throw error;}
  } finally {db.close();}
}

export function getDiagnosticHistory(dbPath) {
  const db = openDb(dbPath);
  try {return db.prepare('SELECT result_json FROM diagnostic_attempts ORDER BY rowid DESC').all().map(row => JSON.parse(row.result_json));}
  finally {db.close();}
}
