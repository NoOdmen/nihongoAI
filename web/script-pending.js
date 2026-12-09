import {withOfflineLock,offlineLockAvailable} from './offline.js';
const KEYS={kana:'nihongo-kana-pending-v1',kanji:'nihongo-kanji-pending-v1'};
const kanaBasic={hiragana:'あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをんがぎぐげござじずぜぞだぢづでどばびぶべぼぱぴぷぺぽ',katakana:'アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲンガギグゲゴザジズゼゾダヂヅデドバビブベボパピプペポ'};
const kanaStems={hiragana:'きしちにひみりぎじびぴ',katakana:'キシチニヒミリギジビピ'};
const kanaReadings=new Set('a i u e o ka ki ku ke ko sa shi su se so ta chi tsu te to na ni nu ne no ha hi fu he ho ma mi mu me mo ya yu yo ra ri ru re ro wa wo n ga gi gu ge go za ji zu ze zo da de do ba bi bu be bo pa pi pu pe po kya kyu kyo sha shu sho cha chu cho nya nyu nyo hya hyu hyo mya myu myo rya ryu ryo gya gyu gyo ja ju jo bya byu byo pya pyu pyo'.split(' '));
const kanjiIds=['hon','neko','mizu','watashi','ue','shita','tsukue','kami'];
const kanjiReadings=['ほん','ねこ','みず','わたし','うえ','した','つくえ','かみ'];
const id=value=>typeof value==='string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const exact=(value,keys)=>value && typeof value==='object' && !Array.isArray(value) && Object.keys(value).length===keys.length && keys.every(k=>Object.hasOwn(value,k));
export function validatePending(type,value){
 if(value===null)return null;const fields=type==='kana'?['clientId','script','character','answer']:type==='kanji'?['clientId','wordId','answer']:null;
 if(!fields || !(exact(value,fields) || (exact(value,[...fields,'held']) && value.held===true)) || !id(value.clientId))throw new RangeError('Invalid pending attempt');
 if(type==='kana'){
  if(!Object.hasOwn(kanaBasic,value.script) || typeof value.character!=='string' || typeof value.answer!=='string' || !kanaReadings.has(value.answer))throw new RangeError('Invalid kana attempt');
  const chars=Array.from(value.character),small=value.script==='hiragana'?'ゃゅょ':'ャュョ';if(!(chars.length===1 && kanaBasic[value.script].includes(chars[0])) && !(chars.length===2 && kanaStems[value.script].includes(chars[0]) && small.includes(chars[1])))throw new RangeError('Invalid kana character');
 }else if(!kanjiIds.includes(value.wordId) || !kanjiReadings.includes(value.answer))throw new RangeError('Invalid kanji attempt');
 return value;
}
function read(storage,type){const raw=storage.getItem(KEYS[type]);if(raw===null)return null;let value;try{value=JSON.parse(raw);}catch{throw new RangeError('Invalid pending JSON');}return validatePending(type,value);}
export function encodePendingTransfer(storage){return JSON.stringify({format:'nihongo-script-pending',version:1,kana:read(storage,'kana'),kanji:read(storage,'kanji')});}
export function decodePendingTransfer(raw){if(typeof raw!=='string' || new TextEncoder().encode(raw).length>4096)throw new RangeError('Invalid pending backup size');let value;try{value=JSON.parse(raw);}catch{throw new RangeError('Invalid pending backup');}if(!exact(value,['format','version','kana','kanji']) || value.format!=='nihongo-script-pending' || value.version!==1)throw new RangeError('Invalid pending backup');validatePending('kana',value.kana);validatePending('kanji',value.kanji);return value;}
export async function restorePendingTransfer(storage,raw){const incoming=decodePendingTransfer(raw);return withOfflineLock(()=>{const writes=[],report={added:0,same:0,conflicts:0};for(const type of ['kana','kanji']){const current=read(storage,type),value=incoming[type];if(!value)continue;if(current){const fields=type==='kana'?['clientId','script','character','answer']:['clientId','wordId','answer'];if(fields.every(k=>current[k]===value[k]))report.same++;else report.conflicts++;continue;}writes.push([KEYS[type],JSON.stringify({...value,held:true})]);}
 const done=[];try{for(const [key,value] of writes){if(storage.getItem(key)!==null)throw new Error('Pending changed');storage.setItem(key,value);done.push([key,value]);report.added++;}}catch(error){let failed=false;for(const [key,value] of done.reverse())try{if(storage.getItem(key)===value)storage.removeItem(key);else failed=true;}catch{failed=true;}if(failed)throw new Error('Rollback failed');throw error;}return report;},true);}
export function pendingHistoryStatus(type,pending,attempts){
 if(!pending || !Array.isArray(attempts))return 'missing';
 const fields=type==='kana'?['script','character','answer']:type==='kanji'?['wordId','answer']:null;if(!fields)throw new RangeError('Invalid type');
 const matches=attempts.filter(item=>item.clientId===pending.clientId);if(!matches.length)return 'missing';return matches.every(item=>fields.every(field=>item[field]===pending[field]))?'confirmed':'conflict';
}
export async function writePending(storage,type,expectedRaw,value){
 if(!Object.hasOwn(KEYS,type))throw new RangeError('Invalid type');if(value!==null)validatePending(type,value);
 const write=()=>{if(storage.getItem(KEYS[type])!==expectedRaw)throw new Error('Pending changed in another tab');if(value===null){storage.removeItem(KEYS[type]);return null;}const raw=JSON.stringify(value);storage.setItem(KEYS[type],raw);return raw;};
 return offlineLockAvailable()?withOfflineLock(write,true):write();
}
