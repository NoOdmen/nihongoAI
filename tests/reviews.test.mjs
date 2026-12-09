import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { nextReview, revealReview, rateReview } from '../server/reviews.mjs';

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
    assert.throws(() => rateReview(dir,{id:cards[20].id,clientId:'excess',rating:'good'}),{code:'NEW_CARD_LIMIT'});
    const db = new DatabaseSync(join(dir,'reviews.sqlite'));
    try { db.prepare('UPDATE fsrs_cards SET due_at=? WHERE id=?').run('2000-01-01T00:00:00.000Z',cards[0].id); } finally {db.close();}
    assert.equal(nextReview(dir).card.id,cards[0].id);
    assert.equal(nextReview(dir).remaining,1);
    rateReview(dir,{id:cards[0].id,clientId:'due',rating:'good'});
    assert.equal(nextReview(dir).newLimitReached,true);
  } finally { rmSync(dir,{recursive:true,force:true}); }
});
