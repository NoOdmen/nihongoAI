import test from 'node:test';
import assert from 'node:assert/strict';
Object.defineProperty(globalThis,'navigator',{configurable:true,value:{locks:{request:async(_name,_opts,fn)=>fn()}}});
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
  assert.throws(()=>projectPilot({lesson:{...getLesson(),version:'3'}}));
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
  assert.equal(seen[0].expectedLessonVersion,lesson.version); assert.equal(rows.get('b').status,'blocked');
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
    const saved=submitAttempt(path,{...request,expectedLessonVersion:getLesson().version}); assert.equal(saved.verdict,'correct');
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

test('pilot rejected old version does not block later pending answers or reorder them',async()=>{
 const {replayAttempts}=await import('../web/offline.js');
 const old={clientId:'old',exerciseId:'open',answer:'старый',lessonId:'desuka-prototype',expectedLessonVersion:'1',queuedAt:1,status:'blocked'};
 const first={...old,clientId:'new-a',answer:'これは本です？',expectedLessonVersion:'2',queuedAt:2,status:'pending'},second={...first,clientId:'new-b',queuedAt:3};
 const rows=new Map([['old',old],['new-a',first],['new-b',second]]),seen=[];
 const queue={list:async()=>[...rows.values()],remove:async id=>rows.delete(id),put:async row=>rows.set(row.clientId,row)};
 const result=await replayAttempts(queue,async(_url,options)=>{const body=JSON.parse(options.body);seen.push(body);return {ok:true,json:async()=>({attempt:{clientId:body.clientId}})};});
 assert.deepEqual(result,{sent:2,blocked:true});assert.deepEqual(seen.map(x=>[x.clientId,x.expectedLessonVersion]),[['new-a','2'],['new-b','2']]);assert.deepEqual([...rows.values()],[old]);
 rows.set(first.clientId,first);rows.set(second.clientId,second);let calls=0;assert.deepEqual(await replayAttempts(queue,async()=>{calls++;throw new Error('offline');}),{sent:0,offline:true});assert.equal(calls,1);assert.equal(rows.size,3);
});
test('new rejection is retained while subsequent pending pilot event proceeds',async()=>{
 const {replayAttempts}=await import('../web/offline.js');const rows=new Map([['a',{clientId:'a',queuedAt:1,status:'pending'}],['b',{clientId:'b',queuedAt:2,status:'pending'}]]);
 const queue={list:async()=>[...rows.values()],remove:async id=>rows.delete(id),put:async row=>rows.set(row.clientId,row)};
 const result=await replayAttempts(queue,async(_url,opts)=>{const id=JSON.parse(opts.body).clientId;return id==='a'?{ok:false,status:409}:{ok:true,json:async()=>({attempt:{clientId:id}})};});
 assert.deepEqual(result,{sent:1,blocked:true});assert.equal(rows.get('a').status,'blocked');assert.equal(rows.has('b'),false);
});

test('pilot v1 and v2 browser snapshots and events preserve original versions',async()=>{
 const {validateQueuedAttempt}=await import('../web/offline.js');const values=new Map();const storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
 for(const version of ['1','2']){const dto={...getLesson(),version};const store=createOfflineStore(storage,async()=>({ok:true,json:async()=>({lesson:dto})}));const saved=await store.save();assert.equal(saved.version,version);assert.equal(store.read().version,version);assert.equal(validateQueuedAttempt({clientId:`id-${version}`,exerciseId:'open',answer:'これは本です？'},saved).expectedLessonVersion,version);}
 assert.throws(()=>validateQueuedAttempt({clientId:'future',exerciseId:'open',answer:'x'},{...getLesson(),version:'3'}));
});
test('HTTP current v2 accepts its queued response while old v1 is rejected intact',async t=>{
 const {createApp}=await import('../server/main.mjs');const {mkdtemp,rm}=await import('node:fs/promises');const {tmpdir}=await import('node:os');const {join}=await import('node:path');const {validateQueuedAttempt,replayAttempts}=await import('../web/offline.js');
 const dir=await mkdtemp(join(tmpdir(),'nihongo-pilot-versions-'));const server=createApp({dataRoot:dir});await new Promise(ok=>server.listen(0,'127.0.0.1',ok));t.after(async()=>{await new Promise(ok=>server.close(ok));await rm(dir,{recursive:true,force:true});});const base=`http://127.0.0.1:${server.address().port}`;
 const dto=await (await fetch(base+'/api/v1/lesson?lesson=desuka-prototype')).json();assert.equal(dto.lesson.version,'2');const current=projectPilot(dto);const old=projectPilot({lesson:{...dto.lesson,version:'1'}});
 const a={...validateQueuedAttempt({clientId:'v1',exerciseId:'open',answer:'これは本ですか'},old),queuedAt:1};const b={...validateQueuedAttempt({clientId:'v2',exerciseId:'open',answer:'これは本です？'},current),queuedAt:2};const rows=new Map([['v1',a],['v2',b]]),queue={list:async()=>[...rows.values()],remove:async id=>rows.delete(id),put:async row=>rows.set(row.clientId,row)};
 assert.deepEqual(await replayAttempts(queue,(url,opts)=>fetch(base+url,opts)),{sent:1,blocked:true});assert.equal(rows.get('v1').status,'blocked');assert.equal(rows.get('v1').expectedLessonVersion,'1');assert.equal(rows.has('v2'),false);
});

test('blocked v1 permits online v2 and fallback never relabels it using old saved pack',async()=>{
 const {hasPendingPilotAttempts,validatePilotFallback}=await import('../web/offline.js');const shown=projectPilot({lesson:{...getLesson(),version:'2'}}),old={...shown,version:'1'};
 const input={clientId:'new',exerciseId:'open',answer:'これは本です？'};
 assert.equal(hasPendingPilotAttempts([{status:'blocked'}]),false);assert.equal(hasPendingPilotAttempts([{status:'blocked'},{status:'pending'}]),true);assert.equal(hasPendingPilotAttempts([{status:'held'}]),true);
 assert.throws(()=>validatePilotFallback(input,shown,old),/Matching offline pack/);assert.throws(()=>validatePilotFallback(input,shown,null),/Matching offline pack/);
 assert.equal(validatePilotFallback(input,shown,shown).expectedLessonVersion,'2');assert.equal(validatePilotFallback(input,old,old).expectedLessonVersion,'1');
});

test('missing or broken Web Locks fails closed for concurrent replays without reading, network or mutation',async t=>{
 const {withOfflineLock,replayAttempts,offlineLockAvailable}=await import('../web/offline.js');const old=Object.getOwnPropertyDescriptor(globalThis,'navigator');t.after(()=>{if(old)Object.defineProperty(globalThis,'navigator',old);else delete globalThis.navigator;});
 for(const locks of [undefined,{}, {request:null}]){Object.defineProperty(globalThis,'navigator',{configurable:true,value:{locks}});assert.equal(offlineLockAvailable(),false);let reads=0,calls=0,writes=0;const queue={list:async()=>{reads++;return [{clientId:'saved',status:'pending'}];},remove:async()=>writes++,put:async()=>writes++};
  const results=await Promise.allSettled([replayAttempts(queue,async()=>{calls++;}),replayAttempts(queue,async()=>{calls++;}),withOfflineLock(()=>{writes++;},true)]);assert.ok(results.every(result=>result.status==='rejected'));assert.equal(reads,0);assert.equal(calls,0);assert.equal(writes,0);
 }
});
test('Web Locks keeps competing asynchronous actions serialized',async t=>{
 const {withOfflineLock}=await import('../web/offline.js');const old=Object.getOwnPropertyDescriptor(globalThis,'navigator');t.after(()=>{if(old)Object.defineProperty(globalThis,'navigator',old);else delete globalThis.navigator;});let tail=Promise.resolve(),active=0,max=0,release;
 Object.defineProperty(globalThis,'navigator',{configurable:true,value:{locks:{request(_name,_opts,fn){const run=tail.then(fn);tail=run.catch(()=>{});return run;}}}});
 const first=withOfflineLock(async()=>{active++;max=Math.max(max,active);await new Promise(ok=>{release=ok;});active--;});const second=withOfflineLock(async()=>{active++;max=Math.max(max,active);active--;});await new Promise(ok=>setImmediate(ok));assert.equal(active,1);release();await Promise.all([first,second]);assert.equal(max,1);
});

test('restored pilot events stay held through reload and export until explicit send',async()=>{
 const {holdRestoredEvents,encodeOfflineBackup,decodeOfflineBackup,planOfflineRestore}=await import('../web/offline-backup.js');const {replayAttempts,validateQueuedAttempt}=await import('../web/offline.js');const lesson=projectPilot({lesson:getLesson()}),pending=validateQueuedAttempt({clientId:'restored',exerciseId:'open',answer:'これは本ですか'},lesson);
 const empty={pilot:null,lessonEvents:[],cards:[],reviewEvents:[]},raw=encodeOfflineBackup({...empty,pilot:lesson,lessonEvents:[pending]});const plan=planOfflineRestore(raw,empty),events=holdRestoredEvents(plan.lessonEvents);assert.equal(events[0].status,'held');assert.equal(decodeOfflineBackup(encodeOfflineBackup({...empty,pilot:lesson,lessonEvents:events})).lessonEvents[0].status,'held');
 assert.equal(planOfflineRestore(raw,{...empty,pilot:lesson,lessonEvents:events}).lessonEvents.length,0);const map=new Map(events.map(item=>[item.clientId,item])),queue={list:async()=>[...map.values()],remove:async id=>map.delete(id),put:async row=>map.set(row.clientId,row)};let sent=0;const fetcher=async(_url,opts)=>{sent++;return {ok:true,json:async()=>({attempt:{clientId:JSON.parse(opts.body).clientId}})};};
 assert.deepEqual(await replayAttempts(queue,fetcher),{sent:0,blocked:false,held:true});assert.equal(sent,0);assert.deepEqual(await replayAttempts(queue,fetcher,{includeHeld:true}),{sent:1,blocked:false});assert.equal(sent,1);
});
