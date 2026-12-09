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
  const player=el('audio');player.controls=true;player.preload='metadata';player.src=`/api/v1/audio/${IRODORI_DETAIL_TRACK}`;player.setAttribute('aria-label','Фрагмент записи IRODORI ❷');
  const play=el('button','Прослушать фрагмент');play.type='button';
  const status=el('p','Фрагмент: 1,60–4,20 секунды.');status.setAttribute('role','status');
  const form=el('form'),field=el('fieldset');field.append(el('legend','Выберите страну'));
  let saved=null;try{saved=readCountry(localStorage);}catch{}
  for(const [value,title] of countryChoices){const label=el('label'),radio=el('input');radio.type='radio';radio.name='country';radio.value=value;radio.required=true;radio.checked=value===saved;label.append(radio,document.createTextNode(` ${title}`));field.append(label);}
  const submit=el('button','Проверить ответ');submit.type='submit';submit.disabled=!saved;form.append(field,submit);
  const result=el('div');result.setAttribute('role','status');let failed=false,playing=false;
  function show(value,stored){result.replaceChildren(el('p',gradeCountry(value)?'Верно: Вьетнам.':'Неверно: говорящий приехал из Вьетнама.'),el('p','Японский фрагмент: ベトナムから来ました。'),el('p','Перевод: Я приехал(а) из Вьетнама.'),el('p','Фрагмент сверён с локальным рабочим листом IRODORI и автоматическим распознаванием аудио; проверка носителем не проводилась.'),el('p',stored?'Ответ сохранён на этом устройстве.':'Ответ показан, но сохранить его в браузере не удалось.'));const source=el('a','Источник: IRODORI, рабочие листы и аудио');source.href='https://www.irodori.jpf.go.jp/en/resources.html';source.rel='noopener noreferrer';result.append(source);}
  form.addEventListener('submit',event=>{event.preventDefault();if(submit.disabled || failed)return;const value=new FormData(form).get('country');if(!countryChoices.has(value))return;let stored=true;try{saveCountry(localStorage,value);}catch{stored=false;}show(value,stored);});
  player.addEventListener('error',()=>{failed=true;playing=false;play.disabled=true;submit.disabled=true;result.replaceChildren();status.textContent='Не удалось загрузить локальную запись для задания. Проверьте файл.';});
  player.addEventListener('timeupdate',()=>{if(playing && player.currentTime>=4.2){player.pause();playing=false;submit.disabled=false;status.textContent='Фрагмент воспроизведён. Выберите ответ.';}});
  play.addEventListener('click',()=>{if(failed)return;playing=true;player.currentTime=1.6;const started=player.play();if(started && typeof started.catch==='function')started.catch(()=>{playing=false;status.textContent='Не удалось воспроизвести фрагмент. Попробуйте ещё раз.';});});
  if(saved)show(saved,true);host.replaceChildren(prompt,player,play,status,form,result);
}
