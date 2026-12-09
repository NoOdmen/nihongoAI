const KEY = 'nihongo-offline-pilot-v1';
const endpoint = '/api/v1/lesson?lesson=desuka-prototype';
export const supportedPilotVersion = version => version === '1' || version === '2';
const shortText = value => typeof value === 'string' && value.length <= 4000;
export function projectPilot(data) {
  const lesson = data?.lesson;
  if (!lesson || lesson.id !== 'desuka-prototype' || !supportedPilotVersion(lesson.version) || !['title','goal','prerequisite','provenance','explanation'].every(key => shortText(lesson[key])) || !Array.isArray(lesson.examples) || lesson.examples.length > 10 || !lesson.examples.every(item => item && ['japanese','reading','translation'].every(key => shortText(item[key])))) throw new Error('Unsupported lesson');
  if (!Array.isArray(lesson.exercises) || lesson.exercises.length !== 3 || !lesson.exercises.every((exercise, index) => exercise?.id === ['choice','open','review'][index] && exercise.type === (index === 0 ? 'choice' : 'open') && shortText(exercise.prompt) && (index !== 0 || (Array.isArray(exercise.options) && exercise.options.length <= 10 && exercise.options.every(shortText))))) throw new Error('Unsupported exercises');
  return {exercises:lesson.exercises.map(({id,type,prompt,options}) => ({id,type,prompt,...(options ? {options:[...options]} : {})})),id:lesson.id,version:lesson.version,title:lesson.title,goal:lesson.goal,prerequisite:lesson.prerequisite,provenance:lesson.provenance,explanation:lesson.explanation,examples:lesson.examples.map(({japanese,reading,translation}) => ({japanese,reading,translation}))};
}
export function createOfflineStore(storage, fetcher) {
  return {
    async save() {
      const response = await fetcher(endpoint, {cache:'no-store'});
      if (!response.ok) throw new Error('Lesson unavailable');
      const lesson = projectPilot(await response.json());
      storage.setItem(KEY, JSON.stringify(lesson)); return lesson;
    },
    read() {
      const raw = storage.getItem(KEY); if (!raw) return null;
      try { return projectPilot({lesson:JSON.parse(raw)}); } catch { return null; }
    },
    remove() { storage.removeItem(KEY); },
    restoreIfUnchanged(expected, value) { const before=storage.getItem(KEY); if (before!==expected) throw new Error('Pilot changed'); if (before!==null) throw new Error('Pilot exists'); storage.setItem(KEY,JSON.stringify(projectPilot({lesson:value}))); }
  };
}
export function mountOffline(document, storage, fetcher) {
  const section = document.createElement('section'); section.className = 'notice';
  const title = document.createElement('h2'); title.textContent = 'Урок без подключения';
  const description = document.createElement('p'); description.textContent = 'Сохраните авторское объяснение и примеры на этом устройстве. Проверка ответов и история требуют локального сервера.';
  const save = document.createElement('button'); save.type = 'button'; save.textContent = 'Сохранить пробный урок';
  const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = 'Удалить сохранённый урок';
  const status = document.createElement('p'); status.setAttribute('role','status');
  const content = document.createElement('div');
  section.append(title,description,save,document.createTextNode(' '),remove,status,content);
  document.querySelector('#lesson').before(section);
  const store = createOfflineStore(storage,fetcher);
  function show() {
    content.replaceChildren(); let item;
    try { item = store.read(); } catch { status.textContent = 'Хранилище браузера недоступно.'; return; }
    remove.disabled = !item;
    if (!item) { status.textContent = 'Урок не сохранён.'; return; }
    status.textContent = 'Пробный урок сохранён на этом устройстве.';
    const heading = document.createElement('h3'); heading.textContent = item.title; content.append(heading);
    for (const text of [item.provenance, `Цель: ${item.goal}`, `Перед уроком: ${item.prerequisite}`, item.explanation]) { const p = document.createElement('p'); p.textContent = text; content.append(p); }
    const list = document.createElement('ul');
    for (const example of item.examples) { const li=document.createElement('li'); li.textContent=`${example.japanese} (${example.reading}) — ${example.translation}`; list.append(li); }
    content.append(list);
  }
  save.addEventListener('click', async () => {
    save.disabled=true; status.textContent='Сохранение урока…';
    try { await store.save(); show(); }
    catch { status.textContent='Не удалось сохранить урок. Проверьте локальный сервер и доступ к хранилищу браузера.'; }
    finally { save.disabled=false; }
  });
  remove.addEventListener('click', () => { try { store.remove(); show(); } catch { status.textContent='Не удалось удалить сохранённый урок.'; } });
  show();
}

// Only the explicitly saved authored pilot may enqueue attempts. No cards or catalog data enter this store.
export function openAttemptQueue(indexedDB) {
  return new Promise((resolve,reject) => {
    const request = indexedDB.open('nihongo-offline-attempts',1);
    request.onupgradeneeded = () => request.result.createObjectStore('attempts',{keyPath:'clientId'});
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      function transaction(mode, action) {
        return new Promise((done,fail) => {
          const tx = db.transaction('attempts',mode); let result;
          try { result = action(tx.objectStore('attempts')); } catch (error) { tx.abort(); fail(error); return; }
          tx.oncomplete = () => done(result?.result); tx.onerror = () => fail(tx.error); tx.onabort = () => fail(tx.error || new Error('Queue transaction aborted'));
        });
      }
      resolve({add:record=>transaction('readwrite',store=>store.add(record)),list:()=>transaction('readonly',store=>store.getAll()),put:record=>transaction('readwrite',store=>store.put(record)),remove:id=>transaction('readwrite',store=>store.delete(id)),removeMany:ids=>transaction('readwrite',store=>{for (const id of ids) store.delete(id);}),mergeSnapshot:(expected,items)=>transaction('readwrite',store=>{const request=store.getAll();request.onsuccess=()=>{if (JSON.stringify(request.result)!==JSON.stringify(expected)) {store.transaction.abort();return;} for(const item of items)store.add(item);};return request;}),close:()=>db.close()});
    };
  });
}
export function validateQueuedAttempt(input, lesson) {
  if (!lesson || lesson.id !== 'desuka-prototype' || !supportedPilotVersion(lesson.version) || !input || !/^[A-Za-z0-9_-]{1,128}$/.test(input.clientId || '') || !['choice','open','review'].includes(input.exerciseId) || typeof input.answer !== 'string' || !input.answer.trim() || input.answer.length > 500) throw new Error('Invalid offline attempt');
  return {clientId:input.clientId,exerciseId:input.exerciseId,answer:input.answer,lessonId:lesson.id,expectedLessonVersion:lesson.version,queuedAt:Date.now(),status:'pending'};
}
export function hasPendingPilotAttempts(records) {
  return records.some(record=>record.status==='pending' || record.status==='held');
}
export function validatePilotFallback(input,shown,saved) {
  if(!saved || saved.id!==shown?.id || saved.version!==shown.version)throw new Error('Matching offline pack unavailable');
  return validateQueuedAttempt(input,shown);
}
export function offlineLockAvailable() {return typeof globalThis.navigator?.locks?.request==='function';}
export async function withOfflineLock(action, required=false) {
  const locks=globalThis.navigator?.locks;
  if (!offlineLockAvailable()) throw new Error('Offline locking unavailable');
  return locks.request('nihongo-offline-sync',{mode:'exclusive'},action);
}
export async function replayAttempts(queue, fetcher, {includeHeld=false}={}) {
  return withOfflineLock(()=>replayAttemptsUnlocked(queue,fetcher,includeHeld));
}
async function replayAttemptsUnlocked(queue, fetcher, includeHeld) {
  const records = (await queue.list()).sort((a,b)=>a.queuedAt-b.queuedAt || a.clientId.localeCompare(b.clientId));
  let sent = 0, blocked = false, held = false;
  for (const record of records) {
    if (record.status === 'blocked') {blocked=true;continue;}
    if (record.status === 'held' && !includeHeld) {held=true;continue;}
    const {clientId,exerciseId,answer,lessonId,expectedLessonVersion} = record;
    let response;
    try { response=await fetcher('/api/v1/lesson/attempt',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({clientId,exerciseId,answer,lessonId,expectedLessonVersion})}); }
    catch { return {sent,offline:true}; }
    if (response.status === 400 || response.status === 409) {
      await queue.put({...record,status:'blocked'}); blocked=true;continue;
    }
    if (!response.ok) return {sent,offline:true};
    // Do not discard an attempt unless the server confirms the same id.
    let result; try { result=await response.json(); } catch { return {sent,offline:true}; }
    if (result?.attempt?.clientId !== clientId) return {sent,offline:true};
    await queue.remove(clientId); sent++;
  }
  return held?{sent,blocked,held:true}:{sent,blocked};
}

// Confirm an exact snapshot; later events added by another tab are never removed.
export async function discardAttempts(queue, confirmAction) {
  const rows=await queue.list();
  if (!rows.length) return {status:'empty',count:0};
  const blocked=rows.filter(row=>row.status==='blocked').length;
  const message=`Удалить ожидающие ответы: ${rows.length} (из них отклонено: ${blocked})? Они не попадут в историю и восстановить их будет нельзя.`;
  if (!await confirmAction(message)) return {status:'cancelled',count:rows.length};
  await queue.removeMany(rows.map(row=>row.clientId));
  return {status:'deleted',count:rows.length};
}
