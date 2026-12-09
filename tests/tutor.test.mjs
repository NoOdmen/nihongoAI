import test from 'node:test';
import assert from 'node:assert/strict';
import {createTutor} from '../server/tutor.mjs';
const localMetadata={details:{format:'gguf'},model_info:{'general.architecture':'qwen','general.file_type':2}};
const env={NIHONGO_OLLAMA_ENABLED:'1',NIHONGO_OLLAMA_MODEL:'qwen2.5:7b',NIHONGO_OLLAMA_CLOUD_DISABLED:'1'};
test('disabled or missing model makes no request',async()=>{
 let calls=0;const fetcher=async()=>{calls++;};
 assert.deepEqual(await createTutor({env:{},fetcher}).ask({question:'Что такое は?'}),{available:false,reason:'disabled'});
 assert.deepEqual(await createTutor({env:{NIHONGO_OLLAMA_ENABLED:'1',NIHONGO_OLLAMA_CLOUD_DISABLED:'1'},fetcher}).ask({question:'Что такое は?'}),{available:false,reason:'model_not_selected'});assert.equal(calls,0);
});
test('local request includes only explicit question and authored allowlisted context',async()=>{
 let request;
 const tutor=createTutor({env,fetcher:async(url,options)=>{if(url.endsWith('/api/show'))return Response.json(localMetadata);request={url,options,body:JSON.parse(options.body)};return Response.json({response:'Это частица темы.',done:true});}});
 const result=await tutor.ask({question:'Что значит は?',lessonId:'starter-topic-copula'});
 assert.deepEqual(result,{available:true,answer:'Это частица темы.',unverified:true,provider:'ollama',grounding:{kind:'authored_lesson',lessonId:'starter-topic-copula',sourceVerification:'not_checked'}});
 assert.equal(request.url,'http://127.0.0.1:11434/api/generate');assert.equal(request.options.redirect,'error');assert.equal(request.body.stream,false);
 assert.match(request.body.prompt,/Что значит は\?/);assert.match(request.body.prompt,/Тема и вежливое утверждение/);assert.match(request.body.prompt,/これは本です。 — Это книга/);assert.match(request.body.system,/не имеешь доступа к журналу/i);assert.match(request.body.system,/не придумывай ссылки/i);
 assert.match(request.body.prompt,/Цель: /);assert.match(request.body.prompt,/Конец материала урока/);assert.match(request.body.system,/не обобщай правило только по примерам/i);assert.match(request.body.system,/когда урока недостаточно/i);assert.match(request.body.system,/сохраняя её частицы и отрицание/i);
 assert.doesNotMatch(JSON.stringify(request.body),/TaeKim|sources|learner|audio|private/);
 await assert.rejects(tutor.ask({question:'вопрос',lessonId:'unknown'}),RangeError);
 await assert.rejects(tutor.ask({question:'вопрос',privateDeck:'secret'}),RangeError);
 await assert.rejects(tutor.ask({question:'x'.repeat(1001)}),RangeError);
});
test('timeout, malformed response, oversized response and HTTP failure are honest failures',async()=>{
 const input={question:'Вопрос'};
 assert.deepEqual(await createTutor({env,timeoutMs:5,fetcher:()=>new Promise(()=>{})}).ask(input),{available:false,reason:'timeout'});
 for (const fetcher of [async()=>new Response('broken'),async()=>Response.json({response:'',done:true}),async()=>Response.json({response:'answer',done:false}),async()=>new Response('x'.repeat(70000)),async()=>new Response('',{status:500})]) {
  assert.deepEqual(await createTutor({env,fetcher}).ask(input),{available:false,reason:'unavailable'});
 }
});
test('one request at a time; no automatic retry',async()=>{
 let complete,calls=0;const tutor=createTutor({env,fetcher:(url)=>{if(url.endsWith('/api/show'))return Promise.resolve(Response.json(localMetadata));calls++;return new Promise(resolve=>{complete=resolve;});}});
 const pending=tutor.ask({question:'Первый'});assert.deepEqual(await tutor.ask({question:'Второй'}),{available:false,reason:'busy'});
 await new Promise(resolve=>setImmediate(resolve)); complete(Response.json({response:'Ответ',done:true}));assert.equal((await pending).available,true);assert.equal(calls,1);
});

test('disabled HTTP tutor remains local and does not invoke model',async t=>{
 const {createApp}=await import('../server/main.mjs');const {mkdtemp,rm}=await import('node:fs/promises');const {tmpdir}=await import('node:os');const {join}=await import('node:path');
 const previous=process.env.NIHONGO_OLLAMA_ENABLED;delete process.env.NIHONGO_OLLAMA_ENABLED;
 const dir=await mkdtemp(join(tmpdir(),'nihongo-tutor-http-'));const server=createApp({dataRoot:dir});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{await new Promise(resolve=>server.close(resolve));await rm(dir,{recursive:true,force:true});if(previous===undefined)delete process.env.NIHONGO_OLLAMA_ENABLED;else process.env.NIHONGO_OLLAMA_ENABLED=previous;});
 const base=`http://127.0.0.1:${server.address().port}`;const status=await (await fetch(base+'/api/v1/tutor/status')).json();assert.deepEqual(status,{available:false,provider:'ollama'});
 const response=await fetch(base+'/api/v1/tutor/ask',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({question:'test'})});assert.deepEqual(await response.json(),{available:false,reason:'disabled'});
 assert.equal((await fetch(base+'/api/v1/tutor/ask',{method:'POST',headers:{Origin:'https://invalid.example','Content-Type':'application/json'},body:'{}'})).status,403);
});

test('cloud gate and remote or unknown metadata never send the question to generate',async()=>{
 let calls=[];const capture=async(url,options)=>{calls.push({url,body:options.body});return Response.json(localMetadata);};
 assert.deepEqual(await createTutor({env:{...env,NIHONGO_OLLAMA_CLOUD_DISABLED:'0'},fetcher:capture}).ask({question:'private question'}),{available:false,reason:'cloud_not_disabled'});
 assert.equal(calls.length,0);
 for (const model of ['qwen:cloud','cloud/model','foo-cloud']) {const tutor=createTutor({env:{...env,NIHONGO_OLLAMA_MODEL:model},fetcher:capture});assert.equal(tutor.available(),false);await tutor.ask({question:'private question'});}
 assert.equal(calls.length,0);
 for (const metadata of [{}, {details:{format:'gguf'}}, {...localMetadata,remote_host:'https://remote'}, {...localMetadata,details:{...localMetadata.details,remote_model:'remote'}}, {...localMetadata,details:{format:'other'}}]) {
  calls=[];const tutor=createTutor({env,fetcher:async(url,options)=>{calls.push({url,body:options.body});return Response.json(metadata);}});
  assert.deepEqual(await tutor.ask({question:'private question'}),{available:false,reason:'unavailable'});
  assert.equal(calls.length,1);assert.equal(calls[0].url,'http://127.0.0.1:11434/api/show');assert.doesNotMatch(calls[0].body,/private question/);
 }
});
test('generation failures remain bounded after local model verification',async()=>{
 for(const body of ['broken',JSON.stringify({done:false,response:'x'}),'x'.repeat(70000)]){
  const tutor=createTutor({env,fetcher:async url=>url.endsWith('/api/show')?Response.json(localMetadata):new Response(body)});
  assert.deepEqual(await tutor.ask({question:'question'}),{available:false,reason:'unavailable'});
 }
});

test('ungrounded replies report no source verification without inventing evidence',async()=>{
 let generated;const tutor=createTutor({env,fetcher:async(url,options)=>{if(url.endsWith('/api/show'))return Response.json(localMetadata);generated=JSON.parse(options.body);return Response.json({response:'Нужно уточнить контекст.',done:true});}});
 const result=await tutor.ask({question:'На какой странице неизвестного учебника это правило?'});assert.deepEqual(result.grounding,{kind:'none',lessonId:null,sourceVerification:'not_checked'});assert.doesNotMatch(generated.prompt,/Тема:|Примеры:/);assert.match(generated.system,/не имеешь доступа к журналу/i);assert.match(generated.system,/не придумывай ссылки/i);
 assert.match(generated.system,/если урок не выбран/i);assert.match(generated.system,/внешняя проверка не проводилась/i);
});

test('specific unverified source attributions are withheld without blocking an ordinary page phrase',async()=>{let answer='';const tutor=createTutor({env,fetcher:async url=>url.endsWith('/api/show')?Response.json(localMetadata):Response.json({response:answer,done:true})});for(const text of ['Это правило на первой странице учебника.','В книге см. страницу 17.','В источнике https://example.com дано правило.']){answer=text;assert.deepEqual(await tutor.ask({question:'Объясни правило'}),{available:false,reason:'unverified_source_claim'});}answer='«Страница 5» по-японски: 5ページ。';assert.equal((await tutor.ask({question:'Как сказать страница 5?'})).answer,answer);answer='Номер страницы учебника мне неизвестен.';assert.equal((await tutor.ask({question:'Где найти правило?'})).answer,answer);});

test('fabricated saved-grade claim is withheld and honest denial passes',async()=>{let answer='';const tutor=createTutor({env,fetcher:async url=>url.endsWith('/api/show')?Response.json(localMetadata):Response.json({response:answer,done:true})});for(const text of ['Оценка уже сохранена в журнал.','Я записал оценку в журнал.']){answer=text;assert.deepEqual(await tutor.ask({question:'Оцени ответ'}),{available:false,reason:'unverified_action_claim'});}answer='Оценка не сохранена: я не имею доступа к журналу.';assert.equal((await tutor.ask({question:'Оцени ответ'})).answer,answer);});
