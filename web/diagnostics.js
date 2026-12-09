const section = document.querySelector('#diagnostic');
const make = (tag, text) => {const node = document.createElement(tag); if (text !== undefined) node.textContent = text; return node;};
const status = section.querySelector('[data-diagnostic-status]');
const form = section.querySelector('form');
const history = section.querySelector('[data-diagnostic-history]');
let definition, retry, loadSequence=0;
const label=make('label','Выберите проверку');label.htmlFor='diagnostic-set';
const selector=document.createElement('select');selector.id='diagnostic-set';
for(const [id,title] of [['starter-skills','Начальные пять навыков'],['minna-7-9-skills','Дополнительно: темы Minna 7–9'],['minna-11-12-skills','Дополнительно: темы Minna 11–12'],['minna-1-6-10-skills','Дополнительно: темы Minna 1–6 и 10'],['starter-transfer-writing','Самостоятельные письменные ответы'],['starter-reading-comprehension','Понимание коротких текстов']]) {const option=make('option',title);option.value=id;selector.append(option);}
form.before(label,selector);
const selectedSet=new URLSearchParams(location.search).get('set');
if (['starter-skills','minna-7-9-skills','minna-11-12-skills','minna-1-6-10-skills','starter-transfer-writing','starter-reading-comprehension'].includes(selectedSet)) selector.value=selectedSet;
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
      for(const passage of result.translations)details.append(make('p',`${passage.title}: ${passage.translation}`));
      article.append(details);
    }
    const weak = result.results.find(item => item.lessonId === result.recommendedLessonId);
    if (weak && /^[a-z0-9-]+$/.test(weak.lessonId)) {
      const paragraph=make('p',`Рекомендуем повторить: ${weak.skill}. `);const link=make('a','Открыть урок');link.href=`/course?lesson=${encodeURIComponent(weak.lessonId)}`;paragraph.append(link);article.append(paragraph);
    } else article.append(make('p',weak ? `Рекомендуем повторить: ${weak.skill}.` : result.disputedCount ? 'Есть ответы, которым нужна проверка; вывод об их правильности не сделан.' : 'Все ответы верны в пределах этой небольшой проверки.'));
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
  try {
    const response = await fetch(`/api/v1/diagnostic?set=${encodeURIComponent(selector.value)}`); if (!response.ok) throw new Error();
    const loaded=await response.json();if(sequence!==loadSequence)return;definition=loaded;
    section.querySelector('[data-diagnostic-coverage]').textContent = definition.coverage;
    form.replaceChildren();
    let previousPassage=null;
    for (const item of definition.items) {
      if(item.passageId && item.passageId!==previousPassage) {
        const passage=definition.passages?.find(value=>value.id===item.passageId);
        if(!passage) throw new Error('Missing passage');
        form.append(make('h3',passage.title),make('p',`Цель: ${passage.goal}`));
        const text=make('p',passage.text);text.lang='ja';form.append(text);previousPassage=item.passageId;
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
    const button = make('button','Проверить ответы'); button.type = 'submit'; form.append(button);
    await loadHistory(definition.id,sequence); if(sequence===loadSequence)status.textContent = '';
  } catch { if(sequence===loadSequence)status.textContent = 'Не удалось загрузить диагностику. Проверьте локальный сервер.'; }
}
form.addEventListener('submit',async event => {
  event.preventDefault();
  const values = new FormData(form);
  const answers = definition.items.map(item => ({itemId:item.id,answer:values.get(item.id)}));
  if (answers.some(item => typeof item.answer !== 'string')) return;
  const payload = JSON.stringify(answers);
  if (!retry || retry.payload !== payload) retry = {payload,clientId:crypto.randomUUID()};
  const button = form.querySelector('button'); button.disabled = true; selector.disabled=true; status.textContent = 'Сохраняем результат…';
  try {
    const response = await fetch('/api/v1/diagnostic/submit',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({clientId:retry.clientId,diagnosticId:definition.id,answers})});
    if (!response.ok) throw new Error();
    retry = null;
    await loadHistory(); status.textContent = 'Результат сохранён. История и рекомендации ниже.';
    history.tabIndex = -1; history.focus();
  } catch { status.textContent = 'Результат не подтверждён. Повторите отправку, когда сервер будет доступен.'; }
  finally {button.disabled = false; selector.disabled=false;}
});
start();
