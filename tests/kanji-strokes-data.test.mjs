import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { getKanjiStrokes } from '../web/kanji-strokes-data.js';

test('ordered source paths and license metadata remain pinned',()=>{
  const expected={
    hon:['本',5,'c2c9dd2a80a1df48ff3677e800231c500c7f6fe86335997f75ac9ad529abf08a'],
    neko:['猫',11,'8d024498640752eac6e5bd9030c2942db5872be921ce8f09427d586c220123cd'],
    mizu:['水',4,'904edafa80281c079dc4df07a5a829a956b9755d37e64e12217b627afb364e23'],
    watashi:['私',7,'7e23466a4ebe36146f3bcbf9d0ee8b22dbe59298cd61a7ec4886165375a2a9b5'],
    ue:['上',3,'406dbd662b7a185fab854baf81b62fc29a4e27ac6a5e9b581610dd20103755bc'],
    shita:['下',3,'c4037495d1cde2f5a7329887cf7c89eaf93d6cd8d30c89ac5b92ede6c64b547e'],
    tsukue:['机',6,'9f86c6bdf78247e3c363dd5311c95fcadf4255f66202a47f50937b9b5ad19dd5'],
    kami:['紙',10,'b0b5d02b35dc1e9e6df1df9c4bd4bc093aa6a452edbbe972085e31ede6791ba1']
  };
  for(const [id,[kanji,count,hash]] of Object.entries(expected)) {
    const data=getKanjiStrokes(id);
    assert.equal(data.kanji,kanji); assert.equal(data.viewBox,'0 0 109 109'); assert.equal(data.paths.length,count);
    assert.equal(createHash('sha256').update(JSON.stringify(data.paths)).digest('hex'),hash);
    assert.ok(data.paths.every(path=>typeof path==='string' && /^M[\d\s.,-]/.test(path)));
    assert.equal(data.license,'CC BY-SA 3.0'); assert.equal(data.modified,true);
    assert.equal(data.licenseUrl,'https://creativecommons.org/licenses/by-sa/3.0/');
    assert.match(data.author,/Ulrich Apel/); assert.match(data.source,new RegExp(data.commit));
  }
  assert.equal(getKanjiStrokes('unknown'),null);
  const first=getKanjiStrokes('hon'); first.paths.length=0; assert.equal(getKanjiStrokes('hon').paths.length,5);
});

test('available direction descriptions cover every stroke',()=>{
  for(const id of ['hon','neko','mizu','watashi','ue','shita','tsukue','kami']) {const data=getKanjiStrokes(id);assert.equal(data.directions.length,data.paths.length);assert.ok(data.directions.every(item=>item.length>0));}
});
