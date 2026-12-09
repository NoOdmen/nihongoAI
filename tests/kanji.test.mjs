import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { getKanji,submitKanji } from '../server/kanji.mjs';

test('word-specific kanji readings, errors, persistence and idempotence',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'nihongo-kanji-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const db=join(dir,'kanji.sqlite'),lesson=getKanji(db).lesson;
  assert.deepEqual(lesson.questions.map(q=>q.word),['本','猫','水','私','上','下','机','紙']);
  assert.match(lesson.description,/другие чтения/);
  assert.deepEqual(lesson.questions[0].options,['ほん','ねこ','みず','わたし']);
  assert.deepEqual(lesson.questions[4].options,['うえ','した','つくえ','かみ']);
  for(const [index,wordId,answer] of [[1,'hon','ほん'],[2,'neko','ねこ'],[3,'mizu','みず'],[4,'watashi','わたし'],[5,'ue','うえ'],[6,'shita','した'],[7,'tsukue','つくえ'],[8,'kami','かみ']]){
    const result=submitKanji(db,{clientId:`test-${index}`,wordId,answer});assert.equal(result.attempt.correct,true);
  }
  const wrong={clientId:'wrong',wordId:'hon',answer:'みず'};
  assert.equal(submitKanji(db,wrong).attempt.correct,false);assert.equal(submitKanji(db,wrong).replayed,true);
  assert.throws(()=>submitKanji(db,{...wrong,answer:'ほん'}),{code:'ID_CONFLICT'});
  assert.throws(()=>submitKanji(db,{...wrong,clientId:'other',answer:'くん'}),RangeError);
  assert.equal(getKanji(db).state.attempts.length,9);
});
import { createApp } from '../server/main.mjs';
test('kanji route validates choices and safely replays attempts',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'nihongo-kanji-http-'));const server=createApp({dataRoot:dir});await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
  t.after(async()=>{await new Promise(ok=>server.close(ok));await rm(dir,{recursive:true,force:true});});
  const base=`http://127.0.0.1:${server.address().port}/api/v1/kanji`;
  assert.equal((await (await fetch(base)).json()).lesson.questions.length,8);
  const item={clientId:'test',wordId:'hon',answer:'ほん'};
  const post=body=>fetch(base+'/attempt',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  assert.equal((await (await post(item)).json()).attempt.correct,true);
  assert.equal((await (await post(item)).json()).replayed,true);
  assert.equal((await post({...item,answer:'みず'})).status,409);
  assert.equal((await post({...item,clientId:'other',answer:'invalid'})).status,400);
  assert.equal((await fetch(base,{headers:{Origin:'https://example.com'}})).status,403);
});
