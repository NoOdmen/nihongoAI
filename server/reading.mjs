import { DatabaseSync } from 'node:sqlite';

const reading = {
  id:'starter-two-books',version:'1',title:'Две книги',status:'review_needed',
  coverage:'Авторский короткий текст по начальным конструкциям; ожидает лингвистической проверки. Уровень JLPT не установлен.',
  passage:[
    {segments:[{text:'これは'},{text:'私',reading:'わたし'},{text:'の'},{text:'本',reading:'ほん'},{text:'です。'}],translation:'Это моя книга.'},
    {segments:[{text:'それも'},{text:'私',reading:'わたし'},{text:'の'},{text:'本',reading:'ほん'},{text:'です。'}],translation:'То тоже моя книга.'},
    {segments:[{text:'これは'},{text:'水',reading:'みず'},{text:'ですか。'}],translation:'Это вода?'},
    {segments:[{text:'いいえ、これは'},{text:'水',reading:'みず'},{text:'ではありません。'}],translation:'Нет, это не вода.'}
  ],
  glossary:[{japanese:'私',reading:'わたし',meaning:'я'},{japanese:'本',reading:'ほん',meaning:'книга'},{japanese:'水',reading:'みず',meaning:'вода'},{japanese:'それ',reading:'それ',meaning:'то'},{japanese:'も',reading:'も',meaning:'тоже'}],
  questions:[
    {id:'owner',prompt:'Чья это книга?',options:['Моя','Друга','Не сказано'],answer:'Моя',feedback:'私の本 — «моя книга».'},
    {id:'also',prompt:'Что сказано о другом предмете?',options:['Это тоже моя книга.','Это вода.','Это кошка.'],answer:'Это тоже моя книга.',feedback:'それも私の本です — «то тоже моя книга».'},
    {id:'water',prompt:'Это вода?',options:['Да.','Нет.','Ответа нет.'],answer:'Нет.',feedback:'水ではありません — вежливое отрицание: «не вода».'}
  ],
  sources:[{kind:'local',locator:'МАТЕРИАЛ/TaeKim/TaeKim_RU.zip!TaeKimJapaneseGuideRu-master/particles.html',status:'license_unverified'},{kind:'local',locator:'МАТЕРИАЛ/TaeKim/TaeKim_RU.zip!TaeKimJapaneseGuideRu-master/particles3.html',status:'license_unverified'},{kind:'local',locator:'МАТЕРИАЛ/TaeKim/TaeKim_RU.zip!TaeKimJapaneseGuideRu-master/question.html',status:'license_unverified'},{kind:'public',locator:'https://www.irodori.jpf.go.jp/assets/data/starter/pdf/X_L03.pdf#page=17',status:'reference_only'}]
};

export function getReading() {
  const {questions,...rest} = reading;
  return structuredClone({...rest,questions:questions.map(({answer,feedback,...item}) => item)});
}
function openDb(path) {
  const db = new DatabaseSync(path);
  try {db.exec('PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS reading_attempts (client_id TEXT PRIMARY KEY, question_id TEXT NOT NULL, answer TEXT NOT NULL, result_json TEXT NOT NULL)'); return db;}
  catch (error) {db.close(); throw error;}
}
export function submitReading(dbPath,input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(k => !['clientId','questionId','answer'].includes(k)) || typeof input.clientId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(input.clientId)) throw new RangeError('Invalid reading attempt');
  const question = reading.questions.find(item => item.id === input.questionId);
  if (!question || !question.options.includes(input.answer)) throw new RangeError('Invalid answer');
  const db = openDb(dbPath);
  try {
    db.exec('BEGIN IMMEDIATE');
    try {
      const old = db.prepare('SELECT * FROM reading_attempts WHERE client_id=?').get(input.clientId);
      if (old) {
        if (old.question_id !== input.questionId || old.answer !== input.answer) {const error = new Error('Attempt ID already used'); error.code='ID_CONFLICT'; throw error;}
        db.exec('COMMIT'); return {...JSON.parse(old.result_json),replayed:true};
      }
      const result = {clientId:input.clientId,readingId:reading.id,version:reading.version,questionId:question.id,answer:input.answer,verdict:input.answer === question.answer ? 'correct' : 'incorrect',feedback:question.feedback,createdAt:new Date().toISOString()};
      db.prepare('INSERT INTO reading_attempts VALUES (?,?,?,?)').run(input.clientId,question.id,input.answer,JSON.stringify(result));
      db.exec('COMMIT'); return {...result,replayed:false};
    } catch (error) {db.exec('ROLLBACK'); throw error;}
  } finally {db.close();}
}
export function getReadingState(dbPath) {
  const db = openDb(dbPath);
  try {return {attempts:db.prepare('SELECT result_json FROM reading_attempts ORDER BY rowid').all().map(row => JSON.parse(row.result_json))};}
  finally {db.close();}
}
