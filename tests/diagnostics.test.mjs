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
