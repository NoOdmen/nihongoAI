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
import {createPracticeOffline} from '../web/offline-course.js';
import {getOfflineChapterPractice,revealChapterHint,submitChapterPractice} from '../server/chapter-practice.mjs';
test('offline chapter projection and assisted replay preserve identity, version and rejection',async t=>{
 locks(t);const dir=mkdtempSync(join(tmpdir(),'nihongo-offline-practice-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));const db=join(dir,'learner.sqlite');const pack=getOfflineChapterPractice('sentences');
 assert.ok(pack.tasks[0].hint);assert.doesNotMatch(JSON.stringify(pack),/accepted|feedback|verdict|answer/);
 let online=true,requests=[];const store=createPracticeOffline(memory(),async(url,options)=>{
  if(url.includes('/offline?'))return {ok:true,json:async()=>pack};if(!online)throw new Error('offline');const input=JSON.parse(options.body);requests.push({url,input});
  try {const value=url.endsWith('/hint')?revealChapterHint(db,input):submitChapterPractice(db,input);return {ok:true,json:async()=>value};}catch(error){if(error.code==='PRACTICE_CONFLICT')return {ok:false,status:409};throw error;}
 });
 await store.save('sentences');const task=pack.tasks[0],event={clientId:'offline-one',chapterId:'sentences',taskId:task.id,expectedVersion:task.version,answer:'それは本ですか',hintUsed:true};
 await store.enqueue(event);await store.enqueue(event);assert.equal(store.read().events.length,1);online=false;assert.equal((await store.replay()).offline,true);online=true;
 assert.deepEqual(await store.replay(),{sent:1,blocked:0});assert.deepEqual(requests.map(r=>r.url.split('/').at(-1)),['hint','attempt']);assert.equal(requests[0].input.clientId,requests[1].input.clientId);assert.equal(revealChapterHint(db,requests[0].input).hint,task.hint);
});
test('offline practice retains rejected answers and allows replacing a pack',async t=>{
 locks(t);let pack=getOfflineChapterPractice('sentences');const store=createPracticeOffline(memory(),async url=>url.includes('/offline?')?{ok:true,json:async()=>pack}:{ok:false,status:409});await store.save('sentences');const task=pack.tasks[0];await store.enqueue({clientId:'blocked',chapterId:'sentences',taskId:task.id,expectedVersion:task.version,answer:'回答',hintUsed:false});
 assert.deepEqual(await store.replay(),{sent:0,blocked:1});assert.equal(store.read().events[0].answer,'回答');assert.equal(store.read().events[0].status,'blocked');pack={...pack,tasks:pack.tasks.map(item=>({...item,version:'new'}))};await store.save('sentences');assert.equal(store.read().events[0].status,'blocked');assert.equal(store.read().events[0].expectedVersion,task.version);
});

test('identical pending answer after reload retains its ID and original hint state',async t=>{
 locks(t);const storage=memory(),pack=getOfflineChapterPractice('sentences');const create=()=>createPracticeOffline(storage,async()=>({ok:true,json:async()=>pack}));const first=create();await first.save('sentences');const task=pack.tasks[0];
 const event={clientId:'original',chapterId:'sentences',taskId:task.id,expectedVersion:task.version,answer:'ответ',hintUsed:false};await first.enqueue(event);
 const restored=create();const result=await restored.enqueue({...event,clientId:'new',hintUsed:true});assert.equal(result.clientId,'original');assert.equal(result.hintUsed,false);assert.equal(restored.read().events.length,1);
});
import {decodePracticeBackup,mergePracticeBackup} from '../web/offline-course.js';
test('chapter practice backup roundtrip, idempotent merge and manual-only replay',async t=>{
 locks(t);const pack=getOfflineChapterPractice('sentences'),source=createPracticeOffline(memory(),async()=>({ok:true,json:async()=>pack}));await source.save('sentences');const task=pack.tasks[0];
 await source.enqueue({clientId:'answer-1',chapterId:'sentences',taskId:task.id,expectedVersion:task.version,answer:'ответ',hintUsed:true});
 const archive=await source.export();assert.equal(JSON.parse(archive).format,'nihongo-offline-chapter-practice');assert.equal(decodePracticeBackup(archive).events[0].clientId,'answer-1');
 let sent=0;const target=createPracticeOffline(memory(),async(_url,options)=>{sent++;const body=JSON.parse(options.body);return {ok:true,json:async()=>({attempt:{clientId:body.clientId,taskId:body.taskId,version:body.expectedVersion,answer:body.answer}})};});
 assert.deepEqual(await target.restore(archive),{packs:1,events:1});assert.deepEqual(await target.restore(archive),{packs:0,events:0});assert.equal(sent,0);assert.equal(target.read().events[0].status,'pending');
 assert.deepEqual(await target.replay(),{sent:1,blocked:0});assert.equal(sent,2);
});
test('chapter backup rejects invalid data and conflicts atomically, retaining blocked state',async t=>{
 locks(t);const pack=getOfflineChapterPractice('sentences'),store=createPracticeOffline(memory(),async()=>({ok:true,json:async()=>pack}));await store.save('sentences');const task=pack.tasks[0];
 await store.enqueue({clientId:'id-one',chapterId:'sentences',taskId:task.id,expectedVersion:task.version,answer:'ответ',hintUsed:false});const archive=await store.export(),parsed=JSON.parse(archive),before=JSON.stringify(store.read());
 for(const invalid of [{...parsed,version:2},{...parsed,extra:1},{...parsed,packs:[{...parsed.packs[0],extra:'private'}]},{...parsed,events:[{...parsed.events[0],extra:'private'}]},{...parsed,events:[{...parsed.events[0],expectedVersion:'wrong'}]},{...parsed,events:[...parsed.events,parsed.events[0]]}])assert.throws(()=>decodePracticeBackup(JSON.stringify(invalid)));
 assert.throws(()=>decodePracticeBackup(' '.repeat(1024*1024+1)));assert.throws(()=>decodePracticeBackup('{'));
 const conflict={...parsed,events:[{...parsed.events[0],answer:'different'}]};await assert.rejects(store.restore(JSON.stringify(conflict)),/conflict/);assert.equal(JSON.stringify(store.read()),before);
 const other={...parsed,packs:[{...parsed.packs[0],tasks:parsed.packs[0].tasks.map(t=>({...t,prompt:'changed'}))}]};await assert.rejects(store.restore(JSON.stringify(other)),/conflict/);assert.equal(JSON.stringify(store.read()),before);
 const blocked={...parsed,events:[{...parsed.events[0],status:'blocked'}]};await store.restore(JSON.stringify(blocked));assert.equal(store.read().events[0].status,'blocked');await store.restore(archive);assert.equal(store.read().events[0].status,'blocked');
 assert.equal(mergePracticeBackup(store.read(),decodePracticeBackup(archive)).events.length,1);
});

test('updated practice pack retains rejected old answer in backup and accepts fresh current attempts',async t=>{
 locks(t);let pack=getOfflineChapterPractice('sentences');const old=pack.tasks[0],requests=[];
 const store=createPracticeOffline(memory(),async(url,options)=>{if(url.includes('/offline?'))return {ok:true,json:async()=>pack};const body=JSON.parse(options.body);requests.push(body);return body.clientId==='old'?{ok:false,status:409}:{ok:true,json:async()=>({attempt:{clientId:body.clientId,taskId:body.taskId,version:body.expectedVersion,answer:body.answer}})};});
 await store.save('sentences');await store.enqueue({clientId:'old',chapterId:'sentences',taskId:old.id,expectedVersion:old.version,answer:'прежний личный ответ',hintUsed:false});
 pack={...pack,tasks:pack.tasks.map(task=>({...task,version:'2'}))};await assert.rejects(store.save('sentences'),/Pending/);assert.equal(store.read().packs[0].tasks[0].version,old.version);
 assert.deepEqual(await store.replay(),{sent:0,blocked:1});await store.save('sentences');const blocked=store.read().events[0];assert.equal(blocked.status,'blocked');assert.equal(blocked.expectedVersion,old.version);assert.equal(blocked.answer,'прежний личный ответ');
 const archive=await store.export(),copy=createPracticeOffline(memory(),async()=>{throw new Error('must not replay blocked');});await copy.restore(archive);assert.deepEqual(copy.read().events,[blocked]);assert.deepEqual(await copy.replay(),{sent:0,blocked:0});
 await store.enqueue({clientId:'new',chapterId:'sentences',taskId:old.id,expectedVersion:'2',answer:'новый ответ',hintUsed:false});assert.deepEqual(await store.replay(),{sent:1,blocked:0});assert.deepEqual(requests.map(item=>item.clientId),['old','new']);assert.deepEqual(store.read().events,[blocked]);
 const invalid=JSON.parse(archive);invalid.events[0].status='pending';assert.throws(()=>decodePracticeBackup(JSON.stringify(invalid)));invalid.events[0].status='blocked';invalid.events[0].chapterId='missing';assert.throws(()=>decodePracticeBackup(JSON.stringify(invalid)));invalid.events[0].chapterId='sentences';invalid.events[0].expectedVersion='x'.repeat(65);assert.throws(()=>decodePracticeBackup(JSON.stringify(invalid)));
});
