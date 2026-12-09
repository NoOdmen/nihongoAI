import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
const exec=promisify(execFile), root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const launcher=resolve(root,'scripts/start_local.ps1'), serverPath=resolve(root,'server/main.mjs');
const run=port=>exec('pwsh',['-NoProfile','-File',launcher,'-CheckOnly','-Port',String(port)],{cwd:root,timeout:30000,windowsHide:true});
function listen(){const server=net.createServer();return new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',()=>ok(server)));}
const close=server=>new Promise(resolve=>server.close(resolve));

test('launcher checks build and refuses an unknown occupied port', {skip:process.platform!=='win32'}, async t=>{
  const server=await listen();t.after(()=>close(server));const port=server.address().port;
  await assert.rejects(run(port));assert.equal(server.listening,true);
});
test('launcher recognizes this project running with its absolute server path', {skip:process.platform!=='win32'}, async t=>{
  const probe=await listen();const port=probe.address().port;await close(probe);
  const child=spawn(process.execPath,[serverPath],{cwd:root,env:{...process.env,PORT:String(port)},stdio:'ignore',windowsHide:true});
  t.after(()=>child.kill());
  let ready=false;
  for(let i=0;i<80;i++){try{const response=await fetch(`http://127.0.0.1:${port}/api/v1/health`);if(response.ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,50));}
  assert.equal(ready,true);const result=await run(port);assert.match(result.stdout,/Nihongo AI/);assert.equal(child.exitCode,null);
});
