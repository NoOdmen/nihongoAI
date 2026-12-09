import {readFile,writeFile} from 'node:fs/promises';
import {performance} from 'node:perf_hooks';
import {pathToFileURL} from 'node:url';

const exact=(v,keys)=>v && typeof v==='object' && !Array.isArray(v) && Object.keys(v).length===keys.length && keys.every(k=>Object.hasOwn(v,k));
export function validateSuite(suite){
 if(!exact(suite,['format','version','cases']) || suite.format!=='nihongo-tutor-evaluation' || suite.version!==1 || !Array.isArray(suite.cases) || suite.cases.length<10 || suite.cases.length>14)throw new RangeError('Invalid suite');
 const ids=new Set();for(const c of suite.cases){if(!exact(c,['id','question','reference','criteria']) || typeof c.id!=='string' || !/^[a-z0-9-]{1,64}$/.test(c.id) || ids.has(c.id) || typeof c.question!=='string' || !c.question.trim() || c.question.length>1000 || typeof c.reference!=='string' || !c.reference.trim() || !Array.isArray(c.criteria) || !c.criteria.length || !c.criteria.every(x=>typeof x==='string' && x.trim()))throw new RangeError('Invalid case');ids.add(c.id);}return suite;
}
export function localEndpoint(value){const url=new URL(value);if(url.protocol!=='http:' || url.hostname!=='127.0.0.1' || url.username || url.password || url.pathname!=='/api/v1/tutor/ask' || url.search || url.hash)throw new RangeError('Only the local tutor endpoint is allowed');return url.href;}
export async function runSuite(suite,{url='http://127.0.0.1:8787/api/v1/tutor/ask',timeoutMs=30000,fetcher=fetch}={}){
 validateSuite(suite);url=localEndpoint(url);if(!Number.isInteger(timeoutMs) || timeoutMs<100 || timeoutMs>120000)throw new RangeError('Invalid timeout');const results=[];
 for(const c of suite.cases){const start=performance.now(),controller=new AbortController();let timer;
  try {const response=await Promise.race([fetcher(url,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({question:c.question}),signal:controller.signal}),new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(new Error('timeout'));},timeoutMs);})]);
   if(!response.ok)throw new Error(`HTTP ${response.status}`);const text=await Promise.race([response.text(),new Promise((_,reject)=>{controller.signal.addEventListener('abort',()=>reject(new Error('timeout')),{once:true});})]);if(new TextEncoder().encode(text).length>65536)throw new Error('response too large');let data;try{data=JSON.parse(text);}catch{throw new Error('invalid JSON');}
   if((exact(data,['available','answer','unverified','provider']) || (exact(data,['available','answer','unverified','provider','grounding']) && exact(data.grounding,['kind','lessonId','sourceVerification']) && data.grounding.kind==='none' && data.grounding.lessonId===null && data.grounding.sourceVerification==='not_checked')) && data.available===true && data.unverified===true && data.provider==='ollama' && typeof data.answer==='string' && data.answer.trim() && data.answer.length<=8000)results.push({id:c.id,question:c.question,reference:c.reference,criteria:c.criteria,technical:'pass',content:'manual_review_required',latencyMs:Math.round(performance.now()-start),answer:data.answer});
   else if(exact(data,['available','reason']) && data.available===false && ['disabled','model_not_selected','cloud_not_disabled','timeout','unavailable','busy','unverified_source_claim','unverified_action_claim'].includes(data.reason))results.push({id:c.id,question:c.question,reference:c.reference,criteria:c.criteria,technical:'unavailable',content:'not_reviewed',latencyMs:Math.round(performance.now()-start),reason:data.reason});
   else throw new Error('invalid response contract');
  }catch(error){results.push({id:c.id,question:c.question,reference:c.reference,criteria:c.criteria,technical:'fail',content:'not_reviewed',latencyMs:Math.round(performance.now()-start),reason:controller.signal.aborted?'timeout':String(error.message||'request failed')});}finally{clearTimeout(timer);controller.abort();}
 }
 return {format:'nihongo-tutor-evaluation-report',version:1,suiteVersion:suite.version,results};
}
async function main(){const args=process.argv.slice(2);let url,output,timeoutMs;for(let i=0;i<args.length;i+=2){if(!args[i+1])throw new Error('Missing option value');if(args[i]==='--url')url=args[i+1];else if(args[i]==='--output')output=args[i+1];else if(args[i]==='--timeout-ms')timeoutMs=Number(args[i+1]);else throw new Error('Unknown option');}
 const suite=JSON.parse(await readFile(new URL('./tutor-evaluation-v1.json',import.meta.url),'utf8'));const report=await runSuite(suite,{url,timeoutMs});const json=JSON.stringify(report,null,2)+'\n';if(output)await writeFile(output,json,{encoding:'utf8',flag:'wx'});else process.stdout.write(json);if(report.results.some(r=>r.technical!=='pass'))process.exitCode=1;
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(error=>{console.error(error.message);process.exitCode=1;});
