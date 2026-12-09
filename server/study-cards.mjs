import { join } from 'node:path';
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
export function listStudyCards(dataRoot) {
  const db = openDb(dataRoot);
  try {return db.prepare('SELECT id,deck,front,back FROM study_cards ORDER BY id').all().map(cardFromRow);}
  finally {db.close();}
}
