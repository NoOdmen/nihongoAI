import test from 'node:test';
import assert from 'node:assert/strict';
import { choicesFor } from '../web/kanji.js';
test('word choices rotate deterministically and do not duplicate',()=>{
  const q={options:['ほん','ねこ','みず','わたし']};
  assert.deepEqual(choicesFor(q,0),['ねこ','みず','わたし','ほん']);
  assert.equal(new Set(choicesFor(q,3)).size,4);
  assert.throws(()=>choicesFor({options:['ほん','ほん','みず','わたし']},0));
});
