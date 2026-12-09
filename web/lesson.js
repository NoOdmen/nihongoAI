const $lesson = selector => document.querySelector(selector);
const make = (tag, text, className) => {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
};
let lesson, state;
let selectedLesson = 'desuka-prototype', loadSequence = 0;
const selectorLabel = make('label', 'Выберите урок'); selectorLabel.htmlFor = 'lesson-select';
const selector = make('select'); selector.id = 'lesson-select';
const pilotOption = make('option', 'Пробный урок: вопрос с ですか'); pilotOption.value = selectedLesson; selector.append(pilotOption);
$lesson('#lesson-status').before(selectorLabel, selector);
selector.addEventListener('change', () => { selectedLesson = selector.value; retries.clear(); loadLesson(); });
fetch('/api/v1/curriculum').then(response => {if (!response.ok) throw new Error(); return response.json();}).then(course => {
  for (const item of course.lessons) {const option = make('option', item.title); option.value = item.id; selector.append(option);}
}).catch(() => { $lesson('#lesson-status').textContent = 'Список курса недоступен; пробный урок можно открыть отдельно.'; });
const retries = new Map();
const verdicts = {correct: 'Верно', incorrect: 'Ошибка', disputed: 'Нужна проверка'};
function renderLesson() {
  const explanation = $lesson('#lesson-explanation'); explanation.replaceChildren();
  if (lesson.provenance) explanation.append(make('p', lesson.provenance, 'lesson-note'));
  if (lesson.goal) explanation.append(make('p', `Цель: ${lesson.goal}`));
  if (lesson.prerequisite) explanation.append(make('p', `Перед уроком: ${lesson.prerequisite}`));
  explanation.append(make('p', lesson.explanation));
  if (Array.isArray(lesson.examples)) {
    const examples = make('ul');
    for (const example of lesson.examples) examples.append(make('li', `${example.japanese} (${example.reading}) — ${example.translation}`));
    explanation.append(examples);
  }
  const exercises = $lesson('#lesson-exercises'); exercises.replaceChildren();
  const reviewNeeded = state.pending.length > 0;
  for (const exercise of lesson.exercises) {
    if (exercise.id === 'review' && !reviewNeeded && !state.attempts.some(attempt => attempt.exerciseId === 'review')) continue;
    const form = make('form', undefined, 'lesson-exercise');
    const lastAttempt = state.attempts.findLast(attempt => attempt.exerciseId === exercise.id);
    const title = make('h3', exercise.id === 'review' ? 'Повторение' : exercise.type === 'choice' ? 'Выберите ответ' : 'Напишите ответ');
    const prompt = make('p', exercise.prompt); form.append(title, prompt);
    if (exercise.type === 'choice') {
      const field = make('fieldset'); const legend = make('legend', 'Варианты ответа'); field.append(legend);
      exercise.options.forEach((option, index) => {
        const label = make('label', undefined, 'lesson-option'); const input = document.createElement('input');
        input.type = 'radio'; input.name = 'answer'; input.value = option; input.required = index === 0;
        input.checked = lastAttempt?.answer === option;
        label.append(input, document.createTextNode(option)); field.append(label);
      }); form.append(field);
    } else {
      const label = make('label', 'Ваш ответ'); label.htmlFor = `answer-${exercise.id}`;
      const input = document.createElement('input'); input.id = label.htmlFor; input.name = 'answer'; input.required = true; input.maxLength = 500; input.autocomplete = 'off';
      input.value = lastAttempt?.answer ?? '';
      form.append(label, input);
    }
    const button = make('button', 'Проверить'); button.type = 'submit'; form.append(button);
    const resultText = lastAttempt ? `${verdicts[lastAttempt.verdict]}. ${lastAttempt.feedback}` : '';
    const feedback = make('p', resultText, 'lesson-feedback');
    if (lastAttempt) feedback.dataset.verdict = lastAttempt.verdict;
    feedback.setAttribute('role', 'status'); form.append(feedback);
    form.addEventListener('submit', async event => {
      event.preventDefault(); const answer = new FormData(form).get('answer');
      if (typeof answer !== 'string' || !answer.trim()) return;
      const previous = retries.get(exercise.id);
      const clientId = previous?.answer === answer ? previous.clientId : crypto.randomUUID();
      retries.set(exercise.id, {answer, clientId}); button.disabled = true; feedback.textContent = 'Сохраняем ответ…';
      delete feedback.dataset.verdict;
      try {
        const requestLesson = lesson.id;
        const response = await fetch('/api/v1/lesson/attempt', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({clientId, exerciseId:exercise.id, answer, lessonId:requestLesson})});
        if (!response.ok) throw new Error();
        const result = await response.json(); retries.delete(exercise.id); if (selectedLesson !== requestLesson) return; state = result.state; renderLesson();
        const target = document.querySelector(`[data-exercise="${exercise.id}"] .lesson-feedback`);
        if (target) { target.tabIndex = -1; target.focus(); }
      } catch {
        feedback.dataset.verdict = 'incorrect';
        feedback.textContent = 'Не удалось сохранить ответ. Проверьте сервер и попробуйте ещё раз.';
      }
      finally { button.disabled = false; }
    });
    form.dataset.exercise = exercise.id; exercises.append(form);
  }
  const history = $lesson('#lesson-history'); history.replaceChildren();
  const pending = make('p', lesson.id !== 'desuka-prototype' ? 'Для этого урока отдельное повторение пока не настроено.' : reviewNeeded ? 'Есть действие для повторения навыка.' : 'Нет незавершённых повторений.', 'lesson-note'); history.append(pending);
  if (!state.attempts.length) history.append(make('p', 'Ответов пока нет.'));
  else {
    const list = make('ol', undefined, 'attempt-list');
    for (const attempt of state.attempts) {
      const item = make('li');
      const exercise = lesson.exercises.find(item => item.id === attempt.exerciseId);
      item.append(make('strong', verdicts[attempt.verdict] || attempt.verdict), document.createTextNode(` — ${exercise?.prompt || attempt.exerciseId}`), make('p', `Ответ: ${attempt.answer}`), make('p', attempt.feedback));
      list.append(item);
    }
    history.append(list);
  }
}
async function loadLesson() {
  const sequence = ++loadSequence;
  const button = $lesson('#lesson-refresh'); button.disabled = true; $lesson('#lesson-status').textContent = 'Загрузка урока…';
  try {
    const response = await fetch(`/api/v1/lesson?lesson=${encodeURIComponent(selectedLesson)}`); if (!response.ok) throw new Error();
    const data = await response.json(); if (sequence !== loadSequence) return; lesson = data.lesson; state = data.state; renderLesson();
    $lesson('#lesson-content').hidden = false; $lesson('#lesson-status').textContent = '';
  } catch { if (sequence === loadSequence) { $lesson('#lesson-content').hidden = true; $lesson('#lesson-status').textContent = 'Не удалось загрузить урок. Проверьте локальный сервер и обновите урок.'; } }
  finally { if (sequence === loadSequence) button.disabled = false; }
}
$lesson('#lesson-refresh').addEventListener('click', loadLesson);
loadLesson();
