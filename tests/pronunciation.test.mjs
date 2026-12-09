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
