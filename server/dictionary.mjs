import { DatabaseSync } from 'node:sqlite';
import { getCurriculum } from './curriculum.mjs';

// Small authored index; fields and examples require linguistic review.
const words = [
  {id:'hon',japanese:'本',reading:'ほん',meaning:'книга',partOfSpeech:'существительное'},
  {id:'neko',japanese:'猫',reading:'ねこ',meaning:'кошка',partOfSpeech:'существительное'},
  {id:'mizu',japanese:'水',reading:'みず',meaning:'вода',partOfSpeech:'существительное'},
  {id:'watashi',japanese:'私',reading:'わたし',meaning:'я',partOfSpeech:'местоимение'},
  {id:'tomodachi',japanese:'友達',reading:'ともだち',meaning:'друг',partOfSpeech:'существительное'},
  {id:'kore',japanese:'これ',reading:'これ',meaning:'это',partOfSpeech:'местоимение'},
  {id:'sore',japanese:'それ',reading:'それ',meaning:'то',partOfSpeech:'местоимение'}
];
const normalize = value => value.normalize('NFKC').toLocaleLowerCase('ru').trim();
const coverage = 'Семь авторских словарных записей по примерам начальных уроков; это не полный словарь и не подтверждение уровня JLPT. Чтения и переводы требуют лингвистической проверки.';

function entries() {
  const course = getCurriculum();
  return words.map(word => {
    const lessons = course.lessons.filter(lesson => lesson.examples.some(example => example.japanese.includes(word.japanese)));
    const examples = lessons.flatMap(lesson => lesson.examples.filter(example => example.japanese.includes(word.japanese)).map(example => ({...example,lessonId:lesson.id})));
    const sources = lessons.flatMap(lesson => lesson.sources.map(source => ({...source,lessonId:lesson.id})));
    return {...word,examples,sources,lessonIds:lessons.map(lesson => lesson.id)};
  });
}

export function searchDictionary(query = '') {
  if (typeof query !== 'string' || query.length > 200) throw new RangeError('Invalid dictionary query');
  const needle = normalize(query);
  const matches = entries().filter(word => !needle || [word.japanese,word.reading,word.meaning].some(value => normalize(value).includes(needle)));
  return {version:'1',status:'review_needed',coverage,query,total:matches.length,entries:matches};
}

function openDb(path) {
  const db = new DatabaseSync(path);
  try {db.exec('PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS favorites (word_id TEXT PRIMARY KEY)'); return db;}
  catch (error) {db.close(); throw error;}
}
export function getDictionaryFavorites(dbPath) {
  const db = openDb(dbPath);
  try {return {ids:db.prepare('SELECT word_id FROM favorites ORDER BY word_id').all().map(row => row.word_id)};}
  finally {db.close();}
}
export function setDictionaryFavorite(dbPath,input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(k => !['id','favorite'].includes(k)) || typeof input.favorite !== 'boolean' || !words.some(word => word.id === input.id)) throw new RangeError('Invalid favorite');
  const db = openDb(dbPath);
  try {
    if (input.favorite) db.prepare('INSERT OR IGNORE INTO favorites VALUES (?)').run(input.id);
    else db.prepare('DELETE FROM favorites WHERE word_id=?').run(input.id);
    return {ids:db.prepare('SELECT word_id FROM favorites ORDER BY word_id').all().map(row => row.word_id)};
  } finally {db.close();}
}
