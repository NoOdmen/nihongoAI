import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {getDailyPlan,savePlanSettings} from '../server/plan.mjs';
import {submitAttempt} from '../server/lesson.mjs';
import {rateReview} from '../server/reviews.mjs';

test('empty plan has explicit defaults and no invented duration or writes',()=>{
 const dir=mkdtempSync(join(tmpdir(),'nihongo-plan-'));
 try { const plan=getDailyPlan(dir); assert.deepEqual(plan.settings,{dailyGoal:2,minutes:15}); assert.equal(plan.reviews.available,false); assert.equal(plan.suggestions[0].id,'starter-topic-copula'); assert.equal(plan.suggestions[0].estimatedMinutes,null); assert.equal(existsSync(join(dir,'plan.sqlite')),false); }
 finally {rmSync(dir,{recursive:true,force:true});}
});
test('settings validation is atomic and preferences survive reopening',()=>{
 const dir=mkdtempSync(join(tmpdir(),'nihongo-plan-'));
 try {assert.deepEqual(savePlanSettings(dir,{dailyGoal:4,minutes:25}),{dailyGoal:4,minutes:25});
 for (const invalid of [{dailyGoal:0,minutes:25},{dailyGoal:4,minutes:121},{dailyGoal:2.5,minutes:10},{dailyGoal:2,minutes:10,extra:true}]) assert.throws(()=>savePlanSettings(dir,invalid),RangeError);
 assert.deepEqual(getDailyPlan(dir).settings,{dailyGoal:4,minutes:25});}
 finally {rmSync(dir,{recursive:true,force:true});}
});
test('recommendations use current completed prerequisites and actually due imported cards',()=>{
 const dir=mkdtempSync(join(tmpdir(),'nihongo-plan-')); const path=join(dir,'learner.sqlite');
 try {
  submitAttempt(path,{clientId:'a',lessonId:'starter-topic-copula',exerciseId:'starter-topic-copula-1',answer:'Это книга.'});
  submitAttempt(path,{clientId:'b',lessonId:'starter-topic-copula',exerciseId:'starter-topic-copula-2',answer:'ва'});
  writeFileSync(join(dir,'anki-cards.json'),JSON.stringify({cards:[{id:'one',deck:'deck',front:'private',back:'private'}]}));
  rateReview(dir,{id:'one',clientId:'r',rating:'good'});
  const db=new DatabaseSync(join(dir,'reviews.sqlite'));try{db.prepare('UPDATE fsrs_cards SET due_at=?').run('2000-01-01T00:00:00.000Z');}finally{db.close();}
  const plan=getDailyPlan(dir); assert.equal(plan.reviews.due,1); assert.equal(plan.remainingReviewGoal,1); assert.equal(plan.suggestions[0].kind,'review'); assert.equal(plan.suggestions[1].id,'starter-negative-copula');
  assert.equal(plan.activity.attempts,2); assert.equal(plan.activity.reviews,1); assert.doesNotMatch(JSON.stringify(plan),/private/);
 } finally {rmSync(dir,{recursive:true,force:true});}
});

test('plan HTTP saves valid settings and rejects invalid input',async t=>{
 const {createApp}=await import('../server/main.mjs'); const dir=mkdtempSync(join(tmpdir(),'nihongo-plan-http-'));
 const server=createApp({dataRoot:dir}); await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{await new Promise(resolve=>server.close(resolve));rmSync(dir,{recursive:true,force:true});});
 const base=`http://127.0.0.1:${server.address().port}`, options=body=>({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 assert.equal((await fetch(base+'/api/v1/plan/settings',options({dailyGoal:4,minutes:20}))).status,200);
 assert.equal((await fetch(base+'/api/v1/plan/settings',options({dailyGoal:100,minutes:20}))).status,400);
 const plan=await (await fetch(base+'/api/v1/plan')).json(); assert.deepEqual(plan.settings,{dailyGoal:4,minutes:20});
});

test('plan resumes latest available unfinished current lesson and targets one unresolved known task error',()=>{
 const dir=mkdtempSync(join(tmpdir(),'nihongo-plan-resume-'));const dbPath=join(dir,'learner.sqlite');
 try {
  submitAttempt(dbPath,{clientId:'a',lessonId:'starter-topic-copula',exerciseId:'starter-topic-copula-1',answer:'Это книга.'});
  submitAttempt(dbPath,{clientId:'b',lessonId:'starter-topic-copula',exerciseId:'starter-topic-copula-2',answer:'ва'});
  submitAttempt(dbPath,{clientId:'wrong',lessonId:'starter-negative-copula',exerciseId:'starter-negative-copula-1',answer:'これは水です。'});
  const plan=getDailyPlan(dir),lesson=plan.suggestions.find(item=>item.kind==='lesson'),error=plan.suggestions.find(item=>item.kind==='practice_error');
  assert.equal(lesson.id,'starter-negative-copula');assert.equal(lesson.action,'resume');assert.equal(lesson.exerciseId,'starter-negative-copula-1');
  assert.equal(error.exerciseId,'starter-negative-copula-1');assert.equal(plan.suggestions.filter(item=>item.kind==='practice_error').length,1);
  submitAttempt(dbPath,{clientId:'fixed',lessonId:'starter-negative-copula',exerciseId:'starter-negative-copula-1',answer:'これは水ではありません。'});
  assert.equal(getDailyPlan(dir).suggestions.some(item=>item.kind==='practice_error'),false);
  const db=new DatabaseSync(dbPath);try{db.prepare('UPDATE lesson_attempts SET lesson_version=? WHERE client_id IN (?,?)').run('old','wrong','fixed');}finally{db.close();}
  assert.equal(getDailyPlan(dir).suggestions.find(item=>item.kind==='lesson').action,'start');
 } finally {rmSync(dir,{recursive:true,force:true});}
});
test('disputed and stale errors do not become weaknesses; review counts include authored cards and limit new',async()=>{
 const {addStudyCard}=await import('../server/study-cards.mjs');const dir=mkdtempSync(join(tmpdir(),'nihongo-plan-facts-'));const path=join(dir,'learner.sqlite');
 try {
  submitAttempt(path,{clientId:'d',exerciseId:'open',answer:'неизвестный ответ'});
  assert.equal(getDailyPlan(dir).suggestions.some(item=>item.kind==='practice_error'),false);
  submitAttempt(path,{clientId:'old-error',lessonId:'starter-topic-copula',exerciseId:'starter-topic-copula-1',answer:'Это кошка.'});
  const db=new DatabaseSync(path);try{db.prepare('UPDATE lesson_attempts SET created_at=? WHERE client_id=?').run('2000-01-01T00:00:00.000Z','old-error');}finally{db.close();}
  assert.equal(getDailyPlan(dir).suggestions.some(item=>item.kind==='practice_error'),false);
  addStudyCard(dir,{wordId:'neko'});assert.equal(getDailyPlan(dir).reviews.newAvailable,1);
  // Synthetic imported IDs exercise the same queue limit; no private card text is returned.
  writeFileSync(join(dir,'anki-cards.json'),JSON.stringify({cards:Array.from({length:25},(_,i)=>({id:`c${i}`,deck:'d',front:'private',back:'secret'}))}));
  let plan=getDailyPlan(dir);assert.equal(plan.reviews.newAvailable,20);assert.equal(plan.reviews.due,0);assert.doesNotMatch(JSON.stringify(plan),/private|secret/);
  rateReview(dir,{id:'c0',clientId:'review-new',rating:'good'});plan=getDailyPlan(dir);assert.equal(plan.reviews.newAvailable,19);
 } finally {rmSync(dir,{recursive:true,force:true});}
});

test('a later disputed result suppresses an earlier error for the same task only',()=>{
 const dir=mkdtempSync(join(tmpdir(),'nihongo-plan-disputed-')),path=join(dir,'learner.sqlite');
 try {
  submitAttempt(path,{clientId:'error-a',lessonId:'starter-topic-copula',exerciseId:'starter-topic-copula-1',answer:'Это кошка.'});
  submitAttempt(path,{clientId:'error-b',lessonId:'starter-topic-copula',exerciseId:'starter-topic-copula-2',answer:'ха'});
  const db=new DatabaseSync(path);try{db.prepare('UPDATE lesson_attempts SET verdict=? WHERE client_id=?').run('disputed','error-b');}finally{db.close();}
  const errors=getDailyPlan(dir).suggestions.filter(item=>item.kind==='practice_error');assert.equal(errors.length,1);assert.equal(errors[0].exerciseId,'starter-topic-copula-1');
 } finally {rmSync(dir,{recursive:true,force:true});}
});

test('new-card suggestion fills only goal not already covered by due reviews',()=>{
 const dir=mkdtempSync(join(tmpdir(),'nihongo-plan-mix-'));
 try {
  writeFileSync(join(dir,'anki-cards.json'),JSON.stringify({cards:[0,1,2,3].map(i=>({id:`c${i}`,deck:'d',front:'f',back:'b'}))}));
  savePlanSettings(dir,{dailyGoal:4,minutes:15});rateReview(dir,{id:'c0',clientId:'rated',rating:'good'});
  const db=new DatabaseSync(join(dir,'reviews.sqlite'));try{db.prepare('UPDATE fsrs_cards SET due_at=? WHERE id=?').run('2000-01-01T00:00:00.000Z','c0');}finally{db.close();}
  const plan=getDailyPlan(dir);assert.equal(plan.remainingReviewGoal,3);assert.equal(plan.reviews.due,1);assert.equal(plan.reviews.newAvailable,3);
  assert.equal(plan.suggestions.find(item=>item.kind==='review').count,1);assert.equal(plan.suggestions.find(item=>item.kind==='new_cards').count,2);
 } finally {rmSync(dir,{recursive:true,force:true});}
});
test('plan shares queue validation and never creates empty review DB',()=>{
 const dir=mkdtempSync(join(tmpdir(),'nihongo-plan-card-validation-'));
 try {
  writeFileSync(join(dir,'anki-cards.json'),JSON.stringify({cards:[{id:'one',deck:'d',front:'f',back:'b'}]}));
  const plan=getDailyPlan(dir);assert.equal(plan.reviews.newAvailable,1);assert.equal(existsSync(join(dir,'reviews.sqlite')),false);
  writeFileSync(join(dir,'anki-cards.json'),JSON.stringify({cards:[{id:'bad',deck:'d',front:'f'}]}));
  assert.equal(getDailyPlan(dir).reviews.status,'unavailable');
 } finally {rmSync(dir,{recursive:true,force:true});}
});


test('gentle return lasts the first local day, preserves goal and resumes normal next day',()=>{
 const dir=mkdtempSync(join(tmpdir(),'nihongo-plan-return-'));const path=join(dir,'learner.sqlite');
 const now=new Date(2026,1,6,0,1),old=new Date(2026,1,2,23,59).toISOString();
 try {
  assert.equal(getDailyPlan(dir,now).returning.status,'no_data');
  savePlanSettings(dir,{dailyGoal:5,minutes:25});
  submitAttempt(path,{clientId:'old',lessonId:'starter-topic-copula',exerciseId:'starter-topic-copula-1',answer:'Это книга.'});
  let db=new DatabaseSync(path);try{db.prepare('UPDATE lesson_attempts SET created_at=? WHERE client_id=?').run(old,'old');}finally{db.close();}
  writeFileSync(join(dir,'anki-cards.json'),JSON.stringify({cards:[0,1,2,3,4].map(i=>({id:`c${i}`,deck:'d',front:'f',back:'b'}))}));
  db=new DatabaseSync(join(dir,'reviews.sqlite'));try{
   db.exec('CREATE TABLE fsrs_cards(id TEXT PRIMARY KEY,due_at TEXT NOT NULL,state_json TEXT NOT NULL); CREATE TABLE fsrs_log(client_id TEXT PRIMARY KEY,card_id TEXT NOT NULL,rating TEXT NOT NULL,due_at TEXT NOT NULL,log_json TEXT NOT NULL)');
   db.prepare('INSERT INTO fsrs_cards VALUES(?,?,?)').run('c0',new Date(2026,1,1).toISOString(),'{}');
   db.prepare('INSERT INTO fsrs_log VALUES(?,?,?,?,?)').run('r0','c0','good',new Date(2026,1,1).toISOString(),JSON.stringify({reviewTime:old,scheduleStatus:'new'}));
  }finally{db.close();}
  let plan=getDailyPlan(dir,now);assert.equal(plan.returning.status,'gentle');assert.equal(plan.returning.missedDays,3);
  assert.deepEqual(plan.settings,{dailyGoal:5,minutes:25});assert.equal(plan.remainingReviewGoal,5);
  assert.equal(plan.suggestions.find(item=>item.kind==='review').count,1);assert.equal(plan.suggestions.find(item=>item.kind==='new_cards').count,1);
  assert.equal(plan.suggestions.find(item=>item.kind==='lesson').action,'resume');
  db=new DatabaseSync(join(dir,'reviews.sqlite'),{readOnly:true});try{assert.equal(db.prepare('SELECT count(*) AS n FROM fsrs_log').get().n,1);}finally{db.close();}
  db=new DatabaseSync(join(dir,'kana.sqlite'));try{db.exec('CREATE TABLE kana_attempts(script TEXT,character TEXT,correct INTEGER,created_at TEXT)');db.prepare('INSERT INTO kana_attempts VALUES(?,?,?,?)').run('hiragana','あ',1,now.toISOString());}finally{db.close();}
  plan=getDailyPlan(dir,now);assert.equal(plan.returning.status,'gentle');assert.equal(plan.suggestions.find(item=>item.kind==='new_cards').count,1);
  db=new DatabaseSync(join(dir,'reviews.sqlite'));try{db.prepare('INSERT INTO fsrs_log VALUES(?,?,?,?,?)').run('r1','c1','good',now.toISOString(),JSON.stringify({reviewTime:now.toISOString(),scheduleStatus:'new'}));}finally{db.close();}
  plan=getDailyPlan(dir,now);assert.equal(plan.returning.status,'gentle');assert.equal(plan.suggestions.find(item=>item.kind==='review').count,1);assert.equal(plan.suggestions.some(item=>item.kind==='new_cards'),false);assert.equal(plan.settings.dailyGoal,5);
  plan=getDailyPlan(dir,new Date(2026,1,7,0,1));assert.equal(plan.returning.status,'normal');assert.equal(plan.suggestions.find(item=>item.kind==='new_cards').count,4);
 } finally {rmSync(dir,{recursive:true,force:true});}
});
test('return detection uses local day boundaries and does not infer a gap from invalid history',()=>{
 const dir=mkdtempSync(join(tmpdir(),'nihongo-plan-calendar-'));const path=join(dir,'learner.sqlite');
 const now=new Date(2026,1,6,0,1);
 try {
  submitAttempt(path,{clientId:'boundary',lessonId:'starter-topic-copula',exerciseId:'starter-topic-copula-1',answer:'Это книга.'});
  const db=new DatabaseSync(path);try{db.prepare('UPDATE lesson_attempts SET created_at=?').run(new Date(2026,1,5,23,59).toISOString());}finally{db.close();}
  assert.equal(getDailyPlan(dir,now).returning.missedDays,0);assert.equal(getDailyPlan(dir,now).returning.status,'normal');
  const onlyToday=mkdtempSync(join(tmpdir(),'nihongo-plan-today-'));try {const todayDb=new DatabaseSync(join(onlyToday,'kana.sqlite'));try{todayDb.exec('CREATE TABLE kana_attempts(script TEXT,character TEXT,correct INTEGER,created_at TEXT)');todayDb.prepare('INSERT INTO kana_attempts VALUES(?,?,?,?)').run('hiragana','あ',1,now.toISOString());}finally{todayDb.close();}assert.equal(getDailyPlan(onlyToday,now).returning.status,'normal');}finally{rmSync(onlyToday,{recursive:true,force:true});}
  const broken=new DatabaseSync(join(dir,'kana.sqlite'));try{broken.exec('CREATE TABLE kana_attempts(script TEXT,character TEXT,correct INTEGER,created_at TEXT)');broken.prepare('INSERT INTO kana_attempts VALUES(?,?,?,?)').run('hiragana','あ',1,'not-a-time');}finally{broken.close();}
  assert.equal(getDailyPlan(dir,now).returning.status,'unavailable');
 } finally {rmSync(dir,{recursive:true,force:true});}
});

test('return gap counts local calendar days through daylight-saving change',()=>{
 const previous=process.env.TZ;process.env.TZ='America/New_York';
 const dir=mkdtempSync(join(tmpdir(),'nihongo-plan-dst-'));const path=join(dir,'learner.sqlite');
 try {
  const now=new Date(2026,2,11,0,1),last=new Date(2026,2,7,23,59);
  assert.notEqual(now.getTimezoneOffset(),last.getTimezoneOffset());
  submitAttempt(path,{clientId:'dst',lessonId:'starter-topic-copula',exerciseId:'starter-topic-copula-1',answer:'Это книга.'});
  const db=new DatabaseSync(path);try{db.prepare('UPDATE lesson_attempts SET created_at=?').run(last.toISOString());}finally{db.close();}
  const plan=getDailyPlan(dir,now);assert.equal(plan.returning.status,'gentle');assert.equal(plan.returning.missedDays,3);
 } finally {rmSync(dir,{recursive:true,force:true});if(previous===undefined)delete process.env.TZ;else process.env.TZ=previous;}
});

test('today recommends separate current lesson and reading errors with exact links and no private answers',async()=>{
 const {submitReading}=await import('../server/reading.mjs');const {suggestionView}=await import('../web/plan.js');const dir=mkdtempSync(join(tmpdir(),'nihongo-plan-reading-'));
 try {
  submitAttempt(join(dir,'learner.sqlite'),{clientId:'lesson-error',lessonId:'starter-topic-copula',exerciseId:'starter-topic-copula-1',answer:'Это кошка.'});
  submitReading(join(dir,'reading.sqlite'),{clientId:'reading-error',readingId:'starter-two-books',questionId:'owner',answer:'Друга'});
  let plan=getDailyPlan(dir),lesson=plan.suggestions.find(s=>s.kind==='practice_error'),reading=plan.suggestions.find(s=>s.kind==='reading_error');
  assert.ok(lesson);assert.equal(reading.readingId,'starter-two-books');assert.equal(reading.questionId,'owner');assert.match(reading.reason,/последнем ответе/);assert.equal(suggestionView(reading).href,'/reading?text=starter-two-books&question=owner');assert.doesNotMatch(JSON.stringify(plan),/Друга/);
  submitReading(join(dir,'reading.sqlite'),{clientId:'reading-fixed',readingId:'starter-two-books',questionId:'owner',answer:'Моя'});assert.equal(getDailyPlan(dir).suggestions.some(s=>s.kind==='reading_error'),false);
  const db=new DatabaseSync(join(dir,'reading.sqlite'));try{const row=db.prepare('SELECT result_json FROM reading_attempts WHERE client_id=?').get('reading-fixed');const result=JSON.parse(row.result_json);result.verdict='disputed';db.prepare('UPDATE reading_attempts SET result_json=? WHERE client_id=?').run(JSON.stringify(result),'reading-fixed');}finally{db.close();}
  assert.equal(getDailyPlan(dir).suggestions.some(s=>s.kind==='reading_error'),false);
 } finally {rmSync(dir,{recursive:true,force:true});}
});
test('reading recommendations ignore stale versions, unknown questions and old errors',async()=>{
 const {submitReading}=await import('../server/reading.mjs');const dir=mkdtempSync(join(tmpdir(),'nihongo-plan-reading-stale-'));const path=join(dir,'reading.sqlite');
 try {
  submitReading(path,{clientId:'old',readingId:'starter-two-books',questionId:'owner',answer:'Друга'});
  const update=change=>{const db=new DatabaseSync(path);try{const result=JSON.parse(db.prepare('SELECT result_json FROM reading_attempts').get().result_json);Object.assign(result,change);db.prepare('UPDATE reading_attempts SET result_json=?').run(JSON.stringify(result));}finally{db.close();}};
  update({version:'old'});assert.equal(getDailyPlan(dir).suggestions.some(s=>s.kind==='reading_error'),false);
  update({version:'1',createdAt:'2000-01-01T00:00:00Z'});assert.equal(getDailyPlan(dir).suggestions.some(s=>s.kind==='reading_error'),false);
  update({createdAt:new Date().toISOString()});const db=new DatabaseSync(path);try{db.prepare('UPDATE reading_attempts SET question_id=?').run('unknown');}finally{db.close();}assert.equal(getDailyPlan(dir).suggestions.some(s=>s.kind==='reading_error'),false);
 } finally {rmSync(dir,{recursive:true,force:true});}
});

test('today primary action uses the recommended lesson, with safe fallback',async()=>{
 const {lessonCallToAction}=await import('../web/plan.js');const dir=mkdtempSync(join(tmpdir(),'nihongo-plan-cta-'));
 try {const initial=getDailyPlan(dir);assert.deepEqual(lessonCallToAction(initial.suggestions),{href:'/course?lesson=starter-topic-copula',title:'Начать урок'});
  submitAttempt(join(dir,'learner.sqlite'),{clientId:'cta',lessonId:'starter-topic-copula',exerciseId:'starter-topic-copula-1',answer:'Это кошка.'});const plan=getDailyPlan(dir);assert.deepEqual(lessonCallToAction(plan.suggestions),{href:'/course?lesson=starter-topic-copula&exercise=starter-topic-copula-1',title:'Продолжить урок'});
  assert.deepEqual(lessonCallToAction([{kind:'reading_error',readingId:'starter-two-books',questionId:'owner'}]),{href:'/course',title:'Продолжить урок'});assert.deepEqual(lessonCallToAction(null),{href:'/course',title:'Продолжить урок'});
 } finally {rmSync(dir,{recursive:true,force:true});}
});

test('plan merges only exact lesson and error links while retaining both reasons',async()=>{
 const {planSuggestionViews,lessonCallToAction}=await import('../web/plan.js');
 const lesson={kind:'lesson',id:'starter-topic-copula',exerciseId:'starter-topic-copula-1',action:'resume',title:'Тема',reason:'Урок начат.'};
 const error={kind:'practice_error',lessonId:lesson.id,exerciseId:lesson.exerciseId,title:'Тема',reason:'В последнем ответе была ошибка.'};
 const different={...error,exerciseId:'starter-topic-copula-2'};
 const views=planSuggestionViews([lesson,error,different]);assert.equal(views.length,2);assert.match(views[0].reason,/Урок начат/);assert.match(views[0].reason,/ошибка/);assert.match(views[1].href,/copula-2/);
 assert.equal(lessonCallToAction([lesson,error]).href,views[0].href);assert.equal(planSuggestionViews([error,lesson]).length,1);
 assert.equal(planSuggestionViews([{kind:'review',count:1},{kind:'new_cards',count:1}]).length,2);
});

test('today selects latest known writing and kanji errors separately with exact routes',async()=>{
 const {submitWriting}=await import('../server/writing.mjs');const {submitKanji}=await import('../server/kanji.mjs');const {suggestionView}=await import('../web/plan.js');const dir=mkdtempSync(join(tmpdir(),'nihongo-plan-practices-'));
 try {
  getDailyPlan(dir);assert.equal(existsSync(join(dir,'writing.sqlite')),false);assert.equal(existsSync(join(dir,'kanji.sqlite')),false);
  submitWriting(join(dir,'writing.sqlite'),{clientId:'w1',taskId:'eat-polite',answer:'食べる'});submitWriting(join(dir,'writing.sqlite'),{clientId:'w2',taskId:'drink-water',answer:'水飲みます'});
  submitKanji(join(dir,'kanji.sqlite'),{clientId:'k1',wordId:'hon',answer:'ねこ'});submitKanji(join(dir,'kanji.sqlite'),{clientId:'k2',wordId:'neko',answer:'ほん'});
  let plan=getDailyPlan(dir),writing=plan.suggestions.find(s=>s.kind==='writing_error'),kanji=plan.suggestions.find(s=>s.kind==='kanji_error');
  assert.equal(writing.taskId,'drink-water');assert.equal(kanji.wordId,'neko');assert.equal(suggestionView(writing).href,'/writing?task=drink-water');assert.equal(suggestionView(kanji).href,'/kanji?word=neko');assert.doesNotMatch(JSON.stringify(plan),/水飲みます|"answer"/);
  submitWriting(join(dir,'writing.sqlite'),{clientId:'w3',taskId:'drink-water',answer:'水を飲みます'});submitKanji(join(dir,'kanji.sqlite'),{clientId:'k3',wordId:'neko',answer:'ねこ'});
  plan=getDailyPlan(dir);assert.equal(plan.suggestions.find(s=>s.kind==='writing_error').taskId,'eat-polite');assert.equal(plan.suggestions.find(s=>s.kind==='kanji_error').wordId,'hon');
  submitWriting(join(dir,'writing.sqlite'),{clientId:'w4',taskId:'eat-polite',answer:'未確認の回答'});assert.equal(getDailyPlan(dir).suggestions.some(s=>s.kind==='writing_error'),false);
  const db=new DatabaseSync(join(dir,'kanji.sqlite'));try{db.prepare('UPDATE kanji_attempts SET version=?').run('old');}finally{db.close();}assert.equal(getDailyPlan(dir).suggestions.some(s=>s.kind==='kanji_error'),false);
 } finally {rmSync(dir,{recursive:true,force:true});}
});

test('time allocation splits overflow, combines matching lesson error and preserves the lesson link',async()=>{
 const {lessonCallToAction,suggestionView}=await import('../web/plan.js');
 const dir=mkdtempSync(join(tmpdir(),'nihongo-plan-time-'));
 try {
  const cards=Array.from({length:8},(_,i)=>({id:`c${i}`,deck:'d',front:'f',back:'b'}));writeFileSync(join(dir,'anki-cards.json'),JSON.stringify({cards}));
  const db=new DatabaseSync(join(dir,'reviews.sqlite'));try {db.exec('CREATE TABLE fsrs_cards(id TEXT PRIMARY KEY,due_at TEXT NOT NULL,state_json TEXT NOT NULL); CREATE TABLE fsrs_log(client_id TEXT PRIMARY KEY,card_id TEXT NOT NULL,rating TEXT NOT NULL,due_at TEXT NOT NULL,log_json TEXT NOT NULL)');for(let i=0;i<4;i++)db.prepare('INSERT INTO fsrs_cards VALUES(?,?,?)').run(`c${i}`,'2000-01-01T00:00:00.000Z','{}');}finally{db.close();}
  submitAttempt(join(dir,'learner.sqlite'),{clientId:'error',lessonId:'starter-topic-copula',exerciseId:'starter-topic-copula-1',answer:'Это кошка.'});
  savePlanSettings(dir,{dailyGoal:8,minutes:5});let plan=getDailyPlan(dir),allocation=plan.allocation;
  assert.equal(allocation.availableMinutes,5);assert.equal(allocation.assignedMinutes,4);assert.deepEqual(allocation.scheduled.map(({kind,count,estimatedMinutes})=>({kind,count,estimatedMinutes})),[{kind:'review',count:4,estimatedMinutes:4}]);
  assert.deepEqual(allocation.deferred.map(item=>item.kind),['lesson','new_cards']);assert.equal(allocation.deferred[1].count,4);assert.match(allocation.deferred[0].reason,/ошибка/);
  assert.equal(lessonCallToAction(plan.suggestions).href,suggestionView(allocation.deferred[0]).href);
  savePlanSettings(dir,{dailyGoal:8,minutes:20});plan=getDailyPlan(dir);allocation=plan.allocation;
  assert.equal(allocation.assignedMinutes,17);assert.deepEqual(allocation.scheduled.map(item=>item.kind),['review','lesson','new_cards']);assert.equal(allocation.scheduled[2].count,4);assert.equal(allocation.deferred.length,0);
 } finally {rmSync(dir,{recursive:true,force:true});}
});

test('time budget splits due cards and keeps gentle limit without claiming an absence of errors',async()=>{
 const {allocatePlan}=await import('../server/plan.mjs');
 const reason='Известная ошибка.';
 const result=allocatePlan([{kind:'review',count:7,reason:'Срок наступил.'},{kind:'reading_error',readingId:'r',questionId:'q',title:'Текст',reason},{kind:'new_cards',count:2,reason:'Новые.'}],5);
 assert.equal(result.assignedMinutes,5);assert.equal(result.scheduled[0].count,5);assert.equal(result.deferred[0].count,2);assert.equal(result.deferred.find(item=>item.kind==='reading_error').reason,reason);
 const dir=mkdtempSync(join(tmpdir(),'nihongo-plan-budget-return-'));const path=join(dir,'learner.sqlite'),now=new Date(2026,1,6,12);
 try {
  submitAttempt(path,{clientId:'old',lessonId:'starter-topic-copula',exerciseId:'starter-topic-copula-1',answer:'Это кошка.'});
  const db=new DatabaseSync(path);try{db.prepare('UPDATE lesson_attempts SET created_at=?').run(new Date(2026,1,1,12).toISOString());}finally{db.close();}
  writeFileSync(join(dir,'anki-cards.json'),JSON.stringify({cards:Array.from({length:5},(_,i)=>({id:`c${i}`,deck:'d',front:'f',back:'b'}))}));savePlanSettings(dir,{dailyGoal:5,minutes:5});
  const plan=getDailyPlan(dir,now);assert.equal(plan.returning.status,'gentle');assert.ok([...plan.allocation.scheduled,...plan.allocation.deferred].filter(item=>item.kind==='new_cards').reduce((n,item)=>n+item.count,0)<=2);assert.ok(plan.allocation.assignedMinutes<=5);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('chapter recommendation targets latest current task in multi-task chapter and clears on correction',async()=>{const {submitChapterPractice}=await import('../server/chapter-practice.mjs'),{suggestionView}=await import('../web/plan.js');const dir=mkdtempSync(join(tmpdir(),'plan-chapter-error-')),path=join(dir,'learner.sqlite'),task={taskId:'chapter-understanding-transfer-2',expectedVersion:'1'};try{submitChapterPractice(path,{...task,clientId:'bad',answer:'今はお金がありますから、本を買いません'});let plan=getDailyPlan(dir),item=plan.suggestions.find(s=>s.kind==='chapter_error');assert.equal(item.chapterId,'understanding');assert.equal(item.taskId,task.taskId);assert.match(item.reason,/это задание/);assert.equal(suggestionView(item).href,`/course?practice=understanding&task=${task.taskId}`);assert.doesNotMatch(JSON.stringify(plan),/お金があります|bad/);assert.equal(plan.allocation.scheduled.filter(s=>s.kind==='chapter_error').length+plan.allocation.deferred.filter(s=>s.kind==='chapter_error').length,1);submitChapterPractice(path,{...task,clientId:'good',answer:'今はお金がありませんから、本を買いません'});assert.equal(getDailyPlan(dir).suggestions.some(s=>s.kind==='chapter_error'),false);submitChapterPractice(path,{...task,clientId:'bad2',answer:'今はお金がありますから、本を買いません'});submitChapterPractice(path,{...task,clientId:'uncertain',answer:'private unclear'});assert.equal(getDailyPlan(dir).suggestions.some(s=>s.kind==='chapter_error'),false);const db=new DatabaseSync(path);try{db.prepare("UPDATE chapter_practice_attempts SET version='old'").run();}finally{db.close();}assert.equal(getDailyPlan(dir).suggestions.some(s=>s.kind==='chapter_error'),false);}finally{rmSync(dir,{recursive:true,force:true});}});
