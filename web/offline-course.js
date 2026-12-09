import { withOfflineLock } from './offline.js';
const KEY='nihongo-offline-course-v1';
const FORMAT='nihongo-offline-course';
const MAX_BYTES=1024*1024,MAX_PACKS=50,MAX_EVENTS=1000;
const id=value=>typeof value==='string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const courseId=value=>id(value) && value.startsWith('starter-');
const text=(value,max=4000)=>typeof value==='string' && value.length<=max;
const exact=(value,keys)=>value && typeof value==='object' && !Array.isArray(value) && Object.keys(value).length===keys.length && keys.every(key=>Object.hasOwn(value,key));
const bytes=value=>new TextEncoder().encode(value).length;

// Only the public lesson projection is saved; answers, attempts and sources are excluded.
export function projectCourse(data) {
 const lesson=data?.lesson;
 if(!lesson || !courseId(lesson.id) || !text(lesson.version,64) || !lesson.version || !['title','goal','provenance','explanation'].every(key=>text(lesson[key])) || !Array.isArray(lesson.examples) || lesson.examples.length>10 || !lesson.examples.every(item=>item && ['japanese','reading','translation'].every(key=>text(item[key]))) || !Array.isArray(lesson.exercises) || lesson.exercises.length<1 || lesson.exercises.length>30) throw new RangeError('Unsupported course lesson');
 const seen=new Set();
 const exercises=lesson.exercises.map(exercise=>{
  if(!exercise || !id(exercise.id) || seen.has(exercise.id) || !['choice','input'].includes(exercise.type) || !text(exercise.prompt) || !exercise.prompt.trim())throw new RangeError('Invalid course exercise');
  seen.add(exercise.id);
  if(exercise.type==='choice' && (!Array.isArray(exercise.options) || exercise.options.length<2 || exercise.options.length>10 || !exercise.options.every(option=>text(option,500) && option.trim()) || new Set(exercise.options).size!==exercise.options.length))throw new RangeError('Invalid choices');
  return {id:exercise.id,type:exercise.type,prompt:exercise.prompt,...(exercise.type==='choice'?{options:[...exercise.options]}:{})};
 });
 const optional=key=>Array.isArray(lesson[key]) && lesson[key].length<=50 && lesson[key].every(value=>text(value,500)) ? [...lesson[key]] : [];
 return {id:lesson.id,version:lesson.version,title:lesson.title,goal:lesson.goal,provenance:lesson.provenance,explanation:lesson.explanation,grammar:optional('grammar'),vocabulary:optional('vocabulary'),examples:lesson.examples.map(({japanese,reading,translation})=>({japanese,reading,translation})),exercises};
}
function validateEvent(value) {
 const keys=['clientId','exerciseId','answer','lessonId','expectedLessonVersion','queuedAt','status'];
 if(!exact(value,keys)||!id(value.clientId)||!id(value.exerciseId)||!courseId(value.lessonId)||!text(value.expectedLessonVersion,64)||!value.expectedLessonVersion||!text(value.answer,500)||!value.answer.trim()||!Number.isSafeInteger(value.queuedAt)||value.queuedAt<0||!['pending','blocked','held'].includes(value.status))throw new RangeError('Invalid course event');
 return Object.fromEntries(keys.map(key=>[key,value[key]]));
}
export function validateCourseBundle(value) {
 if(!exact(value,['format','version','packs','events'])||value.format!==FORMAT||value.version!==1||!Array.isArray(value.packs)||value.packs.length>MAX_PACKS||!Array.isArray(value.events)||value.events.length>MAX_EVENTS)throw new RangeError('Invalid course backup');
 const packs=value.packs.map(pack=>{
  if(!exact(pack,['id','version','title','goal','provenance','explanation','grammar','vocabulary','examples','exercises']))throw new RangeError('Invalid pack');
  const projected=projectCourse({lesson:pack});
  if(JSON.stringify(projected)!==JSON.stringify(pack))throw new RangeError('Unexpected pack data');
  return projected;
 });
 const events=value.events.map(validateEvent);
 if(new Set(packs.map(pack=>pack.id)).size!==packs.length || new Set(events.map(event=>event.clientId)).size!==events.length)throw new RangeError('Duplicate ID');
 for(const event of events) {
  const pack=packs.find(item=>item.id===event.lessonId && item.version===event.expectedLessonVersion);
  const exercise=pack?.exercises.find(item=>item.id===event.exerciseId);
  if(!exercise || (exercise.type==='choice' && !exercise.options.includes(event.answer)))throw new RangeError('Event does not match saved pack');
 }
 return {format:FORMAT,version:1,packs,events};
}
export function decodeCourseBackup(raw) {
 if(typeof raw!=='string'||bytes(raw)>MAX_BYTES)throw new RangeError('Course backup too large');
 let value;try{value=JSON.parse(raw);}catch{throw new RangeError('Invalid JSON');}
 return validateCourseBundle(value);
}
export function mergeCourseBackup(current,incoming) {
 const old=validateCourseBundle(current),other=validateCourseBundle(incoming);
 const merge=(a,b,key)=>{const map=new Map(a.map(item=>[item[key],item]));for(const item of b){const previous=map.get(item[key]);
   const sameHeldEvent=key==='clientId' && previous && ['pending','held'].includes(previous.status) && ['pending','held'].includes(item.status) && JSON.stringify({...previous,status:'pending'})===JSON.stringify({...item,status:'pending'});
   if(previous && JSON.stringify(previous)!==JSON.stringify(item) && !sameHeldEvent)throw new Error('Course backup conflict');if(!previous)map.set(item[key],item);}return [...map.values()];};
 const merged={format:FORMAT,version:1,packs:merge(old.packs,other.packs,'id'),events:merge(old.events,other.events,'clientId')};
 return validateCourseBundle(merged);
}
export function courseAttemptId(previous,queued,answer,createId) {
 if(previous?.answer===answer)return previous.clientId;
 if(queued?.answer===answer)return queued.clientId;
 return createId();
}
export function pendingForExercise(bundle,lessonId,version,exerciseId) {
 const events=validateCourseBundle(bundle).events.filter(item=>item.lessonId===lessonId && item.expectedLessonVersion===version && item.exerciseId===exerciseId);
 return events.sort((a,b)=>a.queuedAt-b.queuedAt || a.clientId.localeCompare(b.clientId)).at(-1) ?? null;
}
export function createCourseOffline(storage,fetcher) {
 const empty=()=>({format:FORMAT,version:1,packs:[],events:[]});
 const read=()=>{const raw=storage.getItem(KEY);return raw===null?empty():decodeCourseBackup(raw);};
 const write=bundle=>{const json=JSON.stringify(validateCourseBundle(bundle));if(bytes(json)>MAX_BYTES)throw new RangeError('Course storage full');storage.setItem(KEY,json);};
 const locked=action=>withOfflineLock(action,true);
 return {
  read,
  async save(lessonId) {
   if(!courseId(lessonId))throw new RangeError('Invalid course lesson');
   const response=await fetcher(`/api/v1/lesson?lesson=${encodeURIComponent(lessonId)}`,{cache:'no-store'});
   if(!response.ok)throw new Error('Lesson unavailable');
   const pack=projectCourse(await response.json());if(pack.id!==lessonId)throw new Error('Lesson mismatch');
   return locked(()=>{const data=read();const old=data.packs.find(item=>item.id===pack.id);
    if(old && JSON.stringify(old)!==JSON.stringify(pack) && data.events.some(event=>event.lessonId===pack.id))throw new Error('Pending attempts prevent replacement');
    data.packs=data.packs.filter(item=>item.id!==pack.id);data.packs.push(pack);write(data);return pack;});
  },
  async remove(lessonId) {return locked(()=>{const data=read();if(data.events.some(item=>item.lessonId===lessonId))throw new Error('Pending attempts');data.packs=data.packs.filter(item=>item.id!==lessonId);write(data);});},
  async enqueue(input,lesson) {return locked(()=>{
   const data=read(),pack=data.packs.find(item=>item.id===lesson.id);
   if(!pack || JSON.stringify(pack)!==JSON.stringify(projectCourse({lesson})))throw new Error('Saved lesson changed');
   const exercise=pack.exercises.find(item=>item.id===input.exerciseId);
   if(!exercise || !id(input.clientId) || !text(input.answer,500) || !input.answer.trim() || (exercise.type==='choice' && !exercise.options.includes(input.answer)))throw new RangeError('Invalid answer');
   const old=data.events.find(item=>item.clientId===input.clientId);
   if(old){if(old.lessonId!==pack.id || old.exerciseId!==exercise.id || old.answer!==input.answer || old.expectedLessonVersion!==pack.version)throw new Error('Attempt conflict');return old;}
   const event={clientId:input.clientId,exerciseId:exercise.id,answer:input.answer,lessonId:pack.id,expectedLessonVersion:pack.version,queuedAt:Math.max(Date.now(),...data.events.map(item=>item.queuedAt+1)),status:'pending'};
   data.events.push(event);write(data);return event;
  });},
  async replay({includeHeld=false}={}) {return locked(async()=>{
   let sent=0;
   while(true){
    const data=read(),events=[...data.events].sort((a,b)=>a.queuedAt-b.queuedAt || a.clientId.localeCompare(b.clientId));
    const event=events.find(item=>item.status==='pending' || (includeHeld && item.status==='held'));
    if(!event) {const result={sent};if(events.some(item=>item.status==='blocked'))result.blocked=true;if(events.some(item=>item.status==='held'))result.held=true;return result;}
    const {clientId,exerciseId,answer,lessonId,expectedLessonVersion}=event;
    let response;try {response=await fetcher('/api/v1/lesson/attempt',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({clientId,exerciseId,answer,lessonId,expectedLessonVersion})});}catch{return {sent,offline:true};}
    if(response.status===400 || response.status===409){event.status='blocked';write(data);continue;}
    if(!response.ok)return {sent,offline:true};
    let result;try{result=await response.json();}catch{return {sent,offline:true};}
    if(result?.attempt?.clientId!==clientId || result.attempt.lessonId!==lessonId || result.attempt.lessonVersion!==expectedLessonVersion)return {sent,offline:true};
    data.events=data.events.filter(item=>item.clientId!==clientId);write(data);sent++;
   }
  });},
  async removeEvents(ids) {return locked(()=>{
   if(!Array.isArray(ids) || !ids.every(id))throw new RangeError('Invalid event IDs');
   const data=read(),selected=new Set(ids);data.events=data.events.filter(event=>!selected.has(event.clientId));write(data);
  });},
  async export() {return locked(()=>{const raw=JSON.stringify(read());if(bytes(raw)>MAX_BYTES)throw new RangeError('Course backup too large');return raw;});},
  async restore(raw) {const incoming=decodeCourseBackup(raw);return locked(()=>{
   const current=read(),existing=new Set(current.events.map(event=>event.clientId));
   const merged=mergeCourseBackup(current,incoming);
   merged.events=merged.events.map(event=>!existing.has(event.clientId) && event.status==='pending' ? {...event,status:'held'} : event);
   write(merged);return merged;
  });},
 };
}

// A separate practice package keeps the established course backup format unchanged.
const PRACTICE_KEY='nihongo-offline-chapter-practice-v1';
function practiceBundle(value) {
 if(!exact(value,['version','packs','events']) || value.version!==1 || !Array.isArray(value.packs) || value.packs.length>50 || !Array.isArray(value.events) || value.events.length>1000)throw new RangeError('Invalid practice storage');
 const chapters=new Set(),tasks=new Set();
 for(const pack of value.packs){
  if(!exact(pack,['chapterId','tasks']) || !id(pack.chapterId) || chapters.has(pack.chapterId) || !Array.isArray(pack.tasks) || !pack.tasks.length || pack.tasks.length>30)throw new RangeError('Invalid practice pack');chapters.add(pack.chapterId);
  for(const task of pack.tasks){if(!exact(task,['id','version','prompt','hint']) || !id(task.id) || tasks.has(task.id) || !text(task.version,64) || !task.version || !text(task.prompt) || !task.prompt.trim() || !text(task.hint) || !task.hint.trim())throw new RangeError('Invalid practice task');tasks.add(task.id);}
 }
 const ids=new Set();for(const event of value.events){
  if(!exact(event,['clientId','chapterId','taskId','expectedVersion','answer','hintUsed','status']) || !id(event.clientId) || ids.has(event.clientId) || !id(event.chapterId) || !id(event.taskId) || !text(event.expectedVersion,64) || !event.expectedVersion || !text(event.answer,500) || !event.answer.trim() || typeof event.hintUsed!=='boolean' || !['pending','blocked'].includes(event.status))throw new RangeError('Invalid practice event');
  const pack=value.packs.find(p=>p.chapterId===event.chapterId);if(!pack)throw new RangeError('Practice chapter missing');const task=pack.tasks.find(t=>t.id===event.taskId);if(event.status==='pending' && (!task || task.version!==event.expectedVersion))throw new RangeError('Practice version mismatch');ids.add(event.clientId);
 }
 return value;
}
const PRACTICE_FORMAT='nihongo-offline-chapter-practice';
const canonical=value=>Array.isArray(value)?value.map(canonical):value && typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
const samePractice=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
export function decodePracticeBackup(raw) {
 if(typeof raw!=='string' || bytes(raw)>MAX_BYTES)throw new RangeError('Practice backup too large');
 let value;try{value=JSON.parse(raw);}catch{throw new RangeError('Invalid JSON');}
 if(!exact(value,['format','version','packs','events']) || value.format!==PRACTICE_FORMAT)throw new RangeError('Invalid practice backup');
 return practiceBundle({version:value.version,packs:value.packs,events:value.events});
}
export function mergePracticeBackup(current,incoming) {
 const old=practiceBundle(current),other=practiceBundle(incoming);
 const packs=old.packs.map(p=>p),events=old.events.map(e=>({...e}));
 for(const pack of other.packs){const existing=packs.find(p=>p.chapterId===pack.chapterId);if(existing && !samePractice(existing,pack))throw new Error('Practice pack conflict');if(!existing)packs.push(pack);}
 for(const event of other.events){const existing=events.find(e=>e.clientId===event.clientId);
  if(existing){if(!samePractice({...existing,status:'pending'},{...event,status:'pending'}))throw new Error('Practice event conflict');if(event.status==='blocked')existing.status='blocked';}
  else events.push({...event});
 }
 return practiceBundle({version:1,packs,events});
}
export function createPracticeOffline(storage,fetcher) {
 const read=()=>{const raw=storage.getItem(PRACTICE_KEY);if(raw===null)return {version:1,packs:[],events:[]};if(bytes(raw)>MAX_BYTES)throw new RangeError('Storage too large');return practiceBundle(JSON.parse(raw));};
 const write=data=>{const raw=JSON.stringify(practiceBundle(data));if(bytes(raw)>MAX_BYTES)throw new RangeError('Storage too large');storage.setItem(PRACTICE_KEY,raw);};
 const locked=fn=>withOfflineLock(fn,true);
 return {read,
  async save(chapterId){if(!id(chapterId))throw new RangeError('Invalid chapter');const response=await fetcher(`/api/v1/chapter-practice/offline?chapterId=${encodeURIComponent(chapterId)}`,{cache:'no-store'});if(!response.ok)throw new Error('Unavailable');const pack=await response.json();if(pack.chapterId!==chapterId)throw new Error('Mismatch');practiceBundle({version:1,packs:[pack],events:[]});return locked(()=>{const data=read(),old=data.packs.find(p=>p.chapterId===chapterId);if(old && data.events.some(e=>e.chapterId===chapterId && e.status==='pending' && !samePractice(old.tasks.find(t=>t.id===e.taskId),pack.tasks.find(t=>t.id===e.taskId))))throw new Error('Pending attempts');data.packs=data.packs.filter(p=>p.chapterId!==chapterId);data.packs.push(pack);write(data);return pack;});},
  async enqueue(event){return locked(()=>{const data=read(),old=data.events.find(e=>e.clientId===event.clientId);if(old){if(JSON.stringify({...old,status:'pending'})!==JSON.stringify({...event,status:'pending'}))throw new Error('Attempt conflict');return old;}const duplicate=data.events.find(e=>e.status==='pending' && e.chapterId===event.chapterId && e.taskId===event.taskId && e.expectedVersion===event.expectedVersion && e.answer===event.answer);if(duplicate)return duplicate;data.events.push({...event,status:'pending'});write(data);return data.events.at(-1);});},
  async export(){return locked(()=>{const data=read();const raw=JSON.stringify({format:PRACTICE_FORMAT,...data});decodePracticeBackup(raw);return raw;});},
  async restore(raw){const incoming=decodePracticeBackup(raw);return locked(()=>{const current=read(),merged=mergePracticeBackup(current,incoming);const report={packs:merged.packs.length-current.packs.length,events:merged.events.length-current.events.length};write(merged);return report;});},
  async replay(){return locked(async()=>{let sent=0,blocked=0;for(const event of read().events.filter(e=>e.status==='pending')){
   const request={clientId:event.clientId,taskId:event.taskId,expectedVersion:event.expectedVersion};
   for(const path of event.hintUsed?['hint','attempt']:['attempt']){let response;try{response=await fetcher(`/api/v1/chapter-practice/${path}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(path==='hint'?request:{...request,answer:event.answer})});}catch{return {sent,blocked,offline:true};}
    if(response.status===400 || response.status===409){const data=read();data.events.find(e=>e.clientId===event.clientId).status='blocked';write(data);blocked++;break;}
    if(!response.ok)return {sent,blocked,error:true};let result;try{result=await response.json();}catch{return {sent,blocked,error:true};}
    if(path==='attempt'){if(result?.attempt?.clientId!==event.clientId || result.attempt.taskId!==event.taskId || result.attempt.version!==event.expectedVersion || result.attempt.answer!==event.answer)return {sent,blocked,error:true};const data=read();data.events=data.events.filter(e=>e.clientId!==event.clientId);write(data);sent++;}
   }
  }return {sent,blocked};});}
 };
}
