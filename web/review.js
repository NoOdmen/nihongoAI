import { offlineLockAvailable } from './offline.js';
import { openOfflineReviews, replayOfflineReviews, shellReady } from './offline-reviews.js';
import {encodeOfflineBackup,decodeOfflineBackup} from './offline-backup.js';
// Only IDs created by our dictionary and context-card flow have a known direction.
export function reviewDirection(id) {
  if(typeof id==='string' && /^authored:context:[a-f0-9]{64}$/.test(id)) return 'Японский → русский';
  const match=typeof id==='string' && /^authored:dictionary:[A-Za-z0-9_-]+:(jp-ru|ru-jp)$/.exec(id);
  return !match ? null : match[1]==='jp-ru' ? 'Японский → русский' : 'Русский → японский';
}
export const visibleOfflineCards=(cards,selectedId)=>selectedId ? cards.filter(card=>card.id===selectedId) : cards;
export const retainedReviewDraft=(snapshot,nextId)=>snapshot && snapshot.id===nextId ? snapshot : null;
export function restoreReviewDraft(document,snapshot,nextId) {
  const retained=retainedReviewDraft(snapshot,nextId);if(!retained)return;
  document.querySelector('#review-local-answer').value=retained.draft;
  if(retained.revealed){document.querySelector('#review-back').textContent=retained.back;document.querySelector('#review-answer').hidden=false;document.querySelector('#review-reveal').hidden=true;}
}
export function offlineReviewStatus(message,cardCount,eventCount,lockAvailable) {
  const base=message || `Сохранено карточек: ${cardCount} из 10. Ожидают подтверждения оценок: ${eventCount}.`;
  return base+(lockAvailable?'':' Автоматическая отправка отключена; отправьте оценки вручную. Закройте старые вкладки приложения.');
}
export function offlineAnswerDisclosure(document,back) {
  const details=document.createElement('details');
  const summary=document.createElement('summary');summary.textContent='Показать ответ';
  const answer=document.createElement('p');
  details.append(summary,answer);
  details.addEventListener('toggle',()=>{if(details.open)answer.textContent=back;});
  return details;
}
function mountReview() {
const review = selector => document.querySelector(selector);
let card = null, retry = null, busy = false;
const params=new URLSearchParams(location.search);const requestedCard=params.get('card');
let selectedCard=typeof requestedCard==='string' && requestedCard.length<=256 && requestedCard.length>0 ? requestedCard : null;
const offlineSelected=params.get('offline')==='1' ? selectedCard : null;
function clearSelection(){selectedCard=null;const url=new URL(location.href);url.searchParams.delete('card');url.searchParams.delete('offline');history.replaceState(null,'',url.pathname+url.search+url.hash);}
try { retry = JSON.parse(sessionStorage.getItem('review-pending') || 'null'); } catch {}
function rememberRetry(value) {
  retry = value;
  try { if (value) sessionStorage.setItem('review-pending', JSON.stringify(value)); else sessionStorage.removeItem('review-pending'); } catch {}
}
const reviewButtons = () => [...document.querySelectorAll('#review-ratings button')];
function setBusy(value) {
  busy = value; review('#review-reveal').disabled = value;
  review('#review-refresh').disabled = value || Boolean(retry);
  reviewButtons().forEach(button => { button.disabled = value; });
}
function displayText(element, value) {
  element.textContent = typeof value === 'string' ? value : JSON.stringify(value ?? '');
}
async function loadReview({preserveCurrent=false}={}) {
  const snapshot=preserveCurrent && card ? {id:card.id,draft:review('#review-local-answer').value,revealed:!review('#review-answer').hidden,back:review('#review-back').textContent} : null;
  setBusy(true); card = null;
  review('#review-card').hidden = true; review('#review-status').textContent = 'Загрузка карточек…';
  try {
    const response = await fetch(selectedCard ? `/api/v1/reviews?card=${encodeURIComponent(selectedCard)}` : '/api/v1/reviews'); if (!response.ok) throw new Error();
    const data = await response.json(); card = data.card;
    if (!card) {
      if(selectedCard && data.selection){review('#review-status').textContent=({missing:'Выбранная карточка не найдена. Вернитесь в словарь или откройте общую очередь.',not_due:'Срок выбранной карточки ещё не наступил. Расписание сохранено; откройте её позже или перейдите к общей очереди.',new_limit:'Дневной лимит новых карточек исчерпан. Откройте выбранную карточку позже или перейдите к общей очереди.'})[data.selection] || 'Выбранная карточка недоступна.';const link=document.createElement('a');link.href='/reviews';link.textContent=' Открыть общую очередь';review('#review-status').append(link);return;}
      if (data.newLimitReached) {
        review('#review-status').textContent = 'Дневной лимит новых карточек исчерпан. Карточки с наступившим сроком появятся в очереди.';
        return;
      }
      review('#review-status').textContent = data.available ? 'На сегодня карточек для повторения нет.' : 'Карточек пока нет. Сначала импортируйте поддерживаемую колоду.';
      return;
    }
    review('#review-status').textContent = `Осталось карточек: ${data.remaining}`;
    displayText(review('#review-deck'), card.deck); displayText(review('#review-front'), card.front);
    review('#review-direction').textContent=reviewDirection(card.id) || 'Направление не размечено';
    review('#review-local-answer').value='';
    review('#review-back').textContent = ''; review('#review-answer').hidden = true;
    review('#review-reveal').hidden = false; review('#review-feedback').textContent = '';
    restoreReviewDraft(document,snapshot,card.id);
    review('#review-card').hidden = false;
  } catch { review('#review-status').textContent = 'Не удалось загрузить очередь. Проверьте локальный сервер и обновите её.'; }
  finally { setBusy(false); }
}
review('#review-reveal').addEventListener('click', async () => {
  if (!card || busy) return; setBusy(true); review('#review-feedback').textContent = 'Загрузка ответа…';
  try {
    const response = await fetch('/api/v1/reviews/reveal', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:card.id})});
    if (!response.ok) throw new Error();
    const data = await response.json(); displayText(review('#review-back'), data.back);
    review('#review-answer').hidden = false; review('#review-reveal').hidden = true;
    review('#review-feedback').textContent = '';
  } catch { review('#review-feedback').textContent = 'Не удалось загрузить ответ. Попробуйте ещё раз.'; }
  finally { setBusy(false); if (!review('#review-answer').hidden) reviewButtons()[0].focus(); }
});
reviewButtons().forEach(button => button.addEventListener('click', async () => {
  if (!card || busy) return;
  const rating = button.dataset.rating;
  if (retry && retry.rating !== rating) {
    review('#review-feedback').textContent = 'Повторите сохранение прежней оценки: результат предыдущей отправки неизвестен.'; return;
  }
  if (!retry) rememberRetry({id:card.id, rating, clientId:crypto.randomUUID()});
  setBusy(true); review('#review-feedback').textContent = 'Сохраняем оценку…';
  try {
    const response = await fetch('/api/v1/reviews/rate', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(retry)});
    if (response.status === 400 || response.status === 409) { rememberRetry(null); await loadReview(); review('#review-status').textContent = 'Оценка отклонена. Очередь обновлена; выберите карточку снова.'; return; }
    if (!response.ok) throw new Error();
    const result = await response.json();
    review('#review-answer').hidden = true; card = null; rememberRetry(null);
    review('#review-feedback').textContent = `Оценка сохранена. Следующее повторение: ${new Date(result.dueAt).toLocaleString('ru-RU')}.`;
    const next = document.createElement('button'); next.type = 'button'; next.textContent = 'Следующая карточка';
    next.addEventListener('click',()=>{clearSelection();loadReview();}); review('#review-feedback').append(' ', next); next.focus();
  } catch { review('#review-feedback').textContent = 'Не удалось подтвердить сохранение. Нажмите ту же оценку ещё раз.'; }
  finally { setBusy(false); }
}));
review('#review-refresh').addEventListener('click', loadReview);
const settings=document.createElement('form');
settings.innerHTML='<h2>Настройки повторения</h2><p>Лимит относится только к новым карточкам. Карточки с наступившим сроком остаются в очереди. Цель удержания влияет на интервалы после следующих оценок; существующие сроки не меняются. Более высокая цель обычно увеличивает число повторений.</p><label>Новых карточек в день (0–200) <input name="newCardLimit" type="number" min="0" max="200" step="1" required></label> <label>Цель удержания, % (70–97) <input name="desiredRetention" type="number" min="70" max="97" step="1" required></label> <button type="submit">Сохранить настройки</button><p role="status"></p>';
review('#review').append(settings);
const settingsStatus=settings.querySelector('[role=status]');
async function loadSettings(){
  try {const response=await fetch('/api/v1/reviews/settings');if(!response.ok)throw new Error();const value=await response.json();settings.elements.newCardLimit.value=value.newCardLimit;settings.elements.desiredRetention.value=value.desiredRetention;settingsStatus.textContent='';}
  catch {settingsStatus.textContent='Не удалось загрузить настройки.';}
}
settings.addEventListener('submit',async event=>{
  event.preventDefault();if(!settings.reportValidity())return;
  const button=settings.querySelector('button');button.disabled=true;settingsStatus.textContent='Сохраняем настройки…';
  try {
    const response=await fetch('/api/v1/reviews/settings/save',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({newCardLimit:Number(settings.elements.newCardLimit.value),desiredRetention:Number(settings.elements.desiredRetention.value)})});
    if(!response.ok)throw new Error();settingsStatus.textContent='Настройки сохранены.';if(!retry && !busy)await loadReview({preserveCurrent:true});
  } catch {settingsStatus.textContent='Не удалось сохранить настройки. Повторите попытку.';}
  finally {button.disabled=false;}
});
loadSettings();
async function recoverRating() {
  setBusy(true); review('#review-status').textContent = 'Проверяем сохранение предыдущей оценки…';
  try {
    const response = await fetch('/api/v1/reviews/rate', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(retry)});
    if (response.status === 400 || response.status === 409) { rememberRetry(null); await loadReview(); review('#review-status').textContent = 'Предыдущая оценка отклонена. Очередь обновлена.'; return; }
    if (!response.ok) throw new Error();
    rememberRetry(null); await loadReview();
  } catch {
    review('#review-status').textContent = 'Не удалось подтвердить предыдущую оценку. Повторите проверку.';
    const button = document.createElement('button'); button.type = 'button'; button.textContent = 'Повторить проверку';
    button.addEventListener('click', recoverRating, {once:true}); review('#review-status').append(' ', button);
  } finally { setBusy(false); }
}
if (retry) recoverRating(); else loadReview();

// A separate, explicitly chosen browser pack; private cards are never put in the service-worker cache.
const offlineSection=document.createElement('section');
const offlineTitle=document.createElement('h3'); offlineTitle.textContent='Карточки без подключения';
const offlineDescription=document.createElement('p'); offlineDescription.textContent='Сохраните выбранную текущую карточку в хранилище этого браузера (не более 10). Её текст и ожидающие оценки остаются на устройстве до удаления. Локальная оценка не меняет расписание до подтверждения сервером.';
const offlineSave=document.createElement('button'); offlineSave.type='button'; offlineSave.textContent='Сохранить текущую карточку';
const offlineSync=document.createElement('button'); offlineSync.type='button'; offlineSync.textContent='Отправить ожидающие оценки';
const offlinePurge=document.createElement('button'); offlinePurge.type='button'; offlinePurge.textContent='Удалить сохранённые карточки и оценки';
const offlineExport=document.createElement('button');offlineExport.type='button';offlineExport.textContent='Скачать копию сохранённых карточек и оценок';
const transfer=document.createElement('details'),transferTitle=document.createElement('summary'),transferHelp=document.createElement('p'),transferLabel=document.createElement('label'),transferFile=document.createElement('input'),transferApply=document.createElement('button'),transferStatus=document.createElement('p');
transferTitle.textContent='Восстановить копию карточек и оценок';transferHelp.textContent='Выберите отдельную копию v1 без данных пробного урока. Оценки будут ждать ручной отправки; при конфликте ничего не изменится.';transferLabel.textContent='Файл копии ';transferFile.type='file';transferFile.accept='application/json,.json';transferLabel.append(transferFile);transferApply.type='button';transferApply.textContent='Восстановить карточки и оценки';transferApply.disabled=true;transferStatus.setAttribute('role','status');transfer.append(transferTitle,transferHelp,transferLabel,transferApply,transferStatus);
const readiness=document.createElement('p'); readiness.setAttribute('role','status'); readiness.textContent='Проверяем готовность автономной оболочки…';
const offlineStatus=document.createElement('p'); offlineStatus.setAttribute('role','status');
const offlineList=document.createElement('div');
offlineSection.append(offlineTitle,offlineDescription,offlineSave,document.createTextNode(' '),offlineSync,document.createTextNode(' '),offlineExport,document.createTextNode(' '),offlinePurge,transfer,readiness,offlineStatus,offlineList);
review('#review').append(offlineSection);
let offlineBusy=false, offlineReady=false, offlineMessage='';
async function checkShell() {
  offlineReady=await shellReady(navigator.serviceWorker);
  readiness.textContent=offlineReady ? 'Автономная оболочка готова на этом устройстве.' : 'Автономная оболочка ещё не готова. Подключитесь к локальному серверу и перезагрузите страницу.';
  offlineSave.disabled=offlineBusy || !offlineReady;
  return offlineReady;
}
if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('controllerchange',checkShell);
checkShell();
const node=(tag,text)=>{const item=document.createElement(tag);item.textContent=text;return item;};
async function showOffline(message) {
  if(message!==undefined)offlineMessage=message;
  try {
    const store=await openOfflineReviews(indexedDB); const cards=await store.listCards(); const events=await store.listEvents(); store.close();
    const pending=new Map(events.map(item=>[item.cardId,item])); offlineList.replaceChildren();
    offlineStatus.textContent=offlineReviewStatus(offlineMessage,cards.length,events.length,offlineLockAvailable());
    if(selectedCard){const all=node('a','Показать все сохранённые карточки');all.href='/reviews';offlineList.append(all);}
    offlineSync.disabled=offlineBusy || !events.some(item=>item.status==='pending' || item.status==='held'); offlinePurge.disabled=offlineBusy || (!cards.length && !events.length); offlineSave.disabled=offlineBusy || !offlineReady;
    if(offlineSelected && !cards.some(saved=>saved.id===offlineSelected))offlineStatus.textContent+=' Выбранная карточка не сохранена в этом браузере.';
    for (const saved of visibleOfflineCards(cards,selectedCard)) {
      const article=document.createElement('article'); const heading=node('h4',saved.deck); const front=node('p',saved.front);
      const direction=node('p',reviewDirection(saved.id) || 'Направление не размечено');
      const answerLabel=document.createElement('label');answerLabel.textContent='Ваш ответ (необязательно) ';
      const localAnswer=document.createElement('input');localAnswer.type='text';localAnswer.maxLength=500;localAnswer.autocomplete='off';answerLabel.append(localAnswer);
      const answerNote=node('p','Ответ остаётся только в этом поле и не отправляется на сервер.');
      const details=offlineAnswerDisclosure(document,saved.back);
      const event=pending.get(saved.id);const open=node('a','Открыть эту автономную карточку');open.href=`/reviews?card=${encodeURIComponent(saved.id)}&offline=1`;article.append(heading,direction,front,open,answerLabel,answerNote,details);
      if (event) article.append(node('p',event.status==='blocked' ? 'Оценка отклонена: карточка или её расписание изменились. Она остаётся в очереди до удаления.' : event.status==='held' ? 'Восстановленная оценка ждёт ручной отправки и ещё не изменила расписание.' : 'Оценка ожидает отправки и ещё не изменила расписание.'));
      else if (saved.used) article.append(node('p','Оценка подтверждена сервером. Для нового повторения сохраните карточку заново, когда наступит срок.'));
      else {
        const field=document.createElement('fieldset'); const legend=node('legend','Оценить воспоминание'); field.append(legend);
        for (const [rating,label] of [['again','Снова'],['hard','Трудно'],['good','Хорошо'],['easy','Легко']]) {
          const button=node('button',label); button.type='button'; button.disabled=offlineBusy;
          button.addEventListener('click',async()=>{
            button.disabled=true;
            try {const store=await openOfflineReviews(indexedDB);try {await store.enqueue(saved.id,rating,crypto.randomUUID(),saved);} finally {store.close();} await showOffline('Оценка сохранена на устройстве и ожидает отправки; расписание пока не обновлено.');}
            catch {await showOffline('Не удалось сохранить оценку. Проверьте доступ к хранилищу браузера.');}
          }); field.append(button,document.createTextNode(' '));
        }
        field.hidden=true;details.append(field);
        details.addEventListener('toggle',()=>{field.hidden=!details.open;});
      }
      offlineList.append(article);
    }
  } catch {offlineStatus.textContent='Хранилище браузера недоступно.'; offlineSync.disabled=true; offlinePurge.disabled=true;}
}
async function syncOffline(manual=false) {
  if (offlineBusy) return; if(!manual && !offlineLockAvailable()){await showOffline('');return;} offlineBusy=true; await showOffline('Отправка ожидающих оценок…');
  try {const store=await openOfflineReviews(indexedDB); let result; try {result=await replayOfflineReviews(store,fetch,{includeHeld:manual,transactional:manual && !offlineLockAvailable()});} finally {store.close();}
    await showOffline(result.blocked ? 'Оценка отклонена. Очередь сохранена: удалите её явно или проверьте карточку.' : result.offline ? 'Сервер недоступен. Оценки остаются на устройстве.' : result.held ? `Подтверждено оценок: ${result.sent}. Восстановленные оценки ждут ручной отправки.` : `Подтверждено оценок: ${result.sent}.`);
  } catch {await showOffline('Не удалось отправить оценки. Они остаются на устройстве.');}
  finally {offlineBusy=false; offlineSync.disabled=false; await showOffline();}
}
offlineSave.addEventListener('click',async()=>{
  if (!await checkShell()) return;
  if (!card || busy || retry || offlineBusy) {offlineStatus.textContent='Откройте текущую карточку и завершите ожидающую онлайн-оценку.';return;}
  offlineBusy=true; offlineSave.disabled=true;
  try {
    const response=await fetch('/api/v1/reviews/offline-prepare',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:card.id})});
    if (!response.ok) throw new Error(); const selected=await response.json();
    const store=await openOfflineReviews(indexedDB); try {await store.select(selected);} finally {store.close();}
    await showOffline('Карточка сохранена в браузере.');
  } catch {await showOffline('Не удалось сохранить карточку. Проверьте сервер, хранилище и лимит в 10 карточек.');}
  finally {offlineBusy=false; await showOffline();}
});
offlinePurge.addEventListener('click',async()=>{
  if (!window.confirm('Удалить все сохранённые карточки и ожидающие оценки из этого браузера? Неподтверждённые оценки не попадут в историю.')) return;
  try {const store=await openOfflineReviews(indexedDB); try {await store.purge();} finally {store.close();} await showOffline('Сохранённые карточки и оценки удалены.');}
  catch {offlineStatus.textContent='Не удалось удалить локальные данные.';}
});
offlineSync.addEventListener('click',()=>syncOffline(true));
offlineExport.addEventListener('click',async()=>{try{const store=await openOfflineReviews(indexedDB);let snapshot;try{snapshot=await store.snapshot();}finally{store.close();}const raw=encodeOfflineBackup({pilot:null,lessonEvents:[],...snapshot});const url=URL.createObjectURL(new Blob([raw],{type:'application/json'}));const link=document.createElement('a');link.href=url;link.download='nihongo-offline-reviews.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);await showOffline('Копия карточек и оценок скачана.');}catch{await showOffline('Не удалось подготовить копию карточек и оценок.');}});
let transferGeneration=0,transferCandidate=null;
transferFile.addEventListener('change',async()=>{const generation=++transferGeneration;transferCandidate=null;transferApply.disabled=true;try{const file=transferFile.files[0];if(!file || file.size>1024*1024)throw new RangeError();const raw=await file.text();if(generation!==transferGeneration)return;const data=decodeOfflineBackup(raw);if(data.pilot!==null || data.lessonEvents.length)throw new RangeError();transferCandidate=raw;transferApply.disabled=false;transferStatus.textContent=`Файл проверен: карточек ${data.cards.length}, оценок ${data.reviewEvents.length}.`; }catch{if(generation===transferGeneration)transferStatus.textContent='Файл повреждён или содержит данные урока; ничего не изменено.';}finally{if(generation===transferGeneration)transferFile.value='';}});
transferApply.addEventListener('click',async()=>{if(!transferCandidate || offlineBusy)return;const raw=transferCandidate;transferCandidate=null;transferApply.disabled=true;offlineBusy=true;try{const store=await openOfflineReviews(indexedDB);let result;try{result=await store.restoreBackup(raw);}finally{store.close();}transferStatus.textContent=`Восстановлено карточек: ${result.cards}, оценок: ${result.events}. Восстановленные оценки ждут ручной отправки.`;}catch{transferStatus.textContent='Конфликт или ошибка хранилища. Данные не изменены.';}finally{offlineBusy=false;await showOffline();}});
window.addEventListener('online',()=>syncOffline(false));
if (navigator.onLine) syncOffline(); else showOffline();

}
if(typeof document!=='undefined')mountReview();
