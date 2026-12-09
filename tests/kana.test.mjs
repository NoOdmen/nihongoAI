import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../server/main.mjs';
import { getKana,submitKana } from '../server/kana.mjs';

test('basic kana tables, exact readings, persistent attempts and retry safety',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'nihongo-kana-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const db=join(dir,'kana.sqlite');const lesson=getKana(db).lesson;
  assert.deepEqual(lesson.drills.map(d=>d.table.length),[46,46]);
  assert.deepEqual(lesson.drills.map(d=>d.table.slice(0,5).map(x=>x.character).join('')),['あいうえお','アイウエオ']);
  assert.deepEqual(lesson.drills.map(d=>d.table.slice(0,5).map(x=>x.reading).join('')),['aiueo','aiueo']);
  assert.deepEqual(lesson.drills.map(d=>d.table.find(x=>x.character==='し'||x.character==='シ').reading),['shi','shi']);
  for(const drill of lesson.drills) for(const [index,row] of drill.table.entries()) {
    const result=submitKana(db,{clientId:`${drill.id}-${index}`,script:drill.id,character:row.character,answer:row.reading});
    assert.equal(result.attempt.correct,true);
  }
  const wrong={clientId:'wrong',script:'hiragana',character:'あ',answer:'i'};
  assert.equal(submitKana(db,wrong).attempt.correct,false);
  assert.match(submitKana(db,wrong).attempt.feedback,/あ.*a/);
  assert.equal(submitKana(db,wrong).replayed,true);
  assert.equal(getKana(db).state.attempts.length,93);
  assert.throws(()=>submitKana(db,{...wrong,answer:'a'}),{code:'ID_CONFLICT'});
  assert.throws(()=>submitKana(db,{...wrong,clientId:'other',character:'ア'}),RangeError);
  assert.throws(()=>submitKana(db,{...wrong,clientId:'other',script:'constructor'}),RangeError);
});

test('previous version attempts remain visible',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'nihongo-kana-legacy-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const path=join(dir,'kana.sqlite');getKana(path);
  const db=new DatabaseSync(path);db.prepare('INSERT INTO kana_attempts VALUES(?,?,?,?,?,?,?,?)').run('legacy','1','hiragana','あ','a',1,'Верно','2026-01-01');db.close();
  assert.equal(getKana(path).state.attempts[0].version,'1');
  const result=submitKana(path,{clientId:'new',script:'katakana',character:'シ',answer:'shi'});
  assert.equal(result.attempt.version,'3');assert.equal(result.state.attempts.length,2);
});
test('HTTP kana route validates input and replays IDs',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'nihongo-kana-http-'));const server=createApp({dataRoot:dir});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));await rm(dir,{recursive:true,force:true});});
  const base=`http://127.0.0.1:${server.address().port}/api/v1/kana`;
  assert.equal((await (await fetch(base)).json()).lesson.drills[0].table.length,46);
  const body={clientId:'http',script:'hiragana',character:'あ',answer:'a'};
  const post=data=>fetch(base+'/attempt',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
  assert.equal((await (await post(body)).json()).attempt.correct,true);
  assert.equal((await (await post(body)).json()).replayed,true);
  assert.equal((await post({...body,answer:'i'})).status,409);
  assert.equal((await fetch(base,{headers:{Origin:'https://example.com'}})).status,403);
});

test('voiced, semi-voiced, and yoon forms grade deterministically',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'nihongo-kana-more-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const db=join(dir,'kana.sqlite');const drills=getKana(db).lesson.drills;
  for(const d of drills){assert.equal(d.groups.voiced.length,25);assert.equal(d.groups.yoon.length,33);}
  for(const [index,script,character,answer] of [[1,'hiragana','が','ga'],[2,'katakana','パ','pa'],[3,'hiragana','しゃ','sha'],[4,'katakana','チュ','chu'],[5,'hiragana','じゃ','ja'],[6,'katakana','ピョ','pyo']]) {
    assert.equal(submitKana(db,{clientId:`v${index}`,script,character,answer}).attempt.correct,true);
  }
  assert.equal(submitKana(db,{clientId:'bad',script:'hiragana',character:'じゃ',answer:'sha'}).attempt.correct,false);
  assert.throws(()=>submitKana(db,{clientId:'unknown',script:'hiragana',character:'ぢゃ',answer:'ja'}),RangeError);
});
