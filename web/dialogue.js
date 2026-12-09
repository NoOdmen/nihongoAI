const sessionKey='nihongo-dialogue-session-v1', pendingKey='nihongo-dialogue-pending-v1';
const root=document.querySelector('#dialogue-content');
const status=document.querySelector('#dialogue-status');
const create=(tag,text)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;return node;};
let sessionId, dialogue, state, pending;
try {sessionId=localStorage.getItem(sessionKey); if(!/^[A-Za-z0-9_-]{1,128}$/.test(sessionId||'')) {sessionId=crypto.randomUUID();localStorage.setItem(sessionKey,sessionId);}}
catch {sessionId=crypto.randomUUID();}
try {const saved=JSON.parse(localStorage.getItem(pendingKey)||'null');if(saved?.sessionId===sessionId) pending=saved;} catch {}
function savePending(value) {pending=value;try {if(value)localStorage.setItem(pendingKey,JSON.stringify(value));else localStorage.removeItem(pendingKey);}catch {}}
function draw() {
  root.replaceChildren();
  root.append(create('h3',dialogue.title),create('p',dialogue.description),create('p',dialogue.attribution));
  const history=create('ol');
  for(const item of state.history) {const li=create('li');li.append(create('p',item.feedback),create('p',`Собеседник: ${item.reply}`));history.append(li);}
  if(state.history.length) {root.append(create('h4','Ход диалога'),history);}
  if(state.complete) {root.append(create('p',`${dialogue.ending.speaker}: ${dialogue.ending.line}`),create('p',dialogue.ending.translation),create('p',dialogue.ending.explanation));const restart=create('button','Начать заново');restart.type='button';restart.addEventListener('click',()=>{sessionId=crypto.randomUUID();try{localStorage.setItem(sessionKey,sessionId);}catch{}savePending(null);load();});root.append(restart);status.textContent='Диалог завершён.';return;}
  const step=dialogue.steps.find(item=>item.id===state.step);
  if(!step) {status.textContent='Не удалось открыть текущую реплику.';return;}
  root.append(create('p',`${step.speaker}: ${step.line}`),create('p',step.translation),create('p',step.prompt));
  const group=create('div');
  for(const choice of step.choices) {
    const button=create('button',choice.text);button.type='button';button.disabled=!!pending && pending.choice!==choice.id;
    button.addEventListener('click',()=>submit(step.id,choice.id));group.append(button,document.createTextNode(' '));
  }
  root.append(group);
  status.textContent=pending?'Предыдущая отправка не подтверждена. Нажмите тот же ответ, чтобы повторить её.':'Выберите ответ.';
}
async function load() {
  status.textContent='Загружаем диалог…';
  try {
    const response=await fetch(`/api/v1/dialogue?sessionId=${encodeURIComponent(sessionId)}`);
    if(!response.ok)throw new Error();
    ({dialogue,state}=await response.json());
    if(pending && (state.history.some(item=>item.clientId===pending.clientId) || state.step!==pending.step)) savePending(null);
    draw();
  } catch {status.textContent='Диалог недоступен. Проверьте локальный сервер и обновите страницу.';}
}
async function submit(step,choice) {
  const attempt=pending ?? {sessionId,clientId:crypto.randomUUID(),step,choice};
  savePending(attempt);
  root.querySelectorAll('button').forEach(button=>button.disabled=true);
  status.textContent='Сохраняем ответ…';
  try {
    const response=await fetch('/api/v1/dialogue/attempt',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(attempt)});
    if(!response.ok) {
      if(response.status===409) {status.textContent='Состояние диалога изменилось. Обновите страницу для проверки.';return;}
      throw new Error();
    }
    const result=await response.json();state=result.state;savePending(null);draw();
  } catch {draw();}
}
if(root && status) load();
