import test from 'node:test';
import assert from 'node:assert/strict';
import { createOfflineStore, projectPilot } from '../web/offline.js';
import { getLesson } from '../server/lesson.mjs';

test('opt-in pilot pack excludes learner state and can be read offline or removed', async () => {
  const values = new Map();
  const storage = {getItem:k=>values.get(k) ?? null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
  let calls = 0;
  const store = createOfflineStore(storage,async (url,options) => { calls++; assert.equal(url,'/api/v1/lesson?lesson=desuka-prototype'); assert.equal(options.cache,'no-store'); return {ok:true,json:async()=>({lesson:getLesson(),state:{attempts:[{answer:'private response'}],pending:[{skill:'private'}]}})}; });
  assert.equal(store.read(),null); assert.equal(calls,0);
  const saved = await store.save(); assert.equal(saved.id,'desuka-prototype');
  assert.equal(calls,1); assert.doesNotMatch([...values.values()][0],/private response|pending|answerIndex/);
  assert.deepEqual(store.read(),saved); assert.equal(calls,1);
  store.remove(); assert.equal(store.read(),null);
});
test('invalid pack and failed refresh do not replace saved content', async () => {
  const values = new Map();
  const storage = {getItem:k=>values.get(k) ?? null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
  const good = createOfflineStore(storage,async()=>({ok:true,json:async()=>({lesson:getLesson()})})); await good.save();
  const before=good.read();
  const bad = createOfflineStore(storage,async()=>({ok:true,json:async()=>({lesson:{...getLesson(),id:'private'}})}));
  await assert.rejects(bad.save()); assert.deepEqual(good.read(),before);
  await assert.rejects(createOfflineStore(storage,async()=>{throw new Error('offline');}).save());
  assert.deepEqual(good.read(),before);
  assert.throws(()=>projectPilot({lesson:{...getLesson(),version:'2'}}));
});

test('offline queue replays same IDs in order, preserving failures and blocking rejected attempts', async () => {
  const {validateQueuedAttempt,replayAttempts} = await import('../web/offline.js');
  const lesson = projectPilot({lesson:getLesson()});
  const first = validateQueuedAttempt({clientId:'a',exerciseId:'choice',answer:'Это книга?'},lesson); first.queuedAt=1;
  const second = validateQueuedAttempt({clientId:'b',exerciseId:'open',answer:'これは本ですか'},lesson); second.queuedAt=2;
  const rows = new Map([[first.clientId,first],[second.clientId,second]]);
  const queue = {list:async()=>[...rows.values()],remove:async id=>rows.delete(id),put:async row=>rows.set(row.clientId,row)};
  const seen=[];
  const result=await replayAttempts(queue,async (_url,request)=>{const body=JSON.parse(request.body);seen.push(body);return body.clientId==='a'?{ok:true,json:async()=>({attempt:{clientId:body.clientId}})}:{ok:false,status:409};});
  assert.deepEqual(result,{sent:1,blocked:true}); assert.deepEqual(seen.map(row=>row.clientId),['a','b']);
  assert.equal(seen[0].expectedLessonVersion,'1'); assert.equal(rows.get('b').status,'blocked');
  assert.deepEqual(await replayAttempts(queue,()=>{throw new Error('must not send blocked record');}),{sent:0,blocked:true});
  rows.set('b',{...second,status:'pending'});
  assert.deepEqual(await replayAttempts(queue,async()=>{throw new Error('offline');}),{sent:0,offline:true});
  assert.equal(rows.size,1);
});
test('server rejects new stale-version attempts without consuming their ID', async () => {
  const {mkdtempSync,rmSync} = await import('node:fs'); const {tmpdir} = await import('node:os'); const {join} = await import('node:path');
  const {submitAttempt,getLessonState} = await import('../server/lesson.mjs');
  const dir=mkdtempSync(join(tmpdir(),'nihongo-offline-version-')); const path=join(dir,'learner.sqlite');
  try {
    const request={clientId:'offline-id',lessonId:'desuka-prototype',exerciseId:'choice',answer:'Это книга?',expectedLessonVersion:'old'};
    assert.throws(()=>submitAttempt(path,request),{code:'LESSON_VERSION_MISMATCH'});
    assert.equal(getLessonState(path).attempts.length,0);
    const saved=submitAttempt(path,{...request,expectedLessonVersion:'1'}); assert.equal(saved.verdict,'correct');
    assert.equal(submitAttempt(path,request).replayed,true);
    assert.equal(getLessonState(path).attempts.length,1);
  } finally {rmSync(dir,{recursive:true,force:true});}
});

test('discard requires confirmation and only removes the displayed snapshot atomically',async()=>{
 const {discardAttempts}=await import('../web/offline.js');
 const rows=[{clientId:'a',status:'pending'},{clientId:'b',status:'blocked'}]; let removals=0;
 const queue={list:async()=>rows.slice(),removeMany:async ids=>{removals++; for(const id of ids){const i=rows.findIndex(row=>row.clientId===id);if(i>=0)rows.splice(i,1);}}};
 const cancelled=await discardAttempts(queue,message=>{assert.match(message,/2/);assert.match(message,/отклонено: 1/);return false;});
 assert.equal(cancelled.status,'cancelled');assert.equal(removals,0);assert.equal(rows.length,2);
 const cleared=await discardAttempts(queue,()=>{rows.push({clientId:'new',status:'pending'});return true;});
 assert.deepEqual(cleared,{status:'deleted',count:2});assert.deepEqual(rows.map(row=>row.clientId),['new']);assert.equal(removals,1);
});
test('failed atomic deletion reports an error and does not claim success',async()=>{
 const {discardAttempts}=await import('../web/offline.js');const rows=[{clientId:'a',status:'pending'}];
 const queue={list:async()=>rows.slice(),removeMany:async()=>{throw new Error('transaction aborted');}};
 await assert.rejects(discardAttempts(queue,()=>true),/transaction aborted/);assert.equal(rows.length,1);
 assert.deepEqual(await discardAttempts({list:async()=>[]},()=>{throw new Error('must not ask');}),{status:'empty',count:0});
});
