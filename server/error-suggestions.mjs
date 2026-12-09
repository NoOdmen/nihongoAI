import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { searchDictionary } from './dictionary.mjs';

// Only exact, authored exercise IDs with an explicit lexical link are eligible.
const links = {
  'starter-topic-copula-1':['starter-topic-copula','hon'],
  'starter-negative-copula-1':['starter-negative-copula','mizu'],
  'starter-negative-copula-2':['starter-negative-copula','hon'],
  'starter-question-ka-1':['starter-question-ka','mizu'],
  'starter-question-ka-2':['starter-question-ka','neko'],
  'starter-also-mo-1':['starter-also-mo','hon'],
  'starter-possessive-no-1':['starter-possessive-no','hon'],
  'starter-possessive-no-2':['starter-possessive-no','tomodachi'],
  'starter-object-wo-1':['starter-object-wo','hon'],
  'starter-object-wo-2':['starter-object-wo','mizu'],
  'starter-verb-negative-1':['starter-verb-negative','mizu'],
  'starter-time-ni-2':['starter-time-ni','hon']
};
const coverage = 'Подсказки по последним 500 ответам в отдельных авторских упражнениях. Ошибка может быть связана с грамматикой или вниманием и не доказывает незнание слова. Добавление в повторение выполняется только по вашему выбору.';

export function getErrorSuggestions(dataRoot) {
  const path = join(dataRoot,'learner.sqlite');
  if (!existsSync(path)) return {coverage,suggestions:[]};
  const db = new DatabaseSync(path,{readOnly:true});
  try {
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF');
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='lesson_attempts'").get()) return {coverage,suggestions:[]};
    const columns = new Set(db.prepare('PRAGMA table_info(lesson_attempts)').all().map(row => row.name));
    if (!['lesson_id','exercise_id','verdict'].every(column => columns.has(column))) return {coverage,suggestions:[]};
    const rows = db.prepare('SELECT lesson_id,exercise_id,verdict FROM lesson_attempts ORDER BY rowid DESC LIMIT 500').all();
    const words = new Map(searchDictionary().entries.map(word => [word.id,word]));
    const seenExercises = new Set(), seenWords = new Set(), suggestions = [];
    for (const row of rows) {
      const key = `${row.lesson_id}\0${row.exercise_id}`;
      if (seenExercises.has(key)) continue;
      seenExercises.add(key);
      const link = links[row.exercise_id];
      if (!link || link[0] !== row.lesson_id || row.verdict !== 'incorrect' || seenWords.has(link[1])) continue;
      const word = words.get(link[1]);
      if (!word) continue;
      seenWords.add(word.id);
      suggestions.push({wordId:word.id,japanese:word.japanese,reading:word.reading,meaning:word.meaning,lessonId:row.lesson_id,exerciseId:row.exercise_id,reason:'В последнем ответе на связанное упражнение была ошибка. Слово можно повторить; причина ошибки может быть другой.'});
    }
    return {coverage,suggestions};
  } finally {db.close();}
}
