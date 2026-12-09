import {withOfflineLock} from './offline.js';
const FORMAT='nihongo-dialogue-pointers',MAX_BYTES=16384;
const scenarios={
 'water-at-class':{greeting:['hello','thanks','goodbye'],question:['water-question','water-statement','book-question']},
 'cafe-permission':{order:['one','one-kana','two'],socket:null},
 'station-route':{where:null,time:['minutes','minutes-kana','hours']},
 'introductions':{hello:['hello','thanks','goodbye'],name:null},
 'route-to-museum':{destination:null,transport:null,thanks:null},
 'meeting-time':{time:null,place:null,agree:null},
 'wrong-drink':{problem:null,ordered:null,request:null},
 'reschedule-appointment':{change:null,day:null,confirm:null},
 'address-procedure':{purpose:null,requirements:null,form:null}
};
const id=value=>typeof value==='string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const exact=(value,keys)=>value && typeof value==='object' && !Array.isArray(value) && Object.keys(value).length===keys.length && keys.every(key=>Object.hasOwn(value,key));
const bytes=value=>new TextEncoder().encode(value).length;
function keys(scenario){return scenario==='water-at-class'?['nihongo-dialogue-session-v1','nihongo-dialogue-pending-v1']:[`nihongo-dialogue-session-${scenario}-v1`,`nihongo-dialogue-pending-${scenario}-v1`];}
function validPending(value,scenario,sessionId){
 const fields=['sessionId','clientId','step','choice'];const legacy=scenario==='water-at-class' && exact(value,fields);
 if(!legacy && (!exact(value,[...fields,'scenarioId']) || value.scenarioId!==scenario))return false;
 if(value.sessionId!==sessionId || !id(value.clientId) || typeof value.step!=='string' || !Object.hasOwn(scenarios[scenario],value.step) || typeof value.choice!=='string' || !value.choice.trim() || value.choice.length>500)return false;
 const choices=scenarios[scenario][value.step];return choices===null || choices.includes(value.choice);
}
function samePending(a,b){return ['sessionId','clientId','step','choice','scenarioId'].every(key=>(a[key] ?? (key==='scenarioId'?'water-at-class':undefined))===(b[key] ?? (key==='scenarioId'?'water-at-class':undefined)));}
function validateRows(rows){
 if(!Array.isArray(rows) || rows.length>Object.keys(scenarios).length)throw new RangeError('Invalid dialogue backup');const seen=new Set(),sessionIds=new Set();
 for(const row of rows){if(!exact(row,['scenarioId','sessionId','pending']) || !Object.hasOwn(scenarios,row.scenarioId) || seen.has(row.scenarioId) || !id(row.sessionId) || sessionIds.has(row.sessionId) || (row.pending!==null && !validPending(row.pending,row.scenarioId,row.sessionId)))throw new RangeError('Invalid dialogue pointer');seen.add(row.scenarioId);sessionIds.add(row.sessionId);}
 return rows;
}
export function decodeDialogueBackup(raw){
 if(typeof raw!=='string' || bytes(raw)>MAX_BYTES)throw new RangeError('Invalid backup size');let value;try{value=JSON.parse(raw);}catch{throw new RangeError('Invalid JSON');}
 if(!exact(value,['format','version','sessions']) || value.format!==FORMAT || value.version!==1)throw new RangeError('Invalid dialogue backup');validateRows(value.sessions);return value;
}
function snapshot(storage){
 const rows=[];for(const scenarioId of Object.keys(scenarios)){const [sessionKey,pendingKey]=keys(scenarioId),sessionId=storage.getItem(sessionKey),raw=storage.getItem(pendingKey);
  if(sessionId===null && raw===null)continue;if(sessionId===null)throw new RangeError('Orphan pending dialogue');let pending=null;if(raw!==null){try{pending=JSON.parse(raw);}catch{throw new RangeError('Invalid pending dialogue');}if(pending===null)throw new RangeError('Invalid pending dialogue');}
  rows.push({scenarioId,sessionId,pending});
 }validateRows(rows);return rows;
}
export async function exportDialogueBackup(storage){return withOfflineLock(()=>{const raw=JSON.stringify({format:FORMAT,version:1,sessions:snapshot(storage)});decodeDialogueBackup(raw);return raw;},true);}
export async function restoreDialogueBackup(storage,raw){
 const incoming=decodeDialogueBackup(raw);return withOfflineLock(()=>{
  const existing=snapshot(storage),writes=[],report={sessionsAdded:0,pendingAdded:0,unchanged:0,conflicts:0};
  for(const row of incoming.sessions){const current=existing.find(item=>item.scenarioId===row.scenarioId);const [sessionKey,pendingKey]=keys(row.scenarioId);
   if(current && current.sessionId!==row.sessionId){report.conflicts++;continue;}
   if(!current && existing.some(item=>item.sessionId===row.sessionId)){report.conflicts++;continue;}
   if(!current){writes.push([sessionKey,row.sessionId]);report.sessionsAdded++;if(row.pending){writes.push([pendingKey,JSON.stringify(row.pending)]);report.pendingAdded++;}continue;}
   if(row.pending && current.pending && !samePending(row.pending,current.pending)){report.conflicts++;continue;}
   if(row.pending && !current.pending){writes.push([pendingKey,JSON.stringify(row.pending)]);report.pendingAdded++;}else report.unchanged++;
  }
  const done=[];try{for(const [key,value] of writes){if(storage.getItem(key)!==null)throw new Error('Storage changed');storage.setItem(key,value);done.push([key,value]);}}catch(error){let failed=false;for(const [key,value] of done.reverse()){try{if(storage.getItem(key)===value)storage.removeItem(key);else failed=true;}catch{failed=true;}}if(failed)throw new Error('Rollback failed');throw error;}return report;
 },true);
}
