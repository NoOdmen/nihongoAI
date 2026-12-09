const section=document.createElement('section');section.id='tutor';section.className='notice';
const title=document.createElement('h2');title.textContent='Локальный AI-преподаватель';
const description=document.createElement('p');description.textContent='Запрос отправляется только локальному Ollama. Модель может ошибаться; источники и ответы не проверяются. Она не сохраняет оценки и не имеет доступа к журналу.';
const status=document.createElement('p');status.setAttribute('role','status');status.textContent='Проверяем доступность…';
const form=document.createElement('form');
const contextLabel=document.createElement('label');contextLabel.htmlFor='tutor-context';contextLabel.textContent='Контекст авторского урока';
const context=document.createElement('select');context.id='tutor-context';context.name='lessonId';
const noContext=document.createElement('option');noContext.value='';noContext.textContent='Без контекста урока';context.append(noContext);
const questionLabel=document.createElement('label');questionLabel.htmlFor='tutor-question';questionLabel.textContent='Ваш вопрос';
const question=document.createElement('textarea');question.id='tutor-question';question.name='question';question.required=true;question.maxLength=1000;question.rows=4;
const submit=document.createElement('button');submit.type='submit';submit.textContent='Задать вопрос';submit.disabled=true;
const result=document.createElement('div');result.setAttribute('aria-live','polite');
const refresh=document.createElement('button');refresh.type='button';refresh.textContent='Проверить подключение';
form.append(contextLabel,context,questionLabel,question,submit);section.append(title,description,status,refresh,form,result);
document.querySelector('#tutor-mount').append(section);
let available=false,busy=false;
function text(tag,value){const item=document.createElement(tag);item.textContent=value;return item;}
async function loadStatus(){
 refresh.disabled=true;submit.disabled=true;status.textContent='Проверяем настройки…';
 try {
  const response=await fetch('/api/v1/tutor/status');if(!response.ok)throw new Error();const data=await response.json();
  available=data.available===true && data.provider==='ollama';
  status.textContent=available ? 'Локальная модель выбрана. Доступность Ollama проверяется при запросе.' : 'Локальный AI выключен или модель не выбрана. Для включения запустите Ollama с OLLAMA_NO_CLOUD=1, а на сервере приложения задайте NIHONGO_OLLAMA_ENABLED=1, NIHONGO_OLLAMA_CLOUD_DISABLED=1 и NIHONGO_OLLAMA_MODEL; затем перезапустите его. Модель проверяется перед каждым вопросом.';
 } catch {available=false;status.textContent='Не удалось проверить настройки. Проверьте локальный сервер.';}
 finally {refresh.disabled=false;submit.disabled=!available || busy;}
}
fetch('/api/v1/curriculum').then(response=>{if(!response.ok)throw new Error();return response.json();}).then(data=>{
 for(const lesson of data.lessons){const option=text('option',lesson.title);option.value=lesson.id;context.append(option);}
}).catch(()=>{});
form.addEventListener('submit',async event=>{
 event.preventDefault();if(!available || busy || !question.value.trim())return;
 const input={question:question.value.trim()};if(context.value)input.lessonId=context.value;
 const contextTitle=context.selectedOptions[0]?.textContent || 'Без контекста урока';
 busy=true;submit.disabled=true;refresh.disabled=true;result.replaceChildren();status.textContent='Ожидаем ответ локальной модели…';
 try {
  const response=await fetch('/api/v1/tutor/ask',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)});
  if(!response.ok)throw new Error();const data=await response.json();
  if(data.available===false && data.reason==='unverified_source_claim'){status.textContent='Ответ модели содержит непроверенную ссылку или номер страницы и не показан. Доступного проверенного источника нет.';return;}
  if(data.available===false && data.reason==='unverified_action_claim'){status.textContent='Ответ модели содержит неподтверждённое утверждение о записи оценки и не показан. Модель не сохраняет оценки.';return;}
  if(data.available!==true || typeof data.answer!=='string' || data.unverified!==true)throw new Error();
  const grounding=data.grounding;
  const basis=grounding?.kind==='authored_lesson' && grounding.lessonId===input.lessonId && grounding.sourceVerification==='not_checked'?`Передан текст выбранного авторского урока: ${contextTitle}. Источники и ответ не проверены.`:grounding?.kind==='none' && grounding.lessonId===null && grounding.sourceVerification==='not_checked'?'Материал урока не передан; источники и ответ не проверены.':'Сведения об использованном материале не подтверждены.';
  result.append(text('p',basis),text('h3','Ответ модели — не проверен'),text('p',data.answer));
  status.textContent='Ответ получен. Проверьте важные объяснения по надёжному источнику.';
 } catch {status.textContent='Локальная модель недоступна или не ответила. Проверьте Ollama и выбранную модель, затем попробуйте ещё раз.';}
 finally {busy=false;refresh.disabled=false;submit.disabled=!available;}
});
refresh.addEventListener('click',loadStatus);loadStatus();
