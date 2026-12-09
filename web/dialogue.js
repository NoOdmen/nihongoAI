const defaultSessionKey='nihongo-dialogue-session-v1', defaultPendingKey='nihongo-dialogue-pending-v1';
const root=document.querySelector('#dialogue-content');
const status=document.querySelector('#dialogue-status');
const create=(tag,text)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;return node;};
let sessionId, dialogue, state, pending, scenarioId='water-at-class', sessionKey=defaultSessionKey, pendingKey=defaultPendingKey, loadSequence=0;
function selectSession(id) {
  scenarioId=id;sessionKey=id==='water-at-class'?defaultSessionKey:`nihongo-dialogue-session-${id}-v1`;pendingKey=id==='water-at-class'?defaultPendingKey:`nihongo-dialogue-pending-${id}-v1`;pending=undefined;
  try {sessionId=localStorage.getItem(sessionKey);if(!/^[A-Za-z0-9_-]{1,128}$/.test(sessionId||'')){sessionId=crypto.randomUUID();localStorage.setItem(sessionKey,sessionId);}}
  catch {sessionId=crypto.randomUUID();}
  try {const saved=JSON.parse(localStorage.getItem(pendingKey)||'null');if(saved?.sessionId===sessionId) pending=saved;}catch {}
}
selectSession(scenarioId);
const scenarioLabel=create('label','Ситуация');scenarioLabel.htmlFor='dialogue-scenario';
const selector=create('select');selector.id='dialogue-scenario';
const defaultOption=create('option','Вопрос на занятии');defaultOption.value='water-at-class';selector.append(defaultOption);
if(root && status) {status.before(scenarioLabel,selector);selector.addEventListener('change',()=>{selectSession(selector.value);const url=new URL(location.href);if(selector.value==='water-at-class')url.searchParams.delete('scenario');else url.searchParams.set('scenario',selector.value);history.replaceState(null,'',url.pathname+url.search+url.hash);load();});}
function savePending(value) {pending=value;try {if(value)localStorage.setItem(pendingKey,JSON.stringify(value));else localStorage.removeItem(pendingKey);}catch {}}
function draw() {
  root.replaceChildren();
  root.append(create('h3',dialogue.title),create('p',dialogue.description),create('p',dialogue.attribution));
  if(Array.isArray(dialogue.relatedLessons) && dialogue.relatedLessons.length) {const p=create('p','Связанные уроки: ');for(const lesson of dialogue.relatedLessons){const link=create('a',lesson.title);link.href=`/course?lesson=${encodeURIComponent(lesson.id)}`;p.append(link,document.createTextNode(' '));}root.append(p);}
  if(Array.isArray(dialogue.sources)) {const details=create('details');details.append(create('summary','Источники грамматики'));for(const item of dialogue.sources)details.append(create('p',`${item.locator} — права не проверены`));root.append(details);}
  const history=create('ol');
  for(const [index,item] of state.history.entries()) {const li=create('li');li.append(create('p',item.verdict==='disputed'?'Нужна проверка':item.correct?'Верно':'Ошибка'),create('p',item.feedback));const nextLine=state.complete?dialogue.ending.line:dialogue.steps.find(step=>step.id===state.step)?.line;if(item.reply && !(index===state.history.length-1 && item.reply===nextLine))li.append(create('p',`Собеседник: ${item.reply}`));history.append(li);}
  if(state.history.length) {root.append(create('h4','Ход диалога'),history);}
  if(state.complete) {root.append(create('p',`${dialogue.ending.speaker}: ${dialogue.ending.line}`),create('p',dialogue.ending.translation),create('p',dialogue.ending.explanation));const restart=create('button','Начать заново');restart.type='button';restart.addEventListener('click',()=>{sessionId=crypto.randomUUID();try{localStorage.setItem(sessionKey,sessionId);}catch{}savePending(null);load();});root.append(restart);status.textContent='Диалог завершён.';return;}
  const step=dialogue.steps.find(item=>item.id===state.step);
  if(!step) {status.textContent='Не удалось открыть текущую реплику.';return;}
  root.append(create('p',`${step.speaker}: ${step.line}`),create('p',step.translation),create('p',step.prompt));
  if(step.type==='input') {
    const form=create('form');const label=create('label','Ваш ответ по-японски');label.htmlFor='dialogue-answer';const input=create('input');input.id=label.htmlFor;input.required=true;input.maxLength=500;input.value=pending?.step===step.id?pending.choice:'';
    const button=create('button',pending?'Повторить отправку':'Ответить');button.type='submit';
    form.append(label,input,button);form.addEventListener('submit',event=>{event.preventDefault();if(input.value.trim())submit(step.id,input.value);});root.append(form);
    status.textContent=pending?'Предыдущая отправка не подтверждена. Повторите отправку.':'Напишите ответ.';return;
  }
  const group=create('div');
  for(const choice of step.choices) {
    const button=create('button',choice.text);button.type='button';button.disabled=!!pending && pending.choice!==choice.id;
    button.addEventListener('click',()=>submit(step.id,choice.id));group.append(button,document.createTextNode(' '));
  }
  root.append(group);
  status.textContent=pending?'Предыдущая отправка не подтверждена. Нажмите тот же ответ, чтобы повторить её.':'Выберите ответ.';
}
async function load() {
  const sequence=++loadSequence, currentScenario=scenarioId;
  status.textContent='Загружаем диалог…';
  try {
    const response=await fetch(`/api/v1/dialogue?sessionId=${encodeURIComponent(sessionId)}&scenarioId=${encodeURIComponent(currentScenario)}`);
    if(!response.ok)throw new Error();
    const data=await response.json();if(sequence!==loadSequence)return;({dialogue,state}=data);
    if(pending && (state.history.some(item=>item.clientId===pending.clientId) || state.step!==pending.step)) savePending(null);
    draw();
  } catch {if(sequence===loadSequence)status.textContent='Диалог недоступен. Проверьте локальный сервер и обновите страницу.';}
}
async function submit(step,choice) {
  const attempt=pending ?? {sessionId,clientId:crypto.randomUUID(),step,choice,scenarioId};
  const submittedScenario=scenarioId;
  savePending(attempt);
  root.querySelectorAll('button').forEach(button=>button.disabled=true);
  status.textContent='Сохраняем ответ…';
  try {
    const response=await fetch('/api/v1/dialogue/attempt',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(attempt)});
    if(!response.ok) {
      if(response.status===409) {status.textContent='Состояние диалога изменилось. Обновите страницу для проверки.';return;}
      throw new Error();
    }
    const result=await response.json();if(submittedScenario!==scenarioId)return;state=result.state;savePending(null);draw();
  } catch {if(submittedScenario===scenarioId)draw();}
}
if(root && status) {
  fetch('/api/v1/dialogue/scenarios').then(response=>{if(!response.ok)throw new Error();return response.json();}).then(data=>{for(const item of data.scenarios){if(item.id==='water-at-class')continue;const option=create('option',item.title);option.value=item.id;selector.append(option);}const requested=new URL(location.href).searchParams.get('scenario');if(requested && [...selector.options].some(option=>option.value===requested) && requested!==scenarioId){selector.value=requested;selectSession(requested);load();}}).catch(()=>{});
  load();
}
