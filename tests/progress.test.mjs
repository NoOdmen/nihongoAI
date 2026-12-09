import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { getProgress } from '../server/progress.mjs';
import { submitAttempt } from '../server/lesson.mjs';
import { rateReview } from '../server/reviews.mjs';

test('empty progress is read-only and shows no invented percentage',()=>{
  const dir=mkdtempSync(join(tmpdir(),'nihongo-progress-'));
  try {const result=getProgress(dir,new Date(2026,0,10,12)); assert.equal(result.attempts.total,0); assert.equal(result.attempts.accuracyPercent,null); assert.equal(result.reviews.total,0); assert.equal(result.lessons.every(item=>!item.completed),true); assert.equal(existsSync(join(dir,'learner.sqlite')),false); assert.equal(existsSync(join(dir,'reviews.sqlite')),false);}
  finally {rmSync(dir,{recursive:true,force:true});}
});
test('statistics count verdicts honestly and completion uses current version',()=>{
  const dir=mkdtempSync(join(tmpdir(),'nihongo-progress-')); const dbPath=join(dir,'learner.sqlite');
  try {
    submitAttempt(dbPath,{clientId:'a',exerciseId:'choice',answer:'Это книга?'});
    submitAttempt(dbPath,{clientId:'b',exerciseId:'choice',answer:'Это книга.'});
    submitAttempt(dbPath,{clientId:'c',exerciseId:'open',answer:'private-unrecognized'});
    submitAttempt(dbPath,{clientId:'d',exerciseId:'open',answer:'これは本ですか'});
    submitAttempt(dbPath,{clientId:'d',exerciseId:'open',answer:'これは本ですか'});
    writeFileSync(join(dir,'anki-cards.json'),JSON.stringify({cards:[{id:'secret-card',deck:'deck',front:'private front',back:'private back'}]}));
    rateReview(dir,{id:'secret-card',clientId:'review-id',rating:'good'});
    let progress=getProgress(dir);
    assert.deepEqual(progress.attempts,{correct:2,incorrect:1,disputed:1,other:0,total:4,accuracyPercent:67});
    assert.equal(progress.today.attempts,4); assert.equal(progress.today.reviews,1); assert.equal(progress.reviews.total,1);
    assert.equal(progress.lessons.find(item=>item.id==='desuka-prototype').completed,true);
    assert.doesNotMatch(JSON.stringify(progress),/private|secret-card|review-id/);
    const db=new DatabaseSync(dbPath); try {db.prepare("UPDATE lesson_attempts SET lesson_version='old' WHERE client_id='d'").run();} finally {db.close();}
    progress=getProgress(dir); const pilot=progress.lessons.find(item=>item.id==='desuka-prototype');
    assert.equal(pilot.completed,false); assert.equal(pilot.completedExercises,1);
  } finally {rmSync(dir,{recursive:true,force:true});}
});
test('disputed-only activity has no accuracy denominator and local day grouping is explicit',()=>{
  const dir=mkdtempSync(join(tmpdir(),'nihongo-progress-')); const path=join(dir,'learner.sqlite');
  try {submitAttempt(path,{clientId:'x',exerciseId:'open',answer:'uncertain'});
    const db=new DatabaseSync(path); try {db.prepare('UPDATE lesson_attempts SET created_at=?').run(new Date(2026,3,7,23,59).toISOString());} finally {db.close();}
    const progress=getProgress(dir,new Date(2026,3,8,12));
    assert.equal(progress.attempts.accuracyPercent,null); assert.equal(progress.attempts.disputed,1);
    assert.equal(progress.activity.find(day=>day.date==='2026-04-07').attempts,1); assert.equal(progress.today.attempts,0);
  } finally {rmSync(dir,{recursive:true,force:true});}
});

test('progress HTTP endpoint exposes aggregates and not attempt text', async t => {
  const {createApp} = await import('../server/main.mjs');
  const dir=mkdtempSync(join(tmpdir(),'nihongo-progress-http-'));
  submitAttempt(join(dir,'learner.sqlite'),{clientId:'http-test',exerciseId:'open',answer:'private response'});
  const server=createApp({dataRoot:dir}); await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));rmSync(dir,{recursive:true,force:true});});
  const response=await fetch(`http://127.0.0.1:${server.address().port}/api/v1/progress`);
  assert.equal(response.status,200); const data=await response.json();
  assert.equal(data.attempts.disputed,1); assert.equal(data.attempts.accuracyPercent,null);
  assert.doesNotMatch(JSON.stringify(data),/private response|http-test/);
});

test('task breakdown aggregates persisted lesson, reading, kana and writing without answer text',async()=>{
 const {submitReading}=await import('../server/reading.mjs');const {submitKana}=await import('../server/kana.mjs');const {submitWriting}=await import('../server/writing.mjs');
 const dir=mkdtempSync(join(tmpdir(),'nihongo-breakdown-'));
 try {
  submitAttempt(join(dir,'learner.sqlite'),{clientId:'lesson-1',exerciseId:'choice',answer:'Это книга?'});
  submitReading(join(dir,'reading.sqlite'),{clientId:'reading-1',questionId:'owner',answer:'Моя'});
  submitKana(join(dir,'kana.sqlite'),{clientId:'kana-1',script:'hiragana',character:'あ',answer:'i'});
  submitWriting(join(dir,'writing.sqlite'),{clientId:'writing-1',taskId:'eat-polite',answer:'private-unrecognized'});
  const progress=getProgress(dir),group=id=>progress.breakdown.find(item=>item.id===id);
  assert.equal(group('lesson').total,1);assert.equal(group('lesson').skills[0].id,'question-ka');
  assert.deepEqual(group('reading').tasks[0],{id:'owner',total:1,correct:1,incorrect:0,disputed:0,other:0});
  assert.equal(group('kana').tasks[0].incorrect,1);assert.equal(group('writing').tasks[0].disputed,1);
  assert.equal(progress.attempts.total,1);assert.doesNotMatch(JSON.stringify(progress),/private-unrecognized|writing-1/);
 } finally {rmSync(dir,{recursive:true,force:true});}
});
test('empty and unreadable task stores have distinct status without creating databases',()=>{
 const dir=mkdtempSync(join(tmpdir(),'nihongo-breakdown-empty-'));
 try {
  let progress=getProgress(dir);assert.equal(progress.breakdown.find(item=>item.id==='kana').status,'no_data');assert.equal(existsSync(join(dir,'kana.sqlite')),false);
  writeFileSync(join(dir,'writing.sqlite'),'not a sqlite database');progress=getProgress(dir);
  assert.equal(progress.breakdown.find(item=>item.id==='writing').status,'unavailable');assert.equal(progress.breakdown.find(item=>item.id==='reading').status,'no_data');
 } finally {rmSync(dir,{recursive:true,force:true});}
});

test('kanji readings and chapter practice report actual attempts separately by version and hint',async()=>{
 const {submitKanji}=await import('../server/kanji.mjs');const {submitChapterPractice,revealChapterHint}=await import('../server/chapter-practice.mjs');
 const dir=mkdtempSync(join(tmpdir(),'nihongo-progress-extra-')),learner=join(dir,'learner.sqlite'),kanji=join(dir,'kanji.sqlite');
 try {
  submitKanji(kanji,{clientId:'secret-kanji-id',wordId:'hon',answer:'ほん'});submitKanji(kanji,{clientId:'kanji-wrong',wordId:'hon',answer:'ねこ'});
  const base={taskId:'chapter-sentences-transfer-1',expectedVersion:'1'};
  submitChapterPractice(learner,{...base,clientId:'independent',answer:'それは本ですか'});
  revealChapterHint(learner,{...base,clientId:'assisted'});submitChapterPractice(learner,{...base,clientId:'assisted',answer:'それはほんですか'});
  submitChapterPractice(learner,{...base,clientId:'disputed',answer:'private-unrecognized'});
  submitChapterPractice(learner,{...base,clientId:'old',answer:'それは本です'});
  const db=new DatabaseSync(learner);try{db.prepare('UPDATE chapter_practice_attempts SET version=? WHERE client_id=?').run('old','old');}finally{db.close();}
  const result=getProgress(dir),group=result.breakdown.find(item=>item.id==='kanji'),chapter=result.chapterPractice.chapters.find(item=>item.id==='sentences');
  assert.equal(group.total,2);assert.equal(group.tasks[0].id,'本 — книга');assert.equal(chapter.title,'Простые высказывания');assert.equal(group.tasks[0].correct,1);assert.equal(group.tasks[0].incorrect,1);
  assert.deepEqual(chapter.current,{total:3,independentCorrect:1,assistedCorrect:1,incorrect:0,disputed:1,other:0});
  assert.deepEqual(chapter.previous,{total:1,independentCorrect:0,assistedCorrect:0,incorrect:1,disputed:0,other:0});
  assert.equal(result.today.attempts,0);assert.doesNotMatch(JSON.stringify(result),/private-unrecognized|secret-kanji-id|independent"/);
 } finally {rmSync(dir,{recursive:true,force:true});}
});
test('new progress sources distinguish missing, old schema and damaged data without creating stores',()=>{
 const dir=mkdtempSync(join(tmpdir(),'nihongo-progress-old-'));
 try {
  let result=getProgress(dir);assert.equal(result.chapterPractice.status,'no_data');assert.equal(result.breakdown.find(item=>item.id==='kanji').status,'no_data');assert.equal(existsSync(join(dir,'kanji.sqlite')),false);
  const old=new DatabaseSync(join(dir,'learner.sqlite'));old.exec('CREATE TABLE legacy_data(value TEXT)');old.close();
  result=getProgress(dir);assert.equal(result.chapterPractice.status,'no_data');
  writeFileSync(join(dir,'kanji.sqlite'),'not sqlite');result=getProgress(dir);assert.equal(result.breakdown.find(item=>item.id==='kanji').status,'unavailable');
  const malformed=new DatabaseSync(join(dir,'learner.sqlite'));malformed.exec('CREATE TABLE chapter_practice_attempts(wrong TEXT)');malformed.close();
  result=getProgress(dir);assert.equal(result.chapterPractice.status,'unavailable');
 } finally {rmSync(dir,{recursive:true,force:true});}
});


test('unknown historical chapter and kanji identifiers are not returned',async()=>{
 const {submitKanji}=await import('../server/kanji.mjs');const {submitChapterPractice}=await import('../server/chapter-practice.mjs');
 const dir=mkdtempSync(join(tmpdir(),'nihongo-progress-unknown-'));
 try {
  const kanji=join(dir,'kanji.sqlite'),learner=join(dir,'learner.sqlite');
  submitKanji(kanji,{clientId:'k',wordId:'hon',answer:'ほん'});
  submitChapterPractice(learner,{clientId:'p',taskId:'chapter-sentences-transfer-1',expectedVersion:'1',answer:'それは本ですか'});
  for(const [path,sql] of [[kanji,"UPDATE kanji_attempts SET word_id='secret-unknown-id'"],[learner,"UPDATE chapter_practice_attempts SET chapter_id='secret-unknown-id'"]]) {const db=new DatabaseSync(path);try{db.exec(sql);}finally{db.close();}}
  const result=getProgress(dir);assert.equal(result.breakdown.find(item=>item.id==='kanji').tasks[0].id,'Неизвестное слово из старой записи');
  assert.equal(result.chapterPractice.chapters[0].title,'Неизвестная глава из старой записи');assert.equal(result.chapterPractice.chapters[0].id,null);
  assert.doesNotMatch(JSON.stringify(result),/secret-unknown-id/);
 } finally {rmSync(dir,{recursive:true,force:true});}
});

test('skill map separates assistance, disputes, repeated tasks and current versions without private data', async()=>{
 const {submitChapterPractice,revealChapterHint}=await import('../server/chapter-practice.mjs');
 const dir=mkdtempSync(join(tmpdir(),'nihongo-skill-map-')),path=join(dir,'learner.sqlite');
 try {
  submitAttempt(path,{clientId:'lesson-private-id',exerciseId:'choice',answer:'Это книга?'});
  const task={taskId:'chapter-sentences-transfer-1',expectedVersion:'1'};
  submitChapterPractice(path,{...task,clientId:'i',answer:'それは本ですか'});
  revealChapterHint(path,{...task,clientId:'h'});submitChapterPractice(path,{...task,clientId:'h',answer:'それは本ですか'});
  submitChapterPractice(path,{...task,clientId:'d',answer:'private answer'});
  submitChapterPractice(path,{...task,clientId:'old',answer:'それは本ですか'});
  const db=new DatabaseSync(path);try{db.prepare("UPDATE chapter_practice_attempts SET version='old' WHERE client_id='old'").run();db.prepare("UPDATE chapter_practice_attempts SET created_at='2026-01-03T12:00:00.000Z' WHERE client_id='d'").run();}finally{db.close();}
  const result=getProgress(dir),pilot=result.skillMap.items.find(item=>item.id==='desuka-prototype'),topic=result.skillMap.items.find(item=>item.id==='starter-question-ka');
  assert.equal(pilot.lesson.unknownAssistanceCorrect,1);assert.equal(pilot.lesson.independentCorrect,0);
  assert.equal(topic.transfer.total,3);assert.equal(topic.transfer.independentCorrect,1);assert.equal(topic.transfer.assistedCorrect,1);assert.equal(topic.transfer.disputed,1);assert.equal(topic.transfer.distinctTasks,1);assert.ok(topic.transfer.lastAttempt);
  assert.equal(result.skillMap.items.find(item=>item.id==='starter-object-wo').lesson.total,0);
  assert.doesNotMatch(JSON.stringify(result.skillMap),/private answer|lesson-private-id/);
 } finally {rmSync(dir,{recursive:true,force:true});}
});

test('skill map uses qualified current diagnostic results separately and excludes malformed and old records',async()=>{
 const {getDiagnostic,submitDiagnostic}=await import('../server/diagnostics.mjs');
 const dir=mkdtempSync(join(tmpdir(),'nihongo-skill-diagnostic-')),path=join(dir,'diagnostics.sqlite');
 try {
  const set=getDiagnostic('starter-transfer-writing');
  const values=['それはみずですか','りんご食べます','八時に起きます','りんごを食べません','部屋に本があります','本を買いたいです','private uncertain'];
  const answers=set.items.map((item,index)=>({itemId:item.id,answer:values[index]}));
  const first=submitDiagnostic(path,{clientId:'private-id',diagnosticId:set.id,answers});
  submitDiagnostic(path,{clientId:'repeat-id',diagnosticId:set.id,answers});
  const db=new DatabaseSync(path);try{
   const old={...first,version:'old'};
   db.prepare('INSERT INTO diagnostic_attempts VALUES (?,?,?)').run('old','[]',JSON.stringify(old));
   db.prepare('INSERT INTO diagnostic_attempts VALUES (?,?,?)').run('malformed','[]','{bad');
  }finally{db.close();}
  const map=getProgress(dir).skillMap,topic=id=>map.items.find(item=>item.id===id);
  assert.equal(map.diagnosticStatus,'available');assert.equal(map.skippedDiagnosticRecords,1);
  assert.equal(topic('starter-question-ka').diagnostic.unknownAssistanceCorrect,2);assert.equal(topic('starter-question-ka').diagnostic.distinctTasks,1);assert.ok(topic('starter-question-ka').diagnostic.lastAttempt);
  assert.equal(topic('starter-object-wo').diagnostic.incorrect,2);assert.equal(topic('starter-frequency').diagnostic.disputed,2);
  assert.equal(topic('starter-question-ka').lesson.total,0);assert.equal(topic('starter-question-ka').transfer.total,0);
  assert.doesNotMatch(JSON.stringify(map),/private uncertain|private-id|repeat-id/);
 } finally {rmSync(dir,{recursive:true,force:true});}
});

test('diagnostic map distinguishes absent and damaged databases',()=>{
 const dir=mkdtempSync(join(tmpdir(),'nihongo-skill-diagnostic-empty-'));
 try {
  assert.equal(getProgress(dir).skillMap.diagnosticStatus,'no_data');assert.equal(existsSync(join(dir,'diagnostics.sqlite')),false);
  writeFileSync(join(dir,'diagnostics.sqlite'),'broken');assert.equal(getProgress(dir).skillMap.diagnosticStatus,'unavailable');
 } finally {rmSync(dir,{recursive:true,force:true});}
});

test('30-day review analytics separates pre-review phases, grades and excluded records',()=>{
 const dir=mkdtempSync(join(tmpdir(),'nihongo-review-analytics-')),path=join(dir,'reviews.sqlite'),now=new Date(2026,5,30,12);
 try {
  const db=new DatabaseSync(path);try{
   db.exec('CREATE TABLE fsrs_log(client_id TEXT PRIMARY KEY,card_id TEXT,rating TEXT,log_json TEXT)');
   const insert=(i,rating,log)=>db.prepare('INSERT INTO fsrs_log VALUES(?,?,?,?)').run(`secret-id-${i}`,'private-card',rating,typeof log==='string'?log:JSON.stringify(log));
   const at=(day,hour=10)=>new Date(2026,5,day,hour).toISOString();
   insert(1,'good',{reviewTime:at(30),scheduleStatus:'review',state:2});insert(2,'again',{reviewTime:at(30),scheduleStatus:'review',state:2});
   insert(3,'hard',{reviewTime:at(1,0),scheduleStatus:'review'});insert(4,'unknown',{reviewTime:at(29),scheduleStatus:'review',state:2});
   insert(5,'good',{reviewTime:at(28),scheduleStatus:'new',state:0});insert(6,'good',{reviewTime:at(28),scheduleStatus:'learning',state:1});insert(7,'again',{reviewTime:at(27),scheduleStatus:'learning',state:3});
   insert(8,'good',{reviewTime:at(26),scheduleStatus:'learning'});insert(9,'good',{reviewTime:new Date(2026,4,31,23,59).toISOString(),scheduleStatus:'review',state:2});
   insert(10,'good','{invalid');insert(11,'good',{reviewTime:at(30,13),scheduleStatus:'review',state:2});insert(12,'good',{reviewTime:'2026-06-30T09:00:00',scheduleStatus:'review',state:2});
  }finally{db.close();}
  const result=getProgress(dir,now),analytics=result.reviewAnalytics;
  assert.equal(analytics.status,'available');assert.equal(analytics.startDate,'2026-06-01');assert.equal(analytics.endDate,'2026-06-30');assert.equal(analytics.activeDays,6);
  assert.deepEqual(analytics.review,{total:4,remembered:2,forgot:1,unknownRating:1});assert.equal(analytics.newCards,1);assert.equal(analytics.learning,1);assert.equal(analytics.relearning,1);assert.equal(analytics.unknownPhase,1);assert.equal(analytics.excludedInvalidOrFuture,3);
  assert.equal(result.reviews.total,12);assert.doesNotMatch(JSON.stringify(analytics),/secret|private/);
 } finally {rmSync(dir,{recursive:true,force:true});}
});

test('review analytics distinguishes missing, legacy and unavailable logs',()=>{
 const dir=mkdtempSync(join(tmpdir(),'nihongo-review-analytics-old-')),path=join(dir,'reviews.sqlite');
 try {
  assert.equal(getProgress(dir).reviewAnalytics.status,'no_data');assert.equal(existsSync(path),false);
  const db=new DatabaseSync(path);try {db.exec('CREATE TABLE fsrs_log(log_json TEXT)');db.prepare('INSERT INTO fsrs_log VALUES(?)').run(JSON.stringify({reviewTime:new Date().toISOString(),scheduleStatus:'review',rating:3}));}finally{db.close();}
  let result=getProgress(dir);assert.equal(result.reviewAnalytics.review.remembered,1);assert.equal(result.reviewAnalytics.review.total,1);
  const broken=new DatabaseSync(path);try{broken.exec('DROP TABLE fsrs_log; CREATE TABLE fsrs_log(wrong TEXT)');}finally{broken.close();}
  result=getProgress(dir);assert.equal(result.reviewAnalytics.status,'unavailable');
 } finally {rmSync(dir,{recursive:true,force:true});}
});

test('checkpoint links only direct grammar and writing evidence, never passage context',async()=>{
 const {getDiagnostic,submitDiagnostic}=await import('../server/diagnostics.mjs');const dir=mkdtempSync(join(tmpdir(),'nihongo-skill-checkpoint-')),path=join(dir,'diagnostics.sqlite');
 try{const set=getDiagnostic('intro-curriculum-checkpoint'),values={'grammar-negative':'これは新聞ではありません。','grammar-also':'Это не японская книга.','reading-route':'От школы до библиотеки.','reading-action':'Книгу на японском языке.','write-question':'これは雑誌ですか','write-object':'private unclear'};const answers=set.items.map(item=>({itemId:item.id,answer:values[item.id]}));const first=submitDiagnostic(path,{clientId:'private-checkpoint',diagnosticId:set.id,answers});submitDiagnostic(path,{clientId:'private-repeat',diagnosticId:set.id,answers});
 const db=new DatabaseSync(path);try{const insert=db.prepare('INSERT INTO diagnostic_attempts VALUES (?,?,?)');insert.run('old','[]',JSON.stringify({...first,version:'old'}));insert.run('broken','[]',JSON.stringify({...first,results:first.results.slice(0,-1)}));}finally{db.close();}
 const map=getProgress(dir).skillMap,topic=id=>map.items.find(item=>item.id===id).diagnostic;assert.equal(topic('starter-negative-copula').unknownAssistanceCorrect,2);assert.equal(topic('starter-negative-copula').independentCorrect,0);assert.equal(topic('starter-negative-copula').distinctTasks,1);assert.ok(topic('starter-negative-copula').lastAttempt);assert.equal(topic('starter-also-mo').incorrect,2);assert.equal(topic('starter-question-ka').unknownAssistanceCorrect,2);assert.equal(topic('starter-object-wo').disputed,2);assert.equal(topic('starter-from-to').total,0);assert.equal(map.skippedDiagnosticRecords,1);assert.doesNotMatch(JSON.stringify(map),/private unclear|private-checkpoint|private-repeat/);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('checkpoint derives targets from reviewed definition rather than persisted lesson labels',async()=>{
 const {buildSkillMap}=await import('../server/skill-map.mjs'),{getDiagnostic}=await import('../server/diagnostics.mjs');const set=getDiagnostic('intro-curriculum-checkpoint');const result={diagnosticId:set.id,version:set.version,createdAt:'2026-01-03T00:00:00Z',results:set.items.map(item=>({itemId:item.id,lessonId:'starter-from-to',correct:true}))};const lessons=['starter-negative-copula','starter-from-to'].map(id=>({id,title:id,version:'1',exercises:[]}));const map=buildSkillMap(lessons,[],[],'no_data',[{result_json:JSON.stringify(result)}],'available');assert.equal(map.items.find(x=>x.id==='starter-negative-copula').diagnostic.unknownAssistanceCorrect,1);assert.equal(map.items.find(x=>x.id==='starter-from-to').diagnostic.total,0);
});
