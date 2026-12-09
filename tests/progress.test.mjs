import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { getProgress } from '../server/progress.mjs';
import { submitAttempt } from '../server/lesson.mjs';
import { rateReview } from '../server/reviews.mjs';

test('empty progress is read-only and shows no invented percentage',()=>{
  const dir=mkdtempSync(join(tmpdir(),'nihongo-progress-'));
  try {const result=getProgress(dir,new Date(2026,0,10,12)); assert.equal(result.attempts.total,0); assert.equal(result.attempts.accuracyPercent,null); assert.equal(result.reviews.total,0); assert.equal(result.lessons.every(item=>!item.completed),true); assert.equal(existsSync(join(dir,'learner.sqlite')),false); assert.equal(existsSync(join(dir,'reviews.sqlite')),false);}
  finally {rmSync(dir,{recursive:true,force:true});}
});
test('statistics count verdicts honestly and completion uses current version',()=>{
  const dir=mkdtempSync(join(tmpdir(),'nihongo-progress-')); const dbPath=join(dir,'learner.sqlite');
  try {
    submitAttempt(dbPath,{clientId:'a',exerciseId:'choice',answer:'Это книга?'});
    submitAttempt(dbPath,{clientId:'b',exerciseId:'choice',answer:'Это книга.'});
    submitAttempt(dbPath,{clientId:'c',exerciseId:'open',answer:'private-unrecognized'});
    submitAttempt(dbPath,{clientId:'d',exerciseId:'open',answer:'これは本ですか'});
    submitAttempt(dbPath,{clientId:'d',exerciseId:'open',answer:'これは本ですか'});
    writeFileSync(join(dir,'anki-cards.json'),JSON.stringify({cards:[{id:'secret-card',deck:'deck',front:'private front',back:'private back'}]}));
    rateReview(dir,{id:'secret-card',clientId:'review-id',rating:'good'});
    let progress=getProgress(dir);
    assert.deepEqual(progress.attempts,{correct:2,incorrect:1,disputed:1,other:0,total:4,accuracyPercent:67});
    assert.equal(progress.today.attempts,4); assert.equal(progress.today.reviews,1); assert.equal(progress.reviews.total,1);
    assert.equal(progress.lessons.find(item=>item.id==='desuka-prototype').completed,true);
    assert.doesNotMatch(JSON.stringify(progress),/private|secret-card|review-id/);
    const db=new DatabaseSync(dbPath); try {db.prepare("UPDATE lesson_attempts SET lesson_version='old' WHERE client_id='d'").run();} finally {db.close();}
    progress=getProgress(dir); const pilot=progress.lessons.find(item=>item.id==='desuka-prototype');
    assert.equal(pilot.completed,false); assert.equal(pilot.completedExercises,1);
  } finally {rmSync(dir,{recursive:true,force:true});}
});
test('disputed-only activity has no accuracy denominator and local day grouping is explicit',()=>{
  const dir=mkdtempSync(join(tmpdir(),'nihongo-progress-')); const path=join(dir,'learner.sqlite');
  try {submitAttempt(path,{clientId:'x',exerciseId:'open',answer:'uncertain'});
    const db=new DatabaseSync(path); try {db.prepare('UPDATE lesson_attempts SET created_at=?').run(new Date(2026,3,7,23,59).toISOString());} finally {db.close();}
    const progress=getProgress(dir,new Date(2026,3,8,12));
    assert.equal(progress.attempts.accuracyPercent,null); assert.equal(progress.attempts.disputed,1);
    assert.equal(progress.activity.find(day=>day.date==='2026-04-07').attempts,1); assert.equal(progress.today.attempts,0);
  } finally {rmSync(dir,{recursive:true,force:true});}
});

test('progress HTTP endpoint exposes aggregates and not attempt text', async t => {
  const {createApp} = await import('../server/main.mjs');
  const dir=mkdtempSync(join(tmpdir(),'nihongo-progress-http-'));
  submitAttempt(join(dir,'learner.sqlite'),{clientId:'http-test',exerciseId:'open',answer:'private response'});
  const server=createApp({dataRoot:dir}); await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));rmSync(dir,{recursive:true,force:true});});
  const response=await fetch(`http://127.0.0.1:${server.address().port}/api/v1/progress`);
  assert.equal(response.status,200); const data=await response.json();
  assert.equal(data.attempts.disputed,1); assert.equal(data.attempts.accuracyPercent,null);
  assert.doesNotMatch(JSON.stringify(data),/private response|http-test/);
});

test('task breakdown aggregates persisted lesson, reading, kana and writing without answer text',async()=>{
 const {submitReading}=await import('../server/reading.mjs');const {submitKana}=await import('../server/kana.mjs');const {submitWriting}=await import('../server/writing.mjs');
 const dir=mkdtempSync(join(tmpdir(),'nihongo-breakdown-'));
 try {
  submitAttempt(join(dir,'learner.sqlite'),{clientId:'lesson-1',exerciseId:'choice',answer:'Это книга?'});
  submitReading(join(dir,'reading.sqlite'),{clientId:'reading-1',questionId:'owner',answer:'Моя'});
  submitKana(join(dir,'kana.sqlite'),{clientId:'kana-1',script:'hiragana',character:'あ',answer:'i'});
  submitWriting(join(dir,'writing.sqlite'),{clientId:'writing-1',taskId:'eat-polite',answer:'private-unrecognized'});
  const progress=getProgress(dir),group=id=>progress.breakdown.find(item=>item.id===id);
  assert.equal(group('lesson').total,1);assert.equal(group('lesson').skills[0].id,'question-ka');
  assert.deepEqual(group('reading').tasks[0],{id:'owner',total:1,correct:1,incorrect:0,disputed:0,other:0});
  assert.equal(group('kana').tasks[0].incorrect,1);assert.equal(group('writing').tasks[0].disputed,1);
  assert.equal(progress.attempts.total,1);assert.doesNotMatch(JSON.stringify(progress),/private-unrecognized|writing-1/);
 } finally {rmSync(dir,{recursive:true,force:true});}
});
test('empty and unreadable task stores have distinct status without creating databases',()=>{
 const dir=mkdtempSync(join(tmpdir(),'nihongo-breakdown-empty-'));
 try {
  let progress=getProgress(dir);assert.equal(progress.breakdown.find(item=>item.id==='kana').status,'no_data');assert.equal(existsSync(join(dir,'kana.sqlite')),false);
  writeFileSync(join(dir,'writing.sqlite'),'not a sqlite database');progress=getProgress(dir);
  assert.equal(progress.breakdown.find(item=>item.id==='writing').status,'unavailable');assert.equal(progress.breakdown.find(item=>item.id==='reading').status,'no_data');
 } finally {rmSync(dir,{recursive:true,force:true});}
});
