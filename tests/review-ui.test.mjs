import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewDirection,offlineAnswerDisclosure,visibleOfflineCards } from '../web/review.js';
test('direction is labeled only for known dictionary and context card IDs',()=>{
  assert.equal(reviewDirection('authored:dictionary:hon:jp-ru'),'Японский → русский');
  assert.equal(reviewDirection('authored:dictionary:hon:ru-jp'),'Русский → японский');
  assert.equal(reviewDirection(`authored:context:${'a1'.repeat(32)}`),'Японский → русский');
  for(const id of [`authored:context:${'a'.repeat(63)}`,`authored:context:${'a'.repeat(65)}`,`authored:context:${'A'.repeat(64)}`,`authored:context:${'g'.repeat(64)}`,`authored:context:${'a'.repeat(64)}:extra`,'12345','authored:dictionary:hon','authored:dictionary:hon:ru-jp:extra','other:hon:ru-jp']) assert.equal(reviewDirection(id),null);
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

test('specific direction opens exactly its card and respects its schedule',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'nihongo-target-review-'));const server=createApp({dataRoot:dir});await new Promise(ok=>server.listen(0,'127.0.0.1',ok));t.after(async()=>{await new Promise(ok=>server.close(ok));await rm(dir,{recursive:true,force:true});});
 const base=`http://127.0.0.1:${server.address().port}/api/v1`;const post=(path,body)=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 const a=await (await post('/dictionary/review-card',{wordId:'neko',direction:'jp-ru'})).json();const b=await (await post('/dictionary/review-card',{wordId:'neko',direction:'ru-jp'})).json();
 for(const [item,front] of [[a,'猫'],[b,'кошка']]){const value=await (await fetch(`${base}/reviews?card=${encodeURIComponent(item.card.id)}`)).json();assert.equal(value.selection,'ready');assert.equal(value.card.id,item.card.id);assert.equal(value.card.front,front);assert.doesNotMatch(JSON.stringify(value),/"back"/);const reveal=await (await post('/reviews/reveal',{id:item.card.id})).json();assert.ok(reveal.back);}
 await post('/reviews/rate',{id:b.card.id,rating:'good',clientId:'selected-one'});const unavailable=await (await fetch(`${base}/reviews?card=${encodeURIComponent(b.card.id)}`)).json();assert.equal(unavailable.selection,'not_due');assert.equal(unavailable.card,null);
 assert.equal((await (await fetch(`${base}/reviews?card=unknown`)).json()).selection,'missing');assert.equal((await fetch(`${base}/reviews?card=x&card=y`)).status,400);
 assert.equal((await (await post('/dictionary/review-card',{wordId:'neko',direction:'ru-jp'})).json()).added,false);assert.equal((await (await fetch(`${base}/reviews?card=${encodeURIComponent(b.card.id)}`)).json()).selection,'not_due');
});


test('specific reverse card hides all other saved fronts until leaving selection',()=>{
 const cards=[{id:'authored:dictionary:neko:jp-ru',front:'猫'},{id:'authored:dictionary:neko:ru-jp',front:'кошка'}];
 const visible=visibleOfflineCards(cards,'authored:dictionary:neko:ru-jp');assert.deepEqual(visible,[cards[1]]);assert.doesNotMatch(JSON.stringify(visible),/猫/);
 assert.deepEqual(visibleOfflineCards(cards,null),cards);assert.deepEqual(visibleOfflineCards(cards,'missing'),[]);
});

test('offline review status is built once without an invented send failure',async()=>{
 const {offlineReviewStatus}=await import('../web/review.js');const message=offlineReviewStatus('',0,0,false);
 assert.match(message,/Сохранено карточек: 0/);assert.equal((message.match(/блокировку между вкладками/g)||[]).length,1);assert.doesNotMatch(message,/Не удалось отправить/);
 assert.doesNotMatch(offlineReviewStatus('',0,0,true),/блокировку/);
});

test('settings refresh restores draft and revealed answer only for the same card',async()=>{
 const {restoreReviewDraft}=await import('../web/review.js');
 const nodes={'#review-local-answer':{value:''},'#review-back':{textContent:''},'#review-answer':{hidden:true},'#review-reveal':{hidden:false}};
 const document={querySelector:key=>nodes[key]},snapshot={id:'a',draft:'мой ответ',revealed:true,back:'ответ карточки'};
 restoreReviewDraft(document,snapshot,'b');assert.equal(nodes['#review-local-answer'].value,'');assert.equal(nodes['#review-back'].textContent,'');assert.equal(nodes['#review-answer'].hidden,true);
 restoreReviewDraft(document,snapshot,'a');assert.equal(nodes['#review-local-answer'].value,'мой ответ');assert.equal(nodes['#review-back'].textContent,'ответ карточки');assert.equal(nodes['#review-answer'].hidden,false);assert.equal(nodes['#review-reveal'].hidden,true);
 nodes['#review-back'].textContent='';nodes['#review-answer'].hidden=true;nodes['#review-reveal'].hidden=false;
 restoreReviewDraft(document,{...snapshot,revealed:false},'a');assert.equal(nodes['#review-local-answer'].value,'мой ответ');assert.equal(nodes['#review-back'].textContent,'');assert.equal(nodes['#review-answer'].hidden,true);
});
