import {decodeOfflineBackup,encodeOfflineBackup} from './offline-backup.js';
import {decodeCourseBackup,decodePracticeBackup} from './offline-course.js';
import {decodeDialogueBackup} from './dialogue-backup.js';
import {decodeListeningBackup} from './listening-backup.js';
import {decodePendingTransfer} from './script-pending.js';
const FORMAT='nihongo-browser-transfer',MAX_BYTES=4*1024*1024;
const names=['pilot','course','practice','dialogue','listening'],namesV2=[...names,'scripts'];
const validators=[decodeOfflineBackup,decodeCourseBackup,decodePracticeBackup,decodeDialogueBackup,decodeListeningBackup];
const exact=(value,keys)=>value && typeof value==='object' && !Array.isArray(value) && Object.keys(value).length===keys.length && keys.every(key=>Object.hasOwn(value,key));
const bytes=value=>new TextEncoder().encode(value).length;
export function decodeBrowserTransfer(raw){
 if(typeof raw!=='string' || bytes(raw)>MAX_BYTES)throw new RangeError('Transfer too large');let data;try{data=JSON.parse(raw);}catch{throw new RangeError('Invalid transfer JSON');}
 if(!exact(data,['format','version','parts']) || data.format!==FORMAT || ![1,2].includes(data.version) || !exact(data.parts,data.version===1?names:namesV2))throw new RangeError('Invalid transfer');
 const parts={};for(let index=0;index<names.length;index++){const name=names[index],value=JSON.stringify(data.parts[name]);validators[index](value);parts[name]=value;}if(data.version===2){parts.scripts=JSON.stringify(data.parts.scripts);decodePendingTransfer(parts.scripts);}
 return parts;
}
export function encodeBrowserTransfer(parts){
 const version=exact(parts,namesV2)?2:exact(parts,names)?1:0;if(!version)throw new RangeError('Invalid transfer parts');const objects={};
 for(let index=0;index<names.length;index++){const name=names[index];validators[index](parts[name]);objects[name]=JSON.parse(parts[name]);}
 if(version===2){decodePendingTransfer(parts.scripts);objects.scripts=JSON.parse(parts.scripts);}
 const raw=JSON.stringify({format:FORMAT,version,parts:objects});decodeBrowserTransfer(raw);return raw;
}

// The caller passes a fully validated container part and opens the corresponding
// existing transactional store. No lesson or localStorage state is changed.
export async function restoreTransactionalTransferPart(key,raw,openStore,assertCurrent=()=>{}){
 let payload=raw;
 if(key==='pilot') {const data=decodeOfflineBackup(raw);payload=encodeOfflineBackup({pilot:null,lessonEvents:[],cards:data.cards,reviewEvents:data.reviewEvents});}
 else if(key==='course')decodeCourseBackup(raw);
 else if(key==='practice')decodePracticeBackup(raw);
 else throw new RangeError('Unsupported transactional part');
 assertCurrent();const store=await openStore(key);
 try{assertCurrent();return await (key==='pilot'?store.restoreBackup(payload):store.restore(payload));}finally{store.close();}
}
