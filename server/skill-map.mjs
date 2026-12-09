import { getChapterPracticeContent } from './chapter-practice-content.mjs';

// A lesson is the narrowest reviewed association available for transfer tasks.
// A linked transfer can cover several lessons, so it is not proof of each skill.
export function buildSkillMap(lessons, lessonRows, transferRows, transferStatus) {
  const map = new Map(lessons.map(lesson => [lesson.id, {
    id: lesson.id, title: lesson.title, goal: lesson.goal ?? null,
    lesson: blank(), transfer: blank()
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
  for (const item of map.values()) for (const source of [item.lesson,item.transfer]) {
    source.distinctTasks = source.tasks.size;
    delete source.tasks;
  }
  return {transferStatus, items:[...map.values()]};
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
