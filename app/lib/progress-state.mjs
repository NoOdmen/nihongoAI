export function projectProgress(course, diagnosticIds, lessonIds, rows, attemptRevisions) {
  const attempted = new Set();
  const solved = new Set();
  const pending = new Set();
  const diagnostics = new Map();
  const attemptKinds = { diagnostic: 0, lesson: 0, review: 0 };
  let attempts = 0;
  let correct = 0;
  let lastLesson = null;
  for (const row of rows) {
    const { exercise_id: id, mode } = row;
    const lessonId = lessonIds.get(id);
    if (!lessonId && !diagnosticIds.has(id)) continue;
    if (attemptRevisions) attemptRevisions[id] = Number(row.sequence);
    if (row.correct) pending.delete(id);
    else pending.add(id);
    if (mode === 'diagnostic') {
      attemptKinds.diagnostic++;
      diagnostics.set(id, Boolean(row.correct));
      continue;
    }
    if (!lessonId) continue;
    attemptKinds[mode]++;
    attempted.add(id);
    attempts++;
    if (row.correct) {
      correct++;
      solved.add(id);
    }
    if (mode === 'lesson') lastLesson = lessonId;
  }
  return {
    attempted: [...attempted],
    solved: [...solved],
    pending: [...pending],
    diagnostics: Object.fromEntries(diagnostics),
    attempts,
    correct,
    attemptKinds,
    lastLesson,
    completed: course.lessons.filter(lesson =>
      lesson.exercises.every(exercise => solved.has(exercise.id))).map(lesson => lesson.id),
  };
}
