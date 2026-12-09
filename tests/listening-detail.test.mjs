import test from 'node:test';
import assert from 'node:assert/strict';
import {localJapaneseVoice,gradeDetail,saveDetail,readDetail,mountDetailPractice} from '../web/listening-detail.js';
test('detail choices and persistence are independent and validated',()=>{
 const store=new Map(),storage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v)};
 assert.equal(gradeDetail('9'),true);assert.equal(gradeDetail('8'),false);assert.throws(()=>gradeDetail('invalid'),RangeError);
 saveDetail(storage,'8');assert.equal(readDetail(storage),'8');store.set('nihongo-listening-detail-v1','{');assert.equal(readDetail(storage),null);
});
test('only explicitly local Japanese voices qualify',()=>{
 const remote={lang:'ja-JP',localService:false},unknown={lang:'ja-JP'},english={lang:'en-US',localService:true},local={lang:'ja-JP',localService:true};
 assert.equal(localJapaneseVoice([remote,unknown,english]),null);assert.equal(localJapaneseVoice([remote,local]),local);
});
test('text is revealed after playback and answer; unavailable speech stays separate',()=>{
 const oldDoc=globalThis.document,oldStore=globalThis.localStorage,oldForm=globalThis.FormData;
 class Element {constructor(tag){this.tag=tag;this.children=[];this.handlers={};this.textContent='';}append(...children){this.children.push(...children);}replaceChildren(...children){this.children=children;}setAttribute(){}addEventListener(key,fn){this.handlers[key]=fn;}}
 const host=new Element('section');globalThis.document={querySelector:()=>host,createElement:t=>new Element(t),createTextNode:text=>({textContent:text})};globalThis.localStorage={getItem:()=>null,setItem(){}};globalThis.FormData=class{get(){return '9';}};
 const voice={lang:'ja-JP',localService:true};let spoken;const synth={getVoices:()=>[voice],speak:u=>{spoken=u;},addEventListener(){}};
 try {mountDetailPractice(synth,class{});const [,,,play,form,result]=host.children;const submit=form.children[1];assert.equal(submit.disabled,true);assert.equal(result.children.length,0);play.handlers.click();assert.equal(spoken.voice,voice);assert.equal(submit.disabled,true);spoken.onend();assert.equal(submit.disabled,false);form.handlers.submit({preventDefault(){}});assert.match(result.children[1].textContent,/図書館/);assert.match(result.children[2].textContent,/Библиотека/);
 mountDetailPractice({getVoices:()=>[{lang:'ja-JP',localService:false}],addEventListener(){}},class{});assert.equal(host.children[3].disabled,true);assert.match(host.children[2].textContent,/недоступен/);assert.equal(host.children[4].children[1].disabled,true);
 } finally {globalThis.document=oldDoc;globalThis.localStorage=oldStore;globalThis.FormData=oldForm;}
});
import {gradeCountry,saveCountry,readCountry,mountCountryPractice} from '../web/listening-detail.js';
test('IRODORI detail grades and stores separately',()=>{const map=new Map(),storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v)};assert.equal(gradeCountry('vietnam'),true);assert.equal(gradeCountry('china'),false);assert.throws(()=>gradeCountry('other'),RangeError);saveCountry(storage,'china');assert.equal(readCountry(storage),'china');});
test('IRODORI detail requires track, plays bounded segment and hides answer on failure',()=>{
 const oldDoc=globalThis.document,oldStore=globalThis.localStorage,oldForm=globalThis.FormData;
 class Element {constructor(tag){this.tag=tag;this.children=[];this.handlers={};this.textContent='';}append(...children){this.children.push(...children);}replaceChildren(...children){this.children=children;}setAttribute(){}addEventListener(key,fn){this.handlers[key]=fn;}play(){return Promise.resolve();}pause(){this.paused=true;}}
 const host=new Element('section');globalThis.document={querySelector:()=>host,createElement:t=>new Element(t),createTextNode:text=>({textContent:text})};globalThis.localStorage={getItem:()=>null,setItem(){}};globalThis.FormData=class{get(){return 'vietnam';}};
 try {mountCountryPractice([]);assert.match(host.children[0].textContent,/нужна локальная запись/);mountCountryPractice([{id:'104ecd5d9fc1a7ab36033b187f2242ce4177c052dd29fd4f9fe4ddcd7bad0b09'}]);const [,player,play,,form,result]=host.children;assert.equal(result.children.length,0);assert.equal(form.children[1].disabled,true);play.handlers.click();assert.equal(player.currentTime,1.6);player.currentTime=4.2;player.handlers.timeupdate();assert.equal(player.paused,true);assert.equal(form.children[1].disabled,false);form.handlers.submit({preventDefault(){}});assert.match(result.children[1].textContent,/ベトナムから来ました/);player.handlers.error();assert.equal(form.children[1].disabled,true);assert.equal(result.children.length,0);
 } finally {globalThis.document=oldDoc;globalThis.localStorage=oldStore;globalThis.FormData=oldForm;}
});
