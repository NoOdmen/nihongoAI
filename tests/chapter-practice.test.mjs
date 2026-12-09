import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {getChapterPractice,revealChapterHint,submitChapterPractice} from '../server/chapter-practice.mjs';
import {getLessonState} from '../server/lesson.mjs';
const taskId='chapter-sentences-transfer-1';
test('chapter practice separates independent, assisted and disputed evidence with idempotent attempts',()=>{
 const dir=mkdtempSync(join(tmpdir(),'nihongo-chapter-')),db=join(dir,'learner.sqlite');
 try {
  const view=getChapterPractice(db,'sentences');assert.equal(view.tasks.length,1);assert.equal(view.tasks[0].version,'1');assert.equal(view.tasks[0].hint,undefined);assert.equal(view.tasks[0].accepted,undefined);assert.equal(view.tasks[0].errors,undefined);
  const normal={clientId:'independent',taskId,expectedVersion:'1',answer:'それは本ですか。'};
  assert.equal(submitChapterPractice(db,normal).attempt.hintUsed,false);assert.equal(submitChapterPractice(db,normal).attempt.replayed,true);
  assert.throws(()=>revealChapterHint(db,{clientId:'independent',taskId,expectedVersion:'1'}),{code:'PRACTICE_CONFLICT'});
  const assisted={clientId:'assisted',taskId,expectedVersion:'1'};assert.ok(revealChapterHint(db,assisted).hint);assert.ok(revealChapterHint(db,assisted).hint);
  assert.equal(submitChapterPractice(db,{...assisted,answer:'それはほんですか'}).attempt.hintUsed,true);
  assert.equal(submitChapterPractice(db,{clientId:'uncertain',taskId,expectedVersion:'1',answer:'別の表現'}).attempt.verdict,'disputed');
  assert.equal(submitChapterPractice(db,{clientId:'mistake',taskId,expectedVersion:'1',answer:'それは本です'}).attempt.verdict,'incorrect');
  assert.deepEqual(getChapterPractice(db,'sentences').evidence,{independentCorrect:1,assistedCorrect:1,incorrect:1,disputed:1});
  assert.equal(getLessonState(db).attempts.length,0);
  assert.throws(()=>submitChapterPractice(db,{...normal,answer:'別の表現'}),{code:'PRACTICE_CONFLICT'});
  assert.throws(()=>submitChapterPractice(db,{clientId:'bad-version',taskId,expectedVersion:'old',answer:'それは本ですか'}),{code:'PRACTICE_CONFLICT'});
  assert.equal(getChapterPractice(db,'sentences').attempts.length,4);
 } finally {rmSync(dir,{recursive:true,force:true});}
});
test('chapter practice HTTP requires valid chapter and separates hint from public payload',async t=>{
 const {createApp}=await import('../server/main.mjs');const dir=mkdtempSync(join(tmpdir(),'nihongo-chapter-http-'));const server=createApp({dataRoot:dir});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{await new Promise(resolve=>server.close(resolve));rmSync(dir,{recursive:true,force:true});});
 const base=`http://127.0.0.1:${server.address().port}`,post=(path,body)=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 assert.equal((await fetch(base+'/api/v1/chapter-practice?chapterId=bad')).status,400);
 const view=await (await fetch(base+'/api/v1/chapter-practice?chapterId=sentences')).json();assert.equal(view.tasks[0].hint,undefined);
 const offline=await (await fetch(base+'/api/v1/chapter-practice/offline?chapterId=sentences')).json();assert.ok(offline.tasks[0].hint);assert.doesNotMatch(JSON.stringify(offline),/accepted|feedback|verdict|answer/);assert.equal((await fetch(base+'/api/v1/chapter-practice/offline?chapterId=bad')).status,400);
 const request={clientId:'one',taskId,expectedVersion:'1'};assert.equal((await post('/api/v1/chapter-practice/hint',request)).status,200);
 const result=await (await post('/api/v1/chapter-practice/attempt',{...request,answer:'それは本ですか'})).json();assert.equal(result.attempt.hintUsed,true);assert.equal(result.state.evidence.assistedCorrect,1);
 assert.equal((await post('/api/v1/chapter-practice/attempt',{...request,answer:'other'})).status,409);
});

test('history is bounded, aggregates are complete and old-version evidence is retained separately',async()=>{
 const {DatabaseSync}=await import('node:sqlite');const dir=mkdtempSync(join(tmpdir(),'nihongo-chapter-history-')),db=join(dir,'learner.sqlite');
 try {
  const legacy=new DatabaseSync(db);legacy.exec('CREATE TABLE legacy_data(value TEXT); INSERT INTO legacy_data VALUES (\'keep\')');legacy.close();
  for(let i=0;i<55;i++)submitChapterPractice(db,{clientId:`id-${i}`,taskId,expectedVersion:'1',answer:'それは本ですか'});
  let view=getChapterPractice(db,'sentences');assert.equal(view.attempts.length,50);assert.equal(view.totalAttempts,55);assert.equal(view.historyLimit,50);assert.equal(view.evidence.independentCorrect,55);assert.equal(view.attempts[0].clientId,'id-5');
  const edit=new DatabaseSync(db);try{edit.prepare('UPDATE chapter_practice_attempts SET version=? WHERE client_id=?').run('old','id-0');assert.equal(edit.prepare('SELECT value FROM legacy_data').get().value,'keep');}finally{edit.close();}
  view=getChapterPractice(db,'sentences');assert.equal(view.totalAttempts,55);assert.equal(view.evidence.independentCorrect,54);assert.equal(view.evidenceScope,'current_versions');
  assert.equal(submitChapterPractice(db,{clientId:'id-0',taskId,expectedVersion:'old',answer:'それは本ですか'}).attempt.replayed,true);
  const current=getChapterPractice(db,'requests').tasks[0];assert.equal(current.version,'2');
  assert.throws(()=>submitChapterPractice(db,{clientId:'stale',taskId:current.id,expectedVersion:'1',answer:'コンセントを使ってもいいですか'}),{code:'PRACTICE_CONFLICT'});
 } finally {rmSync(dir,{recursive:true,force:true});}
});
