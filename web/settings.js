import {encodePendingTransfer,decodePendingTransfer,restorePendingTransfer} from './script-pending.js';
import {encodeBrowserTransfer,decodeBrowserTransfer,restoreTransactionalTransferPart} from './browser-transfer.js';
import {createCourseIdb} from './offline-course-idb.js';
import {createPracticeIdb} from './offline-practice-idb.js';
import {decodeDialogueBackup,exportDialogueBackup,restoreDialogueBackup} from './dialogue-backup.js';
import {createOfflineStore,openAttemptQueue,withOfflineLock,offlineLockAvailable} from './offline.js';
import {createCourseOffline,decodeCourseBackup,mergeCourseBackup,createPracticeOffline,decodePracticeBackup,mergePracticeBackup} from './offline-course.js';
import {openOfflineReviews} from './offline-reviews.js';
import {encodeOfflineBackup,decodeOfflineBackup,planOfflineRestore,holdRestoredEvents} from './offline-backup.js';
const KEY='nihongo-offline-pilot-v1';
const lockingSupported=offlineLockAvailable();
const status=document.querySelector('#settings-status'),file=document.querySelector('#settings-file'),apply=document.querySelector('#settings-apply'),exportButton=document.querySelector('#settings-export');
if(!lockingSupported){exportButton.disabled=true;file.disabled=true;status.textContent='Копия недоступна: браузер не поддерживает блокировку между вкладками.';}
let candidate=null,candidateRevision=0;
const transferOwners=new Map();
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
 transferOwners.delete('pilot');
 const revision=++candidateRevision;candidate=null;apply.disabled=true;
 try {
  const selected=file.files[0];if(!selected || selected.size>1024*1024)throw new Error();
  const text=await selected.text();decodeOfflineBackup(text);
  const plan=planOfflineRestore(text,dataOf(await snapshot()));if(revision!==candidateRevision)return;candidate=text;apply.disabled=false;
  status.textContent=`Файл проверен. К добавлению: ответов ${plan.lessonEvents.length}, карточек ${plan.cards.length}, оценок ${plan.reviewEvents.length}${plan.pilot ? ', пробный урок' : ''}. Нажмите «Применить», чтобы сохранить их.`;
 } catch {if(revision===candidateRevision)status.textContent='Файл не прошёл проверку или конфликтует с данными браузера. Изменений нет.';}
});
apply.addEventListener('click',async()=>{
 if(!candidate)return;const selectedCandidate=candidate;candidate=null;const revision=++candidateRevision;apply.disabled=true;
 try {
  const report=await withOfflineLock(async()=>{
   const before=await snapshot(),plan=planOfflineRestore(selectedCandidate,dataOf(before)),results=[];
   if(plan.pilot){try{createOfflineStore(localStorage,fetch).restoreIfUnchanged(before.pilotRaw,plan.pilot);results.push('урок: добавлен');}catch{results.push('урок: не добавлен');}}
   else results.push('урок: без изменений');
   if(plan.lessonEvents.length){try{const db=await openAttemptQueue(indexedDB);try{await db.mergeSnapshot(before.lessonEvents,holdRestoredEvents(plan.lessonEvents));}finally{db.close();}results.push(`ответы: добавлено ${plan.lessonEvents.length}`);}catch{results.push('ответы: не добавлены');}}
   else results.push('ответы: без изменений');
   if(plan.cards.length || plan.reviewEvents.length){try{const db=await openOfflineReviews(indexedDB);try{await db.mergeSnapshot(before.cards,before.reviewEvents,plan.cards,holdRestoredEvents(plan.reviewEvents));}finally{db.close();}results.push(`карточки: добавлено ${plan.cards.length}, оценки: добавлено ${plan.reviewEvents.length}`);}catch{results.push('карточки и оценки: не добавлены');}}
   else results.push('карточки и оценки: без изменений');
   return results;
  },true);
  if(revision===candidateRevision)status.textContent=`Результат по отдельным хранилищам: ${report.join('; ')}. Оценки и ответы не отправлялись.`;
 } catch {if(revision===candidateRevision)status.textContent='Данные изменились, обнаружен конфликт или блокировка недоступна. Импорт не начат; выберите файл и проверьте его снова.';}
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
 transferOwners.delete('course');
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
 transferOwners.delete('listening');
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
dialogueFile.addEventListener('change',async()=>{
 transferOwners.delete('dialogue');dialogueCandidate=null;dialogueApply.disabled=true;
 try {const file=dialogueFile.files[0];if(!file || file.size>16384)throw new Error();const raw=await file.text();const data=decodeDialogueBackup(raw);dialogueCandidate=raw;dialogueApply.disabled=false;dialogueStatus.textContent=`Файл проверен: сценариев ${data.sessions.length}. Для восстановления нажмите «Добавить».`;}
 catch {dialogueStatus.textContent='Файл не прошёл проверку. Изменений нет.';}
 finally {dialogueFile.value='';}
});
dialogueApply.addEventListener('click',async()=>{if(!dialogueCandidate)return;dialogueApply.disabled=true;
 try {const report=await restoreDialogueBackup(localStorage,dialogueCandidate);dialogueStatus.textContent=`Добавлено указателей: ${report.sessionsAdded}; ожидающих ответов: ${report.pendingAdded}; без изменений: ${report.unchanged}; конфликтов: ${report.conflicts}. Существующие данные сохранены. История доступна только при восстановленной серверной базе.`;}
 catch(error){dialogueStatus.textContent=error.message==='Rollback failed'?'Не удалось завершить восстановление или полностью отменить изменения. Проверьте диалоги.':'Не удалось восстановить копию. Изменения отменены или не начинались.';}
 dialogueCandidate=null;
});

// The container is validated as a whole; each existing restore remains a separate operation.
const scriptApply=document.querySelector('#script-pending-apply'),scriptStatus=document.querySelector('#script-pending-status');let scriptCandidate=null;
scriptApply.addEventListener('click',async()=>{if(!scriptCandidate)return;const raw=scriptCandidate;scriptCandidate=null;scriptApply.disabled=true;
 try{const report=await restorePendingTransfer(localStorage,raw);scriptStatus.textContent=`Добавлено: ${report.added}; уже совпадают: ${report.same}; конфликтов: ${report.conflicts}. Существующие ответы сохранены; восстановленные ждут ручного повтора.`;}
 catch(error){scriptStatus.textContent=error.message==='Rollback failed'?'Не удалось полностью отменить изменения. Проверьте ответы каны и кандзи.':'Не удалось восстановить ответы. Изменения отменены или не начинались.';}
});
const transferExport=document.querySelector('#transfer-export'),transferFile=document.querySelector('#transfer-file'),transferParts=document.querySelector('#transfer-parts'),transferStatus=document.querySelector('#transfer-status');
let transferGeneration=0;
if(!lockingSupported){transferExport.disabled=true;transferStatus.textContent='Общий экспорт недоступен без блокировки между вкладками. Курс, практику и карточки можно экспортировать отдельно на их страницах. Проверка общего файла доступна.';}
function downloadJson(raw,name){const url=URL.createObjectURL(new Blob([raw],{type:'application/json'}));const link=document.createElement('a');link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
transferExport.addEventListener('click',async()=>{transferExport.disabled=true;
 try {
  for(const open of [createCourseIdb,createPracticeIdb]){const db=await open(localStorage,indexedDB,fetch);try{const data=await db.refresh();if(data.packs.length || data.events.length)throw new Error('Transactional copies exist');}finally{db.close();}}
  const pilot=await withOfflineLock(async()=>encodeOfflineBackup(dataOf(await snapshot())),true);
  const course=await courseStore.export(),practice=await practiceStore.export(),dialogue=await exportDialogueBackup(localStorage),listening=encodeListeningBackup(localStorage),scripts=await withOfflineLock(()=>encodePendingTransfer(localStorage),true);
  downloadJson(encodeBrowserTransfer({pilot,course,practice,dialogue,listening,scripts}),'nihongo-browser-transfer.json');
  transferStatus.textContent='Общий файл подготовлен. Части считывались последовательно; храните файл как личные данные.';
 }catch{transferStatus.textContent='Общий файл не создан: проверьте хранилища. Если есть транзакционные копии курса или практики, скачайте их отдельно на страницах курса и практики — общий файл их не включает.';}
 finally{transferExport.disabled=!lockingSupported;}
});
async function prepareTransferPart(key,raw,generation){
 if(generation!==transferGeneration)throw new Error('Файл изменился');
 if(key!=='listening' && !lockingSupported)throw new Error('Блокировка браузера недоступна');
 if(key==='pilot'){
  const revision=++candidateRevision;const plan=planOfflineRestore(raw,dataOf(await snapshot()));if(generation!==transferGeneration || revision!==candidateRevision)throw new Error('Файл изменился');transferOwners.set(key,generation);candidate=raw;apply.disabled=false;
  status.textContent=`Часть проверена. К добавлению: ответов ${plan.lessonEvents.length}, карточек ${plan.cards.length}, оценок ${plan.reviewEvents.length}${plan.pilot?', пробный урок':''}. Нажмите «Применить проверенный файл».`;
 }else if(key==='course'){
  const incoming=decodeCourseBackup(raw);mergeCourseBackup(courseStore.read(),incoming);transferOwners.set(key,generation);courseCandidate=raw;courseApply.disabled=false;courseStatus.textContent=`Часть проверена: уроков ${incoming.packs.length}, ответов ${incoming.events.length}. Нажмите «Добавить проверенные уроки курса».`;
 }else if(key==='practice'){
  const incoming=decodePracticeBackup(raw);mergePracticeBackup(practiceStore.read(),incoming);transferOwners.set(key,generation);practiceCandidate=raw;practiceApply.disabled=false;practiceStatus.textContent=`Часть проверена: глав ${incoming.packs.length}, ответов ${incoming.events.length}. Нажмите «Добавить проверенную практику».`;
 }else if(key==='dialogue'){
  const incoming=decodeDialogueBackup(raw);transferOwners.set(key,generation);dialogueCandidate=raw;dialogueApply.disabled=false;dialogueStatus.textContent=`Часть проверена: сценариев ${incoming.sessions.length}. Нажмите «Добавить проверенные указатели». Конфликты проверятся при применении.`;
 }else if(key==='scripts'){
  const incoming=decodePendingTransfer(raw);transferOwners.set(key,generation);scriptCandidate=raw;scriptApply.disabled=false;scriptStatus.textContent=`Часть проверена: кана ${incoming.kana?'есть':'нет'}, кандзи ${incoming.kanji?'есть':'нет'}. Нажмите «Добавить ответы каны и кандзи». Конфликты проверятся при применении.`;
 }else if(key==='listening'){
  const incoming=decodeListeningBackup(raw);transferOwners.set(key,generation);listeningCandidate=raw;listeningApply.disabled=false;listeningStatus.textContent=`Часть проверена: записей ${incoming.results.length}. Нажмите «Добавить результаты аудирования».`;
 }else throw new RangeError('Unknown transfer part');
}
function clearTransferCandidates(){
 for(const key of transferOwners.keys()){
  if(key==='pilot'){candidate=null;candidateRevision++;apply.disabled=true;}
  else if(key==='course'){courseCandidate=null;courseApply.disabled=true;}
  else if(key==='practice'){practiceCandidate=null;practiceApply.disabled=true;}
  else if(key==='dialogue'){dialogueCandidate=null;dialogueApply.disabled=true;}
  else if(key==='listening'){listeningCandidate=null;listeningApply.disabled=true;}
  else if(key==='scripts'){scriptCandidate=null;scriptApply.disabled=true;}
 }
 transferOwners.clear();
}
transferFile.addEventListener('change',async()=>{
 const generation=++transferGeneration;clearTransferCandidates();transferParts.replaceChildren();
 try {
  const selected=transferFile.files[0];if(!selected || selected.size>4*1024*1024)throw new Error();const parts=decodeBrowserTransfer(await selected.text());if(generation!==transferGeneration)return;
  const labels=[['pilot','Пробный урок и карточки','nihongo-offline-backup.json'],['course','Уроки курса','nihongo-offline-course.json'],['practice','Практика глав','nihongo-chapter-practice.json'],['dialogue','Указатели диалогов','nihongo-dialogue-pointers.json'],['listening','Результаты аудирования','nihongo-listening-results.json']];
  if(parts.scripts)labels.push(['scripts','Ответы каны и кандзи','nihongo-script-pending.json']);
  for(const [key,title,filename] of labels){const button=document.createElement('button');button.type='button';button.textContent=`Подготовить: ${title}`;button.addEventListener('click',async()=>{button.disabled=true;try{await prepareTransferPart(key,parts[key],generation);transferStatus.textContent=`Часть «${title}» подготовлена. Примените её в соответствующем разделе ниже.`;}catch{if(generation===transferGeneration)transferStatus.textContent=`Не удалось подготовить часть «${title}»: данные конфликтуют или хранилище недоступно. Изменений нет.`;}finally{button.disabled=false;}});const download=document.createElement('button');download.type='button';download.textContent=`Скачать часть: ${title}`;download.addEventListener('click',()=>downloadJson(parts[key],filename));transferParts.append(button,document.createTextNode(' '),download,document.createTextNode(' '));if(!lockingSupported){if(key!=='listening')button.disabled=true;if(['pilot','course','practice'].includes(key)){const direct=document.createElement('button');direct.type='button';direct.textContent=key==='pilot'?'Восстановить только карточки и оценки':`Восстановить в транзакционную копию: ${title}`;direct.addEventListener('click',async()=>{direct.disabled=true;try{const current=()=>{if(generation!==transferGeneration)throw new Error('Файл изменился');};const open=key=>key==='pilot'?openOfflineReviews(indexedDB):key==='course'?createCourseIdb(localStorage,indexedDB,fetch):createPracticeIdb(localStorage,indexedDB,fetch);await restoreTransactionalTransferPart(key,parts[key],open,current);if(generation===transferGeneration)transferStatus.textContent=key==='pilot'?'Карточки и оценки добавлены; пробный урок и его ответы не применялись. Оценки ждут ручной отправки.':`Часть «${title}» добавлена в отдельную транзакционную копию; ответы отправляются только вручную.`;}catch{if(generation===transferGeneration)transferStatus.textContent='Не удалось восстановить: конфликт, прежняя копия или хранилище недоступно. Изменений этой части нет.';}finally{direct.disabled=false;}});transferParts.append(direct,document.createTextNode(' '));}}}
  transferStatus.textContent=`Все ${parts.scripts?'шесть частей (версия 2)':'пять частей (версия 1)'} проверены по формату; данные не изменены. Подготовьте и примените каждую часть в соответствующем разделе ниже; при необходимости части можно скачать. Конфликты проверяются по отдельности.${!lockingSupported?' Без Web Locks доступны прямое восстановление карточек, транзакционных уроков и практики, а также аудирование; остальные части скачайте или восстановите в поддерживаемом браузере.':''}`;
 }catch{if(generation!==transferGeneration)return;transferStatus.textContent='Общий файл не прошёл полную проверку. Данные не изменены; части недоступны.';}
 finally{if(generation===transferGeneration)transferFile.value='';}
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
 transferOwners.delete('practice');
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
