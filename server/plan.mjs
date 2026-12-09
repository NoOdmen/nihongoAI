import { existsSync, readFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { getProgress } from './progress.mjs';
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
function dueReviewCount(root, now) {
  const cardPath=join(root,'anki-cards.json'); if (!existsSync(cardPath)) return {available:false,due:0};
  const doc=JSON.parse(readFileSync(cardPath,'utf8')); if (!Array.isArray(doc.cards)) throw new Error('Invalid cards');
  const ids=new Set(doc.cards.map(card=>card.id));
  const path=join(root,'reviews.sqlite'); if (!existsSync(path)) return {available:ids.size>0,due:0};
  const db=new DatabaseSync(path,{readOnly:true});
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='fsrs_cards'").get()) return {available:ids.size>0,due:0};
    const due=db.prepare('SELECT id FROM fsrs_cards WHERE due_at<=?').all(now.toISOString()).filter(row=>ids.has(row.id)).length;
    return {available:ids.size>0,due};
  } finally {db.close();}
}
export function getDailyPlan(root, now = new Date()) {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) throw new RangeError('Invalid date');
  const settings=readSettings(root), progress=getProgress(root,now), reviews=dueReviewCount(root,now);
  const completed=new Set(progress.lessons.filter(item=>item.completed).map(item=>item.id));
  const next=getCurriculum().lessons.find(item=>!completed.has(item.id) && item.prerequisites.every(id=>completed.has(id)));
  const suggestions=[];
  const remainingGoal = Math.max(0,settings.dailyGoal-progress.today.reviews);
  if (reviews.due && remainingGoal) suggestions.push({kind:'review',count:Math.min(reviews.due,remainingGoal),reason:'Есть карточки, срок повторения которых наступил.',estimatedMinutes:null});
  if (next) suggestions.push({kind:'lesson',id:next.id,title:next.title,reason:'Предпосылки выполнены, урок ещё не завершён.',estimatedMinutes:null});
  return {date:progress.today.date,settings,remainingReviewGoal:remainingGoal,activity:{attempts:progress.today.attempts,reviews:progress.today.reviews},reviews,suggestions,explanation:'План составлен по локальным результатам и срокам повторения, без AI. Длительность действий пока не измерена.'};
}
