import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { searchDictionary, getDictionaryFavorites, setDictionaryFavorite } from '../server/dictionary.mjs';
import { createApp } from '../server/main.mjs';

test('dictionary searches Japanese, kana and Russian with sourced examples', () => {
  assert.equal(searchDictionary().total,15);
  assert.equal(searchDictionary('こうえん').entries[0].id,'kouen');
  assert.equal(searchDictionary('猫').entries[0].id,'neko');
  assert.equal(searchDictionary('ねこ').entries[0].id,'neko');
  assert.equal(searchDictionary('КОШКА').entries[0].id,'neko');
  assert.equal(searchDictionary('unknown').total,0);
  for (const word of searchDictionary().entries) {
    assert.ok(word.examples.length && word.sources.length && word.lessonIds.length);
    assert.ok(word.reading && word.meaning && word.partOfSpeech);
    assert.ok(word.examples.every(item => item.japanese && item.reading && item.translation));
    assert.ok(!('level' in word));
  }
  assert.throws(() => searchDictionary('x'.repeat(201)),RangeError);
});

test('dictionary HTTP search and favorite survive subsequent reads', async () => {
  const dir = mkdtempSync(join(tmpdir(),'nihongo-dictionary-http-'));
  const app = createApp({dataRoot:dir});
  await new Promise(resolve => app.listen(0,'127.0.0.1',resolve));
  try {
    const url = `http://127.0.0.1:${app.address().port}/api/v1/dictionary`;
    const response = await fetch(`${url}?q=${encodeURIComponent('ねこ')}`);
    assert.equal((await response.json()).entries[0].id,'neko');
    assert.equal((await fetch(`${url}?q=a&q=b`)).status,400);
    const favorite = await fetch(`${url}/favorite`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:'neko',favorite:true})});
    assert.equal(favorite.status,200);
    assert.deepEqual(await (await fetch(`${url}/favorites`)).json(),{ids:['neko']});
  } finally {await new Promise(resolve => app.close(resolve)); rmSync(dir,{recursive:true,force:true});}
});

test('favorites persist across connections and changes are idempotent', () => {
  const dir = mkdtempSync(join(tmpdir(),'nihongo-dictionary-'));
  const db = join(dir,'dictionary.sqlite');
  try {
    assert.deepEqual(getDictionaryFavorites(db),{ids:[]});
    assert.deepEqual(setDictionaryFavorite(db,{id:'neko',favorite:true}),{ids:['neko']});
    assert.deepEqual(setDictionaryFavorite(db,{id:'neko',favorite:true}),{ids:['neko']});
    assert.deepEqual(getDictionaryFavorites(db),{ids:['neko']});
    assert.throws(() => setDictionaryFavorite(db,{id:'unknown',favorite:true}),RangeError);
    assert.deepEqual(setDictionaryFavorite(db,{id:'neko',favorite:false}),{ids:[]});
  } finally {rmSync(dir,{recursive:true,force:true});}
});
