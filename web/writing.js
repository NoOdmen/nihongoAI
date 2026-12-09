const section = document.querySelector('#writing');
const status = section.querySelector('[data-writing-status]');
const container = section.querySelector('[data-writing-tasks]');
const make = (tag,value) => {const node=document.createElement(tag); if (value !== undefined) node.textContent=value; return node;};
const labels = {correct:'Верно',incorrect:'Ошибка',disputed:'Нужна проверка'};
let writing, state;
let requestedTask=new URLSearchParams(location.search).get('task');
const retries = new Map();
function render() {
  container.replaceChildren();
  for (const task of writing.tasks) {
    const form=make('form'); form.dataset.task=task.id;
    form.append(make('h3',task.prompt),make('p',task.constraints));
    const label=make('label','Ваш ответ по-японски'); label.htmlFor=`writing-${task.id}`;
    const input=make('input'); input.id=label.htmlFor; input.name='answer'; input.maxLength=500; input.required=true; input.autocomplete='off';
    const attempts=state.attempts.filter(item => item.taskId===task.id); input.value=attempts.at(-1)?.answer ?? '';
    const button=make('button','Проверить'); button.type='submit';
    const feedback=make('p'); feedback.setAttribute('role','status');
    form.append(label,input,button,feedback);
    const history=make('details'); history.append(make('summary',`История ответов: ${attempts.length}`));
    if (attempts.length) {const list=make('ol'); for (const attempt of attempts) list.append(make('li',`${attempt.answer} — ${labels[attempt.verdict]}. ${attempt.feedback}`)); history.append(list);}
    form.append(history);
    form.addEventListener('submit',async event => {
      event.preventDefault(); const answer=input.value; if (!answer.trim()) return;
      const previous=retries.get(task.id); const clientId=previous?.answer===answer ? previous.clientId : crypto.randomUUID(); retries.set(task.id,{answer,clientId});
      button.disabled=true; feedback.textContent='Сохраняем ответ…';
      try {
        const response=await fetch('/api/v1/writing/attempt',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({clientId,taskId:task.id,answer})});
        if (!response.ok) throw new Error(); const data=await response.json(); retries.delete(task.id); state=data.state; render();
        const target=container.querySelector(`[data-task="${task.id}"] [role="status"]`);
        if (target) {target.textContent=`${labels[data.attempt.verdict]}. ${data.attempt.feedback}`; target.tabIndex=-1; target.focus();}
      } catch {feedback.textContent='Ответ не подтверждён. Проверьте сервер и повторите отправку.';}
      finally {button.disabled=false;}
    });
    container.append(form);
  }
}
async function load() {
  try {const response=await fetch('/api/v1/writing'); if (!response.ok) throw new Error(); const data=await response.json(); writing=data.writing; state=data.state; status.textContent=writing.coverage; render();if(requestedTask){const target=[...container.querySelectorAll('[data-task]')].find(item=>item.dataset.task===requestedTask);requestedTask=null;if(target){target.tabIndex=-1;target.focus({preventScroll:true});target.scrollIntoView({block:'start'});}}}
  catch {status.textContent='Не удалось загрузить задания. Проверьте локальный сервер.';}
}
load();
