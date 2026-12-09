import test from 'node:test';
import assert from 'node:assert/strict';
import { choicesFor,strokePosition,strokePanel } from '../web/kanji.js';
test('word choices rotate deterministically and do not duplicate',()=>{
  const q={options:['ほん','ねこ','みず','わたし']};
  assert.deepEqual(choicesFor(q,0),['ねこ','みず','わたし','ほん']);
  assert.equal(new Set(choicesFor(q,3)).size,4);
  assert.throws(()=>choicesFor({options:['ほん','ほん','みず','わたし']},0));
});

test('stroke navigation clamps to the verified number of paths',()=>{
  assert.equal(strokePosition(0,-1,5),0);assert.equal(strokePosition(0,1,5),1);assert.equal(strokePosition(5,1,5),5);assert.equal(strokePosition(5,-1,5),4);
  assert.throws(()=>strokePosition(6,1,5),RangeError);
});

test('stroke panel shows exact progressive paths and accessible status and attribution',()=>{
  const previousDocument=globalThis.document;
  class Element {
    constructor(tag){this.tag=tag;this.children=[];this.attrs={};this.handlers={};this.textContent='';}
    setAttribute(key,value){this.attrs[key]=value;}
    append(...items){this.children.push(...items);}
    replaceChildren(...items){this.children=items;}
    addEventListener(type,handler){this.handlers[type]=handler;}
  }
  globalThis.document={createElement:tag=>new Element(tag),createElementNS:(_,tag)=>new Element(tag),createTextNode:text=>({textContent:text})};
  try {
    const panel=strokePanel('hon','本'),svg=panel.children.find(x=>x.tag==='svg');
    const button=text=>panel.children.find(x=>x.tag==='button' && x.textContent===text);
    assert.match(svg.attrs['aria-label'],/0 из 5/);assert.equal(svg.children.length,0);
    button('Следующая черта').handlers.click();assert.equal(svg.children.length,1);assert.match(svg.attrs['aria-label'],/1 из 5/);
    button('Показать весь знак').handlers.click();assert.equal(svg.children.length,5);
    button('Предыдущая черта').handlers.click();assert.equal(svg.children.length,4);
    const credits=panel.children.find(x=>x.tag==='p' && x.children.some(y=>y.href));
    assert.ok(credits.children.some(x=>x.href==='https://creativecommons.org/licenses/by-sa/3.0/'));
    const accessible=strokePanel('ue','上');
    const directions=accessible.children.find(x=>x.tag==='ol');
    assert.equal(directions.children.length,3);assert.match(directions.children[0].textContent,/сверху вниз/);
    assert.equal(strokePanel('hon','猫'),null);
  } finally {globalThis.document=previousDocument;}
});
