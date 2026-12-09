import test from 'node:test';
import assert from 'node:assert/strict';
Object.defineProperty(globalThis,'navigator',{configurable:true,value:{locks:{request:async(_name,_opts,fn)=>fn()}}});
import {selectedCard,pendingRating,replayOfflineReviews,MAX_CARDS} from '../web/offline-reviews.js';
const version='a'.repeat(64), revision='b'.repeat(64);
const card={id:'private-id',deck:'deck',front:'front',back:'back',version,scheduleRevision:revision,secret:'not saved'};
test('only explicit bounded card fields and versioned rating enter pack',()=>{
 const selected=selectedCard(card); assert.deepEqual(Object.keys(selected),['id','version','scheduleRevision','deck','front','back']); assert.equal(MAX_CARDS,10);
 const event=pendingRating(selected,'good','stable-id',123); assert.deepEqual(event,{clientId:'stable-id',cardId:'private-id',expectedCardVersion:version,expectedScheduleRevision:revision,rating:'good',createdAt:123,status:'pending'});
 assert.throws(()=>selectedCard({...card,version:'missing'}),RangeError); assert.throws(()=>pendingRating(card,'unknown','id'),RangeError);
});
test('offline replay preserves events on uncertainty and blocks stale versions',async()=>{
 const event=pendingRating(card,'good','stable-id',123); const rows=new Map([[event.clientId,event]]);
 const store={listEvents:async()=>[...rows.values()],confirmEvent:async event=>rows.delete(event.clientId),markBlocked:async id=>rows.set(id,{...rows.get(id),status:'blocked'})};
 assert.deepEqual(await replayOfflineReviews(store,async()=>{throw new Error('offline');}),{sent:0,offline:true}); assert.equal(rows.size,1);
 let body; const ok=await replayOfflineReviews(store,async (_url,request)=>{body=JSON.parse(request.body);return {ok:true,json:async()=>({dueAt:'2026-01-01T00:00:00.000Z'})};});
 assert.deepEqual(ok,{sent:1,blocked:false}); assert.equal(body.clientId,'stable-id'); assert.equal(body.expectedScheduleRevision,revision); assert.equal(rows.size,0);
 rows.set(event.clientId,event); assert.deepEqual(await replayOfflineReviews(store,async()=>({status:409,ok:false})),{sent:0,blocked:true}); assert.equal(rows.get(event.clientId).status,'blocked');
});

test('cold shell readiness requires an activated controlling worker and times out',async()=>{
 const {shellReady}=await import('../web/offline-reviews.js');
 class Channel {constructor(){this.port1={close(){}};this.port2={};}}
 assert.equal(await shellReady({},Channel,5),false);
 assert.equal(await shellReady({controller:{state:'installing'}},Channel,5),false);
 assert.equal(await shellReady({controller:{state:'activated',postMessage(){}}},Channel,5),false);
 class ReplyChannel {constructor(){this.port1={close(){}};this.port2={deliver:data=>this.port1.onmessage({data})};}}
 assert.equal(await shellReady({controller:{state:'activated',postMessage(_message,ports){ports[0].deliver({ready:true});}}},ReplyChannel,5),true);
 assert.equal(await shellReady({controller:{state:'activated',postMessage(_message,ports){ports[0].deliver({ready:false});}}},ReplyChannel,5),false);
});

test('built shell serves every precache entry and reports incomplete cache',async t=>{
 const {readFile,mkdtemp,rm}=await import('node:fs/promises');const {tmpdir}=await import('node:os');const {join}=await import('node:path');const {runInNewContext}=await import('node:vm');const {createApp}=await import('../server/main.mjs');
 const dir=await mkdtemp(join(tmpdir(),'nihongo-shell-'));const server=createApp({dataRoot:dir});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{await new Promise(resolve=>server.close(resolve));await rm(dir,{recursive:true,force:true});});
 const base=`http://127.0.0.1:${server.address().port}`, script=await readFile(new URL('../dist/sw.js',import.meta.url),'utf8');
 const handlers={};let entries=[],work;let missing=false;
 const cache={addAll:async paths=>{entries=[...paths];},match:async()=>missing?undefined:{ok:true}};
 const self={location:{origin:base},skipWaiting:async()=>{},clients:{claim:async()=>{}},addEventListener:(name,fn)=>{handlers[name]=fn;}};
 runInNewContext(script,{self,caches:{open:async()=>cache},URL,Promise,fetch});
 handlers.install({waitUntil:p=>{work=p;}});await work;
 for(const path of entries){const response=await fetch(base+path);assert.equal(response.status,200,path);}
 let reply;const port={postMessage:value=>{reply=value;},close(){}};
 handlers.message({data:{type:'SHELL_READINESS'},ports:[port],waitUntil:p=>{work=p;}});await work;assert.equal(reply.ready,true);
 missing=true;handlers.message({data:{type:'SHELL_READINESS'},ports:[port],waitUntil:p=>{work=p;}});await work;assert.equal(reply.ready,false);
});

test('restored card evaluation waits for explicit send',async()=>{
 const {holdRestoredEvents}=await import('../web/offline-backup.js');const event=holdRestoredEvents([pendingRating(card,'good','from-backup',123)])[0];const rows=new Map([[event.clientId,event]]),store={listEvents:async()=>[...rows.values()],confirmEvent:async item=>rows.delete(item.clientId),markBlocked:async()=>{}};let sends=0;const fetcher=async()=>{sends++;return {ok:true,json:async()=>({dueAt:'2026-01-01T00:00:00.000Z'})};};
 assert.deepEqual(await replayOfflineReviews(store,fetcher),{sent:0,blocked:false,held:true});assert.equal(sends,0);assert.deepEqual(await replayOfflineReviews(store,fetcher,{includeHeld:true}),{sent:1,blocked:false});assert.equal(sends,1);
});
