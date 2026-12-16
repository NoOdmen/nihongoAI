const meetingGoal = 'Спросить о времени и месте встречи и предложить свой вариант с に и で.';
const meetingOptions = [
  { id: 'meeting-time', focus: 'Пропуск после точного времени встречи.' },
  { id: 'meeting-place', focus: 'Пропуск после места, где произойдёт встреча.' },
  { id: 'meeting-time-place', focus: 'Два пропуска: время, затем место встречи.' },
];
const meetingExercises = new Map([
  ['meeting-plans-time', {
    kind: 'input', answer: 'に',
    ja: '4時＿＿会いましょう。',
    prompt: '«Давайте встретимся в четыре». Введи в пропуск одну частицу хираганой, без знаков препинания.',
    hint: 'Пропуск стоит после точного времени. Нужна частица, которая отвечает на вопрос «во сколько?».',
    support: 'meeting-time',
  }],
  ['meeting-plans-place', {
    kind: 'choice', answer: 'で', options: ['で', 'に', 'を'],
    ja: '公園の入口＿＿会いましょう。',
    prompt: 'Дополни предложение «Давайте встретимся у входа в парк». Какой частицей отметить место встречи?',
    hint: 'Вход в парк — место, где люди встретятся. Ищи частицу места действия.',
    support: 'meeting-place',
  }],
  ['meeting-plans-combine', {
    kind: 'input', answer: 'にで',
    ja: '5時＿＿、駅の前＿＿会いましょう。',
    prompt: '«Давайте встретимся в пять перед станцией». Введи только две частицы хираганой в порядке пропусков. Пиши их слитно и без знаков препинания.',
    hint: 'Первый пропуск отвечает на вопрос «во сколько?», второй — «где произойдёт встреча?».',
    support: 'meeting-time-place',
  }],
]);

export function tutorHintContext(courseVersion, lesson, exercise) {
  if (courseVersion !== 'starter-v1' || lesson.id !== 'meeting-plans' || lesson.goal !== meetingGoal) return null;
  const binding = meetingExercises.get(exercise.id);
  if (!binding || exercise.kind !== binding.kind || exercise.ja !== binding.ja ||
      exercise.prompt !== binding.prompt || exercise.tutorHint !== binding.hint ||
      !Array.isArray(exercise.answers) || exercise.answers.length !== 1 || exercise.answers[0] !== binding.answer ||
      !sameOptions(exercise.options, binding.options)) return null;
  return {
    level: 'N5', goal: 'Различить точное время и место встречи.', ja: exercise.ja, prompt: exercise.prompt,
    guide: 'Сверь число и порядок пропусков. Точное время и место действия требуют разных опор.',
    options: meetingOptions.map(option => ({ ...option })), allowedId: binding.support,
  };
}

function sameOptions(actual, expected) {
  if (expected === undefined) return actual === undefined;
  return Array.isArray(actual) && actual.length === expected.length &&
    expected.every((value, index) => actual[index] === value);
}
