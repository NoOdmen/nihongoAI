const specs = [
 ['nihongo-listening-situation-v1','irodori-worksheet-x-03-1','choice',['introductions','directions','shopping']],
 ['nihongo-listening-self-assessment-v1','irodori-worksheet-x-03-1','assessment',['clear','partial','again']],
 ['nihongo-listening-origin-v1','irodori-worksheet-x-03-2','choice',['origin','price','owner']],
 ['nihongo-listening-irodori-detail-v1','irodori-x-03-2-country-v1','choice',['vietnam','japan','china']],
 ['nihongo-listening-irodori-name-v1','irodori-x-03-1-name-v1','choice',['marcia','anna','maria']],
 ['nihongo-listening-irodori-indonesia-v1','irodori-x-03-2-indonesia-v1','choice',['indonesia','vietnam','japan']],
 ['nihongo-listening-irodori-brazil-v1','irodori-x-03-2-brazil-v1','choice',['brazil','korea','vietnam']],
 ['nihongo-listening-irodori-sequence-v1','irodori-x-03-2-sequence-v1','choice',['indonesia-brazil','brazil-indonesia','vietnam-brazil','indonesia-vietnam']],
 ['nihongo-listening-dialogue-first-v1','irodori-x-03-1-dialogue-first-v1','choice',['tanaka','ton','marcia']],
 ['nihongo-listening-dialogue-second-v1','irodori-x-03-1-dialogue-second-v1','choice',['ton','tanaka','marcia']],
 ['nihongo-listening-dialogue-situation-v1','irodori-x-03-1-dialogue-situation-v1','choice',['tanaka','ton','both']],
 ['nihongo-listening-route-topic-v1','irodori-x-13-2-topic-v1','choice',['stops','food','names']],
 ['nihongo-listening-route-next-v1','irodori-x-13-2-next-v1','choice',['nishisawaguchi','sawaguchi','kurobane']],
 ['nihongo-listening-route-later-v1','irodori-x-13-2-later-v1','choice',['kitaurata','saki','honmiya']],
 ['nihongo-listening-detail-v1','original-library-hours-v1','choice',['9','8','10']],
];
const exact=(v,keys)=>v && typeof v==='object' && !Array.isArray(v) && Object.keys(v).length===keys.length && keys.every(k=>Object.hasOwn(v,k));
const valid=(v,s)=>exact(v,['exerciseId',s[2]]) && v.exerciseId===s[1] && s[3].includes(v[s[2]]);
const maxBytes=8192;
function parse(raw) {try{return JSON.parse(raw);}catch{throw new RangeError('Invalid JSON');}}
export function decodeListeningBackup(raw) {
 if(typeof raw!=='string' || new TextEncoder().encode(raw).length>maxBytes)throw new RangeError('Invalid size');
 const value=parse(raw);
 if(!exact(value,['format','version','results']) || value.format!=='nihongo-listening-results' || value.version!==1 || !Array.isArray(value.results) || value.results.length>specs.length)throw new RangeError('Invalid backup');
 const seen=new Set();
 for(const row of value.results){
  if(!exact(row,['key','value']) || seen.has(row.key))throw new RangeError('Invalid result');
  const spec=specs.find(s=>s[0]===row.key);if(!spec || !valid(row.value,spec))throw new RangeError('Invalid result');seen.add(row.key);
 }
 return value;
}
function snapshot(storage) {
 return specs.map(spec=>{
  const raw=storage.getItem(spec[0]);if(raw===null)return {spec,raw,value:null};
  const value=parse(raw);if(!valid(value,spec))throw new RangeError('Invalid stored result');return {spec,raw,value};
 });
}
export function encodeListeningBackup(storage) {
 const results=snapshot(storage).filter(item=>item.value).map(item=>({key:item.spec[0],value:item.value}));
 const raw=JSON.stringify({format:'nihongo-listening-results',version:1,results});decodeListeningBackup(raw);return raw;
}
export function restoreListeningBackup(storage,raw) {
 const incoming=decodeListeningBackup(raw),before=snapshot(storage);let added=0,same=0,conflicts=0;
 const additions=[];
 for(const row of incoming.results){const current=before.find(item=>item.spec[0]===row.key);
  if(current.value){if(current.value[current.spec[2]]===row.value[current.spec[2]])same++;else conflicts++;}
  else additions.push(row);
 }
 // Synchronous writes do not yield to another script in this tab. Roll back additions on failure.
 try {for(const row of additions){if(storage.getItem(row.key)!==null)throw new Error('Storage changed');storage.setItem(row.key,JSON.stringify(row.value));added++;}}
 catch(error){let rollbackFailed=false;for(const row of additions.slice(0,added)){try{storage.removeItem(row.key);}catch{rollbackFailed=true;}}if(rollbackFailed)throw new Error('Rollback failed');throw error;}
 return {added,same,conflicts};
}
