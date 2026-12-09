import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getReading, getReadingState, submitReading, listReadings } from '../server/reading.mjs';
import { searchDictionary } from '../server/dictionary.mjs';
import { createApp } from '../server/main.mjs';
import { getCurriculum } from '../server/curriculum.mjs';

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

test('all reading questions have unique IDs and linked glossary records', () => {
  const readings=listReadings(); assert.equal(readings.length,10);
  const words=new Set(searchDictionary().entries.map(item=>item.id)), seen=new Set();
  for(const item of readings) {
    const text=getReading(item.id);assert.equal(text.status,'review_needed');assert.ok(text.questions.length>=2);
    for(const question of text.questions) {assert.ok(!seen.has(question.id));seen.add(question.id);assert.equal(question.answer,undefined);}
    for(const line of text.passage) for(const segment of line.segments) if(/\p{Script=Han}/u.test(segment.text)) assert.ok(segment.reading);
    if(item.id.startsWith('starter-') && item.id!=='starter-two-books')assert.ok(text.glossary.every(word=>words.has(word.id))); else assert.ok(text.glossary.length);
  }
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
    assert.equal((await (await fetch(`${url}/list`)).json()).readings.length,10);
    const input={clientId:'new',readingId:'starter-library-schedule',questionId:'schedule-start',answer:'В семь.'};
    const send=()=>fetch(`${url}/attempt`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)});
    assert.equal((await (await send()).json()).attempt.verdict,'correct');
    assert.equal((await (await send()).json()).attempt.replayed,true);
    assert.equal((await (await fetch(`${url}?readingId=starter-library-schedule`)).json()).state.attempts.length,1);
    assert.equal((await (await fetch(url)).json()).state.attempts.length,1);
    assert.equal((await fetch(`${url}?readingId=missing`)).status,400);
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

test('new long readings retain question-specific history and explain answers', () => {
  const dir=mkdtempSync(join(tmpdir(),'nihongo-reading-long-')), db=join(dir,'reading.sqlite');
  try {
    for (const id of ['starter-library-plan','starter-book-request']) {
      const reading=getReading(id);
      assert.ok(reading.passage.length>=6);
      assert.equal(reading.questions.length,4);
      for (const [index,question] of reading.questions.entries()) {
        const result=submitReading(db,{clientId:`${id}-${index}`,readingId:id,questionId:question.id,answer:question.options[0]});
        assert.ok(result.feedback.length>20);
        assert.equal(result.questionId,question.id);
      }
      assert.equal(getReadingState(db,id).attempts.length,4);
    }
    assert.equal(getReadingState(db,'starter-two-books').attempts.length,0);
  } finally {rmSync(dir,{recursive:true,force:true});}
});


test('continuation readings support explicit Japanese variants and preserve incomplete answers without penalties', () => {
  const dir=mkdtempSync(join(tmpdir(),'nihongo-reading-text-')), db=join(dir,'reading.sqlite');
  try {
    for (const [id,qid,variants,incomplete] of [
      ['continuation-rain-event','rain-short',['市民会館で','しみんかいかんで'],'市民会館'],
      ['continuation-delivery-note','delivery-short',['午後五時までに','午後５時までに','ごごごじまでに'],'五時'],
    ]) {
      const reading=getReading(id), question=reading.questions.find(q=>q.id===qid);
      assert.equal(reading.questions.length,4); assert.equal(question.type,'text'); assert.equal(question.answers,undefined);
      assert.ok(reading.sources.length && reading.passage.every(line=>line.translation));
      for (const [i,answer] of variants.entries()) assert.equal(submitReading(db,{clientId:`${id}-${i}`,readingId:id,questionId:qid,answer}).verdict,'correct');
      const input={clientId:`${id}-partial`,readingId:id,questionId:qid,answer:incomplete};
      const result=submitReading(db,input); assert.equal(result.verdict,'disputed'); assert.match(result.feedback,/самостоятельной проверки/);
      assert.equal(submitReading(db,input).replayed,true); assert.equal(getReadingState(db,id).attempts.length,variants.length+1);
      assert.throws(()=>submitReading(db,{...input,clientId:'blank',answer:' '}),RangeError);
    }
  } finally {rmSync(dir,{recursive:true,force:true});}
});


test('passage dictionary links are authored exact entries for both routes', () => {
  const expected={ 'starter-two-books':['watashi','hon','mizu'], 'starter-library-plan':['tomodachi','toshokan','eki','hon'], 'continuation-rain-event':['kouen'], 'continuation-delivery-note':['jikan'] };
  for(const [id,ids] of Object.entries(expected)) {
    const segments=getReading(id).passage.flatMap(line=>line.segments);
    const links=segments.filter(segment=>segment.dictionary);
    assert.deepEqual(new Set(links.map(segment=>segment.dictionary.id)),new Set(ids));
    for(const segment of links) {
      const word=segment.dictionary;
      assert.equal(segment.text,word.japanese); assert.equal(segment.reading,word.reading);
      const found=searchDictionary(word.japanese).entries.find(entry=>entry.id===word.id);
      assert.ok(found); assert.equal(found.meaning,word.meaning); assert.equal(found.reading,word.reading);
    }
  }
  assert.ok(getReading('continuation-rain-event').passage.flatMap(x=>x.segments).some(x=>x.text==='雨' && !x.dictionary));
});


test('authored sentence breakdowns target exact sentences and available course lessons', () => {
  const lessons=new Set(getCurriculum().lessons.map(lesson=>lesson.id));
  const expected={
    'starter-two-books':['これは私の本です。'],
    'starter-library-plan':['駅で友達に会います。'],
    'starter-book-request':['田中さん、本を学校へ持ってきてください。'],
    'continuation-rain-event':['雨が降ったら、中止ではなく、市民会館で行います。','参加する人は、入り口で名前を書いてください。'],
    'continuation-delivery-note':['荷物は持ち帰りました。','電話の受付時間は午前九時から午後五時までです。']
  };
  for(const [id,sentences] of Object.entries(expected)) {
    const lines=getReading(id).passage.filter(line=>line.breakdown);
    assert.deepEqual(lines.map(line=>line.segments.map(segment=>segment.text).join('')),sentences);
    for(const line of lines) {assert.ok(line.breakdown.note.length>20); if(line.breakdown.lessonId) assert.ok(lessons.has(line.breakdown.lessonId));}
  }
  assert.ok(getReading('continuation-rain-event').passage.some(line=>!line.breakdown));
});

test('new long texts check main idea, details, sequence and inference independently', () => {
  const dir=mkdtempSync(join(tmpdir(),'nihongo-reading-new-long-')),db=join(dir,'reading.sqlite');
  try {
    const cases=[
      ['continuation-rainy-shopping',[
        ['shopping-main','О плане встречи и чтения.','О том, как изменился план перед встречей и что произошло потом.','Об отмене встречи с другом.'],
        ['shopping-choice',null,'Взять её из дома.','Купить её у станции.'],
        ['shopping-order',null,'Они пошли в библиотеку.','Они купили воду.'],
        ['shopping-inference',null,'Дождь шёл, а магазин был далеко от дома; воду можно было взять дома.','Магазин был закрыт.']]],
      ['continuation-work-schedule',[
        ['work-main',null,'Сообщить об изменении места и подготовке к собранию.','Отменить собрание и удалить материалы.'],
        ['work-detail',null,'В комнате на втором этаже.','В комнате на первом этаже.'],
        ['work-reference',null,'К ранее запланированной комнате на первом этаже.','К новой комнате на втором этаже.'],
        ['work-inference',null,'Только этаж: теперь второй; день и время сохраняются.','Только день: теперь понедельник.']]]
    ];
    for(const [id,questions] of cases){
      const reading=getReading(id);assert.equal(reading.status,'review_needed');assert.equal(reading.passage.length,8);
      assert.ok(reading.sources.every(item=>item.kind==='local' && item.status==='license_unverified'));
      assert.ok(reading.passage.every(line=>line.translation && line.segments.every(segment=>!/\p{Script=Han}/u.test(segment.text)||segment.reading)));
      assert.ok(reading.passage.filter(line=>line.breakdown).length>=2);
      assert.ok(reading.passage.flatMap(line=>line.segments).filter(segment=>segment.dictionary).length>=2);
      for(const [qid,,correct,wrong] of questions){
        assert.equal(submitReading(db,{clientId:`${qid}-correct`,readingId:id,questionId:qid,answer:correct}).verdict,'correct');
        const result=submitReading(db,{clientId:`${qid}-wrong`,readingId:id,questionId:qid,answer:wrong});
        assert.equal(result.verdict,'incorrect');assert.ok(result.feedback.length>20);
      }
      assert.equal(getReadingState(db,id).attempts.length,8);
    }
    assert.equal(getReadingState(db,'starter-two-books').attempts.length,0);
  } finally {rmSync(dir,{recursive:true,force:true});}
});
