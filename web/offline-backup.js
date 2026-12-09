import {projectPilot,supportedPilotVersion} from './offline.js';
import {selectedCard} from './offline-reviews.js';
const MAX_BYTES=1024*1024, MAX_ATTEMPTS=1000, MAX_CARDS=10;
const id=value=>typeof value==='string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const hash=value=>typeof value==='string' && /^[a-f0-9]{64}$/.test(value);
const cardId=value=>typeof value==='string' && value.length>0 && value.length<=256;
const exact=(object,keys)=>object && typeof object==='object' && !Array.isArray(object) && Object.keys(object).every(key=>keys.includes(key)) && keys.every(key=>Object.hasOwn(object,key));
function attempt(value) {
 const keys=['clientId','exerciseId','answer','lessonId','expectedLessonVersion','queuedAt','status'];
 if(!exact(value,keys)||!id(value.clientId)||!['choice','open','review'].includes(value.exerciseId)||typeof value.answer!=='string'||!value.answer.trim()||value.answer.length>500||value.lessonId!=='desuka-prototype'||!supportedPilotVersion(value.expectedLessonVersion)||!Number.isSafeInteger(value.queuedAt)||value.queuedAt<0||!['pending','blocked','held'].includes(value.status))throw new RangeError('Invalid lesson event');
 return Object.fromEntries(keys.map(key=>[key,value[key]]));
}
function review(value) {
 const keys=['clientId','cardId','expectedCardVersion','expectedScheduleRevision','rating','createdAt','status'];
 if(!exact(value,keys)||!id(value.clientId)||!cardId(value.cardId)||!hash(value.expectedCardVersion)||!hash(value.expectedScheduleRevision)||!['again','hard','good','easy'].includes(value.rating)||!Number.isSafeInteger(value.createdAt)||value.createdAt<0||!['pending','blocked','held'].includes(value.status))throw new RangeError('Invalid review event');
 return Object.fromEntries(keys.map(key=>[key,value[key]]));
}
function card(value) {
 const keys=['id','version','scheduleRevision','deck','front','back','used'];
 if(!exact(value,keys)||typeof value.used!=='boolean')throw new RangeError('Invalid selected card');
 return {...selectedCard(value),used:value.used};
}
function unique(items,key) {const seen=new Set();for(const item of items){if(seen.has(item[key]))throw new RangeError('Duplicate ID');seen.add(item[key]);}}
function parseBundle(bundle) {
 if(!exact(bundle,['format','version','pilot','lessonEvents','cards','reviewEvents'])||bundle.format!=='nihongo-offline-pending'||bundle.version!==1||!Array.isArray(bundle.lessonEvents)||bundle.lessonEvents.length>MAX_ATTEMPTS||!Array.isArray(bundle.cards)||bundle.cards.length>MAX_CARDS||!Array.isArray(bundle.reviewEvents)||bundle.reviewEvents.length>MAX_CARDS)throw new RangeError('Invalid backup');
 const pilot=bundle.pilot===null?null:projectPilot({lesson:bundle.pilot});
 // Reject undocumented data rather than copying it to the exported archive.
 if(bundle.pilot!==null && (!exact(bundle.pilot,['exercises','id','version','title','goal','prerequisite','provenance','explanation','examples']) || !bundle.pilot.examples.every(item=>exact(item,['japanese','reading','translation'])) || !bundle.pilot.exercises.every(item=>exact(item,item.type==='choice'?['id','type','prompt','options']:['id','type','prompt'])))) throw new RangeError('Invalid pilot projection');
 const lessonEvents=bundle.lessonEvents.map(attempt),cards=bundle.cards.map(card),reviewEvents=bundle.reviewEvents.map(review);
 unique(lessonEvents,'clientId');unique(cards,'id');unique(reviewEvents,'clientId');unique(reviewEvents,'cardId');
 const byCard=new Map(cards.map(item=>[item.id,item]));
 for(const event of reviewEvents){const entry=byCard.get(event.cardId);if(!entry||entry.used||entry.version!==event.expectedCardVersion||entry.scheduleRevision!==event.expectedScheduleRevision)throw new RangeError('Review card mismatch');}
 return {format:'nihongo-offline-pending',version:1,pilot,lessonEvents,cards,reviewEvents};
}
export function encodeOfflineBackup(data) {
 const bundle=parseBundle({format:'nihongo-offline-pending',version:1,...data});const json=JSON.stringify(bundle);
 if(new TextEncoder().encode(json).length>MAX_BYTES)throw new RangeError('Backup too large');return json;
}
export function decodeOfflineBackup(text) {
 if(typeof text!=='string'||new TextEncoder().encode(text).length>MAX_BYTES)throw new RangeError('Backup too large');
 let value;try{value=JSON.parse(text);}catch{throw new RangeError('Invalid JSON');}return parseBundle(value);
}
function compare(a,b) {return JSON.stringify(a)===JSON.stringify(b);}
export const holdRestoredEvents=events=>events.map(item=>item.status==='pending'?{...item,status:'held'}:item);
// Pure planning only: the caller must apply and report each independent store separately.
export function planOfflineRestore(text,current) {
 const backup=decodeOfflineBackup(text);
 const existing=parseBundle({format:'nihongo-offline-pending',version:1,...current});
 if(backup.pilot && existing.pilot && !compare(backup.pilot,existing.pilot))throw new Error('Pilot conflict');
 function additions(incoming,old,key) {
  const map=new Map(old.map(item=>[item[key],item])),result=[];
  for(const item of incoming){const found=map.get(item[key]);if(found && !compare(item,found)){const equivalent=key==='clientId' && ['pending','held'].includes(item.status) && ['pending','held'].includes(found.status) && compare({...item,status:'pending'},{...found,status:'pending'});if(!equivalent)throw new Error('Backup conflict');}if(!found)result.push(item);}
  return result;
 }
 const lessonEvents=additions(backup.lessonEvents,existing.lessonEvents,'clientId');
 const cards=additions(backup.cards,existing.cards,'id');
 const reviewEvents=additions(backup.reviewEvents,existing.reviewEvents,'clientId');
 const merged={pilot:existing.pilot||backup.pilot,lessonEvents:[...existing.lessonEvents,...lessonEvents],cards:[...existing.cards,...cards],reviewEvents:[...existing.reviewEvents,...reviewEvents]};
 // Enforce combined limits and cross-store uniqueness before any writes.
 parseBundle({format:'nihongo-offline-pending',version:1,...merged});
 return {pilot:existing.pilot?null:backup.pilot,lessonEvents,cards,reviewEvents};
}
