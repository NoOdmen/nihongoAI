import { DatabaseSync } from 'node:sqlite';

// Author-written practice. The ですか question grammar is based on the same
// verified Tae Kim reference as the pilot lesson; this dialogue is not a quote.
const dialogue={
  id:'water-at-class',version:'1',title:'Вопрос на занятии',
  description:'Вы на занятии японского и хотите спросить, вода ли это. Выберите реплики; собеседник отвечает по заранее составленному сценарию.',
  attribution:'Авторский учебный диалог. Правило о вопросе с ですか сверено с руководством Тэ Кима; реплики составлены для приложения.',
  steps:[
    {id:'greeting', speaker:'Собеседник', line:'こんにちは。', translation:'Здравствуйте.', prompt:'Поздоровайтесь в ответ.', choices:[
      {id:'hello',text:'こんにちは。'}, {id:'thanks',text:'ありがとう。'}, {id:'goodbye',text:'さようなら。'}]},
    {id:'question', speaker:'Собеседник', line:'どうぞ。', translation:'Пожалуйста (угощайтесь).', prompt:'Спросите вежливо: «Это вода?»', choices:[
      {id:'water-question',text:'これは水ですか。'}, {id:'water-statement',text:'これは水です。'}, {id:'book-question',text:'これは本ですか。'}]},
  ],
  ending:{speaker:'Собеседник',line:'はい、水です。',translation:'Да, это вода.',explanation:'Вы задали вежливый вопрос с ですか.'},
};
const responses={
  greeting:{hello:{correct:true,feedback:'Верно: こんにちは — приветствие.',reply:'こんにちは。'},thanks:{correct:false,feedback:'ありがとう означает «спасибо». Здесь сначала поздоровайтесь.',reply:'もう一度お願いします。'},goodbye:{correct:false,feedback:'さようなら означает «до свидания». Здесь диалог только начинается.',reply:'もう一度お願いします。'}},
  question:{'water-question':{correct:true,feedback:'Верно: 水 — вода, а ですか оформляет вежливый вопрос.',reply:'はい、水です。'},'water-statement':{correct:false,feedback:'Это утверждение «Это вода». Добавьте か после です, чтобы спросить.',reply:'もう一度お願いします。'},'book-question':{correct:false,feedback:'本 означает «книга». Для воды используйте 水.',reply:'もう一度お願いします。'}},
};
const identifier=value=>typeof value==='string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
function validateSession(id) {if(!identifier(id)) throw new RangeError('Invalid dialogue session');}
function openDb(path) {
  const db=new DatabaseSync(path);
  try {
    db.exec(`PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS dialogue_sessions(session_id TEXT PRIMARY KEY, version TEXT NOT NULL, step INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS dialogue_attempts(client_id TEXT PRIMARY KEY, session_id TEXT NOT NULL, step TEXT NOT NULL, choice TEXT NOT NULL, correct INTEGER NOT NULL, feedback TEXT NOT NULL, reply TEXT NOT NULL, created_at TEXT NOT NULL);`);
    return db;
  } catch(e) {db.close(); throw e;}
}
function readState(db,sessionId) {
  const session=db.prepare('SELECT version,step FROM dialogue_sessions WHERE session_id=?').get(sessionId);
  if (!session) return {sessionId,step:dialogue.steps[0].id,complete:false,history:[]};
  if (session.version!==dialogue.version || !Number.isInteger(session.step) || session.step<0 || session.step>dialogue.steps.length) throw new Error('Unsupported dialogue session');
  const history=db.prepare('SELECT client_id AS clientId,step,choice,correct,feedback,reply,created_at AS createdAt FROM dialogue_attempts WHERE session_id=? ORDER BY rowid').all(sessionId).map(row=>({...row,correct:!!row.correct}));
  return {sessionId,step:dialogue.steps[session.step]?.id ?? null,complete:session.step===dialogue.steps.length,history};
}
export function getDialogue(dbPath,sessionId) {
  validateSession(sessionId);
  const db=openDb(dbPath);
  try {return {dialogue:structuredClone(dialogue),state:readState(db,sessionId)};} finally {db.close();}
}
export function submitDialogue(dbPath,input) {
  if (!input || typeof input!=='object' || Array.isArray(input) || Object.keys(input).some(k=>!['sessionId','clientId','step','choice'].includes(k)) || !identifier(input.sessionId) || !identifier(input.clientId) || typeof input.step!=='string' || typeof input.choice!=='string' || !Object.hasOwn(responses,input.step) || !Object.hasOwn(responses[input.step],input.choice)) throw new RangeError('Invalid dialogue attempt');
  const db=openDb(dbPath);
  try {
    db.exec('BEGIN IMMEDIATE');
    try {
      const old=db.prepare('SELECT * FROM dialogue_attempts WHERE client_id=?').get(input.clientId);
      if (old) {
        if(old.session_id!==input.sessionId || old.step!==input.step || old.choice!==input.choice) {const error=new Error('Attempt ID already used');error.code='ID_CONFLICT';throw error;}
        const state=readState(db,input.sessionId);db.exec('COMMIT');
        return {attempt:{clientId:old.client_id,step:old.step,choice:old.choice,correct:!!old.correct,feedback:old.feedback,reply:old.reply,createdAt:old.created_at},state,replayed:true};
      }
      const state=readState(db,input.sessionId);
      if (state.complete || state.step!==input.step) {const error=new Error('Dialogue step changed');error.code='STEP_CONFLICT';throw error;}
      const outcome=responses[input.step][input.choice], createdAt=new Date().toISOString();
      db.prepare('INSERT INTO dialogue_sessions(session_id,version,step) VALUES(?,?,0) ON CONFLICT(session_id) DO NOTHING').run(input.sessionId,dialogue.version);
      db.prepare('INSERT INTO dialogue_attempts VALUES(?,?,?,?,?,?,?,?)').run(input.clientId,input.sessionId,input.step,input.choice,outcome.correct?1:0,outcome.feedback,outcome.reply,createdAt);
      if(outcome.correct) db.prepare('UPDATE dialogue_sessions SET step=step+1 WHERE session_id=?').run(input.sessionId);
      const updated=readState(db,input.sessionId);db.exec('COMMIT');
      return {attempt:{clientId:input.clientId,step:input.step,choice:input.choice,correct:outcome.correct,feedback:outcome.feedback,reply:outcome.reply,createdAt},state:updated,replayed:false};
    } catch(e) {db.exec('ROLLBACK');throw e;}
  } finally {db.close();}
}
