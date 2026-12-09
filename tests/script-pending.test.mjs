import test from 'node:test';import assert from 'node:assert/strict';
import {validatePending,encodePendingTransfer,decodePendingTransfer,restorePendingTransfer,writePending} from '../web/script-pending.js';
import {getKana} from '../server/kana.mjs';import {getKanjiContent} from '../server/kanji.mjs';import {mkdtempSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';
class Storage {constructor(entries=[]){this.data=new Map(entries);this.failAt=0;this.writes=0;}getItem(k){return this.data.get(k)??null;}setItem(k,v){if(++this.writes===this.failAt)throw new Error('quota');this.data.set(k,v);}removeItem(k){this.data.delete(k);}}
function locks(t){const old=Object.getOwnPropertyDescriptor(globalThis,'navigator');let tail=Promise.resolve();Object.defineProperty(globalThis,'navigator',{configurable:true,value:{locks:{request(_name,_opts,fn){const run=tail.then(fn);tail=run.catch(()=>{});return run;}}}});t.after(()=>{if(old)Object.defineProperty(globalThis,'navigator',old);else delete globalThis.navigator;});}
const kana={clientId:'kana-id',script:'hiragana',character:'きゃ',answer:'kya'},kanji={clientId:'kanji-id',wordId:'neko',answer:'ほん'};
test('current public practice options and characters satisfy strict transfer validator',()=>{
 const dir=mkdtempSync(join(tmpdir(),'nihongo-pending-parity-'));try{const lesson=getKana(join(dir,'kana.sqlite')).lesson;for(const drill of lesson.drills){const groups=[drill.table,...Object.values(drill.groups)];const allAnswers=new Set(groups.flat().map(item=>item.reading));for(const row of groups.flat())for(const answer of allAnswers)assert.doesNotThrow(()=>validatePending('kana',{clientId:'fixture',script:drill.id,character:row.character,answer}));}
 const questions=getKanjiContent().questions;for(const question of questions)for(const answer of questions.map(item=>item.reading))assert.doesNotThrow(()=>validatePending('kanji',{clientId:'fixture',wordId:question.wordId,answer}));}finally{rmSync(dir,{recursive:true,force:true});}
});
test('roundtrip preserves ID and answer, restores held idempotently, conflict keeps current',async t=>{
 locks(t);const source=new Storage([['nihongo-kana-pending-v1',JSON.stringify(kana)],['nihongo-kanji-pending-v1',JSON.stringify(kanji)]]),raw=encodePendingTransfer(source),target=new Storage();assert.deepEqual(decodePendingTransfer(raw).kana,kana);assert.deepEqual(await restorePendingTransfer(target,raw),{added:2,same:0,conflicts:0});assert.deepEqual(JSON.parse(target.getItem('nihongo-kana-pending-v1')),{...kana,held:true});assert.deepEqual(await restorePendingTransfer(target,raw),{added:0,same:2,conflicts:0});
 const conflict=new Storage([['nihongo-kana-pending-v1',JSON.stringify({...kana,clientId:'local'})]]);const report=await restorePendingTransfer(conflict,raw);assert.deepEqual(report,{added:1,same:0,conflicts:1});assert.equal(JSON.parse(conflict.getItem('nihongo-kana-pending-v1')).clientId,'local');
});
test('invalid late fields, extra keys, invalid IDs and rollback never replace current data',async t=>{
 locks(t);const good=JSON.parse(encodePendingTransfer(new Storage([['nihongo-kana-pending-v1',JSON.stringify(kana)],['nihongo-kanji-pending-v1',JSON.stringify(kanji)]])));for(const bad of [{...good,kanji:{...kanji,answer:'bad'}},{...good,kana:{...kana,extra:'private'}},{...good,kana:{...kana,clientId:'../bad'}},{...good,kanji:{...kanji,held:false}},{...good,unknown:1}])assert.throws(()=>decodePendingTransfer(JSON.stringify(bad)));const target=new Storage();target.failAt=2;await assert.rejects(restorePendingTransfer(target,JSON.stringify(good)));assert.equal(target.data.size,0);
});
test('two competing tabs cannot overwrite a restored or newly saved pending response',async t=>{
 locks(t);const target=new Storage(),raw=JSON.stringify({format:'nihongo-script-pending',version:1,kana,kanji:null});const results=await Promise.allSettled([restorePendingTransfer(target,raw),writePending(target,'kana',null,{...kana,clientId:'other'})]);assert.equal(results[0].status,'fulfilled');assert.equal(results[1].status,'rejected');assert.equal(JSON.parse(target.getItem('nihongo-kana-pending-v1')).clientId,'kana-id');
});

test('restore without Web Locks fails before touching storage',async t=>{
 const old=Object.getOwnPropertyDescriptor(globalThis,'navigator');Object.defineProperty(globalThis,'navigator',{configurable:true,value:{}});t.after(()=>{if(old)Object.defineProperty(globalThis,'navigator',old);else delete globalThis.navigator;});const target=new Storage(),raw=JSON.stringify({format:'nihongo-script-pending',version:1,kana,kanji});await assert.rejects(restorePendingTransfer(target,raw));assert.equal(target.data.size,0);
});
