// Course input checks only authored equivalents and known mistakes. Unknown forms remain disputed.
const normalize = value => value.normalize('NFKC').replace(/\s/gu,'').replace(/[。．.!！]+$/u,'').replace(/か\?+$/u,'か');
const nonemptyText=value=>typeof value==='string' && Boolean(value.trim());
const textList=value=>Array.isArray(value) && value.length>0 && value.every(nonemptyText);
const knownError=value=>Boolean(value && nonemptyText(value.feedback) && textList(value.answers));
function validateExercise(exercise) {
  return Boolean(exercise && exercise.type==='input' && textList(exercise.accepted) && Array.isArray(exercise.errors) && exercise.errors.every(knownError));
}
export function gradeCourseInput(exercise, answer) {
  if (!validateExercise(exercise) || typeof answer!=='string') throw new RangeError('Invalid input exercise');
  const value=normalize(answer);
  if (exercise.accepted.some(item=>normalize(item)===value)) return {verdict:'correct',feedback:exercise.feedback || 'Верно для условий этого задания.'};
  const known=exercise.errors.find(error=>error.answers.some(item=>normalize(item)===value));
  if (known) return {verdict:'incorrect',feedback:known.feedback};
  return {verdict:'disputed',feedback:'Автоматическая проверка не может определить правильность этого варианта. Сверьте ответ с условием задания.'};
}
