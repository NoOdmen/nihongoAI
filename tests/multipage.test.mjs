import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,rm,readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { ROUTES } from '../routes.mjs';
import { build,ASSETS } from '../scripts/build.mjs';
import { createApp } from '../server/main.mjs';

test('all canonical routes serve distinct page modules; unknown paths remain 404',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'nihongo-multipage-'));const webRoot=join(dir,'dist');await build({outputDir:webRoot});
  const server=createApp({dataRoot:join(dir,'data'),webRoot});await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
  t.after(async()=>{await new Promise(ok=>server.close(ok));await rm(dir,{recursive:true,force:true});});
  const base=`http://127.0.0.1:${server.address().port}`;
  for(const route of ROUTES){
    const response=await fetch(base+route.path);assert.equal(response.status,200,route.path);
    const html=await response.text();const scripts=[...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map(m=>m[1]);
    assert.deepEqual(scripts,['/shell.js','/'+route.script],route.path);
    assert.doesNotMatch(html,/<!-- PAGE_(TITLE|SCRIPTS|CONTENT) -->/);
    assert.ok(html.includes('<title>'+route.title),route.path);
  }
  for(const path of ['/unknown','/course/','/../routes.mjs','/pages/course.html'])assert.equal((await fetch(base+path)).status,404,path);
  assert.equal((await (await fetch(base+'/api/v1/health')).json()).status,'ok');
});
test('every canonical page has its own cached offline response and private APIs bypass worker',async()=>{
  const script=await readFile(new URL('../web/sw.js',import.meta.url),'utf8');const handlers={};let installed;
  const origin='http://127.0.0.1:8787';
  const self={location:{origin},skipWaiting:async()=>{},clients:{claim:async()=>{}},addEventListener:(name,fn)=>{handlers[name]=fn;}};
  const cache={addAll:async paths=>{installed=paths;},match:async key=>({body:key})};
  const caches={open:async()=>cache,keys:async()=>[],delete:async()=>{}};
  runInNewContext(script,{self,caches,URL,Promise,fetch:async()=>{throw new Error('offline');}});
  let work;handlers.install({waitUntil:value=>{work=value;}});await work;
  for(const route of ROUTES){assert.ok(installed.includes(route.path));let result;handlers.fetch({request:{method:'GET',url:origin+route.path,mode:'navigate'},respondWith:p=>{result=p;}});assert.equal((await result).body,route.path);}
  for(const asset of ASSETS)assert.ok(installed.includes('/'+asset),asset);
  let intercepted=false;handlers.fetch({request:{method:'GET',url:origin+'/api/v1/lesson',mode:'cors'},respondWith:()=>{intercepted=true;}});assert.equal(intercepted,false);
});
