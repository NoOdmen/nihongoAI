import {decodeDialogueBackup,exportDialogueBackup,restoreDialogueBackup} from './dialogue-backup.js';
import {createOfflineStore,openAttemptQueue,withOfflineLock,offlineLockAvailable} from './offline.js';
import {createCourseOffline,decodeCourseBackup,mergeCourseBackup,createPracticeOffline,decodePracticeBackup,mergePracticeBackup} from './offline-course.js';
import {openOfflineReviews} from './offline-reviews.js';
import {encodeOfflineBackup,decodeOfflineBackup,planOfflineRestore} from './offline-backup.js';
const KEY='nihongo-offline-pilot-v1';
const lockingSupported=offlineLockAvailable();
const status=document.querySelector('#settings-status'),file=document.querySelector('#settings-file'),apply=document.querySelector('#settings-apply'),exportButton=document.querySelector('#settings-export');
if(!lockingSupported){exportButton.disabled=true;file.disabled=true;status.textContent='Копия недоступна: браузер не поддерживает блокировку между вкладками.';}
let candidate=null;
async function snapshot() {
 const pilotRaw=localStorage.getItem(KEY);const pilot=createOfflineStore(localStorage,fetch).read();
 if(pilotRaw!==null && !pilot)throw new Error('Сохранённый урок повреждён');
 const lessons=await openAttemptQueue(indexedDB);let lessonEvents;try{lessonEvents=await lessons.list();}finally{lessons.close();}
 const reviews=await openOfflineReviews(indexedDB);let cards,reviewEvents;try{cards=await reviews.listCards();reviewEvents=await reviews.listEvents();}finally{reviews.close();}
 return {pilotRaw,pilot,lessonEvents,cards,reviewEvents};
}
function dataOf(s){return {pilot:s.pilot,lessonEvents:s.lessonEvents,cards:s.cards,reviewEvents:s.reviewEvents};}
exportButton.addEventListener('click',async()=>{
 exportButton.disabled=true;
 try {
  const json=await withOfflineLock(async()=>encodeOfflineBackup(dataOf(await snapshot())),true);
  const url=URL.createObjectURL(new Blob([json],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='nihongo-offline-backup.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  status.textContent='Файл подготовлен. Он содержит личные ответы и выбранные карточки; храните его в надёжном месте.';
 } catch {status.textContent='Не удалось подготовить файл. Проверьте доступ к хранилищу и поддержку блокировки браузера.';}
 finally{exportButton.disabled=false;}
});
file.addEventListener('change',async()=>{
 candidate=null;apply.disabled=true;
 try {
  const selected=file.files[0];if(!selected || selected.size>1024*1024)throw new Error();
  const text=await selected.text();decodeOfflineBackup(text);
  const plan=planOfflineRestore(text,dataOf(await snapshot()));candidate=text;apply.disabled=false;
  status.textContent=`Файл проверен. К добавлению: ответов ${plan.lessonEvents.length}, карточек ${plan.cards.length}, оценок ${plan.reviewEvents.length}${plan.pilot ? ', пробный урок' : ''}. Нажмите «Применить», чтобы сохранить их.`;
 } catch {status.textContent='Файл не прошёл проверку или конфликтует с данными браузера. Изменений нет.';}
});
apply.addEventListener('click',async()=>{
 if(!candidate)return;apply.disabled=true;
 try {
  const report=await withOfflineLock(async()=>{
   const before=await snapshot(),plan=planOfflineRestore(candidate,dataOf(before)),results=[];
   if(plan.pilot){try{createOfflineStore(localStorage,fetch).restoreIfUnchanged(before.pilotRaw,plan.pilot);results.push('урок: добавлен');}catch{results.push('урок: не добавлен');}}
   else results.push('урок: без изменений');
   if(plan.lessonEvents.length){try{const db=await openAttemptQueue(indexedDB);try{await db.mergeSnapshot(before.lessonEvents,plan.lessonEvents);}finally{db.close();}results.push(`ответы: добавлено ${plan.lessonEvents.length}`);}catch{results.push('ответы: не добавлены');}}
   else results.push('ответы: без изменений');
   if(plan.cards.length || plan.reviewEvents.length){try{const db=await openOfflineReviews(indexedDB);try{await db.mergeSnapshot(before.cards,before.reviewEvents,plan.cards,plan.reviewEvents);}finally{db.close();}results.push(`карточки: добавлено ${plan.cards.length}, оценки: добавлено ${plan.reviewEvents.length}`);}catch{results.push('карточки и оценки: не добавлены');}}
   else results.push('карточки и оценки: без изменений');
   return results;
  },true);
  candidate=null;status.textContent=`Результат по отдельным хранилищам: ${report.join('; ')}. Оценки и ответы не отправлялись.`;
 } catch {status.textContent='Данные изменились, обнаружен конфликт или блокировка недоступна. Импорт не начат; выберите файл и проверьте его снова.';candidate=null;}
});


// Separate format/store: old pilot-and-cards archives remain unchanged.
const courseStore=createCourseOffline(localStorage,fetch);
const courseExport=document.querySelector('#course-settings-export');
const courseFile=document.querySelector('#course-settings-file');
const courseApply=document.querySelector('#course-settings-apply');
const courseStatus=document.querySelector('#course-settings-status');
let courseCandidate=null;
if(!lockingSupported){courseExport.disabled=true;courseFile.disabled=true;courseStatus.textContent='Копия недоступна: браузер не поддерживает блокировку между вкладками.';}
courseExport.addEventListener('click',async()=>{
 courseExport.disabled=true;
 try {
  const json=await courseStore.export();
  const url=URL.createObjectURL(new Blob([json],{type:'application/json'}));
  const link=document.createElement('a');link.href=url;link.download='nihongo-offline-course.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  courseStatus.textContent='Копия подготовлена. Она может содержать личные ответы; храните файл в надёжном месте.';
 } catch {courseStatus.textContent='Не удалось подготовить копию уроков курса. Проверьте хранилище и поддержку блокировки браузера.';}
 finally {courseExport.disabled=false;}
});
courseFile.addEventListener('change',async()=>{
 courseCandidate=null;courseApply.disabled=true;
 try {
  const selected=courseFile.files[0];if(!selected || selected.size>1024*1024)throw new Error();
  const raw=await selected.text();const incoming=decodeCourseBackup(raw);mergeCourseBackup(courseStore.read(),incoming);
  courseCandidate=raw;courseApply.disabled=false;
  courseStatus.textContent=`Файл проверен: уроков ${incoming.packs.length}, ответов ${incoming.events.length}. Нажмите «Добавить», чтобы применить без отправки.`;
 } catch {courseStatus.textContent='Копия уроков курса повреждена или конфликтует с данными браузера. Изменений нет.';}
});
courseApply.addEventListener('click',async()=>{
 if(!courseCandidate)return;courseApply.disabled=true;
 try {await courseStore.restore(courseCandidate);courseCandidate=null;courseStatus.textContent='Уроки и ответы добавлены. Ответы не отправлялись.';}
 catch {courseStatus.textContent='Копия конфликтует с текущими данными или хранилище недоступно. Изменений нет.';courseCandidate=null;}
});

// Listening results are a separate, strictly validated local backup.
import {encodeListeningBackup,decodeListeningBackup,restoreListeningBackup} from './listening-backup.js';
const listeningExport=document.querySelector('#listening-settings-export');
const listeningFile=document.querySelector('#listening-settings-file');
const listeningApply=document.querySelector('#listening-settings-apply');
const listeningStatus=document.querySelector('#listening-settings-status');
let listeningCandidate=null;
listeningExport.addEventListener('click',()=>{
 try {const raw=encodeListeningBackup(localStorage);const url=URL.createObjectURL(new Blob([raw],{type:'application/json'}));const link=document.createElement('a');link.href=url;link.download='nihongo-listening-results.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);listeningStatus.textContent='Копия ответов и самооценки подготовлена.';}
 catch {listeningStatus.textContent='Не удалось подготовить копию: проверьте доступность и целостность данных браузера.';}
});
listeningFile.addEventListener('change',async()=>{
 listeningCandidate=null;listeningApply.disabled=true;
 try {const selected=listeningFile.files[0];if(!selected || selected.size>8192)throw new Error();const raw=await selected.text();const data=decodeListeningBackup(raw);listeningCandidate=raw;listeningApply.disabled=false;listeningStatus.textContent=`Файл проверен: записей ${data.results.length}. Нажмите «Добавить», чтобы восстановить отсутствующие ответы.`;}
 catch {listeningStatus.textContent='Файл не прошёл проверку. Изменений нет.';}
});
listeningApply.addEventListener('click',()=>{
 if(!listeningCandidate)return;listeningApply.disabled=true;
 try {const report=restoreListeningBackup(localStorage,listeningCandidate);listeningStatus.textContent=`Добавлено: ${report.added}; уже совпадают: ${report.same}; сохранены существующие при конфликте: ${report.conflicts}.`;}
 catch(error) {listeningStatus.textContent=error.message==='Rollback failed'?'Не удалось завершить восстановление или полностью отменить изменения. Проверьте ответы аудирования.':'Не удалось восстановить копию; изменения отменены.';}
 listeningCandidate=null;
});


// Dialogue pointers are separate from the server's dialogue history.
const dialogueExport=document.querySelector('#dialogue-settings-export'),dialogueFile=document.querySelector('#dialogue-settings-file'),dialogueApply=document.querySelector('#dialogue-settings-apply'),dialogueStatus=document.querySelector('#dialogue-settings-status');
let dialogueCandidate=null;
if(!lockingSupported){dialogueExport.disabled=true;dialogueFile.disabled=true;dialogueStatus.textContent='Копия недоступна: браузер не поддерживает блокировку между вкладками.';}
dialogueExport.addEventListener('click',async()=>{dialogueExport.disabled=true;
 try {const raw=await exportDialogueBackup(localStorage);const url=URL.createObjectURL(new Blob([raw],{type:'application/json'}));const link=document.createElement('a');link.href=url;link.download='nihongo-dialogue-pointers.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);dialogueStatus.textContent='Копия подготовлена. Она может содержать личные ответы; храните её в надёжном месте.';}
 catch {dialogueStatus.textContent='Не удалось подготовить копию. Проверьте данные диалогов, хранилище и поддержку блокировки браузера.';}
 finally {dialogueExport.disabled=false;}
});
dialogueFile.addEventListener('change',async()=>{dialogueCandidate=null;dialogueApply.disabled=true;
 try {const file=dialogueFile.files[0];if(!file || file.size>16384)throw new Error();const raw=await file.text();const data=decodeDialogueBackup(raw);dialogueCandidate=raw;dialogueApply.disabled=false;dialogueStatus.textContent=`Файл проверен: сценариев ${data.sessions.length}. Для восстановления нажмите «Добавить».`;}
 catch {dialogueStatus.textContent='Файл не прошёл проверку. Изменений нет.';}
 finally {dialogueFile.value='';}
});
dialogueApply.addEventListener('click',async()=>{if(!dialogueCandidate)return;dialogueApply.disabled=true;
 try {const report=await restoreDialogueBackup(localStorage,dialogueCandidate);dialogueStatus.textContent=`Добавлено указателей: ${report.sessionsAdded}; ожидающих ответов: ${report.pendingAdded}; без изменений: ${report.unchanged}; конфликтов: ${report.conflicts}. Существующие данные сохранены. История доступна только при восстановленной серверной базе.`;}
 catch(error){dialogueStatus.textContent=error.message==='Rollback failed'?'Не удалось завершить восстановление или полностью отменить изменения. Проверьте диалоги.':'Не удалось восстановить копию. Изменения отменены или не начинались.';}
 dialogueCandidate=null;
});

// Chapter-practice packages have their own format and are sent only manually.
const practiceStore=createPracticeOffline(localStorage,fetch);
const practiceExport=document.querySelector('#practice-settings-export'),practiceFile=document.querySelector('#practice-settings-file'),practiceApply=document.querySelector('#practice-settings-apply'),practiceStatus=document.querySelector('#practice-settings-status');
let practiceCandidate=null;
if(!lockingSupported){practiceExport.disabled=true;practiceFile.disabled=true;practiceStatus.textContent='Копия недоступна: браузер не поддерживает блокировку между вкладками.';}
practiceExport.addEventListener('click',async()=>{
 practiceExport.disabled=true;
 try {const raw=await practiceStore.export();const url=URL.createObjectURL(new Blob([raw],{type:'application/json'}));const link=document.createElement('a');link.href=url;link.download='nihongo-chapter-practice.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);practiceStatus.textContent='Копия подготовлена. Она может содержать личные ответы; храните файл в надёжном месте.';}
 catch {practiceStatus.textContent='Не удалось подготовить копию практики. Проверьте хранилище и поддержку блокировки браузера.';}
 finally {practiceExport.disabled=false;}
});
practiceFile.addEventListener('change',async()=>{
 practiceCandidate=null;practiceApply.disabled=true;
 try {const selected=practiceFile.files[0];if(!selected || selected.size>1024*1024)throw new Error();const raw=await selected.text();const incoming=decodePracticeBackup(raw);mergePracticeBackup(practiceStore.read(),incoming);practiceCandidate=raw;practiceApply.disabled=false;practiceStatus.textContent=`Файл проверен: глав ${incoming.packs.length}, ответов ${incoming.events.length}. Нажмите «Добавить», чтобы восстановить без отправки.`;}
 catch {practiceStatus.textContent='Копия практики повреждена или конфликтует с данными браузера. Изменений нет.';}
 finally {practiceFile.value='';}
});
practiceApply.addEventListener('click',async()=>{
 if(!practiceCandidate)return;practiceApply.disabled=true;
 try {const result=await practiceStore.restore(practiceCandidate);practiceStatus.textContent=`Добавлено глав: ${result.packs}, ответов: ${result.events}. Ожидающие ответы отправляются только вручную.`;}
 catch {practiceStatus.textContent='Копия практики конфликтует с текущими данными или хранилище недоступно. Изменений нет.';}
 practiceCandidate=null;
});
