import test from 'node:test';
import assert from 'node:assert/strict';
import {decodeDialogueBackup,exportDialogueBackup,restoreDialogueBackup} from '../web/dialogue-backup.js';
import {listDialogueScenarios,getDialogue} from '../server/dialogue.mjs';
import {mkdtemp,rm} from 'node:fs/promises';import {join} from 'node:path';import {tmpdir} from 'node:os';
class Storage {constructor(entries=[]){this.data=new Map(entries);this.failAt=0;this.writes=0;}getItem(k){return this.data.get(k)??null;}setItem(k,v){if(++this.writes===this.failAt)throw new Error('quota');this.data.set(k,v);}removeItem(k){this.data.delete(k);}}
function locks(t){const old=Object.getOwnPropertyDescriptor(globalThis,'navigator');Object.defineProperty(globalThis,'navigator',{configurable:true,value:{locks:{request:async(_name,_opts,fn)=>fn()}}});t.after(()=>{if(old)Object.defineProperty(globalThis,'navigator',old);else delete globalThis.navigator;});}
const pending={sessionId:'session-one',clientId:'attempt-one',step:'greeting',choice:'hello',scenarioId:'water-at-class'};
const source=()=>new Storage([['nihongo-dialogue-session-v1','session-one'],['nihongo-dialogue-pending-v1',JSON.stringify(pending)],['private-other','not exported']]);
test('exports and restores pointers and pending exactly; repeat is idempotent',async t=>{
 locks(t);const raw=await exportDialogueBackup(source()),data=decodeDialogueBackup(raw);assert.equal(data.sessions.length,1);assert.deepEqual(data.sessions[0].pending,pending);assert.doesNotMatch(raw,/private-other|not exported/);
 const target=new Storage();assert.deepEqual(await restoreDialogueBackup(target,raw),{sessionsAdded:1,pendingAdded:1,unchanged:0,conflicts:0});assert.deepEqual(await restoreDialogueBackup(target,raw),{sessionsAdded:0,pendingAdded:0,unchanged:1,conflicts:0});assert.deepEqual(JSON.parse(target.getItem('nihongo-dialogue-pending-v1')),pending);
});
test('existing identity and pending conflicts retain local data, independent scenarios merge',async t=>{
 locks(t);const raw=await exportDialogueBackup(source());const target=new Storage([['nihongo-dialogue-session-v1','different']]);assert.equal((await restoreDialogueBackup(target,raw)).conflicts,1);assert.equal(target.getItem('nihongo-dialogue-session-v1'),'different');
 const conflict=new Storage([['nihongo-dialogue-session-v1','session-one'],['nihongo-dialogue-pending-v1',JSON.stringify({...pending,choice:'thanks'})]]);assert.equal((await restoreDialogueBackup(conflict,raw)).conflicts,1);assert.equal(JSON.parse(conflict.getItem('nihongo-dialogue-pending-v1')).choice,'thanks');
});
test('rejects unknown fields, wrong scenario/step/choice/session, duplicate IDs and oversized input',async t=>{
 locks(t);const value=decodeDialogueBackup(await exportDialogueBackup(source())),row=value.sessions[0];
 const bad=[{...value,extra:'x'},{...value,version:2},{...value,sessions:[{...row,scenarioId:'unknown'}]},{...value,sessions:[{...row,pending:{...row.pending,choice:'invalid'}}]},{...value,sessions:[{...row,pending:{...row.pending,sessionId:'other'}}]},{...value,sessions:[{...row,pending:{...row.pending,extra:'secret'}}]},{...value,sessions:[row,row]}];for(const item of bad)assert.throws(()=>decodeDialogueBackup(JSON.stringify(item)));assert.throws(()=>decodeDialogueBackup(' '.repeat(16385)));assert.throws(()=>decodeDialogueBackup('{'));
 await assert.rejects(exportDialogueBackup(new Storage([['nihongo-dialogue-pending-v1',JSON.stringify(pending)]])));const target=new Storage();await assert.rejects(restoreDialogueBackup(target,JSON.stringify(bad[0])));assert.equal(target.data.size,0);
});
test('write failure rolls back added keys',async t=>{locks(t);const raw=await exportDialogueBackup(source()),target=new Storage();target.failAt=2;await assert.rejects(restoreDialogueBackup(target,raw));assert.equal(target.data.size,0);});
test('supported scenario step types mirror the public dialogue definitions',async t=>{
 locks(t);const dir=await mkdtemp(join(tmpdir(),'dialogue-backup-'));t.after(()=>rm(dir,{recursive:true,force:true}));for(const scenario of listDialogueScenarios()){
  const dialogue=getDialogue(join(dir,'dialogue.sqlite'),`session-${scenario.id}`,scenario.id).dialogue;
  for(const step of dialogue.steps){const p={sessionId:`session-${scenario.id}`,clientId:'attempt',scenarioId:scenario.id,step:step.id,choice:step.type==='input'?'回答':step.choices[0].id};const raw=JSON.stringify({format:'nihongo-dialogue-pointers',version:1,sessions:[{scenarioId:scenario.id,sessionId:p.sessionId,pending:p}]});assert.doesNotThrow(()=>decodeDialogueBackup(raw),`${scenario.id}/${step.id}`);}
 }
});
import {build} from '../scripts/build.mjs';import {createApp} from '../server/main.mjs';
test('served settings module and restored pointer reopen the server dialogue history',async t=>{
 locks(t);const dir=await mkdtemp(join(tmpdir(),'dialogue-pointer-http-'));const webRoot=join(dir,'dist');await build({outputDir:webRoot});const server=createApp({dataRoot:join(dir,'data'),webRoot});await new Promise(ok=>server.listen(0,'127.0.0.1',ok));t.after(async()=>{await new Promise(ok=>server.close(ok));await rm(dir,{recursive:true,force:true});});const base=`http://127.0.0.1:${server.address().port}`;
 const response=await fetch(base+'/api/v1/dialogue/attempt',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(pending)});assert.equal(response.status,200);
 const archive=await exportDialogueBackup(source()),other=new Storage();await restoreDialogueBackup(other,archive);const id=other.getItem('nihongo-dialogue-session-v1');const state=await (await fetch(`${base}/api/v1/dialogue?sessionId=${id}&scenarioId=water-at-class`)).json();assert.equal(state.state.history[0].clientId,pending.clientId);assert.equal(state.state.step,'question');
 const module=await fetch(base+'/dialogue-backup.js');assert.equal(module.status,200);assert.match(module.headers.get('content-type'),/text\/javascript/);assert.match(await (await fetch(base+'/settings')).text(),/dialogue-settings-file/);assert.match(await (await fetch(base+'/sw.js')).text(),/dialogue-backup\.js/);
});
