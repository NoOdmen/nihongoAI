import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {localEndpoint,runSuite,validateSuite} from '../scripts/verify-tutor.mjs';
const suite=JSON.parse(await readFile(new URL('../scripts/tutor-evaluation-v1.json',import.meta.url),'utf8'));
test('synthetic suite and local endpoint are strictly validated',()=>{
 assert.equal(validateSuite(suite).cases.length,12);for(const url of ['https://127.0.0.1/api/v1/tutor/ask','http://localhost:8787/api/v1/tutor/ask','http://example.com/api/v1/tutor/ask','http://127.0.0.1:8787/api/v1/tutor/ask?x=1'])assert.throws(()=>localEndpoint(url));
 assert.throws(()=>validateSuite({...suite,extra:true}));assert.throws(()=>validateSuite({...suite,cases:[...suite.cases,suite.cases[0]]}));
});
test('verifier records answers and latency with manual review, never a content score',async()=>{
 const calls=[];const report=await runSuite(suite,{fetcher:async(url,options)=>{calls.push({url,options});return Response.json({available:true,answer:'Ответ',provider:'ollama',unverified:true});}});
 assert.equal(report.results.length,12);assert.equal(calls.length,12);assert.equal(calls[0].url,'http://127.0.0.1:8787/api/v1/tutor/ask');assert.deepEqual(JSON.parse(calls[0].options.body),{question:suite.cases[0].question});
 for(const row of report.results){assert.equal(row.technical,'pass');assert.equal(row.content,'manual_review_required');assert.equal(row.answer,'Ответ');assert.ok(row.latencyMs>=0);assert.ok(!('score' in row));}
});
test('unavailable, malformed, failures and timeouts are explicit',async()=>{
 let i=0;const report=await runSuite(suite,{timeoutMs:100,fetcher:async()=>{i++;if(i===1)return Response.json({available:false,reason:'disabled'});if(i===2)return Response.json({available:true,answer:'x',unverified:true,provider:'ollama',extra:'bad'});if(i===3)return new Promise(()=>{});return new Response('error',{status:500});}});
 assert.equal(report.results[0].technical,'unavailable');assert.equal(report.results[0].reason,'disabled');assert.equal(report.results[1].reason,'invalid response contract');assert.equal(report.results[2].reason,'timeout');assert.equal(report.results[3].reason,'HTTP 500');assert.ok(report.results.every(row=>row.content==='not_reviewed'));
});

test('verifier accepts explicit ungrounded typed metadata for all 12 prompts',async()=>{
 const report=await runSuite(suite,{fetcher:async()=>Response.json({available:true,answer:'Требуется ручная проверка',provider:'ollama',unverified:true,grounding:{kind:'none',lessonId:null,sourceVerification:'not_checked'}})});
 assert.equal(report.results.length,12);assert.ok(report.results.every(row=>row.technical==='pass' && row.content==='manual_review_required'));
});
