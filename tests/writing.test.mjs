import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { getWriting, getWritingState, submitWriting } from '../server/writing.mjs';
import { createApp } from '../server/main.mjs';

test('writing accepts explicit kana and kanji, detects known errors and disputes other answers', () => {
  const dir = mkdtempSync(join(tmpdir(),'nihongo-writing-'));
  const db = join(dir,'writing.sqlite');
  try {
    const writing = getWriting();
    assert.equal(writing.tasks.length,3);
    assert.ok(writing.tasks.every(item => item.constraints && !('accepted' in item)));
    const samples = [
      ['a','eat-polite','たべます。','correct'],['b','eat-polite','食べる','incorrect'],
      ['c','drink-water',' 水 を のみます！','correct'],['d','drink-water','水飲みます','incorrect'],
      ['e','wake-seven','しちじに起きます。','correct'],['f','wake-seven','七時起きます','incorrect'],
      ['g','wake-seven','七時には起きます','disputed']
    ];
    for (const [clientId,taskId,answer,verdict] of samples) assert.equal(submitWriting(db,{clientId,taskId,answer}).verdict,verdict);
    assert.equal(submitWriting(db,{clientId:'g',taskId:'wake-seven',answer:'七時には起きます'}).replayed,true);
    assert.throws(() => submitWriting(db,{clientId:'g',taskId:'wake-seven',answer:'七時に起きます'}),{code:'ID_CONFLICT'});
    assert.throws(() => submitWriting(db,{clientId:'x',taskId:'missing',answer:'test'}),RangeError);
    assert.equal(getWritingState(db).attempts.length,7);
    assert.equal(submitWriting(db,{clientId:'question',taskId:'eat-polite',answer:'食べます？'}).verdict,'disputed');
    assert.equal(submitWriting(db,{clientId:'alternate',taskId:'wake-seven',answer:'ななじにおきます。'}).verdict,'disputed');
    assert.ok(getWritingState(db).attempts.every(item => item.version === '1'));
  } finally {rmSync(dir,{recursive:true,force:true});}
});

test('HTTP writing persists versioned results and validates requests', async () => {
  const dir=mkdtempSync(join(tmpdir(),'nihongo-writing-http-')); const app=createApp({dataRoot:dir});
  await new Promise(resolve => app.listen(0,'127.0.0.1',resolve));
  try {
    const url=`http://127.0.0.1:${app.address().port}/api/v1/writing`;
    assert.equal((await (await fetch(url)).json()).writing.tasks.length,3);
    const payload={clientId:'http',taskId:'drink-water',answer:'水を飲みます。'};
    const send=() => fetch(`${url}/attempt`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
    assert.equal((await (await send()).json()).attempt.verdict,'correct');
    assert.equal((await (await send()).json()).attempt.replayed,true);
    assert.equal((await (await fetch(url)).json()).state.attempts.length,1);
  } finally {await new Promise(resolve => app.close(resolve)); rmSync(dir,{recursive:true,force:true});}
});
