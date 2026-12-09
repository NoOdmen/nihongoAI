import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
class Element {
 constructor(tag){this.tagName=tag;this.children=[];this.handlers={};this.value='';this.textContent='';this.disabled=false;}
 append(...items){this.children.push(...items);}
 before(...items){this.beforeItems=items;}
 replaceChildren(...items){this.children=items;}
 setAttribute(){}
 addEventListener(type,fn){this.handlers[type]=fn;}
 get selectedOptions(){return this.children.filter(child=>child.value===this.value).slice(0,1);}
}
async function fixture(enabled,answerOverride=null){
 const created=[];const anchor=new Element('section');const calls=[];
 const document={createElement:tag=>{const el=new Element(tag);created.push(el);return el;},querySelector:()=>anchor};
 const fetch=async(url,options)=>{calls.push({url,options});if(url.includes('status'))return {ok:true,json:async()=>({available:enabled,provider:'ollama'})};if(url.includes('curriculum'))return {ok:true,json:async()=>({lessons:[{id:'one',title:'Тема'}]})};const input=JSON.parse(options.body);return {ok:true,json:async()=>answerOverride ?? ({available:true,answer:'Ответ модели',unverified:true,grounding:{kind:input.lessonId?'authored_lesson':'none',lessonId:input.lessonId ?? null,sourceVerification:'not_checked'}})};};
 runInNewContext(await readFile(new URL('../web/tutor.js',import.meta.url),'utf8'),{document,fetch});
 await new Promise(resolve=>setImmediate(resolve));return {created,anchor,calls};
}
test('disabled tutor provides guidance and makes no generation request',async()=>{
 const {created,calls}=await fixture(false);const submit=created.find(el=>el.tagName==='button' && el.type==='submit');
 assert.equal(submit.disabled,true);assert.ok(created.some(el=>el.textContent.includes('NIHONGO_OLLAMA_ENABLED=1')));assert.equal(calls.some(call=>call.url.includes('/ask')),false);
});

test('withheld source claim is distinguished from model unavailability',async()=>{const {created}=await fixture(true,{available:false,reason:'unverified_source_claim'});created.find(el=>el.tagName==='textarea').value='Вопрос';await created.find(el=>el.tagName==='form').handlers.submit({preventDefault(){}});assert.ok(created.some(el=>el.textContent.includes('непроверенную ссылку или номер страницы')));assert.ok(!created.some(el=>el.textContent==='Ответ модели — не проверен'));});
test('enabled tutor submits only explicit question and context, labels unverified result',async()=>{
 const {created,calls}=await fixture(true);const form=created.find(el=>el.tagName==='form');const question=created.find(el=>el.tagName==='textarea');const select=created.find(el=>el.tagName==='select');question.value='Что такое は?';select.value='one';
 await form.handlers.submit({preventDefault(){}});
 const request=calls.find(call=>call.url.includes('/ask'));assert.deepEqual(JSON.parse(request.options.body),{question:'Что такое は?',lessonId:'one'});
 assert.ok(created.some(el=>el.textContent==='Ответ модели — не проверен'));assert.ok(created.some(el=>el.textContent==='Передан текст выбранного авторского урока: Тема. Источники и ответ не проверены.'));
});

test('ungrounded tutor answer is explicitly labeled without a lesson source',async()=>{
 const {created,calls}=await fixture(true);const form=created.find(el=>el.tagName==='form');const question=created.find(el=>el.tagName==='textarea');question.value='Что такое は?';
 await form.handlers.submit({preventDefault(){}});const request=calls.find(call=>call.url.includes('/ask'));assert.deepEqual(JSON.parse(request.options.body),{question:'Что такое は?'});
 assert.ok(created.some(el=>el.textContent==='Материал урока не передан; источники и ответ не проверены.'));
});
