import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { getErrorSuggestions } from '../server/error-suggestions.mjs';
import { createApp } from '../server/main.mjs';

test('suggestions use recent specific errors, deduplicate words and exclude answers', () => {
  const dir = mkdtempSync(join(tmpdir(),'nihongo-suggestions-'));
  try {
    assert.deepEqual(getErrorSuggestions(dir).suggestions,[]);
    const db = new DatabaseSync(join(dir,'learner.sqlite'));
    db.exec('CREATE TABLE lesson_attempts (lesson_id TEXT, exercise_id TEXT, verdict TEXT, answer TEXT)');
    const insert = db.prepare('INSERT INTO lesson_attempts VALUES (?,?,?,?)');
    insert.run('starter-topic-copula','starter-topic-copula-1','incorrect','PRIVATE-ANSWER');
    insert.run('starter-negative-copula','starter-negative-copula-2','incorrect','PRIVATE-ANSWER');
    insert.run('starter-question-ka','starter-question-ka-2','incorrect','PRIVATE-ANSWER');
    insert.run('starter-question-ka','starter-question-ka-2','correct','PRIVATE-ANSWER');
    insert.run('other-lesson','starter-negative-copula-1','incorrect','PRIVATE-ANSWER');
    db.close();
    const result = getErrorSuggestions(dir);
    assert.deepEqual(result.suggestions.map(item => item.wordId),['hon']);
    assert.equal(result.suggestions[0].exerciseId,'starter-negative-copula-2');
    assert.match(result.coverage,/не доказывает/);
    assert.doesNotMatch(JSON.stringify(result),/PRIVATE-ANSWER/);
    const read = new DatabaseSync(join(dir,'learner.sqlite'),{readOnly:true});
    try {assert.equal(read.prepare('SELECT count(*) AS n FROM lesson_attempts').get().n,5);}
    finally {read.close();}
  } finally {rmSync(dir,{recursive:true,force:true});}
});

test('HTTP suggestions omit private answers and require explicit card addition', async () => {
  const dir = mkdtempSync(join(tmpdir(),'nihongo-suggestions-http-'));
  const db = new DatabaseSync(join(dir,'learner.sqlite'));
  db.exec('CREATE TABLE lesson_attempts (lesson_id TEXT, exercise_id TEXT, verdict TEXT, answer TEXT)');
  db.prepare('INSERT INTO lesson_attempts VALUES (?,?,?,?)').run('starter-topic-copula','starter-topic-copula-1','incorrect','PRIVATE-ANSWER'); db.close();
  const app = createApp({dataRoot:dir});
  await new Promise(resolve => app.listen(0,'127.0.0.1',resolve));
  try {
    const url = `http://127.0.0.1:${app.address().port}`;
    const response = await fetch(`${url}/api/v1/suggestions`);
    assert.equal(response.status,200);
    const body = await response.text();
    assert.doesNotMatch(body,/PRIVATE-ANSWER/);
    assert.equal(JSON.parse(body).suggestions[0].wordId,'hon');
    assert.equal((await (await fetch(`${url}/api/v1/reviews`)).json()).available,false);
    const add = await fetch(`${url}/api/v1/dictionary/review-card`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({wordId:'hon'})});
    assert.equal((await add.json()).added,true);
    assert.equal((await (await fetch(`${url}/api/v1/reviews`)).json()).card.id,'authored:dictionary:hon:jp-ru');
  } finally {await new Promise(resolve => app.close(resolve)); rmSync(dir,{recursive:true,force:true});}
});

test('journal links latest real errors to exact authored tasks and related practice without private answers',async()=>{
 const {getErrorJournal}=await import('../server/error-suggestions.mjs');const {submitAttempt,getLesson}=await import('../server/lesson.mjs');const {submitReading}=await import('../server/reading.mjs');const {submitChapterPractice}=await import('../server/chapter-practice.mjs');
 const dir=mkdtempSync(join(tmpdir(),'nihongo-journal-'));
 try {
  const learner=join(dir,'learner.sqlite');
  const choice=getLesson('starter-question-ka').exercises.find(item=>item.id==='starter-question-ka-1');
  assert.equal(submitAttempt(learner,{clientId:'private-id',lessonId:'starter-question-ka',exerciseId:choice.id,answer:choice.options[0]}).verdict,'incorrect');
  submitChapterPractice(learner,{clientId:'uncertain',taskId:'chapter-actions-transfer-1',expectedVersion:'1',answer:'private answer'});
  submitReading(join(dir,'reading.sqlite'),{clientId:'reading-private',readingId:'starter-route-message',questionId:'route-end',answer:'В библиотеку.'});
  let result=await getErrorJournal(dir);assert.equal(result.entries.length,3);assert.deepEqual(result.unavailable,[]);
  const lesson=result.entries.find(item=>item.type==='lesson');assert.equal(lesson.href,'/course?lesson=starter-question-ka&exercise=starter-question-ka-1');assert.equal(lesson.related.href,'/course?practice=sentences');
  const practice=result.entries.find(item=>item.type==='practice');assert.equal(practice.verdict,'disputed');assert.equal(practice.href,'/course?practice=actions');assert.match(practice.related.href,/^\/course\?lesson=/);
  const reading=result.entries.find(item=>item.type==='reading');assert.equal(reading.href,'/reading?text=starter-route-message&question=route-end');assert.equal(reading.related.href,'/course?practice=places');
  assert.doesNotMatch(JSON.stringify(result),/private-id|private answer|reading-private|В библиотеку/);
  submitAttempt(learner,{clientId:'resolved',lessonId:'starter-question-ka',exerciseId:'starter-question-ka-1',answer:'これは水ですか。'});
  result=await getErrorJournal(dir);assert.equal(result.entries.some(item=>item.type==='lesson'),false);
 } finally {rmSync(dir,{recursive:true,force:true});}
});
test('journal endpoint limits to current versions and returns separate unavailable state',async t=>{
 const {submitAttempt,getLesson}=await import('../server/lesson.mjs');const dir=mkdtempSync(join(tmpdir(),'nihongo-journal-http-'));const path=join(dir,'learner.sqlite');
 const choice=getLesson('starter-question-ka').exercises.find(item=>item.id==='starter-question-ka-1');
 assert.equal(submitAttempt(path,{clientId:'old',lessonId:'starter-question-ka',exerciseId:choice.id,answer:choice.options[0]}).verdict,'incorrect');
 const db=new DatabaseSync(path);try{db.prepare('UPDATE lesson_attempts SET lesson_version=?').run('old');}finally{db.close();}
 const app=createApp({dataRoot:dir});await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{await new Promise(resolve=>app.close(resolve));rmSync(dir,{recursive:true,force:true});});
 const response=await fetch(`http://127.0.0.1:${app.address().port}/api/v1/error-journal`);assert.equal(response.status,200);const data=await response.json();assert.equal(data.entries.length,0);
});

test('journal links a new reading error to its exact question',async()=>{
 const {getErrorJournal}=await import('../server/error-suggestions.mjs');
 const {submitReading}=await import('../server/reading.mjs');
 const dir=mkdtempSync(join(tmpdir(),'nihongo-journal-reading-'));
 try {
  submitReading(join(dir,'reading.sqlite'),{clientId:'new-reading',readingId:'starter-book-request',questionId:'book-request-inference',answer:'Книга уже в школе.'});
  const result=await getErrorJournal(dir);
  assert.equal(result.entries[0].href,'/reading?text=starter-book-request&question=book-request-inference');
  assert.doesNotMatch(JSON.stringify(result),/new-reading|Книга уже в школе/);
 } finally {rmSync(dir,{recursive:true,force:true});}
});
