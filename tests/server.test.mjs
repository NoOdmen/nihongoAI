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

test('PWA shell assets have correct HTTP types and worker skips private requests', async t => {
  const dir=await mkdtemp(join(tmpdir(),'nihongo-pwa-'));
  const server=createApp({dataRoot:dir,webRoot:join(process.cwd(),'web')});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));await rm(dir,{recursive:true,force:true});});
  const base=`http://127.0.0.1:${server.address().port}`;
  for (const [path,type] of [['/sw.js','text/javascript'],['/manifest.webmanifest','application/manifest+json'],['/icon-192.png','image/png'],['/icon-512.png','image/png']]) {
    const response=await fetch(base+path);
    assert.equal(response.status,200); assert.ok(response.headers.get('content-type').startsWith(type));
    if (type === 'image/png') assert.deepEqual([...new Uint8Array(await response.arrayBuffer()).slice(0,8)],[137,80,78,71,13,10,26,10]);
  }
  const manifest=await (await fetch(base+'/manifest.webmanifest')).json();
  assert.equal(manifest.start_url,'/'); assert.equal(manifest.icons.length,2);
  const script=await (await fetch(base+'/sw.js')).text();
  const {runInNewContext}=await import('node:vm');
  const handlers={}; let cached;
  const self={location:{origin:base},clients:{claim:async()=>{}},addEventListener:(name,fn)=>{handlers[name]=fn;}};
  const caches={open:async()=>({addAll:async paths=>{cached=paths;}}),match:async()=>null,keys:async()=>[]};
  runInNewContext(script,{self,caches,URL,Promise,fetch});
  let installation; handlers.install({waitUntil:value=>{installation=value;}}); await installation;
  assert.ok(cached.includes('/')); assert.ok(cached.every(path=>!path.startsWith('/api/')));
  for (const [path,method] of [['/api/v1/catalog','GET'],['/api/v1/lesson','GET'],['/api/v1/reviews/rate','POST']]) {
    let intercepted=false;
    handlers.fetch({request:{method,url:base+path,mode:'cors'},respondWith:()=>{intercepted=true;}});
    assert.equal(intercepted,false,`${method} ${path}`);
  }
});
