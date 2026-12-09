import {decodePracticeBackup,mergePracticeBackup} from './offline-course.js';
const DB='nihongo-offline-practice-idb-v1',STORE='snapshot',KEY='bundle',LEGACY='nihongo-offline-chapter-practice-v1';
const FORMAT='nihongo-offline-chapter-practice';
const empty=()=>({version:1,packs:[],events:[]});
const encode=data=>JSON.stringify({format:FORMAT,...data});
const checked=data=>decodePracticeBackup(encode(data));
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export async function createPracticeIdb(storage,indexedDB,fetcher){
 const db=await new Promise((resolve,reject)=>{const request=indexedDB.open(DB,1);request.onupgradeneeded=()=>request.result.createObjectStore(STORE);request.onerror=()=>reject(request.error);request.onblocked=()=>reject(new Error('Database blocked'));request.onsuccess=()=>resolve(request.result);});
 db.onversionchange=()=>db.close();let cache=empty();
 function legacy(){if(storage.getItem(LEGACY)!==null)throw new Error('Legacy practice copy exists');}
 function transaction(mode,action){return new Promise((resolve,reject)=>{const tx=db.transaction(STORE,mode),store=tx.objectStore(STORE),request=store.get(KEY);let output,next;
  request.onsuccess=()=>{try{const data=checked(request.result ?? empty()),result=action(data);output=result.output;next=checked(result.data);if(mode==='readwrite'){legacy();store.put(next,KEY);}}catch(error){output=error;tx.abort();}};
  tx.oncomplete=()=>{cache=next;resolve(output);};tx.onerror=()=>reject(tx.error || output || new Error('Transaction failed'));tx.onabort=()=>reject(output instanceof Error?output:tx.error || new Error('Transaction aborted'));
 });}
 const readLatest=()=>transaction('readonly',data=>({data,output:data}));
 const mutate=fn=>transaction('readwrite',data=>{legacy();return fn(data);});
 const api={mode:'idb',read:()=>structuredClone(cache),refresh:readLatest,
  async save(chapterId){legacy();if(typeof chapterId!=='string' || !/^[A-Za-z0-9_-]{1,128}$/.test(chapterId))throw new RangeError('Invalid chapter');const response=await fetcher(`/api/v1/chapter-practice/offline?chapterId=${encodeURIComponent(chapterId)}`,{cache:'no-store'});if(!response.ok)throw new Error('Practice unavailable');const pack=await response.json();if(pack.chapterId!==chapterId)throw new Error('Mismatch');checked({version:1,packs:[pack],events:[]});return mutate(data=>{const old=data.packs.find(p=>p.chapterId===chapterId);if(old && data.events.some(e=>e.chapterId===chapterId && e.status==='pending' && !same(old.tasks.find(t=>t.id===e.taskId),pack.tasks.find(t=>t.id===e.taskId))))throw new Error('Pending attempts');data.packs=data.packs.filter(p=>p.chapterId!==chapterId);data.packs.push(pack);return {data,output:pack};});},
  async enqueue(event){return mutate(data=>{const old=data.events.find(e=>e.clientId===event.clientId);if(old){if(!same({...old,status:'pending'},{...event,status:'pending'}))throw new Error('Attempt conflict');return {data,output:old};}const next={...event,status:'pending'};data.events.push(next);return {data,output:next};});},
  async export(){return encode(await readLatest());},
  async restore(raw){const incoming=decodePracticeBackup(raw);return mutate(data=>{const merged=mergePracticeBackup(data,incoming),output={packs:merged.packs.length-data.packs.length,events:merged.events.length-data.events.length};return {data:merged,output};});},
  async replay(){legacy();let sent=0,blocked=0;const initial=await readLatest();const selected=initial.events.filter(event=>event.status==='pending');
   for(const event of selected){const current=await readLatest(),prior=current.events.find(e=>e.clientId===event.clientId);if(!prior || !same(prior,event))continue;const request={clientId:event.clientId,taskId:event.taskId,expectedVersion:event.expectedVersion};
    const task=current.packs.find(p=>p.chapterId===event.chapterId)?.tasks.find(t=>t.id===event.taskId);
    for(const path of event.hintUsed?['hint','attempt']:['attempt']){let response;try{response=await fetcher(`/api/v1/chapter-practice/${path}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(path==='hint'?request:{...request,answer:event.answer})});}catch{return {sent,blocked,offline:true};}
     if(response.status===400 || response.status===409){const changed=await mutate(data=>{const found=data.events.find(e=>e.clientId===event.clientId);if(!found || !same(found,event))return {data,output:false};found.status='blocked';return {data,output:true};});if(changed)blocked++;break;}
     if(!response.ok)return {sent,blocked,error:true};let result;try{result=await response.json();}catch{return {sent,blocked,error:true};}
     if(path==='hint'){if(typeof result?.hint!=='string' || result.hint!==task?.hint)return {sent,blocked,error:true};}
     else {if(result?.attempt?.clientId!==event.clientId || result.attempt.taskId!==event.taskId || result.attempt.version!==event.expectedVersion || result.attempt.answer!==event.answer || (typeof result.attempt.hintUsed!=='boolean' || result.attempt.hintUsed!==event.hintUsed))return {sent,blocked,error:true};const changed=await mutate(data=>{const found=data.events.find(e=>e.clientId===event.clientId);if(!found || !same(found,event))return {data,output:false};data.events=data.events.filter(e=>e.clientId!==event.clientId);return {data,output:true};});if(changed)sent++;}
    }
   }return {sent,blocked};
  },close:()=>db.close()};
 await readLatest();return api;
}
