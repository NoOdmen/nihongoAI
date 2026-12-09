import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { searchDictionary } from './dictionary.mjs';

function openDb(root) {
  const db = new DatabaseSync(join(root,'reviews.sqlite'));
  try {
    db.exec(`PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS study_cards (id TEXT PRIMARY KEY, source_type TEXT NOT NULL, source_id TEXT NOT NULL, deck TEXT NOT NULL, front TEXT NOT NULL, back TEXT NOT NULL);`);
    return db;
  } catch (error) { db.close(); throw error; }
}
function cardFromRow(row) {return {id:row.id,deck:row.deck,front:row.front,back:row.back};}

export function addStudyCard(dataRoot,input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(k => !['wordId','direction'].includes(k)) || typeof input.wordId !== 'string' || (input.direction !== undefined && !['jp-ru','ru-jp'].includes(input.direction))) throw new RangeError('Invalid source');
  const word = searchDictionary().entries.find(entry => entry.id === input.wordId);
  if (!word) throw new RangeError('Unknown word');
  const direction=input.direction ?? 'jp-ru';
  const id = `authored:dictionary:${word.id}:${direction}`;
  const deck=direction==='jp-ru'?'Авторский словарь':'Авторский словарь (русский → японский)';
  const front=direction==='jp-ru'?word.japanese:word.meaning;
  const back=direction==='jp-ru'?`${word.reading} — ${word.meaning}`:`${word.japanese} — ${word.reading}`;
  const db = openDb(dataRoot);
  try {
    const result = db.prepare('INSERT OR IGNORE INTO study_cards VALUES (?,?,?,?,?,?)').run(id,'dictionary',word.id,deck,front,back);
    const row = db.prepare('SELECT id,deck,front,back FROM study_cards WHERE id=?').get(id);
    return {card:cardFromRow(row),added:result.changes === 1};
  } finally {db.close();}
}
// Save only the selected sentence, and use an opaque digest rather than text in the ID.
export function addContextStudyCard(dataRoot,input) {
  if (!input || typeof input!=='object' || Array.isArray(input) || Object.keys(input).some(k=>!['wordId','context'].includes(k)) || typeof input.wordId!=='string' || typeof input.context!=='string' || !input.context.trim() || input.context.length>500 || input.context!==input.context.trim()) throw new RangeError('Invalid context');
  const entries=searchDictionary().entries, word=entries.find(entry=>entry.id===input.wordId);
  if (!word || entries.filter(entry=>entry.japanese===word.japanese).length!==1) throw new RangeError('Unknown or ambiguous word');
  let segments;
  try {segments=Array.from(new Intl.Segmenter('ja',{granularity:'word'}).segment(input.context),item=>item.segment);} catch {segments=input.context.split(/[\s、。！？!?「」『』（）()［］\[\]【】〈〉《》,.;:：；]+/u);}
  if(!segments.includes(word.japanese))throw new RangeError('Word not found in context');
  const hash=createHash('sha256').update(JSON.stringify([word.id,input.context]),'utf8').digest('hex');
  const id=`authored:context:${hash}`,deck='Слова в своём тексте';
  const front=`${word.japanese}\n${input.context}`,back=`${word.reading} — ${word.meaning}`;
  const db=openDb(dataRoot);
  try {
    const result=db.prepare('INSERT OR IGNORE INTO study_cards VALUES (?,?,?,?,?,?)').run(id,'context',word.id,deck,front,back);
    const row=db.prepare('SELECT id,deck,front,back FROM study_cards WHERE id=?').get(id);
    return {card:cardFromRow(row),added:result.changes===1};
  } finally {db.close();}
}
export function listStudyCards(dataRoot) {
  const db = openDb(dataRoot);
  try {return db.prepare('SELECT id,deck,front,back FROM study_cards ORDER BY id').all().map(cardFromRow);}
  finally {db.close();}
}
