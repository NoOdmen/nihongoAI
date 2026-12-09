import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { listAudio, readAudio } from '../server/audio.mjs';

test('audio registry verifies assets and supports bounded byte ranges', async t=>{
  const dir=await mkdtemp(join(tmpdir(),'nihongo-audio-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  assert.deepEqual(await listAudio(dir),{items:[]});
  const data=Buffer.from('synthetic audio fixture');
  const id=createHash('sha256').update(data).digest('hex');
  const item={id,title:'Учебный образец',lessonId:'lesson-1',mime:'audio/mpeg',bytes:data.length,rights:{status:'verified_local',evidence:'fixture'},worksheetEvidence:'fixture',attribution:'Japan Foundation',sourceUrl:'https://www.irodori.jpf.go.jp/en/worksheet/audio/starter_01.html'};
  await mkdir(join(dir,'audio-assets')); await writeFile(join(dir,'audio-assets',id+'.mp3'),data);
  await writeFile(join(dir,'audio-playback.json'),JSON.stringify({schema:1,items:[item]}));
  assert.deepEqual((await listAudio(dir)).items,[{id,title:item.title,lessonId:item.lessonId,mime:item.mime,bytes:item.bytes,attribution:item.attribution,sourceUrl:item.sourceUrl}]);
  const full=await readAudio(dir,id); assert.equal(full.status,200); assert.deepEqual(full.body,data);
  const partial=await readAudio(dir,id,'bytes=2-5'); assert.equal(partial.status,206); assert.equal(partial.headers['Content-Range'],`bytes 2-5/${data.length}`); assert.deepEqual(partial.body,data.subarray(2,6));
  assert.deepEqual((await readAudio(dir,id,'bytes=-3')).body,data.subarray(-3));
  assert.equal((await readAudio(dir,id,'bytes=999-')).status,416);
  assert.equal((await readAudio(dir,id,'bytes=0-1,4-5')).status,416);
  assert.equal((await readAudio(dir,'../secret')).status,404);
  await writeFile(join(dir,'audio-assets',id+'.mp3'),Buffer.alloc(data.length));
  await assert.rejects(readAudio(dir,id),/checksum/);
  item.rights.status='unverified'; await writeFile(join(dir,'audio-playback.json'),JSON.stringify({schema:1,items:[item]}));
  await assert.rejects(listAudio(dir),/registry/);
});
import { createApp } from '../server/main.mjs';

test('audio HTTP route serves range and rejects invalid origin',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'nihongo-audio-http-'));
  const data=Buffer.from('fixture'),id=createHash('sha256').update(data).digest('hex');
  await mkdir(join(dir,'audio-assets'));await writeFile(join(dir,'audio-assets',id+'.mp3'),data);
  await writeFile(join(dir,'audio-playback.json'),JSON.stringify({schema:1,items:[{id,title:'Test',lessonId:'test',mime:'audio/mpeg',bytes:data.length,rights:{status:'verified_local',evidence:'fixture'},worksheetEvidence:'fixture',attribution:'Japan Foundation',sourceUrl:'https://www.irodori.jpf.go.jp/en/worksheet/audio/starter_01.html'}]}));
  const server=createApp({dataRoot:dir});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));await rm(dir,{recursive:true,force:true});});
  const base=`http://127.0.0.1:${server.address().port}`;
  assert.equal((await (await fetch(base+'/api/v1/audio')).json()).items.length,1);
  const response=await fetch(base+'/api/v1/audio/'+id,{headers:{Range:'bytes=1-3'}});
  assert.equal(response.status,206);assert.equal(await response.text(),'ixt');
  assert.equal((await fetch(base+'/api/v1/audio/'+id,{headers:{Origin:'https://example.com'}})).status,403);
});

test('lesson 13 source is bound to the exact verified track and missing file is rejected',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'nihongo-route-audio-'));t.after(()=>rm(dir,{recursive:true,force:true}));const id='6262b03f9a1fc4518889096db9471efa37a0d69999c70ecbda5f822c9362e453';
 const item={id,title:'Маршрут',lessonId:'irodori-starter-13',mime:'audio/mpeg',bytes:1152588,rights:{status:'verified_local',evidence:'fixture'},worksheetEvidence:'fixture',attribution:'Japan Foundation',sourceUrl:'https://www.irodori.jpf.go.jp/en/worksheet/audio/starter_03.html'};
 await writeFile(join(dir,'audio-playback.json'),JSON.stringify({schema:1,items:[item]}));assert.equal((await listAudio(dir)).items[0].id,id);await assert.rejects(readAudio(dir,id));
 item.id='a'.repeat(64);await writeFile(join(dir,'audio-playback.json'),JSON.stringify({schema:1,items:[item]}));await assert.rejects(listAudio(dir),/Invalid audio source/);
});
