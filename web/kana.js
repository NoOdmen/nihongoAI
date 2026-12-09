// A small first lesson: the two scripts share the same basic readings.
export function compareKana(drills, group='basic') {
  const h=drills.find(item=>item.id==='hiragana'); const hira=group==='basic'?h?.table:h?.groups?.[group];
  const k=drills.find(item=>item.id==='katakana'); const kata=group==='basic'?k?.table:k?.groups?.[group];
  if(!Array.isArray(hira) || !Array.isArray(kata) || hira.length!==(group==='basic'?46:group==='voiced'?25:group==='yoon'?33:0) || kata.length!==hira.length || hira.some((row,index)=>row.reading!==kata[index]?.reading)) throw new Error('Invalid kana table');
  return hira.map((row,index)=>({hiragana:row.character,katakana:kata[index].character,reading:row.reading}));
}
function mount() {
  const content=document.querySelector('#kana-content'),status=document.querySelector('#kana-status');
  if(!content || !status) return;
  const el=(tag,text)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;return node;};
  let lesson,state,script='hiragana',group='basic',character='あ',pending=null;
  const key='nihongo-kana-pending-v1';
  try {pending=JSON.parse(localStorage.getItem(key)||'null');} catch {}
  const save=value=>{pending=value;try{if(value)localStorage.setItem(key,JSON.stringify(value));else localStorage.removeItem(key);}catch{}};
  function render() {
    content.replaceChildren();
    const description=el('p',lesson.description);content.append(description);
    const groupLabel=el('label','Раздел '),groupSelect=el('select');
    for(const [id,title] of [['basic','Основные знаки'],['voiced','Озвончённые и полузвонкие'],['yoon','Сочетания с малыми ゃ・ゅ・ょ']]) {const option=el('option',title);option.value=id;option.selected=id===group;groupSelect.append(option);}
    groupSelect.disabled=!!pending;groupLabel.append(groupSelect);content.append(groupLabel);
    groupSelect.addEventListener('change',()=>{group=groupSelect.value;const d=lesson.drills.find(x=>x.id===script);character=(group==='basic'?d.table:d.groups[group])[0].character;render();});
    const table=el('table');const caption=el('caption','Сравнение знаков и чтений');table.append(caption);
    const head=el('tr');for(const text of ['Чтение (латиница)','Хирагана','Катакана']) {const th=el('th',text);th.scope='col';head.append(th);}const thead=el('thead');thead.append(head);table.append(thead);
    const tbody=el('tbody');for(const row of compareKana(lesson.drills,group)) {const tr=el('tr');for(const value of [row.reading,row.hiragana,row.katakana])tr.append(el('td',value));tbody.append(tr);}table.append(tbody);content.append(table);
    const scriptLabel=el('label','Письменность '),scriptSelect=el('select');
    for(const drill of lesson.drills){const option=el('option',drill.title);option.value=drill.id;option.selected=drill.id===script;scriptSelect.append(option);}
    scriptSelect.disabled=!!pending;scriptLabel.append(scriptSelect);content.append(scriptLabel);
    const drill=lesson.drills.find(d=>d.id===script);if(!drill)throw new Error('Invalid kana script');
    const rows=group==='basic'?drill.table:drill.groups[group];
    const charLabel=el('label',' Знак '),charSelect=el('select');
    for(const row of rows){const option=el('option',row.character);option.value=row.character;option.selected=row.character===character;charSelect.append(option);}
    charSelect.disabled=!!pending;charLabel.append(charSelect);content.append(charLabel);
    scriptSelect.addEventListener('change',()=>{script=scriptSelect.value;const d=lesson.drills.find(x=>x.id===script);character=(group==='basic'?d.table:d.groups[group])[0].character;render();});
    charSelect.addEventListener('change',()=>{character=charSelect.value;render();});
    const field=el('fieldset');field.append(el('legend',`Как читается ${character}?`));
    const position=rows.findIndex(row=>row.character===character);
    const options=[...new Set(Array.from({length:rows.length},(_,i)=>rows[(position+i-2+rows.length)%rows.length].reading))].slice(0,5);
    for(const reading of options){const button=el('button',reading);button.type='button';button.disabled=!!pending && pending.answer!==reading;button.addEventListener('click',()=>submit(reading));field.append(button,document.createTextNode(' '));}content.append(field);
    const last=state.attempts.findLast(item=>item.script===script && item.character===character);
    if(last)content.append(el('p',last.feedback));
    const history=el('details');history.append(el('summary',`История ответов: ${state.attempts.length}`));const list=el('ol');
    for(const item of state.attempts.slice(-20).reverse())list.append(el('li',`${item.character}: ${item.answer} — ${item.feedback}`));history.append(list);content.append(history);
    status.textContent=pending?'Предыдущая отправка не подтверждена. Нажмите тот же ответ, чтобы повторить её.':'Выберите чтение знака.';
  }
  async function load(){
    status.textContent='Загружаем кана…';
    try {const response=await fetch('/api/v1/kana');if(!response.ok)throw new Error();({lesson,state}=await response.json());compareKana(lesson.drills);
      if(pending && state.attempts.some(item=>item.clientId===pending.clientId))save(null);
      if(pending){script=pending.script;character=pending.character;const d=lesson.drills.find(x=>x.id===script);group=['basic','voiced','yoon'].find(g=>(g==='basic'?d?.table:d?.groups?.[g])?.some(x=>x.character===character))||'basic';}render();
    } catch {status.textContent='Тренажёр недоступен. Проверьте локальный сервер.';}
  }
  async function submit(answer){
    const attempt=pending ?? {clientId:crypto.randomUUID(),script,character,answer};save(attempt);
    content.querySelectorAll('button,select').forEach(node=>node.disabled=true);status.textContent='Сохраняем ответ…';
    try{const response=await fetch('/api/v1/kana/attempt',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(attempt)});
      if(response.status===409){save(null);status.textContent='Идентификатор ответа уже занят. Обновите страницу.';return;}
      if(!response.ok)throw new Error();const result=await response.json();state=result.state;save(null);render();
    }catch{render();}
  }
  load();
}
if(typeof document!=='undefined')mount();
