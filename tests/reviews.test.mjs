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
