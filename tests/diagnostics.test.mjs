import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getDiagnostic, getDiagnosticHistory, submitDiagnostic } from '../server/diagnostics.mjs';
import { createApp } from '../server/main.mjs';
import { readFileSync } from 'node:fs';

test('diagnostic records limited skill results, replays and rejects incomplete submissions', () => {
  const dir = mkdtempSync(join(tmpdir(),'nihongo-diagnostic-'));
  try {
    const db = join(dir,'diagnostics.sqlite');
    const diagnostic = getDiagnostic();
    assert.equal(diagnostic.items.length,5);
    assert.ok(diagnostic.items.every(item => !('answer' in item)));
    assert.match(diagnostic.coverage,/не определение уровня JLPT/);
    const answers = [
      {itemId:'topic',answer:'Это вода.'},{itemId:'negative',answer:'Это кошка.'},
      {itemId:'question',answer:'これは本ですか。'},{itemId:'also',answer:'То тоже вода.'},
      {itemId:'possession',answer:'книга друга'}
    ];
    assert.throws(() => submitDiagnostic(db,{clientId:'x',answers:answers.slice(0,4)}),RangeError);
    const result = submitDiagnostic(db,{clientId:'x',answers});
    assert.equal(result.correctCount,4);
    assert.equal(result.recommendedLessonId,'starter-negative-copula');
    assert.equal(submitDiagnostic(db,{clientId:'x',answers:[...answers].reverse()}).replayed,true);
    const changed = answers.map(x => ({...x})); changed[1].answer = 'Это не кошка.';
    assert.throws(() => submitDiagnostic(db,{clientId:'x',answers:changed}),{code:'ID_CONFLICT'});
    assert.equal(getDiagnosticHistory(db).length,1);
    assert.equal(getDiagnosticHistory(db)[0].recommendedLessonId,'starter-negative-copula');
    assert.equal(submitDiagnostic(db,{clientId:'y',answers:changed}).recommendedLessonId,null);
    assert.equal(getDiagnosticHistory(db).length,2);
  } finally {rmSync(dir,{recursive:true,force:true});}
});

test('diagnostic page labels the 12-topic comparison and links actual five lessons', () => {
  const html=readFileSync(new URL('../web/pages/diagnostics.html',import.meta.url),'utf8');
  assert.match(html,/<details class="diagnostic-map">/);
  for (let n=1;n<=12;n++) assert.match(html,new RegExp(`Урок ${n}\\.`));
  assert.match(html,/не диагностика всех 12 уроков/);
  assert.match(html,/3anet\.co\.jp/);
  for (const item of getDiagnostic().items) assert.ok(html.includes(`/course?lesson=${item.lessonId}`));
  assert.doesNotMatch(html,/карточ[екки]+\s*[:—-]?\s*(100|92|118|104|96|122|102)/i);
});

test('diagnostic HTTP flow validates and persists a result', async () => {
  const dir = mkdtempSync(join(tmpdir(),'nihongo-diagnostic-http-'));
  const app = createApp({dataRoot:dir});
  await new Promise(resolve => app.listen(0,'127.0.0.1',resolve));
  try {
    const base = `http://127.0.0.1:${app.address().port}`;
    const definition = await (await fetch(`${base}/api/v1/diagnostic`)).json();
    const invalid = await fetch(`${base}/api/v1/diagnostic/submit`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({clientId:'incomplete',answers:[]})});
    assert.equal(invalid.status,400);
    const answers = definition.items.map(item => ({itemId:item.id,answer:item.options[0]}));
    const response = await fetch(`${base}/api/v1/diagnostic/submit`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({clientId:'http',answers})});
    assert.equal(response.status,200);
    assert.equal((await (await fetch(`${base}/api/v1/diagnostic/history`)).json()).length,1);
  } finally {await new Promise(resolve => app.close(resolve)); rmSync(dir,{recursive:true,force:true});}
});

test('Minna 7–9 set is separate, versioned and links existing lessons',async()=>{
 const {getCurriculum}=await import('../server/curriculum.mjs');const dir=mkdtempSync(join(tmpdir(),'nihongo-diagnostic-79-'));const db=join(dir,'diagnostics.sqlite');
 try {
  const extra=getDiagnostic('minna-7-9-skills');assert.equal(extra.items.length,7);assert.match(extra.coverage,/выбором/);assert.match(extra.coverage,/аудирование/);assert.match(extra.coverage,/JLPT/);
  const lessonIds=new Set(getCurriculum().lessons.map(item=>item.id));assert.ok(extra.items.every(item=>lessonIds.has(item.lessonId) && !('answer' in item)));
  const answers=extra.items.map(item=>({itemId:item.id,answer:item.options[0]}));const result=submitDiagnostic(db,{clientId:'extra',diagnosticId:extra.id,answers});
  assert.equal(result.totalCount,7);assert.equal(result.version,'1');assert.ok(result.correctCount<7);assert.equal(submitDiagnostic(db,{clientId:'extra',diagnosticId:extra.id,answers}).replayed,true);
  assert.equal(getDiagnosticHistory(db).length,0);assert.equal(getDiagnosticHistory(db,extra.id).length,1);
  assert.throws(()=>getDiagnostic('unknown'),RangeError);
  assert.throws(()=>submitDiagnostic(db,{clientId:'extra',answers:[]}),RangeError);
 } finally {rmSync(dir,{recursive:true,force:true});}
});
test('diagnostic set routes reject invalid query and keep histories separate',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'nihongo-diagnostic-sets-http-'));const app=createApp({dataRoot:dir});await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{await new Promise(resolve=>app.close(resolve));rmSync(dir,{recursive:true,force:true});});
 const base=`http://127.0.0.1:${app.address().port}`,id='minna-7-9-skills';
 assert.equal((await fetch(`${base}/api/v1/diagnostic?set=unknown`)).status,400);
 assert.equal((await fetch(`${base}/api/v1/diagnostic?set=${id}&set=${id}`)).status,400);
 const extra=await (await fetch(`${base}/api/v1/diagnostic?set=${id}`)).json();const answers=extra.items.map(item=>({itemId:item.id,answer:item.options[0]}));
 const response=await fetch(`${base}/api/v1/diagnostic/submit`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({clientId:'second-set',diagnosticId:id,answers})});assert.equal(response.status,200);
 assert.equal((await (await fetch(`${base}/api/v1/diagnostic/history`)).json()).length,0);
 assert.equal((await (await fetch(`${base}/api/v1/diagnostic/history?set=${id}`)).json()).length,1);
});

test('Minna 11–12 set links eight lessons and leaves previous sets unchanged',async()=>{
 const {getCurriculum}=await import('../server/curriculum.mjs');const dir=mkdtempSync(join(tmpdir(),'nihongo-diagnostic-1112-'));const db=join(dir,'diagnostics.sqlite');
 try {
  const id='minna-11-12-skills',set=getDiagnostic(id);assert.equal(set.version,'1');assert.equal(set.items.length,8);
  assert.match(set.coverage,/аудирование/);assert.match(set.coverage,/письмо/);assert.match(set.coverage,/JLPT/);
  const ids=new Set(getCurriculum().lessons.map(item=>item.id));assert.ok(set.items.every(item=>ids.has(item.lessonId) && !('answer' in item)));
  const answers=['Два.','ふたり','紙を一枚','Дважды в неделю.','Двадцать минут.','学生ではありませんでした。','部屋は静かでした。','Эта книга.'];
  const entries=set.items.map((item,index)=>({itemId:item.id,answer:answers[index]}));
  const positions=new Set(set.items.map((item,index)=>item.options.indexOf(answers[index])));assert.deepEqual([...positions].sort(),[0,1,2]);
  const result=submitDiagnostic(db,{clientId:'set-1112',diagnosticId:id,answers:entries});assert.equal(result.correctCount,8);assert.equal(submitDiagnostic(db,{clientId:'set-1112',diagnosticId:id,answers:entries}).replayed,true);
  assert.equal(getDiagnosticHistory(db,id).length,1);assert.equal(getDiagnosticHistory(db,'minna-7-9-skills').length,0);assert.equal(getDiagnosticHistory(db).length,0);
  assert.equal(getDiagnostic().items.length,5);assert.equal(getDiagnostic('minna-7-9-skills').items.length,7);
 } finally {rmSync(dir,{recursive:true,force:true});}
});
test('Minna 11–12 diagnostic HTTP returns the selected set and separate history',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'nihongo-diagnostic-1112-http-'));const app=createApp({dataRoot:dir});await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{await new Promise(resolve=>app.close(resolve));rmSync(dir,{recursive:true,force:true});});
 const base=`http://127.0.0.1:${app.address().port}`,id='minna-11-12-skills';
 const set=await (await fetch(`${base}/api/v1/diagnostic?set=${id}`)).json();const answers=set.items.map(item=>({itemId:item.id,answer:item.options[0]}));
 const response=await fetch(`${base}/api/v1/diagnostic/submit`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({clientId:'http-1112',diagnosticId:id,answers})});assert.equal(response.status,200);assert.equal((await response.json()).totalCount,8);
 assert.equal((await (await fetch(`${base}/api/v1/diagnostic/history?set=${id}`)).json()).length,1);assert.equal((await (await fetch(`${base}/api/v1/diagnostic/history?set=minna-7-9-skills`)).json()).length,0);
});

test('early-topic diagnostic is separately versioned and recommends real prerequisite lessons',async()=>{
 const {getCurriculum}=await import('../server/curriculum.mjs');const dir=mkdtempSync(join(tmpdir(),'nihongo-diagnostic-early-'));const db=join(dir,'diagnostics.sqlite');
 try {
  const id='minna-1-6-10-skills',set=getDiagnostic(id);assert.equal(set.version,'1');assert.equal(set.items.length,8);
  assert.match(set.coverage,/близкую основу/);assert.match(set.coverage,/аудирование/);assert.match(set.coverage,/письмо/);assert.match(set.coverage,/JLPT/);
  const lessons=new Set(getCurriculum().lessons.map(item=>item.id));assert.ok(set.items.every(item=>lessons.has(item.lessonId) && !('answer' in item) && !('feedback' in item)));
  const answers=['Он студент.','Эта книга.','500 иен.','В половине восьмого.','На поезде.','Иду с другом в парк.','Что читают?','Под столом.'];
  assert.deepEqual([...new Set(set.items.map((item,index)=>item.options.indexOf(answers[index])))].sort(),[0,1,2]);
  const entries=set.items.map((item,index)=>({itemId:item.id,answer:answers[index]}));const result=submitDiagnostic(db,{clientId:'early',diagnosticId:id,answers:entries});assert.equal(result.correctCount,8);assert.equal(submitDiagnostic(db,{clientId:'early',diagnosticId:id,answers:entries}).replayed,true);
  for(const old of ['starter-skills','minna-7-9-skills','minna-11-12-skills']) assert.equal(getDiagnosticHistory(db,old).length,0);
  assert.equal(getDiagnosticHistory(db,id).length,1);
 } finally {rmSync(dir,{recursive:true,force:true});}
});
test('early-topic diagnostic HTTP preserves legacy history and validates selection',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'nihongo-diagnostic-early-http-'));const app=createApp({dataRoot:dir});await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{await new Promise(resolve=>app.close(resolve));rmSync(dir,{recursive:true,force:true});});
 const base=`http://127.0.0.1:${app.address().port}`,id='minna-1-6-10-skills';
 const legacy=await (await fetch(`${base}/api/v1/diagnostic`)).json(),oldAnswers=legacy.items.map(item=>({itemId:item.id,answer:item.options[0]}));
 const send=body=>fetch(`${base}/api/v1/diagnostic/submit`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 assert.equal((await send({clientId:'old',answers:oldAnswers})).status,200);
 const early=await (await fetch(`${base}/api/v1/diagnostic?set=${id}`)).json();const answers=early.items.map(item=>({itemId:item.id,answer:item.options[0]}));
 assert.equal((await send({clientId:'new',diagnosticId:id,answers})).status,200);
 assert.equal((await (await fetch(`${base}/api/v1/diagnostic/history`)).json()).length,1);
 assert.equal((await (await fetch(`${base}/api/v1/diagnostic/history?set=${id}`)).json()).length,1);
 const script=readFileSync(new URL('../web/diagnostics.js',import.meta.url),'utf8');assert.ok(script.includes("'minna-1-6-10-skills'"));
});

test('writing diagnostic separates correct, known errors and disputed without changing legacy history',async()=>{
 const {getCurriculum}=await import('../server/curriculum.mjs');const dir=mkdtempSync(join(tmpdir(),'nihongo-writing-diagnostic-'));const db=join(dir,'diagnostics.sqlite');
 try {
  const id='starter-transfer-writing',set=getDiagnostic(id);assert.equal(set.version,'1');assert.equal(set.items.length,7);assert.ok(set.items.every(item=>item.type==='input' && !('accepted' in item) && !('errors' in item) && !('feedback' in item)));
  const lessons=new Set(getCurriculum().lessons.map(item=>item.id));assert.ok(set.items.every(item=>lessons.has(item.lessonId)));
  const values=['それはみずですか？','りんご食べます','八時に起きます','りんごを食べません','部屋に本があります','本を買いたいです','別の表現'];
  const answers=set.items.map((item,index)=>({itemId:item.id,answer:values[index]}));
  const result=submitDiagnostic(db,{clientId:'writing',diagnosticId:id,answers});assert.equal(result.correctCount,5);assert.equal(result.gradedCount,6);assert.equal(result.totalCount,7);assert.equal(result.disputedCount,1);
  assert.equal(result.results.find(item=>item.itemId==='object').verdict,'incorrect');assert.match(result.results.find(item=>item.itemId==='object').feedback,/を/);
  assert.equal(result.results.find(item=>item.itemId==='frequency').verdict,'disputed');assert.equal(result.results.find(item=>item.itemId==='frequency').correct,null);assert.equal(result.recommendedLessonId,'starter-object-wo');
  assert.equal(submitDiagnostic(db,{clientId:'writing',diagnosticId:id,answers:[...answers].reverse()}).replayed,true);
  assert.throws(()=>submitDiagnostic(db,{clientId:'writing',diagnosticId:id,answers:answers.map((answer,index)=>index?answer:{...answer,answer:'それは水です'})}),{code:'ID_CONFLICT'});
  assert.equal(getDiagnosticHistory(db,id).length,1);assert.equal(getDiagnosticHistory(db).length,0);
  assert.throws(()=>submitDiagnostic(db,{clientId:'bad',diagnosticId:id,answers:answers.map((answer,index)=>index?answer:{...answer,answer:'x'.repeat(501)})}),RangeError);
 } finally {rmSync(dir,{recursive:true,force:true});}
});
test('writing diagnostic HTTP hides keys before submission and preserves disputed results',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'nihongo-writing-diagnostic-http-'));const app=createApp({dataRoot:dir});await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{await new Promise(resolve=>app.close(resolve));rmSync(dir,{recursive:true,force:true});});
 const base=`http://127.0.0.1:${app.address().port}`,id='starter-transfer-writing';const set=await (await fetch(`${base}/api/v1/diagnostic?set=${id}`)).json();
 assert.ok(set.items.every(item=>!('accepted' in item) && !('errors' in item)));
 const answers=set.items.map(item=>({itemId:item.id,answer:'неизвестный ответ'}));
 const response=await fetch(`${base}/api/v1/diagnostic/submit`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({clientId:'unknown',diagnosticId:id,answers})});assert.equal(response.status,200);const result=await response.json();
 assert.equal(result.gradedCount,0);assert.equal(result.disputedCount,7);assert.equal(result.correctCount,0);assert.equal(result.recommendedLessonId,null);
 assert.equal((await (await fetch(`${base}/api/v1/diagnostic/history?set=${id}`)).json()).length,1);
});

test('reading diagnostic exposes two Japanese texts but withholds translations and keys until grading',async()=>{
 const {getCurriculum}=await import('../server/curriculum.mjs');const dir=mkdtempSync(join(tmpdir(),'nihongo-reading-diagnostic-'));const db=join(dir,'diagnostics.sqlite');
 try {
  const id='starter-reading-comprehension',set=getDiagnostic(id);assert.equal(set.version,'1');assert.equal(set.passages.length,2);assert.equal(set.items.length,6);
  assert.ok(set.passages.every(item=>item.text && item.goal && !('translation' in item)));assert.ok(set.items.every(item=>!('answer' in item)&&!('feedback' in item)));
  const lessons=new Set(getCurriculum().lessons.map(item=>item.id));assert.ok(set.items.every(item=>lessons.has(item.lessonId) && set.passages.some(passage=>passage.id===item.passageId)));
  const answers=['О закрытии библиотеки сегодня и планах на завтра.','Завтра.','Нет.','От станции до школы.','На автобусе.','Нет, в восемь.'];
  const entries=set.items.map((item,index)=>({itemId:item.id,answer:answers[index]}));
  const result=submitDiagnostic(db,{clientId:'reading-test',diagnosticId:id,answers:entries});assert.equal(result.correctCount,6);assert.equal(result.translations.length,2);assert.ok(result.translations.every(item=>item.translation));
  assert.equal(submitDiagnostic(db,{clientId:'reading-test',diagnosticId:id,answers:entries}).replayed,true);assert.equal(getDiagnosticHistory(db,id).length,1);assert.equal(getDiagnosticHistory(db,'starter-transfer-writing').length,0);
 } finally {rmSync(dir,{recursive:true,force:true});}
});
test('reading diagnostic HTTP keeps pre-submit translation private and preserves legacy sets',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'nihongo-reading-diagnostic-http-'));const app=createApp({dataRoot:dir});await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{await new Promise(resolve=>app.close(resolve));rmSync(dir,{recursive:true,force:true});});
 const base=`http://127.0.0.1:${app.address().port}`,id='starter-reading-comprehension';const set=await (await fetch(`${base}/api/v1/diagnostic?set=${id}`)).json();
 assert.ok(!JSON.stringify(set).includes('translation'));const answers=set.items.map(item=>({itemId:item.id,answer:item.options[0]}));
 const response=await fetch(`${base}/api/v1/diagnostic/submit`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({clientId:'read-http',diagnosticId:id,answers})});assert.equal(response.status,200);assert.equal((await response.json()).translations.length,2);
 assert.equal((await (await fetch(`${base}/api/v1/diagnostic/history`)).json()).length,0);assert.equal((await (await fetch(`${base}/api/v1/diagnostic/history?set=${id}`)).json()).length,1);
});
test('listening set hides transcripts, grades independently and preserves earlier histories',()=>{
 const dir=mkdtempSync(join(tmpdir(),'nihongo-listening-diagnostic-'));const db=join(dir,'diagnostics.sqlite');try{
 const id='starter-listening-comprehension',set=getDiagnostic(id);assert.equal(set.version,'1');assert.equal(set.items.length,2);assert.ok(set.items.every(item=>item.audio && !('feedback' in item) && !('answer' in item)));assert.ok(!JSON.stringify(set).includes('来ました'));
 const answers=[{itemId:'vietnam',answer:'Вьетнам.'},{itemId:'indonesia',answer:'Индонезия.'}];const result=submitDiagnostic(db,{clientId:'listening',diagnosticId:id,answers});assert.equal(result.correctCount,2);assert.match(result.results[1].feedback,/インドネシアから来ました/);assert.equal(getDiagnosticHistory(db,id).length,1);assert.equal(getDiagnosticHistory(db).length,0);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('listening diagnostic cannot submit when local audio is missing',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'nihongo-listening-missing-'));const app=createApp({dataRoot:dir});await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));t.after(async()=>{await new Promise(resolve=>app.close(resolve));rmSync(dir,{recursive:true,force:true});});
 const base=`http://127.0.0.1:${app.address().port}`,id='starter-listening-comprehension';const set=await (await fetch(`${base}/api/v1/diagnostic?set=${id}`)).json();const answers=set.items.map(item=>({itemId:item.id,answer:item.options[0]}));const response=await fetch(`${base}/api/v1/diagnostic/submit`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({clientId:'no-audio',diagnosticId:id,answers})});assert.equal(response.status,503);assert.equal((await (await fetch(`${base}/api/v1/diagnostic/history?set=${id}`)).json()).length,0);
});

test('new listening diagnostic has two separate clips and keeps explanations until submission',()=>{
 const dir=mkdtempSync(join(tmpdir(),'nihongo-listening-details-'));const db=join(dir,'diagnostics.sqlite');try{
  const id='starter-listening-details',set=getDiagnostic(id);assert.equal(set.version,'1');assert.equal(set.items.length,3);
  assert.deepEqual([...new Set(set.items.map(item=>`${item.audio.start}-${item.audio.end}`))],['20.5-24.3','30.9-32.7']);
  assert.ok(set.items.every(item=>!('answer' in item)&&!('feedback' in item)));assert.doesNotMatch(JSON.stringify(set),/韓国から|ブラジルから/);
  const answers=['Из Кореи.','Из Бразилии.','Он приехал из неё.'].map((answer,index)=>({itemId:set.items[index].id,answer}));
  const result=submitDiagnostic(db,{clientId:'details',diagnosticId:id,answers});assert.equal(result.correctCount,3);assert.equal(result.version,'1');assert.match(result.results[0].feedback,/韓国から来ました/);assert.match(result.results[1].feedback,/ブラジルから来ました/);
  assert.equal(submitDiagnostic(db,{clientId:'details',diagnosticId:id,answers}).replayed,true);assert.equal(getDiagnosticHistory(db,id).length,1);assert.equal(getDiagnosticHistory(db,'starter-listening-comprehension').length,0);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('new listening diagnostic returns 503 without the verified audio',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'nihongo-listening-details-missing-'));const app=createApp({dataRoot:dir});await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));t.after(async()=>{await new Promise(resolve=>app.close(resolve));rmSync(dir,{recursive:true,force:true});});
 const base=`http://127.0.0.1:${app.address().port}`,id='starter-listening-details',set=await (await fetch(`${base}/api/v1/diagnostic?set=${id}`)).json();
 const response=await fetch(`${base}/api/v1/diagnostic/submit`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({clientId:'no-audio',diagnosticId:id,answers:set.items.map(item=>({itemId:item.id,answer:item.options[0]}))})});
 assert.equal(response.status,503);assert.equal((await (await fetch(`${base}/api/v1/diagnostic/history?set=${id}`)).json()).length,0);
});

test('listening UI requires each distinct clip once, including shared questions',async()=>{
 const {runInNewContext}=await import('node:vm');
 const script=readFileSync(new URL('../web/diagnostics.js',import.meta.url),'utf8');
 for(const id of ['starter-listening-details','starter-listening-comprehension']) {
  class Element {
   constructor(tag){this.tag=tag;this.children=[];this.handlers={};this.textContent='';this.value='';this.disabled=false;}
   append(...children){this.children.push(...children);} before(...children){this.beforeChildren=children;} replaceChildren(...children){this.children=children;}
   addEventListener(name,fn){this.handlers[name]=fn;} setAttribute(){} pause(){} play(){return Promise.resolve();}
   querySelector(selector){return selector==='button[type=submit]'?this.children.find(child=>child.type==='submit'):null;}
  }
  const form=new Element('form'),status=new Element('p'),history=new Element('div'),coverage=new Element('p'),map=new Element('details');history.parentElement=new Element('section');
  const section={querySelector:s=>({'form':form,'[data-diagnostic-status]':status,'[data-diagnostic-history]':history,'[data-diagnostic-coverage]':coverage,'.diagnostic-map':map}[s])};
  const context={document:{querySelector:()=>section,createElement:tag=>new Element(tag),createTextNode:text=>({textContent:text})},location:{search:`?set=${id}`},URLSearchParams,window:{history:{replaceState(){}}},fetch:async url=>({ok:true,json:async()=>url.includes('/history')?[]:getDiagnostic(id)}),crypto:{randomUUID:()=> 'id'}};
  runInNewContext(script,context);await new Promise(resolve=>setImmediate(resolve));
  const players=form.children.filter(item=>item.tag==='audio'),buttons=form.children.filter(item=>item.tag==='button' && item.type!=='submit'),submit=form.children.find(item=>item.type==='submit');
  assert.equal(players.length,2);assert.equal(buttons.length,2);assert.equal(submit.disabled,true);
  buttons[0].handlers.click();players[0].currentTime=getDiagnostic(id).items[0].audio.end;players[0].handlers.timeupdate();assert.equal(submit.disabled,true);
  buttons[1].handlers.click();players[1].currentTime=getDiagnostic(id).items[1].audio.end;players[1].handlers.timeupdate();assert.equal(submit.disabled,false);
  if(id==='starter-listening-details')assert.ok(form.children.some(item=>item.textContent==='Вопрос относится к реплике 1.'));
 }
});

test('introductory checkpoint hides keys, scores mixed results and keeps separate versioned history',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'nihongo-checkpoint-')),db=join(dir,'diagnostics.sqlite'),id='intro-curriculum-checkpoint';
 try {
  const set=getDiagnostic(id);assert.equal(set.version,'1');assert.equal(set.items.length,6);assert.match(set.coverage,/не официальный экзамен/);assert.match(set.coverage,/Время не измеряется/);assert.match(set.provenance.review,/независимая/);
  assert.ok(set.items.every(item=>!('answer' in item)&&!('accepted' in item)&&!('feedback' in item)&&!('errors' in item)));assert.ok(!JSON.stringify(set.passages).includes('translation'));
  const answers=[{itemId:'grammar-negative',answer:'これは新聞ではありません。'},{itemId:'grammar-also',answer:'То тоже книга на японском языке.'},{itemId:'reading-route',answer:'От школы до библиотеки.'},{itemId:'reading-action',answer:'Книгу на японском языке.'},{itemId:'write-question',answer:'これは雑誌です'},{itemId:'write-object',answer:'другой вариант'}];
  const result=submitDiagnostic(db,{diagnosticId:id,clientId:'checkpoint-one',answers});assert.equal(result.correctCount,4);assert.equal(result.gradedCount,5);assert.equal(result.disputedCount,1);assert.equal(result.results[4].verdict,'incorrect');assert.equal(result.results[5].verdict,'disputed');assert.equal(result.recommendedLessonId,'starter-question-ka');assert.equal(result.translations.length,1);
  assert.equal(submitDiagnostic(db,{diagnosticId:id,clientId:'checkpoint-one',answers}).replayed,true);assert.equal(getDiagnosticHistory(db,id).length,1);assert.equal(getDiagnosticHistory(db).length,0);
  const app=createApp({dataRoot:dir});await new Promise(r=>app.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>app.close(r)));const base=`http://127.0.0.1:${app.address().port}`;
  const publicSet=await (await fetch(`${base}/api/v1/diagnostic?set=${id}`)).json();assert.ok(!JSON.stringify(publicSet).includes('translation'));assert.equal((await (await fetch(`${base}/api/v1/diagnostic/history?set=${id}`)).json()).length,1);
 } finally {rmSync(dir,{recursive:true,force:true});}
});

test('checkpoint UI hides history and course map until the learner ends the attempt',async()=>{
 const {runInNewContext}=await import('node:vm');const script=readFileSync(new URL('../web/diagnostics.js',import.meta.url),'utf8'),id='intro-curriculum-checkpoint';
 class Element {constructor(tag){this.tag=tag;this.children=[];this.handlers={};this.textContent='';this.value='';this.disabled=false;this.hidden=false;}append(...children){this.children.push(...children);}before(...children){this.beforeChildren=children;}replaceChildren(...children){this.children=children;}addEventListener(name,fn){this.handlers[name]=fn;}setAttribute(){}querySelector(selector){return selector==='button[type=submit]'?this.children.find(child=>child.type==='submit'):null;}}
 const form=new Element('form'),status=new Element('p'),history=new Element('div'),coverage=new Element('p'),map=new Element('details');history.parentElement=new Element('section');
 const section={querySelector:s=>({'form':form,'[data-diagnostic-status]':status,'[data-diagnostic-history]':history,'[data-diagnostic-coverage]':coverage,'.diagnostic-map':map}[s])},calls=[];
 const context={document:{querySelector:()=>section,createElement:tag=>new Element(tag),createTextNode:text=>({textContent:text})},location:{search:`?set=${id}`},URLSearchParams,window:{history:{replaceState(){}}},fetch:async url=>{calls.push(url);return {ok:true,json:async()=>url.includes('/history')?[]:getDiagnostic(id)}},crypto:{randomUUID:()=> 'id'}};
 runInNewContext(script,context);await new Promise(r=>setImmediate(r));assert.equal(map.hidden,true);assert.equal(history.parentElement.hidden,true);assert.equal(calls.some(url=>url.includes('/history')),false);
 const stop=form.children.find(item=>item.textContent==='Прервать попытку и открыть историю');assert.ok(stop);await stop.handlers.click();assert.equal(history.parentElement.hidden,false);assert.equal(form.children.length,0);assert.ok(calls.some(url=>url.includes('/history')));assert.match(status.textContent,/прервана/);
});

test('independent long reading withholds keys and analysis, grades and isolates history',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'nihongo-long-diagnostic-')),db=join(dir,'diagnostics.sqlite'),id='independent-long-reading';
 const app=createApp({dataRoot:dir});await new Promise(r=>app.listen(0,'127.0.0.1',r));t.after(async()=>{await new Promise(r=>app.close(r));rmSync(dir,{recursive:true,force:true});});
 const base=`http://127.0.0.1:${app.address().port}`,set=await (await fetch(`${base}/api/v1/diagnostic?set=${id}`)).json();
 assert.equal(set.version,'1');assert.equal(set.items.length,5);assert.equal(set.passages.length,1);
 assert.ok(set.sources.every(item=>item.kind==='local' && item.status==='license_unverified'));
 assert.ok(!JSON.stringify(set).includes('translation') && !JSON.stringify(set).includes('analysis'));
 assert.ok(set.items.every(item=>!('answer' in item) && !('feedback' in item)));
 const answers=[{itemId:'photo-main',answer:'О подготовке к совместной поездке на фотовыставку и дороге туда.'},{itemId:'photo-reference',answer:'К фотоаппарату организаторов выставки.'},{itemId:'photo-order',answer:'Они сразу сели на автобус.'},{itemId:'photo-detail',answer:'Пятнадцать минут.'},{itemId:'photo-inference',answer:'Пять минут.'}];
 const send=()=>fetch(`${base}/api/v1/diagnostic/submit`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({clientId:'long-one',diagnosticId:id,answers})});
 const response=await send();assert.equal(response.status,200);const result=await response.json();
 assert.equal(result.correctCount,4);assert.equal(result.totalCount,5);assert.equal(result.results[1].correct,false);assert.match(result.results[1].feedback,/фотоаппарату Танаки/);
 assert.match(result.translations[0].translation,/9:55/);assert.match(result.translations[0].analysis,/そのカメラ/);assert.equal((await (await send()).json()).replayed,true);
 assert.equal((await (await fetch(`${base}/api/v1/diagnostic/history?set=${id}`)).json()).length,1);
 assert.equal((await (await fetch(`${base}/api/v1/diagnostic/history?set=starter-reading-comprehension`)).json()).length,0);
 assert.equal(getDiagnosticHistory(db).length,0);
});

test('independent long reading UI hides prior results until submission or explicit interruption',async()=>{
 const {runInNewContext}=await import('node:vm');const script=readFileSync(new URL('../web/diagnostics.js',import.meta.url),'utf8'),id='independent-long-reading';
 class Element {constructor(tag){this.tag=tag;this.children=[];this.handlers={};this.textContent='';this.value='';this.disabled=false;this.hidden=false;}append(...children){this.children.push(...children);}before(...children){this.beforeChildren=children;}replaceChildren(...children){this.children=children;}addEventListener(name,fn){this.handlers[name]=fn;}setAttribute(){}querySelector(selector){return selector==='button[type=submit]'?this.children.find(child=>child.type==='submit'):null;}}
 const form=new Element('form'),status=new Element('p'),history=new Element('div'),coverage=new Element('p'),map=new Element('details');history.parentElement=new Element('section');
 const section={querySelector:s=>({'form':form,'[data-diagnostic-status]':status,'[data-diagnostic-history]':history,'[data-diagnostic-coverage]':coverage,'.diagnostic-map':map}[s])},calls=[];
 const context={document:{querySelector:()=>section,createElement:tag=>new Element(tag),createTextNode:text=>({textContent:text})},location:{search:`?set=${id}`},URLSearchParams,window:{history:{replaceState(){}}},fetch:async url=>{calls.push(url);return {ok:true,json:async()=>url.includes('/history')?[]:getDiagnostic(id)}},crypto:{randomUUID:()=> 'id'}};
 runInNewContext(script,context);await new Promise(r=>setImmediate(r));assert.equal(map.hidden,true);assert.equal(history.parentElement.hidden,true);assert.equal(calls.some(url=>url.includes('/history')),false);
 const stop=form.children.find(item=>item.textContent==='Прервать попытку и открыть историю');assert.ok(stop);await stop.handlers.click();assert.equal(history.parentElement.hidden,false);assert.equal(form.children.length,0);assert.ok(calls.some(url=>url.includes('/history')));
});

test('order listening holds transcript and answers until submit; missing or corrupted audio blocks HTTP',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'nihongo-order-diagnostic-'));const app=createApp({dataRoot:dir});await new Promise(r=>app.listen(0,'127.0.0.1',r));t.after(async()=>{await new Promise(r=>app.close(r));rmSync(dir,{recursive:true,force:true});});
 const base=`http://127.0.0.1:${app.address().port}`,id='starter-listening-order-dialogue',set=await (await fetch(`${base}/api/v1/diagnostic?set=${id}`)).json();
 assert.equal(set.items.length,4);assert.ok(set.items.every(item=>item.audio.start===29.05 && item.audio.end===46 && !('answer' in item) && !('feedback' in item)));
 assert.doesNotMatch(`${set.title} ${set.coverage}`,/заказ|кофе|напит|температур/iu);
 assert.doesNotMatch(set.items.find(item=>item.id==='order-sequence').prompt,/кофе/iu);
 assert.ok(set.items.find(item=>item.id==='order-main').options.includes('Об оплате уже готового заказа.'));
 assert.ok(!('review' in set));assert.ok(!JSON.stringify(set).includes('ホット'));
 const answers=set.items.map(item=>({itemId:item.id,answer:item.options[0]}));
 const send=()=>fetch(`${base}/api/v1/diagnostic/submit`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({clientId:'order-no-file',diagnosticId:id,answers})});
 assert.equal((await send()).status,503);assert.equal((await (await fetch(`${base}/api/v1/diagnostic/history?set=${id}`)).json()).length,0);
 const fs=await import('node:fs/promises');const hash='e66cc470123455beb29fcd127e368c8ef0bfa1ad1045e61fab59c611a670628d';
 await fs.mkdir(join(dir,'audio-assets'));await fs.writeFile(join(dir,'audio-assets',`${hash}.mp3`),'x');
 await fs.writeFile(join(dir,'audio-playback.json'),JSON.stringify({schema:1,items:[{id:hash,title:'test',lessonId:'irodori-starter-06',mime:'audio/mpeg',bytes:1,attribution:'test',sourceUrl:'https://www.irodori.jpf.go.jp/en/worksheet/audio/starter_01.html',rights:{status:'verified_local',evidence:'test'},worksheetEvidence:'test'}]}));
 assert.equal((await send()).status,503);assert.equal((await (await fetch(`${base}/api/v1/diagnostic/history?set=${id}`)).json()).length,0);
});

test('order listening grading keeps its own history and reveals review after submission',()=>{
 const dir=mkdtempSync(join(tmpdir(),'nihongo-order-result-')),db=join(dir,'diagnostics.sqlite'),id='starter-listening-order-dialogue';try{
  const answers=[{itemId:'order-main',answer:'О заказе напитка и уточнении, каким его подать.'},{itemId:'order-drink',answer:'Кофе.'},{itemId:'order-choice',answer:'Горячий.'},{itemId:'order-sequence',answer:'Сотрудник уточняет: горячий или холодный.'}];
  const result=submitDiagnostic(db,{diagnosticId:id,clientId:'order-result',answers});assert.equal(result.correctCount,4);assert.match(result.translations[0].translation,/кофе/);assert.match(result.translations[0].analysis,/повторяют/);
  assert.equal(submitDiagnostic(db,{diagnosticId:id,clientId:'order-result',answers}).replayed,true);assert.equal(getDiagnosticHistory(db,id).length,1);assert.equal(getDiagnosticHistory(db,'starter-listening-details').length,0);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('order listening requires continuous playback, rejects seeking and resets completion',async()=>{
 const {runInNewContext}=await import('node:vm');const script=readFileSync(new URL('../web/diagnostics.js',import.meta.url),'utf8'),id='starter-listening-order-dialogue';
 class Element {constructor(tag){this.tag=tag;this.children=[];this.handlers={};this.textContent='';this.value='';this.disabled=false;this.hidden=false;this.currentTime=0;this.playbackRate=1;this.played={length:0};}append(...children){this.children.push(...children);}before(...children){this.beforeChildren=children;}replaceChildren(...children){this.children=children;}addEventListener(name,fn){this.handlers[name]=fn;}setAttribute(){}pause(){}play(){return Promise.resolve();}querySelector(selector){return selector==='button[type=submit]'?this.children.find(child=>child.type==='submit'):null;}}
 const form=new Element('form'),status=new Element('p'),history=new Element('div'),coverage=new Element('p'),map=new Element('details');history.parentElement=new Element('section');
 const section={querySelector:s=>({'form':form,'[data-diagnostic-status]':status,'[data-diagnostic-history]':history,'[data-diagnostic-coverage]':coverage,'.diagnostic-map':map}[s])};
 const context={document:{querySelector:()=>section,createElement:tag=>new Element(tag),createTextNode:text=>({textContent:text})},location:{search:`?set=${id}`},URLSearchParams,window:{history:{replaceState(){}}},fetch:async url=>({ok:true,json:async()=>url.includes('/history')?[]:getDiagnostic(id)}),crypto:{randomUUID:()=> 'id'}};
 runInNewContext(script,context);await new Promise(r=>setImmediate(r));
 const selector=form.beforeChildren.find(item=>item.tag==='select');const option=selector.children.find(item=>item.value===id);assert.equal(option.textContent,'Аудирование: учебный диалог');assert.doesNotMatch(coverage.textContent,/заказ|кофе|напит|температур/iu);
 const audio=form.children.find(item=>item.tag==='audio'),play=form.children.find(item=>item.textContent==='Прослушать реплику 1'),submit=form.children.find(item=>item.type==='submit');
 assert.equal(submit.disabled,true);play.handlers.click();audio.handlers.seeking();audio.handlers.seeked();audio.currentTime=46;audio.played={length:1,start:()=>40,end:()=>46};audio.handlers.timeupdate();assert.equal(submit.disabled,true);
 play.handlers.click();audio.handlers.seeking();audio.handlers.seeked();audio.currentTime=35;audio.handlers.seeking();audio.currentTime=46;audio.played={length:1,start:()=>29.05,end:()=>46};audio.handlers.timeupdate();assert.equal(submit.disabled,true);
 play.handlers.click();audio.handlers.seeking();audio.handlers.seeked();audio.currentTime=46;audio.played={length:1,start:()=>29.05,end:()=>46};audio.handlers.timeupdate();assert.equal(submit.disabled,false);
 play.handlers.click();assert.equal(submit.disabled,true);
});
