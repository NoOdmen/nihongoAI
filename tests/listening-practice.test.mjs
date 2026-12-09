import test from 'node:test';
import assert from 'node:assert/strict';
import { canReveal,hasPracticeTrack,saveSelfAssessment,gradeSituation,saveSituation,readSituation,hasSecondPracticeTrack,gradeOriginTopic,saveOriginTopic,readOriginTopic,mountSecondListeningPractice,showSecondListeningUnavailable } from '../web/listening-practice.js';
test('listening exercise requires the exact track and nonempty notes',()=>{
  assert.equal(hasPracticeTrack([{id:'other'}]),false);
  assert.equal(hasPracticeTrack([{id:'1415ddbcadb6996d232ebf025628149d8476ac6f9708c8eef564bb6703c9ebeb'}]),true);
  assert.equal(canReveal('  \n'),false);assert.equal(canReveal('聞こえた'),true);
});
test('situation question grades only listed choices and restores saved response',()=>{
  let value=null; const storage={setItem:(_key,data)=>{value=data;},getItem:()=>value};
  assert.equal(gradeSituation('introductions'),true); assert.equal(gradeSituation('shopping'),false);
  assert.throws(()=>gradeSituation('unknown'),RangeError);
  assert.equal(readSituation(storage),null); saveSituation(storage,'directions'); assert.equal(readSituation(storage),'directions');
  value='{bad'; assert.equal(readSituation(storage),null);
});
test('only explicit assessment enum is persisted; learner text is never included',()=>{
  let saved;const storage={setItem:(key,value)=>{saved={key,value};}};
  assert.throws(()=>saveSelfAssessment(storage,'heard private text'),RangeError);assert.equal(saved,undefined);
  saveSelfAssessment(storage,'partial');assert.deepEqual(JSON.parse(saved.value),{exerciseId:'irodori-worksheet-x-03-1',assessment:'partial'});
});

test('second exercise uses a distinct track and independent saved choice',()=>{
  const values=new Map();const storage={setItem:(key,value)=>values.set(key,value),getItem:key=>values.get(key)??null};
  saveSituation(storage,'directions');saveOriginTopic(storage,'origin');
  assert.equal(readSituation(storage),'directions');assert.equal(readOriginTopic(storage),'origin');
  assert.equal(gradeOriginTopic('origin'),true);assert.equal(gradeOriginTopic('price'),false);assert.throws(()=>gradeOriginTopic('other'),RangeError);
  assert.equal(hasSecondPracticeTrack([{id:'104ecd5d9fc1a7ab36033b187f2242ce4177c052dd29fd4f9fe4ddcd7bad0b09'}]),true);
  assert.equal(hasSecondPracticeTrack([{id:'1415ddbcadb6996d232ebf025628149d8476ac6f9708c8eef564bb6703c9ebeb'}]),false);
});
test('second task reveals the supported explanation only after answer and does not clear the first',()=>{
  const oldDoc=globalThis.document,oldStore=globalThis.localStorage,oldForm=globalThis.FormData;
  class Element {constructor(tag){this.tag=tag;this.children=[];this.handlers={};this.textContent='';}append(...children){this.children.push(...children);}replaceChildren(...children){this.children=children;}setAttribute(){}addEventListener(key,fn){this.handlers[key]=fn;}}
  const first=new Element('section'),second=new Element('section');first.textContent='first preserved';
  globalThis.document={querySelector:key=>key==='#listening-practice'?first:key==='#listening-practice-2'?second:null,createElement:tag=>new Element(tag),createTextNode:text=>({textContent:text})};
  globalThis.localStorage={getItem:()=>null,setItem(){}};globalThis.FormData=class {get(){return 'origin';}};
  try {
    mountSecondListeningPractice([{id:'104ecd5d9fc1a7ab36033b187f2242ce4177c052dd29fd4f9fe4ddcd7bad0b09'}]);
    const result=second.children[2];assert.equal(result.children.length,0);assert.doesNotMatch(second.children[0].textContent,/から来ました/);
    second.children[1].handlers.submit({preventDefault(){}});
    assert.match(result.children[0].textContent,/Верно/);assert.match(result.children[1].textContent,/не дословная/);
    showSecondListeningUnavailable('нет записи ❷');assert.equal(first.textContent,'first preserved');
  } finally {globalThis.document=oldDoc;globalThis.localStorage=oldStore;globalThis.FormData=oldForm;}
});
import { mkdtemp,rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { build } from '../scripts/build.mjs';
import { createApp } from '../server/main.mjs';
test('listening page serves the self-check module and honest empty state',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'nihongo-listening-'));const webRoot=join(dir,'dist');await build({outputDir:webRoot});
  const server=createApp({dataRoot:join(dir,'data'),webRoot});await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
  t.after(async()=>{await new Promise(ok=>server.close(ok));await rm(dir,{recursive:true,force:true});});
  const base=`http://127.0.0.1:${server.address().port}`;
  const page=await (await fetch(base+'/listening')).text();assert.match(page,/id="listening-practice"/);
  assert.match(await (await fetch(base+'/audio.js')).text(),/from '\.\/listening-practice\.js'/);
  const detail=await fetch(base+'/listening-detail.js');assert.equal(detail.status,200);assert.match(detail.headers.get('content-type'),/text\/javascript/);assert.match(await detail.text(),/mountCountryPractice/);
  const module=await fetch(base+'/listening-practice.js');assert.equal(module.status,200);assert.match(await module.text(),/локальная запись IRODORI/);
  assert.deepEqual(await (await fetch(base+'/api/v1/audio')).json(),{items:[]});
});
