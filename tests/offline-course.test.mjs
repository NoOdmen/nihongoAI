import test from 'node:test';
import assert from 'node:assert/strict';
import { getLesson,submitAttempt } from '../server/lesson.mjs';
import { createCourseOffline,decodeCourseBackup,mergeCourseBackup,pendingForExercise,courseAttemptId } from '../web/offline-course.js';
import { mkdtempSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
function memory(){const m=new Map();return {getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)};}
function locks(t){const old=Object.getOwnPropertyDescriptor(globalThis,'navigator');Object.defineProperty(globalThis,'navigator',{configurable:true,value:{locks:{request:async(_name,_opts,fn)=>fn()}}});t.after(()=>{if(old)Object.defineProperty(globalThis,'navigator',old);else delete globalThis.navigator;});}
test('selected course pack strips private state and queues retry-safe versioned choices',async t=>{
 locks(t);const storage=memory(),lesson=getLesson('starter-means-de');let online=true,posted=[];
 const store=createCourseOffline(storage,async (url,opts)=>{
  if(url.includes('?lesson='))return {ok:true,json:async()=>({lesson,state:{secret:'private'}})};
  if(!online)throw new Error('offline');const body=JSON.parse(opts.body);posted.push(body);
  return {ok:true,json:async()=>({attempt:{clientId:body.clientId,lessonId:body.lessonId,lessonVersion:body.expectedLessonVersion}})};
 });
 const pack=await store.save(lesson.id);assert.equal(pack.id,lesson.id);assert.doesNotMatch(JSON.stringify(pack),/secret|answerIndex|accepted|feedback/);
 const exercise=pack.exercises.find(item=>item.type==='choice');const input={clientId:'one',exerciseId:exercise.id,answer:exercise.options[0]};
 online=false;await store.enqueue(input,lesson);await store.enqueue(input,lesson);assert.equal(store.read().events.length,1);
 assert.deepEqual(await store.replay(),{sent:0,offline:true});assert.equal(store.read().events.length,1);
 online=true;assert.deepEqual(await store.replay(),{sent:1});assert.equal(posted[0].expectedLessonVersion,pack.version);assert.equal(posted[0].clientId,'one');assert.equal(store.read().events.length,0);
});
test('stale version blocks and independent backup roundtrips without changing older format',async t=>{
 locks(t);const storage=memory(),lesson=getLesson('starter-means-de');const store=createCourseOffline(storage,async url=>url.includes('?lesson=')?{ok:true,json:async()=>({lesson})}:{ok:false,status:409});
 const pack=await store.save(lesson.id),ex=pack.exercises[0];await store.enqueue({clientId:'stale',exerciseId:ex.id,answer:ex.type==='choice'?ex.options[0]:'答え'},pack);
 assert.deepEqual(await store.replay(),{sent:0,blocked:true});assert.equal(store.read().events[0].expectedLessonVersion,pack.version);
 assert.deepEqual(await store.replay(),{sent:0,blocked:true});const text=await store.export();const bundle=decodeCourseBackup(text);assert.equal(bundle.events[0].status,'blocked');
 const other=createCourseOffline(memory(),()=>{});await other.restore(text);assert.deepEqual(other.read(),bundle);
 assert.throws(()=>mergeCourseBackup(bundle,{...bundle,events:[{...bundle.events[0],answer:ex.options[1]}]}),/conflict/);
 await assert.rejects(store.remove(lesson.id),/Pending/);await store.removeEvents(['stale']);await store.remove(lesson.id);assert.equal(store.read().packs.length,0);
});
test('blocked attempts do not starve other records and forged events are rejected',async t=>{
 locks(t);const lesson=getLesson('starter-means-de'),storage=memory(),sent=[];
 const store=createCourseOffline(storage,async (url,options)=>{
  if(url.includes('?lesson='))return {ok:true,json:async()=>({lesson})};
  const body=JSON.parse(options.body);sent.push(body.clientId);
  return body.clientId==='blocked'?{ok:false,status:409}:{ok:true,json:async()=>({attempt:{clientId:body.clientId,lessonId:body.lessonId,lessonVersion:body.expectedLessonVersion}})};
 });
 const pack=await store.save(lesson.id),ex=pack.exercises[0];
 await store.enqueue({clientId:'blocked',exerciseId:ex.id,answer:ex.options[0]},pack);
 await store.enqueue({clientId:'later',exerciseId:ex.id,answer:ex.options[1]},pack);
 assert.deepEqual(await store.replay(),{sent:1,blocked:true});assert.deepEqual(sent,['blocked','later']);
 const bundle=store.read();
 for(const field of [{exerciseId:'missing'},{expectedLessonVersion:'other'},{answer:'invalid'}])assert.throws(()=>decodeCourseBackup(JSON.stringify({...bundle,events:[{...bundle.events[0],...field}]})),RangeError);
});
test('imported pending answers remain held until explicit manual send',async t=>{
 locks(t);const lesson=getLesson('starter-means-de'),source=createCourseOffline(memory(),async()=>({ok:true,json:async()=>({lesson})}));
 const pack=await source.save(lesson.id),ex=pack.exercises[0];await source.enqueue({clientId:'imported',exerciseId:ex.id,answer:ex.options[0]},pack);
 const archive=await source.export();let sends=0;
 const target=createCourseOffline(memory(),async (_url,request)=>{sends++;const body=JSON.parse(request.body);return {ok:true,json:async()=>({attempt:{clientId:body.clientId,lessonId:body.lessonId,lessonVersion:body.expectedLessonVersion}})};});
 await target.restore(archive);assert.equal(target.read().events[0].status,'held');await target.restore(archive);
 assert.deepEqual(await target.replay(),{sent:0,held:true});assert.equal(sends,0);
 assert.deepEqual(await target.replay({includeHeld:true}),{sent:1});assert.equal(sends,1);
});
test('pending display selects latest event only for the exact saved lesson, version and exercise',async t=>{
 locks(t);const lesson=getLesson('starter-means-de'),store=createCourseOffline(memory(),async()=>({ok:true,json:async()=>({lesson})}));
 const pack=await store.save(lesson.id),ex=pack.exercises[0];
 await store.enqueue({clientId:'one',exerciseId:ex.id,answer:ex.options[0]},pack);
 await store.enqueue({clientId:'two',exerciseId:ex.id,answer:ex.options[1]},pack);
 assert.equal(pendingForExercise(store.read(),pack.id,pack.version,ex.id).clientId,'two');
 assert.equal(pendingForExercise(store.read(),pack.id,'other',ex.id),null);
 assert.equal(pendingForExercise(store.read(),pack.id,pack.version,'other'),null);
});
test('course version conflict is rejected by server without consuming attempt ID',()=>{
 const dir=mkdtempSync(join(tmpdir(),'nihongo-offline-course-'));try{
  const lesson=getLesson('starter-means-de'),exercise=lesson.exercises.find(item=>item.type==='choice');
  const input={clientId:'versioned',lessonId:lesson.id,exerciseId:exercise.id,answer:exercise.options[0],expectedLessonVersion:'stale'};
  assert.throws(()=>submitAttempt(join(dir,'learner.sqlite'),input),{code:'LESSON_VERSION_MISMATCH'});
 } finally {rmSync(dir,{recursive:true,force:true});}
});

test('retry of an unchanged queued answer retains its original client ID',()=>{
 let generated=0;const make=()=>{generated++;return 'new';};
 assert.equal(courseAttemptId(null,{clientId:'saved',answer:'a'},'a',make),'saved');
 assert.equal(courseAttemptId(null,{clientId:'saved',answer:'a'},'b',make),'new');
 assert.equal(courseAttemptId({clientId:'retry',answer:'a'},{clientId:'saved',answer:'a'},'a',make),'retry');
 assert.equal(generated,1);
});
