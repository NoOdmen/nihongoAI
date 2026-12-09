const KEY = 'nihongo-listening-detail-v1';
const TEXT = '図書館は九時に開きます。';
const options = new Map([['9','В девять часов'],['8','В восемь часов'],['10','В десять часов']]);
export const localJapaneseVoice = voices => Array.from(voices || []).find(v => v.localService === true && /^ja(?:-|$)/i.test(v.lang)) || null;
export function gradeDetail(value) {
  if (!options.has(value)) throw new RangeError('Invalid listening choice');
  return value === '9';
}
export function saveDetail(storage, value) {
  gradeDetail(value);
  storage.setItem(KEY, JSON.stringify({exerciseId:'original-library-hours-v1',choice:value}));
}
export function readDetail(storage) {
  try {const saved=JSON.parse(storage.getItem(KEY));return saved?.exerciseId==='original-library-hours-v1' && options.has(saved.choice) ? saved.choice : null;} catch {return null;}
}
const el = (tag, text) => {const node=document.createElement(tag);if(text !== undefined)node.textContent=text;return node;};
export function mountDetailPractice(synth=globalThis.speechSynthesis, Utterance=globalThis.SpeechSynthesisUtterance) {
  const host=document.querySelector('#listening-detail');if(!host)return;
  const prompt=el('p','Прослушайте авторскую фразу. Во сколько открывается библиотека?');
  const note=el('p','Синтетическая озвучка: используется только локальный японский голос вашего устройства.');
  const status=el('p');status.setAttribute('role','status');
  const play=el('button','Прослушать фразу');play.type='button';
  const form=el('form'), field=el('fieldset');field.append(el('legend','Выберите время'));
  let saved=null;try {saved=readDetail(localStorage);} catch {}
  for(const [value,title] of options){const label=el('label'),radio=el('input');radio.type='radio';radio.name='detail';radio.value=value;radio.required=true;radio.checked=value===saved;label.append(radio,document.createTextNode(` ${title}`));field.append(label);}
  const submit=el('button','Проверить ответ');submit.type='submit';submit.disabled=!saved;
  form.append(field,submit);const result=el('div');result.setAttribute('role','status');
  function show(value,stored){result.replaceChildren(el('p',gradeDetail(value)?'Верно: в девять часов.':'Неверно: библиотека открывается в девять часов.'),el('p',`Японский текст: ${TEXT}`),el('p','Перевод: Библиотека открывается в девять часов.'),el('p',stored?'Ответ сохранён на этом устройстве.':'Ответ показан, но сохранить его в браузере не удалось.'));}
  form.addEventListener('submit',event=>{event.preventDefault();if(submit.disabled)return;const value=new FormData(form).get('detail');if(!options.has(value))return;let stored=true;try{saveDetail(localStorage,value);}catch{stored=false;}show(value,stored);});
  function updateVoice(){const voice=synth && typeof synth.getVoices==='function' ? localJapaneseVoice(synth.getVoices()) : null;play.disabled=!voice || typeof Utterance!=='function';status.textContent=play.disabled?'Локальный японский голос недоступен. Установите его в системе и откройте страницу снова.':'Нажмите кнопку, чтобы прослушать фразу.';}
  play.addEventListener('click',()=>{const voice=localJapaneseVoice(synth.getVoices());if(!voice){updateVoice();return;}const utterance=new Utterance(TEXT);utterance.lang='ja-JP';utterance.voice=voice;play.disabled=true;status.textContent='Воспроизведение…';utterance.onend=()=>{submit.disabled=false;updateVoice();};utterance.onerror=()=>{updateVoice();status.textContent='Не удалось воспроизвести локальный японский голос. Попробуйте ещё раз.';};try{synth.speak(utterance);}catch{updateVoice();status.textContent='Не удалось воспроизвести локальный японский голос.';}});
  if(synth && typeof synth.addEventListener==='function')synth.addEventListener('voiceschanged',updateVoice);
  updateVoice();if(saved)show(saved,true);host.replaceChildren(prompt,note,status,play,form,result);
}
// A single page-scoped player owns the bounded preview at a time.
let activeFragment = null;
function startFragment(fragment) {
  if(activeFragment) activeFragment.fragment.interrupt();
  const token={};activeFragment={fragment,token};return token;
}
function finishFragment(fragment) {if(activeFragment?.fragment===fragment) activeFragment=null;}
const IRODORI_DETAIL_TRACK = '104ecd5d9fc1a7ab36033b187f2242ce4177c052dd29fd4f9fe4ddcd7bad0b09';
const IRODORI_DETAIL_KEY = 'nihongo-listening-irodori-detail-v1';
const countryChoices = new Map([['vietnam','Вьетнам'],['japan','Япония'],['china','Китай']]);
export function gradeCountry(value) {
  if (!countryChoices.has(value)) throw new RangeError('Invalid listening choice');
  return value === 'vietnam';
}
export function saveCountry(storage,value) {
  gradeCountry(value);
  storage.setItem(IRODORI_DETAIL_KEY,JSON.stringify({exerciseId:'irodori-x-03-2-country-v1',choice:value}));
}
export function readCountry(storage) {
  try {const saved=JSON.parse(storage.getItem(IRODORI_DETAIL_KEY));return saved?.exerciseId==='irodori-x-03-2-country-v1' && countryChoices.has(saved.choice) ? saved.choice : null;} catch{return null;}
}
export function showCountryUnavailable(message) {
  const host=document.querySelector('#listening-country');if(!host)return;
  const status=el('p',message);status.setAttribute('role','status');host.replaceChildren(status);
}
export function mountCountryPractice(items) {
  const host=document.querySelector('#listening-country');if(!host)return;
  if(!Array.isArray(items) || !items.some(item=>item?.id===IRODORI_DETAIL_TRACK)) {showCountryUnavailable('Для этого задания нужна локальная запись IRODORI Starter, урок 3, ❷.');return;}
  const prompt=el('p','Прослушайте фрагмент записи ❷. Из какой страны приехал говорящий?');
  const player=el('audio');player.preload='metadata';player.src=`/api/v1/audio/${IRODORI_DETAIL_TRACK}`;player.setAttribute('aria-label','Фрагмент записи IRODORI ❷');
  const play=el('button','Прослушать фрагмент');play.type='button';
  const status=el('p','Фрагмент: 1,60–4,20 секунды.');status.setAttribute('role','status');
  const form=el('form'),field=el('fieldset');field.append(el('legend','Выберите страну'));
  let saved=null;try{saved=readCountry(localStorage);}catch{}
  for(const [value,title] of countryChoices){const label=el('label'),radio=el('input');radio.type='radio';radio.name='country';radio.value=value;radio.required=true;radio.checked=value===saved;label.append(radio,document.createTextNode(` ${title}`));field.append(label);}
  const submit=el('button','Проверить ответ');submit.type='submit';submit.disabled=!saved;form.append(field,submit);
  const result=el('div');result.setAttribute('role','status');let failed=false,playing=false;
  const fragment={interrupt(){player.pause();playing=false;finishFragment(fragment);status.textContent='Воспроизведение прервано. Прослушайте фрагмент целиком.';}};
  function show(value,stored){result.replaceChildren(el('p',gradeCountry(value)?'Верно: Вьетнам.':'Неверно: говорящий приехал из Вьетнама.'),el('p','Японский фрагмент: ベトナムから来ました。'),el('p','Перевод: Я приехал(а) из Вьетнама.'),el('p','Фрагмент сверён с локальным рабочим листом IRODORI и автоматическим распознаванием аудио; проверка носителем не проводилась.'),el('p',stored?'Ответ сохранён на этом устройстве.':'Ответ показан, но сохранить его в браузере не удалось.'));const source=el('a','Источник: IRODORI, рабочие листы и аудио');source.href='https://www.irodori.jpf.go.jp/en/resources.html';source.rel='noopener noreferrer';result.append(source);}
  form.addEventListener('submit',event=>{event.preventDefault();if(submit.disabled || failed)return;const value=new FormData(form).get('country');if(!countryChoices.has(value))return;let stored=true;try{saveCountry(localStorage,value);}catch{stored=false;}show(value,stored);});
  player.addEventListener('error',()=>{failed=true;playing=false;finishFragment(fragment);play.disabled=true;submit.disabled=true;result.replaceChildren();status.textContent='Не удалось загрузить локальную запись для задания. Проверьте файл.';});
  player.addEventListener('timeupdate',()=>{if(playing && player.currentTime>=4.2){player.pause();playing=false;finishFragment(fragment);submit.disabled=false;status.textContent='Фрагмент воспроизведён. Выберите ответ.';}});
  play.addEventListener('click',()=>{if(failed)return;const token=startFragment(fragment);playing=true;player.currentTime=1.6;try{const started=player.play();if(started && typeof started.catch==='function')started.catch(()=>{if(activeFragment?.token!==token)return;playing=false;finishFragment(fragment);status.textContent='Не удалось воспроизвести фрагмент. Попробуйте ещё раз.';});}catch{playing=false;finishFragment(fragment);status.textContent='Не удалось воспроизвести фрагмент. Попробуйте ещё раз.';}});
  if(saved)show(saved,true);host.replaceChildren(prompt,player,play,status,form,result);
}

// These fragments are also used in the existing listening diagnostics.
const moreCountryQuestions = [
  {id:'indonesia', start:16, end:18.5, answer:'indonesia', japanese:'インドネシアから来ました。', russian:'Я приехал(а) из Индонезии.', options:[['indonesia','Индонезия'],['vietnam','Вьетнам'],['japan','Япония']]},
  {id:'brazil', start:30.9, end:32.7, answer:'brazil', japanese:'ブラジルから来ました。', russian:'Я приехал(а) из Бразилии.', options:[['brazil','Бразилия'],['korea','Корея'],['vietnam','Вьетнам']]},
];
const firstTrack = '1415ddbcadb6996d232ebf025628149d8476ac6f9708c8eef564bb6703c9ebeb';
const firstQuestions = [{id:'name',start:10.1,end:13.3,answer:'marcia',japanese:'はじめまして。マルシアです。',russian:'Приятно познакомиться. Я Марсия.',options:[['marcia','Марсия'],['anna','Анна'],['maria','Мария']]}];
const allQuestions = [...moreCountryQuestions,...firstQuestions];
const moreExercise = id => `irodori-x-03-${id==='name'?'1':'2'}-${id}-v1`;
const moreKey = id => `nihongo-listening-irodori-${id}-v1`;
export function gradeMoreCountry(id, value) {
  const question=allQuestions.find(item=>item.id===id);
  if(!question || !question.options.some(([option])=>option===value)) throw new RangeError('Invalid listening choice');
  return value===question.answer;
}
export function saveMoreCountry(storage,id,value) {
  gradeMoreCountry(id,value);
  storage.setItem(moreKey(id),JSON.stringify({exerciseId:moreExercise(id),choice:value}));
}
export function readMoreCountry(storage,id) {
  try {const saved=JSON.parse(storage.getItem(moreKey(id)));if(saved?.exerciseId!==moreExercise(id))return null;gradeMoreCountry(id,saved.choice);return saved.choice;}catch{return null;}
}
function mountFragments(items, selector, track, questions, missing, first=false) {
  const host=document.querySelector(selector);if(!host)return;
  if(!Array.isArray(items) || !items.some(item=>item?.id===track)) {unavailable(selector,missing);return;}
  const sections=questions.map((question,index)=>{
    const section=el('section');section.append(el('h3',`Фрагмент ${first?1:index+2}`),el('p',first?'Как зовут говорящую?':'Из какой страны приехал говорящий?'));
    const player=el('audio');player.preload='metadata';player.src=`/api/v1/audio/${track}`;
    const play=el('button','Прослушать фрагмент');play.type='button';
    const status=el('p',`Фрагмент: ${String(question.start).replace('.',',')}–${String(question.end).replace('.',',')} секунды.`);status.setAttribute('role','status');
    const form=el('form'),field=el('fieldset');field.append(el('legend',first?'Выберите имя':'Выберите страну'));
    let saved=null;try{saved=readMoreCountry(localStorage,question.id);}catch{}
    for(const [value,title] of question.options){const label=el('label'),radio=el('input');radio.type='radio';radio.name='country';radio.value=value;radio.required=true;radio.checked=value===saved;label.append(radio,document.createTextNode(` ${title}`));field.append(label);}
    const submit=el('button','Проверить ответ');submit.type='submit';submit.disabled=!saved;form.append(field,submit);
    const result=el('div');result.setAttribute('role','status');let failed=false,playing=false;
    const fragment={interrupt(){player.pause();playing=false;finishFragment(fragment);status.textContent='Воспроизведение прервано. Прослушайте фрагмент целиком.';}};
    function show(value,stored){const title=question.options.find(([option])=>option===question.answer)[1];result.replaceChildren(el('p',`${gradeMoreCountry(question.id,value)?'Верно':'Неверно'}: ${title}.`),el('p',`Японский фрагмент: ${question.japanese}`),el('p',`Перевод: ${question.russian}`),el('p',first?'Фрагмент технически сверен с локальным рабочим листом, распознаванием и границами звука; независимая проверка на слух ещё нужна.':'Фрагмент использован в локальной диагностике; независимая проверка на слух ещё нужна.'),el('p',stored?'Ответ сохранён на этом устройстве.':'Ответ показан, но сохранить его в браузере не удалось.'));}
    form.addEventListener('submit',event=>{event.preventDefault();if(submit.disabled||failed)return;const value=new FormData(form).get('country');try{gradeMoreCountry(question.id,value);}catch{return;}let stored=true;try{saveMoreCountry(localStorage,question.id,value);}catch{stored=false;}show(value,stored);});
    player.addEventListener('error',()=>{failed=true;playing=false;finishFragment(fragment);play.disabled=true;submit.disabled=true;result.replaceChildren();status.textContent='Не удалось загрузить локальную запись для задания. Проверьте файл.';});
    player.addEventListener('timeupdate',()=>{if(playing&&player.currentTime>=question.end){player.pause();playing=false;finishFragment(fragment);submit.disabled=false;status.textContent='Фрагмент воспроизведён. Выберите ответ.';}});
    play.addEventListener('click',()=>{if(failed)return;const token=startFragment(fragment);playing=true;player.currentTime=question.start;try{const started=player.play();if(started&&typeof started.catch==='function')started.catch(()=>{if(activeFragment?.token!==token)return;playing=false;finishFragment(fragment);status.textContent='Не удалось воспроизвести фрагмент. Попробуйте ещё раз.';});}catch{playing=false;finishFragment(fragment);status.textContent='Не удалось воспроизвести фрагмент. Попробуйте ещё раз.';}});
    if(saved)show(saved,true);section.append(player,play,status,form,result);return section;
  });
  host.replaceChildren(...sections);
}
function unavailable(selector,message) {const host=document.querySelector(selector);if(!host)return;const status=el('p',message);status.setAttribute('role','status');host.replaceChildren(status);}
export function mountMoreCountryPractice(items) {mountFragments(items,'#listening-more',IRODORI_DETAIL_TRACK,moreCountryQuestions,'Для этих заданий нужна локальная запись IRODORI Starter, урок 3, ❷.');}
export function mountFirstFragmentPractice(items) {mountFragments(items,'#listening-first-fragment',firstTrack,firstQuestions,'Для этого задания нужна локальная запись IRODORI Starter, урок 3, ❶.',true);}
export function showMoreCountryUnavailable(message) {unavailable('#listening-more',message);}
export function showFirstFragmentUnavailable(message) {unavailable('#listening-first-fragment',message);}
const sequenceKey='nihongo-listening-irodori-sequence-v1';
const sequenceId='irodori-x-03-2-sequence-v1';
const sequenceChoices=new Map([
  ['indonesia-brazil','Сначала Индонезия, затем Бразилия'],
  ['brazil-indonesia','Сначала Бразилия, затем Индонезия'],
  ['vietnam-brazil','Сначала Вьетнам, затем Бразилия'],
  ['indonesia-vietnam','Сначала Индонезия, затем Вьетнам'],
]);
export function gradeSequence(value) {
  if(!sequenceChoices.has(value))throw new RangeError('Invalid listening choice');
  return value==='indonesia-brazil';
}
export function saveSequence(storage,value) {
  gradeSequence(value);storage.setItem(sequenceKey,JSON.stringify({exerciseId:sequenceId,choice:value}));
}
export function readSequence(storage) {
  try {const saved=JSON.parse(storage.getItem(sequenceKey));if(saved?.exerciseId!==sequenceId)return null;gradeSequence(saved.choice);return saved.choice;}catch{return null;}
}
export function showSequenceUnavailable(message) {unavailable('#listening-sequence',message);}
export function mountSequencePractice(items) {
  const host=document.querySelector('#listening-sequence');if(!host)return;
  if(!Array.isArray(items)||!items.some(item=>item?.id===IRODORI_DETAIL_TRACK)) {showSequenceUnavailable('Для этого задания нужна локальная запись IRODORI Starter, урок 3, ❷.');return;}
  const prompt=el('p','Прослушайте оба фрагмента. Из каких стран приехали говорящие, по порядку?');
  const form=el('form'),field=el('fieldset');field.append(el('legend','Выберите порядок стран'));
  let saved=null;try{saved=readSequence(localStorage);}catch{}
  for(const [value,title] of sequenceChoices){const label=el('label'),radio=el('input');radio.type='radio';radio.name='sequence';radio.value=value;radio.required=true;radio.checked=value===saved;label.append(radio,document.createTextNode(` ${title}`));field.append(label);}
  const submit=el('button','Проверить ответ');submit.type='submit';submit.disabled=true;form.append(field,submit);
  const result=el('div');result.setAttribute('role','status');let failed=false;const completed=[false,false];
  function show(value,stored){result.replaceChildren(el('p',gradeSequence(value)?'Верно: сначала Индонезия, затем Бразилия.':'Неверно: сначала Индонезия, затем Бразилия.'),el('p','Первый фрагмент: インドネシアから来ました。 — Я приехал(а) из Индонезии.'),el('p','Второй фрагмент: ブラジルから来ました。 — Я приехал(а) из Бразилии.'),el('p','Фрагменты технически сверены по локальным материалам и распознаванию; независимая проверка на слух ещё нужна.'),el('p',stored?'Ответ сохранён на этом устройстве.':'Ответ показан, но сохранить его в браузере не удалось.'));const source=el('a','Источник: IRODORI, рабочие листы и аудио');source.href='https://www.irodori.jpf.go.jp/en/resources.html';source.rel='noopener noreferrer';result.append(source);}
  const clips=moreCountryQuestions.map((question,index)=>{
    const section=el('section'),player=el('audio');player.preload='metadata';player.src=`/api/v1/audio/${IRODORI_DETAIL_TRACK}`;
    const play=el('button',`Прослушать фрагмент ${index+1}`);play.type='button';
    const status=el('p','Фрагмент ещё не прослушан целиком.');status.setAttribute('role','status');let playing=false;
    const fragment={interrupt(){player.pause();playing=false;finishFragment(fragment);status.textContent=completed[index]?'Воспроизведение прервано; фрагмент уже прослушан целиком.':'Воспроизведение прервано. Прослушайте фрагмент целиком.';}};
    player.addEventListener('error',()=>{failed=true;playing=false;finishFragment(fragment);submit.disabled=true;result.replaceChildren();for(const button of buttons)button.disabled=true;status.textContent='Не удалось загрузить локальную запись для задания. Проверьте файл.';});
    player.addEventListener('timeupdate',()=>{if(playing&&player.currentTime>=question.end){player.pause();playing=false;finishFragment(fragment);completed[index]=true;submit.disabled=failed||!completed.every(Boolean);status.textContent='Фрагмент прослушан целиком.';}});
    play.addEventListener('click',()=>{if(failed)return;const token=startFragment(fragment);playing=true;player.currentTime=question.start;try{const started=player.play();if(started&&typeof started.catch==='function')started.catch(()=>{if(activeFragment?.token!==token)return;playing=false;finishFragment(fragment);status.textContent='Не удалось воспроизвести фрагмент. Попробуйте ещё раз.';});}catch{playing=false;finishFragment(fragment);status.textContent='Не удалось воспроизвести фрагмент. Попробуйте ещё раз.';}});
    section.append(player,play,status);return {section,play};
  });
  const buttons=clips.map(clip=>clip.play);
  form.addEventListener('submit',event=>{event.preventDefault();if(submit.disabled||failed)return;const value=new FormData(form).get('sequence');try{gradeSequence(value);}catch{return;}let stored=true;try{saveSequence(localStorage,value);}catch{stored=false;}show(value,stored);});
  if(saved)show(saved,true);host.replaceChildren(prompt,...clips.map(clip=>clip.section),form,result);
}
const conversationKey=id=>`nihongo-listening-dialogue-${id}-v1`;
const conversationQuestions=[
 {id:'first',prompt:'Как зовут первого участника?',options:[['tanaka','Танака'],['ton','Тон'],['marcia','Марсия']],answer:'tanaka',text:'こんにちは。田中です。よろしくお願いします。',translation:'Здравствуйте. Я Танака. Приятно познакомиться.'},
 {id:'second',prompt:'Как зовут второго участника?',options:[['ton','Тон'],['tanaka','Танака'],['marcia','Марсия']],answer:'ton',text:'こんにちは。トンです。どうぞよろしくお願いします。',translation:'Здравствуйте. Я Тон. Очень приятно познакомиться.'},
 {id:'situation',prompt:'Кто добавляет どうぞ к фразе よろしくお願いします?',options:[['tanaka','Танака'],['ton','Тон'],['both','Оба участника']],answer:'ton',text:'こんにちは。田中です。よろしくお願いします。／こんにちは。トンです。どうぞよろしくお願いします。',translation:'Здравствуйте. Я Танака. Приятно познакомиться. / Здравствуйте. Я Тон. Очень приятно познакомиться.'},
];
function dialogueQuestion(id){const question=conversationQuestions.find(item=>item.id===id);if(!question)throw new RangeError('Invalid question');return question;}
export function gradeDialogue(id,value){const q=dialogueQuestion(id);if(!q.options.some(([option])=>option===value))throw new RangeError('Invalid listening choice');return value===q.answer;}
export function saveDialogue(storage,id,value){gradeDialogue(id,value);storage.setItem(conversationKey(id),JSON.stringify({exerciseId:`irodori-x-03-1-dialogue-${id}-v1`,choice:value}));}
export function readDialogue(storage,id){try{const saved=JSON.parse(storage.getItem(conversationKey(id)));if(saved?.exerciseId!==`irodori-x-03-1-dialogue-${id}-v1`)return null;gradeDialogue(id,saved.choice);return saved.choice;}catch{return null;}}
export function showDialogueUnavailable(message){unavailable('#listening-dialogue',message);}
export function mountDialoguePractice(items){
 const host=document.querySelector('#listening-dialogue');if(!host)return;
 if(!Array.isArray(items)||!items.some(item=>item?.id===firstTrack)){showDialogueUnavailable('Для этого задания нужна локальная запись IRODORI Starter, урок 3, ❶.');return;}
 const prompt=el('p','Прослушайте разговор целиком, затем ответьте на вопросы. Фрагмент: 20,25–31,40 секунды.');
 const player=el('audio');player.preload='metadata';player.src=`/api/v1/audio/${firstTrack}`;
 const play=el('button','Прослушать разговор');play.type='button';const status=el('p','Сначала прослушайте разговор целиком.');status.setAttribute('role','status');
 let completed=false,playing=false,failed=false;
 const fragment={interrupt(){player.pause();playing=false;finishFragment(fragment);status.textContent=completed?'Воспроизведение прервано; разговор уже прослушан целиком.':'Воспроизведение прервано. Прослушайте разговор целиком.';}};
 const forms=conversationQuestions.map(q=>{
  const section=el('section');section.append(el('h3',q.prompt));const form=el('form'),field=el('fieldset');field.append(el('legend','Выберите ответ'));
  let saved=null;try{saved=readDialogue(localStorage,q.id);}catch{}
  for(const [value,title] of q.options){const label=el('label'),radio=el('input');radio.type='radio';radio.name='dialogue';radio.value=value;radio.required=true;radio.checked=value===saved;label.append(radio,document.createTextNode(` ${title}`));field.append(label);}
  const submit=el('button','Проверить ответ');submit.type='submit';submit.disabled=true;form.append(field,submit);const result=el('div');result.setAttribute('role','status');
  function show(value,stored){const title=q.options.find(([option])=>option===q.answer)[1];result.replaceChildren(el('p',`${gradeDialogue(q.id,value)?'Верно':'Неверно'}: ${title}.`),el('p',`Японский фрагмент: ${q.text}`),el('p',`Перевод: ${q.translation}`),el('p','Фрагмент технически сверен с локальным рабочим листом, распознаванием и границами звука; независимая проверка на слух ещё нужна.'),el('p',stored?'Ответ сохранён на этом устройстве.':'Ответ показан, но сохранить его в браузере не удалось.'));const source=el('a','Источник: IRODORI, рабочие листы и аудио');source.href='https://www.irodori.jpf.go.jp/en/resources.html';source.rel='noopener noreferrer';result.append(source);}
  form.addEventListener('submit',event=>{event.preventDefault();if(submit.disabled||failed)return;const value=new FormData(form).get('dialogue');try{gradeDialogue(q.id,value);}catch{return;}let stored=true;try{saveDialogue(localStorage,q.id,value);}catch{stored=false;}show(value,stored);});
  if(saved)show(saved,true);section.append(form,result);return {section,submit,result};
 });
 player.addEventListener('error',()=>{failed=true;playing=false;finishFragment(fragment);play.disabled=true;for(const form of forms){form.submit.disabled=true;form.result.replaceChildren();}status.textContent='Не удалось загрузить локальную запись для задания. Проверьте файл.';});
 player.addEventListener('timeupdate',()=>{if(playing&&player.currentTime>=31.4){player.pause();playing=false;finishFragment(fragment);completed=true;for(const form of forms)form.submit.disabled=false;status.textContent='Разговор прослушан целиком. Можно ответить на вопросы.';}});
 play.addEventListener('click',()=>{if(failed)return;const token=startFragment(fragment);playing=true;player.currentTime=20.25;try{const started=player.play();if(started&&typeof started.catch==='function')started.catch(()=>{if(activeFragment?.token!==token)return;playing=false;finishFragment(fragment);status.textContent='Не удалось воспроизвести разговор. Попробуйте ещё раз.';});}catch{playing=false;finishFragment(fragment);status.textContent='Не удалось воспроизвести разговор. Попробуйте ещё раз.';}});
 host.replaceChildren(prompt,player,play,status,...forms.map(form=>form.section));
}

const ROUTE_TRACK='6262b03f9a1fc4518889096db9471efa37a0d69999c70ecbda5f822c9362e453';
const routeQuestions=[
 {id:'topic',prompt:'О чём эти короткие разговоры?',options:[['stops','О том, где находятся и какая остановка следующая'],['food','О заказе еды'],['names','О знакомстве и именах']],correct:'stops',explanation:'В репликах уточняют, где находятся сейчас и какая остановка будет следующей.'},
 {id:'next',prompt:'Во втором задании какую остановку называют следующей?',options:[['nishisawaguchi','Ниси-Савагути'],['sawaguchi','Савагути'],['kurobane','Куробанэ']],correct:'nishisawaguchi',explanation:'Во втором задании сейчас Савагути, а Ниси-Савагути — следующая остановка.'},
 {id:'later',prompt:'В четвёртом задании какая остановка следующая?',options:[['kitaurata','Кита-Урата'],['saki','Сакияма-Синтосин'],['honmiya','Хоммия']],correct:'kitaurata',explanation:'В четвёртом задании следующая остановка — Кита-Урата; Сакияма-Синтосин находится дальше.'},
];
const routeKey=id=>`nihongo-listening-route-${id}-v1`;
export function gradeRoute(id,value){const q=routeQuestions.find(item=>item.id===id);if(!q || !q.options.some(option=>option[0]===value))throw new RangeError('Invalid route choice');return value===q.correct;}
export function saveRoute(storage,id,value){gradeRoute(id,value);storage.setItem(routeKey(id),JSON.stringify({exerciseId:`irodori-x-13-2-${id}-v1`,choice:value}));}
export function readRoute(storage,id){try{const q=routeQuestions.find(item=>item.id===id),saved=JSON.parse(storage.getItem(routeKey(id)));return q && saved?.exerciseId===`irodori-x-13-2-${id}-v1` && q.options.some(option=>option[0]===saved.choice)?saved.choice:null;}catch{return null;}}
export function showRouteUnavailable(message){const host=document.querySelector('#listening-route');if(!host)return;const status=el('p',message);status.setAttribute('role','status');host.replaceChildren(status);}
export function mountRoutePractice(items){
 const host=document.querySelector('#listening-route');if(!host)return;
 if(!Array.isArray(items) || !items.some(item=>item?.id===ROUTE_TRACK)){showRouteUnavailable('Для этой серии нужна локальная запись IRODORI Starter, урок 13, ❷.');return;}
 const intro=el('p','Прослушайте серию коротких разговоров об остановках. Это несколько отдельных ситуаций, а не один непрерывный диалог.');
 const note=el('p','Основа разбора — рабочий лист и ключ IRODORI, урок 13, ❷. Независимая сверка звучания человеком ещё не проведена.');
 const player=el('audio');player.controls=true;player.preload='metadata';player.src=`/api/v1/audio/${ROUTE_TRACK}`;player.setAttribute('aria-label','IRODORI: серия разговоров об остановках');
 const status=el('p','Прослушайте запись целиком, затем ответьте на вопросы.');status.setAttribute('role','status');const forms=[];let failed=false,repeating=null,continuous=false,playing=false;
 const fragment={interrupt(){player.pause();playing=false;continuous=false;finishFragment(fragment);status.textContent='Воспроизведение прервано. Включите запись снова с начала.';}};
 player.addEventListener('play',()=>{startFragment(fragment);playing=true;if(repeating)continuous=player.currentTime<=0.25;});
 player.addEventListener('pause',()=>{if(repeating && !player.ended){playing=false;continuous=false;status.textContent='Воспроизведение прервано. Включите запись снова с начала.';}});
 player.addEventListener('seeking',()=>{if(repeating && playing){continuous=false;status.textContent='Перемотка прервала повтор. Включите запись снова с начала.';}});
 const container=el('div');
 for(const q of routeQuestions){const section=el('section'),form=el('form'),field=el('fieldset'),radios=[];field.append(el('legend',q.prompt));let saved=null;try{saved=readRoute(localStorage,q.id);}catch{}
  for(const [value,title] of q.options){const label=el('label'),radio=el('input');radio.type='radio';radio.name='route';radio.value=value;radio.required=true;radio.checked=value===saved;radios.push(radio);label.append(radio,document.createTextNode(` ${title}`));field.append(label);}
  const submit=el('button','Проверить ответ');submit.type='submit';submit.disabled=!saved;form.append(field,submit);const result=el('div');result.setAttribute('role','status');const repeat=el('button','Повторить вопрос');repeat.type='button';repeat.hidden=!saved;
  function show(value,stored){result.replaceChildren(el('p',gradeRoute(q.id,value)?'Верно.':'Попробуйте ещё раз.'),el('p',q.explanation),el('p',stored?'Ответ сохранён на этом устройстве.':'Не удалось сохранить ответ в браузере.'));}
  form.addEventListener('submit',event=>{event.preventDefault();if(submit.disabled || failed)return;const value=new FormData(form).get('route');try{gradeRoute(q.id,value);}catch{return;}let stored=true;try{saveRoute(localStorage,q.id,value);}catch{stored=false;}show(value,stored);repeat.hidden=false;if(repeating===q.id){repeating=null;continuous=false;for(const item of forms){item.section.hidden=false;if(item.id!==q.id){item.submit.disabled=item.previousDisabled;item.result.replaceChildren(...item.previousResult);}}}});
  repeat.addEventListener('click',()=>{repeating=q.id;continuous=false;playing=false;repeat.hidden=true;player.pause();player.currentTime=0;for(const item of forms){item.previousDisabled=item.submit.disabled;item.previousResult=Array.from(item.result.children);item.section.hidden=item.id!==q.id;item.submit.disabled=true;item.result.replaceChildren();}for(const radio of radios)radio.checked=false;status.textContent='Предыдущий ответ сохранён. Прослушайте запись с начала без перемотки, затем ответьте снова.';});
  if(saved)show(saved,true);forms.push({id:q.id,section,submit,result,show});section.append(form,result,repeat);container.append(section);
 }
 player.addEventListener('ended',()=>{if(failed)return;playing=false;finishFragment(fragment);if(repeating && !continuous){status.textContent='Повторите прослушивание с начала без перемотки.';return;}for(const item of forms)if(!repeating || item.id===repeating)item.submit.disabled=false;status.textContent='Запись завершилась. Выберите ответы.';});
 player.addEventListener('error',()=>{failed=true;playing=false;continuous=false;finishFragment(fragment);for(const item of forms)item.submit.disabled=true;status.textContent='Не удалось загрузить запись. Проверьте локальный файл.';});
 const source=el('a','Источник: IRODORI, рабочие листы и аудио');source.href='https://www.irodori.jpf.go.jp/en/worksheet/audio/starter_03.html';source.rel='noopener noreferrer';
 host.replaceChildren(intro,note,player,status,container,el('p','© The Japan Foundation Japanese-Language Institute, Urawa. Только для личного изучения.'),source);
}
