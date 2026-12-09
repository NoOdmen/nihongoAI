const TRACK = '1415ddbcadb6996d232ebf025628149d8476ac6f9708c8eef564bb6703c9ebeb';
const SECOND_TRACK = '104ecd5d9fc1a7ab36033b187f2242ce4177c052dd29fd4f9fe4ddcd7bad0b09';
const SECOND_KEY = 'nihongo-listening-origin-v1';
const KEY = 'nihongo-listening-self-assessment-v1';
const CHOICE_KEY = 'nihongo-listening-situation-v1';
const choices = new Map([['introductions','Люди знакомятся и называют имена.'],['directions','Люди объясняют дорогу до станции.'],['shopping','Люди обсуждают цену покупки.']]);
const levels = new Map([
  ['clear', 'Удалось уловить'],
  ['partial', 'Уловил(а) часть'],
  ['again', 'Хочу повторить'],
]);

export const hasPracticeTrack = items => Array.isArray(items) && items.some(item => item?.id === TRACK);
export const hasSecondPracticeTrack = items => Array.isArray(items) && items.some(item => item?.id === SECOND_TRACK);
export const canReveal = value => typeof value === 'string' && value.trim().length > 0;
export function gradeSituation(value) {
  if (!choices.has(value)) throw new RangeError('Invalid listening choice');
  return value === 'introductions';
}
export function saveSituation(storage, value) {
  gradeSituation(value);
  storage.setItem(CHOICE_KEY,JSON.stringify({exerciseId:'irodori-worksheet-x-03-1',choice:value}));
}
export function readSituation(storage) {
  try {const saved=JSON.parse(storage.getItem(CHOICE_KEY)); return saved?.exerciseId === 'irodori-worksheet-x-03-1' && choices.has(saved.choice) ? saved.choice : null;}
  catch {return null;}
}

export function saveSelfAssessment(storage, value) {
  if (!levels.has(value)) throw new RangeError('Invalid self-assessment');
  storage.setItem(KEY, JSON.stringify({ exerciseId: 'irodori-worksheet-x-03-1', assessment: value }));
}

const element = (tag, text) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
};

export function showListeningUnavailable(message) {
  const host = document.querySelector('#listening-practice');
  if (!host) return;
  const status = element('p', message);
  status.setAttribute('role', 'status');
  host.replaceChildren(status);
}

export function mountListeningPractice(items) {
  const host = document.querySelector('#listening-practice');
  if (!host) return;
  if (!hasPracticeTrack(items)) {
    showListeningUnavailable('Для этого упражнения нужна локальная запись IRODORI Starter, урок 3, ❶.');
    return;
  }

  const task = element('section');
  task.append(element('h3','Понимание ситуации'),element('p','Послушайте запись ❶ выше. Что происходит в этой ситуации?'));
  const form = element('form');
  const options = element('fieldset'); options.append(element('legend','Выберите один вариант'));
  const result = element('div'); result.setAttribute('role','status');
  let savedChoice = null;
  try {savedChoice = readSituation(localStorage);} catch {}
  for (const [value,title] of choices) {
    const option = element('label'); const radio = element('input');
    radio.type='radio'; radio.name='situation'; radio.value=value; radio.required=true; radio.checked=value===savedChoice;
    option.append(radio,document.createTextNode(` ${title}`)); options.append(option);
  }
  const submit=element('button','Проверить ответ'); submit.type='submit';
  form.append(options,submit); task.append(form,result);
  function showResult(value, stored) {
    result.replaceChildren(element('p',gradeSituation(value) ? 'Верно: это знакомство.' : 'Попробуйте ещё раз: это ситуация знакомства.'));
    result.append(element('p','Краткий пересказ: собеседники знакомятся и называют свои имена. Это смысловой ориентир, не дословная расшифровка.'));
    const refs = [
      ['Официальная страница аудио','https://www.irodori.jpf.go.jp/en/worksheet/audio/starter_01.html'],
      ['Рабочий лист, урок 3, ❶','https://www.irodori.jpf.go.jp/assets/data/resources/Grammar_Worksheets_X.pdf#page=2'],
      ['Ключ к рабочему листу','https://www.irodori.jpf.go.jp/assets/data/resources/Grammar_Worksheets_Answer.pdf#page=8'],
      ['Сведения о записи ответов','https://www.irodori.jpf.go.jp/assets/data/resources/Grammar_Worksheets_Answer.pdf#page=5']
    ];
    const list=element('ul');
    for (const [title,url] of refs) {const li=element('li');const link=element('a',title);link.href=url;link.rel='noopener noreferrer';li.append(link);list.append(li);}
    result.append(list,element('p',stored ? 'Ответ сохранён на этом устройстве.' : 'Ответ показан, но сохранить его в браузере не удалось.'));
  }
  form.addEventListener('submit',event => {
    event.preventDefault(); const value=new FormData(form).get('situation');
    if (!choices.has(value)) return;
    let stored=true; try {saveSituation(localStorage,value);} catch {stored=false;}
    showResult(value,stored);
  });
  if (savedChoice) showResult(savedChoice,true);

  const status = element('p', 'Включите запись выше и запишите слова или звуки, которые удалось услышать.');
  status.setAttribute('role', 'status');
  const label = element('label', 'Что вы услышали? ');
  const textarea = element('textarea');
  textarea.rows = 4;
  textarea.maxLength = 2000;
  label.append(textarea);
  const privacy = element('p', 'Текст не сохраняется приложением и не отправляется на сервер.');
  const reveal = element('button', 'Показать ориентиры');
  reveal.type = 'button';
  reveal.disabled = true;
  const hints = element('div');
  hints.hidden = true;

  textarea.addEventListener('input', () => { reveal.disabled = !canReveal(textarea.value); });
  reveal.addEventListener('click', () => {
    if (!canReveal(textarea.value)) return;
    hints.hidden = false;
    hints.replaceChildren(
      element('p', 'Ориентир рабочего листа: вежливое утверждение Nです и обозначение темы N1はN2です.'),
      element('p', 'Это подсказка по теме, а не расшифровка записи. Автоматическая проверка и оценка ответа не выполняются.'),
    );
    const source = element('a', 'Официальные рабочие листы и ответы');
    source.href = 'https://www.irodori.jpf.go.jp/en/resources.html';
    source.target = '_blank';
    source.rel = 'noopener noreferrer';
    const audio = element('a', 'Официальная страница записи');
    audio.href = 'https://www.irodori.jpf.go.jp/en/worksheet/audio/starter_01.html';
    audio.target = '_blank';
    audio.rel = 'noopener noreferrer';
    hints.append(source, document.createTextNode(' · '), audio,
      element('p', '© The Japan Foundation Japanese-Language Institute, Urawa. Материал предназначен для личного изучения.'));

    const field = element('fieldset');
    field.append(element('legend', 'По желанию отметьте, как вам показалось'));
    const assessment = element('p', '');
    assessment.setAttribute('role', 'status');
    for (const [value, title] of levels) {
      const button = element('button', title);
      button.type = 'button';
      button.addEventListener('click', () => {
        try {
          saveSelfAssessment(localStorage, value);
          assessment.textContent = 'Самооценка сохранена на этом устройстве.';
        } catch {
          assessment.textContent = 'Не удалось сохранить самооценку в браузере.';
        }
      });
      field.append(button, document.createTextNode(' '));
    }
    hints.append(field, assessment);
  });
  host.replaceChildren(task, status, label, privacy, reveal, hints);
}


const originChoices = new Map([
  ['origin', 'Откуда приехал говорящий.'],
  ['price', 'Где говорящие сейчас живут.'],
  ['owner', 'Куда говорящие собираются.'],
]);
export function gradeOriginTopic(value) {
  if (!originChoices.has(value)) throw new RangeError('Invalid listening choice');
  return value === 'origin';
}
export function saveOriginTopic(storage, value) {
  gradeOriginTopic(value);
  storage.setItem(SECOND_KEY, JSON.stringify({exerciseId:'irodori-worksheet-x-03-2',choice:value}));
}
export function readOriginTopic(storage) {
  try {const saved=JSON.parse(storage.getItem(SECOND_KEY));return saved?.exerciseId==='irodori-worksheet-x-03-2' && originChoices.has(saved.choice) ? saved.choice : null;}
  catch {return null;}
}
export function showSecondListeningUnavailable(message) {
  const host=document.querySelector('#listening-practice-2');
  if (!host) return;
  const status=element('p',message);status.setAttribute('role','status');host.replaceChildren(status);
}
export function mountSecondListeningPractice(items) {
  const host=document.querySelector('#listening-practice-2');
  if (!host) return;
  if (!hasSecondPracticeTrack(items)) {
    showSecondListeningUnavailable('Для этого задания нужна локальная запись IRODORI Starter, урок 3, ❷.');
    return;
  }
  const prompt=element('p','Послушайте запись ❷. Что говорящие сообщают о себе?');
  const form=element('form'), options=element('fieldset');options.append(element('legend','Выберите один вариант'));
  const result=element('div');result.setAttribute('role','status');
  let saved=null;try {saved=readOriginTopic(localStorage);} catch {}
  for(const [value,title] of originChoices) {
    const label=element('label'),radio=element('input');radio.type='radio';radio.name='origin';radio.value=value;radio.required=true;radio.checked=value===saved;
    label.append(radio,document.createTextNode(` ${title}`));options.append(label);
  }
  const submit=element('button','Проверить ответ');submit.type='submit';form.append(options,submit);
  function showResult(value,stored) {
    result.replaceChildren(
      element('p',gradeOriginTopic(value)?'Верно: конструкция помогает сообщить, откуда приехал говорящий.':'Попробуйте ещё раз: конструкция связана с тем, откуда приехал говорящий.'),
      element('p','В рабочем листе конструкция 〜から来ました помогает сообщить, откуда приехал человек. Это не дословная расшифровка и не указание точного фрагмента записи.'),
    );
    const references=[
      ['Официальная страница аудио','https://www.irodori.jpf.go.jp/en/worksheet/audio/starter_01.html'],
      ['Рабочий лист, урок 3, ❷','https://www.irodori.jpf.go.jp/assets/data/resources/Grammar_Worksheets_X.pdf#page=2'],
      ['Ключ к рабочему листу','https://www.irodori.jpf.go.jp/assets/data/resources/Grammar_Worksheets_Answer.pdf#page=8'],
    ];
    const list=element('ul');
    for(const [title,url] of references) {const li=element('li'),link=element('a',title);link.href=url;link.rel='noopener noreferrer';li.append(link);list.append(li);}
    result.append(list,element('p','© The Japan Foundation Japanese-Language Institute, Urawa. Только для личного изучения.'),element('p',stored?'Ответ сохранён на этом устройстве.':'Ответ показан, но сохранить его в браузере не удалось.'));
  }
  form.addEventListener('submit',event=>{
    event.preventDefault();const value=new FormData(form).get('origin');
    if(!originChoices.has(value))return;
    let stored=true;try {saveOriginTopic(localStorage,value);}catch {stored=false;}
    showResult(value,stored);
  });
  if(saved)showResult(saved,true);
  host.replaceChildren(prompt,form,result);
}
