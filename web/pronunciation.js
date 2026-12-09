// A voice must be explicitly reported as local; unknown/localService=false is not enough.
export function japaneseLocalVoices(voices) {
  return Array.from(voices ?? []).filter(voice=>voice.localService===true && typeof voice.lang==='string' && /^ja(?:-|$)/i.test(voice.lang));
}

// Dependency-injected for lifecycle tests. Audio never leaves this browser.
export function createLocalRecorder({mediaDevices,Recorder,urls}) {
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
        recorder.onerror=()=>{recorder=null;stopTracks();chunks=[];};
        recorder.onstop=()=>{recorder=null;stopTracks();chunks=[];};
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
    dispose() {
      disposed=true;
      if(recorder && recorder.state!=='inactive') {try {recorder.stop();} catch {}}
      recorder=null;stopTracks();chunks=[];revoke();
    },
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
  const voiceStatus=add('p','Проверяем локальные японские голоса…');voiceStatus.setAttribute('role','status');
  const player=document.createElement('audio');player.controls=true;player.hidden=true;player.setAttribute('aria-label','Ваша запись');
  const recorder=createLocalRecorder({mediaDevices:navigator.mediaDevices,Recorder:globalThis.MediaRecorder,urls:URL});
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
    record.disabled=true;status.textContent='Запрашиваем доступ к микрофону…';
    try {await recorder.start();player.hidden=true;player.removeAttribute('src');stop.disabled=false;status.textContent='Идёт запись. Нажмите «Остановить запись».';}
    catch {record.disabled=false;status.textContent='Микрофон недоступен или доступ не разрешён.';}
  });
  stop.addEventListener('click',async()=>{
    stop.disabled=true;
    try {const url=await recorder.stop();if(url) {player.src=url;player.hidden=false;status.textContent='Запись готова к прослушиванию. Автоматическая оценка не выполняется.';}}
    catch {status.textContent='Не удалось сохранить запись в памяти браузера.';}
    finally {record.disabled=false;}
  });
  if(!navigator.mediaDevices?.getUserMedia || !globalThis.MediaRecorder) {record.disabled=true;status.textContent='Запись через микрофон не поддерживается этим браузером.';}
  else status.textContent='Микрофон включается только после нажатия кнопки. Запись хранится в памяти до закрытия страницы.';
  if(synth) synth.addEventListener('voiceschanged',updateVoices);
  addEventListener('pagehide',()=>{recorder.dispose();if(synth){synth.cancel();synth.removeEventListener('voiceschanged',updateVoices);}});
  host.append(label,say,voiceStatus,record,document.createTextNode(' '),stop,player);updateVoices();
}
if(typeof document!=='undefined') mount();
