import {DatabaseSync} from 'node:sqlite';
import {getChapterPracticeContent} from './chapter-practice-content.mjs';
import {gradeCourseInput} from './course-grading.mjs';
const validId=value=>typeof value==='string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
function conflict(message){const error=new Error(message);error.code='PRACTICE_CONFLICT';return error;}
function taskFor(id){const task=getChapterPracticeContent().find(item=>item.id===id);if(!task)throw new RangeError('Unknown practice task');return task;}
function checkInput(input,hasAnswer) {
 const keys=hasAnswer?['clientId','taskId','expectedVersion','answer']:['clientId','taskId','expectedVersion'];
 if(!input || typeof input!=='object' || Array.isArray(input) || Object.keys(input).some(key=>!keys.includes(key)) || !validId(input.clientId) || !validId(input.taskId) || typeof input.expectedVersion!=='string' || input.expectedVersion.length>64 || (hasAnswer && (typeof input.answer!=='string'||!input.answer.trim()||input.answer.length>500)))throw new RangeError('Invalid practice request');
}
function openDb(path){
 const db=new DatabaseSync(path);
 try{db.exec(`PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=5000;
 CREATE TABLE IF NOT EXISTS chapter_practice_hints (client_id TEXT PRIMARY KEY,task_id TEXT NOT NULL,version TEXT NOT NULL,created_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS chapter_practice_attempts (client_id TEXT PRIMARY KEY,task_id TEXT NOT NULL,chapter_id TEXT NOT NULL,version TEXT NOT NULL,answer TEXT NOT NULL,verdict TEXT NOT NULL,feedback TEXT NOT NULL,hint_used INTEGER NOT NULL,created_at TEXT NOT NULL);`);return db;}catch(error){db.close();throw error;}
}
function state(db,chapterId){
 const limit=50;
 const attempts=db.prepare('SELECT client_id AS clientId,task_id AS taskId,version,answer,verdict,feedback,hint_used AS hintUsed,created_at AS createdAt FROM chapter_practice_attempts WHERE chapter_id=? ORDER BY rowid DESC LIMIT ?').all(chapterId,limit).reverse().map(row=>({...row,hintUsed:!!row.hintUsed}));
 const grouped=db.prepare('SELECT task_id AS taskId,version,verdict,hint_used AS hintUsed,count(*) AS count FROM chapter_practice_attempts WHERE chapter_id=? GROUP BY task_id,version,verdict,hint_used').all(chapterId);
 const evidence={independentCorrect:0,assistedCorrect:0,incorrect:0,disputed:0};let totalAttempts=0;
 const currentVersions=new Map(getChapterPracticeContent().filter(task=>task.chapterId===chapterId).map(task=>[task.id,task.version]));
 for(const row of grouped){totalAttempts+=row.count;if(currentVersions.get(row.taskId)!==row.version)continue;if(row.verdict==='correct')evidence[row.hintUsed?'assistedCorrect':'independentCorrect']+=row.count;else if(row.verdict==='incorrect')evidence.incorrect+=row.count;else if(row.verdict==='disputed')evidence.disputed+=row.count;}
 return {attempts,evidence,evidenceScope:'current_versions',totalAttempts,historyLimit:limit};
}
export function getChapterPractice(dbPath,chapterId){
 const tasks=getChapterPracticeContent().filter(item=>item.chapterId===chapterId);
 if(!tasks.length)throw new RangeError('Unknown chapter');
 const db=openDb(dbPath);try{return {tasks:tasks.map(({id,chapterId,lessonIds,version,prompt,status})=>({id,chapterId,lessonIds,version,prompt,status})),...state(db,chapterId)};}finally{db.close();}
}
export function revealChapterHint(dbPath,input){
 checkInput(input,false);const task=taskFor(input.taskId);const db=openDb(dbPath);
 try {db.exec('BEGIN IMMEDIATE');try{
  const old=db.prepare('SELECT * FROM chapter_practice_hints WHERE client_id=?').get(input.clientId);
  const attempt=db.prepare('SELECT * FROM chapter_practice_attempts WHERE client_id=?').get(input.clientId);
  if(old){if(old.task_id!==input.taskId || old.version!==input.expectedVersion)throw conflict('ID already used');if(task.version!==old.version)throw conflict('Hint version changed');db.exec('COMMIT');return {hint:task.hint};}
  if(attempt)throw conflict('Attempt already completed');
  if(task.version!==input.expectedVersion)throw conflict('Version changed');
  db.prepare('INSERT INTO chapter_practice_hints VALUES (?,?,?,?)').run(input.clientId,task.id,task.version,new Date().toISOString());db.exec('COMMIT');return {hint:task.hint};
 }catch(error){db.exec('ROLLBACK');throw error;}}finally{db.close();}
}
export function submitChapterPractice(dbPath,input){
 checkInput(input,true);const db=openDb(dbPath);
 try{db.exec('BEGIN IMMEDIATE');try{
  const old=db.prepare('SELECT * FROM chapter_practice_attempts WHERE client_id=?').get(input.clientId);
  if(old){if(old.task_id!==input.taskId || old.version!==input.expectedVersion || old.answer!==input.answer)throw conflict('ID already used');
   const result={clientId:old.client_id,taskId:old.task_id,version:old.version,answer:old.answer,verdict:old.verdict,feedback:old.feedback,hintUsed:!!old.hint_used,createdAt:old.created_at,replayed:true};
   const current=state(db,old.chapter_id);db.exec('COMMIT');return {attempt:result,state:current};}
  const task=taskFor(input.taskId);
  const hint=db.prepare('SELECT * FROM chapter_practice_hints WHERE client_id=?').get(input.clientId);
  if(hint && (hint.task_id!==input.taskId || hint.version!==input.expectedVersion))throw conflict('ID already used');
  if(task.version!==input.expectedVersion)throw conflict('Version changed');
  const grade=gradeCourseInput({...task,type:'input'},input.answer),createdAt=new Date().toISOString();
  db.prepare('INSERT INTO chapter_practice_attempts VALUES (?,?,?,?,?,?,?,?,?)').run(input.clientId,task.id,task.chapterId,task.version,input.answer,grade.verdict,grade.feedback,hint?1:0,createdAt);
  const result={clientId:input.clientId,taskId:task.id,version:task.version,answer:input.answer,verdict:grade.verdict,feedback:grade.feedback,hintUsed:!!hint,createdAt,replayed:false};
  const current=state(db,task.chapterId);db.exec('COMMIT');return {attempt:result,state:current};
 }catch(error){db.exec('ROLLBACK');throw error;}}finally{db.close();}
}

export function getOfflineChapterPractice(chapterId){
 const tasks=getChapterPracticeContent().filter(item=>item.chapterId===chapterId);
 if(!tasks.length)throw new RangeError('Unknown chapter');
 return {chapterId,tasks:tasks.map(({id,version,prompt,hint})=>({id,version,prompt,hint}))};
}
