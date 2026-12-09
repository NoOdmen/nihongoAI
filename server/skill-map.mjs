import { getChapterPracticeContent } from './chapter-practice-content.mjs';
import { getDiagnosticEvidenceDefinitions, getDiagnostic } from './diagnostics.mjs';

// Reviewed direct constructions only; reading questions test comprehension of
// a passage, so the grammar occurring in that passage is not linked here.
const checkpointLinks = new Map([
  ['grammar-negative','starter-negative-copula'],
  ['grammar-also','starter-also-mo'],
  ['write-question','starter-question-ka'],
  ['write-object','starter-object-wo']
]);

// A lesson is the narrowest reviewed association available for transfer tasks.
// A linked transfer can cover several lessons, so it is not proof of each skill.
export function buildSkillMap(lessons, lessonRows, transferRows, transferStatus, diagnosticRows, diagnosticStatus) {
  const map = new Map(lessons.map(lesson => [lesson.id, {
    id: lesson.id, title: lesson.title, goal: lesson.goal ?? null,
    lesson: blank(), transfer: blank(), diagnostic: blank()
  }]));
  const lessonLookup = new Map(lessons.map(lesson => [lesson.id, lesson]));
  const transfers = new Map(getChapterPracticeContent().map(task => [task.id, task]));
  for (const row of lessonRows) {
    const lesson = lessonLookup.get(row.lesson_id);
    if (!lesson || row.lesson_version !== lesson.version || !lesson.exercises.some(exercise => exercise.id === row.exercise_id)) continue;
    add(map.get(lesson.id).lesson, row, row.exercise_id, 'unknown');
  }
  if (transferStatus !== 'unavailable') for (const row of transferRows) {
    const task = transfers.get(row.task_id);
    if (!task || task.chapterId !== row.chapter_id || task.version !== row.version) continue;
    for (const id of new Set(task.lessonIds)) if (map.has(id)) add(map.get(id).transfer, row, task.id, row.hint_used === 0 ? 'independent' : row.hint_used === 1 ? 'assisted' : 'unknown');
  }
  const definitions=new Map(getDiagnosticEvidenceDefinitions().map(set=>[set.id,set]));
  const checkpoint=getDiagnostic('intro-curriculum-checkpoint');
  if(checkpoint.version==='1') definitions.set(checkpoint.id,{
    id:checkpoint.id,version:checkpoint.version,
    items:checkpoint.items.map(item=>({id:item.id,lessonId:checkpointLinks.get(item.id)===item.lessonId?item.lessonId:null}))
  });
  let skippedDiagnosticRecords=0;
  for (const row of diagnosticRows) {
    let result;
    try {result=JSON.parse(row.result_json);} catch {skippedDiagnosticRecords++;continue;}
    if (!result || typeof result !== 'object') {skippedDiagnosticRecords++;continue;}
    const set=definitions.get(result.diagnosticId);
    // Unknown sets and older versions are outside the map's explicit scope.
    if (!set || result.version !== set.version) continue;
    if (!Array.isArray(result.results)) {skippedDiagnosticRecords++;continue;}
    const items=new Map(set.items.map(item=>[item.id,item]));
    const seen=new Set();
    const valid=result.results.length===items.size && result.results.every(entry=>{
      if (!entry || !items.has(entry.itemId) || seen.has(entry.itemId)) return false;
      seen.add(entry.itemId);
      return (entry.correct===true && (entry.verdict===undefined || entry.verdict==='correct')) ||
        (entry.correct===false && (entry.verdict===undefined || entry.verdict==='incorrect')) ||
        (entry.correct===null && entry.verdict==='disputed');
    });
    if (!valid) {skippedDiagnosticRecords++;continue;}
    for (const entry of result.results) {
      const item=items.get(entry.itemId), target=map.get(item.lessonId);
      if (!target) continue;
      const verdict=entry.correct===null?'disputed':entry.correct?'correct':'incorrect';
      add(target.diagnostic,{verdict,created_at:result.createdAt},`${set.id}\0${item.id}`,'unknown');
    }
  }
  for (const item of map.values()) for (const source of [item.lesson,item.transfer,item.diagnostic]) {
    source.distinctTasks = source.tasks.size;
    delete source.tasks;
  }
  return {transferStatus, diagnosticStatus, skippedDiagnosticRecords, items:[...map.values()]};
}
function blank() { return {total:0,independentCorrect:0,assistedCorrect:0,unknownAssistanceCorrect:0,incorrect:0,disputed:0,other:0,distinctTasks:0,lastAttempt:null,tasks:new Set()}; }
function add(target,row,task,assistance) {
  target.total++; target.tasks.add(task);
  if (row.verdict === 'correct') target[assistance === 'independent' ? 'independentCorrect' : assistance === 'assisted' ? 'assistedCorrect' : 'unknownAssistanceCorrect']++;
  else if (row.verdict === 'incorrect') target.incorrect++;
  else if (row.verdict === 'disputed') target.disputed++;
  else target.other++;
  const date = new Date(row.created_at);
  if (typeof row.created_at === 'string' && !Number.isNaN(date.getTime())) {
    const iso = date.toISOString(); if (!target.lastAttempt || iso > target.lastAttempt) target.lastAttempt = iso;
  }
}
