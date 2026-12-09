import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {getDailyPlan,savePlanSettings} from '../server/plan.mjs';
import {submitAttempt} from '../server/lesson.mjs';
import {rateReview} from '../server/reviews.mjs';

test('empty plan has explicit defaults and no invented duration or writes',()=>{
 const dir=mkdtempSync(join(tmpdir(),'nihongo-plan-'));
 try { const plan=getDailyPlan(dir); assert.deepEqual(plan.settings,{dailyGoal:2,minutes:15}); assert.equal(plan.reviews.available,false); assert.equal(plan.suggestions[0].id,'starter-topic-copula'); assert.equal(plan.suggestions[0].estimatedMinutes,null); assert.equal(existsSync(join(dir,'plan.sqlite')),false); }
 finally {rmSync(dir,{recursive:true,force:true});}
});
test('settings validation is atomic and preferences survive reopening',()=>{
 const dir=mkdtempSync(join(tmpdir(),'nihongo-plan-'));
 try {assert.deepEqual(savePlanSettings(dir,{dailyGoal:4,minutes:25}),{dailyGoal:4,minutes:25});
 for (const invalid of [{dailyGoal:0,minutes:25},{dailyGoal:4,minutes:121},{dailyGoal:2.5,minutes:10},{dailyGoal:2,minutes:10,extra:true}]) assert.throws(()=>savePlanSettings(dir,invalid),RangeError);
 assert.deepEqual(getDailyPlan(dir).settings,{dailyGoal:4,minutes:25});}
 finally {rmSync(dir,{recursive:true,force:true});}
});
test('recommendations use current completed prerequisites and actually due imported cards',()=>{
 const dir=mkdtempSync(join(tmpdir(),'nihongo-plan-')); const path=join(dir,'learner.sqlite');
 try {
  submitAttempt(path,{clientId:'a',lessonId:'starter-topic-copula',exerciseId:'starter-topic-copula-1',answer:'Это книга.'});
  submitAttempt(path,{clientId:'b',lessonId:'starter-topic-copula',exerciseId:'starter-topic-copula-2',answer:'ва'});
  writeFileSync(join(dir,'anki-cards.json'),JSON.stringify({cards:[{id:'one',deck:'deck',front:'private',back:'private'}]}));
  rateReview(dir,{id:'one',clientId:'r',rating:'good'});
  const db=new DatabaseSync(join(dir,'reviews.sqlite'));try{db.prepare('UPDATE fsrs_cards SET due_at=?').run('2000-01-01T00:00:00.000Z');}finally{db.close();}
  const plan=getDailyPlan(dir); assert.equal(plan.reviews.due,1); assert.equal(plan.remainingReviewGoal,1); assert.equal(plan.suggestions[0].kind,'review'); assert.equal(plan.suggestions[1].id,'starter-negative-copula');
  assert.equal(plan.activity.attempts,2); assert.equal(plan.activity.reviews,1); assert.doesNotMatch(JSON.stringify(plan),/private/);
 } finally {rmSync(dir,{recursive:true,force:true});}
});

test('plan HTTP saves valid settings and rejects invalid input',async t=>{
 const {createApp}=await import('../server/main.mjs'); const dir=mkdtempSync(join(tmpdir(),'nihongo-plan-http-'));
 const server=createApp({dataRoot:dir}); await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{await new Promise(resolve=>server.close(resolve));rmSync(dir,{recursive:true,force:true});});
 const base=`http://127.0.0.1:${server.address().port}`, options=body=>({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 assert.equal((await fetch(base+'/api/v1/plan/settings',options({dailyGoal:4,minutes:20}))).status,200);
 assert.equal((await fetch(base+'/api/v1/plan/settings',options({dailyGoal:100,minutes:20}))).status,400);
 const plan=await (await fetch(base+'/api/v1/plan')).json(); assert.deepEqual(plan.settings,{dailyGoal:4,minutes:20});
});

test('plan resumes latest available unfinished current lesson and targets one unresolved known task error',()=>{
 const dir=mkdtempSync(join(tmpdir(),'nihongo-plan-resume-'));const dbPath=join(dir,'learner.sqlite');
 try {
  submitAttempt(dbPath,{clientId:'a',lessonId:'starter-topic-copula',exerciseId:'starter-topic-copula-1',answer:'Это книга.'});
  submitAttempt(dbPath,{clientId:'b',lessonId:'starter-topic-copula',exerciseId:'starter-topic-copula-2',answer:'ва'});
  submitAttempt(dbPath,{clientId:'wrong',lessonId:'starter-negative-copula',exerciseId:'starter-negative-copula-1',answer:'これは水です。'});
  const plan=getDailyPlan(dir),lesson=plan.suggestions.find(item=>item.kind==='lesson'),error=plan.suggestions.find(item=>item.kind==='practice_error');
  assert.equal(lesson.id,'starter-negative-copula');assert.equal(lesson.action,'resume');assert.equal(lesson.exerciseId,'starter-negative-copula-1');
  assert.equal(error.exerciseId,'starter-negative-copula-1');assert.equal(plan.suggestions.filter(item=>item.kind==='practice_error').length,1);
  submitAttempt(dbPath,{clientId:'fixed',lessonId:'starter-negative-copula',exerciseId:'starter-negative-copula-1',answer:'これは水ではありません。'});
  assert.equal(getDailyPlan(dir).suggestions.some(item=>item.kind==='practice_error'),false);
  const db=new DatabaseSync(dbPath);try{db.prepare('UPDATE lesson_attempts SET lesson_version=? WHERE client_id IN (?,?)').run('old','wrong','fixed');}finally{db.close();}
  assert.equal(getDailyPlan(dir).suggestions.find(item=>item.kind==='lesson').action,'start');
 } finally {rmSync(dir,{recursive:true,force:true});}
});
test('disputed and stale errors do not become weaknesses; review counts include authored cards and limit new',async()=>{
 const {addStudyCard}=await import('../server/study-cards.mjs');const dir=mkdtempSync(join(tmpdir(),'nihongo-plan-facts-'));const path=join(dir,'learner.sqlite');
 try {
  submitAttempt(path,{clientId:'d',exerciseId:'open',answer:'неизвестный ответ'});
  assert.equal(getDailyPlan(dir).suggestions.some(item=>item.kind==='practice_error'),false);
  submitAttempt(path,{clientId:'old-error',lessonId:'starter-topic-copula',exerciseId:'starter-topic-copula-1',answer:'Это кошка.'});
  const db=new DatabaseSync(path);try{db.prepare('UPDATE lesson_attempts SET created_at=? WHERE client_id=?').run('2000-01-01T00:00:00.000Z','old-error');}finally{db.close();}
  assert.equal(getDailyPlan(dir).suggestions.some(item=>item.kind==='practice_error'),false);
  addStudyCard(dir,{wordId:'neko'});assert.equal(getDailyPlan(dir).reviews.newAvailable,1);
  // Synthetic imported IDs exercise the same queue limit; no private card text is returned.
  writeFileSync(join(dir,'anki-cards.json'),JSON.stringify({cards:Array.from({length:25},(_,i)=>({id:`c${i}`,deck:'d',front:'private',back:'secret'}))}));
  let plan=getDailyPlan(dir);assert.equal(plan.reviews.newAvailable,20);assert.equal(plan.reviews.due,0);assert.doesNotMatch(JSON.stringify(plan),/private|secret/);
  rateReview(dir,{id:'c0',clientId:'review-new',rating:'good'});plan=getDailyPlan(dir);assert.equal(plan.reviews.newAvailable,19);
 } finally {rmSync(dir,{recursive:true,force:true});}
});

test('a later disputed result suppresses an earlier error for the same task only',()=>{
 const dir=mkdtempSync(join(tmpdir(),'nihongo-plan-disputed-')),path=join(dir,'learner.sqlite');
 try {
  submitAttempt(path,{clientId:'error-a',lessonId:'starter-topic-copula',exerciseId:'starter-topic-copula-1',answer:'Это кошка.'});
  submitAttempt(path,{clientId:'error-b',lessonId:'starter-topic-copula',exerciseId:'starter-topic-copula-2',answer:'ха'});
  const db=new DatabaseSync(path);try{db.prepare('UPDATE lesson_attempts SET verdict=? WHERE client_id=?').run('disputed','error-b');}finally{db.close();}
  const errors=getDailyPlan(dir).suggestions.filter(item=>item.kind==='practice_error');assert.equal(errors.length,1);assert.equal(errors[0].exerciseId,'starter-topic-copula-1');
 } finally {rmSync(dir,{recursive:true,force:true});}
});

test('new-card suggestion fills only goal not already covered by due reviews',()=>{
 const dir=mkdtempSync(join(tmpdir(),'nihongo-plan-mix-'));
 try {
  writeFileSync(join(dir,'anki-cards.json'),JSON.stringify({cards:[0,1,2,3].map(i=>({id:`c${i}`,deck:'d',front:'f',back:'b'}))}));
  savePlanSettings(dir,{dailyGoal:4,minutes:15});rateReview(dir,{id:'c0',clientId:'rated',rating:'good'});
  const db=new DatabaseSync(join(dir,'reviews.sqlite'));try{db.prepare('UPDATE fsrs_cards SET due_at=? WHERE id=?').run('2000-01-01T00:00:00.000Z','c0');}finally{db.close();}
  const plan=getDailyPlan(dir);assert.equal(plan.remainingReviewGoal,3);assert.equal(plan.reviews.due,1);assert.equal(plan.reviews.newAvailable,3);
  assert.equal(plan.suggestions.find(item=>item.kind==='review').count,1);assert.equal(plan.suggestions.find(item=>item.kind==='new_cards').count,2);
 } finally {rmSync(dir,{recursive:true,force:true});}
});
test('plan shares queue validation and never creates empty review DB',()=>{
 const dir=mkdtempSync(join(tmpdir(),'nihongo-plan-card-validation-'));
 try {
  writeFileSync(join(dir,'anki-cards.json'),JSON.stringify({cards:[{id:'one',deck:'d',front:'f',back:'b'}]}));
  const plan=getDailyPlan(dir);assert.equal(plan.reviews.newAvailable,1);assert.equal(existsSync(join(dir,'reviews.sqlite')),false);
  writeFileSync(join(dir,'anki-cards.json'),JSON.stringify({cards:[{id:'bad',deck:'d',front:'f'}]}));
  assert.equal(getDailyPlan(dir).reviews.status,'unavailable');
 } finally {rmSync(dir,{recursive:true,force:true});}
});


test('gentle return lasts the first local day, preserves goal and resumes normal next day',()=>{
 const dir=mkdtempSync(join(tmpdir(),'nihongo-plan-return-'));const path=join(dir,'learner.sqlite');
 const now=new Date(2026,1,6,0,1),old=new Date(2026,1,2,23,59).toISOString();
 try {
  assert.equal(getDailyPlan(dir,now).returning.status,'no_data');
  savePlanSettings(dir,{dailyGoal:5,minutes:25});
  submitAttempt(path,{clientId:'old',lessonId:'starter-topic-copula',exerciseId:'starter-topic-copula-1',answer:'Это книга.'});
  let db=new DatabaseSync(path);try{db.prepare('UPDATE lesson_attempts SET created_at=? WHERE client_id=?').run(old,'old');}finally{db.close();}
  writeFileSync(join(dir,'anki-cards.json'),JSON.stringify({cards:[0,1,2,3,4].map(i=>({id:`c${i}`,deck:'d',front:'f',back:'b'}))}));
  db=new DatabaseSync(join(dir,'reviews.sqlite'));try{
   db.exec('CREATE TABLE fsrs_cards(id TEXT PRIMARY KEY,due_at TEXT NOT NULL,state_json TEXT NOT NULL); CREATE TABLE fsrs_log(client_id TEXT PRIMARY KEY,card_id TEXT NOT NULL,rating TEXT NOT NULL,due_at TEXT NOT NULL,log_json TEXT NOT NULL)');
   db.prepare('INSERT INTO fsrs_cards VALUES(?,?,?)').run('c0',new Date(2026,1,1).toISOString(),'{}');
   db.prepare('INSERT INTO fsrs_log VALUES(?,?,?,?,?)').run('r0','c0','good',new Date(2026,1,1).toISOString(),JSON.stringify({reviewTime:old,scheduleStatus:'new'}));
  }finally{db.close();}
  let plan=getDailyPlan(dir,now);assert.equal(plan.returning.status,'gentle');assert.equal(plan.returning.missedDays,3);
  assert.deepEqual(plan.settings,{dailyGoal:5,minutes:25});assert.equal(plan.remainingReviewGoal,5);
  assert.equal(plan.suggestions.find(item=>item.kind==='review').count,1);assert.equal(plan.suggestions.find(item=>item.kind==='new_cards').count,1);
  assert.equal(plan.suggestions.find(item=>item.kind==='lesson').action,'resume');
  db=new DatabaseSync(join(dir,'reviews.sqlite'),{readOnly:true});try{assert.equal(db.prepare('SELECT count(*) AS n FROM fsrs_log').get().n,1);}finally{db.close();}
  db=new DatabaseSync(join(dir,'kana.sqlite'));try{db.exec('CREATE TABLE kana_attempts(script TEXT,character TEXT,correct INTEGER,created_at TEXT)');db.prepare('INSERT INTO kana_attempts VALUES(?,?,?,?)').run('hiragana','あ',1,now.toISOString());}finally{db.close();}
  plan=getDailyPlan(dir,now);assert.equal(plan.returning.status,'gentle');assert.equal(plan.suggestions.find(item=>item.kind==='new_cards').count,1);
  db=new DatabaseSync(join(dir,'reviews.sqlite'));try{db.prepare('INSERT INTO fsrs_log VALUES(?,?,?,?,?)').run('r1','c1','good',now.toISOString(),JSON.stringify({reviewTime:now.toISOString(),scheduleStatus:'new'}));}finally{db.close();}
  plan=getDailyPlan(dir,now);assert.equal(plan.returning.status,'gentle');assert.equal(plan.suggestions.find(item=>item.kind==='review').count,1);assert.equal(plan.suggestions.some(item=>item.kind==='new_cards'),false);assert.equal(plan.settings.dailyGoal,5);
  plan=getDailyPlan(dir,new Date(2026,1,7,0,1));assert.equal(plan.returning.status,'normal');assert.equal(plan.suggestions.find(item=>item.kind==='new_cards').count,4);
 } finally {rmSync(dir,{recursive:true,force:true});}
});
test('return detection uses local day boundaries and does not infer a gap from invalid history',()=>{
 const dir=mkdtempSync(join(tmpdir(),'nihongo-plan-calendar-'));const path=join(dir,'learner.sqlite');
 const now=new Date(2026,1,6,0,1);
 try {
  submitAttempt(path,{clientId:'boundary',lessonId:'starter-topic-copula',exerciseId:'starter-topic-copula-1',answer:'Это книга.'});
  const db=new DatabaseSync(path);try{db.prepare('UPDATE lesson_attempts SET created_at=?').run(new Date(2026,1,5,23,59).toISOString());}finally{db.close();}
  assert.equal(getDailyPlan(dir,now).returning.missedDays,0);assert.equal(getDailyPlan(dir,now).returning.status,'normal');
  const onlyToday=mkdtempSync(join(tmpdir(),'nihongo-plan-today-'));try {const todayDb=new DatabaseSync(join(onlyToday,'kana.sqlite'));try{todayDb.exec('CREATE TABLE kana_attempts(script TEXT,character TEXT,correct INTEGER,created_at TEXT)');todayDb.prepare('INSERT INTO kana_attempts VALUES(?,?,?,?)').run('hiragana','あ',1,now.toISOString());}finally{todayDb.close();}assert.equal(getDailyPlan(onlyToday,now).returning.status,'normal');}finally{rmSync(onlyToday,{recursive:true,force:true});}
  const broken=new DatabaseSync(join(dir,'kana.sqlite'));try{broken.exec('CREATE TABLE kana_attempts(script TEXT,character TEXT,correct INTEGER,created_at TEXT)');broken.prepare('INSERT INTO kana_attempts VALUES(?,?,?,?)').run('hiragana','あ',1,'not-a-time');}finally{broken.close();}
  assert.equal(getDailyPlan(dir,now).returning.status,'unavailable');
 } finally {rmSync(dir,{recursive:true,force:true});}
});

test('return gap counts local calendar days through daylight-saving change',()=>{
 const previous=process.env.TZ;process.env.TZ='America/New_York';
 const dir=mkdtempSync(join(tmpdir(),'nihongo-plan-dst-'));const path=join(dir,'learner.sqlite');
 try {
  const now=new Date(2026,2,11,0,1),last=new Date(2026,2,7,23,59);
  assert.notEqual(now.getTimezoneOffset(),last.getTimezoneOffset());
  submitAttempt(path,{clientId:'dst',lessonId:'starter-topic-copula',exerciseId:'starter-topic-copula-1',answer:'Это книга.'});
  const db=new DatabaseSync(path);try{db.prepare('UPDATE lesson_attempts SET created_at=?').run(last.toISOString());}finally{db.close();}
  const plan=getDailyPlan(dir,now);assert.equal(plan.returning.status,'gentle');assert.equal(plan.returning.missedDays,3);
 } finally {rmSync(dir,{recursive:true,force:true});if(previous===undefined)delete process.env.TZ;else process.env.TZ=previous;}
});
