import { existsSync, readFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { getProgress } from './progress.mjs';
import { getReviewCounts } from './reviews.mjs';
import { getCurriculum } from './curriculum.mjs';
import {listReadings,getReading} from './reading.mjs';
import {getWriting} from './writing.mjs';
import {getKanjiContent} from './kanji.mjs';
import {getChapterPracticeContent} from './chapter-practice-content.mjs';

const defaults = Object.freeze({dailyGoal:2, minutes:15});
function validate(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key=>!['dailyGoal','minutes'].includes(key)) || !Number.isInteger(input.dailyGoal) || input.dailyGoal < 1 || input.dailyGoal > 10 || !Number.isInteger(input.minutes) || input.minutes < 5 || input.minutes > 120) throw new RangeError('Invalid plan settings');
  return {dailyGoal:input.dailyGoal,minutes:input.minutes};
}
function readSettings(root) {
  const path=join(root,'plan.sqlite'); if (!existsSync(path)) return {...defaults};
  const db=new DatabaseSync(path,{readOnly:true});
  try {const row=db.prepare('SELECT daily_goal,minutes FROM plan_settings WHERE id=1').get();return row ? validate({dailyGoal:row.daily_goal,minutes:row.minutes}) : {...defaults};} finally {db.close();}
}
export function savePlanSettings(root, input) {
  const settings=validate(input); mkdirSync(root,{recursive:true});
  const db=new DatabaseSync(join(root,'plan.sqlite'));
  try {db.exec('PRAGMA trusted_schema=OFF; CREATE TABLE IF NOT EXISTS plan_settings (id INTEGER PRIMARY KEY CHECK(id=1),daily_goal INTEGER NOT NULL,minutes INTEGER NOT NULL)');
    db.prepare('INSERT INTO plan_settings VALUES (1,?,?) ON CONFLICT(id) DO UPDATE SET daily_goal=excluded.daily_goal,minutes=excluded.minutes').run(settings.dailyGoal,settings.minutes);
  } finally {db.close();}
  return settings;
}
function reviewCounts(root,now) {
  try {return getReviewCounts(root,now);} catch {return {available:false,due:null,newAvailable:null,status:'unavailable'};}
}

function recentLessonHistory(root) {
  const path=join(root,'learner.sqlite');if(!existsSync(path))return [];
  const db=new DatabaseSync(path,{readOnly:true});
  try {
    if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='lesson_attempts'").get())return [];
    const cols=new Set(db.prepare('PRAGMA table_info(lesson_attempts)').all().map(row=>row.name));
    const lesson=cols.has('lesson_id')?'lesson_id':"'desuka-prototype' AS lesson_id";
    const version=cols.has('lesson_version')?'lesson_version':"'1' AS lesson_version";
    return db.prepare(`SELECT lesson_id,lesson_version,exercise_id,verdict,created_at FROM (
      SELECT *,row_number() OVER (PARTITION BY lesson_id,lesson_version,exercise_id ORDER BY seq DESC) AS position FROM (
        SELECT ${lesson},${version},exercise_id,verdict,created_at,rowid AS seq FROM lesson_attempts
      )
    ) WHERE position=1 ORDER BY seq DESC`).all();
  } finally {db.close();}
}

// Mirror the journal's current-version, latest-result semantics for reading.
function recentReadingError(root,now) {
 const path=join(root,'reading.sqlite');if(!existsSync(path))return null;
 const db=new DatabaseSync(path,{readOnly:true});
 try {
  db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF');
  if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='reading_attempts'").get())return null;
  const readings=new Map(listReadings().map(item=>[item.id,getReading(item.id)]));
  const rows=db.prepare("SELECT question_id,json_extract(result_json,'$.readingId') AS readingId,json_extract(result_json,'$.version') AS version,json_extract(result_json,'$.verdict') AS verdict,json_extract(result_json,'$.createdAt') AS createdAt FROM reading_attempts ORDER BY rowid DESC LIMIT 500").all();
  const seen=new Set();
  for(const row of rows){const reading=readings.get(row.readingId),question=reading?.questions.find(item=>item.id===row.question_id);if(!question || reading.version!==row.version)continue;
   const time=Date.parse(row.createdAt);if(!Number.isFinite(time) || time>now.getTime())continue;
   const key=`${row.readingId}\0${row.question_id}`;if(seen.has(key))continue;seen.add(key);
   if(row.verdict==='incorrect' && time>=now.getTime()-30*86400000)return {readingId:reading.id,questionId:question.id,title:reading.title};
  }
  return null;
 } catch {return null;} finally {db.close();}
}

// Only public task metadata and latest current-version results are used.
function recentPracticeError(root,now,type) {
 const writing=type==='writing',path=join(root,writing?'writing.sqlite':'kanji.sqlite');if(!existsSync(path))return null;
 const db=new DatabaseSync(path,{readOnly:true});
 try {
  db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF');const table=writing?'writing_attempts':'kanji_attempts';
  if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table))return null;
  const content=writing?getWriting():getKanjiContent(),known=new Map((writing?content.tasks:content.questions).map(item=>[writing?item.id:item.wordId,item]));
  const query=writing?"SELECT task_id AS taskId,json_extract(result_json,'$.writingId') AS contentId,json_extract(result_json,'$.taskId') AS resultTaskId,json_extract(result_json,'$.version') AS version,json_extract(result_json,'$.verdict') AS verdict,json_extract(result_json,'$.createdAt') AS createdAt FROM writing_attempts ORDER BY rowid DESC LIMIT 500":"SELECT word_id AS taskId,version,correct,created_at AS createdAt FROM kanji_attempts ORDER BY rowid DESC LIMIT 500";
  const seen=new Set();for(const row of db.prepare(query).iterate()){
   const task=known.get(row.taskId);if(!task || row.version!==content.version || (writing && (row.contentId!==content.id || row.resultTaskId!==row.taskId)))continue;
   const time=Date.parse(row.createdAt);if(!Number.isFinite(time) || time>now.getTime())continue;
   if(seen.has(row.taskId))continue;seen.add(row.taskId);
   if(time<now.getTime()-30*86400000)continue;
   if(writing && row.verdict==='incorrect')return {taskId:row.taskId,title:task.prompt};
   if(!writing && row.correct===0)return {wordId:row.taskId,title:`${task.word} — ${task.meaning}`};
  }return null;
 } catch{return null;} finally {db.close();}
}

function recentChapterError(root,now) {
 const path=join(root,'learner.sqlite');if(!existsSync(path))return null;
 const db=new DatabaseSync(path,{readOnly:true});
 try {
  db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF');
  if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='chapter_practice_attempts'").get())return null;
  const tasks=getChapterPracticeContent(),byId=new Map(tasks.map(task=>[task.id,task]));
  const names=new Map(getCurriculum().chapters.map(chapter=>[chapter.id,chapter.title]));
  const seen=new Set();for(const row of db.prepare('SELECT task_id,chapter_id,version,verdict,created_at FROM chapter_practice_attempts ORDER BY rowid DESC LIMIT 500').iterate()){
   const task=byId.get(row.task_id);if(!task || task.chapterId!==row.chapter_id || task.version!==row.version || !names.has(task.chapterId))continue;
   const time=Date.parse(row.created_at);if(!Number.isFinite(time) || time>now.getTime())continue;
   if(seen.has(task.id))continue;seen.add(task.id);
   if(row.verdict==='incorrect' && time>=now.getTime()-30*86400000)return {chapterId:task.chapterId,taskId:task.id,title:names.get(task.chapterId)};
  }
  return null;
 }catch{return null;}finally{db.close();}
}

// A gap is inferred only from readable server-side activity logs, not from
// absent data or from the learner's unobservable activity outside this app.
function recordedReturnState(root, now) {
  const sources=[
    ['learner.sqlite','lesson_attempts','created_at'],
    ['learner.sqlite','chapter_practice_attempts','created_at'],
    ['reviews.sqlite','fsrs_log',"json_extract(log_json, '$.reviewTime')"],
    ['reading.sqlite','reading_attempts',"json_extract(result_json, '$.createdAt')"],
    ['writing.sqlite','writing_attempts',"json_extract(result_json, '$.createdAt')"],
    ['kana.sqlite','kana_attempts','created_at'],
    ['kanji.sqlite','kanji_attempts','created_at'],
    ['dialogue.sqlite','dialogue_attempts','created_at'],
  ];
  const todayOrdinal=Date.UTC(now.getFullYear(),now.getMonth(),now.getDate())/86400000;
  let latestBeforeToday=null, hasToday=false;
  try {
    for(const [filename,table,column] of sources) {
      const path=join(root,filename);if(!existsSync(path))continue;
      const db=new DatabaseSync(path,{readOnly:true});
      try {
        db.exec('PRAGMA trusted_schema=OFF');
        if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table))continue;
        for(const row of db.prepare(`SELECT ${column} AS activity_at FROM ${table}`).iterate()) {
          const raw=row.activity_at;
          if(typeof raw!=='string' || !/T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(raw))return {status:'unavailable',missedDays:null,suggestedReviewLimit:null};
          const stamp=Date.parse(raw);
          if(!Number.isFinite(stamp) || stamp>now.getTime())return {status:'unavailable',missedDays:null,suggestedReviewLimit:null};
          const date=new Date(stamp),day=Date.UTC(date.getFullYear(),date.getMonth(),date.getDate())/86400000;
          if(day===todayOrdinal)hasToday=true;
          else if(day<todayOrdinal && (latestBeforeToday===null || stamp>latestBeforeToday))latestBeforeToday=stamp;
        }
      } finally {db.close();}
    }
  } catch {return {status:'unavailable',missedDays:null,suggestedReviewLimit:null};}
  if(latestBeforeToday===null)return hasToday ? {status:'normal',missedDays:0,suggestedReviewLimit:null} : {status:'no_data',missedDays:null,suggestedReviewLimit:null};
  const date=new Date(latestBeforeToday);
  const previousOrdinal=Date.UTC(date.getFullYear(),date.getMonth(),date.getDate())/86400000;
  const missedDays=Math.max(0,todayOrdinal-previousOrdinal-1);
  return missedDays>=3 ? {status:'gentle',missedDays,suggestedReviewLimit:2} : {status:'normal',missedDays,suggestedReviewLimit:null};
}

// Planning estimates are fixed starting assumptions, not measured durations.
const estimatedMinutes={review:1,new_cards:2,lesson:5,practice_error:2,reading_error:3,writing_error:3,kanji_error:2,chapter_error:3};
export function allocatePlan(suggestions, availableMinutes) {
  const lesson=suggestions.find(item=>item.kind==='lesson');
  const duplicate=suggestions.find(item=>item.kind==='practice_error' && lesson && item.lessonId===lesson.id && item.exerciseId===lesson.exerciseId);
  const merged=duplicate ? {...lesson,reason:`${lesson.reason} ${duplicate.reason}`} : null;
  const candidates=suggestions.filter(item=>item!==duplicate && item!==lesson);
  if(lesson)candidates.push(merged ?? lesson);
  const priority=item=>item.kind==='review'?0:item.kind.endsWith('_error')?1:item.kind==='lesson' && merged?1:item.kind==='lesson'?2:3;
  candidates.sort((a,b)=>priority(a)-priority(b));
  let remaining=availableMinutes;const scheduled=[],deferred=[];
  for(const item of candidates){
    const unit=estimatedMinutes[item.kind];
    if(item.kind==='review' || item.kind==='new_cards') {
      const count=Math.min(item.count,Math.floor(remaining/unit));
      if(count){scheduled.push({...item,count,estimatedMinutes:count*unit});remaining-=count*unit;}
      if(count<item.count)deferred.push({...item,count:item.count-count,estimatedMinutes:(item.count-count)*unit});
    } else if(unit<=remaining){scheduled.push({...item,estimatedMinutes:unit});remaining-=unit;}
    else deferred.push({...item,estimatedMinutes:unit});
  }
  return {availableMinutes,assignedMinutes:availableMinutes-remaining,scheduled,deferred};
}

export function getDailyPlan(root, now = new Date()) {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) throw new RangeError('Invalid date');
  const settings=readSettings(root), progress=getProgress(root,now), reviews=reviewCounts(root,now), returning=recordedReturnState(root,now);
  const completed=new Set(progress.lessons.filter(item=>item.completed).map(item=>item.id));
  const course=getCurriculum().lessons;
  const eligible=course.filter(item=>!completed.has(item.id) && item.prerequisites.every(id=>completed.has(id)));
  const available=new Map(eligible.map(item=>[item.id,item]));
  const history=recentLessonHistory(root).filter(row=>{const lesson=available.get(row.lesson_id);return lesson && row.lesson_version===(lesson.version ?? '1') && lesson.exercises.some(exercise=>exercise.id===row.exercise_id);});
  const recent=history[0]; const next=recent ? available.get(recent.lesson_id) : eligible[0];
  const latestByTask=new Set();let mistake=null;
  for(const row of history){
    const key=`${row.lesson_id}\0${row.exercise_id}`;if(latestByTask.has(key))continue;latestByTask.add(key);
    const time=Date.parse(row.created_at);
    if(row.verdict==='incorrect' && Number.isFinite(time) && time<=now.getTime() && time>=now.getTime()-30*86400000){mistake=row;break;}
  }
  const suggestions=[];
  const remainingGoal = Math.max(0,settings.dailyGoal-progress.today.reviews);
  const reviewBudget=returning.status==='gentle' ? Math.min(remainingGoal,Math.max(0,returning.suggestedReviewLimit-progress.today.reviews)) : remainingGoal;
  const dueCount=Math.min(reviews.due ?? 0,reviewBudget);
  if (dueCount) suggestions.push({kind:'review',count:dueCount,reason:'Есть карточки, срок повторения которых наступил.',estimatedMinutes:null});
  const newCount=Math.min(reviews.newAvailable ?? 0,Math.max(0,reviewBudget-dueCount));
  if (newCount) suggestions.push({kind:'new_cards',count:newCount,reason:'Доступны новые карточки в пределах дневного лимита.',estimatedMinutes:null});
  if (next) suggestions.push({kind:'lesson',id:next.id,title:next.title,action:recent?'resume':'start',exerciseId:recent?.exercise_id ?? null,reason:recent?'Последний начатый доступный урок ещё не завершён.':'Предпосылки выполнены, урок ещё не завершён.',estimatedMinutes:null});
  if (mistake) {const lesson=available.get(mistake.lesson_id);suggestions.push({kind:'practice_error',lessonId:lesson.id,exerciseId:mistake.exercise_id,title:lesson.title,reason:'В последней попытке этого задания за 30 дней была известная ошибка.',estimatedMinutes:null});}
  const readingError=recentReadingError(root,now);if(readingError)suggestions.push({kind:'reading_error',...readingError,reason:'В последнем ответе на этот вопрос по тексту за 30 дней была ошибка.',estimatedMinutes:null});
  const writingError=recentPracticeError(root,now,'writing');if(writingError)suggestions.push({kind:'writing_error',...writingError,reason:'В последнем ответе на это письменное задание за 30 дней была известная ошибка.',estimatedMinutes:null});
  const kanjiError=recentPracticeError(root,now,'kanji');if(kanjiError)suggestions.push({kind:'kanji_error',...kanjiError,reason:'В последнем ответе на чтение этого слова за 30 дней была ошибка.',estimatedMinutes:null});
  const chapterError=recentChapterError(root,now);if(chapterError)suggestions.push({kind:'chapter_error',...chapterError,reason:'В последнем ответе на это задание практики за 30 дней была известная ошибка.',estimatedMinutes:null});
  const allocation=allocatePlan(suggestions,settings.minutes);
  return {date:progress.today.date,settings,returning,remainingReviewGoal:remainingGoal,activity:{attempts:progress.today.attempts,reviews:progress.today.reviews},reviews,suggestions,allocation,explanation:'Время — приблизительные нормативы для планирования, не измеренная длительность и не обещание успеть. Переходы к отложенным занятиям остаются доступны.'};
}
