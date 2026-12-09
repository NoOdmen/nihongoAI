import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { searchDictionary, getDictionaryFavorites, setDictionaryFavorite } from '../server/dictionary.mjs';
import { createApp } from '../server/main.mjs';
import { getCurriculum } from '../server/curriculum.mjs';
import { inflectedForms } from '../server/dictionary-inflections.mjs';

test('explicit conjugation search identifies forms without inventing classes',()=>{
 for(const [query,id] of [['食べる','tabemasu'],['たべなかった','tabemasu'],['飲んで','nomimasu'],['よみました','yomimasu'],['行って','ikimasu'],['いった','ikimasu'],['書いて','kakimasu'],['泳いだ','oyogu'],['買わない','kaimasu'],['休まない','yasumu'],['高くなかった','takai'],['さむい','samuku']]) {
  const word=searchDictionary(query).entries.find(item=>item.id===id);
  assert.ok(word,`${query}: ${id}`);
  if(![word.japanese,word.reading,word.meaning].some(value=>value.includes(query))) assert.deepEqual(word.match,{type:'inflection',form:query});
 }
 assert.equal(searchDictionary('行いて').total,0);
 assert.deepEqual(inflectedForms('unknown'),[]);
 assert.equal(searchDictionary('する').total,0);
 assert.equal(searchDictionary('来た').total,0);
 assert.equal(searchDictionary('よかった').total,0);
 assert.equal(searchDictionary('食べる','существительное').total,0);
 assert.equal(searchDictionary('食べる','глагол','starter-polite-verbs').entries[0].id,'tabemasu');
 assert.equal(searchDictionary('猫').entries.find(word=>word.id==='neko').match.type,'entry');
});

test('dictionary searches Japanese, kana and Russian with sourced examples', () => {
  assert.equal(searchDictionary().total,131);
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
  assert.throws(() => searchDictionary('','invalid'),RangeError);
  const verbs=searchDictionary('','глагол');assert.ok(verbs.total>0);assert.ok(verbs.entries.every(item=>item.partOfSpeech==='глагол'));
  const book=searchDictionary().entries.find(item=>item.id==='hon');
  assert.ok(book.examples.every(example=>!example.japanese.includes('日本語')));
  assert.ok(searchDictionary().entries.every(item=>item.examples.every(example=>example.japanese.includes(item.japanese))));
  const lessons=getCurriculum().lessons;
  assert.equal(new Set(searchDictionary().entries.flatMap(item=>item.lessonIds)).size,lessons.length);
  for(const lesson of lessons) assert.ok(searchDictionary('','',lesson.id).total>0,lesson.id);
  assert.ok(searchDictionary('','глагол','starter-polite-verbs').entries.every(item=>item.partOfSpeech==='глагол' && item.lessonIds.includes('starter-polite-verbs')));
  assert.throws(()=>searchDictionary('','','unknown'),RangeError);
});

test('dictionary HTTP search and favorite survive subsequent reads', async () => {
  const dir = mkdtempSync(join(tmpdir(),'nihongo-dictionary-http-'));
  const app = createApp({dataRoot:dir});
  await new Promise(resolve => app.listen(0,'127.0.0.1',resolve));
  try {
    const url = `http://127.0.0.1:${app.address().port}/api/v1/dictionary`;
    const response = await fetch(`${url}?q=${encodeURIComponent('ねこ')}`);
    assert.equal((await response.json()).entries[0].id,'neko');
    const inflected=await (await fetch(`${url}?q=${encodeURIComponent('行って')}`)).json();
    assert.deepEqual(inflected.entries.find(item=>item.id==='ikimasu').match,{type:'inflection',form:'行って'});
    assert.equal((await fetch(`${url}?q=a&q=b`)).status,400);
    assert.ok((await (await fetch(`${url}?partOfSpeech=${encodeURIComponent('глагол')}`)).json()).entries.every(item=>item.partOfSpeech==='глагол'));
    assert.equal((await fetch(`${url}?partOfSpeech=bad`)).status,400);
    const filtered=await (await fetch(`${url}?lesson=starter-object-wo&q=${encodeURIComponent('水')}`)).json();
    assert.equal(filtered.lessonId,'starter-object-wo');assert.equal(filtered.entries[0].id,'mizu');
    assert.equal((await fetch(`${url}?lesson=unknown`)).status,400);
    assert.equal((await fetch(`${url}?lesson=a&lesson=b`)).status,400);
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


test('intention lessons have exact sourced dictionary examples without changing old IDs',()=>{
 const ids=['starter-want-object','starter-want-action','starter-purpose-motion','starter-te-form','starter-prohibition','starter-progressive'];
 for(const id of ids){const result=searchDictionary('','',id);assert.ok(result.total>0,id);for(const word of result.entries){assert.ok(word.examples.some(example=>example.lessonId===id && example.japanese.includes(word.japanese)),`${id}: ${word.id}`);assert.ok(word.sources.some(source=>source.lessonId===id));}}
 assert.equal(searchDictionary('欲しい').entries.find(word=>word.id==='hoshii').reading,'ほしい');
 assert.equal(searchDictionary('店').entries.find(word=>word.id==='mise').meaning,'магазин');
 assert.equal(searchDictionary('猫').entries.find(word=>word.id==='neko').meaning,'кошка');
 assert.equal(new Set(searchDictionary().entries.map(item=>item.id)).size,131);
});
