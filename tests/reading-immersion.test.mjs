import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {searchDictionary} from '../server/dictionary.mjs';
class Node {
  constructor(tag='',value=''){this.tag=tag;this.textContent=value;this.children=[];this.handlers={};this.value='';this.attributes={};}
  append(...items){this.children.push(...items);}
  replaceChildren(...items){this.children=items;}
  addEventListener(event,handler){this.handlers[event]=handler;}
  setAttribute(name,value){this.attributes[name]=value;}
}
const text=node=>node.children.length ? node.children.map(text).join('') : node.textContent;
test('local immersion preserves text and links only exact unambiguous forms',async()=>{
  const source=(await readFile(new URL('../web/reading.js',import.meta.url),'utf8')).split('const immersionInput=')[1];
  const script='const immersionInput='+source;
  const elements=Object.fromEntries(['input','output','status','detail','reset','analyze','file'].map(name=>[name,new Node()]));
  const section={querySelector:s=>elements[s.match(/data-immersion-(.+)\]/)[1]]};
  const calls=[];
  const context={section,make:(tag,value)=>new Node(tag,value),document:{createTextNode:value=>new Node('#text',value)},fetch:async(...args)=>{calls.push(args);return {ok:true,json:async()=>args[0]==='/api/v1/dictionary'?searchDictionary():({added:true,card:{id:'safe-id'}})};},encodeURIComponent,TextDecoder};
  runInNewContext(script,context);
  const input='本を読みます。利用、未知語！<img src=x>\n本を';elements.input.value=input;
  await elements.analyze.handlers.click();
  assert.equal(text(elements.output),input);
  const buttons=elements.output.children.filter(item=>item.tag==='button');
  assert.deepEqual(buttons.map(item=>item.textContent),['本','本']);
  assert.equal(calls.length,1);assert.deepEqual(calls[0],['/api/v1/dictionary']);
  buttons[0].handlers.click();assert.match(text(elements.detail),/本（ほん）— книга.*本を読みます。/);
  assert.equal(elements.detail.children[1].href,'/dictionary?q=%E6%9C%AC');
  const save=elements.detail.children.find(item=>item.tag==='button');assert.match(save.textContent,/слово и это предложение/);await save.handlers.click();
  assert.equal(calls.length,2);assert.equal(calls[1][0],'/api/v1/reading/context-card');assert.deepEqual(JSON.parse(calls[1][1].body),{wordId:'hon',context:'本を読みます。'});
  elements.reset.handlers.click();assert.equal(elements.input.value,'');assert.equal(elements.output.children.length,0);assert.equal(elements.detail.children.length,0);
  elements.input.value='本'.repeat(4001);await elements.analyze.handlers.click();assert.match(elements.status.textContent,/4000/);assert.equal(calls.length,2);
});


test('fallback avoids substring guesses without browser word segmentation',async()=>{
  const source=(await readFile(new URL('../web/reading.js',import.meta.url),'utf8')).split('const immersionInput=')[1];
  const elements=Object.fromEntries(['input','output','status','detail','reset','analyze','file'].map(name=>[name,new Node()]));
  const section={querySelector:s=>elements[s.match(/data-immersion-(.+)\]/)[1]]};
  const context={section,make:(tag,value)=>new Node(tag,value),document:{createTextNode:value=>new Node('#text',value)},fetch:async()=>({ok:true,json:async()=>searchDictionary()}),encodeURIComponent,Intl:{}};
  runInNewContext('const immersionInput='+source,context);
  elements.input.value='本を読みます。本 を 読みます。';await elements.analyze.handlers.click();
  assert.equal(text(elements.output),elements.input.value);
  assert.deepEqual(elements.output.children.filter(item=>item.tag==='button').map(item=>item.textContent),['本','読みます']);
});


test('local subtitle files retain cue text and timing, reject invalid input without replacing prior text',async()=>{
 const source=(await readFile(new URL('../web/reading.js',import.meta.url),'utf8')).split('const immersionInput=')[1];
 const elements=Object.fromEntries(['input','output','status','detail','reset','analyze','file'].map(name=>[name,new Node()]));
 const section={querySelector:s=>elements[s.match(/data-immersion-(.+)\]/)[1]]}, calls=[];
 const context={section,make:(tag,value)=>new Node(tag,value),document:{createTextNode:value=>new Node('#text',value)},fetch:async(...args)=>{calls.push(args);return {ok:true,json:async()=>searchDictionary()};},encodeURIComponent,TextDecoder};
 runInNewContext('const immersionInput='+source,context);
 const file=(name,value)=>{const bytes=new TextEncoder().encode(value);return {name,size:bytes.length,arrayBuffer:async()=>bytes.buffer};};
 elements.file.files=[file('sample.srt','1\r\n00:00:01,000 --> 00:00:03,000\r\n本を読みます。\r\n\r\n2\r\n00:00:04,000 --> 00:00:05,000\r\n<猫>です。')];
 await elements.file.handlers.change();assert.equal(elements.input.value,'本を読みます。\n<猫>です。');
 await elements.analyze.handlers.click();assert.match(text(elements.output),/\[00:00:01,000 → 00:00:03,000\] 本を読みます。/);assert.match(text(elements.output),/<猫>です。/);
 elements.output.children.find(node=>node.tag==='button').handlers.click();assert.match(text(elements.detail),/00:00:01,000.*本を読みます。/);assert.deepEqual(calls,[['/api/v1/dictionary']]);
 elements.file.files=[file('bad.srt','1\n00:00:03,000 --> 00:00:01,000\n破損')];await elements.file.handlers.change();assert.equal(elements.input.value,'本を読みます。\n<猫>です。');assert.match(elements.status.textContent,/Предыдущий текст сохранён/);
 elements.file.files=[{name:'large.srt',size:131073,arrayBuffer:async()=>{throw new Error('must not read');}}];await elements.file.handlers.change();assert.equal(elements.input.value,'本を読みます。\n<猫>です。');
 elements.file.files=[file('sample.vtt','WEBVTT\n\n00:01.000 --> 00:03.000\n学校です。')];await elements.file.handlers.change();assert.equal(elements.input.value,'学校です。');await elements.analyze.handlers.click();assert.match(text(elements.output),/00:01.000 → 00:03.000/);
 elements.reset.handlers.click();assert.equal(elements.input.value,'');assert.equal(elements.output.children.length,0);
});
