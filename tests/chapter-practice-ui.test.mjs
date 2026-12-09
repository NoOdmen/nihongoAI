import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

class Node {
  constructor(tag='div',text=''){this.tag=tag;this.textContent=text;this.children=[];this.handlers={};this.hidden=false;this.disabled=false;this.value='';}
  append(...items){this.children.push(...items);}
  replaceChildren(...items){this.children=items;}
  setAttribute(){}
  focus(){this.focused=true;}
  scrollIntoView(){this.scrolled=true;}
  addEventListener(name,fn){this.handlers[name]=fn;}
  async fire(name,event={preventDefault(){}}){return await this.handlers[name](event);}
}
const walk=node=>[node,...node.children.filter(x=>x instanceof Node).flatMap(walk)];
async function harness(fetcher,store=new Map(),offlineStore=null,locksAvailable=true){
  const source=await readFile(new URL('../web/lesson.js',import.meta.url),'utf8');
  const snippet=source.slice(source.indexOf('const practicePanel='),source.indexOf('const requestedPractice='));
  const nodes={'#chapter-practice':new Node(),'#chapter-practice-status':new Node(),'#chapter-practice-content':new Node(),'#course-lesson-view':new Node()};
  let sequence=0;
  const ctx={fetch:fetcher,offlineLockAvailable:()=>locksAvailable,crypto:{randomUUID:()=>`id-${++sequence}`},sessionStorage:{getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)},document:{createElement:tag=>new Node(tag)},$lesson:key=>nodes[key],make:(tag,text)=>new Node(tag,text)};
  if(offlineStore){ctx.createPracticeOffline=()=>offlineStore;ctx.localStorage={};}
  const chapterIds=source.slice(source.indexOf('const baseChapterIds ='),source.indexOf('function showChapters()'));
  runInNewContext(chapterIds+snippet+';globalThis.openPractice=showPractice;globalThis.openLesson=showCourseLesson;',ctx);
  ctx.openPractice('places');await new Promise(ok=>setImmediate(ok));
  return {nodes,store,openLesson:ctx.openLesson,openPractice:ctx.openPractice};
}
const response=value=>({ok:true,json:async()=>value});

test('lesson controls are hidden for practice and restored when returning to the course',async()=>{
  const h=await harness(async()=>response({tasks:[{id:'task',version:'1',prompt:'Вопрос'}],attempts:[]}));
  assert.equal(h.nodes['#course-lesson-view'].hidden,true);
  assert.equal(h.nodes['#chapter-practice'].hidden,false);
  h.openLesson();
  assert.equal(h.nodes['#course-lesson-view'].hidden,false);
  assert.equal(h.nodes['#chapter-practice'].hidden,true);
  h.openPractice('places');
  assert.equal(h.nodes['#course-lesson-view'].hidden,true);
  assert.equal(h.nodes['#chapter-practice'].hidden,false);
});
test('practice UI separates hint, result and a new attempt',async()=>{
  const sent=[];
  const h=await harness(async(url,options)=>{
    const body=options ? JSON.parse(options.body) : null;sent.push({url,body});
    if(url.includes('?'))return response({tasks:[{id:'task',version:'1',prompt:'Вопрос'}],attempts:[]});
    if(url.endsWith('/hint'))return response({hint:'Подсказка'});
    return response({attempt:{verdict:'correct',feedback:'Верно',hintUsed:true}});
  });
  const all=()=>walk(h.nodes['#chapter-practice-content']);
  const textarea=all().find(node=>node.tag==='textarea');textarea.value='ответ';
  const button=text=>all().find(node=>node.tag==='button' && node.textContent===text);
  await button('Показать подсказку').fire('click');assert.ok(all().some(node=>node.textContent==='Подсказка'));
  await all().find(node=>node.tag==='form').fire('submit');
  assert.ok(all().some(node=>node.textContent==='С подсказкой в этой попытке.'));
  assert.equal(sent[1].body.clientId,sent[2].body.clientId);
  await button('Новая попытка').fire('click');assert.equal(textarea.value,'');assert.equal(button('Проверить ответ').hidden,false);
});
test('reload shows recent persisted attempts and bounded chapter history',async()=>{
  const old={clientId:'old',taskId:'task',answer:'a',verdict:'correct',feedback:'Верно',hintUsed:false};
  const h=await harness(async()=>response({tasks:[{id:'task',version:'1',prompt:'Вопрос'}],attempts:[old],totalAttempts:71,historyLimit:50}));
  const all=walk(h.nodes['#chapter-practice-content']);
  assert.ok(all.some(node=>node.textContent.includes('Всего попыток в главе: 71')));
  assert.ok(all.some(node=>node.textContent.includes('Без подсказки в этой попытке.')));
});
test('a saved hint attempt is restored only when the user asks again',async()=>{
  const store=new Map();const sent=[];
  const first=await harness(async(url,options)=>{
    if(url.includes('?'))return response({tasks:[{id:'task',version:'1',prompt:'Вопрос'}],attempts:[]});
    sent.push(JSON.parse(options.body));throw new Error('lost response');
  },store);
  const hintButton=()=>walk(first.nodes['#chapter-practice-content']).find(node=>node.tag==='button' && node.textContent==='Показать подсказку');
  await hintButton().fire('click');
  const second=await harness(async(url,options)=>{
    if(url.includes('?'))return response({tasks:[{id:'task',version:'1',prompt:'Вопрос'}],attempts:[]});
    sent.push(JSON.parse(options.body));return response({hint:'Снова подсказка'});
  },store);
  let nodes=walk(second.nodes['#chapter-practice-content']);
  assert.ok(!nodes.some(node=>node.textContent==='Снова подсказка'));
  await nodes.find(node=>node.tag==='button' && node.textContent==='Показать подсказку').fire('click');
  nodes=walk(second.nodes['#chapter-practice-content']);assert.ok(nodes.some(node=>node.textContent==='Снова подсказка'));
  assert.equal(sent[0].clientId,sent[1].clientId);
});
test('practice UI distinguishes network and server failures',async()=>{
  const offline=await harness(async()=>{throw new Error('offline');});
  assert.match(offline.nodes['#chapter-practice-status'].textContent,/связаться/);
  const failure=await harness(async()=>({ok:false,status:500}));
  assert.match(failure.nodes['#chapter-practice-status'].textContent,/временно/);
});

test('offline queue controls refresh immediately after saving an answer',async()=>{
 const data={packs:[{chapterId:'places',tasks:[{id:'task',version:'1',prompt:'Вопрос',hint:'Подсказка'}]}],events:[]};
 const offlineStore={read:()=>data,enqueue:async event=>{const saved={...event,status:'pending'};data.events.push(saved);return saved;}};
 const h=await harness(async()=>{throw new Error('offline');},new Map(),offlineStore);const all=()=>walk(h.nodes['#chapter-practice-content']);
 const send=all().find(node=>node.textContent==='Отправить ответы практики всех глав');assert.equal(send.disabled,true);
 all().find(node=>node.tag==='textarea').value='ответ';await all().find(node=>node.tag==='form').fire('submit');
 assert.equal(send.disabled,false);assert.ok(all().some(node=>node.textContent.includes('Ожидают отправки: 1')));assert.ok(!all().some(node=>node.textContent.includes('Отклонённые ответы сохранены')));
});

test('manual replay refreshes history without losing draft or send report',async()=>{
 let calls=0;const offlineStore={read:()=>({packs:[],events:[{chapterId:'places',status:'pending',answer:'queued'}]}),replay:async()=>({sent:1,blocked:0})};
 const h=await harness(async()=>{calls++;return response({tasks:[{id:'task',version:'1',prompt:'Вопрос'}],attempts:calls===1?[]:[{taskId:'task',version:'1',verdict:'correct',feedback:'Верно',hintUsed:true}],totalAttempts:calls===1?0:1,historyLimit:50});},new Map(),offlineStore);
 const all=()=>walk(h.nodes['#chapter-practice-content']);const input=all().find(node=>node.tag==='textarea');input.value='Несохранённый текст';
 await all().find(node=>node.textContent==='Отправить ответы практики всех глав').fire('click');
 assert.equal(input.value,'Несохранённый текст');assert.ok(all().some(node=>node.textContent.includes('Всего попыток в главе: 1')));assert.ok(all().some(node=>node.textContent.includes('С подсказкой в этой попытке.')));assert.ok(all().some(node=>node.textContent.includes('Отправлено: 1')));
});


test('offline practice explains missing locking and disables unsafe controls',async()=>{
 const data={packs:[{chapterId:'places',tasks:[{id:'task',version:'1',prompt:'Вопрос',hint:'Подсказка'}]}],events:[{chapterId:'places',taskId:'task',expectedVersion:'1',status:'pending',answer:'сохранён'}]};let writes=0;
 const store={read:()=>data,enqueue:async()=>writes++,replay:async()=>writes++};const h=await harness(async()=>{throw new Error('offline');},new Map(),store,false);const nodes=walk(h.nodes['#chapter-practice-content']);
 for(const label of ['Скачать практику главы','Отправить ответы практики всех глав','Сохранить ответ'])assert.equal(nodes.find(node=>node.textContent===label).disabled,true);
 assert.ok(nodes.some(node=>node.textContent.includes('блокировку между вкладками')));assert.equal(writes,0);assert.equal(data.events[0].answer,'сохранён');
});

test('practice deep link focuses exact task and handles unknown task safely',async()=>{const tasks=[{id:'one',version:'1',prompt:'Первое'},{id:'two',version:'1',prompt:'Второе'},{id:'three',version:'1',prompt:'Третье'}];const h=await harness(async()=>response({tasks,attempts:[]}));h.openPractice('places','two');await new Promise(ok=>setImmediate(ok));const sections=walk(h.nodes['#chapter-practice-content']).filter(node=>node.tag==='section' && node.children.some(child=>child.textContent==='Второе'));assert.equal(sections.length,1);assert.equal(sections[0].focused,true);assert.equal(sections[0].scrolled,true);assert.equal(walk(h.nodes['#chapter-practice-content']).filter(node=>node.focused).length,1);h.openPractice('places','missing');await new Promise(ok=>setImmediate(ok));assert.match(h.nodes['#chapter-practice-status'].textContent,/не найдено/);assert.ok(walk(h.nodes['#chapter-practice-content']).some(node=>node.textContent==='Первое'));});
