const section=document.createElement('section'); section.id='plan'; section.className='notice';
const title=document.createElement('h2'); title.textContent='План на сегодня';
const description=document.createElement('p'); description.textContent='План опирается на ваши локальные результаты. Время — ваше предпочтение, а не оценка длительности заданий.';
const status=document.createElement('p'); status.setAttribute('role','status');
const content=document.createElement('div');
const form=document.createElement('form');
function numberField(id,label,min,max) {
  const wrapper=document.createElement('div'); const caption=document.createElement('label'); caption.htmlFor=id; caption.textContent=label;
  const input=document.createElement('input'); input.id=id; input.type='number'; input.min=String(min); input.max=String(max); input.step='1'; input.required=true;
  wrapper.append(caption,input); form.append(wrapper); return input;
}
const goal=numberField('plan-goal','Цель: повторений карточек в день',1,10);
const minutes=numberField('plan-minutes','Предпочитаемое время занятий, минут',5,120);
const save=document.createElement('button'); save.type='submit'; save.textContent='Сохранить настройки'; form.append(save);
section.append(title,description,status,content,form); document.querySelector('#plan-mount').append(section);
function render(data) {
  goal.value=data.settings.dailyGoal; minutes.value=data.settings.minutes;
  content.replaceChildren();
  const activity=document.createElement('p'); activity.textContent=`Сегодня: ответов — ${data.activity.attempts}, повторений — ${data.activity.reviews}. До цели повторений осталось: ${data.remainingReviewGoal}.`; content.append(activity);
  const list=document.createElement('ul');
  for (const item of data.suggestions) {
    const li=document.createElement('li'); li.textContent=item.kind==='review' ? `Повторить карточки: ${item.count}. ${item.reason}` : `Урок «${item.title}». ${item.reason}`; list.append(li);
  }
  if (data.suggestions.length) content.append(list);
  else { const empty=document.createElement('p'); empty.textContent='Сейчас нет предложенных действий. Доступные уроки и повторения можно открыть самостоятельно.'; content.append(empty); }
  const explanation=document.createElement('p'); explanation.textContent=data.explanation; content.append(explanation);
}
async function load() {
  save.disabled=true; status.textContent='Загрузка плана…';
  try {const response=await fetch('/api/v1/plan'); if(!response.ok) throw new Error(); render(await response.json()); status.textContent=''; return true;}
  catch {content.replaceChildren(); status.textContent='Не удалось загрузить план. Проверьте локальный сервер.'; return false;}
  finally {save.disabled=false;}
}
form.addEventListener('submit',async event=>{
  event.preventDefault(); if(!form.reportValidity()) return;
  save.disabled=true; status.textContent='Сохранение настроек…';
  try {const response=await fetch('/api/v1/plan/settings',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({dailyGoal:Number(goal.value),minutes:Number(minutes.value)})}); if(!response.ok) throw new Error(); if (await load()) status.textContent='Настройки сохранены.'; else status.textContent='Настройки сохранены, но план не удалось обновить.';}
  catch {status.textContent='Не удалось сохранить настройки. Проверьте локальный сервер и повторите.';}
  finally {save.disabled=false;}
});
load();
