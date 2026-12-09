// Build only local, known routes; lesson IDs never become arbitrary URLs.
export function suggestionView(item) {
  const validId=value=>typeof value==='string' && /^[a-z0-9-]{1,128}$/.test(value);
  if(item?.kind==='review') return {title:`Повторить карточки: ${item.count}`,href:'/reviews',reason:item.reason};
  if(item?.kind==='new_cards') return {title:`Начать новые карточки: ${item.count}`,href:'/reviews',reason:item.reason};
  if(item?.kind==='lesson' && validId(item.id)) {
    const exercise=validId(item.exerciseId)?`&exercise=${encodeURIComponent(item.exerciseId)}`:'';
    return {title:`${item.action==='resume'?'Продолжить':'Открыть'} урок «${item.title}»`,href:`/course?lesson=${encodeURIComponent(item.id)}${exercise}`,reason:item.reason};
  }
  if(item?.kind==='writing_error' && validId(item.taskId)) return {title:`Повторить письменное задание: ${item.title}`,href:`/writing?task=${encodeURIComponent(item.taskId)}`,reason:item.reason};
  if(item?.kind==='kanji_error' && validId(item.wordId)) return {title:`Повторить чтение: ${item.title}`,href:`/kanji?word=${encodeURIComponent(item.wordId)}`,reason:item.reason};
  if(item?.kind==='chapter_error' && validId(item.chapterId) && validId(item.taskId)) return {title:`Повторить практику главы «${item.title}»`,href:`/course?practice=${encodeURIComponent(item.chapterId)}&task=${encodeURIComponent(item.taskId)}`,reason:item.reason};
  if(item?.kind==='reading_error' && validId(item.readingId) && validId(item.questionId)) return {title:`Повторить вопрос по тексту «${item.title}»`,href:`/reading?text=${encodeURIComponent(item.readingId)}&question=${encodeURIComponent(item.questionId)}`,reason:item.reason};
  if(item?.kind==='practice_error' && validId(item.lessonId)) {
    const exercise=validId(item.exerciseId)?`&exercise=${encodeURIComponent(item.exerciseId)}`:'';
    return {title:`Повторить по ошибке: «${item.title}»`,href:`/course?lesson=${encodeURIComponent(item.lessonId)}${exercise}`,reason:item.reason};
  }
  return null;
}
export function planSuggestionViews(suggestions) {
  const views=[],lessons=new Map();
  for(const item of suggestions){const view=suggestionView(item);if(!view)continue;
    if(Number.isFinite(item.estimatedMinutes))view.estimatedMinutes=item.estimatedMinutes;
    if(item.kind==='lesson' || item.kind==='practice_error'){
      const existing=lessons.get(view.href);
      if(existing && existing.kind!==item.kind){if(view.reason && view.reason!==existing.view.reason)existing.view.reason=[existing.view.reason,view.reason].filter(Boolean).join(' ');continue;}
      if(!existing)lessons.set(view.href,{kind:item.kind,view});
    }
    views.push(view);
  }
  return views;
}
export function lessonCallToAction(suggestions) {
  const lesson=Array.isArray(suggestions) ? suggestions.find(item=>item?.kind==='lesson') : null;
  const view=lesson ? suggestionView(lesson) : null;
  return view ? {href:view.href,title:lesson.action==='resume'?'Продолжить урок':'Начать урок'} : {href:'/course',title:'Продолжить урок'};
}
function mountPlan() {
  const section=document.createElement('section'); section.id='plan'; section.className='notice';
  const title=document.createElement('h2'); title.textContent='План на сегодня';
  const description=document.createElement('p'); description.textContent='План опирается на ваши локальные результаты и примерные затраты времени.';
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
  function setLessonLink(suggestions) {const link=document.querySelector('[data-plan-lesson]');if(!link)return;const view=lessonCallToAction(suggestions);link.href=view.href;link.textContent=view.title;}
  function render(data) {
    setLessonLink(data.suggestions);
    goal.value=data.settings.dailyGoal; minutes.value=data.settings.minutes;
    content.replaceChildren();
    const activity=document.createElement('p'); activity.textContent=`Сегодня: ответов в уроках — ${data.activity.attempts}, повторений — ${data.activity.reviews}. До цели повторений осталось: ${data.remainingReviewGoal}.`; content.append(activity);
    const reviews=document.createElement('p');
    if(data.reviews?.status==='available' && Number.isInteger(data.reviews.due) && Number.isInteger(data.reviews.newAvailable)) reviews.textContent=`Карточки: к повторению — ${data.reviews.due}; новых доступно — ${data.reviews.newAvailable}.`;
    else if(data.reviews?.status==='empty') reviews.textContent='Нет доступных карточек для расчёта очереди.';
    else if(data.reviews?.status==='unavailable') reviews.textContent='Очередь карточек сейчас недоступна.';
    else reviews.textContent='Данные об очереди карточек не подтверждены.';
    content.append(reviews);
    if(data.returning?.status==='gentle') {
      const gentle=document.createElement('p');
      gentle.textContent=`Перед сегодняшним днём в сохранённых на сервере журналах не было записей в течение полных дней: ${data.returning.missedDays}. Для возвращения предложено не более ${data.returning.suggestedReviewLimit} карточек; ваша дневная цель не изменена. Занятия вне приложения и неотправленные ответы здесь не учтены.`;
      content.append(gentle);
    }
    else if(data.returning?.status==='unavailable') {const note=document.createElement('p');note.textContent='История занятий недоступна или неполна; снижение нагрузки не рассчитано.';content.append(note);}
    const allocation=data.allocation;
    if(allocation){const budget=document.createElement('p');budget.textContent=`Примерно запланировано: ${allocation.assignedMinutes} из ${allocation.availableMinutes} минут.`;content.append(budget);}
    function showItems(items,heading) {
      const views=planSuggestionViews(items || []);if(!views.length)return false;
      const title=document.createElement('h3');title.textContent=heading;content.append(title);
      const list=document.createElement('ul');
      for (const view of views) {
        const li=document.createElement('li'),link=document.createElement('a');link.href=view.href;link.textContent=view.title;
        li.append(link,document.createTextNode(`. ${view.reason || ''}${Number.isFinite(view.estimatedMinutes)?` Примерно ${view.estimatedMinutes} мин.`:''}`));list.append(li);
      }
      content.append(list);return true;
    }
    const visible=showItems(allocation?.scheduled ?? data.suggestions,'В пределах времени');
    const deferred=showItems(allocation?.deferred,'Можно сделать позже');
    if(!visible && !deferred){const empty=document.createElement('p');empty.textContent='Сейчас нет предложенных действий. Доступные уроки и повторения можно открыть самостоятельно.';content.append(empty);}
    const explanation=document.createElement('p'); explanation.textContent=data.explanation; content.append(explanation);
  }
  async function load() {
    save.disabled=true; status.textContent='Загрузка плана…';
    try {const response=await fetch('/api/v1/plan'); if(!response.ok) throw new Error(); render(await response.json()); status.textContent=''; return true;}
    catch {setLessonLink(null);content.replaceChildren(); status.textContent='Не удалось загрузить план. Проверьте локальный сервер.'; return false;}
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
}
if(typeof document!=='undefined')mountPlan();
