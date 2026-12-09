import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getLesson, getLessonState, submitAttempt, getCurriculumProgress } from '../server/lesson.mjs';

test('attempt replay, conflicts, pending review and reopened database', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nihongo-lesson-'));
  const db = join(dir, 'learner.sqlite');
  try {
    assert.equal(getLesson().exercises.length, 3);
    assert.equal(getLesson().examples.length, 3);
    assert.equal(submitAttempt(db, {clientId:'disputed-first', exerciseId:'open', answer:'別の答え'}).verdict, 'disputed');
    assert.equal(getLessonState(db).pending.length, 0);
    const first = {clientId:'one', exerciseId:'choice', answer:'Это книга.'};
    assert.equal(submitAttempt(db, first).verdict, 'incorrect');
    assert.equal(submitAttempt(db, first).replayed, true);
    assert.throws(() => submitAttempt(db, {...first, answer:'Это книга?'}), {code:'ID_CONFLICT'});
    assert.equal(submitAttempt(db, {clientId:'two', exerciseId:'open', answer:'別の答え'}).verdict, 'disputed');
    assert.equal(getLessonState(db).pending.length, 1);
    assert.equal(submitAttempt(db, {clientId:'missing-ka', exerciseId:'open', answer:'これは本です。'}).verdict, 'incorrect');
    assert.equal(submitAttempt(db, {clientId:'disputed-review', exerciseId:'review', answer:'別の答え'}).verdict, 'disputed');
    assert.equal(getLessonState(db).pending.length, 1);
    assert.equal(submitAttempt(db, {clientId:'three', exerciseId:'open', answer:'これは 本 ですか？'}).verdict, 'correct');
    assert.equal(getLessonState(db).pending.length, 1);
    assert.equal(submitAttempt(db, {clientId:'four', exerciseId:'review', answer:'これはねこですか。'}).verdict, 'correct');
    const reopened = getLessonState(db);
    assert.equal(reopened.attempts.length, 7);
    assert.equal(reopened.attempts[0].lessonVersion, '2');
    assert.equal(reopened.attempts[0].skill, 'question-ka');
    assert.equal(reopened.pending.length, 0);
    assert.equal(submitAttempt(db, first).replayed, true);
    assert.equal(getLessonState(db).pending.length, 0);
    assert.throws(() => submitAttempt(db, {clientId:'five', exerciseId:'choice', answer:'invalid'}), RangeError);
  } finally { rmSync(dir, {recursive:true, force:true}); }
});

test('pilot version preserves prior attempts and pending review across an update', async () => {
  const {DatabaseSync} = await import('node:sqlite');
  const dir=mkdtempSync(join(tmpdir(),'nihongo-pilot-version-')), path=join(dir,'learner.sqlite');
  try {
    const old={clientId:'old',exerciseId:'open',answer:'これは本です？'};
    submitAttempt(path,{clientId:'seed',exerciseId:'choice',answer:'Это книга.'});
    const db=new DatabaseSync(path);
    try { db.prepare("INSERT INTO lesson_attempts (client_id,exercise_id,answer,verdict,feedback,created_at,lesson_version,skill,lesson_id) VALUES (?,?,?,?,?,?,?,?,?)").run('old','open',old.answer,'incorrect','Старый отзыв','2026-01-01T00:00:00.000Z','1','question-ka','desuka-prototype'); }
    finally { db.close(); }
    assert.equal(getLesson().version,'2');
    assert.throws(()=>submitAttempt(path,{clientId:'stale',exerciseId:'open',answer:old.answer,expectedLessonVersion:'1'}),{code:'LESSON_VERSION_MISMATCH'});
    assert.equal(getLessonState(path).pending.length,1);
    const replay=submitAttempt(path,{...old,expectedLessonVersion:'1'});
    assert.equal(replay.replayed,true); assert.equal(replay.verdict,'incorrect'); assert.equal(replay.lessonVersion,'1');
    const fresh=submitAttempt(path,{clientId:'fresh',exerciseId:'open',answer:old.answer,expectedLessonVersion:'2'});
    assert.equal(fresh.verdict,'disputed'); assert.equal(fresh.lessonVersion,'2');
    assert.equal(getLessonState(path).pending.length,1);
    assert.deepEqual(getLessonState(path).attempts.filter(x=>x.clientId==='old'||x.clientId==='fresh').map(x=>x.lessonVersion),['1','2']);
  } finally { rmSync(dir,{recursive:true,force:true}); }
});

test('recommendation follows completed prerequisites and survives reopening', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nihongo-progress-'));
  const db = join(dir, 'learner.sqlite');
  try {
    assert.equal(getCurriculumProgress(db).recommendedLessonId,'starter-topic-copula');
    const first = 'starter-topic-copula';
    submitAttempt(db,{clientId:'p1',lessonId:first,exerciseId:'starter-topic-copula-1',answer:'Это книга.'});
    assert.equal(getCurriculumProgress(db).recommendedLessonId,first);
    submitAttempt(db,{clientId:'p2',lessonId:first,exerciseId:'starter-topic-copula-2',answer:'ва'});
    const progress = getCurriculumProgress(db);
    assert.deepEqual(progress.completedLessonIds,[first]);
    assert.equal(progress.recommendedLessonId,'starter-negative-copula');
    assert.equal(progress.lessons.find(item => item.id === 'starter-question-ka').available,false);
  } finally { rmSync(dir,{recursive:true,force:true}); }
});

test('course lessons keep choices and histories separate from the pilot', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nihongo-course-'));
  const db = join(dir, 'learner.sqlite');
  try {
    const lessonId = 'starter-topic-copula';
    const lesson = getLesson(lessonId);
    assert.ok(lesson.exercises.every(item => !('answerIndex' in item)));
    const wrong = {clientId:'course-one',lessonId,exerciseId:'starter-topic-copula-1',answer:'Это кошка.'};
    assert.equal(submitAttempt(db,wrong).verdict,'incorrect');
    assert.equal(submitAttempt(db,wrong).replayed,true);
    assert.equal(submitAttempt(db,{...wrong,clientId:'course-two',answer:'Это книга.'}).verdict,'correct');
    assert.equal(getLessonState(db,lessonId).attempts.length,2);
    assert.equal(getLessonState(db,lessonId).pending.length,0);
    assert.equal(getLessonState(db).attempts.length,0);
    assert.throws(() => getLesson('missing'), RangeError);
  } finally { rmSync(dir,{recursive:true,force:true}); }
});

test('pilot distinguishes bare word pair from an informal question',()=>{
 const dir=mkdtempSync(join(tmpdir(),'nihongo-pilot-pair-'));const db=join(dir,'learner.sqlite');
 try {
  const bare=submitAttempt(db,{clientId:'bare-pair',exerciseId:'open',answer:'これ 本'});assert.equal(bare.verdict,'incorrect');assert.match(bare.feedback,/は/);assert.match(bare.feedback,/ですか/);
  const informal=submitAttempt(db,{clientId:'informal',exerciseId:'open',answer:'これ、本？'});assert.equal(informal.verdict,'disputed');assert.match(informal.feedback,/Разговорн/);
  assert.equal(submitAttempt(db,{clientId:'polite-kana',exerciseId:'open',answer:'これはほんですか。'}).verdict,'correct');
  assert.equal(getLessonState(db).attempts.length,3);
 } finally {rmSync(dir,{recursive:true,force:true});}
});
test('course input matches explicit kana/kanji, explains known errors and preserves disputed cases',async()=>{
 const {gradeCourseInput}=await import('../server/course-grading.mjs');
 const exercise={id:'fixture',type:'input',accepted:['これは本です','これはほんです'],errors:[{answers:['これ本です','これほんです'],feedback:'Добавьте は.'}],feedback:'Верно.'};
 assert.equal(gradeCourseInput(exercise,'これは 本 です。').verdict,'correct');assert.equal(gradeCourseInput(exercise,'これはほんです').verdict,'correct');
 assert.deepEqual(gradeCourseInput(exercise,'これ本です'),{verdict:'incorrect',feedback:'Добавьте は.'});
 assert.equal(gradeCourseInput(exercise,'これは本でした').verdict,'disputed');
 assert.throws(()=>gradeCourseInput({...exercise,accepted:[]},'x'),RangeError);
});

test('question punctuation is optional after か but does not convert an assertion into an answer',async()=>{
 const {gradeCourseInput}=await import('../server/course-grading.mjs');
 const question={type:'input',accepted:['これは本ですか','これはほんですか'],errors:[]};
 assert.equal(gradeCourseInput(question,'これは本ですか？').verdict,'correct');
 const statement={type:'input',accepted:['これは本です'],errors:[]};
 assert.equal(gradeCourseInput(statement,'これは本です？').verdict,'disputed');
});

test('new input lesson HTTP grades explicit forms and disputed answer does not complete it',async t=>{
 const {createApp}=await import('../server/main.mjs');const dir=mkdtempSync(join(tmpdir(),'nihongo-input-http-'));
 const server=createApp({dataRoot:dir});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{await new Promise(resolve=>server.close(resolve));rmSync(dir,{recursive:true,force:true});});
 const base=`http://127.0.0.1:${server.address().port}`,lessonId='starter-place-existence';
 const lesson=await (await fetch(`${base}/api/v1/lesson?lesson=${lessonId}`)).json();const exercise=lesson.lesson.exercises.find(item=>item.id==='starter-place-existence-2');
 assert.equal(exercise.type,'input');assert.equal(exercise.accepted,undefined);assert.equal(exercise.errors,undefined);assert.equal(lesson.lesson.version,'1');
 const post=async(clientId,exerciseId,answer)=>{const response=await fetch(base+'/api/v1/lesson/attempt',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({clientId,lessonId,exerciseId,answer})});assert.equal(response.status,200);return response.json();};
 await post('select','starter-place-existence-1','部屋に水があります。');
 assert.equal((await post('unknown',exercise.id,'別の答え')).attempt.verdict,'disputed');
 let progress=await (await fetch(base+'/api/v1/curriculum/progress')).json();assert.equal(progress.lessons.find(item=>item.id===lessonId).completed,false);
 const known=await post('known-error',exercise.id,'部屋で机があります');assert.equal(known.attempt.verdict,'incorrect');assert.match(known.attempt.feedback,/に/);
 assert.equal((await post('kanji',exercise.id,'部屋に机があります')).attempt.verdict,'correct');
 assert.equal((await post('kana',exercise.id,'へやにつくえがあります。')).attempt.verdict,'correct');
 assert.equal((await post('kana',exercise.id,'へやにつくえがあります。')).attempt.replayed,true);
 progress=await (await fetch(base+'/api/v1/curriculum/progress')).json();assert.equal(progress.lessons.find(item=>item.id===lessonId).completed,true);
});

test('current course completion ignores old-version evidence and keeps historical attempts',async()=>{
 const {DatabaseSync}=await import('node:sqlite');const {getDailyPlan}=await import('../server/plan.mjs');
 const dir=mkdtempSync(join(tmpdir(),'nihongo-course-version-'));const path=join(dir,'learner.sqlite'),lessonId='starter-topic-copula';
 try {
  const first={clientId:'v1-first',lessonId,exerciseId:'starter-topic-copula-1',answer:'Это книга.'};
  const second={clientId:'v1-second',lessonId,exerciseId:'starter-topic-copula-2',answer:'ва'};
  submitAttempt(path,first);submitAttempt(path,second);assert.equal(getCurriculumProgress(path).lessons.find(item=>item.id===lessonId).completed,true);
  const db=new DatabaseSync(path);try{db.prepare('UPDATE lesson_attempts SET lesson_version=? WHERE client_id=?').run('old','v1-second');}finally{db.close();}
  assert.equal(getCurriculumProgress(path).lessons.find(item=>item.id===lessonId).completed,false);
  assert.equal(getDailyPlan(dir).suggestions.find(item=>item.kind==='lesson').id,lessonId);
  assert.equal(getLessonState(path,lessonId).attempts.length,2);
  assert.equal(submitAttempt(path,first).replayed,true);assert.equal(getLessonState(path,lessonId).attempts.length,2);
  submitAttempt(path,{...second,clientId:'fresh-v1'});assert.equal(getCurriculumProgress(path).lessons.find(item=>item.id===lessonId).completed,true);
 } finally {rmSync(dir,{recursive:true,force:true});}
});
