import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getDialogue, submitDialogue } from '../server/dialogue.mjs';

test('dialogue persists branching, feedback and idempotent attempts',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'nihongo-dialogue-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const db=join(dir,'dialogue.sqlite');
  const initial=getDialogue(db,'session-1'); assert.equal(initial.state.step,'greeting'); assert.equal(initial.dialogue.steps.length,2);
  const wrong={sessionId:'session-1',clientId:'attempt-1',step:'greeting',choice:'thanks'};
  let result=submitDialogue(db,wrong); assert.equal(result.attempt.correct,false);assert.match(result.attempt.feedback,/спасибо/);assert.equal(result.state.step,'greeting');
  assert.equal(submitDialogue(db,wrong).replayed,true); assert.equal(getDialogue(db,'session-1').state.history.length,1);
  assert.throws(()=>submitDialogue(db,{...wrong,choice:'hello'}),{code:'ID_CONFLICT'});
  result=submitDialogue(db,{...wrong,clientId:'attempt-2',choice:'hello'});assert.equal(result.state.step,'question');
  assert.throws(()=>submitDialogue(db,{...wrong,clientId:'attempt-old',choice:'hello'}),{code:'STEP_CONFLICT'});
  result=submitDialogue(db,{sessionId:'session-1',clientId:'attempt-3',step:'question',choice:'water-statement'});assert.match(result.attempt.feedback,/か/);assert.equal(result.state.step,'question');
  result=submitDialogue(db,{sessionId:'session-1',clientId:'attempt-4',step:'question',choice:'water-question'});assert.equal(result.state.complete,true);assert.equal(result.state.history.length,4);
  assert.equal(getDialogue(db,'session-1').state.complete,true);assert.equal(getDialogue(db,'session-2').state.step,'greeting');
  assert.throws(()=>submitDialogue(db,{sessionId:'session-1',clientId:'attempt-5',step:'question',choice:'water-question'}),{code:'STEP_CONFLICT'});
  assert.throws(()=>submitDialogue(db,{sessionId:'session-1',clientId:'attempt-6',step:'constructor',choice:'name'}),RangeError);
});
import { createApp } from '../server/main.mjs';

test('dialogue HTTP validates session, remembers answer and detects conflicts',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'nihongo-dialogue-http-'));
  const server=createApp({dataRoot:dir});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));await rm(dir,{recursive:true,force:true});});
  const base=`http://127.0.0.1:${server.address().port}/api/v1/dialogue`;
  assert.equal((await fetch(base)).status,400);
  assert.equal((await (await fetch(base+'?sessionId=s')).json()).state.step,'greeting');
  const attempt={sessionId:'s',clientId:'c',step:'greeting',choice:'hello'};
  const post=body=>fetch(base+'/attempt',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  assert.equal((await (await post(attempt)).json()).state.step,'question');
  assert.equal((await (await post(attempt)).json()).replayed,true);
  assert.equal((await post({...attempt,choice:'thanks'})).status,409);
  assert.equal((await post({...attempt,clientId:'other'})).status,409);
  assert.equal((await fetch(base,{headers:{Origin:'https://example.com'}})).status,403);
});
