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
