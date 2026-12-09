import test from 'node:test';
import assert from 'node:assert/strict';
import { compareKana } from '../web/kana.js';
test('vowel comparison pairs scripts by the same reading',()=>{
  const readings=Array.from({length:46},(_,i)=>String(i));
  const drills=[{id:'hiragana',table:Array.from({length:46},(_,i)=>({character:i===0?'あ':String(i),reading:readings[i]}))},{id:'katakana',table:Array.from({length:46},(_,i)=>({character:i===0?'ア':String(i),reading:readings[i]}))}];
  assert.deepEqual(compareKana(drills)[0],{hiragana:'あ',katakana:'ア',reading:'0'});
  drills[1].table[0].reading='i';assert.throws(()=>compareKana(drills));
});
