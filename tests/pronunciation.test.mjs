import test from 'node:test';
import assert from 'node:assert/strict';
import { japaneseLocalVoices,createLocalRecorder } from '../web/pronunciation.js';

test('only explicitly local Japanese voices qualify',()=>{
  const local={lang:'ja-JP',localService:true};
  assert.deepEqual(japaneseLocalVoices([local,{lang:'ja',localService:false},{lang:'ja-JP'},{lang:'en-US',localService:true}]),[local]);
});
test('microphone starts only on demand and recording is revoked and stopped',async()=>{
  let requests=0,stopped=0,revoked=[];const track={stop(){stopped++;}};
  const mediaDevices={async getUserMedia(options){requests++;assert.deepEqual(options,{audio:true});return {getTracks:()=>[track]};}};
  class Recorder {constructor(){this.state='inactive';this.mimeType='audio/webm';}start(){this.state='recording';}stop(){this.state='inactive';this.ondataavailable?.({data:new Blob(['voice'])});this.onstop?.();}}
  const instance=createLocalRecorder({mediaDevices,Recorder,urls:{createObjectURL:()=> 'blob:test',revokeObjectURL:url=>revoked.push(url)}});
  assert.equal(requests,0);await instance.start();assert.equal(requests,1);assert.equal(await instance.stop(),'blob:test');assert.equal(stopped,1);
  instance.dispose();assert.deepEqual(revoked,['blob:test']);
});
test('pending microphone access is stopped after dispose and denied access does not leak',async()=>{
  let resolveAccess,stopped=0;
  const pending=new Promise(resolve=>{resolveAccess=resolve;});
  const recorder=createLocalRecorder({mediaDevices:{getUserMedia:()=>pending},Recorder:class {},urls:{createObjectURL(){}}});
  const start=recorder.start();recorder.dispose();resolveAccess({getTracks:()=>[{stop(){stopped++;}}]});
  await assert.rejects(start);assert.equal(stopped,1);
  const denied=createLocalRecorder({mediaDevices:{getUserMedia:async()=>{throw new Error('denied');}},Recorder:class {},urls:{createObjectURL(){}}});
  await assert.rejects(denied.start());denied.dispose();
});
import { mountReference } from '../web/pronunciation.js';
test('reference plays the verified segment and reports missing or failing audio',async()=>{
 const old=globalThis.document;
 class Element {constructor(tag){this.tag=tag;this.children=[];this.handlers={};this.textContent='';}append(...children){this.children.push(...children);}setAttribute(){}addEventListener(key,fn){this.handlers[key]=fn;}play(){return Promise.resolve();}pause(){this.paused=true;}}
 globalThis.document={createElement:t=>new Element(t),createTextNode:text=>({textContent:text})};
 const id='104ecd5d9fc1a7ab36033b187f2242ce4177c052dd29fd4f9fe4ddcd7bad0b09';
 try {const host=new Element('section');mountReference(host,async()=>({ok:true,json:async()=>({items:[{id}]})}));await new Promise(resolve=>setImmediate(resolve));const [,, ,status,play,audio]=host.children;assert.equal(host.children[1].children[0].lang,'ja');assert.match(host.children[1].children[1].textContent,/Я приехал/);assert.equal(play.disabled,false);play.handlers.click();assert.equal(audio.currentTime,1.6);audio.currentTime=4.2;audio.handlers.timeupdate();assert.equal(audio.paused,true);audio.handlers.error();assert.equal(play.disabled,true);assert.match(status.textContent,/Не удалось/);
 const missing=new Element('section');mountReference(missing,async()=>({ok:true,json:async()=>({items:[]})}));await new Promise(resolve=>setImmediate(resolve));assert.equal(missing.children[4].disabled,true);assert.match(missing.children[3].textContent,/записать себя/);
 const broken=new Element('section');mountReference(broken,async()=>{throw new Error('offline');});await new Promise(resolve=>setImmediate(resolve));assert.match(broken.children[3].textContent,/Не удалось проверить/);
 } finally {globalThis.document=old;}
});
test('reset revokes a finished local recording',async()=>{
 let revoked=[];class Recorder {constructor(){this.state='inactive';}start(){this.state='recording';}stop(){this.state='inactive';this.ondataavailable({data:new Blob(['voice'])});this.onstop();}}
 const recorder=createLocalRecorder({mediaDevices:{getUserMedia:async()=>({getTracks:()=>[{stop(){}}]})},Recorder,urls:{createObjectURL:()=> 'blob:test',revokeObjectURL:url=>revoked.push(url)}});await recorder.start();await recorder.stop();recorder.reset();assert.deepEqual(revoked,['blob:test']);recorder.dispose();assert.equal(revoked.length,1);
});
test('unexpected recorder error and stop release microphone and notify UI without a blob',async()=>{
 for(const event of ['error','stop']) {let stopped=0,notified=0,created=0,current;class Recorder {constructor(){current=this;this.state='inactive';}start(){this.state='recording';}}
 const recorder=createLocalRecorder({mediaDevices:{getUserMedia:async()=>({getTracks:()=>[{stop(){stopped++;}}]})},Recorder,urls:{createObjectURL(){created++;}},onUnexpectedStop:()=>{notified++;}});
 await recorder.start();current['on'+event]();current.onstop();assert.equal(stopped,1);assert.equal(notified,1);assert.equal(created,0);await assert.rejects(recorder.stop());recorder.dispose();}
});
import { createRecorderLifecycle } from '../web/pronunciation.js';
test('BFCache hides dispose recording and restore a fresh idle recorder without duplicate callbacks',()=>{
 let created=0,disposed=0;const states=[];const lifecycle=createRecorderLifecycle(()=>({id:++created,dispose(){disposed++;}}),restored=>states.push(restored));
 const first=lifecycle.current(),generation=lifecycle.generation();lifecycle.hide();assert.equal(disposed,1);assert.notEqual(lifecycle.generation(),generation);lifecycle.show(true);assert.notEqual(lifecycle.current(),first);assert.equal(created,2);assert.deepEqual(states,[false,true]);
 lifecycle.hide();lifecycle.show(true);assert.equal(disposed,2);assert.equal(created,3);assert.deepEqual(states,[false,true,false,true]);lifecycle.show(false);assert.equal(created,3);
});
test('failed restart preserves previous recording and stale recorder callbacks cannot stop a new stream',async()=>{
 let attempt=0,stopped=0,revoked=[];const recorders=[];
 class Recorder {constructor(){if(++attempt===2)throw new Error('device failure');this.state='inactive';recorders.push(this);}start(){this.state='recording';}stop(){this.state='inactive';this.ondataavailable?.({data:new Blob(['mock audio'])});this.onstop?.();}}
 const instance=createLocalRecorder({mediaDevices:{getUserMedia:async()=>({getTracks:()=>[{stop(){stopped++;}}]})},Recorder,urls:{createObjectURL:()=> 'blob:local',revokeObjectURL:url=>revoked.push(url)}});
 await instance.start();assert.equal(await instance.stop(),'blob:local');await assert.rejects(instance.start());assert.deepEqual(revoked,[]);await instance.start();assert.deepEqual(revoked,['blob:local']);recorders[0].onstop();assert.equal(stopped,2);assert.equal(await instance.stop(),'blob:local');assert.equal(stopped,3);instance.reset();assert.deepEqual(revoked,['blob:local','blob:local']);
});
test('failed object URL creation rejects instead of hanging and releases track',async()=>{
 let stopped=0;class Recorder {constructor(){this.state='inactive';}start(){this.state='recording';}stop(){this.state='inactive';this.ondataavailable({data:new Blob(['mock audio'])});this.onstop();}}
 const instance=createLocalRecorder({mediaDevices:{getUserMedia:async()=>({getTracks:()=>[{stop(){stopped++;}}]})},Recorder,urls:{createObjectURL(){throw new Error('url failed');}}});await instance.start();await assert.rejects(instance.stop(),/url failed/);assert.equal(stopped,1);
});
test('reference guide uses visual mora examples and does not claim scoring',async()=>{
 const old=globalThis.document;class Element{constructor(){this.children=[];this.handlers={};this.textContent='';}append(...children){this.children.push(...children);}setAttribute(){}addEventListener(key,fn){this.handlers[key]=fn;}}
 globalThis.document={createElement:()=>new Element(),createTextNode:text=>({textContent:text})};try{const host=new Element();mountReference(host,async()=>({ok:true,json:async()=>({items:[]})}));await new Promise(resolve=>setImmediate(resolve));const guide=host.children[8];assert.match(guide.children[1].textContent,/ベ・ト・ナ・ム/);assert.match(guide.children[2].textContent,/きって/);assert.match(guide.children[3].textContent,/おばあさん/);assert.match(guide.children[2].textContent,/не приведён аудиоэталон/);}finally{globalThis.document=old;}
});
import {configureReplay} from '../web/pronunciation.js';
test('personal replay controls play, pause, finish and report playback failure',async()=>{
 const handlers={};const player={paused:true,addEventListener:(name,fn)=>handlers[name]=fn,play(){this.paused=false;return Promise.resolve();},pause(){this.paused=true;handlers.pause();}};
 const button={textContent:'',addEventListener:(_name,fn)=>button.click=fn},status={textContent:''};const reset=configureReplay(player,button,status);
 button.click();assert.equal(player.paused,false);assert.equal(button.textContent,'Остановить прослушивание');button.click();assert.equal(player.paused,true);assert.equal(button.textContent,'Прослушать свою запись');
 button.click();handlers.ended();assert.equal(button.textContent,'Прослушать свою запись');reset();assert.equal(player.paused,true);
 player.play=()=>Promise.reject(new Error('play failed'));button.click();await new Promise(resolve=>setImmediate(resolve));assert.match(status.textContent,/Не удалось воспроизвести/);assert.equal(button.textContent,'Прослушать свою запись');handlers.error();assert.match(status.textContent,/Не удалось воспроизвести/);
});
