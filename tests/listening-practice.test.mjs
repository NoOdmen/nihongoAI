import test from 'node:test';
import assert from 'node:assert/strict';
import { canReveal,hasPracticeTrack,saveSelfAssessment,gradeSituation,saveSituation,readSituation } from '../web/listening-practice.js';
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
  const module=await fetch(base+'/listening-practice.js');assert.equal(module.status,200);assert.match(await module.text(),/локальная запись IRODORI/);
  assert.deepEqual(await (await fetch(base+'/api/v1/audio')).json(),{items:[]});
});
