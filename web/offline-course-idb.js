import {projectCourse,validateCourseBundle,decodeCourseBackup,mergeCourseBackup} from './offline-course.js';
const DB='nihongo-offline-course-idb-v1',STORE='snapshot',KEY='bundle',LEGACY='nihongo-offline-course-v1';
const empty=()=>({format:'nihongo-offline-course',version:1,packs:[],events:[]});
const bytes=value=>new TextEncoder().encode(value).length;
function checked(value){const result=validateCourseBundle(value);if(bytes(JSON.stringify(result))>1024*1024)throw new RangeError('Course storage full');return result;}
export async function createCourseIdb(storage,indexedDB,fetcher){
 const db=await new Promise((resolve,reject)=>{const request=indexedDB.open(DB,1);request.onupgradeneeded=()=>request.result.createObjectStore(STORE);request.onerror=()=>reject(request.error);request.onblocked=()=>reject(new Error('Database blocked'));request.onsuccess=()=>resolve(request.result);});
 db.onversionchange=()=>db.close();let cache=empty();
 function legacy(){if(storage.getItem(LEGACY)!==null)throw new Error('Legacy course copy exists');}
 function transaction(mode,action){return new Promise((resolve,reject)=>{const tx=db.transaction(STORE,mode),store=tx.objectStore(STORE),request=store.get(KEY);let output,next;
  request.onsuccess=()=>{try{const data=checked(request.result ?? empty());const result=action(data);output=result.output;next=checked(result.data);if(mode==='readwrite'){legacy();store.put(next,KEY);}}catch(error){output=error;tx.abort();}};
  tx.oncomplete=()=>{cache=next;resolve(output);};tx.onerror=()=>reject(tx.error || output || new Error('Transaction failed'));tx.onabort=()=>reject(output instanceof Error?output:tx.error || new Error('Transaction aborted'));
 });}
 const readLatest=()=>transaction('readonly',data=>({data,output:data}));
 const mutate=fn=>transaction('readwrite',data=>{legacy();return fn(data);});
 const api={mode:'idb',read:()=>structuredClone(cache),refresh:readLatest,
  async save(lessonId){legacy();const response=await fetcher(`/api/v1/lesson?lesson=${encodeURIComponent(lessonId)}`,{cache:'no-store'});if(!response.ok)throw new Error('Lesson unavailable');const pack=projectCourse(await response.json());if(pack.id!==lessonId)throw new Error('Lesson mismatch');return mutate(data=>{const old=data.packs.find(item=>item.id===pack.id);if(old && JSON.stringify(old)!==JSON.stringify(pack) && data.events.some(event=>event.lessonId===pack.id))throw new Error('Pending attempts prevent replacement');data.packs=data.packs.filter(item=>item.id!==pack.id);data.packs.push(pack);return {data,output:pack};});},
  async remove(lessonId){return mutate(data=>{if(data.events.some(item=>item.lessonId===lessonId))throw new Error('Pending attempts');data.packs=data.packs.filter(item=>item.id!==lessonId);return {data};});},
  async enqueue(input,lesson){return mutate(data=>{const pack=data.packs.find(item=>item.id===lesson.id);if(!pack || JSON.stringify(pack)!==JSON.stringify(projectCourse({lesson})))throw new Error('Saved lesson changed');const exercise=pack.exercises.find(item=>item.id===input.exerciseId);if(!exercise || typeof input.clientId!=='string' || !/^[A-Za-z0-9_-]{1,128}$/.test(input.clientId) || typeof input.answer!=='string' || !input.answer.trim() || input.answer.length>500 || (exercise.type==='choice' && !exercise.options.includes(input.answer)))throw new RangeError('Invalid answer');
   const old=data.events.find(item=>item.clientId===input.clientId);if(old){if(old.lessonId!==pack.id || old.exerciseId!==exercise.id || old.answer!==input.answer || old.expectedLessonVersion!==pack.version)throw new Error('Attempt conflict');return {data,output:old};}
   const event={clientId:input.clientId,exerciseId:exercise.id,answer:input.answer,lessonId:pack.id,expectedLessonVersion:pack.version,queuedAt:Math.max(Date.now(),...data.events.map(item=>item.queuedAt+1)),status:'pending'};data.events.push(event);return {data,output:event};});},
  async export(){const data=await readLatest();return JSON.stringify(data);},
  async restore(raw){const incoming=decodeCourseBackup(raw);return mutate(data=>{const known=new Set(data.events.map(item=>item.clientId));const merged=mergeCourseBackup(data,incoming);merged.events=merged.events.map(event=>!known.has(event.clientId) && event.status==='pending'?{...event,status:'held'}:event);return {data:merged,output:merged};});},
  async removeEvents(ids){if(!Array.isArray(ids) || !ids.every(item=>typeof item==='string' && /^[A-Za-z0-9_-]{1,128}$/.test(item)))throw new RangeError('Invalid IDs');return mutate(data=>{const selected=new Set(ids);data.events=data.events.filter(event=>!selected.has(event.clientId));return {data};});},
  async replay(){legacy();let sent=0,blocked=false;const initial=await readLatest();const selected=[...initial.events].sort((a,b)=>a.queuedAt-b.queuedAt || a.clientId.localeCompare(b.clientId)).filter(item=>item.status==='pending'||item.status==='held');
   for(const event of selected){const current=await readLatest(),prior=current.events.find(item=>item.clientId===event.clientId);if(!prior || JSON.stringify(prior)!==JSON.stringify(event))continue;
    const {clientId,exerciseId,answer,lessonId,expectedLessonVersion}=event;let response;try{response=await fetcher('/api/v1/lesson/attempt',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({clientId,exerciseId,answer,lessonId,expectedLessonVersion})});}catch{return {sent,offline:true};}
    let action;if(response.status===400 || response.status===409){action='blocked';blocked=true;}else if(!response.ok)return {sent,offline:true};else{let result;try{result=await response.json();}catch{return {sent,offline:true};}if(result?.attempt?.clientId!==clientId || result.attempt.lessonId!==lessonId || result.attempt.lessonVersion!==expectedLessonVersion || result.attempt.exerciseId!==exerciseId || result.attempt.answer!==answer)return {sent,offline:true};action='remove';}
    const changed=await mutate(current=>{const found=current.events.find(item=>item.clientId===clientId);if(!found || JSON.stringify(found)!==JSON.stringify(event))return {data:current,output:false};if(action==='blocked')found.status='blocked';else current.events=current.events.filter(item=>item.clientId!==clientId);return {data:current,output:true};});if(changed && action==='remove')sent++;
   }const current=await readLatest();return blocked || current.events.some(item=>item.status==='blocked')?{sent,blocked:true}:{sent};
  },close:()=>db.close()};
 await readLatest();return api;
}
