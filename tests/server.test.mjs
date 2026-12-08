import test from 'node:test';
import http from 'node:http';
import assert from 'node:assert/strict';
import { createApp } from '../server/main.mjs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
test('Локальный API, пустой реестр, Host/Origin и границы файлов',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'nihongo-test-'));
  const server=createApp({dataRoot:dir});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));await rm(dir,{recursive:true,force:true});});
  const base=`http://127.0.0.1:${server.address().port}`;
  assert.equal((await (await fetch(base+'/api/v1/health')).json()).cloudAI,false);
  assert.equal((await (await fetch(base+'/api/v1/sources')).json()).count,0);
  const hostileStatus = await new Promise((resolve,reject)=>{
    http.get(base,{headers:{Host:'attacker.test'}},res=>{res.resume();resolve(res.statusCode);}).on('error',reject);
  });
  assert.equal(hostileStatus,403);
  assert.equal((await fetch(base,{headers:{Origin:'https://attacker.test'}})).status,403);
  assert.equal((await fetch(base,{method:'POST'})).status,405);
  assert.equal((await fetch(base+'/data/manifest.json')).status,404);
  assert.equal((await fetch(base+'/../package.json')).status,404);
  assert.equal((await fetch(base)).status,200);
  await writeFile(join(dir,'manifest.json'),'broken');
  assert.equal((await fetch(base+'/api/v1/sources')).status,500);
});
