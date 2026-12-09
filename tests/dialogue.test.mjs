import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getDialogue, submitDialogue, listDialogueScenarios } from '../server/dialogue.mjs';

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

test('new scenarios have independent sessions, accept reading variants and preserve prior dialogue',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'nihongo-dialogue-scenarios-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const db=join(dir,'dialogue.sqlite');assert.equal(listDialogueScenarios().length,9);
  const scenarios=[['cafe-permission','order','one-kana','socket','コンセントをつかってもいいですか'],['station-route','where','えきはどこですか','time','minutes-kana'],['introductions','hello','hello','name','みかです']];
  for(const [scenarioId,first,answer,second,last] of scenarios){
    const sessionId=`session-${scenarioId}`;
    const view=getDialogue(db,sessionId,scenarioId);assert.equal(view.state.step,first);
    assert.ok(view.dialogue.relatedLessons.length);assert.ok(view.dialogue.relatedLessons.every(item=>item.title && item.title!==item.id));
    const request={sessionId,scenarioId,clientId:`${scenarioId}-1`,step:first,choice:answer};
    assert.equal(submitDialogue(db,request).state.step,second);
    assert.equal(submitDialogue(db,request).replayed,true);
    assert.equal(submitDialogue(db,{sessionId,scenarioId,clientId:`${scenarioId}-2`,step:second,choice:last}).state.complete,true);
    assert.throws(()=>getDialogue(db,sessionId,'water-at-class'),{code:'STEP_CONFLICT'});
    assert.equal(getDialogue(db,sessionId,scenarioId).state.history.length,2);
  }
  assert.equal(getDialogue(db,'old-session').state.step,'greeting');
});

test('written dialogue remains on disputed or incorrect answers and hides keys',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'nihongo-dialogue-input-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const db=join(dir,'dialogue.sqlite'),scenarioId='station-route',sessionId='station';
  const step=getDialogue(db,sessionId,scenarioId).dialogue.steps[0];assert.equal(step.type,'input');assert.equal(step.accepted,undefined);assert.equal(step.errors,undefined);
  const ask=(clientId,choice)=>submitDialogue(db,{scenarioId,sessionId,clientId,step:'where',choice});
  let result=ask('unknown','駅はどちらですか');assert.equal(result.attempt.verdict,'disputed');assert.equal(result.attempt.correct,null);assert.equal(result.state.step,'where');
  result=ask('wrong','駅はいくらですか');assert.equal(result.attempt.verdict,'incorrect');assert.equal(result.state.step,'where');
  result=ask('right','駅はどこですか');assert.equal(result.attempt.verdict,'correct');assert.equal(result.attempt.reply,'あちらです。');assert.equal(result.state.step,'time');
  assert.equal(ask('unknown','駅はどちらですか').replayed,true);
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
  assert.equal((await (await fetch(base+'/scenarios')).json()).scenarios.length,9);
  const written=await (await fetch(base+'?sessionId=new&scenarioId=station-route')).json();assert.equal(written.dialogue.steps[0].accepted,undefined);
  const result=await post({sessionId:'new',scenarioId:'station-route',clientId:'written',step:'where',choice:'えきはどこですか'});assert.equal((await result.json()).attempt.verdict,'correct');
  assert.equal((await fetch(base+'?sessionId=new&scenarioId=water-at-class')).status,409);
});
test('three new conversations preserve progress and distinguish input variants, errors and disputed answers',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'nihongo-dialogue-new-'));t.after(()=>rm(dir,{recursive:true,force:true}));const db=join(dir,'dialogue.sqlite');
 const {getCurriculum}=await import('../server/curriculum.mjs');const lessonIds=new Set(getCurriculum().lessons.map(item=>item.id));
 const examples=[
  ['reschedule-appointment',[['change','予約を変更したくないです','よやくをへんこうしたいです'],['day','月曜日に変更してもいいですか','金曜日に変更してもいいですか'],['confirm','いいえお願いします','はい、お願いします']]],
  ['address-procedure',[['purpose','住所を変更したくないです','じゅうしょをへんこうしたいです'],['requirements','何が必要ではありませんか','何が必要ですか'],['form','この書類に書いてください','この書類に書いてもいいですか']]],
  ['route-to-museum',[['destination','博物館はいくらですか','はくぶつかんはどこですか'],['transport','バスで行きます','バスでいってもいいですか'],['thanks','すみません','ありがとうございます']]],
  ['meeting-time',[['time','三時に会います','さんじにあいましょう'],['place','図書館の後ろで会いましょう','としょかんのまえであいましょう'],['agree','いいえそうです','はい、そうです']]],
  ['wrong-drink',[['problem','これはお茶です','これはおちゃではありません'],['ordered','お茶を注文します','おちゃをちゅうもんしました'],['request','コーヒーをください','おちゃをください']]]
 ];
 for(const [scenarioId,steps] of examples){const sessionId=`session-${scenarioId}`;const initial=getDialogue(db,sessionId,scenarioId);assert.equal(initial.dialogue.version,'1');assert.ok(initial.dialogue.lessonIds.every(id=>lessonIds.has(id)));assert.equal(initial.dialogue.relatedLessons.length,initial.dialogue.lessonIds.length);assert.equal(initial.dialogue.steps.length,3);assert.ok(initial.dialogue.steps.every(x=>x.type==='input' && !('accepted' in x) && !('correctReply' in x)));
  for(const [index,[step,wrong,right]] of steps.entries()){
   const send=(suffix,choice)=>submitDialogue(db,{sessionId,scenarioId,step,clientId:`${scenarioId}-${index}-${suffix}`,choice});
   const disputed=send('disputed','別の表現');assert.equal(disputed.attempt.verdict,'disputed');assert.equal(disputed.state.step,step);
   const error=send('error',wrong);assert.equal(error.attempt.verdict,'incorrect');assert.ok(error.attempt.feedback);assert.equal(error.state.step,step);
   const correct=send('correct',right);assert.equal(correct.attempt.verdict,'correct');assert.ok(correct.attempt.reply);assert.equal(getDialogue(db,sessionId,scenarioId).state.step,steps[index+1]?.[0]??null);assert.equal(getDialogue(db,sessionId,scenarioId).state.complete,index===2);
  }
  assert.equal(getDialogue(db,sessionId,scenarioId).state.history.length,9);
 }
 assert.equal(getDialogue(db,'legacy').dialogue.version,'1');
});
