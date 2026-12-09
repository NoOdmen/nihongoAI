import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { getErrorSuggestions } from '../server/error-suggestions.mjs';
import { createApp } from '../server/main.mjs';

test('suggestions use recent specific errors, deduplicate words and exclude answers', () => {
  const dir = mkdtempSync(join(tmpdir(),'nihongo-suggestions-'));
  try {
    assert.deepEqual(getErrorSuggestions(dir).suggestions,[]);
    const db = new DatabaseSync(join(dir,'learner.sqlite'));
    db.exec('CREATE TABLE lesson_attempts (lesson_id TEXT, exercise_id TEXT, verdict TEXT, answer TEXT)');
    const insert = db.prepare('INSERT INTO lesson_attempts VALUES (?,?,?,?)');
    insert.run('starter-topic-copula','starter-topic-copula-1','incorrect','PRIVATE-ANSWER');
    insert.run('starter-negative-copula','starter-negative-copula-2','incorrect','PRIVATE-ANSWER');
    insert.run('starter-question-ka','starter-question-ka-2','incorrect','PRIVATE-ANSWER');
    insert.run('starter-question-ka','starter-question-ka-2','correct','PRIVATE-ANSWER');
    insert.run('other-lesson','starter-negative-copula-1','incorrect','PRIVATE-ANSWER');
    db.close();
    const result = getErrorSuggestions(dir);
    assert.deepEqual(result.suggestions.map(item => item.wordId),['hon']);
    assert.equal(result.suggestions[0].exerciseId,'starter-negative-copula-2');
    assert.match(result.coverage,/не доказывает/);
    assert.doesNotMatch(JSON.stringify(result),/PRIVATE-ANSWER/);
    const read = new DatabaseSync(join(dir,'learner.sqlite'),{readOnly:true});
    try {assert.equal(read.prepare('SELECT count(*) AS n FROM lesson_attempts').get().n,5);}
    finally {read.close();}
  } finally {rmSync(dir,{recursive:true,force:true});}
});

test('HTTP suggestions omit private answers and require explicit card addition', async () => {
  const dir = mkdtempSync(join(tmpdir(),'nihongo-suggestions-http-'));
  const db = new DatabaseSync(join(dir,'learner.sqlite'));
  db.exec('CREATE TABLE lesson_attempts (lesson_id TEXT, exercise_id TEXT, verdict TEXT, answer TEXT)');
  db.prepare('INSERT INTO lesson_attempts VALUES (?,?,?,?)').run('starter-topic-copula','starter-topic-copula-1','incorrect','PRIVATE-ANSWER'); db.close();
  const app = createApp({dataRoot:dir});
  await new Promise(resolve => app.listen(0,'127.0.0.1',resolve));
  try {
    const url = `http://127.0.0.1:${app.address().port}`;
    const response = await fetch(`${url}/api/v1/suggestions`);
    assert.equal(response.status,200);
    const body = await response.text();
    assert.doesNotMatch(body,/PRIVATE-ANSWER/);
    assert.equal(JSON.parse(body).suggestions[0].wordId,'hon');
    assert.equal((await (await fetch(`${url}/api/v1/reviews`)).json()).available,false);
    const add = await fetch(`${url}/api/v1/dictionary/review-card`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({wordId:'hon'})});
    assert.equal((await add.json()).added,true);
    assert.equal((await (await fetch(`${url}/api/v1/reviews`)).json()).card.id,'authored:dictionary:hon:jp-ru');
  } finally {await new Promise(resolve => app.close(resolve)); rmSync(dir,{recursive:true,force:true});}
});
