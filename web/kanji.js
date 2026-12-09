import {writePending,pendingHistoryStatus} from './script-pending.js';
import { getKanjiStrokes } from './kanji-strokes-data.js';
import { createDrawingPanel } from './kanji-draw.js';

// Rotate choices so the answer is not tied to one position.
export function choicesFor(question,index) {
  if(!question || !Array.isArray(question.options) || question.options.length!==4 || new Set(question.options).size!==4) throw new Error('Invalid choices');
  return question.options.map((_,i)=>question.options[(i+2*index+1)%question.options.length]);
}
export function strokePosition(current,delta,total) {
  if(!Number.isInteger(current) || !Number.isInteger(delta) || !Number.isInteger(total) || total<1 || current<0 || current>total) throw new RangeError('Invalid stroke position');
  return Math.max(0,Math.min(total,current+delta));
}
export function strokePanel(wordId,expectedKanji) {
  const data=getKanjiStrokes(wordId);
  if(!data || data.kanji!==expectedKanji) return null;
  const ns='http://www.w3.org/2000/svg';
  const section=document.createElement('section');
  const heading=document.createElement('h3');heading.textContent='Порядок черт: эталон';
  const svg=document.createElementNS(ns,'svg');svg.setAttribute('viewBox',data.viewBox);svg.setAttribute('width','160');svg.setAttribute('height','160');svg.setAttribute('role','img');
  const status=document.createElement('p');status.setAttribute('role','status');
  const previous=document.createElement('button');previous.type='button';previous.textContent='Предыдущая черта';
  const next=document.createElement('button');next.type='button';next.textContent='Следующая черта';
  const all=document.createElement('button');all.type='button';all.textContent='Показать весь знак';
  const disclaimer=document.createElement('p');disclaimer.textContent=data.directions ? 'Порядок и направление черт приведены ниже. Автоматической проверки рукописи нет.' : 'Это визуальный эталон, а не проверка рукописи. Текстовых описаний направления черт для этого знака пока нет.';
  const directions=document.createElement('ol');
  for(const description of data.directions ?? []) {const item=document.createElement('li');item.textContent=description;directions.append(item);}
  const credits=document.createElement('p');credits.append(document.createTextNode('© Ulrich Apel / KanjiVG. Черты извлечены из исходного SVG (адаптация). '));
  const source=document.createElement('a');source.href=data.source;source.target='_blank';source.rel='noopener noreferrer';source.textContent='Исходный SVG';
  const license=document.createElement('a');license.href=data.licenseUrl;license.target='_blank';license.rel='noopener noreferrer';license.textContent=data.license;
  credits.append(source,document.createTextNode(' · '),license);
  let count=0;
  function draw() {
    svg.replaceChildren();
    for(const d of data.paths.slice(0,count)) {
      const path=document.createElementNS(ns,'path');path.setAttribute('d',d);path.setAttribute('fill','none');path.setAttribute('stroke','currentColor');path.setAttribute('stroke-width','3');path.setAttribute('stroke-linecap','round');path.setAttribute('stroke-linejoin','round');svg.append(path);
    }
    status.textContent=`Показано черт: ${count} из ${data.paths.length}.`;
    svg.setAttribute('aria-label',`Иероглиф ${data.kanji}: показано черт ${count} из ${data.paths.length}.`);
    previous.disabled=count===0;next.disabled=count===data.paths.length;
  }
  previous.addEventListener('click',()=>{count=strokePosition(count,-1,data.paths.length);draw();});
  next.addEventListener('click',()=>{count=strokePosition(count,1,data.paths.length);draw();});
  all.addEventListener('click',()=>{count=data.paths.length;draw();});
  section.append(heading,svg,status,previous,document.createTextNode(' '),next,document.createTextNode(' '),all,disclaimer,directions,credits);draw();return section;
}
function mount() {
  const content=document.querySelector('#kanji-content'),status=document.querySelector('#kanji-status');
  if(!content || !status)return;
  const el=(tag,text)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;return node;};
  const key='nihongo-kanji-pending-v1';let lesson,state,wordId,pending=null,drawing=null,mode='reading',pendingIssue=false;
  window.addEventListener('pagehide',()=>{drawing?.dispose();drawing=null;});
  window.addEventListener('pageshow',event=>{if(event.persisted && lesson && state)render();});
  let pendingRaw=null;try {pendingRaw=localStorage.getItem(key);const value=JSON.parse(pendingRaw||'null');if(value && typeof value.clientId==='string' && typeof value.wordId==='string' && typeof value.answer==='string')pending=value;} catch {}
  const save=async value=>{pendingRaw=await writePending(localStorage,'kanji',pendingRaw,value);pending=value;};
  function showPendingIssue(){
    content.replaceChildren();const message=el('p','Ожидающий ответ конфликтует с историей или больше недоступен в текущем задании. До удаления попробуйте сохранить общий файл браузера в настройках.');
    const remove=el('button','Убрать ожидающий ответ');remove.type='button';remove.addEventListener('click',async()=>{
      if(!window.confirm('Убрать ожидающий ответ с этого устройства? Он больше не будет доступен для повтора.'))return;
      remove.disabled=true;try{await save(null);pendingIssue=false;wordId=lesson.questions[0].wordId;render();}catch{remove.disabled=false;status.textContent='Ответ изменился в другой вкладке или хранилище недоступно. Обновите страницу.';}
    });content.append(message,remove);status.textContent='Ожидающий ответ сохранён; требуется решение пользователя.';
  }

  function render(){
    drawing?.dispose();drawing=null;
    if(pendingIssue){showPendingIssue();return;}
    content.replaceChildren();
    const modeGroup=el('div');modeGroup.setAttribute('role','group');modeGroup.setAttribute('aria-label','Режим тренировки');
    for(const [id,title] of [['reading','Чтение'],['memory','Письмо по памяти']]) {
      const button=el('button',title);button.type='button';button.disabled=!!pending;button.setAttribute('aria-pressed',String(mode===id));
      button.addEventListener('click',()=>{mode=id;render();});modeGroup.append(button,document.createTextNode(' '));
    }
    content.append(modeGroup,el('p',mode==='reading'?lesson.description:'Выберите значение и чтение, затем напишите знак по памяти.'),el('p',lesson.sources));
    const selectorLabel=el('label','Слово '),selector=el('select');
    for(const question of lesson.questions){const option=el('option',mode==='memory'?`${question.meaning} — ${question.reading}`:`${question.word} — ${question.meaning}`);option.value=question.wordId;option.selected=question.wordId===wordId;selector.append(option);}
    selector.disabled=!!pending;selectorLabel.append(selector);content.append(selectorLabel);
    selector.addEventListener('change',()=>{wordId=selector.value;render();});
    const index=lesson.questions.findIndex(question=>question.wordId===wordId),question=lesson.questions[index];
    if(!question)throw new Error('Invalid selected word');
    if(mode==='memory') {
      drawing=createDrawingPanel(question.wordId,question.word);if(drawing)content.append(drawing.section);
      status.textContent='Эталон скрыт до запроса. Рисунок не проверяется автоматически.';
      return;
    }
    const field=el('fieldset');field.append(el('legend',`Как читается слово ${question.word} в значении «${question.meaning}»?`));
    for(const choice of choicesFor(question,index)){const button=el('button',choice);button.type='button';button.disabled=!!pending && pending.answer!==choice;button.addEventListener('click',()=>submit(choice));field.append(button,document.createTextNode(' '));}content.append(field);
    const strokes=strokePanel(question.wordId,question.word);
    if(strokes) {const reference=el('details');reference.append(el('summary','Открыть пошаговый эталон'),strokes);content.append(reference);}
    const last=state.attempts.findLast(item=>item.wordId===wordId);if(last)content.append(el('p',last.feedback));
    const history=el('details');history.append(el('summary',`История ответов: ${state.attempts.length}`));const list=el('ol');
    for(const item of state.attempts.slice(-20).reverse())list.append(el('li',item.feedback));history.append(list);content.append(history);
    status.textContent=pending?(pending.held?'Восстановленный ответ ждёт ручной отправки. Нажмите тот же ответ, чтобы повторить её.':'Предыдущая отправка не подтверждена. Нажмите тот же ответ, чтобы повторить её.'):'Выберите чтение слова.';
  }
  async function load(){
    status.textContent='Загружаем задания…';
    try{const response=await fetch('/api/v1/kanji');if(!response.ok)throw new Error();({lesson,state}=await response.json());
      if(!Array.isArray(lesson.questions)||!lesson.questions.length||!Array.isArray(state.attempts))throw new Error();
      if(pending){const confirmation=pendingHistoryStatus('kanji',pending,state.attempts);if(confirmation==='confirmed')await save(null);else if(confirmation==='conflict')pendingIssue=true;}
      if(pending && !lesson.questions.some(item=>item.wordId===pending.wordId && item.options.includes(pending.answer)))pendingIssue=true;
      const requested=new URLSearchParams(location.search).get('word');wordId=pending?.wordId ?? (lesson.questions.some(item=>item.wordId===requested)?requested:lesson.questions[0].wordId);render();
    }catch{status.textContent='Тренажёр недоступен. Проверьте локальный сервер.';}
  }
  async function submit(answer){
    const attempt=pending ?? {clientId:crypto.randomUUID(),wordId,answer};try{await save(attempt);}catch{status.textContent='Ответ изменился в другой вкладке или хранилище недоступно. Обновите страницу.';return;}
    content.querySelectorAll('button,select').forEach(node=>node.disabled=true);status.textContent='Сохраняем ответ…';
    try{const response=await fetch('/api/v1/kanji/attempt',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(Object.fromEntries(Object.entries(attempt).filter(([key])=>key!=='held')))});
      if(response.status===409){pendingIssue=true;render();return;}
      if(!response.ok)throw new Error();const result=await response.json();state=result.state;await save(null);render();
    }catch{render();}
  }
  load();
}
if(typeof document!=='undefined')mount();
