// A voice must be explicitly reported as local; unknown/localService=false is not enough.
export function japaneseLocalVoices(voices) {
  return Array.from(voices ?? []).filter(voice=>voice.localService===true && typeof voice.lang==='string' && /^ja(?:-|$)/i.test(voice.lang));
}

// Dependency-injected for lifecycle tests. Audio never leaves this browser.
export function createLocalRecorder({mediaDevices,Recorder,urls,onUnexpectedStop=()=>{}}) {
  let stream=null,recorder=null,url=null,chunks=[],disposed=false,starting=false;
  const stopTracks=()=>{if(stream) {for(const track of stream.getTracks()) track.stop();stream=null;}};
  const revoke=()=>{if(url) {urls.revokeObjectURL(url);url=null;}};
  return {
    async start() {
      if(disposed || starting || recorder) throw new Error('Recording unavailable');
      if(!mediaDevices?.getUserMedia || !Recorder || !urls?.createObjectURL) throw new Error('Recording unsupported');
      starting=true;
      try {
        const acquired=await mediaDevices.getUserMedia({audio:true});
        if(disposed) {for(const track of acquired.getTracks()) track.stop();throw new Error('Recording cancelled');}
        stream=acquired;revoke();chunks=[];
        recorder=new Recorder(stream);
        recorder.ondataavailable=event=>{if(event.data?.size)chunks.push(event.data);};
        recorder.onerror=()=>{recorder=null;stopTracks();chunks=[];if(!disposed)onUnexpectedStop();};
        recorder.onstop=()=>{if(!recorder)return;recorder=null;stopTracks();chunks=[];if(!disposed)onUnexpectedStop();};
        recorder.start();
      } catch(error) {stopTracks();recorder=null;throw error;}
      finally {starting=false;}
    },
    async stop() {
      if(!recorder || recorder.state==='inactive') {stopTracks();throw new Error('No active recording');}
      const current=recorder;
      return await new Promise((resolve,reject)=>{
        current.onstop=()=>{
          recorder=null;stopTracks();
          if(disposed) {chunks=[];return resolve(null);}
          const blob=new Blob(chunks,{type:current.mimeType || 'audio/webm'});chunks=[];
          if(!blob.size) return reject(new Error('Empty recording'));
          url=urls.createObjectURL(blob);resolve(url);
        };
        current.onerror=()=>{recorder=null;stopTracks();chunks=[];reject(new Error('Recording failed'));};
        try {current.stop();} catch(error) {recorder=null;stopTracks();chunks=[];reject(error);}
      });
    },
    reset() {
      if(starting || recorder) throw new Error('Recording in progress');
      chunks=[];revoke();
    },
    dispose() {
      disposed=true;
      if(recorder && recorder.state!=='inactive') {try {recorder.stop();} catch {}}
      recorder=null;stopTracks();chunks=[];revoke();
    },
  };
}

const REFERENCE_TRACK='104ecd5d9fc1a7ab36033b187f2242ce4177c052dd29fd4f9fe4ddcd7bad0b09';
export function mountReference(host, fetcher=globalThis.fetch) {
  const add=(tag,text)=>{const node=document.createElement(tag);node.textContent=text;return node;};
  const title=add('h2','Эталон: запись IRODORI');
  const text=add('p','');const japanese=add('span','ベトナムから来ました。');japanese.lang='ja';text.append(japanese,document.createTextNode(' — Я приехал(а) из Вьетнама.'));
  const tips=add('p','Сравните ритм фразы, произношение ベトナム и окончание 来ました. Можно слушать эталон и свою запись несколько раз; баллы не выставляются.');
  const status=add('p','Проверяем локальную запись…');status.setAttribute('role','status');
  const audio=document.createElement('audio');audio.preload='metadata';audio.setAttribute('aria-label','Эталон IRODORI');
  const play=add('button','Прослушать эталон');play.type='button';play.disabled=true;
  const source=add('a','IRODORI: рабочие листы и аудио');source.href='https://www.irodori.jpf.go.jp/en/resources.html';source.rel='noopener noreferrer';
  const attribution=add('p','© The Japan Foundation Japanese-Language Institute, Urawa. Запись для личного изучения. Фрагмент 1,60–4,20 с; текст сверён с рабочим листом и автоматическим распознаванием, без проверки носителем.');
  let playing=false,failed=false;
  audio.addEventListener('error',()=>{failed=true;playing=false;play.disabled=true;status.textContent='Не удалось загрузить локальную запись IRODORI.';});
  audio.addEventListener('timeupdate',()=>{if(playing && audio.currentTime>=4.2){audio.pause();playing=false;status.textContent='Эталон воспроизведён.';}});
  play.addEventListener('click',()=>{if(failed)return;playing=true;audio.currentTime=1.6;status.textContent='Воспроизводится эталон…';try{const promise=audio.play();if(promise && typeof promise.catch==='function')promise.catch(()=>{playing=false;status.textContent='Не удалось воспроизвести эталон. Попробуйте ещё раз.';});}catch{playing=false;status.textContent='Не удалось воспроизвести эталон. Попробуйте ещё раз.';}});
  host.append(title,text,tips,status,play,audio,attribution,source);
  Promise.resolve().then(()=>fetcher('/api/v1/audio')).then(response=>{if(!response.ok)throw new Error();return response.json();}).then(data=>{if(!Array.isArray(data.items))throw new Error();if(!data.items.some(item=>item?.id===REFERENCE_TRACK)){status.textContent='Локальная запись IRODORI недоступна. Вы по-прежнему можете записать себя.';return;}audio.src=`/api/v1/audio/${REFERENCE_TRACK}`;play.disabled=false;status.textContent='Локальный эталон доступен.';}).catch(()=>{status.textContent='Не удалось проверить локальную запись IRODORI. Вы по-прежнему можете записать себя.';});
}

export function createRecorderLifecycle(makeRecorder,clearUI) {
  let generation=0, recorder=makeRecorder();
  return {
    current:()=>recorder,
    generation:()=>generation,
    hide(){generation++;recorder.dispose();clearUI(false);},
    show(persisted){if(!persisted)return;generation++;recorder=makeRecorder();clearUI(true);},
  };
}

function mount() {
  const host=document.querySelector('#pronunciation-content'), status=document.querySelector('#pronunciation-status');
  if(!host || !status) return;
  const add=(tag,text)=>{const node=document.createElement(tag);node.textContent=text;return node;};
  const phrases=[['こんにちは。','Здравствуйте.'],['これは水ですか。','Это вода?']];
  const label=add('label','Фраза '), select=document.createElement('select');
  phrases.forEach(([jp,ru],index)=>{const option=add('option',`${jp} — ${ru}`);option.value=String(index);select.append(option);});label.append(select);
  const say=add('button','Прослушать локальный голос');say.type='button';
  const record=add('button','Начать запись');record.type='button';
  const stop=add('button','Остановить запись');stop.type='button';stop.disabled=true;
  const reset=add('button','Сбросить запись');reset.type='button';reset.disabled=true;
  const voiceStatus=add('p','Проверяем локальные японские голоса…');voiceStatus.setAttribute('role','status');
  const player=document.createElement('audio');player.controls=true;player.hidden=true;player.setAttribute('aria-label','Ваша запись');
  const supported=!!(navigator.mediaDevices?.getUserMedia && globalThis.MediaRecorder);
  const clearUI=restored=>{player.pause();player.removeAttribute('src');player.hidden=true;stop.disabled=true;reset.disabled=true;record.disabled=!restored || !supported;if(restored)status.textContent=supported?'Микрофон выключен. Нажмите «Начать запись», чтобы записать себя.':'Запись через микрофон не поддерживается этим браузером.';};
  const lifecycle=createRecorderLifecycle(()=>createLocalRecorder({mediaDevices:navigator.mediaDevices,Recorder:globalThis.MediaRecorder,urls:URL,onUnexpectedStop:()=>{record.disabled=false;stop.disabled=true;reset.disabled=true;player.hidden=true;player.removeAttribute('src');status.textContent='Запись неожиданно остановилась. Попробуйте ещё раз.';}}),clearUI);
  const synth=globalThis.speechSynthesis;
  function updateVoices() {
    const voices=synth ? japaneseLocalVoices(synth.getVoices()) : [];
    say.disabled=!voices.length;
    voiceStatus.textContent=voices.length?'Доступен локальный японский голос.':'Локальный японский голос недоступен в этом браузере.';
  }
  say.addEventListener('click',()=>{
    const voice=synth && japaneseLocalVoices(synth.getVoices())[0];
    if(!voice || !globalThis.SpeechSynthesisUtterance) {updateVoices();return;}
    const utterance=new SpeechSynthesisUtterance(phrases[Number(select.value)][0]);utterance.lang='ja-JP';utterance.voice=voice;synth.cancel();synth.speak(utterance);
  });
  record.addEventListener('click',async()=>{
    const generation=lifecycle.generation(),recorder=lifecycle.current();record.disabled=true;status.textContent='Запрашиваем доступ к микрофону…';
    try {await recorder.start();if(generation!==lifecycle.generation())return;reset.disabled=true;player.hidden=true;player.removeAttribute('src');stop.disabled=false;status.textContent='Идёт запись. Нажмите «Остановить запись».';}
    catch {if(generation!==lifecycle.generation())return;record.disabled=false;status.textContent='Микрофон недоступен или доступ не разрешён.';}
  });
  stop.addEventListener('click',async()=>{
    const generation=lifecycle.generation(),recorder=lifecycle.current();stop.disabled=true;
    try {const url=await recorder.stop();if(generation!==lifecycle.generation())return;if(url) {player.src=url;player.hidden=false;reset.disabled=false;status.textContent='Запись готова к прослушиванию. Автоматическая оценка не выполняется.';}}
    catch {if(generation===lifecycle.generation())status.textContent='Не удалось сохранить запись в памяти браузера.';}
    finally {if(generation===lifecycle.generation())record.disabled=false;}
  });
  reset.addEventListener('click',()=>{try{lifecycle.current().reset();player.pause();player.removeAttribute('src');player.hidden=true;reset.disabled=true;status.textContent='Запись удалена из памяти браузера.';}catch{status.textContent='Не удалось сбросить запись.';}});
  if(!navigator.mediaDevices?.getUserMedia || !globalThis.MediaRecorder) {record.disabled=true;status.textContent='Запись через микрофон не поддерживается этим браузером.';}
  else status.textContent='Микрофон включается только после нажатия кнопки. Запись хранится в памяти до закрытия страницы.';
  if(synth) synth.addEventListener('voiceschanged',updateVoices);
  addEventListener('pagehide',()=>{lifecycle.hide();if(synth)synth.cancel();});
  addEventListener('pageshow',event=>{lifecycle.show(event.persisted);if(event.persisted)updateVoices();});
  host.append(label,say,voiceStatus,record,document.createTextNode(' '),stop,reset,player);mountReference(host);updateVoices();
}
if(typeof document!=='undefined') mount();
