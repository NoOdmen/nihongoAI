import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { nextReview, revealReview, rateReview, prepareOfflineReview, getReviewSettings, saveReviewSettings, getReviewCounts } from '../server/reviews.mjs';

test('FSRS review persists, replay is idempotent and source stays separate', () => {
  const dir = mkdtempSync(join(tmpdir(),'nihongo-review-'));
  try {
    assert.deepEqual(nextReview(dir),{card:null,remaining:0,available:false});
    const data = {cards:[{id:'one',deck:'deck',front:'表',back:'оборот'}]};
    writeFileSync(join(dir,'anki-cards.json'),JSON.stringify(data));
    assert.deepEqual(nextReview(dir),{card:{id:'one',deck:'deck',front:'表'},remaining:1,available:true});
    assert.deepEqual(revealReview(dir,{id:'one'}),{back:'оборот'});
    const request = {id:'one',clientId:'first',rating:'good'};
    const result = rateReview(dir,request);
    assert.ok(Date.parse(result.dueAt) > Date.now());
    assert.deepEqual(rateReview(dir,request),result);
    assert.throws(() => rateReview(dir,{...request,rating:'again'}),{code:'ID_CONFLICT'});
    assert.throws(() => rateReview(dir,{...request,clientId:'second'}),RangeError);
    assert.deepEqual(nextReview(dir),{card:null,remaining:0,available:true});
    const db = new DatabaseSync(join(dir,'reviews.sqlite'),{readOnly:true});
    try {
      assert.equal(db.prepare('SELECT count(*) AS n FROM fsrs_log').get().n,1);
      const state = JSON.parse(db.prepare('SELECT state_json FROM fsrs_cards').get().state_json);
      assert.equal(state.reps,1);
      assert.ok(state.stability > 0);
    } finally {db.close();}
  } finally {rmSync(dir,{recursive:true,force:true});}
});

test('daily limit applies to new cards but not due cards', () => {
  const dir = mkdtempSync(join(tmpdir(),'nihongo-limit-'));
  try {
    const cards = Array.from({length:22}, (_, i) => ({id:`card-${String(i).padStart(2,'0')}`,deck:'test',front:'front',back:'back'}));
    writeFileSync(join(dir,'anki-cards.json'),JSON.stringify({cards}));
    assert.equal(nextReview(dir).remaining,20);
    for (let i=0;i<20;i++) rateReview(dir,{id:cards[i].id,clientId:`new-${i}`,rating:'good'});
    assert.deepEqual(nextReview(dir),{card:null,remaining:0,available:true,newLimitReached:true});
    assert.equal(nextReview(dir,cards[20].id).selection,'new_limit');assert.equal(nextReview(dir,cards[20].id).card,null);
    assert.throws(() => rateReview(dir,{id:cards[20].id,clientId:'excess',rating:'good'}),{code:'NEW_CARD_LIMIT'});
    const db = new DatabaseSync(join(dir,'reviews.sqlite'));
    try { db.prepare('UPDATE fsrs_cards SET due_at=? WHERE id=?').run('2000-01-01T00:00:00.000Z',cards[0].id); } finally {db.close();}
    assert.equal(nextReview(dir).card.id,cards[0].id);
    assert.equal(nextReview(dir).remaining,1);
    rateReview(dir,{id:cards[0].id,clientId:'due',rating:'good'});
    assert.equal(nextReview(dir).newLimitReached,true);
  } finally { rmSync(dir,{recursive:true,force:true}); }
});

test('offline review validates card and schedule versions atomically and replay is idempotent',()=>{
 const dir=mkdtempSync(join(tmpdir(),'nihongo-offline-review-'));
 try {
  const path=join(dir,'anki-cards.json'); const source={cards:[{id:'one',deck:'deck',front:'front',back:'back'}]};
  writeFileSync(path,JSON.stringify(source));
  const card=prepareOfflineReview(dir,'one');
  const request={id:'one',clientId:'offline-1',rating:'good',expectedCardVersion:card.version,expectedScheduleRevision:card.scheduleRevision};
  source.cards[0].back='changed'; writeFileSync(path,JSON.stringify(source));
  assert.throws(()=>rateReview(dir,request),{code:'REVIEW_VERSION_MISMATCH'});
  source.cards[0].back='back'; writeFileSync(path,JSON.stringify(source));
  const result=rateReview(dir,request); assert.deepEqual(rateReview(dir,request),result);
  const db=new DatabaseSync(join(dir,'reviews.sqlite')); try {assert.equal(db.prepare('SELECT count(*) AS n FROM fsrs_log').get().n,1);} finally {db.close();}
  assert.throws(()=>rateReview(dir,{...request,clientId:'offline-2'}),{code:'REVIEW_VERSION_MISMATCH'});
 } finally {rmSync(dir,{recursive:true,force:true});}
});

test('offline preparation and version conflict over HTTP do not change schedule',async t=>{
 const {createApp}=await import('../server/main.mjs'); const dir=mkdtempSync(join(tmpdir(),'nihongo-offline-http-'));
 const path=join(dir,'anki-cards.json'); const source={cards:[{id:'one',deck:'deck',front:'front',back:'back'}]}; writeFileSync(path,JSON.stringify(source));
 const server=createApp({dataRoot:dir}); await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{await new Promise(resolve=>server.close(resolve));rmSync(dir,{recursive:true,force:true});});
 const base=`http://127.0.0.1:${server.address().port}`, post=body=>({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 const response=await fetch(base+'/api/v1/reviews/offline-prepare',post({id:'one'})); assert.equal(response.status,200); const card=await response.json();
 source.cards[0].back='changed';writeFileSync(path,JSON.stringify(source));
 const request={id:'one',clientId:'stable',rating:'good',expectedCardVersion:card.version,expectedScheduleRevision:card.scheduleRevision};
 assert.equal((await fetch(base+'/api/v1/reviews/rate',post(request))).status,409);
 source.cards[0].back='back';writeFileSync(path,JSON.stringify(source));
 const result=await fetch(base+'/api/v1/reviews/rate',post(request));assert.equal(result.status,200);
 const again=await fetch(base+'/api/v1/reviews/rate',post(request));assert.deepEqual(await again.json(),await result.json());
});

test('settings persist, validate limits, preserve due cards and share policy with plan',()=>{
 const dir=mkdtempSync(join(tmpdir(),'nihongo-review-settings-'));
 try {
  const cards=Array.from({length:4},(_,i)=>({id:`c${i}`,deck:'test',front:'front',back:'back'}));writeFileSync(join(dir,'anki-cards.json'),JSON.stringify({cards}));
  assert.deepEqual(getReviewSettings(dir),{newCardLimit:20,desiredRetention:90});
  rateReview(dir,{id:'c0',clientId:'first',rating:'easy'});rateReview(dir,{id:'c1',clientId:'second',rating:'easy'});
  const db=new DatabaseSync(join(dir,'reviews.sqlite'));const before=db.prepare('SELECT * FROM fsrs_cards ORDER BY id').all();
  try {db.prepare("UPDATE fsrs_cards SET due_at='2000-01-01T00:00:00.000Z' WHERE id='c0'").run();} finally {db.close();}
  saveReviewSettings(dir,{newCardLimit:1,desiredRetention:95});
  assert.deepEqual(getReviewSettings(dir),{newCardLimit:1,desiredRetention:95});
  assert.deepEqual(getReviewCounts(dir),{available:true,due:1,newAvailable:0,status:'available'});
  assert.equal(nextReview(dir).card.id,'c0');assert.equal(nextReview(dir,'c2').selection,'new_limit');
  assert.throws(()=>rateReview(dir,{id:'c2',clientId:'blocked',rating:'good'}),{code:'NEW_CARD_LIMIT'});
  assert.throws(()=>prepareOfflineReview(dir,'c2'),{code:'NEW_CARD_LIMIT'});
  const check=new DatabaseSync(join(dir,'reviews.sqlite'),{readOnly:true});try {assert.equal(check.prepare("SELECT state_json FROM fsrs_cards WHERE id='c1'").get().state_json,before[1].state_json);assert.equal(check.prepare("SELECT due_at FROM fsrs_cards WHERE id='c1'").get().due_at,before[1].due_at);}finally{check.close();}
  saveReviewSettings(dir,{newCardLimit:0,desiredRetention:85});assert.equal(nextReview(dir).card.id,'c0');assert.equal(getReviewCounts(dir).newAvailable,0);
  rateReview(dir,{id:'c0',clientId:'due',rating:'easy'});assert.equal(nextReview(dir).newLimitReached,true);
  for(const settings of [{newCardLimit:-1,desiredRetention:90},{newCardLimit:201,desiredRetention:90},{newCardLimit:1.5,desiredRetention:90},{newCardLimit:1,desiredRetention:69},{newCardLimit:1,desiredRetention:98},{newCardLimit:1,desiredRetention:90.5},{newCardLimit:'1',desiredRetention:90},{newCardLimit:1,desiredRetention:90,extra:1}]) assert.throws(()=>saveReviewSettings(dir,settings),RangeError);
  assert.deepEqual(getReviewSettings(dir),{newCardLimit:0,desiredRetention:85});
 } finally {rmSync(dir,{recursive:true,force:true});}
});

test('configured retention changes later ratings but settings do not reschedule or alter replay',()=>{
 const dirs=[mkdtempSync(join(tmpdir(),'nihongo-retention-')),mkdtempSync(join(tmpdir(),'nihongo-retention-'))];
 try {
  const due=dirs.map((dir,i)=>{writeFileSync(join(dir,'anki-cards.json'),JSON.stringify({cards:[{id:'one',deck:'deck',front:'f',back:'b'}]}));saveReviewSettings(dir,{newCardLimit:20,desiredRetention:i?95:85});return rateReview(dir,{id:'one',clientId:'same',rating:'easy'}).dueAt;});
  assert.ok(Date.parse(due[0])>Date.parse(due[1]));
  saveReviewSettings(dirs[0],{newCardLimit:0,desiredRetention:97});assert.deepEqual(rateReview(dirs[0],{id:'one',clientId:'same',rating:'easy'}),{dueAt:due[0]});
  const db=new DatabaseSync(join(dirs[0],'reviews.sqlite'),{readOnly:true});try{assert.equal(db.prepare('SELECT due_at FROM fsrs_cards').get().due_at,due[0]);}finally{db.close();}
 } finally {for(const dir of dirs)rmSync(dir,{recursive:true,force:true});}
});

test('review settings HTTP rejects invalid requests and reopens saved values',async t=>{
 const {createApp}=await import('../server/main.mjs');const dir=mkdtempSync(join(tmpdir(),'nihongo-review-settings-http-'));const server=createApp({dataRoot:dir});await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(async()=>{await new Promise(r=>server.close(r));rmSync(dir,{recursive:true,force:true});});
 const base=`http://127.0.0.1:${server.address().port}`,post=body=>({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 assert.deepEqual(await (await fetch(base+'/api/v1/reviews/settings')).json(),{newCardLimit:20,desiredRetention:90});
 assert.equal((await fetch(base+'/api/v1/reviews/settings/save',post({newCardLimit:0,desiredRetention:95}))).status,200);
 assert.equal((await fetch(base+'/api/v1/reviews/settings/save',post({newCardLimit:201,desiredRetention:95}))).status,400);
 assert.deepEqual(await (await fetch(base+'/api/v1/reviews/settings')).json(),{newCardLimit:0,desiredRetention:95});
});

test('legacy review database without settings uses the original defaults',()=>{
 const dir=mkdtempSync(join(tmpdir(),'nihongo-review-legacy-'));
 try {
  writeFileSync(join(dir,'anki-cards.json'),JSON.stringify({cards:[{id:'one',deck:'deck',front:'f',back:'b'}]}));
  const db=new DatabaseSync(join(dir,'reviews.sqlite'));db.exec('CREATE TABLE fsrs_cards (id TEXT PRIMARY KEY,due_at TEXT NOT NULL,state_json TEXT NOT NULL); CREATE TABLE fsrs_log (client_id TEXT PRIMARY KEY,card_id TEXT NOT NULL,rating TEXT NOT NULL,due_at TEXT NOT NULL,log_json TEXT NOT NULL)');db.close();
  assert.deepEqual(getReviewSettings(dir),{newCardLimit:20,desiredRetention:90});assert.equal(getReviewCounts(dir).newAvailable,1);assert.equal(nextReview(dir).card.id,'one');
 } finally {rmSync(dir,{recursive:true,force:true});}
});

test('new-card limit follows local midnight for queue, offline preparation and ratings; replay survives next day',()=>{
 const previous=process.env.TZ;process.env.TZ='America/New_York';const dir=mkdtempSync(join(tmpdir(),'nihongo-review-midnight-'));
 try {
  const cards=Array.from({length:4},(_,i)=>({id:`c${i}`,deck:'d',front:'f',back:'b'}));writeFileSync(join(dir,'anki-cards.json'),JSON.stringify({cards}));
  saveReviewSettings(dir,{newCardLimit:1,desiredRetention:90});
  const before=new Date(2026,0,9,23,59,59),midnight=new Date(2026,0,10,0,0,0),later=new Date(2026,0,10,0,2),tomorrow=new Date(2026,0,11,0,0);
  const request={id:'c0',clientId:'before',rating:'again'},saved=rateReview(dir,request,before);
  assert.equal(nextReview(dir,'c1',before).selection,'new_limit');assert.throws(()=>prepareOfflineReview(dir,'c1',before),{code:'NEW_CARD_LIMIT'});
  assert.equal(nextReview(dir,'c1',midnight).selection,'ready');assert.ok(prepareOfflineReview(dir,'c1',midnight).version);
  rateReview(dir,{id:'c1',clientId:'midnight',rating:'good'},midnight);
  assert.equal(nextReview(dir,'c2',midnight).selection,'new_limit');assert.throws(()=>rateReview(dir,{id:'c2',clientId:'blocked',rating:'good'},midnight),{code:'NEW_CARD_LIMIT'});
  assert.equal(nextReview(dir,'c0',later).selection,'ready');assert.ok(prepareOfflineReview(dir,'c0',later).version);
  assert.deepEqual(rateReview(dir,request,tomorrow),saved);assert.equal(nextReview(dir,'c2',tomorrow).selection,'ready');
  rateReview(dir,{id:'c2',clientId:'next-day',rating:'good'},tomorrow);assert.equal(nextReview(dir,'c3',tomorrow).selection,'new_limit');
 } finally {rmSync(dir,{recursive:true,force:true});if(previous===undefined)delete process.env.TZ;else process.env.TZ=previous;}
});

test('DST days count local boundary and future entries correctly without mutating old database',()=>{
 const previous=process.env.TZ;process.env.TZ='America/New_York';
 try {for(const [month,day] of [[2,8],[10,1]]){
  const dir=mkdtempSync(join(tmpdir(),'nihongo-review-dst-'));
  try {
   const midnight=new Date(2026,month,day,0),next=new Date(2026,month,day+1,0),before=new Date(midnight.getTime()-1000),noon=new Date(2026,month,day,12),afterNoon=new Date(2026,month,day,13);
   assert.ok([23,25].includes((next-midnight)/3600000));
   writeFileSync(join(dir,'anki-cards.json'),JSON.stringify({cards:[{id:'fresh',deck:'d',front:'f',back:'b'}]}));
   const db=new DatabaseSync(join(dir,'reviews.sqlite'));try {
    db.exec('CREATE TABLE fsrs_cards(id TEXT PRIMARY KEY,due_at TEXT NOT NULL,state_json TEXT NOT NULL); CREATE TABLE fsrs_log(client_id TEXT PRIMARY KEY,card_id TEXT NOT NULL,rating TEXT NOT NULL,due_at TEXT NOT NULL,log_json TEXT NOT NULL)');
    const add=(id,date)=>db.prepare('INSERT INTO fsrs_log VALUES(?,?,?,?,?)').run(id,id,'good','2000-01-01T00:00:00Z',JSON.stringify({scheduleStatus:'new',reviewTime:date.toISOString()}));
    add('before',before);add('start',midnight);add('future',afterNoon);add('next',next);
   }finally{db.close();}
   const snapshot=new DatabaseSync(join(dir,'reviews.sqlite'),{readOnly:true});let schema;try{schema=snapshot.prepare("SELECT sql FROM sqlite_master WHERE type='table' ORDER BY name").all();}finally{snapshot.close();}
   assert.equal(getReviewCounts(dir,before).newAvailable,1);assert.equal(getReviewCounts(dir,midnight).newAvailable,1);
   const unchanged=new DatabaseSync(join(dir,'reviews.sqlite'),{readOnly:true});try{assert.deepEqual(unchanged.prepare("SELECT sql FROM sqlite_master WHERE type='table' ORDER BY name").all(),schema);assert.equal(unchanged.prepare('SELECT count(*) AS n FROM fsrs_log').get().n,4);}finally{unchanged.close();}
   saveReviewSettings(dir,{newCardLimit:1,desiredRetention:90});assert.equal(nextReview(dir,'fresh',noon).selection,'new_limit');assert.throws(()=>prepareOfflineReview(dir,'fresh',noon),{code:'NEW_CARD_LIMIT'});
   const read=new DatabaseSync(join(dir,'reviews.sqlite'),{readOnly:true});try{assert.equal(read.prepare('SELECT count(*) AS n FROM fsrs_log').get().n,4);assert.equal(schema.length,2);}finally{read.close();}
  }finally{rmSync(dir,{recursive:true,force:true});}
 }}finally{if(previous===undefined)delete process.env.TZ;else process.env.TZ=previous;}
});

test('future entries do not consume new-card allowance before their timestamp',()=>{
 const dir=mkdtempSync(join(tmpdir(),'nihongo-review-future-'));
 try {
  writeFileSync(join(dir,'anki-cards.json'),JSON.stringify({cards:[{id:'fresh',deck:'d',front:'f',back:'b'}]}));saveReviewSettings(dir,{newCardLimit:1,desiredRetention:90});
  const now=new Date(2026,0,10,12),future=new Date(2026,0,10,13),db=new DatabaseSync(join(dir,'reviews.sqlite'));
  try{db.prepare('INSERT INTO fsrs_log VALUES(?,?,?,?,?)').run('future','future-card','good','2000-01-01T00:00:00Z',JSON.stringify({scheduleStatus:'new',reviewTime:future.toISOString()}));}finally{db.close();}
  assert.equal(getReviewCounts(dir,now).newAvailable,1);assert.equal(nextReview(dir,'fresh',now).selection,'ready');assert.ok(prepareOfflineReview(dir,'fresh',now).version);
  rateReview(dir,{id:'fresh',clientId:'actual',rating:'good'},now);assert.equal(getReviewCounts(dir,now).newAvailable,0);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
