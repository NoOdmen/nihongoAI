import { getCurriculum } from './curriculum.mjs';

const ENDPOINT='http://127.0.0.1:11434/api/generate';
const SHOW='http://127.0.0.1:11434/api/show';
const MAX_BYTES=65536;
const MAX_ANSWER=8000;
const SYSTEM='Ты помогаешь изучать японский язык. Отвечай кратко, отмечай неопределённость. Отвечай на языке пользователя, если он явно просит. Ты не имеешь доступа к журналу, не сохраняешь оценки и не проверяешь ответы приложения; не утверждай обратное. Внешние источники и номера страниц не проверены: не придумывай ссылки, страницы или цитаты. Укажи, когда приведённого материала недостаточно.';
function modelName(value) {return typeof value==='string' && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(value);}
function localModelName(value) {return modelName(value) && !/(?:^|[\/:._-])cloud(?:$|[\/:._-])/i.test(value);}
function hasRemoteMetadata(value) {
  if (!value || typeof value !== 'object') return false;
  return Object.entries(value).some(([key,item]) => (/^remote[_-]?(?:host|model)$/i.test(key) && item !== null && item !== undefined && item !== '') || hasRemoteMetadata(item));
}
function locallyBacked(data) {
  return Boolean(data && !hasRemoteMetadata(data) && data.details?.format === 'gguf' && typeof data.model_info?.['general.architecture'] === 'string' && data.model_info['general.architecture'].length > 0 && Number.isInteger(data.model_info?.['general.file_type']) && data.model_info['general.file_type'] >= 0);
}
function contextFor(id) {
  if (id === undefined || id === null) return {text:'',grounding:{kind:'none',lessonId:null,sourceVerification:'not_checked'}};
  if (typeof id !== 'string' || id.length>100) throw new RangeError('Invalid lesson');
  const lesson=getCurriculum().lessons.find(item=>item.id===id);
  if (!lesson) throw new RangeError('Unknown authored lesson');
  // Only an explicit author's lesson projection; no user state, source text or answer keys.
  const examples=Array.isArray(lesson.examples)?lesson.examples.slice(0,3).map(item=>`${item.japanese} — ${item.translation}`).join('\n'):'';
  const text=`Тема: ${lesson.title}\nОбъяснение: ${lesson.explanation}${examples?'\nПримеры:\n'+examples:''}`;
  return {text,grounding:{kind:'authored_lesson',lessonId:lesson.id,sourceVerification:'not_checked'}};
}
async function readBounded(response) {
  const declared=Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared>MAX_BYTES) throw new Error('Response too large');
  if (!response.body) throw new Error('Missing response body');
  const reader=response.body.getReader(), chunks=[]; let bytes=0;
  try {while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>MAX_BYTES){await reader.cancel();throw new Error('Response too large');}chunks.push(value);}}
  finally {reader.releaseLock();}
  const data=new Uint8Array(bytes);let offset=0;for(const chunk of chunks){data.set(chunk,offset);offset+=chunk.byteLength;}
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data));
}
export function createTutor({env=process.env,fetcher=fetch,timeoutMs=20000}={}) {
  let busy=false;
  return {
    available:()=>env.NIHONGO_OLLAMA_ENABLED==='1' && env.NIHONGO_OLLAMA_CLOUD_DISABLED==='1' && localModelName(env.NIHONGO_OLLAMA_MODEL),
    async ask(input) {
      if (env.NIHONGO_OLLAMA_ENABLED!=='1') return {available:false,reason:'disabled'};
      if (env.NIHONGO_OLLAMA_CLOUD_DISABLED!=='1') return {available:false,reason:'cloud_not_disabled'};
      if (!localModelName(env.NIHONGO_OLLAMA_MODEL)) return {available:false,reason:'model_not_selected'};
      if (!input || typeof input!=='object' || Array.isArray(input) || Object.keys(input).some(key=>!['question','lessonId'].includes(key)) || typeof input.question!=='string' || !input.question.trim() || input.question.length>1000) throw new RangeError('Invalid question');
      const context=contextFor(input.lessonId);
      if (busy) return {available:false,reason:'busy'};
      busy=true;const controller=new AbortController();let timer;
      try {
        const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(new Error('timeout'));},timeoutMs);});
        const result=await Promise.race([(async()=>{
          const metadataResponse=await fetcher(SHOW,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},signal:controller.signal,body:JSON.stringify({model:env.NIHONGO_OLLAMA_MODEL})});
          if (!metadataResponse.ok || metadataResponse.status!==200 || !locallyBacked(await readBounded(metadataResponse))) throw new Error('Model not verified local');
          const response=await fetcher(ENDPOINT,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},signal:controller.signal,body:JSON.stringify({model:env.NIHONGO_OLLAMA_MODEL,system:SYSTEM,prompt:`${context.text ? context.text+'\n\n' : ''}Вопрос пользователя: ${input.question.trim()}`,stream:false,options:{num_predict:512}})});
          if (!response.ok || response.status!==200) throw new Error('Local model unavailable');
          const data=await readBounded(response);
          if (data?.done!==true || typeof data.response!=='string' || !data.response.trim() || data.response.length>MAX_ANSWER) throw new Error('Invalid model response');
          return {available:true,answer:data.response,unverified:true,provider:'ollama',grounding:context.grounding};
        })(),timeout]);
        return result;
      } catch {return {available:false,reason:controller.signal.aborted?'timeout':'unavailable'};}
      finally {clearTimeout(timer);busy=false;}
    }
  };
}
