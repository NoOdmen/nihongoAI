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
import {gradeMoreCountry,saveMoreCountry,readMoreCountry,mountMoreCountryPractice,mountFirstFragmentPractice} from '../web/listening-detail.js';
test('additional fragments have independent validated answers and survive storage',()=>{
 const map=new Map(),storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v)};
 assert.equal(gradeMoreCountry('indonesia','indonesia'),true);assert.equal(gradeMoreCountry('brazil','vietnam'),false);assert.throws(()=>gradeMoreCountry('brazil','japan'),RangeError);
 saveMoreCountry(storage,'indonesia','vietnam');saveMoreCountry(storage,'brazil','brazil');assert.equal(readMoreCountry(storage,'indonesia'),'vietnam');assert.equal(readMoreCountry(storage,'brazil'),'brazil');
});
test('additional fragments require playback, conceal text, and handle missing audio',()=>{
 const oldDoc=globalThis.document,oldStore=globalThis.localStorage,oldForm=globalThis.FormData;
 class Element {constructor(tag){this.tag=tag;this.children=[];this.handlers={};this.textContent='';}append(...children){this.children.push(...children);}replaceChildren(...children){this.children=children;}setAttribute(){}addEventListener(key,fn){this.handlers[key]=fn;}play(){return Promise.resolve();}pause(){this.paused=true;}play(){return Promise.resolve();}}
 const host=new Element('section'),otherHost=new Element('section');globalThis.document={querySelector:key=>key==='#listening-country'?otherHost:host,createElement:t=>new Element(t),createTextNode:text=>({textContent:text})};globalThis.localStorage={getItem:()=>null,setItem(){}};globalThis.FormData=class{get(){return 'indonesia';}};
 try {mountMoreCountryPractice([]);assert.match(host.children[0].textContent,/нужна локальная запись/);mountMoreCountryPractice([{id:'104ecd5d9fc1a7ab36033b187f2242ce4177c052dd29fd4f9fe4ddcd7bad0b09'}]);
 const [, ,player,play,,form,result]=host.children[0].children;assert.equal(result.children.length,0);assert.equal(form.children[1].disabled,true);play.handlers.click();assert.equal(player.currentTime,16);player.currentTime=18.5;player.handlers.timeupdate();assert.equal(player.paused,true);form.handlers.submit({preventDefault(){}});assert.match(result.children[1].textContent,/インドネシア/);player.handlers.error();assert.equal(form.children[1].disabled,true);assert.equal(result.children.length,0);
 const second=host.children[1].children;second[3].handlers.click();assert.equal(second[2].currentTime,30.9);second[2].currentTime=32.7;second[2].handlers.timeupdate();assert.equal(second[2].paused,true);
 } finally {globalThis.document=oldDoc;globalThis.localStorage=oldStore;globalThis.FormData=oldForm;}
});

test('first-track name fragment is bounded and hidden until response',()=>{
 const oldDoc=globalThis.document,oldStore=globalThis.localStorage,oldForm=globalThis.FormData;
 class Element {constructor(tag){this.tag=tag;this.children=[];this.handlers={};this.textContent='';}append(...children){this.children.push(...children);}replaceChildren(...children){this.children=children;}setAttribute(){}addEventListener(key,fn){this.handlers[key]=fn;}play(){return Promise.resolve();}pause(){this.paused=true;}play(){return Promise.resolve();}}
 const host=new Element('section'),otherHost=new Element('section');globalThis.document={querySelector:key=>key==='#listening-country'?otherHost:host,createElement:t=>new Element(t),createTextNode:text=>({textContent:text})};globalThis.localStorage={getItem:()=>null,setItem(){}};globalThis.FormData=class{get(){return 'marcia';}};
 try {mountFirstFragmentPractice([]);assert.match(host.children[0].textContent,/нужна локальная запись/);mountFirstFragmentPractice([{id:'1415ddbcadb6996d232ebf025628149d8476ac6f9708c8eef564bb6703c9ebeb'}]);const [, ,player,play,,form,result]=host.children[0].children;assert.equal(result.children.length,0);assert.equal(form.children[1].disabled,true);play.handlers.click();assert.equal(player.currentTime,10.1);player.currentTime=13.3;player.handlers.timeupdate();form.handlers.submit({preventDefault(){}});assert.match(result.children[1].textContent,/マルシア/);player.handlers.error();assert.equal(result.children.length,0);assert.equal(form.children[1].disabled,true);
 } finally {globalThis.document=oldDoc;globalThis.localStorage=oldStore;globalThis.FormData=oldForm;}
});
import {mountCountryPractice as mountExistingFragment} from '../web/listening-detail.js';
test('bounded players interrupt each other without unlocking unfinished answers',()=>{
 const oldDoc=globalThis.document,oldStore=globalThis.localStorage;
 class Element {constructor(tag){this.tag=tag;this.children=[];this.handlers={};this.textContent='';}append(...children){this.children.push(...children);}replaceChildren(...children){this.children=children;}setAttribute(){}addEventListener(key,fn){this.handlers[key]=fn;}play(){this.paused=false;return Promise.resolve();}pause(){this.paused=true;}}
 const hosts=new Map([['#listening-more',new Element('section')],['#listening-country',new Element('section')],['#listening-first-fragment',new Element('section')]]);
 globalThis.document={querySelector:key=>hosts.get(key),createElement:t=>new Element(t),createTextNode:text=>({textContent:text})};globalThis.localStorage={getItem:()=>null,setItem(){}};
 const items=[{id:'104ecd5d9fc1a7ab36033b187f2242ce4177c052dd29fd4f9fe4ddcd7bad0b09'},{id:'1415ddbcadb6996d232ebf025628149d8476ac6f9708c8eef564bb6703c9ebeb'}];
 try {mountExistingFragment(items);mountMoreCountryPractice(items);mountFirstFragmentPractice(items);
 const existing=hosts.get('#listening-country').children,more=hosts.get('#listening-more').children,first=hosts.get('#listening-first-fragment').children[0].children;
 const a=more[0].children,b=more[1].children;assert.match(first[4].textContent,/10,1–13,3/);
 a[3].handlers.click();b[3].handlers.click();assert.equal(a[2].paused,true);assert.equal(a[5].children[1].disabled,true);assert.match(a[4].textContent,/прервано/);a[2].currentTime=18.5;a[2].handlers.timeupdate();assert.equal(a[5].children[1].disabled,true);
 b[2].currentTime=32.7;b[2].handlers.timeupdate();assert.equal(b[5].children[1].disabled,false);b[3].handlers.click();first[3].handlers.click();assert.equal(b[2].paused,true);assert.equal(b[5].children[1].disabled,false);existing[2].handlers.click();assert.equal(first[2].paused,true);assert.equal(first[5].children[1].disabled,true);a[3].handlers.click();assert.equal(existing[1].paused,true);assert.equal(existing[4].children[1].disabled,true);a[2].currentTime=18.5;a[2].handlers.timeupdate();
 } finally {globalThis.document=oldDoc;globalThis.localStorage=oldStore;}
});
import {gradeSequence,saveSequence,readSequence,mountSequencePractice} from '../web/listening-detail.js';
test('sequence grades valid pairs and stores independently',()=>{
 const map=new Map(),storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v)};
 assert.equal(gradeSequence('indonesia-brazil'),true);assert.equal(gradeSequence('brazil-indonesia'),false);assert.throws(()=>gradeSequence('unknown'),RangeError);saveSequence(storage,'vietnam-brazil');assert.equal(readSequence(storage),'vietnam-brazil');
});
test('sequence requires both full clips, interrupts other players and hides answer on failure',()=>{
 const oldDoc=globalThis.document,oldStore=globalThis.localStorage,oldForm=globalThis.FormData;
 class Element {constructor(tag){this.tag=tag;this.children=[];this.handlers={};this.textContent='';}append(...children){this.children.push(...children);}replaceChildren(...children){this.children=children;}setAttribute(){}addEventListener(key,fn){this.handlers[key]=fn;}play(){this.paused=false;return Promise.resolve();}pause(){this.paused=true;}}
 const hosts=new Map([['#listening-sequence',new Element('section')],['#listening-country',new Element('section')]]);const values=new Map();
 globalThis.document={querySelector:key=>hosts.get(key),createElement:t=>new Element(t),createTextNode:text=>({textContent:text})};globalThis.localStorage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v)};globalThis.FormData=class{get(){return 'indonesia-brazil';}};
 const items=[{id:'104ecd5d9fc1a7ab36033b187f2242ce4177c052dd29fd4f9fe4ddcd7bad0b09'}];
 try {mountSequencePractice([]);assert.match(hosts.get('#listening-sequence').children[0].textContent,/нужна локальная запись/);mountSequencePractice(items);mountCountryPractice(items);
 const [,first,second,form,result]=hosts.get('#listening-sequence').children;const [p1,b1]=first.children,[p2,b2]=second.children,submit=form.children[1];assert.equal(submit.disabled,true);assert.equal(result.children.length,0);
 b1.handlers.click();assert.equal(p1.currentTime,16);b2.handlers.click();assert.equal(p1.paused,true);p1.currentTime=18.5;p1.handlers.timeupdate();p2.currentTime=32.7;p2.handlers.timeupdate();assert.equal(submit.disabled,true);b1.handlers.click();p1.currentTime=18.5;p1.handlers.timeupdate();assert.equal(submit.disabled,false);form.handlers.submit({preventDefault(){}});assert.match(result.children[1].textContent,/インドネシア/);assert.match(result.children[2].textContent,/ブラジル/);assert.equal(readSequence(globalThis.localStorage),'indonesia-brazil');
 b1.handlers.click();hosts.get('#listening-country').children[2].handlers.click();assert.equal(p1.paused,true);assert.equal(submit.disabled,false);p1.handlers.error();assert.equal(submit.disabled,true);assert.equal(result.children.length,0);assert.equal(b1.disabled,true);assert.equal(b2.disabled,true);
 mountSequencePractice(items);assert.match(hosts.get('#listening-sequence').children[4].children[0].textContent,/Верно/);assert.equal(hosts.get('#listening-sequence').children[3].children[1].disabled,true);
 } finally {globalThis.document=oldDoc;globalThis.localStorage=oldStore;globalThis.FormData=oldForm;}
});
import {gradeDialogue,saveDialogue,readDialogue,mountDialoguePractice} from '../web/listening-detail.js';
test('dialogue answers are independently validated and persisted',()=>{
 const map=new Map(),storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v)};
 assert.equal(gradeDialogue('first','tanaka'),true);assert.equal(gradeDialogue('second','tanaka'),false);assert.equal(gradeDialogue('situation','ton'),true);assert.throws(()=>gradeDialogue('first','both'),RangeError);saveDialogue(storage,'first','marcia');saveDialogue(storage,'second','ton');assert.equal(readDialogue(storage,'first'),'marcia');assert.equal(readDialogue(storage,'second'),'ton');
});
test('long dialogue gates all questions, cooperates with clips and exposes snippets only after response',()=>{
 const oldDoc=globalThis.document,oldStore=globalThis.localStorage,oldForm=globalThis.FormData;
 class Element {constructor(tag){this.tag=tag;this.children=[];this.handlers={};this.textContent='';}append(...children){this.children.push(...children);}replaceChildren(...children){this.children=children;}setAttribute(){}addEventListener(key,fn){this.handlers[key]=fn;}play(){this.paused=false;return Promise.resolve();}pause(){this.paused=true;}}
 const hosts=new Map([['#listening-dialogue',new Element('section')],['#listening-first-fragment',new Element('section')]]);const values=new Map();globalThis.document={querySelector:key=>hosts.get(key),createElement:t=>new Element(t),createTextNode:text=>({textContent:text})};globalThis.localStorage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v)};globalThis.FormData=class{get(){return 'tanaka';}};
 const items=[{id:'1415ddbcadb6996d232ebf025628149d8476ac6f9708c8eef564bb6703c9ebeb'}];
 try {mountDialoguePractice([]);assert.match(hosts.get('#listening-dialogue').children[0].textContent,/нужна локальная запись/);mountDialoguePractice(items);mountFirstFragmentPractice(items);const [,player,play,,...questions]=hosts.get('#listening-dialogue').children;
 for(const q of questions){assert.equal(q.children[1].children[1].disabled,true);assert.equal(q.children[2].children.length,0);}play.handlers.click();assert.equal(player.currentTime,20.25);hosts.get('#listening-first-fragment').children[0].children[3].handlers.click();assert.equal(player.paused,true);player.currentTime=31.4;player.handlers.timeupdate();assert.equal(questions[0].children[1].children[1].disabled,true);
 play.handlers.click();player.currentTime=31.4;player.handlers.timeupdate();for(const q of questions)assert.equal(q.children[1].children[1].disabled,false);questions[0].children[1].handlers.submit({preventDefault(){}});assert.match(questions[0].children[2].children[1].textContent,/田中/);assert.equal(questions[1].children[2].children.length,0);assert.equal(readDialogue(globalThis.localStorage,'first'),'tanaka');player.handlers.error();for(const q of questions){assert.equal(q.children[1].children[1].disabled,true);assert.equal(q.children[2].children.length,0);}
 }finally{globalThis.document=oldDoc;globalThis.localStorage=oldStore;globalThis.FormData=oldForm;}
});
import {gradeRoute,saveRoute,readRoute,mountRoutePractice} from '../web/listening-detail.js';
test('route series grades three independent answers and saves them for reload',()=>{
 const map=new Map(),storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v)};for(const [id,value] of [['topic','stops'],['next','nishisawaguchi'],['later','kitaurata']]){assert.equal(gradeRoute(id,value),true);saveRoute(storage,id,value);assert.equal(readRoute(storage,id),value);}assert.throws(()=>gradeRoute('next','invalid'));
});
test('route series requires available track and playback, then reveals only answered details',()=>{
 const oldDoc=globalThis.document,oldStore=globalThis.localStorage,oldForm=globalThis.FormData;const map=new Map();
 class Element {constructor(tag){this.tag=tag;this.children=[];this.handlers={};this.textContent='';}append(...children){this.children.push(...children);}replaceChildren(...children){this.children=children;}setAttribute(){}addEventListener(key,fn){this.handlers[key]=fn;}}
 const host=new Element('section');globalThis.document={querySelector:()=>host,createElement:t=>new Element(t),createTextNode:text=>({textContent:text})};globalThis.localStorage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v)};globalThis.FormData=class{get(){return 'stops';}};
 try {mountRoutePractice([]);assert.match(host.children[0].textContent,/нужна локальная запись/);mountRoutePractice([{id:'6262b03f9a1fc4518889096db9471efa37a0d69999c70ecbda5f822c9362e453'}]);const player=host.children[2],section=host.children[4].children[0],form=section.children[0],result=section.children[1];assert.equal(form.children[1].disabled,true);assert.equal(result.children.length,0);player.handlers.ended();assert.equal(form.children[1].disabled,false);form.handlers.submit({preventDefault(){}});assert.match(result.children[1].textContent,/остановк/);mountRoutePractice([{id:'6262b03f9a1fc4518889096db9471efa37a0d69999c70ecbda5f822c9362e453'}]);assert.match(host.children[4].children[0].children[1].children[0].textContent,/Верно/);host.children[2].handlers.error();assert.equal(host.children[4].children[0].children[0].children[1].disabled,true);
 } finally {globalThis.document=oldDoc;globalThis.localStorage=oldStore;globalThis.FormData=oldForm;}
});

test('route repeat hides all earlier explanations and requires fresh uninterrupted playback',async()=>{
 const {encodeListeningBackup,decodeListeningBackup}=await import('../web/listening-backup.js');const oldDoc=globalThis.document,oldStore=globalThis.localStorage,oldForm=globalThis.FormData;const map=new Map();let answer='food';
 class Element{constructor(tag){this.tag=tag;this.children=[];this.handlers={};this.textContent='';this.currentTime=0;this.ended=false;}append(...xs){this.children.push(...xs);}replaceChildren(...xs){this.children=xs;}setAttribute(){}addEventListener(key,fn){this.handlers[key]=fn;}pause(){this.paused=true;}play(){return Promise.resolve();}}
 const host=new Element('section'),otherHost=new Element('section');globalThis.document={querySelector:key=>key==='#listening-country'?otherHost:host,createElement:t=>new Element(t),createTextNode:text=>({textContent:text})};globalThis.localStorage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v)};globalThis.FormData=class{get(){return answer;}};
 try{saveRoute(localStorage,'topic','food');saveRoute(localStorage,'next','sawaguchi');mountRoutePractice([{id:'6262b03f9a1fc4518889096db9471efa37a0d69999c70ecbda5f822c9362e453'}]);const player=host.children[2],sections=host.children[4].children,selected=sections[0],other=sections[1],form=selected.children[0],button=form.children[1],old=map.get('nihongo-listening-route-topic-v1'),otherResult=other.children[1].children[1].textContent;selected.children[2].handlers.click();assert.equal(button.disabled,true);assert.equal(selected.children[1].children.length,0);assert.equal(other.hidden,true);assert.equal(other.children[1].children.length,0);assert.equal(map.get('nihongo-listening-route-topic-v1'),old);assert.equal(decodeListeningBackup(encodeListeningBackup(localStorage)).results.length,2);
 player.handlers.ended();assert.equal(button.disabled,true);player.currentTime=0;player.handlers.play();player.currentTime=30;player.handlers.seeking();player.handlers.ended();assert.equal(button.disabled,true);player.currentTime=0;player.handlers.play();player.handlers.pause();player.handlers.ended();assert.equal(button.disabled,true);player.currentTime=0;player.handlers.play();mountCountryPractice([{id:'104ecd5d9fc1a7ab36033b187f2242ce4177c052dd29fd4f9fe4ddcd7bad0b09'}]);otherHost.children[2].handlers.click();player.handlers.ended();assert.equal(button.disabled,true);player.currentTime=0;player.handlers.play();player.ended=true;player.handlers.ended();assert.equal(button.disabled,false);answer='stops';form.handlers.submit({preventDefault(){}});assert.equal(readRoute(localStorage,'topic'),'stops');assert.equal(other.hidden,false);assert.equal(other.children[0].children[1].disabled,false);assert.equal(other.children[1].children[1].textContent,otherResult);assert.equal(readRoute(localStorage,'next'),'sawaguchi');selected.children[2].handlers.click();player.handlers.error();assert.equal(button.disabled,true);assert.equal(readRoute(localStorage,'topic'),'stops');
 }finally{globalThis.document=oldDoc;globalThis.localStorage=oldStore;globalThis.FormData=oldForm;}
});
