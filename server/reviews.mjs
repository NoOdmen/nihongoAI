import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DefaultScheduler, Rating } from 'ts-fsrs';

const scheduler = await DefaultScheduler({version:'FSRS-7', enableFuzz:false});
// Whole percentages are deliberately bounded to avoid extreme review loads.
const schedulers = new Map(await Promise.all(Array.from({length:28},async(_,i)=>{
  const percent=i+70;
  return [percent,percent===90?scheduler:await DefaultScheduler({version:'FSRS-7',enableFuzz:false,desiredRetention:percent/100})];
})));
const ratings = {again:Rating.Again, hard:Rating.Hard, good:Rating.Good, easy:Rating.Easy};
const defaultSettings = Object.freeze({newCardLimit:20,desiredRetention:90});

function cards(root, activeDb) {
  let doc, absent = false;
  try { doc = JSON.parse(readFileSync(join(root, 'anki-cards.json'), 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; absent = true; }
  let authored = [];
  const db = activeDb ?? (existsSync(join(root,'reviews.sqlite')) ? new DatabaseSync(join(root,'reviews.sqlite'),{readOnly:true}) : null);
  try {
    if (db && db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='study_cards'").get()) authored = db.prepare('SELECT id,deck,front,back FROM study_cards ORDER BY id').all().map(row => ({...row}));
  } finally {if (db && !activeDb) db.close();}
  if (absent && !authored.length) return null;
  if (absent) doc = {cards:[]};
  if (!doc || !Array.isArray(doc.cards)) throw new Error('Invalid card data');
  const seen = new Set();
  for (const card of doc.cards) {
    if (!card || !['id','deck','front','back'].every(k => typeof card[k] === 'string') || !card.id || card.id.length > 256 || seen.has(card.id)) throw new Error('Invalid card data');
    seen.add(card.id);
  }
  for (const card of authored) {
    if (seen.has(card.id)) throw new Error('Review card ID collision');
    seen.add(card.id);
  }
  return [...doc.cards,...authored];
}
function openDb(root) {
  const db = new DatabaseSync(join(root,'reviews.sqlite'));
  try {
    db.exec(`PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS fsrs_cards (id TEXT PRIMARY KEY, due_at TEXT NOT NULL, state_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS fsrs_log (client_id TEXT PRIMARY KEY, card_id TEXT NOT NULL, rating TEXT NOT NULL, due_at TEXT NOT NULL, log_json TEXT NOT NULL);`);
    return db;
  } catch (error) {db.close(); throw error;}
}
const digest = value => createHash('sha256').update(value,'utf8').digest('hex');
const cardVersion = card => digest(JSON.stringify([card.id,card.deck,card.front,card.back]));
const scheduleVersion = row => digest(row ? JSON.stringify([row.due_at,row.state_json]) : 'new');
export function prepareOfflineReview(dataRoot, id, now = new Date()) {
  validateNow(now);
  validateId(id);
  const card = cards(dataRoot)?.find(item => item.id === id);
  if (!card) throw new RangeError('Unknown card');
  const db = openDb(dataRoot);
  try {
    const row = db.prepare('SELECT state_json,due_at FROM fsrs_cards WHERE id=?').get(id);
    if (row && row.due_at > now.toISOString()) throw new RangeError('Card is not due');
    if (!row && !newCardsLeft(db,now)) { const error=new RangeError('Daily new card limit'); error.code='NEW_CARD_LIMIT'; throw error; }
    return {id:card.id,deck:card.deck,front:card.front,back:card.back,version:cardVersion(card),scheduleRevision:scheduleVersion(row)};
  } finally {db.close();}
}
function validateId(id) { if (typeof id !== 'string' || !id || id.length > 256) throw new RangeError('Invalid card ID'); }
function validateNow(now) {if (!(now instanceof Date) || Number.isNaN(now.getTime())) throw new RangeError('Invalid date');}

function readSettings(db) {
  if (!hasTable(db,'review_settings')) return {...defaultSettings};
  const row=db.prepare('SELECT new_card_limit,desired_retention FROM review_settings WHERE id=1').get();
  if (!row) return {...defaultSettings};
  return validateSettings({newCardLimit:row.new_card_limit,desiredRetention:row.desired_retention});
}
function validateSettings(input) {
  if (!input || typeof input!=='object' || Array.isArray(input) || Object.keys(input).length!==2 || !Object.hasOwn(input,'newCardLimit') || !Object.hasOwn(input,'desiredRetention') || !Number.isInteger(input.newCardLimit) || input.newCardLimit<0 || input.newCardLimit>200 || !Number.isInteger(input.desiredRetention) || input.desiredRetention<70 || input.desiredRetention>97) throw new RangeError('Invalid review settings');
  return {newCardLimit:input.newCardLimit,desiredRetention:input.desiredRetention};
}
export function getReviewSettings(root) {
  const path=join(root,'reviews.sqlite');
  if (!existsSync(path)) return {...defaultSettings};
  const db=new DatabaseSync(path,{readOnly:true});
  try {return readSettings(db);} finally {db.close();}
}
export function saveReviewSettings(root,input) {
  const settings=validateSettings(input),db=openDb(root);
  try {
    db.exec('CREATE TABLE IF NOT EXISTS review_settings (id INTEGER PRIMARY KEY CHECK(id=1), new_card_limit INTEGER NOT NULL, desired_retention INTEGER NOT NULL)');
    db.prepare('INSERT INTO review_settings VALUES (1,?,?) ON CONFLICT(id) DO UPDATE SET new_card_limit=excluded.new_card_limit,desired_retention=excluded.desired_retention').run(settings.newCardLimit,settings.desiredRetention);
    return settings;
  } finally {db.close();}
}

function newCardsLeft(db, now) {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const {count} = db.prepare(`
    SELECT count(DISTINCT card_id) AS count FROM fsrs_log
    WHERE json_valid(log_json) AND json_extract(log_json, '$.scheduleStatus') = 'new'
      AND julianday(json_extract(log_json, '$.reviewTime')) >= julianday(?)
      AND julianday(json_extract(log_json, '$.reviewTime')) < julianday(?)
      AND julianday(json_extract(log_json, '$.reviewTime')) <= julianday(?)
  `).get(start.toISOString(), end.toISOString(), now.toISOString());
  return Math.max(0, readSettings(db).newCardLimit - count);
}

function hasTable(db,name) {return Boolean(db?.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name));}
function queuePolicy(all,db,now) {
  const states = new Map((hasTable(db,'fsrs_cards') ? db.prepare('SELECT id,due_at FROM fsrs_cards').all() : []).map(row=>[row.id,row.due_at]));
  const instant=now.toISOString();
  const due=all.filter(card=>states.has(card.id) && states.get(card.id)<=instant);
  due.sort((a,b)=>states.get(a.id).localeCompare(states.get(b.id)) || a.id.localeCompare(b.id));
  const fresh=all.filter(card=>!states.has(card.id)).sort((a,b)=>a.id.localeCompare(b.id));
  const remaining=hasTable(db,'fsrs_log') ? newCardsLeft(db,now) : readSettings(db).newCardLimit;
  return {due,fresh,allowance:Math.min(fresh.length,remaining)};
}
// Plan reads the exact queue policy without creating or migrating a learner database.
export function getReviewCounts(dataRoot,now=new Date()) {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) throw new RangeError('Invalid date');
  const all=cards(dataRoot);
  if (!all?.length) return {available:false,due:null,newAvailable:null,status:'empty'};
  const path=join(dataRoot,'reviews.sqlite');const db=existsSync(path)?new DatabaseSync(path,{readOnly:true}):null;
  try {const queue=queuePolicy(all,db,now);return {available:true,due:queue.due.length,newAvailable:queue.allowance,status:'available'};}
  finally {db?.close();}
}
export function nextReview(dataRoot,requestedId,now=new Date()) {
  validateNow(now);
  if(requestedId!==undefined)validateId(requestedId);
  const all=cards(dataRoot);
  if (!all) return requestedId===undefined?{card:null,remaining:0,available:false}:{card:null,remaining:0,available:false,selection:'missing'};
  const db=openDb(dataRoot);
  try {
    const {due,fresh,allowance}=queuePolicy(all,db,now);
    let first=due[0] ?? (allowance>0?fresh[0]:null);
    if(requestedId!==undefined){
      const target=all.find(item=>item.id===requestedId);let selection;
      if(!target)selection='missing';else if(due.some(item=>item.id===requestedId))selection='ready';else if(fresh.some(item=>item.id===requestedId))selection=allowance>0?'ready':'new_limit';else selection='not_due';
      first=selection==='ready'?target:null;return {card:first?{id:first.id,deck:first.deck,front:first.front}:null,remaining:due.length+allowance,available:true,selection};
    }
    const result={card:first?{id:first.id,deck:first.deck,front:first.front}:null,remaining:due.length+allowance,available:true};
    if(!first && fresh.length>0)result.newLimitReached=true;
    return result;
  } finally {db.close();}
}

export function revealReview(dataRoot, input) {
  if (!input || Object.keys(input).some(k => k !== 'id')) throw new RangeError('Invalid request');
  validateId(input.id);
  const card = cards(dataRoot)?.find(item => item.id === input.id);
  if (!card) throw new RangeError('Unknown card');
  return {back:card.back};
}

export function rateReview(dataRoot, input, now=new Date()) {
  validateNow(now);
  if (!input || Object.keys(input).some(k => !['id','clientId','rating','expectedCardVersion','expectedScheduleRevision'].includes(k))) throw new RangeError('Invalid request');
  validateId(input.id);
  if (typeof input.clientId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(input.clientId) || !Object.hasOwn(ratings,input.rating)) throw new RangeError('Invalid rating');
  const hasVersion = input.expectedCardVersion !== undefined || input.expectedScheduleRevision !== undefined;
  if (hasVersion && ![input.expectedCardVersion,input.expectedScheduleRevision].every(value=>typeof value==='string' && /^[a-f0-9]{64}$/.test(value))) throw new RangeError('Invalid review version');
  const db = openDb(dataRoot);
  try {
    db.exec('BEGIN IMMEDIATE');
    try {
      const old = db.prepare('SELECT * FROM fsrs_log WHERE client_id=?').get(input.clientId);
      if (old) {
        if (old.card_id !== input.id || old.rating !== input.rating) {const error = new Error('Review ID already used'); error.code='ID_CONFLICT'; throw error;}
        db.exec('COMMIT'); return {dueAt:old.due_at};
      }
      const selected = cards(dataRoot,db)?.find(card => card.id === input.id);
      if (!selected) throw new RangeError('Unknown card');
      const row = db.prepare('SELECT state_json,due_at FROM fsrs_cards WHERE id=?').get(input.id);
      if (hasVersion && (cardVersion(selected) !== input.expectedCardVersion || scheduleVersion(row) !== input.expectedScheduleRevision)) {const error=new RangeError('Card or schedule changed');error.code='REVIEW_VERSION_MISMATCH';throw error;}
      if (row && row.due_at > now.toISOString()) throw new RangeError('Card is not due');
      if (!row && !newCardsLeft(db, now)) {
        const error = new RangeError('Daily new card limit');
        error.code = 'NEW_CARD_LIMIT';
        throw error;
      }
      const activeScheduler=schedulers.get(readSettings(db).desiredRetention);
      const card = row ? JSON.parse(row.state_json) : activeScheduler.newCard({cardId:input.id,now});
      if (row) {card.dueAt = new Date(card.dueAt); card.lastReviewAt = card.lastReviewAt ? new Date(card.lastReviewAt) : null;}
      const result = activeScheduler.review({card,grade:ratings[input.rating],now});
      const dueAt = result.card.dueAt.toISOString();
      db.prepare('INSERT INTO fsrs_cards VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET due_at=excluded.due_at,state_json=excluded.state_json').run(input.id,dueAt,JSON.stringify(result.card));
      db.prepare('INSERT INTO fsrs_log VALUES (?,?,?,?,?)').run(input.clientId,input.id,input.rating,dueAt,JSON.stringify(result.revlog));
      db.exec('COMMIT'); return {dueAt};
    } catch (error) {db.exec('ROLLBACK'); throw error;}
  } finally {db.close();}
}
