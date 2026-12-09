import { mountOffline, createOfflineStore, openAttemptQueue, validateQueuedAttempt, replayAttempts, discardAttempts } from './offline.js';
const $lesson = selector => document.querySelector(selector);
const make = (tag, text, className) => {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
};
try { mountOffline(document, localStorage, fetch); } catch {}
let lesson, state, courseData=null, courseProgress=null;
const requestedLesson = new URLSearchParams(location.search).get('lesson');
let selectedLesson = requestedLesson || 'desuka-prototype', loadSequence = 0;
let syncing = false;
const queueStatus = make('p', ''); queueStatus.setAttribute('role','status');
const syncButton = make('button', 'Отправить ожидающие ответы'); syncButton.type = 'button';
const discardButton = make('button', 'Удалить ожидающие ответы'); discardButton.type = 'button';
$lesson('#lesson-status').before(queueStatus, syncButton, document.createTextNode(' '), discardButton);
async function queueInfo() {
  try { const queue = await openAttemptQueue(indexedDB); const rows = await queue.list(); queue.close();
    const blocked=rows.filter(row=>row.status==='blocked').length;
    queueStatus.textContent = rows.length ? `Ожидают отправки: ${rows.length-blocked}; отклонено: ${blocked}. Ответы ещё не проверены.${blocked ? ' Проверьте версию урока или удалите отклонённые ответы.' : ''}` : 'Нет ожидающих ответов.';
    syncButton.disabled = !rows.length || syncing; discardButton.disabled = !rows.length || syncing;
  } catch { queueStatus.textContent = 'Хранилище ожидающих ответов недоступно.'; syncButton.disabled = true; discardButton.disabled = true; }
}
async function syncQueue() {
  if (syncing) return; syncing = true; await queueInfo();
  try { const queue = await openAttemptQueue(indexedDB); const result = await replayAttempts(queue, fetch); queue.close();
    if (result.sent) await loadLesson();
  } catch { /* Queue remains intact when storage or network is unavailable. */ }
  finally { syncing = false; await queueInfo(); }
}
syncButton.addEventListener('click',syncQueue);
discardButton.addEventListener('click',async () => {
  if (syncing) return;
  syncing=true; syncButton.disabled=true; discardButton.disabled=true;
  try {
    const queue=await openAttemptQueue(indexedDB); let result;
    try {result=await discardAttempts(queue,message=>window.confirm(message));} finally {queue.close();}
    syncing=false; await queueInfo();
    if (result.status==='cancelled') queueStatus.textContent += ' Удаление отменено.';
    else if (result.status==='deleted') queueStatus.textContent += ` Удалено ответов: ${result.count}.`;
  } catch {syncing=false; await queueInfo(); queueStatus.textContent += ' Не удалось удалить ответы; изменения отменены.';}
});
window.addEventListener('online',syncQueue);
queueInfo(); if (navigator.onLine) syncQueue();

const selectorLabel = make('label', 'Выберите урок'); selectorLabel.htmlFor = 'lesson-select';
const selector = make('select'); selector.id = 'lesson-select';
const guidance = make('p', 'Загружаем рекомендации…', 'lesson-note'); guidance.setAttribute('role','status');
const pilotOption = make('option', 'Пробный урок: вопрос с ですか'); pilotOption.value = 'desuka-prototype'; selector.append(pilotOption);
const chapters = make('section');
const chapterOpen = new Map();
chapters.setAttribute('aria-label','Главы курса');
$lesson('#lesson-status').before(chapters, selectorLabel, selector, guidance);
function showChapters() {
  const active = chapters.contains(document.activeElement) ? document.activeElement?.getAttribute('href') : null;
  chapters.replaceChildren();
  if (!courseData) return;
  chapters.append(make('h2','Главы курса'));
  const completed = new Set(courseProgress?.completedLessonIds ?? []);
  for (const chapter of courseData.chapters) {
    const lessons = courseData.lessons.filter(item=>item.chapterId===chapter.id);
    if (!lessons.length) continue;
    const section = make('details');
    if (!chapterOpen.has(chapter.id)) chapterOpen.set(chapter.id,lessons.some(item=>item.id===selectedLesson));
    section.open=chapterOpen.get(chapter.id);
    section.addEventListener('toggle',()=>chapterOpen.set(chapter.id,section.open));
    section.append(make('summary',chapter.title));
    if (courseProgress) section.append(make('p',`Выполнено ${lessons.filter(item=>completed.has(item.id)).length} из ${lessons.length} уроков.`));
    const list=make('ul');
    for (const item of lessons) {
      const li=make('li'), link=make('a',item.title);
      link.href=`/course?lesson=${encodeURIComponent(item.id)}`;
      if(item.id===selectedLesson) link.setAttribute('aria-current','page');
      if(completed.has(item.id)) li.append(make('span','✓ '));
      li.append(link);list.append(li);
    }
    section.append(list);chapters.append(section);
  }
  if (active) [...chapters.querySelectorAll('a')].find(link=>link.getAttribute('href')===active)?.focus({preventScroll:true});
}
selector.addEventListener('change', () => { selectedLesson = selector.value; const chapter=courseData?.lessons.find(item=>item.id===selectedLesson)?.chapterId; if(chapter) chapterOpen.set(chapter,true); history.pushState(null,'',selectedLesson === 'desuka-prototype' ? '/course' : `/course?lesson=${encodeURIComponent(selectedLesson)}`); retries.clear(); showChapters(); loadLesson(); });
fetch('/api/v1/curriculum').then(response => {if (!response.ok) throw new Error(); return response.json();}).then(course => {
  if (!Array.isArray(course.lessons)) throw new Error('Invalid curriculum');
  const groups = Array.isArray(course.chapters) ? course.chapters.filter(chapter=>chapter && typeof chapter.id==='string' && typeof chapter.title==='string') : [];
  const known = new Set(groups.map(chapter=>chapter.id));
  const lessons = course.lessons.map(item=>known.has(item.chapterId) ? item : {...item,chapterId:'other-lessons'});
  if (lessons.some(item=>item.chapterId==='other-lessons')) groups.push({id:'other-lessons',title:'Другие уроки'});
  courseData={...course,chapters:groups,lessons};
  for (const chapter of courseData.chapters) {
    const group=make('optgroup');group.label=chapter.title;
    for(const item of courseData.lessons.filter(lesson=>lesson.chapterId===chapter.id)) {const option=make('option',item.title);option.value=item.id;group.append(option);}
    if(group.children.length) selector.append(group);
  }
  if ([...selector.options].some(option=>option.value===selectedLesson)) selector.value=selectedLesson;
  showChapters(); refreshGuidance();
}).catch(() => { guidance.textContent = 'Список курса недоступен. Выбранный урок можно открыть напрямую, если сервер доступен.'; });
async function refreshGuidance() {
  try {
    const response = await fetch('/api/v1/curriculum/progress'); if (!response.ok) throw new Error();
    const progress = await response.json(); courseProgress=progress; showChapters();
    const option = [...selector.options].find(item => item.value === progress.recommendedLessonId);
    guidance.textContent = option ? `Далее по программе: ${option.textContent}. Завершено ${progress.completedLessonIds.length} из ${progress.lessons.length} уроков. Урок считается завершённым после верного ответа на каждое задание; это не диагностика освоения.` : `Все ${progress.lessons.length} доступных уроков выполнены. Это не оценка уровня японского.`;
  } catch { guidance.textContent = 'Рекомендация следующего урока пока недоступна.'; }
}
window.addEventListener('popstate',()=>{
  selectedLesson=new URLSearchParams(location.search).get('lesson') || 'desuka-prototype';
  if ([...selector.options].some(option=>option.value===selectedLesson)) selector.value=selectedLesson;
  retries.clear(); showChapters(); loadLesson();
});
const retries = new Map();
const verdicts = {correct: 'Верно', incorrect: 'Ошибка', disputed: 'Нужна проверка'};
function renderLesson() {
  const explanation = $lesson('#lesson-explanation'); explanation.replaceChildren();
  if (lesson.provenance) explanation.append(make('p', lesson.provenance, 'lesson-note'));
  if (lesson.goal) explanation.append(make('p', `Цель: ${lesson.goal}`));
  if (lesson.prerequisite) explanation.append(make('p', `Перед уроком: ${lesson.prerequisite}`));
  explanation.append(make('p', lesson.explanation));
  if (lesson.grammar?.length) {
    explanation.append(make('p',`Темы: ${lesson.grammar.join(', ')}.`));
    const link=make('a','Открыть справочник грамматики');link.href='/grammar';explanation.append(link);
  }
  if (lesson.vocabulary?.length) {
    explanation.append(make('p',`Слова: ${lesson.vocabulary.join('; ')}.`));
    const link=make('a','Открыть словарь');link.href='/dictionary';explanation.append(link);
  }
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
        if (requestLesson === 'desuka-prototype') {
          let pending = [];
          try { const queue = await openAttemptQueue(indexedDB); pending = await queue.list(); queue.close(); } catch {}
          if (pending.length) throw new Error('Pending attempts');
        }
        const response = await fetch('/api/v1/lesson/attempt', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({clientId, exerciseId:exercise.id, answer, lessonId:requestLesson})});
        if (!response.ok) throw new Error();
        const result = await response.json(); retries.delete(exercise.id); refreshGuidance(); if (selectedLesson !== requestLesson) return; state = result.state; renderLesson();
        const target = document.querySelector(`[data-exercise="${exercise.id}"] .lesson-feedback`);
        if (target) { target.tabIndex = -1; target.focus(); }
      } catch {
        try {
          const saved = createOfflineStore(localStorage,fetch).read();
          if (lesson.id !== 'desuka-prototype' || !saved) throw new Error('Offline pack unavailable');
          const record = validateQueuedAttempt({clientId,exerciseId:exercise.id,answer},saved);
          const queue = await openAttemptQueue(indexedDB); const existing = await queue.list(); record.queuedAt = Math.max(record.queuedAt, ...existing.map(row => row.queuedAt + 1)); await queue.add(record); queue.close(); retries.delete(exercise.id);
          feedback.textContent = 'Ответ сохранён на устройстве и ожидает отправки. Он ещё не проверен.';
          await queueInfo(); if (navigator.onLine) syncQueue();
        } catch { feedback.textContent = 'Не удалось сохранить ответ. Проверьте сервер или доступ к хранилищу и попробуйте ещё раз.'; }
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
  } catch { if (sequence === loadSequence) {
    let saved = null; try { if (selectedLesson === 'desuka-prototype') saved = createOfflineStore(localStorage,fetch).read(); } catch {}
    if (saved) { lesson=saved; state={attempts:[],pending:[]}; renderLesson(); $lesson('#lesson-content').hidden=false; $lesson('#lesson-status').textContent='Автономная копия. История и оценка появятся после подключения.'; }
    else { $lesson('#lesson-content').hidden=true; $lesson('#lesson-status').textContent='Не удалось загрузить урок. Проверьте локальный сервер и обновите урок.'; }
  } }
  finally { if (sequence === loadSequence) button.disabled = false; }
}
$lesson('#lesson-refresh').addEventListener('click', loadLesson);
loadLesson();
