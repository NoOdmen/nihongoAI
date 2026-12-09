import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getReading, getReadingState, submitReading } from '../server/reading.mjs';
import { createApp } from '../server/main.mjs';

test('reading separates ruby segments, translations and question keys', () => {
  const reading = getReading();
  assert.equal(reading.status,'review_needed');
  assert.ok(reading.sources.length && reading.glossary.length);
  assert.ok(reading.passage.every(line => line.translation && line.segments.length));
  for (const line of reading.passage) for (const segment of line.segments) {
    if (/\p{Script=Han}/u.test(segment.text)) assert.ok(segment.reading);
  }
  assert.ok(reading.questions.every(item => !('answer' in item) && !('feedback' in item)));
});

test('reading HTTP returns passage and persists responses', async () => {
  const dir = mkdtempSync(join(tmpdir(),'nihongo-reading-http-'));
  const app = createApp({dataRoot:dir});
  await new Promise(resolve => app.listen(0,'127.0.0.1',resolve));
  try {
    const url = `http://127.0.0.1:${app.address().port}/api/v1/reading`;
    assert.equal((await (await fetch(url)).json()).reading.id,'starter-two-books');
    const payload={clientId:'http',questionId:'owner',answer:'Моя'};
    const response = await fetch(`${url}/attempt`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
    assert.equal((await response.json()).attempt.verdict,'correct');
    assert.equal((await (await fetch(url)).json()).state.attempts.length,1);
  } finally {await new Promise(resolve => app.close(resolve)); rmSync(dir,{recursive:true,force:true});}
});

test('attempts persist and replay without duplicating or altering previous results', () => {
  const dir = mkdtempSync(join(tmpdir(),'nihongo-reading-'));
  const db = join(dir,'reading.sqlite');
  try {
    const attempt = {clientId:'one',questionId:'owner',answer:'Друга'};
    assert.equal(submitReading(db,attempt).verdict,'incorrect');
    assert.equal(submitReading(db,attempt).replayed,true);
    assert.throws(() => submitReading(db,{...attempt,answer:'Моя'}),{code:'ID_CONFLICT'});
    assert.throws(() => submitReading(db,{clientId:'bad',questionId:'owner',answer:'invalid'}),RangeError);
    assert.equal(submitReading(db,{clientId:'two',questionId:'owner',answer:'Моя'}).verdict,'correct');
    assert.equal(getReadingState(db).attempts.length,2);
  } finally {rmSync(dir,{recursive:true,force:true});}
});
