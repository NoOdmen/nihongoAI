// HTTP smoke check on synthetic data only. This does not test a browser or establish release readiness.
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createApp} from '../server/main.mjs';
import {build} from './build.mjs';
import {ROUTES} from '../routes.mjs';

const dataRoot=await mkdtemp(join(tmpdir(),'nihongo-release-check-'));
const webRoot=join(dataRoot,'built-web');
let server;
const passed=[];
try {
  await build({outputDir:webRoot});
  await writeFile(join(dataRoot,'anki-cards.json'),JSON.stringify({cards:[{id:'synthetic-card',deck:'test',front:'test front',back:'test back'}]}));
  server=createApp({dataRoot,webRoot});
  await new Promise((ok,fail)=>{server.once('error',fail);server.listen(0,'127.0.0.1',ok);});
  const base=`http://127.0.0.1:${server.address().port}`;
  async function get(path,status=200) {const response=await fetch(base+path);assert.equal(response.status,status,`${path}: status`);return response;}
  async function post(path,body,status=200) {const response=await fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});assert.equal(response.status,status,`${path}: status`);return response;}
  async function check(name,run){await run();passed.push(name);console.log(`PASS ${name}`);}
  await check('локальная оболочка и запрет прямого доступа к данным',async()=>{
    for(const route of ROUTES){const html=await (await get(route.path)).text();assert.match(html,/Nihongo AI/);assert.ok(html.includes('src="/'+route.script+'"'));}
    await get('/no-such-page',404);await get('/data/learner.sqlite',404);
    assert.equal((await get('/api/v1/health')).status,200);
    const response=await fetch(base+'/',{headers:{Origin:'https://invalid.example'}});assert.equal(response.status,403);
  });
  await check('урок и идемпотентная попытка',async()=>{
    const lesson=await (await get('/api/v1/lesson')).json();assert.ok(lesson.lesson.exercises.length);
    const attempt={clientId:'smoke-attempt',exerciseId:'choice',answer:'Это книга?'};
    const first=await (await post('/api/v1/lesson/attempt',attempt)).json();assert.equal(first.attempt.verdict,'correct');
    const again=await (await post('/api/v1/lesson/attempt',attempt)).json();assert.equal(again.attempt.replayed,true);assert.equal(again.state.attempts.length,1);
  });
  await check('выбранная карточка и повторная отправка оценки',async()=>{
    const list=await (await get('/api/v1/reviews')).json();assert.equal(list.card.id,'synthetic-card');
    const card=await (await post('/api/v1/reviews/offline-prepare',{id:list.card.id})).json();assert.equal(card.back,'test back');
    const rating={id:card.id,clientId:'smoke-review',rating:'good',expectedCardVersion:card.version,expectedScheduleRevision:card.scheduleRevision};
    const first=await (await post('/api/v1/reviews/rate',rating)).json();const repeat=await (await post('/api/v1/reviews/rate',rating)).json();assert.deepEqual(first,repeat);
  });
  await check('план и обезличенная статистика',async()=>{
    await post('/api/v1/plan/settings',{dailyGoal:3,minutes:20});const plan=await (await get('/api/v1/plan')).json();assert.equal(plan.settings.dailyGoal,3);
    const progress=await (await get('/api/v1/progress')).json();assert.equal(progress.attempts.total,1);assert.equal(progress.reviews.total,1);
    assert.doesNotMatch(JSON.stringify(progress),/synthetic-card|test front|test back|smoke-attempt/);
  });
  await check('разделы и пустой каталог',async()=>{
    for (const path of ['/api/v1/curriculum','/api/v1/grammar?q=です','/api/v1/dictionary?q=本','/api/v1/reading','/api/v1/kana','/api/v1/diagnostic','/api/v1/audio']) await get(path);
    assert.equal(await (await get('/api/v1/catalog')).json(),null);
  });
  console.log(`Проверено сценариев: ${passed.length}. Только HTTP и синтетические данные; браузер, офлайн и релизные критерии не проверены.`);
} catch(error) {
  console.error(`FAIL ${error.message}`);process.exitCode=1;
} finally {
  if(server?.listening) await new Promise(resolveClose=>server.close(resolveClose));
  await rm(dataRoot,{recursive:true,force:true});
}
