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

// Journal exposes only authored task labels and local links, never learner answers or attempt IDs.
export async function getErrorJournal(dataRoot) {
  const {getCurriculum}=await import('./curriculum.mjs');
  const {getLesson}=await import('./lesson.mjs');
  const {getChapterPracticeContent}=await import('./chapter-practice-content.mjs');
  const {listReadings,getReading}=await import('./reading.mjs');
  const curriculum=getCurriculum(),lessons=new Map([getLesson(),...curriculum.lessons.map(item=>getLesson(item.id))].map(item=>[item.id,item]));
  const practice=getChapterPracticeContent(),byTask=new Map(practice.map(item=>[item.id,item]));
  const onlyTaskInChapter=id=>practice.filter(item=>item.chapterId===id).length===1;
  const readings=new Map(listReadings().map(item=>[item.id,getReading(item.id)]));
  const chapterNames=new Map(curriculum.chapters.map(item=>[item.id,item.title]));
  const readLink=(id,question)=>`/reading?text=${encodeURIComponent(id)}&question=${encodeURIComponent(question)}`;
  const lessonLink=(id,exercise)=>`/course?lesson=${encodeURIComponent(id)}&exercise=${encodeURIComponent(exercise)}`;
  const practiceLink=id=>`/course?practice=${encodeURIComponent(id)}`;
  const relatedForLesson=id=>{const target=practice.find(item=>item.lessonIds.includes(id) && onlyTaskInChapter(item.chapterId));return target?{label:`Практика главы «${chapterNames.get(target.chapterId) ?? 'Курс'}»`,href:practiceLink(target.chapterId)}:null;};
  const relatedForPractice=task=>{for(const id of task.lessonIds){const lesson=lessons.get(id);if(lesson?.exercises?.length)return {label:`Упражнение урока «${lesson.title}»`,href:lessonLink(id,lesson.exercises[0].id)};}return null;};
  const readingRelated={'starter-library-schedule/schedule-start':'places','starter-library-schedule/schedule-end':'places','starter-route-message/route-end':'places'};
  const sources=[];
  function collect(filename,reader) {
    const path=join(dataRoot,filename);if(!existsSync(path))return;
    try {const db=new DatabaseSync(path,{readOnly:true});try{db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF');reader(db);}finally{db.close();}}
    catch {sources.push(filename==='learner.sqlite'?'уроки и практика':'чтение');}
  }
  const rows=[];
  const has=(db,table)=>Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table));
  collect('learner.sqlite',db=>{
    if(has(db,'lesson_attempts')){
      const columns=new Set(db.prepare('PRAGMA table_info(lesson_attempts)').all().map(row=>row.name));
      const lesson=columns.has('lesson_id')?'lesson_id':"'desuka-prototype' AS lesson_id";
      const version=columns.has('lesson_version')?'lesson_version':"'1' AS lesson_version";
      for(const row of db.prepare(`SELECT ${lesson},${version},exercise_id,verdict,created_at FROM lesson_attempts ORDER BY rowid DESC LIMIT 500`).all()){
        const item=lessons.get(row.lesson_id),task=item?.exercises.find(exercise=>exercise.id===row.exercise_id);
        if(!task || row.lesson_version!==item.version)continue;
        rows.push({key:`lesson:${item.id}:${task.id}`,type:'lesson',title:`${item.title}: ${task.prompt}`,verdict:row.verdict,createdAt:row.created_at,href:lessonLink(item.id,task.id),related:relatedForLesson(item.id)});
      }
    }
    if(has(db,'chapter_practice_attempts'))for(const row of db.prepare('SELECT task_id,chapter_id,version,verdict,created_at FROM chapter_practice_attempts ORDER BY rowid DESC LIMIT 500').all()){
      const task=byTask.get(row.task_id);if(!task || task.chapterId!==row.chapter_id || task.version!==row.version || !onlyTaskInChapter(task.chapterId))continue;
      rows.push({key:`practice:${task.id}`,type:'practice',title:`Практика главы «${chapterNames.get(task.chapterId) ?? 'Курс'}»: ${task.prompt}`,verdict:row.verdict,createdAt:row.created_at,href:practiceLink(task.chapterId),related:relatedForPractice(task)});
    }
  });
  collect('reading.sqlite',db=>{
    if(!has(db,'reading_attempts'))return;
    const query="SELECT question_id,json_extract(result_json,'$.readingId') AS readingId,json_extract(result_json,'$.version') AS version,json_extract(result_json,'$.verdict') AS verdict,json_extract(result_json,'$.createdAt') AS createdAt FROM reading_attempts ORDER BY rowid DESC LIMIT 500";
    for(const row of db.prepare(query).all()){
      const reading=readings.get(row.readingId),question=reading?.questions.find(item=>item.id===row.question_id);if(!question || reading.version!==row.version)continue;
      const chapter=readingRelated[`${reading.id}/${question.id}`],task=practice.find(item=>item.chapterId===chapter && onlyTaskInChapter(chapter));
      rows.push({key:`reading:${reading.id}:${question.id}`,type:'reading',title:`${reading.title}: ${question.prompt}`,verdict:row.verdict,createdAt:row.createdAt,href:readLink(reading.id,question.id),related:task?{label:`Практика главы «${chapterNames.get(chapter)}»`,href:practiceLink(chapter)}:null});
    }
  });
  rows.sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)));
  const seen=new Set(),entries=[];
  for(const {key,...row} of rows){if(seen.has(key))continue;seen.add(key);if(!['incorrect','disputed'].includes(row.verdict))continue;entries.push(row);if(entries.length===30)break;}
  return {entries,unavailable:sources,scope:'Последние результаты по отдельным заданиям; спорные ответы не считаются ошибками.'};
}
