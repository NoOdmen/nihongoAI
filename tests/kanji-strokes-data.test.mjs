import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { getKanjiStrokes } from '../web/kanji-strokes-data.js';

test('ordered source paths and license metadata remain pinned',()=>{
  const expected={
    hon:['本',5,'c2c9dd2a80a1df48ff3677e800231c500c7f6fe86335997f75ac9ad529abf08a'],
    neko:['猫',11,'8d024498640752eac6e5bd9030c2942db5872be921ce8f09427d586c220123cd'],
    mizu:['水',4,'904edafa80281c079dc4df07a5a829a956b9755d37e64e12217b627afb364e23'],
    watashi:['私',7,'7e23466a4ebe36146f3bcbf9d0ee8b22dbe59298cd61a7ec4886165375a2a9b5']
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
