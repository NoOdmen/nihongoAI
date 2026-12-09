import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { getLesson } from './lesson.mjs';
import { searchDictionary } from './dictionary.mjs';
import { getChapterPracticeContent } from './chapter-practice-content.mjs';
import { getCurriculum } from './curriculum.mjs';
import { buildSkillMap } from './skill-map.mjs';
import { reviewAnalytics } from './review-analytics.mjs';

function readOnly(path, fn) {
  if (!existsSync(path)) return null;
  const db = new DatabaseSync(path,{readOnly:true});
  try { db.exec('PRAGMA trusted_schema=OFF'); return fn(db); } finally { db.close(); }
}
function hasTable(db,name) { return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name)); }
function dayKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
}
function localDay(value) { const date = new Date(value); return Number.isNaN(date.getTime()) ? null : dayKey(date); }

// Read aggregate evidence only; never return answers, card text or identifiers for attempts.
export function getProgress(dataRoot, now = new Date()) {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) throw new RangeError('Invalid date');
  const today = dayKey(now);
  const activity = [];
  for (let offset=6;offset>=0;offset--) {
    const date = new Date(now.getFullYear(),now.getMonth(),now.getDate()-offset);
    activity.push({date:dayKey(date),attempts:0,reviews:0});
  }
  const byDay = new Map(activity.map(item=>[item.date,item]));
  const attempts = readOnly(join(dataRoot,'learner.sqlite'), db => {
    if (!hasTable(db,'lesson_attempts')) return [];
    const columns = new Set(db.prepare('PRAGMA table_info(lesson_attempts)').all().map(row=>row.name));
    const lesson = columns.has('lesson_id') ? 'lesson_id' : "'desuka-prototype' AS lesson_id";
    const version = columns.has('lesson_version') ? 'lesson_version' : "'1' AS lesson_version";
    const skill = columns.has('skill') ? 'skill' : "'unclassified' AS skill";
    return db.prepare(`SELECT ${lesson},${version},${skill},exercise_id,verdict,created_at FROM lesson_attempts`).all();
  }) ?? [];
  const counts = {correct:0,incorrect:0,disputed:0,other:0,total:attempts.length,accuracyPercent:null};
  const correct = new Set();
  for (const row of attempts) {
    if (['correct','incorrect','disputed'].includes(row.verdict)) counts[row.verdict]++; else counts.other++;
    if (row.verdict === 'correct') correct.add(`${row.lesson_id}\0${row.lesson_version}\0${row.exercise_id}`);
    const day = byDay.get(localDay(row.created_at)); if (day) day.attempts++;
  }
  const graded = counts.correct + counts.incorrect;
  if (graded) counts.accuracyPercent = Math.round(counts.correct / graded * 100);
  let reviewRows=[],reviewStatus='available';
  try {reviewRows=readOnly(join(dataRoot,'reviews.sqlite'),db => {
    if (!hasTable(db,'fsrs_log')) return [];
    const columns=new Set(db.prepare('PRAGMA table_info(fsrs_log)').all().map(row=>row.name));
    return db.prepare(`SELECT log_json,${columns.has('rating')?'rating':'NULL AS rating'} FROM fsrs_log`).all();
  }) ?? [];} catch {reviewStatus='unavailable';}
  const reviewTimes=reviewRows.map(row=>{try {return JSON.parse(row.log_json)?.reviewTime;} catch{return null;}});
  for (const time of reviewTimes) { const day=byDay.get(localDay(time)); if (day) day.reviews++; }
  const lessonContent = [getLesson(), ...getCurriculum().lessons.map(item=>getLesson(item.id))];
  const lessons = lessonContent.map(lesson => {
    // The pilot's review is conditional and is not required for initial completion.
    const required = lesson.exercises.filter(exercise=>lesson.id !== 'desuka-prototype' || exercise.id !== 'review');
    const completedExercises = required.filter(exercise=>correct.has(`${lesson.id}\0${lesson.version}\0${exercise.id}`)).length;
    return {id:lesson.id,title:lesson.title,version:lesson.version,completedExercises,totalExercises:required.length,completed:required.length>0 && completedExercises===required.length};
  });
  const groups = [{id:'lesson',label:'Уроки',status:attempts.length?'available':'no_data',rows:attempts.map(row=>({task:`${row.lesson_id} / ${row.exercise_id}`,skill:row.skill,verdict:row.verdict}))}];
  for (const [id,label,filename,table,sql] of [
    ['reading','Чтение','reading.sqlite','reading_attempts',"SELECT question_id AS task, json_extract(result_json,'$.verdict') AS verdict FROM reading_attempts"],
    ['kanji','Чтения кандзи','kanji.sqlite','kanji_attempts',"SELECT word_id AS task, CASE correct WHEN 1 THEN 'correct' WHEN 0 THEN 'incorrect' ELSE 'other' END AS verdict FROM kanji_attempts"],
    ['kana','Кана','kana.sqlite','kana_attempts',"SELECT script || ' / ' || character AS task, CASE correct WHEN 1 THEN 'correct' WHEN 0 THEN 'incorrect' ELSE 'other' END AS verdict FROM kana_attempts"],
    ['writing','Письмо','writing.sqlite','writing_attempts',"SELECT task_id AS task, json_extract(result_json,'$.verdict') AS verdict FROM writing_attempts"]
  ]) {
    try {let rows=readOnly(join(dataRoot,filename),db=>hasTable(db,table)?db.prepare(sql).all():[]) ?? [];
      if(id==='kanji' && rows.length) {
        const allowed=new Set(['hon','neko','mizu','watashi']);
        const words=new Map(searchDictionary('').entries.filter(word=>allowed.has(word.id)).map(word=>[word.id,`${word.japanese} — ${word.meaning}`]));
        rows=rows.map(row=>({...row,task:words.get(row.task) ?? 'Неизвестное слово из старой записи'}));
      }
      groups.push({id,label,status:rows.length?'available':'no_data',rows});
    } catch {groups.push({id,label,status:'unavailable',rows:[]});}
  }
  const breakdown=groups.map(({id,label,status,rows})=>{
    const tasks=new Map(), skills=new Map();
    function add(map,key,verdict){
      if(typeof key!=='string' || !key || key.length>256) key='Не размечено';
      let item=map.get(key);if(!item){item={id:key,total:0,correct:0,incorrect:0,disputed:0,other:0};map.set(key,item);}
      item.total++;if(['correct','incorrect','disputed'].includes(verdict))item[verdict]++;else item.other++;
    }
    for(const row of rows){add(tasks,row.task,row.verdict);if(id==='lesson')add(skills,row.skill,row.verdict);}
    return {id,label,status,total:rows.length,tasks:[...tasks.values()],skills:[...skills.values()]};
  });
  let chapterPractice, transferRows=[], transferStatus;
  try {
    transferRows=readOnly(join(dataRoot,'learner.sqlite'),db=>hasTable(db,'chapter_practice_attempts') ? db.prepare('SELECT chapter_id,task_id,version,verdict,hint_used,created_at FROM chapter_practice_attempts').all() : []) ?? [];
    transferStatus=transferRows.length?'available':'no_data';
  } catch {transferStatus='unavailable';}
  try {
    const rows=readOnly(join(dataRoot,'learner.sqlite'),db=>hasTable(db,'chapter_practice_attempts') ? db.prepare('SELECT chapter_id,task_id,version,verdict,hint_used,count(*) AS count FROM chapter_practice_attempts GROUP BY chapter_id,task_id,version,verdict,hint_used').all() : []) ?? [];
    const versions=new Map(getChapterPracticeContent().map(task=>[`${task.chapterId}\0${task.id}`,task.version]));
    const chapterNames=new Map(getCurriculum().chapters.map(chapter=>[chapter.id,chapter.title]));
    const chapters=new Map();
    function blank(){return {total:0,independentCorrect:0,assistedCorrect:0,incorrect:0,disputed:0,other:0};}
    for(const row of rows){
      const chapterKey=chapterNames.has(row.chapter_id) ? row.chapter_id : null;
      if(!chapters.has(chapterKey))chapters.set(chapterKey,{id:chapterKey,title:chapterNames.get(chapterKey) ?? 'Неизвестная глава из старой записи',current:blank(),previous:blank()});
      const target=chapters.get(chapterKey)[versions.get(`${row.chapter_id}\0${row.task_id}`)===row.version?'current':'previous'];target.total+=row.count;
      if(row.verdict==='correct' && row.hint_used===0)target.independentCorrect+=row.count;
      else if(row.verdict==='correct' && row.hint_used===1)target.assistedCorrect+=row.count;
      else if(row.verdict==='incorrect')target.incorrect+=row.count;
      else if(row.verdict==='disputed')target.disputed+=row.count;
      else target.other+=row.count;
    }
    chapterPractice={status:rows.length?'available':'no_data',chapters:[...chapters.values()]};
  } catch {chapterPractice={status:'unavailable',chapters:[]};}
  let diagnosticRows=[], diagnosticStatus;
  try {
    diagnosticRows=readOnly(join(dataRoot,'diagnostics.sqlite'),db=>hasTable(db,'diagnostic_attempts') ? db.prepare('SELECT result_json FROM diagnostic_attempts').all() : []) ?? [];
    diagnosticStatus=diagnosticRows.length?'available':'no_data';
  } catch {diagnosticStatus='unavailable';}
  const skillMap=buildSkillMap(lessonContent,attempts,transferRows,transferStatus,diagnosticRows,diagnosticStatus);
  return {attempts:counts,reviews:{total:reviewTimes.length},today:byDay.get(today),activity,lessons,breakdown,chapterPractice,skillMap,reviewAnalytics:reviewAnalytics(reviewRows,now,reviewStatus)};
}
