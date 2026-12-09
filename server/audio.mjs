import { readFile, lstat, realpath } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { createHash } from 'node:crypto';

const MAX_BYTES = 32 * 1024 * 1024;
const MIME = new Map([['audio/mpeg','mp3'],['audio/wav','wav']]);
const HASH = /^[a-f0-9]{64}$/;

// Registry is a local allow-list created only after source, rights, transcript
// and worksheet linkage have been independently verified. Inventory alone is not consent.
async function registry(dataRoot) {
  let value;
  try { value=JSON.parse(await readFile(resolve(dataRoot,'audio-playback.json'),'utf8')); }
  catch (error) {if (error.code==='ENOENT') return []; throw error;}
  if (!value || value.schema!==1 || !Array.isArray(value.items) || value.items.length>1000) throw new Error('Invalid audio registry');
  const ids=new Set();
  for (const item of value.items) {
    if (!item || !HASH.test(item.id) || ids.has(item.id) || !MIME.has(item.mime) || !Number.isSafeInteger(item.bytes) || item.bytes<1 || item.bytes>MAX_BYTES || typeof item.title!=='string' || !item.title.trim() || item.title.length>200 || typeof item.lessonId!=='string' || !/^[a-z0-9-]{1,100}$/.test(item.lessonId) || item.rights?.status!=='verified_local' || typeof item.rights?.evidence!=='string' || !item.rights.evidence.trim() || typeof item.worksheetEvidence!=='string' || !item.worksheetEvidence.trim() || typeof item.attribution!=='string' || !item.attribution.trim() || item.attribution.length>300 || !['https://www.irodori.jpf.go.jp/en/worksheet/audio/starter_01.html','https://www.irodori.jpf.go.jp/en/worksheet/audio/starter_03.html'].includes(item.sourceUrl)) throw new Error('Invalid audio registry entry');
    if(item.sourceUrl.endsWith('/starter_03.html') && item.id!=='6262b03f9a1fc4518889096db9471efa37a0d69999c70ecbda5f822c9362e453') throw new Error('Invalid audio source');
    if((item.lessonId==='irodori-starter-06' || item.id==='e66cc470123455beb29fcd127e368c8ef0bfa1ad1045e61fab59c611a670628d') && (item.lessonId!=='irodori-starter-06' || item.id!=='e66cc470123455beb29fcd127e368c8ef0bfa1ad1045e61fab59c611a670628d' || item.sourceUrl!=='https://www.irodori.jpf.go.jp/en/worksheet/audio/starter_01.html')) throw new Error('Invalid audio source');
    ids.add(item.id);
  }
  return value.items;
}
export async function listAudio(dataRoot) {
  const items=await registry(dataRoot);
  return {items:items.map(({id,title,lessonId,mime,bytes,attribution,sourceUrl})=>({id,title,lessonId,mime,bytes,attribution,sourceUrl}))};
}
function byteRange(header,size) {
  if (header===undefined) return null;
  if (typeof header!=='string' || !/^bytes=\d*-\d*$/.test(header)) return false;
  const [left,right]=header.slice(6).split('-');
  if (!left && !right) return false;
  if (!left) {
    const suffix=Number(right);
    if (!Number.isSafeInteger(suffix) || suffix<1) return false;
    return [Math.max(0,size-suffix),size-1];
  }
  const start=Number(left), end=right ? Number(right) : size-1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start>=size || end<start) return false;
  return [start,Math.min(end,size-1)];
}
export async function readAudio(dataRoot,id,rangeHeader) {
  if (typeof id!=='string' || !HASH.test(id)) return {status:404,headers:{},body:Buffer.alloc(0)};
  const item=(await registry(dataRoot)).find(row=>row.id===id);
  if (!item) return {status:404,headers:{},body:Buffer.alloc(0)};
  const range=byteRange(rangeHeader,item.bytes);
  if (range===false) return {status:416,headers:{'Content-Range':`bytes */${item.bytes}`,'Accept-Ranges':'bytes'},body:Buffer.alloc(0)};
  const folder=resolve(dataRoot,'audio-assets'), path=resolve(folder,`${id}.${MIME.get(item.mime)}`);
  const stat=await lstat(path);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size!==item.bytes || dirname(await realpath(path))!==await realpath(folder)) throw new Error('Invalid audio asset');
  const data=await readFile(path);
  if (data.length!==item.bytes || createHash('sha256').update(data).digest('hex')!==id) throw new Error('Audio checksum mismatch');
  const [start,end]=range ?? [0,data.length-1];
  const body=data.subarray(start,end+1);
  const headers={'Content-Type':item.mime,'Content-Length':String(body.length),'Accept-Ranges':'bytes','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
  if (range) headers['Content-Range']=`bytes ${start}-${end}/${data.length}`;
  return {status:range?206:200,headers,body};
}
