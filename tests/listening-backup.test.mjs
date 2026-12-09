import test from 'node:test';
import assert from 'node:assert/strict';
import {encodeListeningBackup,decodeListeningBackup,restoreListeningBackup} from '../web/listening-backup.js';
class Storage {
 constructor(entries=[]){this.data=new Map(entries);this.fail=false;this.writes=0;}
 getItem(k){return this.data.get(k)??null;}
 setItem(k,v){if(this.fail && ++this.writes===2)throw new Error('quota');this.data.set(k,v);}
 removeItem(k){this.data.delete(k);}
}
const rows=[
 ['nihongo-listening-situation-v1',{exerciseId:'irodori-worksheet-x-03-1',choice:'shopping'}],
 ['nihongo-listening-self-assessment-v1',{exerciseId:'irodori-worksheet-x-03-1',assessment:'partial'}],
 ['nihongo-listening-origin-v1',{exerciseId:'irodori-worksheet-x-03-2',choice:'origin'}],
 ['nihongo-listening-irodori-detail-v1',{exerciseId:'irodori-x-03-2-country-v1',choice:'vietnam'}],
 ['nihongo-listening-detail-v1',{exerciseId:'original-library-hours-v1',choice:'9'}],
];
const entries=rows.map(([k,v])=>[k,JSON.stringify(v)]);
test('exports only current known values and merges without overwriting',()=>{
 const source=new Storage([...entries,['private','secret audio']]);const raw=encodeListeningBackup(source);assert.equal(decodeListeningBackup(raw).results.length,5);assert.doesNotMatch(raw,/secret|audio/);
 const target=new Storage([[rows[0][0],JSON.stringify({...rows[0][1],choice:'directions'})]]);
 assert.deepEqual(restoreListeningBackup(target,raw),{added:4,same:0,conflicts:1});assert.equal(JSON.parse(target.getItem(rows[0][0])).choice,'directions');
 assert.deepEqual(restoreListeningBackup(target,raw),{added:0,same:4,conflicts:1});
});
test('rejects malformed, unknown and oversized input before writes',()=>{
 const raw=encodeListeningBackup(new Storage(entries));const valid=JSON.parse(raw);const target=new Storage();
 const bad=[{...valid,version:2},{...valid,unknown:1},{...valid,results:[...valid.results,valid.results[0]]},{...valid,results:[{key:'other',value:{}}]},{...valid,results:[{...valid.results[0],value:{...valid.results[0].value,choice:'bad'}}]},{...valid,results:[{...valid.results[0],value:{...valid.results[0].value,private:'x'}}]}];
 for(const value of bad)assert.throws(()=>restoreListeningBackup(target,JSON.stringify(value)));assert.throws(()=>decodeListeningBackup(' '.repeat(8193)));assert.equal(target.data.size,0);
 const invalid=new Storage([[rows[0][0],'{']]);assert.throws(()=>encodeListeningBackup(invalid));assert.throws(()=>restoreListeningBackup(invalid,raw));
});
test('rolls back earlier writes if storage rejects a later write',()=>{
 const target=new Storage();target.fail=true;assert.throws(()=>restoreListeningBackup(target,encodeListeningBackup(new Storage(entries))));assert.equal(target.data.size,0);
});
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {build} from '../scripts/build.mjs';
import {createApp} from '../server/main.mjs';
test('settings and backup module are served and included in offline shell',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'nihongo-backup-'));const webRoot=join(dir,'dist');await build({outputDir:webRoot});
 const server=createApp({dataRoot:join(dir,'data'),webRoot});await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
 t.after(async()=>{await new Promise(ok=>server.close(ok));await rm(dir,{recursive:true,force:true});});
 const base=`http://127.0.0.1:${server.address().port}`;const module=await fetch(base+'/listening-backup.js');assert.equal(module.status,200);assert.match(module.headers.get('content-type'),/text\/javascript/);
 assert.match(await (await fetch(base+'/settings')).text(),/listening-settings-export/);assert.match(await (await fetch(base+'/sw.js')).text(),/listening-backup\.js/);
});
test('new fragment results round trip alongside older backup format',()=>{
 const extra=[['nihongo-listening-irodori-name-v1',{exerciseId:'irodori-x-03-1-name-v1',choice:'marcia'}],['nihongo-listening-irodori-indonesia-v1',{exerciseId:'irodori-x-03-2-indonesia-v1',choice:'vietnam'}],['nihongo-listening-irodori-brazil-v1',{exerciseId:'irodori-x-03-2-brazil-v1',choice:'brazil'}]].map(([k,v])=>[k,JSON.stringify(v)]);
 const source=new Storage([...entries,...extra]), target=new Storage();
 const raw=encodeListeningBackup(source);assert.equal(decodeListeningBackup(raw).results.length,8);assert.equal(restoreListeningBackup(target,raw).added,8);for(const [key,value] of extra)assert.equal(target.getItem(key),value);
 const old=encodeListeningBackup(new Storage(entries));assert.equal(restoreListeningBackup(new Storage(),old).added,5);
});
test('sequence backup restores alongside earlier results',()=>{
 const source=new Storage([...entries,['nihongo-listening-irodori-sequence-v1',JSON.stringify({exerciseId:'irodori-x-03-2-sequence-v1',choice:'brazil-indonesia'})]]);const target=new Storage();
 const raw=encodeListeningBackup(source);assert.equal(restoreListeningBackup(target,raw).added,6);assert.equal(JSON.parse(target.getItem('nihongo-listening-irodori-sequence-v1')).choice,'brazil-indonesia');
});
test('dialogue answers are compatible with earlier backup format',()=>{
 const extra=[['nihongo-listening-dialogue-first-v1',{exerciseId:'irodori-x-03-1-dialogue-first-v1',choice:'tanaka'}],['nihongo-listening-dialogue-second-v1',{exerciseId:'irodori-x-03-1-dialogue-second-v1',choice:'ton'}],['nihongo-listening-dialogue-situation-v1',{exerciseId:'irodori-x-03-1-dialogue-situation-v1',choice:'both'}]].map(([k,v])=>[k,JSON.stringify(v)]);
 const target=new Storage(),raw=encodeListeningBackup(new Storage([...entries,...extra]));assert.equal(restoreListeningBackup(target,raw).added,8);for(const [key,value] of extra)assert.equal(target.getItem(key),value);
});

test('route answers roundtrip with older listening backups',()=>{
 const extra=[['nihongo-listening-route-topic-v1',{exerciseId:'irodori-x-13-2-topic-v1',choice:'stops'}],['nihongo-listening-route-next-v1',{exerciseId:'irodori-x-13-2-next-v1',choice:'nishisawaguchi'}],['nihongo-listening-route-later-v1',{exerciseId:'irodori-x-13-2-later-v1',choice:'kitaurata'}]].map(([k,v])=>[k,JSON.stringify(v)]);
 const target=new Storage(),raw=encodeListeningBackup(new Storage([...entries,...extra]));assert.equal(restoreListeningBackup(target,raw).added,8);for(const [key,value] of extra)assert.equal(target.getItem(key),value);assert.equal(restoreListeningBackup(new Storage(),encodeListeningBackup(new Storage(entries))).added,5);
});
