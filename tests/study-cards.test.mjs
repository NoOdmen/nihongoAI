import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { addStudyCard, addContextStudyCard, listStudyCards } from '../server/study-cards.mjs';
import { nextReview, prepareOfflineReview, rateReview } from '../server/reviews.mjs';
import { createApp } from '../server/main.mjs';

test('explicit dictionary addition deduplicates and preserves scheduling state', () => {
  const dir = mkdtempSync(join(tmpdir(),'nihongo-study-cards-'));
  try {
    assert.deepEqual(listStudyCards(dir),[]);
    const first = addStudyCard(dir,{wordId:'neko'});
    assert.equal(first.added,true);
    assert.deepEqual(first.card,{id:'authored:dictionary:neko:jp-ru',deck:'Авторский словарь',front:'猫',back:'ねこ — кошка'});
    const db = new DatabaseSync(join(dir,'reviews.sqlite'));
    db.exec('CREATE TABLE fsrs_cards (id TEXT PRIMARY KEY, due_at TEXT NOT NULL, state_json TEXT NOT NULL)');
    db.prepare('INSERT INTO fsrs_cards VALUES (?,?,?)').run(first.card.id,'2030-01-01','{"reps":3}');
    db.close();
    assert.deepEqual(addStudyCard(dir,{wordId:'neko'}),{card:first.card,added:false});
    assert.deepEqual(listStudyCards(dir),[first.card]);
    const reopened = new DatabaseSync(join(dir,'reviews.sqlite'),{readOnly:true});
    try {assert.equal(reopened.prepare('SELECT state_json FROM fsrs_cards WHERE id=?').get(first.card.id).state_json,'{"reps":3}');}
    finally {reopened.close();}
    assert.throws(() => addStudyCard(dir,{wordId:'invalid'}),RangeError);
    assert.throws(() => addStudyCard(dir,{wordId:'neko',front:'private answer'}),RangeError);
  } finally {rmSync(dir,{recursive:true,force:true});}
});

test('legacy Anki database without study table rates successfully and merges authored cards', () => {
  const dir = mkdtempSync(join(tmpdir(),'nihongo-study-legacy-'));
  try {
    const anki = {id:'anki:1',deck:'Anki',front:'front',back:'back'};
    writeFileSync(join(dir,'anki-cards.json'),JSON.stringify({cards:[anki]}));
    const db = new DatabaseSync(join(dir,'reviews.sqlite'));
    db.exec('CREATE TABLE fsrs_cards (id TEXT PRIMARY KEY, due_at TEXT NOT NULL, state_json TEXT NOT NULL); CREATE TABLE fsrs_log (client_id TEXT PRIMARY KEY, card_id TEXT NOT NULL, rating TEXT NOT NULL, due_at TEXT NOT NULL, log_json TEXT NOT NULL)'); db.close();
    assert.ok(rateReview(dir,{id:anki.id,clientId:'legacy',rating:'good'}).dueAt);
    const added = addStudyCard(dir,{wordId:'hon'});
    assert.equal(nextReview(dir).card.id,added.card.id);
    writeFileSync(join(dir,'anki-cards.json'),'null');
    assert.throws(() => nextReview(dir),/Invalid card data/);
  } finally {rmSync(dir,{recursive:true,force:true});}
});

test('HTTP addition enters queue and offline version guard preserves schedule', async () => {
  const dir = mkdtempSync(join(tmpdir(),'nihongo-study-http-'));
  const app = createApp({dataRoot:dir});
  await new Promise(resolve => app.listen(0,'127.0.0.1',resolve));
  try {
    assert.equal(nextReview(dir).available,false);
    const url=`http://127.0.0.1:${app.address().port}/api/v1/dictionary/review-card`;
    const add=() => fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({wordId:'neko'})});
    const first=await (await add()).json(); assert.equal(first.added,true);
    assert.equal((await (await add()).json()).added,false);
    assert.equal(nextReview(dir).card.id,first.card.id);
    const offline = prepareOfflineReview(dir,first.card.id);
    const request = {id:first.card.id,clientId:'rating',rating:'good',expectedCardVersion:offline.version,expectedScheduleRevision:offline.scheduleRevision};
    const rated = rateReview(dir,request);
    assert.deepEqual(rateReview(dir,request),rated);
    assert.equal(addStudyCard(dir,{wordId:'neko'}).added,false);
    assert.equal(nextReview(dir).card,null);
    writeFileSync(join(dir,'anki-cards.json'),JSON.stringify({cards:[first.card]}));
    assert.throws(() => nextReview(dir),/collision/);
  } finally {await new Promise(resolve => app.close(resolve)); rmSync(dir,{recursive:true,force:true});}
});

test('authored directions have independent identities, scheduling and offline revisions',()=>{
 const dir=mkdtempSync(join(tmpdir(),'nihongo-directions-'));
 try {
  const forward=addStudyCard(dir,{wordId:'neko'}), reverse=addStudyCard(dir,{wordId:'neko',direction:'ru-jp'});
  assert.equal(forward.card.id,'authored:dictionary:neko:jp-ru');
  assert.deepEqual(reverse.card,{id:'authored:dictionary:neko:ru-jp',deck:'Авторский словарь (русский → японский)',front:'кошка',back:'猫 — ねこ'});
  assert.equal(addStudyCard(dir,{wordId:'neko',direction:'jp-ru'}).added,false);assert.equal(addStudyCard(dir,{wordId:'neko',direction:'ru-jp'}).added,false);
  assert.throws(()=>addStudyCard(dir,{wordId:'neko',direction:'both'}),RangeError);
  const firstPack=prepareOfflineReview(dir,forward.card.id),secondPack=prepareOfflineReview(dir,reverse.card.id);
  assert.notEqual(firstPack.version,secondPack.version);assert.equal(secondPack.front,'кошка');assert.equal(secondPack.back,'猫 — ねこ');
  rateReview(dir,{id:forward.card.id,clientId:'forward',rating:'good'});
  let db=new DatabaseSync(join(dir,'reviews.sqlite'),{readOnly:true});try{assert.equal(db.prepare('SELECT count(*) AS n FROM fsrs_cards').get().n,1);assert.equal(db.prepare('SELECT id FROM fsrs_cards').get().id,forward.card.id);}finally{db.close();}
  assert.equal(nextReview(dir).card.id,reverse.card.id);
  const reverseRequest={id:reverse.card.id,clientId:'reverse',rating:'again',expectedCardVersion:secondPack.version,expectedScheduleRevision:secondPack.scheduleRevision};
  const saved=rateReview(dir,reverseRequest);assert.deepEqual(rateReview(dir,reverseRequest),saved);
  db=new DatabaseSync(join(dir,'reviews.sqlite'),{readOnly:true});try{assert.equal(db.prepare('SELECT count(*) AS n FROM fsrs_cards').get().n,2);assert.equal(db.prepare('SELECT count(*) AS n FROM fsrs_log').get().n,2);}finally{db.close();}
 } finally {rmSync(dir,{recursive:true,force:true});}
});
test('HTTP accepts explicit reverse direction without altering default direction',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'nihongo-direction-http-'));const app=createApp({dataRoot:dir});await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{await new Promise(resolve=>app.close(resolve));rmSync(dir,{recursive:true,force:true});});
 const url=`http://127.0.0.1:${app.address().port}/api/v1/dictionary/review-card`;
 const add=body=>fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 assert.equal((await (await add({wordId:'hon'})).json()).card.id,'authored:dictionary:hon:jp-ru');
 assert.equal((await (await add({wordId:'hon',direction:'ru-jp'})).json()).card.id,'authored:dictionary:hon:ru-jp');
 assert.equal((await add({wordId:'hon',direction:'invalid'})).status,400);
});


test('selected context creates one deduplicated review card with an opaque ID',()=>{
 const dir=mkdtempSync(join(tmpdir(),'nihongo-context-card-'));
 try {
  const input={wordId:'hon',context:'本を読みます。'}, first=addContextStudyCard(dir,input);
  assert.equal(first.added,true);assert.match(first.card.id,/^authored:context:[a-f0-9]{64}$/);assert.doesNotMatch(first.card.id,/本|読みます/);
  assert.equal(first.card.front,'本\n本を読みます。');assert.equal(first.card.back,'ほん — книга');
  assert.deepEqual(addContextStudyCard(dir,input),{card:first.card,added:false});
  assert.notEqual(addContextStudyCard(dir,{...input,context:'本です。'}).card.id,first.card.id);
  assert.throws(()=>addContextStudyCard(dir,{wordId:'hon',context:'日本語'}),RangeError);
  assert.throws(()=>addContextStudyCard(dir,{wordId:'argument-riyou',context:'利用します。'}),RangeError);
  assert.throws(()=>addContextStudyCard(dir,{...input,context:'本'.repeat(501)}),RangeError);
  assert.throws(()=>addContextStudyCard(dir,{...input,file:'private'}),RangeError);
  const offline=prepareOfflineReview(dir,first.card.id);assert.equal(offline.front,first.card.front);assert.equal(offline.back,first.card.back);
  const request={id:first.card.id,clientId:'context-rating',rating:'good',expectedCardVersion:offline.version,expectedScheduleRevision:offline.scheduleRevision};
  assert.deepEqual(rateReview(dir,request),rateReview(dir,request));assert.equal(addContextStudyCard(dir,input).added,false);
 } finally {rmSync(dir,{recursive:true,force:true});}
});

test('context card HTTP validates selected context and adds it to reviews',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'nihongo-context-http-')),app=createApp({dataRoot:dir});await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{await new Promise(resolve=>app.close(resolve));rmSync(dir,{recursive:true,force:true});});
 const url=`http://127.0.0.1:${app.address().port}/api/v1/reading/context-card`;
 const post=body=>fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 assert.equal((await post({wordId:'hon',context:'日本語'})).status,400);
 const first=await (await post({wordId:'hon',context:'本を読みます。'})).json();assert.equal(first.added,true);
 assert.equal((await (await post({wordId:'hon',context:'本を読みます。'})).json()).added,false);assert.equal(nextReview(dir).card.id,first.card.id);
});
