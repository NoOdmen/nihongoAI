const section = document.querySelector('#diagnostic');
const make = (tag, text) => {const node = document.createElement(tag); if (text !== undefined) node.textContent = text; return node;};
const status = section.querySelector('[data-diagnostic-status]');
const form = section.querySelector('form');
const history = section.querySelector('[data-diagnostic-history]');
let definition, retry, loadSequence=0;
const label=make('label','Выберите проверку');label.htmlFor='diagnostic-set';
const selector=document.createElement('select');selector.id='diagnostic-set';
for(const [id,title] of [['starter-skills','Начальные пять навыков'],['minna-7-9-skills','Дополнительно: темы Minna 7–9'],['minna-11-12-skills','Дополнительно: темы Minna 11–12'],['minna-1-6-10-skills','Дополнительно: темы Minna 1–6 и 10'],['starter-transfer-writing','Самостоятельные письменные ответы'],['starter-reading-comprehension','Понимание коротких текстов'],['starter-listening-comprehension','Понимание коротких аудиофрагментов'],['starter-listening-details','Аудирование: две новые реплики'],['intro-curriculum-checkpoint','Контрольный срез начальных тем курса'],['independent-long-reading','Понимание связного текста'],['starter-listening-order-dialogue','Аудирование: учебный диалог'],['foundations-context-checkpoint','Учебный срез: место, количество и сравнение']]) {const option=make('option',title);option.value=id;selector.append(option);}
form.before(label,selector);
const selectedSet=new URLSearchParams(location.search).get('set');
if (['starter-skills','minna-7-9-skills','minna-11-12-skills','minna-1-6-10-skills','starter-transfer-writing','starter-reading-comprehension','starter-listening-comprehension','starter-listening-details','intro-curriculum-checkpoint','independent-long-reading','starter-listening-order-dialogue','foundations-context-checkpoint'].includes(selectedSet)) selector.value=selectedSet;
selector.addEventListener('change',()=>{retry=null;window.history.replaceState(null,'',selector.value==='starter-skills'?'/diagnostics':`/diagnostics?set=${encodeURIComponent(selector.value)}`);start();});

function renderHistory(entries) {
  history.replaceChildren();
  if (!entries.length) {history.append(make('p','Проверок пока нет.')); return;}
  for (const result of entries) {
    const article = make('article');
    const score=result.gradedCount===undefined ? `${result.correctCount} из ${result.totalCount}` : result.gradedCount ? `${result.correctCount} из ${result.gradedCount} оценённых; нужна проверка: ${result.disputedCount}` : `Оценённых ответов нет; нужна проверка: ${result.disputedCount}`;
    article.append(make('h4',`${new Date(result.createdAt).toLocaleString('ru-RU')} — ${score}`));
    article.append(make('p',result.coverage));
    const list = make('ul');
    for (const item of result.results) list.append(make('li',`${item.skill}: ${item.correct === null ? 'нужна проверка' : item.correct ? 'верно' : 'ошибка'}. ${item.feedback}`));
    article.append(list);
    if(Array.isArray(result.translations)) {
      const details=make('details');details.append(make('summary','Показать переводы текстов'));
      for(const passage of result.translations){details.append(make('p',`${passage.title}: ${passage.translation}`));if(passage.analysis)details.append(make('p',`Разбор: ${passage.analysis}`));}
      article.append(details);
    }
    const weak = result.results.find(item => item.correct === false && item.lessonId === result.recommendedLessonId);
    if (weak && /^[a-z0-9-]+$/.test(weak.lessonId)) {
      const paragraph=make('p',`Рекомендуем повторить: ${weak.skill}. `);const link=make('a','Открыть урок');link.href=`/course?lesson=${encodeURIComponent(weak.lessonId)}`;paragraph.append(link);article.append(paragraph);
    } else article.append(make('p',weak ? `Рекомендуем повторить: ${weak.skill}.` : result.disputedCount ? 'Есть ответы, которым нужна проверка; вывод об их правильности не сделан.' : result.results.some(item=>item.correct===false) ? 'Разберите отмеченные ошибки в этой проверке.' : 'Все ответы верны в пределах этой небольшой проверки.'));
    history.append(article);
  }
}
async function loadHistory(id=definition.id, sequence=loadSequence) {
  const response = await fetch(`/api/v1/diagnostic/history?set=${encodeURIComponent(id)}`);
  if (!response.ok) throw new Error();
  const entries=await response.json();if(sequence===loadSequence)renderHistory(entries);
}
async function start() {
  const sequence=++loadSequence;form.replaceChildren();history.replaceChildren();status.textContent='Загрузка проверки…';
  const checkpoint=['intro-curriculum-checkpoint','independent-long-reading','starter-listening-order-dialogue','foundations-context-checkpoint'].includes(selector.value);
  section.querySelector('.diagnostic-map').hidden=checkpoint;history.parentElement.hidden=checkpoint;
  try {
    const response = await fetch(`/api/v1/diagnostic?set=${encodeURIComponent(selector.value)}`); if (!response.ok) throw new Error();
    const loaded=await response.json();if(sequence!==loadSequence)return;definition=loaded;
    section.querySelector('[data-diagnostic-coverage]').textContent = definition.coverage;
    form.replaceChildren();
    if(checkpoint){
      form.append(make('p','История результатов и карта тем скрыты до отправки. Ответьте самостоятельно; перевод и рекомендации появятся после проверки.'));
      const historyButton=make('button','Прервать попытку и открыть историю');historyButton.type='button';
      historyButton.addEventListener('click',async()=>{form.replaceChildren();history.parentElement.hidden=false;status.textContent='Загрузка истории…';try{await loadHistory(definition.id,sequence);status.textContent='Попытка прервана без сохранения.';}catch{status.textContent='Не удалось загрузить историю.';}});
      form.append(historyButton);
    }
    if(['starter-listening-comprehension','starter-listening-details','starter-listening-order-dialogue'].includes(definition.id)){const credit=make('p',definition.id==='starter-listening-order-dialogue'?'© The Japan Foundation Japanese-Language Institute, Urawa. IRODORI Starter, урок 6, ❶; только для личного изучения. ':'© The Japan Foundation Japanese-Language Institute, Urawa. IRODORI Starter, урок 3, ❷; для личного изучения. ');const link=make('a','Источник аудио и рабочих листов');link.href='https://www.irodori.jpf.go.jp/en/resources.html';link.rel='noopener noreferrer';credit.append(link);form.append(credit);}
    let previousPassage=null;const heard=new Set(), audioClips=new Map();let audioFailed=false;let submitButton;
    const audioKey=audio=>JSON.stringify([audio.id,audio.start,audio.end]);
    const updateSubmit=()=>{if(submitButton)submitButton.disabled=audioFailed || definition.items.some(item=>item.audio && !heard.has(audioKey(item.audio)));};
    for (const item of definition.items) {
      if(item.passageId && item.passageId!==previousPassage) {
        const passage=definition.passages?.find(value=>value.id===item.passageId);
        if(!passage) throw new Error('Missing passage');
        form.append(make('h3',passage.title),make('p',`Цель: ${passage.goal}`));
        const text=make('p',passage.text);text.lang='ja';form.append(text);previousPassage=item.passageId;
      }
      if(item.audio) {
        const key=audioKey(item.audio);
        if(audioClips.has(key)) form.append(make('p',`Вопрос относится к реплике ${audioClips.get(key)}.`));
        else {
          const number=audioClips.size+1;audioClips.set(key,number);
          const audio=document.createElement('audio');audio.preload='metadata';audio.src=`/api/v1/audio/${item.audio.id}`;audio.setAttribute('aria-label',`Аудиореплика ${number}`);
          const play=make('button',`Прослушать реплику ${number}`);play.type='button';const audioStatus=make('p','Прослушайте фрагмент перед ответом.');audioStatus.setAttribute('role','status');let playing=false;
          audio.addEventListener('error',()=>{audioFailed=true;playing=false;play.disabled=true;heard.delete(key);audioStatus.textContent='Не удалось загрузить локальную запись. Сдача недоступна.';updateSubmit();});
          if(definition.id==='starter-listening-order-dialogue') {
            let starting=false;
            const interrupted=()=>{starting=false;playing=false;heard.delete(key);audio.pause();audioStatus.textContent='Прослушивание прервано. Воспроизведите фрагмент заново без перемотки.';updateSubmit();};
            audio.addEventListener('seeking',()=>{if(playing || (starting && Math.abs(audio.currentTime-item.audio.start)>0.15))interrupted();});
            audio.addEventListener('ratechange',()=>{if((playing || starting) && audio.playbackRate!==1)interrupted();});
            audio.addEventListener('pause',()=>{if(playing)interrupted();});
            audio.addEventListener('seeked',()=>{if(!starting)return; if(Math.abs(audio.currentTime-item.audio.start)>0.15 || audio.playbackRate!==1){interrupted();return;}starting=false;playing=true;try{const promise=audio.play();if(promise && typeof promise.catch==='function')promise.catch(interrupted);}catch{interrupted();}});
            audio.addEventListener('timeupdate',()=>{if(!playing || audio.currentTime<item.audio.end)return;let complete=false;for(let i=0;i<audio.played.length;i++)if(audio.played.start(i)<=item.audio.start+0.15 && audio.played.end(i)>=item.audio.end-0.15)complete=true;playing=false;audio.pause();if(complete){heard.add(key);audioStatus.textContent='Фрагмент воспроизведён полностью.';}else{heard.delete(key);audioStatus.textContent='Фрагмент воспроизведён не полностью. Начните заново.';}updateSubmit();});
            play.addEventListener('click',()=>{playing=false;starting=true;heard.delete(key);audio.pause();audio.playbackRate=1;audio.currentTime=item.audio.start;audioStatus.textContent='Воспроизводим фрагмент с начала.';updateSubmit();});
          } else {
            audio.addEventListener('timeupdate',()=>{if(playing && audio.currentTime>=item.audio.end){audio.pause();playing=false;heard.add(key);audioStatus.textContent='Фрагмент воспроизведён.';updateSubmit();}});
            play.addEventListener('click',()=>{playing=true;audio.currentTime=item.audio.start;try{const promise=audio.play();if(promise && typeof promise.catch==='function')promise.catch(()=>{playing=false;audioStatus.textContent='Не удалось воспроизвести фрагмент. Попробуйте ещё раз.';});}catch{playing=false;audioStatus.textContent='Не удалось воспроизвести фрагмент. Попробуйте ещё раз.';}});
          }
          form.append(play,audio,audioStatus);
        }
      }
      const field = make('fieldset'); field.append(make('legend',item.prompt));
      if(item.type==='input') {
        const label=make('label','Ваш ответ по-японски');const input=document.createElement('input');
        input.type='text';input.name=item.id;input.required=true;input.maxLength=500;input.autocomplete='off';label.append(input);field.append(label);
      } else item.options.forEach((value,index) => {
        const label = make('label'); const input = document.createElement('input');
        input.type = 'radio'; input.name = item.id; input.value = value; input.required = index === 0;
        label.append(input,document.createTextNode(` ${value}`)); field.append(label);
      });
      form.append(field);
    }
    const button = make('button','Проверить ответы'); button.type = 'submit'; submitButton=button;form.append(button);updateSubmit();
    if(!checkpoint)await loadHistory(definition.id,sequence); if(sequence===loadSequence)status.textContent = '';
  } catch { if(sequence===loadSequence)status.textContent = 'Не удалось загрузить диагностику. Проверьте локальный сервер.'; }
}
form.addEventListener('submit',async event => {
  event.preventDefault();
  const values = new FormData(form);
  const answers = definition.items.map(item => ({itemId:item.id,answer:values.get(item.id)}));
  if (answers.some(item => typeof item.answer !== 'string')) return;
  const payload = JSON.stringify(answers);
  if (!retry || retry.payload !== payload) retry = {payload,clientId:crypto.randomUUID()};
  const button = form.querySelector('button[type=submit]');if(button.disabled)return; button.disabled = true; selector.disabled=true; status.textContent = 'Сохраняем результат…';
  try {
    const response = await fetch('/api/v1/diagnostic/submit',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({clientId:retry.clientId,diagnosticId:definition.id,answers})});
    if (response.status===503 && ['starter-listening-comprehension','starter-listening-details','starter-listening-order-dialogue'].includes(definition.id)) {status.textContent='Локальная запись недоступна. Сдача невозможна до восстановления файла.';return;}
    if (!response.ok) throw new Error();
    retry = null;
    history.parentElement.hidden=false;
    await loadHistory(); status.textContent = 'Результат сохранён. История и рекомендации ниже.';
    history.tabIndex = -1; history.focus();
  } catch { status.textContent = 'Результат не подтверждён. Повторите отправку, когда сервер будет доступен.'; }
  finally {button.disabled = false; selector.disabled=false;}
});
start();
