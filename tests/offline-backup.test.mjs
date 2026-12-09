import test from 'node:test';
import assert from 'node:assert/strict';
import {encodeOfflineBackup,decodeOfflineBackup,planOfflineRestore} from '../web/offline-backup.js';
import {projectPilot,validateQueuedAttempt} from '../web/offline.js';
import {pendingRating} from '../web/offline-reviews.js';
import {getLesson} from '../server/lesson.mjs';
const pilot=projectPilot({lesson:getLesson()});
const attempt={...validateQueuedAttempt({clientId:'lesson-a',exerciseId:'open',answer:'これは本ですか'},pilot),queuedAt:10,status:'blocked'};
const card={id:'private-card',version:'a'.repeat(64),scheduleRevision:'b'.repeat(64),deck:'deck',front:'front',back:'back',used:false};
const event=pendingRating(card,'good','review-a',11);
const empty={pilot:null,lessonEvents:[],cards:[],reviewEvents:[]};
test('export roundtrip retains only explicit pilot, cards, event IDs, order and versions',()=>{
 const input={pilot,lessonEvents:[attempt],cards:[card],reviewEvents:[event]}; const text=encodeOfflineBackup(input);const bundle=decodeOfflineBackup(text);
 assert.deepEqual(bundle.lessonEvents,[attempt]);assert.deepEqual(bundle.reviewEvents,[event]);assert.equal(bundle.cards[0].id,'private-card');
 const plan=planOfflineRestore(text,empty);assert.equal(plan.pilot.id,'desuka-prototype');assert.equal(plan.reviewEvents[0].clientId,'review-a');assert.equal(plan.lessonEvents[0].status,'blocked');
 assert.deepEqual(planOfflineRestore(text,input),{pilot:null,lessonEvents:[],cards:[],reviewEvents:[]});
});
test('restore plan rejects conflicts without modifying either input',()=>{
 const input={pilot,lessonEvents:[attempt],cards:[card],reviewEvents:[event]};const text=encodeOfflineBackup(input);
 const current={...empty,lessonEvents:[{...attempt,answer:'different'}]};const before=JSON.stringify(current);
 assert.throws(()=>planOfflineRestore(text,current),/conflict/i);assert.equal(JSON.stringify(current),before);
 const another={...event,clientId:'other-id'};
 assert.throws(()=>planOfflineRestore(text,{...empty,cards:[card],reviewEvents:[another]}),/duplicate/i);
});
test('rejects unknown data, malformed references and oversized documents',()=>{
 const input={pilot,lessonEvents:[attempt],cards:[card],reviewEvents:[event]};
 assert.throws(()=>encodeOfflineBackup({...input,lessonEvents:[{...attempt,privateData:'secret'}]}),RangeError);
 assert.throws(()=>encodeOfflineBackup({...input,cards:[{...card,version:'c'.repeat(64)}]}),RangeError);
 assert.throws(()=>encodeOfflineBackup({...input,cards:[{...card,used:true}]}),RangeError);
 assert.throws(()=>decodeOfflineBackup('x'.repeat(1048577)),RangeError);
 assert.throws(()=>decodeOfflineBackup('{broken'),RangeError);
});

test('pilot import refuses an existing or concurrently changed entry',async()=>{
 const {createOfflineStore}=await import('../web/offline.js');const values=new Map();const storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
 const store=createOfflineStore(storage,()=>{});store.restoreIfUnchanged(null,pilot);assert.deepEqual(store.read(),pilot);
 assert.throws(()=>store.restoreIfUnchanged(null,pilot),/changed/);assert.throws(()=>store.restoreIfUnchanged(values.values().next().value,pilot),/exists/);
});
test('restore requires a browser lock and uses exclusive replay lock',async()=>{
 const {withOfflineLock}=await import('../web/offline.js');const old=Object.getOwnPropertyDescriptor(globalThis,'navigator');
 try {
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{}});await assert.rejects(withOfflineLock(()=>1,true),/locking unavailable/);
  let captured;Object.defineProperty(globalThis,'navigator',{configurable:true,value:{locks:{request:async(name,options,action)=>{captured={name,options};return action();}}}});
  assert.equal(await withOfflineLock(()=>42,true),42);assert.equal(captured.name,'nihongo-offline-sync');assert.equal(captured.options.mode,'exclusive');
 } finally {if(old)Object.defineProperty(globalThis,'navigator',old);else delete globalThis.navigator;}
});

test('backup roundtrips v1 and v2 packs and mixed-version events without rewriting',()=>{
 const legacy=projectPilot({lesson:{...getLesson(),version:'1'}}),current=projectPilot({lesson:{...getLesson(),version:'2'}});
 const one={...validateQueuedAttempt({clientId:'v1',exerciseId:'open',answer:'旧'},legacy),queuedAt:1,status:'blocked'};
 const two={...validateQueuedAttempt({clientId:'v2',exerciseId:'open',answer:'新'},current),queuedAt:2,status:'pending'};
 for(const pack of [legacy,current]){const original={...empty,pilot:pack,lessonEvents:[one,two]};const raw=encodeOfflineBackup(original),decoded=decodeOfflineBackup(raw);assert.equal(decoded.pilot.version,pack.version);assert.deepEqual(decoded.lessonEvents,[one,two]);assert.deepEqual(planOfflineRestore(raw,empty).lessonEvents,[one,two]);}
 assert.throws(()=>encodeOfflineBackup({...empty,lessonEvents:[{...two,expectedLessonVersion:'3'}]}));
});
