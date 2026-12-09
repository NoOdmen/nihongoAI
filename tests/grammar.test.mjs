import test from 'node:test';
import assert from 'node:assert/strict';
import { searchGrammar } from '../server/grammar.mjs';
import { createApp } from '../server/main.mjs';

test('grammar search exposes sourced examples and lesson comparisons without level claims', () => {
  const all = searchGrammar();
  assert.equal(all.status,'review_needed');
  assert.equal(all.total,137);
  const ids = new Set(all.entries.map(entry => entry.lessonId));
  for (const entry of all.entries) {
    assert.ok(entry.construction && entry.meaning && entry.usage && entry.limitations);
    assert.ok(entry.sources.length && entry.examples.length && entry.comparisons.length);
    assert.ok(entry.examples.every(x => x.japanese && x.reading && x.translation));
    assert.ok(entry.comparisons.every(x => ids.has(x.lessonId) && x.title && x.explanation));
    assert.ok(!('level' in entry));
  }
  assert.ok(searchGrammar('ではありません').entries.some(item => item.lessonId === 'starter-negative-copula'));
  assert.ok(searchGrammar('ПРИНАДЛЕЖНОСТЬ').entries.some(item => item.lessonId === 'starter-possessive-no'));
  for (const [query,id] of [['ます','starter-polite-verbs'],['を','starter-object-wo'],['ません','starter-verb-negative'],['время на часах','starter-time-ni']]) assert.ok(searchGrammar(query).entries.some(item => item.lessonId === id));
  for (const [query,id] of [['ました','starter-polite-past'],['ませんでした','starter-past-negative'],['ましたか','starter-past-question']]) assert.ok(searchGrammar(query).entries.some(item => item.lessonId === id));
  for (const [query,id] of [['てください','starter-polite-request'],['てもいいですか','starter-permission'],['いくら','starter-shop-question']]) assert.ok(searchGrammar(query).entries.some(item => item.lessonId === id));
  for (const [query,id] of [['あります','starter-place-existence'],['います','starter-person-existence'],['ましょう','starter-invitation']]) assert.ok(searchGrammar(query).entries.some(item => item.lessonId === id));
  assert.equal(searchGrammar('unmatched-XYZ').total,0);
  assert.throws(() => searchGrammar('x'.repeat(201)),RangeError);
  all.entries[0].examples.length = 0;
  assert.ok(searchGrammar().entries[0].examples.length);
});

test('grammar HTTP search rejects invalid parameters', async () => {
  const app = createApp();
  await new Promise(resolve => app.listen(0,'127.0.0.1',resolve));
  try {
    const url = `http://127.0.0.1:${app.address().port}/api/v1/grammar`;
    const response = await fetch(`${url}?q=${encodeURIComponent('ですか')}`);
    assert.equal(response.status,200);
    assert.ok((await response.json()).entries.some(item => item.lessonId === 'starter-question-ka'));
    assert.equal((await fetch(`${url}?q=a&q=b`)).status,400);
    assert.equal((await fetch(`${url}?q=${'x'.repeat(201)}`)).status,400);
  } finally {await new Promise(resolve => app.close(resolve));}
});


test('six intention grammar entries use exact course examples and valid links',async()=>{
 const {getCurriculum}=await import('../server/curriculum.mjs');const course=new Map(getCurriculum().lessons.map(item=>[item.id,item]));
 for(const [id,query] of [['starter-want-object','欲しい'],['starter-want-action','たいです'],['starter-purpose-motion','に行きます'],['starter-te-form','読んで'],['starter-prohibition','てはいけません'],['starter-progressive','ています']]){
  const entry=searchGrammar(query).entries.find(item=>item.lessonId===id);assert.ok(entry,id);assert.deepEqual(entry.examples,course.get(id).examples);assert.deepEqual(entry.sources,course.get(id).sources);assert.ok(entry.comparisons.every(item=>course.has(item.lessonId)));
 }
});
