import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/main.mjs';

test('catalog API exposes only active staged text, with search and stable pages', async t => {
  const dir = await mkdtemp(join(tmpdir(),'nihongo-catalog-'));
  const server = createApp({dataRoot:dir});
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await rm(dir,{recursive:true,force:true}); });
  const base = `http://127.0.0.1:${server.address().port}/api/v1/catalog`;
  assert.equal(await (await fetch(base)).json(),null);
  assert.deepEqual(await (await fetch(base+'/records?source_id=id')).json(),{records:[],total:0,offset:0,limit:20});
  const snapshot = {schema:1,sources:[{source:'book',source_id:'id',hash:'new',version:'v2',records:3,quarantined:1}]};
  await writeFile(join(dir,'catalog.json'),JSON.stringify(snapshot));
  const db = new DatabaseSync(join(dir,'content.sqlite'));
  db.exec('CREATE TABLE staged(source TEXT, hash TEXT, version TEXT, locator TEXT, payload TEXT, quality TEXT, license TEXT); CREATE TABLE import_issues(source TEXT, hash TEXT, version TEXT, locator TEXT, payload TEXT)');
  const add = db.prepare('INSERT INTO staged VALUES(?,?,?,?,?,?,?)');
  for (const [hash, version, locator, payload] of [
    ['new','v2','b',{text:'日本語 и русский',links:['secret'],styles_xml:'secret'}],
    ['new','v2','a',{text:'РУССКИЙ пример',ruby:[{base:'日本',reading:'にほん'}]}],
    ['new','v2','c',{raw:{title:'文法',examples:[{jp:'日本語',en:'Japanese'}]},translation_language:'en'}],
    ['old','v1','z',{text:'русский старый'}],
  ]) add.run('book',hash,version,locator,JSON.stringify(payload),'review_needed','unverified');
  db.prepare('INSERT INTO import_issues VALUES(?,?,?,?,?)').run('book','new','v2','q',JSON.stringify({text:'русский карантин'}));
  db.close();
  assert.deepEqual(await (await fetch(base)).json(),snapshot);
  const get = async query => (await fetch(base+'/records?source_id=id&'+query)).json();
  const first = await get('q='+encodeURIComponent('русский')+'&limit=1');
  assert.equal(first.total,2); assert.equal(first.records[0].locator,'a');
  const second = await get('q='+encodeURIComponent('РУССКИЙ')+'&offset=1&limit=1');
  assert.equal(second.records[0].locator,'b'); assert.deepEqual(second.records[0].payload,{text:'日本語 и русский'});
  assert.equal((await get('q='+encodeURIComponent('日本語'))).total,2);
  const english = await get('q=Japanese'); assert.equal(english.records[0].translation_language,'en');
  assert.equal(first.records[0].translation_language,'und');
  assert.equal(first.records[0].quality,'review_needed'); assert.equal(first.records[0].license,'unverified');
  assert.equal((await fetch(base+'/records?source_id=id&limit=101')).status,400);
  assert.equal((await fetch(base+'/records?source_id=id&offset=-1')).status,400);
  assert.equal((await fetch(base+'/records?source_id=id&source_id=other')).status,400);
  await writeFile(join(dir,'catalog.json'),'bad json');
  assert.equal((await fetch(base)).status,500);
});
