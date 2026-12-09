import { existsSync, readFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { getProgress } from './progress.mjs';
import { getReviewCounts } from './reviews.mjs';
import { getCurriculum } from './curriculum.mjs';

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

export function getDailyPlan(root, now = new Date()) {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) throw new RangeError('Invalid date');
  const settings=readSettings(root), progress=getProgress(root,now), reviews=reviewCounts(root,now);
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
  const dueCount=Math.min(reviews.due ?? 0,remainingGoal);
  if (dueCount) suggestions.push({kind:'review',count:dueCount,reason:'Есть карточки, срок повторения которых наступил.',estimatedMinutes:null});
  const newCount=Math.min(reviews.newAvailable ?? 0,Math.max(0,remainingGoal-dueCount));
  if (newCount) suggestions.push({kind:'new_cards',count:newCount,reason:'Доступны новые карточки в пределах дневного лимита.',estimatedMinutes:null});
  if (next) suggestions.push({kind:'lesson',id:next.id,title:next.title,action:recent?'resume':'start',exerciseId:recent?.exercise_id ?? null,reason:recent?'Последний начатый доступный урок ещё не завершён.':'Предпосылки выполнены, урок ещё не завершён.',estimatedMinutes:null});
  if (mistake) {const lesson=available.get(mistake.lesson_id);suggestions.push({kind:'practice_error',lessonId:lesson.id,exerciseId:mistake.exercise_id,title:lesson.title,reason:'В последней попытке этого задания за 30 дней была известная ошибка.',estimatedMinutes:null});}
  return {date:progress.today.date,settings,remainingReviewGoal:remainingGoal,activity:{attempts:progress.today.attempts,reviews:progress.today.reviews},reviews,suggestions,explanation:'План составлен по локальным результатам и срокам повторения, без AI. Длительность действий пока не измерена.'};
}
