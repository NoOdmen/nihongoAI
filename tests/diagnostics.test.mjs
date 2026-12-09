import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getDiagnostic, getDiagnosticHistory, submitDiagnostic } from '../server/diagnostics.mjs';
import { createApp } from '../server/main.mjs';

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
