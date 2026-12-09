const section = document.querySelector('#reading');
const status = section.querySelector('[data-reading-status]');
const toggle = section.querySelector('[data-reading-ruby]');
const translationToggle = section.querySelector('[data-reading-translation]');
const selector = section.querySelector('#reading-select');
const text = section.querySelector('[data-reading-text]');
const glossary = section.querySelector('[data-reading-glossary]');
const wordDetail = section.querySelector('[data-reading-word-detail]');
const questions = section.querySelector('[data-reading-questions]');
const history = section.querySelector('[data-reading-history]');
const make = (tag,value) => {const node = document.createElement(tag); if (value !== undefined) node.textContent = value; return node;};
let reading, state, selectedId='starter-two-books', sequence=0;
const retries = new Map();

function renderText() {
  text.replaceChildren(); wordDetail.replaceChildren();
  for (const line of reading.passage) {
    const paragraph = make('p');paragraph.lang='ja';
    for (const segment of line.segments) {
      let content;
      if (!segment.reading || !toggle.checked) content=document.createTextNode(segment.text);
      else {content = make('ruby',segment.text); content.append(make('rt',segment.reading));}
      if (segment.dictionary) {
        const word=segment.dictionary, button=make('button'); button.type='button'; button.className='reading-word'; button.setAttribute('aria-label',`${word.japanese}: показать значение`); button.append(content);
        button.addEventListener('click',()=>{const description=make('span',`${word.japanese}（${word.reading}）— ${word.meaning}. `), link=make('a','Найти в словаре');link.href=`/dictionary?q=${encodeURIComponent(word.japanese)}`;wordDetail.replaceChildren(description,link);});
        paragraph.append(button);
      } else paragraph.append(content);
    }
    text.append(paragraph);if(translationToggle.checked)text.append(make('p',line.translation));
    if(line.breakdown) {
      const details=make('details'), summary=make('summary','Разобрать предложение'), explanation=make('p',line.breakdown.note);
      details.append(summary,explanation);
      if(line.breakdown.lessonId) {const link=make('a','Открыть связанный урок');link.href=`/course?lesson=${encodeURIComponent(line.breakdown.lessonId)}`;details.append(link);}
      text.append(details);
    }
  }
}
function renderState() {
  questions.replaceChildren(); history.replaceChildren();
  for (const question of reading.questions) {
    const form = make('form'); const field = make('fieldset'); field.append(make('legend',question.prompt));
    const last = state.attempts.findLast(item => item.questionId === question.id);
    if (question.type === 'text') {
      const label=make('label','Ответ по-японски: '), input=make('input'); input.type='text'; input.name='answer'; input.required=true; input.maxLength=200; input.lang='ja'; input.value=last?.answer ?? ''; label.append(input); field.append(label);
    } else question.options.forEach((value,index) => {
      const label = make('label'); const input = document.createElement('input');
      input.type='radio'; input.name='answer'; input.value=value; input.required=index===0; input.checked=last?.answer===value;
      label.append(input,document.createTextNode(` ${value}`)); field.append(label);
    });
    const button = make('button','Проверить'); button.type='submit';
    const feedback = make('p',last ? `${last.verdict === 'correct' ? 'Верно' : last.verdict === 'disputed' ? 'Нужна самостоятельная проверка' : 'Ошибка'}. ${last.feedback}` : ''); feedback.setAttribute('role','status');
    form.append(field,button,feedback);
    form.addEventListener('submit',async event => {
      event.preventDefault(); const answer = new FormData(form).get('answer'); if (typeof answer !== 'string') return;
      const previous = retries.get(question.id);
      const clientId = previous?.answer === answer ? previous.clientId : crypto.randomUUID(); retries.set(question.id,{answer,clientId});
      button.disabled=true; feedback.textContent='Сохраняем ответ…';
      try {
        const requestId=reading.id;
        const response = await fetch('/api/v1/reading/attempt',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({clientId,questionId:question.id,answer,readingId:requestId})});
        if (!response.ok) throw new Error(); const data = await response.json(); retries.delete(question.id); if(selectedId!==requestId)return; if(data.state.attempts.length<state.attempts.length)return; state=data.state; renderState();
        const target = questions.querySelector(`[data-question="${question.id}"] [role="status"]`); if (target) {target.tabIndex=-1; target.focus();}
      } catch {feedback.textContent='Ответ не подтверждён. Проверьте сервер и повторите отправку.';}
      finally {button.disabled=false;}
    });
    form.dataset.question=question.id; questions.append(form);
  }
  if (!state.attempts.length) history.append(make('p','Ответов пока нет.'));
  else {const list = make('ol'); for (const item of state.attempts) {const question=reading.questions.find(q => q.id===item.questionId); list.append(make('li',`${question?.prompt ?? item.questionId} — ${item.answer}: ${item.verdict === 'correct' ? 'верно' : item.verdict === 'disputed' ? 'нужна самостоятельная проверка' : 'ошибка'}. ${item.feedback}`));} history.append(list);}
}
toggle.addEventListener('change',() => {if (reading) renderText();});
translationToggle.addEventListener('change',() => {if (reading) renderText();});
selector.addEventListener('change',()=>{selectedId=selector.value;const url=new URL(location.href);url.searchParams.delete('readingId');url.searchParams.delete('questionId');if(selectedId==='starter-two-books')url.searchParams.delete('text');else url.searchParams.set('text',selectedId);url.searchParams.delete('question');historyReplace(url);load();});
function historyReplace(url) {window.history.replaceState(null,'',url.pathname+url.search+url.hash);}
async function load() {
  const current=++sequence, id=selectedId;
  try {
    const response = await fetch(`/api/v1/reading?readingId=${encodeURIComponent(id)}`); if (!response.ok) throw new Error();
    const data = await response.json(); if(current!==sequence)return; reading=data.reading; state=data.state; renderText(); renderState();
    const list=make('ul'); for (const item of reading.glossary) {const li=make('li',`${item.japanese}（${item.reading}）— ${item.meaning} `);if(item.id){const link=make('a','Найти в словаре');link.href=`/dictionary?q=${encodeURIComponent(item.japanese)}`;li.append(link);}list.append(li);} glossary.replaceChildren(list);
    status.textContent=reading.coverage;
    const params=new URL(location.href).searchParams;const targetId=params.get('question') ?? params.get('questionId');const target=[...questions.querySelectorAll('form')].find(item=>item.dataset.question===targetId);if(target){target.tabIndex=-1;target.focus();}
  } catch {if(current===sequence)status.textContent='Не удалось загрузить текст. Проверьте локальный сервер.';}
}
async function start() {
  try {const response=await fetch('/api/v1/reading/list');if(!response.ok)throw new Error();const data=await response.json();for(const item of data.readings){const option=make('option',item.title);option.value=item.id;selector.append(option);}const params=new URL(location.href).searchParams;const requested=params.get('text') ?? params.get('readingId');if(requested && data.readings.some(item=>item.id===requested))selectedId=requested;selector.value=selectedId;await load();}
  catch {status.textContent='Не удалось загрузить список текстов. Проверьте локальный сервер.';}
}
start();

// Match complete Japanese word segments to unambiguous dictionary forms only.
const immersionInput=section.querySelector('[data-immersion-input]');
const immersionOutput=section.querySelector('[data-immersion-output]');
const immersionStatus=section.querySelector('[data-immersion-status]');
const immersionDetail=section.querySelector('[data-immersion-detail]');
const immersionFile=section.querySelector('[data-immersion-file]');
let immersionSequence=0, subtitleCues=null;
// Deliberately limited to ordinary text cues; unsupported blocks are rejected.
function parseSubtitles(raw,extension) {
  const normalized=raw.replace(/^\uFEFF/u,'').replace(/\r\n?/gu,'\n');
  let body=normalized;
  if(extension==='vtt') {const header=/^WEBVTT(?:[ \t][^\n]*)?\n\n/u.exec(body);if(!header)throw new Error('header');body=body.slice(header[0].length);}
  const blocks=body.split(/\n[ \t]*\n/u).filter(block=>block.trim());
  if(!blocks.length || blocks.length>200)throw new Error('cues');
  const time=extension==='srt'?'\\d{2}:\\d{2}:\\d{2},\\d{3}':'(?:\\d{2}:)?\\d{2}:\\d{2}\\.\\d{3}';
  const pattern=new RegExp(`^(${time})[ \t]+-->[ \t]+(${time})(?:[ \t]+[^\\n]+)?$`,'u');
  const milliseconds=stamp=>{const parts=stamp.replace(',','.').split(':');const seconds=Number(parts.pop()),minutes=Number(parts.pop()),hours=parts.length?Number(parts.pop()):0;if(minutes>59||seconds>=60)return NaN;return ((hours*60+minutes)*60+seconds)*1000;};
  const cues=blocks.map(block=>{const lines=block.split('\n');let timing=lines.shift();if(!pattern.test(timing)) {if(!timing || !lines.length || (extension==='srt'&&!/^\d+$/u.test(timing)))throw new Error('id');timing=lines.shift();}const match=pattern.exec(timing);if(!match || !lines.length || !lines.join('\n').trim() || !(milliseconds(match[2])>milliseconds(match[1])))throw new Error('timing');return {start:match[1],end:match[2],text:lines.join('\n')};});
  if(cues.map(cue=>cue.text).join('\n').length>4000)throw new Error('length');
  return cues;
}
immersionFile.addEventListener('change',async()=>{
  const file=immersionFile.files?.[0],current=++immersionSequence;if(!file)return;
  try {
    const extension=/\.(srt|vtt)$/iu.exec(file.name)?.[1].toLowerCase();
    if(!extension || !file.size || file.size>131072)throw new Error('file');
    const raw=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());if(current!==immersionSequence)return;
    const cues=parseSubtitles(raw,extension);subtitleCues=cues;immersionInput.value=cues.map(cue=>cue.text).join('\n');immersionOutput.replaceChildren();immersionDetail.replaceChildren();
    immersionStatus.textContent=`Загружено реплик: ${cues.length}. Нажмите «Показать известные слова».`;
  } catch {if(current===immersionSequence)immersionStatus.textContent='Не удалось прочитать субтитры. Нужен обычный SRT или VTT в UTF-8: до 128 КиБ, 200 реплик и 4000 символов текста, с корректными временными метками. Предыдущий текст сохранён.';}
  finally {immersionFile.value='';}
});
immersionInput.addEventListener('input',()=>{subtitleCues=null;immersionSequence++;immersionOutput.replaceChildren();immersionDetail.replaceChildren();immersionStatus.textContent='Текст изменён; запустите поиск снова.';});
section.querySelector('[data-immersion-reset]').addEventListener('click',()=>{immersionSequence++;subtitleCues=null;immersionFile.value='';immersionInput.value='';immersionOutput.replaceChildren();immersionDetail.replaceChildren();immersionStatus.textContent='Текст очищен.';});
section.querySelector('[data-immersion-analyze]').addEventListener('click',async()=>{
  const value=immersionInput.value, cues=subtitleCues, current=++immersionSequence;
  immersionOutput.replaceChildren();immersionDetail.replaceChildren();
  if(!value.trim() || value.length>4000) {immersionStatus.textContent='Введите текст длиной от 1 до 4000 символов.';return;}
  immersionStatus.textContent='Загружаем словарь…';
  try {
    const response=await fetch('/api/v1/dictionary');if(!response.ok)throw new Error();
    const data=await response.json();if(current!==immersionSequence)return;
    const forms=new Map();
    for(const word of data.entries) {if(!forms.has(word.japanese))forms.set(word.japanese,[]);forms.get(word.japanese).push(word);}
    let matches=0, segmenter=null;
    try {if(typeof Intl.Segmenter==='function') segmenter=new Intl.Segmenter('ja',{granularity:'word'});} catch {}
    // Keep every original character, including sentence punctuation and line breaks.
    const units=cues ?? [{text:value}];
    for(const cue of units) {
      if(cue.start)immersionOutput.append(document.createTextNode(`[${cue.start} → ${cue.end}] `));
      const sentences=cue.text.match(/[^。！？!?\n]*(?:[。！？!?]|\n|$)/gu) ?? [];
      for(const sentence of sentences) {
      if(!sentence)continue;
      const tokens=segmenter ? Array.from(segmenter.segment(sentence),item=>item.segment) : sentence.split(/([\s、。！？!?「」『』（）()［］\[\]【】〈〉《》,.;:：；]+)/u);
      for(const token of tokens) {
        if(!token)continue;
        const candidates=forms.get(token);
        if(candidates?.length===1) {
          const word=candidates[0],button=make('button',token);button.type='button';button.className='reading-word';button.setAttribute('aria-label',`${token}: показать значение`);
          button.addEventListener('click',()=>{
            const context=sentence.trim(), description=make('span',`${word.japanese}（${word.reading}）— ${word.meaning}. Контекст: ${cue.start ? `[${cue.start} → ${cue.end}] ` : ''}${context} `),link=make('a','Найти в словаре');link.href=`/dictionary?q=${encodeURIComponent(word.japanese)}`;
            const save=make('button','Сохранить слово и это предложение в повторение');save.type='button';const message=make('span');message.setAttribute('role','status');
            if(context.length>500) {save.disabled=true;message.textContent='Предложение длиннее 500 символов; сократите его в поле и повторите поиск.';}
            save.addEventListener('click',async()=>{save.disabled=true;message.textContent='Сохраняем выбранное слово и предложение…';try {const response=await fetch('/api/v1/reading/context-card',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({wordId:word.id,context})});if(!response.ok)throw new Error();const result=await response.json();message.textContent=result.added?'Карточка сохранена.':'Такая карточка уже есть.';const review=make('a','Открыть карточку');review.href=`/reviews?card=${encodeURIComponent(result.card.id)}`;message.append(document.createTextNode(' '),review);}catch{message.textContent='Не удалось сохранить карточку. Проверьте локальный сервер.';}finally{save.disabled=false;}});
            immersionDetail.replaceChildren(description,link,document.createTextNode(' '),save,message);
          });
          immersionOutput.append(button);matches++;
        } else immersionOutput.append(document.createTextNode(token));
      }
      }
      if(cue.start)immersionOutput.append(document.createTextNode('\n'));
    }
    immersionStatus.textContent=`Найдено точных однозначных совпадений: ${matches}. Остальной текст не разобран.`;
  } catch {if(current===immersionSequence)immersionStatus.textContent='Не удалось загрузить локальный словарь. Текст остался в поле.';}
});
