import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewDirection,offlineAnswerDisclosure } from '../web/review.js';
test('direction is labeled only for known dictionary card IDs',()=>{
  assert.equal(reviewDirection('authored:dictionary:hon:jp-ru'),'Японский → русский');
  assert.equal(reviewDirection('authored:dictionary:hon:ru-jp'),'Русский → японский');
  for(const id of ['12345','authored:dictionary:hon','authored:dictionary:hon:ru-jp:extra','other:hon:ru-jp']) assert.equal(reviewDirection(id),null);
});
test('offline answer text is absent from DOM until the learner opens disclosure',()=>{
  class Node {constructor(){this.children=[];this.handlers={};this.textContent='';this.open=false;}append(...items){this.children.push(...items);}addEventListener(key,fn){this.handlers[key]=fn;}}
  const document={createElement:()=>new Node()};
  const details=offlineAnswerDisclosure(document,'猫（ねこ）');
  assert.equal(details.children[1].textContent,'');
  details.open=true;details.handlers.toggle();assert.equal(details.children[1].textContent,'猫（ねこ）');
});
import { mkdtemp,rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createApp } from '../server/main.mjs';
test('authored RU→JP queue withholds kanji and reading until reveal',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'nihongo-review-direction-'));
  const server=createApp({dataRoot:dir});await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
  t.after(async()=>{await new Promise(ok=>server.close(ok));await rm(dir,{recursive:true,force:true});});
  const base=`http://127.0.0.1:${server.address().port}/api/v1`;
  const post=(path,body)=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  assert.equal((await post('/dictionary/review-card',{wordId:'neko',direction:'ru-jp'})).status,200);
  const queue=await (await fetch(base+'/reviews')).json();assert.equal(queue.card.front,'кошка');
  assert.equal(reviewDirection(queue.card.id),'Русский → японский');assert.doesNotMatch(JSON.stringify(queue),/猫|ねこ|"back"/);
  const reveal=await (await post('/reviews/reveal',{id:queue.card.id})).json();assert.match(reveal.back,/猫/);assert.match(reveal.back,/ねこ/);
});
