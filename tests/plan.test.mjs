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
