import { DatabaseSync } from 'node:sqlite';
import { searchDictionary } from './dictionary.mjs';

// Readings of words in a specified meaning, not universal readings of a kanji.
const IDs=['hon','neko','mizu','watashi','ue','shita','tsukue','kami'];
const identifier=value=>typeof value==='string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
function entries() {
  const dictionary=searchDictionary('').entries;
  return IDs.map(id=>{
    const word=dictionary.find(item=>item.id===id);
    if(!word || !word.japanese || !word.reading || !word.meaning)throw new Error('Missing dictionary entry');
    return word;
  });
}
function openDb(path) {
  const db=new DatabaseSync(path);
  try {db.exec('PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS kanji_attempts(client_id TEXT PRIMARY KEY,version TEXT NOT NULL,word_id TEXT NOT NULL,answer TEXT NOT NULL,correct INTEGER NOT NULL,feedback TEXT NOT NULL,created_at TEXT NOT NULL)');return db;}
  catch(error) {db.close();throw error;}
}
function state(db) {return {attempts:db.prepare('SELECT client_id AS clientId,version,word_id AS wordId,answer,correct,feedback,created_at AS createdAt FROM kanji_attempts ORDER BY rowid').all().map(row=>({...row,correct:!!row.correct}))};}
export function getKanjiContent() {
  const words=entries();
  return {id:'kanji-words',version:'1',status:'review_needed',title:'Распознавание слов с кандзи',description:'Знакомые слова. Выберите чтение слова в указанном значении. У кандзи бывают другие чтения.',sources:'Авторские задания по записям локального словаря и начальных уроков; лингвистическая проверка человеком впереди.',questions:words.map((word,index)=>({wordId:word.id,word:word.japanese,meaning:word.meaning,reading:word.reading,options:words.slice(index<4?0:4,index<4?4:8).map(item=>item.reading)}))};
}
export function getKanji(dbPath) {
  const lesson=getKanjiContent(),db=openDb(dbPath);
  try {return {lesson,state:state(db)};} finally {db.close();}
}
export function submitKanji(dbPath,input) {
  if(!input || typeof input!=='object' || Array.isArray(input) || Object.keys(input).some(k=>!['clientId','wordId','answer'].includes(k)) || !identifier(input.clientId) || typeof input.wordId!=='string' || typeof input.answer!=='string') throw new RangeError('Invalid kanji attempt');
  const words=entries(),word=words.find(entry=>entry.id===input.wordId);
  if(!word || !words.some(entry=>entry.reading===input.answer)) throw new RangeError('Invalid kanji choice');
  const db=openDb(dbPath);
  try {
    db.exec('BEGIN IMMEDIATE');
    try {
      const old=db.prepare('SELECT * FROM kanji_attempts WHERE client_id=?').get(input.clientId);
      if(old){
        if(old.word_id!==input.wordId || old.answer!==input.answer){const error=new Error('Attempt ID already used');error.code='ID_CONFLICT';throw error;}
        const result=state(db);db.exec('COMMIT');
        return {attempt:{clientId:old.client_id,version:old.version,wordId:old.word_id,answer:old.answer,correct:!!old.correct,feedback:old.feedback,createdAt:old.created_at},state:result,replayed:true};
      }
      const correct=input.answer===word.reading,feedback=correct?`Верно: ${word.japanese} в значении «${word.meaning}» читается ${word.reading}.`:`${word.japanese} в значении «${word.meaning}» читается ${word.reading}.`,createdAt=new Date().toISOString();
      db.prepare('INSERT INTO kanji_attempts VALUES(?,?,?,?,?,?,?)').run(input.clientId,'1',word.id,input.answer,correct?1:0,feedback,createdAt);
      const result=state(db);db.exec('COMMIT');
      return {attempt:{clientId:input.clientId,version:'1',wordId:word.id,answer:input.answer,correct,feedback,createdAt},state:result,replayed:false};
    } catch(error) {db.exec('ROLLBACK');throw error;}
  } finally {db.close();}
}
