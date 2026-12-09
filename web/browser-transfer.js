import {decodeOfflineBackup} from './offline-backup.js';
import {decodeCourseBackup,decodePracticeBackup} from './offline-course.js';
import {decodeDialogueBackup} from './dialogue-backup.js';
import {decodeListeningBackup} from './listening-backup.js';
const FORMAT='nihongo-browser-transfer',MAX_BYTES=4*1024*1024;
const names=['pilot','course','practice','dialogue','listening'];
const validators=[decodeOfflineBackup,decodeCourseBackup,decodePracticeBackup,decodeDialogueBackup,decodeListeningBackup];
const exact=(value,keys)=>value && typeof value==='object' && !Array.isArray(value) && Object.keys(value).length===keys.length && keys.every(key=>Object.hasOwn(value,key));
const bytes=value=>new TextEncoder().encode(value).length;
export function decodeBrowserTransfer(raw){
 if(typeof raw!=='string' || bytes(raw)>MAX_BYTES)throw new RangeError('Transfer too large');let data;try{data=JSON.parse(raw);}catch{throw new RangeError('Invalid transfer JSON');}
 if(!exact(data,['format','version','parts']) || data.format!==FORMAT || data.version!==1 || !exact(data.parts,names))throw new RangeError('Invalid transfer');
 const parts={};for(let index=0;index<names.length;index++){const name=names[index],value=JSON.stringify(data.parts[name]);validators[index](value);parts[name]=value;}
 return parts;
}
export function encodeBrowserTransfer(parts){
 if(!exact(parts,names))throw new RangeError('Invalid transfer parts');const objects={};
 for(let index=0;index<names.length;index++){const name=names[index];validators[index](parts[name]);objects[name]=JSON.parse(parts[name]);}
 const raw=JSON.stringify({format:FORMAT,version:1,parts:objects});decodeBrowserTransfer(raw);return raw;
}
