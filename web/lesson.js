import {createPracticeIdb} from './offline-practice-idb.js';
import {decodePracticeBackup} from './offline-course.js';
import {createCourseIdb} from './offline-course-idb.js';
import {decodeCourseBackup} from './offline-course.js';
import { mountOffline, createOfflineStore, openAttemptQueue, validatePilotFallback, hasPendingPilotAttempts, offlineLockAvailable, replayAttempts, discardAttempts } from './offline.js';
import { createCourseOffline, createPracticeOffline, pendingForExercise, courseAttemptId } from './offline-course.js';
import { shellReady } from './offline-reviews.js';
const $lesson = selector => document.querySelector(selector);
const make = (tag, text, className) => {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
};
try { mountOffline(document, localStorage, fetch); } catch {}
let lesson, state, courseData=null, courseProgress=null, offlineLesson=false;
const requestedLesson = new URLSearchParams(location.search).get('lesson');
const exerciseFromUrl=()=>{const id=new URLSearchParams(location.search).get('exercise');return id && /^[A-Za-z0-9_-]{1,128}$/.test(id)?id:null;};
let focusExercise=exerciseFromUrl();
let selectedLesson = requestedLesson || 'desuka-prototype', loadSequence = 0;
let syncing = false;
let courseOffline=createCourseOffline(localStorage,fetch),idbCourse=null;
if(!offlineLockAvailable()) {
 try {idbCourse=await createCourseIdb(localStorage,indexedDB,fetch);courseOffline=idbCourse;}
 catch {courseOffline={mode:'unavailable',read(){throw new Error('Offline storage unavailable');}};}
}
let idbPractice=null;if(!offlineLockAvailable())try{idbPractice=await createPracticeIdb(localStorage,indexedDB,fetch);}catch{}
const courseIdbMode=()=>courseOffline.mode==='idb';
const courseLegacyExists=()=>{try{return localStorage.getItem('nihongo-offline-course-v1')!==null;}catch{return true;}};
const courseCanWrite=()=>courseIdbMode()?!courseLegacyExists():offlineLockAvailable();
let courseSyncing=false;
const queueStatus = make('p', ''); queueStatus.setAttribute('role','status');
const syncButton = make('button', 'Отправить ожидающие ответы'); syncButton.type = 'button';
const discardButton = make('button', 'Удалить ожидающие ответы'); discardButton.type = 'button';
$lesson('#lesson-status').before(queueStatus, syncButton, document.createTextNode(' '), discardButton);
async function queueInfo() {
  try { const queue = await openAttemptQueue(indexedDB); const rows = await queue.list(); queue.close();
    const blocked=rows.filter(row=>row.status==='blocked').length,held=rows.filter(row=>row.status==='held').length;
    queueStatus.textContent = rows.length ? `Ожидают отправки: ${rows.length-blocked-held}; из копии до ручной отправки: ${held}; отклонено: ${blocked}. Ответы ещё не проверены.${blocked ? ' Проверьте версию урока или удалите отклонённые ответы.' : ''}` : 'Нет ожидающих ответов.';
    syncButton.disabled = rows.length===blocked || syncing || !offlineLockAvailable(); discardButton.disabled = !rows.length || syncing;
    if(!offlineLockAvailable())queueStatus.textContent+=' Отправка недоступна: браузер не поддерживает блокировку между вкладками. Сохранённые ответы остаются на устройстве.';
  } catch { queueStatus.textContent = 'Хранилище ожидающих ответов недоступно.'; syncButton.disabled = true; discardButton.disabled = true; }
}
async function syncQueue(manual=false) {
  if (syncing) return; if(!offlineLockAvailable()){await queueInfo();return;} syncing = true; await queueInfo();
  let report='';
  try { const queue = await openAttemptQueue(indexedDB); let result;try {result=await replayAttempts(queue, fetch,{includeHeld:manual});} finally {queue.close();}
    if (result.sent) await loadLesson();
    report=` Отправлено: ${result.sent}.`+(result.offline?' Сервер недоступен или не подтвердил ответ; оставшиеся ответы сохранены.':'');
  } catch {report=' Не удалось отправить ответы; очередь сохранена.';}
  finally { syncing = false; await queueInfo();queueStatus.textContent+=report; }
}
syncButton.addEventListener('click',()=>syncQueue(true));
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
window.addEventListener('online',()=>syncQueue(false));
queueInfo(); if (navigator.onLine) syncQueue();

const courseOfflinePanel=make('section',undefined,'notice');
courseOfflinePanel.append(make('h2','Уроки курса без подключения'),make('p',courseIdbMode()?'Сохраните выбранный урок и отправьте ответы вручную после подключения. Резервная копия этой версии хранилища доступна ниже.':'Сохраните выбранный обычный урок и при необходимости отправьте ожидающие ответы позже. Автоматической оценки без сервера нет. Резервная копия этих уроков создаётся отдельно в настройках.'));
const courseOfflineStatus=make('p','');courseOfflineStatus.setAttribute('role','status');
const courseOfflineLinks=make('ul');
const courseSave=make('button','Сохранить выбранный урок');courseSave.type='button';
const courseRemove=make('button','Удалить сохранённый выбранный урок');courseRemove.type='button';
const courseSend=make('button','Отправить ответы курса');courseSend.type='button';
const courseDiscard=make('button','Удалить отклонённые ответы курса');courseDiscard.type='button';
courseOfflinePanel.append(courseOfflineStatus,courseOfflineLinks,courseSave,document.createTextNode(' '),courseRemove,document.createTextNode(' '),courseSend,document.createTextNode(' '),courseDiscard);
$lesson('#lesson').before(courseOfflinePanel);
const courseTransfer=make('details');courseTransfer.append(make('summary','Отдельная копия курса без Web Locks'));
const courseTransferHelp=make('p','Транзакционная копия IndexedDB независима от прежней копии localStorage. Экспорт доступен и в браузере с Web Locks. Импорт в неё доступен только в режиме без Web Locks и не отправляет ответы.');
const courseTransferStatus=make('p','');courseTransferStatus.setAttribute('role','status');
const courseIdbExport=make('button','Скачать транзакционную копию курса');courseIdbExport.type='button';
const courseLegacyExport=make('button','Скачать прежнюю копию курса');courseLegacyExport.type='button';
const courseIdbFile=make('input');courseIdbFile.id='course-idb-file';courseIdbFile.type='file';const courseIdbLabel=make('label','Выбрать копию курса');courseIdbLabel.htmlFor=courseIdbFile.id;courseIdbFile.accept='application/json,.json';courseIdbFile.disabled=!courseIdbMode() || !courseCanWrite();
const courseIdbApply=make('button','Восстановить в транзакционную копию');courseIdbApply.type='button';courseIdbApply.disabled=true;let idbCandidate=null;
function downloadCourse(raw,name){const url=URL.createObjectURL(new Blob([raw],{type:'application/json'}));const link=make('a');link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
courseIdbExport.addEventListener('click',async()=>{try{const store=idbCourse ?? await createCourseIdb(localStorage,indexedDB,fetch);try{const raw=await store.export(),data=decodeCourseBackup(raw);downloadCourse(raw,'nihongo-course-idb.json');courseTransferStatus.textContent=`Транзакционная копия: уроков ${data.packs.length}, ответов ${data.events.length}.`;}finally{if(store!==idbCourse)store.close();}}catch{courseTransferStatus.textContent='Не удалось прочитать транзакционную копию.';}});
courseLegacyExport.addEventListener('click',()=>{try{const raw=localStorage.getItem('nihongo-offline-course-v1');if(raw===null)throw new Error();decodeCourseBackup(raw);downloadCourse(raw,'nihongo-course-legacy.json');courseTransferStatus.textContent='Прежняя копия подготовлена. Другие вкладки не блокировались.';}catch{courseTransferStatus.textContent='Прежняя копия отсутствует или повреждена.';}});
courseIdbFile.addEventListener('change',async()=>{idbCandidate=null;courseIdbApply.disabled=true;try{const selected=courseIdbFile.files[0];if(!selected || selected.size>1024*1024)throw new Error();const raw=await selected.text();decodeCourseBackup(raw);idbCandidate=raw;courseIdbApply.disabled=false;courseTransferStatus.textContent='Файл проверен. Нажмите восстановление; ответы останутся до ручной отправки.';}catch{courseTransferStatus.textContent='Файл курса не прошёл проверку.';}finally{courseIdbFile.value='';}});
courseIdbApply.addEventListener('click',async()=>{if(!idbCandidate)return;const raw=idbCandidate;idbCandidate=null;courseIdbApply.disabled=true;try{await idbCourse.restore(raw);await courseInfo();courseTransferStatus.textContent='Копия добавлена; восстановленные ответы ждут ручной отправки.';}catch{courseTransferStatus.textContent='Копия конфликтует с данными, найдена прежняя копия или хранилище недоступно. Изменений нет.';}});
courseTransfer.append(courseTransferHelp,courseIdbExport,document.createTextNode(' '),courseLegacyExport,courseIdbLabel,courseIdbFile,courseIdbApply,courseTransferStatus);courseOfflinePanel.append(courseTransfer);

let courseInfoSequence=0;
async function courseInfo() {
  const sequence=++courseInfoSequence;
  try {
    if(courseIdbMode())await courseOffline.refresh();
    const data=courseOffline.read();
    ensureCachedOptions(data.packs);
    const blocked=data.events.filter(event=>event.status==='blocked'),held=data.events.filter(event=>event.status==='held'),pending=data.events.filter(event=>event.status==='pending').length;
    courseOfflineLinks.replaceChildren();
    for(const pack of data.packs) {const li=make('li'),link=make('a',pack.title);link.href=`/course?lesson=${encodeURIComponent(pack.id)}`;li.append(link);courseOfflineLinks.append(li);}
    const selected=data.packs.some(pack=>pack.id===selectedLesson);
    courseSave.disabled=courseSyncing || !courseCanWrite() || !selectedLesson.startsWith('starter-');
    courseRemove.disabled=courseSyncing || !courseCanWrite() || !selected;
    courseSend.disabled=courseSyncing || !courseCanWrite() || !(pending+held.length);
    courseDiscard.disabled=courseSyncing || !courseCanWrite() || !blocked.length;
    const ready=await shellReady(navigator.serviceWorker);
    if(sequence!==courseInfoSequence)return;
    courseOfflineStatus.textContent=`Сохранено уроков: ${data.packs.length}. Ожидают отправки: ${pending}; из копии до ручной отправки: ${held.length}; отклонено: ${blocked.length}. `+(ready?'Автономная оболочка готова.':'Уроки сохранены; для открытия без сервера нужна готовая автономная оболочка.')+(courseIdbMode()?(courseLegacyExists()?' Найдена прежняя копия в localStorage. Изменения отключены; скачайте её и восстановите в отдельном профиле.':' Используется отдельная транзакционная копия IndexedDB. Отправка выполняется только вручную.'):!offlineLockAvailable()?' Изменение копий курса недоступно.':'');
  } catch {courseOfflineStatus.textContent='Хранилище уроков курса недоступно или повреждено.';courseSave.disabled=courseRemove.disabled=courseSend.disabled=courseDiscard.disabled=true;}
}
async function syncCourse(manual=false) {
  if(courseSyncing)return;
  if(!courseCanWrite() || (courseIdbMode() && !manual)){await courseInfo();return;}
  courseSyncing=true;await courseInfo();let report='';
  try {const result=await courseOffline.replay({includeHeld:manual});if(result.sent)await loadLesson();report=` Отправлено: ${result.sent}.`+(result.offline?' Сервер недоступен; остальные ответы сохранены.':result.blocked?' Отклонённые ответы сохранены.':'');}
  catch {report=' Не удалось отправить ответы курса; они остались на устройстве.';}
  finally {courseSyncing=false;await courseInfo();courseOfflineStatus.textContent+=report;}
}
courseSave.addEventListener('click',async()=>{
  const id=selectedLesson;courseSave.disabled=true;
  try {await courseOffline.save(id);await courseInfo();courseOfflineStatus.textContent+=' Урок сохранён.';}
  catch {await courseInfo();courseOfflineStatus.textContent+=' Не удалось сохранить урок; при ожидающих ответах сначала отправьте или удалите их.';}
});
courseRemove.addEventListener('click',async()=>{
  const id=selectedLesson;if(!window.confirm('Удалить сохранённую автономную копию выбранного урока?'))return;
  try {await courseOffline.remove(id);await courseInfo();courseOfflineStatus.textContent+=' Копия удалена.';}
  catch {await courseInfo();courseOfflineStatus.textContent+=' Копия не удалена: проверьте наличие ожидающих ответов.';}
});
courseSend.addEventListener('click',()=>syncCourse(true));
courseDiscard.addEventListener('click',async()=>{
  let blocked;try {if(courseIdbMode())await courseOffline.refresh();blocked=courseOffline.read().events.filter(event=>event.status==='blocked').map(event=>event.clientId);}catch{return;}
  if(!blocked.length || !window.confirm(`Удалить отклонённые ответы курса: ${blocked.length}? Они не попадут в историю.`))return;
  try {await courseOffline.removeEvents(blocked);await courseInfo();courseOfflineStatus.textContent+=' Отклонённые ответы удалены.';}
  catch {courseOfflineStatus.textContent='Не удалось удалить отклонённые ответы.';}
});
window.addEventListener('online',()=>syncCourse(false));
const selectorLabel = make('label', 'Выберите урок'); selectorLabel.htmlFor = 'lesson-select';
const selector = make('select'); selector.id = 'lesson-select';
const guidance = make('p', 'Загружаем рекомендации…', 'lesson-note'); guidance.setAttribute('role','status');
const pilotOption = make('option', 'Пробный урок: вопрос с ですか'); pilotOption.value = 'desuka-prototype'; selector.append(pilotOption);
const chapters = make('section');
const chapterOpen = new Map();
chapters.setAttribute('aria-label','Главы курса');
$lesson('#lesson-status').before(chapters, selectorLabel, selector, guidance);

function ensureCachedOptions(packs) {
  const existing=selector.querySelector('[data-offline-course]');
  if(existing)existing.remove();
  const known=new Set([...selector.options].map(option=>option.value));
  const group=make('optgroup');group.label='Сохранённые уроки';group.dataset.offlineCourse='true';
  for(const pack of packs) if(!known.has(pack.id)) {const option=make('option',`${pack.title} (сохранён)`);option.value=pack.id;group.append(option);known.add(pack.id);}
  if(group.children.length)selector.append(group);
  if([...selector.options].some(option=>option.value===selectedLesson))selector.value=selectedLesson;
}
courseInfo();if(navigator.onLine)syncCourse(false);

const baseChapterIds = ['sentences','demonstratives','introduction','actions','past','requests','places','location-questions','travel-meeting','time-calendar','description','understanding','quantity','counting-duration','comparison-past','intentions','te-conjugation','sequence','experience','conditions','communication'];
const continuationChapterIds = ['discourse','context','nuance','argument','reading-discourse','inference','register'];
const practiceChapterIds = [...baseChapterIds,...continuationChapterIds];

function showChapters() {
  const active = chapters.contains(document.activeElement) ? document.activeElement?.getAttribute('href') : null;
  chapters.replaceChildren();
  if (!courseData) return;
  chapters.append(make('h2','Главы курса'));
  const completed = new Set(courseProgress?.completedLessonIds ?? []);
  const routes = [
    {title:'Основа', ids:baseChapterIds, coverage:'119 уроков: базовые конструкции, действия, условия и взаимодействие. Материалы и языковая проверка ещё не приняты.'},
    {title:'Продолжение', ids:continuationChapterIds, coverage:'Отдельные темы связной речи: причины, сообщения, решения и подготовка. Это начало маршрута, а не полный уровень JLPT; аудирование и владение темами здесь не подтверждены.'}
  ];
  const routeList=make('section'); routeList.append(make('h2','Учебные маршруты'));
  for (const route of routes) {
    const group=make('section'); group.append(make('h3',route.title),make('p',route.coverage));
    const routeLessons=courseData.lessons.filter(item=>route.ids.includes(item.chapterId));
    group.append(make('p',courseProgress ? `Выполнено уроков: ${routeLessons.filter(item=>completed.has(item.id)).length} из ${routeLessons.length}. Выполнение заданий не подтверждает владение темой.` : 'Прогресс маршрута пока недоступен.'));
    const list=make('ul');
    for (const chapter of courseData.chapters.filter(item=>route.ids.includes(item.id))) {
      const first=courseData.lessons.find(item=>item.chapterId===chapter.id); if(!first)continue;
      const li=make('li'),link=make('a',chapter.title);link.href=`/course?lesson=${encodeURIComponent(first.id)}`;li.append(link);list.append(li);
    }
    group.append(list);routeList.append(group);
  }
  chapters.append(routeList);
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
    section.append(list);
    if (practiceChapterIds.includes(chapter.id)) {
      const practiceLink=make('a','Попрактиковаться после главы');
      practiceLink.href=`/course?practice=${encodeURIComponent(chapter.id)}`;
      section.append(practiceLink);
    }
    chapters.append(section);
  }
  if (active) [...chapters.querySelectorAll('a')].find(link=>link.getAttribute('href')===active)?.focus({preventScroll:true});
}
selector.addEventListener('change', () => { focusExercise=null; selectedLesson = selector.value; const chapter=courseData?.lessons.find(item=>item.id===selectedLesson)?.chapterId; if(chapter) chapterOpen.set(chapter,true); history.pushState(null,'',selectedLesson === 'desuka-prototype' ? '/course' : `/course?lesson=${encodeURIComponent(selectedLesson)}`); retries.clear(); showChapters(); courseInfo(); loadLesson(); });
fetch('/api/v1/curriculum').then(response => {if (!response.ok) throw new Error(); return response.json();}).then(course => {
  if (!Array.isArray(course.lessons)) throw new Error('Invalid curriculum');
  const groups = Array.isArray(course.chapters) ? course.chapters.filter(chapter=>chapter && typeof chapter.id==='string' && typeof chapter.title==='string') : [];
  const known = new Set(groups.map(chapter=>chapter.id));
  const lessons = course.lessons.map(item=>known.has(item.chapterId) ? item : {...item,chapterId:'other-lessons'});
  if (lessons.some(item=>item.chapterId==='other-lessons')) groups.push({id:'other-lessons',title:'Другие уроки'});
  courseData={...course,chapters:groups,lessons};
  selector.querySelector('[data-offline-course]')?.remove();
  for (const chapter of courseData.chapters) {
    const group=make('optgroup');group.label=chapter.title;
    for(const item of courseData.lessons.filter(lesson=>lesson.chapterId===chapter.id)) {const option=make('option',item.title);option.value=item.id;group.append(option);}
    if(group.children.length) selector.append(group);
  }
  try {ensureCachedOptions(courseOffline.read().packs);} catch {}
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
  const practice=new URLSearchParams(location.search).get('practice');
  if(practice) {showPractice(practice,new URLSearchParams(location.search).get('task'));return;}
  showCourseLesson();
  selectedLesson=new URLSearchParams(location.search).get('lesson') || 'desuka-prototype';
  focusExercise=exerciseFromUrl();
  if ([...selector.options].some(option=>option.value===selectedLesson)) selector.value=selectedLesson;
  retries.clear(); showChapters(); courseInfo(); loadLesson();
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
    const link=make('a','Открыть словарь');link.href=`/dictionary?lesson=${encodeURIComponent(lesson.id)}`;explanation.append(link);
  }
  if (Array.isArray(lesson.examples)) {
    const examples = make('ul');
    for (const example of lesson.examples) examples.append(make('li', `${example.japanese} (${example.reading}) — ${example.translation}`));
    explanation.append(examples);
  }
  const exercises = $lesson('#lesson-exercises'); exercises.replaceChildren();
  const reviewNeeded = state.pending.length > 0;
  let courseBundle=null;try {if(lesson.id!=='desuka-prototype')courseBundle=courseOffline.read();} catch {}
  for (const exercise of lesson.exercises) {
    if (exercise.id === 'review' && !reviewNeeded && !state.attempts.some(attempt => attempt.exerciseId === 'review')) continue;
    const form = make('form', undefined, 'lesson-exercise');
    const lastAttempt = state.attempts.findLast(attempt => attempt.exerciseId === exercise.id);
    let queued=courseBundle ? pendingForExercise(courseBundle,lesson.id,lesson.version,exercise.id) : null;
    const title = make('h3', exercise.id === 'review' ? 'Повторение' : exercise.type === 'choice' ? 'Выберите ответ' : 'Напишите ответ');
    const prompt = make('p', exercise.prompt); form.append(title, prompt);
    if (exercise.type === 'choice') {
      const field = make('fieldset'); const legend = make('legend', 'Варианты ответа'); field.append(legend);
      exercise.options.forEach((option, index) => {
        const label = make('label', undefined, 'lesson-option'); const input = document.createElement('input');
        input.type = 'radio'; input.name = 'answer'; input.value = option; input.required = index === 0;
        input.checked = (queued?.answer ?? lastAttempt?.answer) === option;
        label.append(input, document.createTextNode(option)); field.append(label);
      }); form.append(field);
    } else {
      const label = make('label', 'Ваш ответ'); label.htmlFor = `answer-${exercise.id}`;
      const input = document.createElement('input'); input.id = label.htmlFor; input.name = 'answer'; input.required = true; input.maxLength = 500; input.autocomplete = 'off';
      input.value = queued?.answer ?? lastAttempt?.answer ?? '';
      form.append(label, input);
    }
    const button = make('button', offlineLesson ? 'Сохранить ответ' : 'Проверить'); button.type = 'submit'; form.append(button);
    const resultText = lastAttempt ? `${verdicts[lastAttempt.verdict]}. ${lastAttempt.feedback}` : '';
    const feedback = make('p', resultText, 'lesson-feedback');
    if (queued) {const queueNote=make('p',queued.status==='blocked'?'Этот ответ отклонён сервером и требует проверки или удаления.':queued.status==='held'?'Этот ответ ожидает ручной отправки.':'Этот ответ ожидает отправки.');queueNote.setAttribute('role','status');form.append(queueNote);}
    if (lastAttempt) feedback.dataset.verdict = lastAttempt.verdict;
    feedback.setAttribute('role', 'status'); form.append(feedback);
    form.addEventListener('submit', async event => {
      event.preventDefault(); const answer = new FormData(form).get('answer');
      if (typeof answer !== 'string' || !answer.trim()) return;
      const requestLessonSnapshot=lesson;
      const previous = retries.get(exercise.id);
      const clientId = courseAttemptId(previous,queued,answer,()=>crypto.randomUUID());
      retries.set(exercise.id, {answer, clientId}); button.disabled = true; feedback.textContent = 'Сохраняем ответ…';
      delete feedback.dataset.verdict;
      try {
        const requestLesson = requestLessonSnapshot.id;
        if(requestLesson!=='desuka-prototype' && courseIdbMode())await courseOffline.refresh();
        if(requestLesson!=='desuka-prototype' && courseOffline.read().events.some(item=>item.lessonId===requestLesson)) throw new Error('Pending course attempts');
        if (requestLesson === 'desuka-prototype') {
          let pending = [];
          try { const queue = await openAttemptQueue(indexedDB); pending = await queue.list(); queue.close(); } catch {}
          if (hasPendingPilotAttempts(pending)) throw new Error('Pending attempts');
        }
        const response = await fetch('/api/v1/lesson/attempt', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({clientId, exerciseId:exercise.id, answer, lessonId:requestLesson, expectedLessonVersion:requestLessonSnapshot.version})});
        if (response.status===400 || response.status===409) {const error=new Error('Attempt rejected');error.rejected=true;throw error;}
        if (!response.ok) throw new Error();
        const result = await response.json(); retries.delete(exercise.id); refreshGuidance(); if (selectedLesson !== requestLesson) return; state = result.state; renderLesson();
        const target = document.querySelector(`[data-exercise="${exercise.id}"] .lesson-feedback`);
        if (target) { target.tabIndex = -1; target.focus(); }
      } catch (error) {
        if(error.rejected) {feedback.textContent='Ответ отклонён: проверьте версию урока и обновите страницу.';button.disabled=false;return;}
        try {
          if(requestLessonSnapshot.id!=='desuka-prototype') {
            queued=await courseOffline.enqueue({clientId,exerciseId:exercise.id,answer},requestLessonSnapshot);retries.delete(exercise.id);
            feedback.textContent=queued.status==='blocked'?'Этот ответ отклонён сервером; проверьте версию или удалите его после подтверждения.':queued.status==='held'?'Ответ ожидает ручной отправки. Он ещё не проверен.':'Ответ сохранён на устройстве и ожидает отправки. Он ещё не проверен.';
            await courseInfo();if(navigator.onLine)syncCourse(false);return;
          }
          const saved = createOfflineStore(localStorage,fetch).read();
          const record = validatePilotFallback({clientId,exerciseId:exercise.id,answer},requestLessonSnapshot,saved);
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
function focusDeepLinkedExercise() {
  if(!focusExercise)return;
  const target=[...document.querySelectorAll('#lesson-exercises [data-exercise]')].find(item=>item.dataset.exercise===focusExercise);
  focusExercise=null;
  if(target) {target.tabIndex=-1;target.focus({preventScroll:true});target.scrollIntoView({block:'start'});}
}
async function loadLesson() {
  const sequence = ++loadSequence;
  const button = $lesson('#lesson-refresh'); button.disabled = true; $lesson('#lesson-status').textContent = 'Загрузка урока…';
  try {
    const response = await fetch(`/api/v1/lesson?lesson=${encodeURIComponent(selectedLesson)}`); if (!response.ok) throw new Error();
    const data = await response.json(); if (sequence !== loadSequence) return; lesson = data.lesson; state = data.state; offlineLesson=false; renderLesson();
    $lesson('#lesson-content').hidden = false; $lesson('#lesson-status').textContent = ''; focusDeepLinkedExercise();
  } catch { if (sequence === loadSequence) {
    let saved = null; try { if(courseIdbMode())await courseOffline.refresh();saved = selectedLesson === 'desuka-prototype' ? createOfflineStore(localStorage,fetch).read() : courseOffline.read().packs.find(item=>item.id===selectedLesson); } catch {}
    if (saved) { lesson=saved; state={attempts:[],pending:[]}; offlineLesson=true; renderLesson(); $lesson('#lesson-content').hidden=false; $lesson('#lesson-status').textContent='Автономная копия. История и оценка появятся после подключения.'; focusDeepLinkedExercise(); }
    else { $lesson('#lesson-content').hidden=true; $lesson('#lesson-status').textContent='Не удалось загрузить урок. Проверьте локальный сервер и обновите урок.'; }
  } }
  finally { if (sequence === loadSequence) button.disabled = false; }
}
$lesson('#lesson-refresh').addEventListener('click', loadLesson);

const practicePanel=$lesson('#chapter-practice');
const practiceStatus=$lesson('#chapter-practice-status');
const practiceContent=$lesson('#chapter-practice-content');
let practiceSequence=0;
const practiceOffline=typeof idbPractice!=='undefined' && idbPractice ? idbPractice : typeof createPracticeOffline==='function' ? createPracticeOffline(localStorage,fetch) : null;
const practiceIdbMode=()=>practiceOffline?.mode==='idb';
const practiceLegacyExists=()=>{try{return localStorage.getItem('nihongo-offline-chapter-practice-v1')!==null;}catch{return true;}};
const practiceCanWrite=()=>practiceIdbMode()?!practiceLegacyExists():offlineLockAvailable();
function practiceOfflineControls(chapterId,refreshHistory) {
 if(!practiceOffline)return;
 const panel=make('section',undefined,'notice');
 panel.append(make('p','Автономная копия содержит задания и подсказки выбранной главы. Ответы сохраняются на устройстве без оценки и отправляются только по вашей команде. Для неё есть отдельная резервная копия в настройках.'));
 const status=make('p','');status.setAttribute('role','status');const savedAnswers=make('ul');
 const save=make('button','Скачать практику главы');save.type='button';
 const send=make('button','Отправить ответы практики всех глав');send.type='button';
 const refresh=async()=>{try{if(practiceIdbMode())await practiceOffline.refresh();const data=practiceOffline.read(),events=data.events.filter(e=>e.chapterId===chapterId);status.textContent=`Сохранена глава: ${data.packs.some(p=>p.chapterId===chapterId)?'да':'нет'}. Ожидают отправки: ${events.filter(e=>e.status==='pending').length}; отклонено: ${events.filter(e=>e.status==='blocked').length}.${events.some(e=>e.status==='blocked')?' Отклонённые ответы сохранены.':''}`;savedAnswers.replaceChildren();for(const event of events)savedAnswers.append(make('li',`${event.status==='blocked'?'Отклонён (возможно, версия устарела)':'Ожидает отправки'}: ${event.answer}`));send.disabled=!practiceCanWrite() || !data.events.some(e=>e.status==='pending');save.disabled=!practiceCanWrite();if(practiceIdbMode())status.textContent+=practiceLegacyExists()?' Найдена прежняя копия. Изменения отключены; скачайте её и восстановите в отдельном профиле.':' Используется отдельная транзакционная копия; отправка только вручную.';else if(!offlineLockAvailable())status.textContent+=' Сохранение и отправка недоступны: браузер не поддерживает блокировку между вкладками.';}catch{status.textContent='Хранилище практики недоступно или повреждено.';send.disabled=true;}};
 save.addEventListener('click',async()=>{save.disabled=true;try{await practiceOffline.save(chapterId);await refresh();status.textContent+=' Практика сохранена.';}catch{await refresh();status.textContent+=' Не удалось сохранить практику: проверьте сервер и отправьте ожидающие ответы, если задания изменились. Отклонённые ответы сохраняются.';}finally{save.disabled=!practiceCanWrite();}});
 send.addEventListener('click',async()=>{send.disabled=true;try{const result=await practiceOffline.replay();await refresh();status.textContent+=` Отправлено: ${result.sent}; отклонено при отправке: ${result.blocked}.`+(result.offline?' Сервер недоступен; остальные ответы сохранены.':result.error?' Ошибка сервера; остальные ответы сохранены.':'');if(result.sent && refreshHistory)try{await refreshHistory();}catch{status.textContent+=' Не удалось обновить историю; обновите страницу.';}}catch{await refresh();status.textContent+=' Не удалось отправить; ответы сохранены.';}});
 const transfer=make('details');transfer.append(make('summary','Отдельная копия практики без Web Locks'),make('p','Транзакционная копия IndexedDB и прежняя копия localStorage хранятся отдельно. Экспорт доступен и в браузере с Web Locks. Импорт и отправка не выполняются автоматически.'));
 const transferStatus=make('p','');transferStatus.setAttribute('role','status');const exportIdb=make('button','Скачать транзакционную копию практики');exportIdb.type='button';const exportLegacy=make('button','Скачать прежнюю копию практики');exportLegacy.type='button';
 const file=make('input');file.id='practice-idb-file';file.type='file';file.accept='application/json,.json';file.disabled=!practiceIdbMode() || !practiceCanWrite();const label=make('label','Выбрать копию практики');label.htmlFor=file.id;const apply=make('button','Восстановить в транзакционную копию практики');apply.type='button';apply.disabled=true;let candidate=null;
 function download(raw,name){const url=URL.createObjectURL(new Blob([raw],{type:'application/json'}));const link=make('a');link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 exportIdb.addEventListener('click',async()=>{try{const store=practiceIdbMode()?practiceOffline:await createPracticeIdb(localStorage,indexedDB,fetch);try{const raw=await store.export(),data=decodePracticeBackup(raw);download(raw,'nihongo-practice-idb.json');transferStatus.textContent=`Транзакционная копия: глав ${data.packs.length}, ответов ${data.events.length}.`;}finally{if(store!==practiceOffline)store.close();}}catch{transferStatus.textContent='Не удалось прочитать транзакционную копию.';}});
 exportLegacy.addEventListener('click',()=>{try{if(localStorage.getItem('nihongo-offline-chapter-practice-v1')===null)throw new Error();const data=createPracticeOffline(localStorage,fetch).read();const raw=JSON.stringify({format:'nihongo-offline-chapter-practice',...data});decodePracticeBackup(raw);download(raw,'nihongo-practice-legacy.json');transferStatus.textContent='Прежняя копия подготовлена. Другие вкладки не блокировались.';}catch{transferStatus.textContent='Прежняя копия отсутствует или повреждена.';}});
 file.addEventListener('change',async()=>{candidate=null;apply.disabled=true;try{const selected=file.files[0];if(!selected || selected.size>1024*1024)throw new Error();const raw=await selected.text();decodePracticeBackup(raw);candidate=raw;apply.disabled=false;transferStatus.textContent='Файл проверен. Восстановление не отправляет ответы.';}catch{transferStatus.textContent='Файл практики не прошёл проверку.';}finally{file.value='';}});
 apply.addEventListener('click',async()=>{if(!candidate)return;const raw=candidate;candidate=null;apply.disabled=true;try{await practiceOffline.restore(raw);await refresh();transferStatus.textContent='Копия добавлена; ответы ждут ручной отправки.';}catch{transferStatus.textContent='Копия конфликтует с данными, найдена прежняя копия или хранилище недоступно. Изменений нет.';}});
 transfer.append(exportIdb,exportLegacy,label,file,apply,transferStatus);panel.append(status,savedAnswers,save,send,transfer);practiceContent.append(panel);refresh();return refresh;
}
function renderOfflinePractice(task,chapterId,refreshControls) {
 const section=make('section',undefined,'lesson-exercise');section.append(make('h2','Новая ситуация'),make('p',task.prompt));
 try {for(const event of practiceOffline.read().events.filter(e=>e.chapterId===chapterId && e.taskId===task.id && e.expectedVersion===task.version)) {const saved=make('p',`${event.status==='blocked'?'Отклонён сервером (возможно, версия задания устарела)':'Ожидает ручной отправки'}: ${event.answer}`);section.append(saved);}}catch{}
 const form=make('form'),label=make('label','Ваш ответ'),input=document.createElement('textarea');input.rows=3;input.maxLength=500;input.required=true;label.append(input);
 const hintButton=make('button','Показать подсказку');hintButton.type='button';const hint=make('p','');hint.setAttribute('role','status');let hintUsed=false;
 hintButton.addEventListener('click',()=>{hintUsed=true;hint.textContent=task.hint;});
 const submit=make('button','Сохранить ответ');submit.type='submit';submit.disabled=!practiceCanWrite();const status=make('p',practiceCanWrite()?'':'Сохранение ответа недоступно: проверьте прежнюю копию или блокировку браузера.');status.setAttribute('role','status');let attempt=null;
 form.addEventListener('submit',async event=>{event.preventDefault();if(!input.value.trim())return;submit.disabled=true;
  try {if(!attempt)attempt={clientId:crypto.randomUUID(),chapterId,taskId:task.id,expectedVersion:task.version,answer:input.value,hintUsed};
   const saved=await practiceOffline.enqueue(attempt);input.disabled=true;hintButton.disabled=true;status.textContent=saved.clientId===attempt.clientId?'Ответ сохранён и ожидает ручной отправки. Он ещё не проверен.':`Такой ответ уже ожидает отправки (${saved.hintUsed?'с подсказкой':'без подсказки'}). Он ещё не проверен.`;await refreshControls?.();
  }catch{attempt=null;status.textContent='Не удалось сохранить ответ. Проверьте доступ к хранилищу.';submit.disabled=false;}
 });
 form.append(label,hintButton,hint,submit,status);section.append(form);practiceContent.append(section);return section;
}

function practiceError(error) {
  return error.network ? 'Не удалось связаться с локальным сервером. Проверьте подключение и повторите.' : error.conflict ? 'Попытка или версия задания изменилась. Обновите страницу или начните новую попытку.' : 'Сервер временно не может обработать запрос. Попробуйте ещё раз.';
}
async function practiceRequest(url,body) {
  let response;
  try {response=await fetch(url,body ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)} : undefined);}
  catch {throw {network:true};}
  if(!response.ok) throw {conflict:response.status===409};
  try {return await response.json();} catch {throw {};}
}
function showCourseLesson() {
  $lesson('#course-lesson-view').hidden=false;
  practicePanel.hidden=true;
}
function practiceHistory(chapterId,sequence) {
 const host=make('div');practiceContent.append(host);
 const render=data=>{
  if(!Array.isArray(data.tasks) || !Array.isArray(data.attempts))throw new Error('Invalid history');
  const nodes=[];
  if(Number.isInteger(data.totalAttempts) && Number.isInteger(data.historyLimit))nodes.push(make('p',`Всего попыток в главе: ${data.totalAttempts}. Показаны не более ${data.historyLimit} последних попыток по главе.`));
  for(const task of data.tasks){const previous=data.attempts.filter(item=>item.taskId===task.id);if(!previous.length)continue;
   const history=make('details');history.append(make('summary',`Последние ответы: ${task.prompt}`));const list=make('ol');
   for(const item of previous.slice(-5).reverse()){const label=({correct:'Верно',incorrect:'Ошибка',disputed:'Нужна проверка'})[item.verdict] || 'Результат';list.append(make('li',`${item.version && item.version!==task.version?'Ранняя версия задания. ':''}${label}. ${item.feedback} ${item.hintUsed?'С подсказкой в этой попытке.':'Без подсказки в этой попытке.'}`));}history.append(list);nodes.push(history);
  }
  host.replaceChildren(...nodes);
 };
 return {render,refresh:async()=>{const data=await practiceRequest(`/api/v1/chapter-practice?chapterId=${encodeURIComponent(chapterId)}`);if(sequence===practiceSequence && !practicePanel.hidden)render(data);}};
}
function showPractice(chapterId,targetId=null) {
  $lesson('#course-lesson-view').hidden=true;practicePanel.hidden=false;practiceContent.replaceChildren();
  practiceStatus.textContent='Загружаем задание…';
  const sequence=++practiceSequence;
  if(!practiceChapterIds.includes(chapterId)) {practiceStatus.textContent='Практика для этой главы не найдена.';return;}
  practiceRequest(`/api/v1/chapter-practice?chapterId=${encodeURIComponent(chapterId)}`).then(data=>{
    if(sequence!==practiceSequence || practicePanel.hidden)return;
    if(!Array.isArray(data.tasks) || !Array.isArray(data.attempts))throw {};
    if(!data.tasks.length) {practiceStatus.textContent='Практика для этой главы пока недоступна.';return;}
    practiceStatus.textContent='Прочитайте задание и предложите свой ответ.';
    const history=practiceHistory(chapterId,sequence);practiceOfflineControls(chapterId,history.refresh);history.render(data);
    let target=null;for(const task of data.tasks){const section=renderPracticeTask(task,data.attempts);if(task.id===targetId)target=section;}
    if(targetId && !target)practiceStatus.textContent+=' Выбранное задание не найдено; показана практика главы.';
    if(target){target.setAttribute('tabindex','-1');target.focus?.({preventScroll:true});target.scrollIntoView?.({block:'start'});}
  }).catch(async error=>{if(sequence!==practiceSequence || practicePanel.hidden)return;
    try{if(practiceIdbMode())await practiceOffline.refresh();}catch{}if(sequence!==practiceSequence || practicePanel.hidden)return;
    let pack=null;try{pack=practiceOffline?.read().packs.find(item=>item.chapterId===chapterId);}catch{}
    if(!pack){practiceStatus.textContent=practiceError(error);practiceOfflineControls(chapterId);return;}
    practiceStatus.textContent='Автономная копия: ответы сохраняются без оценки до ручной отправки.';
    const history=practiceHistory(chapterId,sequence);const refreshControls=practiceOfflineControls(chapterId,history.refresh);let target=null;for(const task of pack.tasks){const section=renderOfflinePractice(task,chapterId,refreshControls);if(task.id===targetId)target=section;}
    if(targetId && !target)practiceStatus.textContent+=' Выбранное задание не найдено; показана практика главы.';
    if(target){target.setAttribute('tabindex','-1');target.focus?.({preventScroll:true});target.scrollIntoView?.({block:'start'});}
  });
}
function renderPracticeTask(task,attempts) {
  const section=make('section',undefined,'lesson-exercise');
  section.append(make('h2','Новая ситуация'),make('p',task.prompt));
  const key=`nihongo-practice-${task.id}`;
  let attempt=null;
  try {const saved=JSON.parse(sessionStorage.getItem(key)||'null');if(saved?.taskId===task.id && typeof saved.clientId==='string')attempt=saved;} catch {}
  let last=attempt && attempts.find(item=>item.clientId===attempt.clientId);
  if(last){attempt=null;try{sessionStorage.removeItem(key);}catch{}}
  const fresh=()=>({clientId:crypto.randomUUID(),taskId:task.id,expectedVersion:task.version});
  const save=()=>{try{sessionStorage.setItem(key,JSON.stringify(attempt));}catch{}};
  const form=make('form'),label=make('label','Ваш ответ'),input=document.createElement('textarea');
  input.rows=3;input.maxLength=500;input.required=true;label.append(input);
  const hintButton=make('button','Показать подсказку');hintButton.type='button';
  const hint=make('p','');hint.setAttribute('role','status');
  const submit=make('button','Проверить ответ');submit.type='submit';
  const error=make('p','');error.setAttribute('role','status');
  const result=make('div');result.hidden=true;result.setAttribute('role','status');
  const again=make('button','Новая попытка');again.type='button';again.hidden=true;
  const busy=value=>{hintButton.disabled=value;submit.disabled=value;};
  const newAttempt=()=>{attempt=fresh();save();input.value='';input.disabled=false;hint.textContent='';error.textContent='';result.replaceChildren();result.hidden=true;again.hidden=true;submit.hidden=false;submit.textContent='Проверить ответ';hintButton.hidden=false;};
  const showResult=item=>{
    result.replaceChildren(make('p',({correct:'Верно',incorrect:'Ошибка',disputed:'Нужна проверка'})[item.verdict] || 'Результат'),make('p',item.feedback),make('p',item.hintUsed?'С подсказкой в этой попытке.':'Без подсказки в этой попытке.'));
    result.hidden=false;again.hidden=false;submit.hidden=true;hintButton.hidden=true;input.disabled=true;
  };
  if(!attempt && !last)attempt=fresh();
  if(attempt?.answer) {input.value=attempt.answer;input.disabled=true;submit.textContent='Повторить отправку';}
  if(last){input.value=last.answer;showResult(last);}
  hintButton.addEventListener('click',async()=>{
    if(!attempt) return;save();busy(true);error.textContent='';
    try {const data=await practiceRequest('/api/v1/chapter-practice/hint',{clientId:attempt.clientId,taskId:attempt.taskId,expectedVersion:attempt.expectedVersion});hint.textContent=data.hint;}
    catch(e){error.textContent=practiceError(e);if(e.conflict)again.hidden=false;}
    finally {busy(false);}
  });
  form.addEventListener('submit',async event=>{
    event.preventDefault();if(!attempt)return;
    const answer=attempt.answer ?? input.value;
    if(!answer.trim())return;
    attempt.answer=answer;save();input.disabled=true;busy(true);error.textContent='';
    try {const data=await practiceRequest('/api/v1/chapter-practice/attempt',attempt);showResult(data.attempt);attempt=null;try{sessionStorage.removeItem(key);}catch{}}
    catch(e){error.textContent=practiceError(e);submit.textContent='Повторить отправку';if(e.conflict)again.hidden=false;}
    finally {busy(false);}
  });
  again.addEventListener('click',newAttempt);
  form.append(label,hintButton,hint,submit,error,result,again);section.append(form);practiceContent.append(section);return section;
}
const requestedPractice=new URLSearchParams(location.search).get('practice');
if(requestedPractice)showPractice(requestedPractice,new URLSearchParams(location.search).get('task'));else loadLesson();
