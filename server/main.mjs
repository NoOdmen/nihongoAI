import http from 'node:http';
import { createHash } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { readCatalog, readRecords } from './catalog.mjs';
import { ROUTES } from '../routes.mjs';
import { listAudio, readAudio } from './audio.mjs';
import { getKana, submitKana } from './kana.mjs';
import { getKanji, submitKanji } from './kanji.mjs';
import { getDialogue, submitDialogue, listDialogueScenarios } from './dialogue.mjs';
import { getLesson, getLessonState, submitAttempt, getCurriculumProgress } from './lesson.mjs';
import { getChapterPractice, getOfflineChapterPractice, revealChapterHint, submitChapterPractice } from './chapter-practice.mjs';
import { getCurriculum } from './curriculum.mjs';
import { getDailyPlan, savePlanSettings } from './plan.mjs';
import { createTutor } from './tutor.mjs';
import { getProgress } from './progress.mjs';
import { searchGrammar } from './grammar.mjs';
import { searchDictionary, getDictionaryFavorites, setDictionaryFavorite } from './dictionary.mjs';
import { getErrorSuggestions, getErrorJournal } from './error-suggestions.mjs';
import { addStudyCard, addContextStudyCard } from './study-cards.mjs';
import { getReading, getReadingState, submitReading, listReadings } from './reading.mjs';
import { getWriting, getWritingState, submitWriting } from './writing.mjs';
import { getDiagnostic, getDiagnosticHistory, submitDiagnostic } from './diagnostics.mjs';
import { nextReview, revealReview, rateReview, prepareOfflineReview, getReviewSettings, saveReviewSettings } from './reviews.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const projectFingerprint = createHash('sha256').update(resolve(fileURLToPath(import.meta.url)).toLowerCase(), 'utf8').digest('hex');
const assets = new Map([['/app.js',['app.js','text/javascript']], ['/style.css',['style.css','text/css']]]);
for (const route of ROUTES) assets.set(route.path,[route.output,'text/html']);
assets.set('/shell.js',['shell.js','text/javascript']);
assets.set('/offline-reviews.js', ['offline-reviews.js', 'text/javascript']);
assets.set('/offline-backup.js', ['offline-backup.js', 'text/javascript']);
assets.set('/settings.js', ['settings.js', 'text/javascript']);
assets.set('/offline.js', ['offline.js', 'text/javascript']);
assets.set('/offline-course.js', ['offline-course.js', 'text/javascript']);
assets.set('/offline-course-idb.js', ['offline-course-idb.js', 'text/javascript']);
assets.set('/offline-practice-idb.js', ['offline-practice-idb.js', 'text/javascript']);
assets.set('/lesson.js', ['lesson.js', 'text/javascript']);
assets.set('/audio.js', ['audio.js', 'text/javascript']);
assets.set('/listening-practice.js', ['listening-practice.js', 'text/javascript']);
assets.set('/listening-detail.js', ['listening-detail.js', 'text/javascript']);
assets.set('/listening-backup.js', ['listening-backup.js', 'text/javascript']);
assets.set('/dialogue-backup.js', ['dialogue-backup.js', 'text/javascript']);
assets.set('/browser-transfer.js', ['browser-transfer.js', 'text/javascript']);
assets.set('/script-pending.js', ['script-pending.js', 'text/javascript']);
assets.set('/kana.js', ['kana.js', 'text/javascript']);
assets.set('/kanji.js', ['kanji.js', 'text/javascript']);
assets.set('/kanji-strokes-data.js', ['kanji-strokes-data.js', 'text/javascript']);
assets.set('/kanji-draw.js', ['kanji-draw.js', 'text/javascript']);
assets.set('/pronunciation.js', ['pronunciation.js', 'text/javascript']);
assets.set('/dialogue.js', ['dialogue.js', 'text/javascript']);
assets.set('/diagnostics.js', ['diagnostics.js', 'text/javascript']);
assets.set('/plan.js', ['plan.js', 'text/javascript']);
assets.set('/tutor.js', ['tutor.js', 'text/javascript']);
assets.set('/progress.js', ['progress.js', 'text/javascript']);
assets.set('/grammar.js', ['grammar.js', 'text/javascript']);
assets.set('/dictionary.js', ['dictionary.js', 'text/javascript']);
assets.set('/reading.js', ['reading.js', 'text/javascript']);
assets.set('/writing.js', ['writing.js', 'text/javascript']);
assets.set('/review.js', ['review.js', 'text/javascript']);
assets.set('/sw.js', ['sw.js', 'text/javascript']);
assets.set('/manifest.webmanifest', ['manifest.webmanifest', 'application/manifest+json']);
assets.set('/icon-192.png', ['icon-192.png', 'image/png']);
assets.set('/icon-512.png', ['icon-512.png', 'image/png']);
const lessonPath = '/api/v1/lesson';
const attemptPath = lessonPath + '/attempt';
const reviewsPath = '/api/v1/reviews';
const reviewRevealPath = reviewsPath + '/reveal';
const reviewRatePath = reviewsPath + '/rate';
const postPaths = new Set(['/api/v1/chapter-practice/hint','/api/v1/chapter-practice/attempt','/api/v1/tutor/ask', '/api/v1/reviews/offline-prepare', '/api/v1/plan/settings', attemptPath, reviewRevealPath, reviewRatePath, '/api/v1/diagnostic/submit', '/api/v1/dialogue/attempt', '/api/v1/dictionary/favorite', '/api/v1/reading/attempt']);
postPaths.add('/api/v1/kana/attempt');
postPaths.add('/api/v1/kanji/attempt');
postPaths.add('/api/v1/dictionary/review-card');
postPaths.add('/api/v1/reading/context-card');
postPaths.add('/api/v1/reviews/settings/save');
postPaths.add('/api/v1/writing/attempt');
const maxAttemptBytes = 8192;

async function attemptBody(req) {
  const chunks = [];
  let length = 0;
  for await (const chunk of req.iterator({destroyOnReturn:false})) {
    length += chunk.length;
    if (length > maxAttemptBytes) {
      req.resume();
      throw new RangeError('Тело запроса слишком большое');
    }
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

export function createApp({dataRoot = resolve(root,'data'), webRoot = resolve(root,'dist')} = {}) {
  const tutor = createTutor();
  const learnerDb = resolve(dataRoot, 'learner.sqlite');
  const diagnosticDb = resolve(dataRoot, 'diagnostics.sqlite');
  const kanaDb = resolve(dataRoot, 'kana.sqlite');
  const kanjiDb = resolve(dataRoot, 'kanji.sqlite');
  const dialogueDb = resolve(dataRoot, 'dialogue.sqlite');
  const dictionaryDb = resolve(dataRoot, 'dictionary.sqlite');
  const readingDb = resolve(dataRoot, 'reading.sqlite');
  const writingDb = resolve(dataRoot, 'writing.sqlite');
  return http.createServer(async (req,res) => {
    const port = res.socket.localPort;
    const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self'; media-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
    res.setHeader('Cache-Control','no-store');
    const send = (status, body, type='application/json') => {res.writeHead(status, {'Content-Type':type === 'image/png' ? type : type+'; charset=utf-8'});res.end(type === 'application/json' ? JSON.stringify(body) : body);};
    if (!hosts.includes(req.headers.host) || (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`)) return send(403,{error:'Запрещённый Host или Origin'});
    let url;
    try {url = new URL(req.url,`http://${req.headers.host}`);} catch {return send(400,{error:'Некорректный адрес'});}
    const expectedMethod = postPaths.has(url.pathname) ? 'POST' : 'GET';
    if (req.method !== expectedMethod) return send(405,{error:'Метод не поддерживается'});
    try {
      if (url.pathname === '/api/v1/dialogue/scenarios') return send(200,{scenarios:listDialogueScenarios()});
      if (url.pathname === '/api/v1/dialogue') {
        if ([...url.searchParams.keys()].some(k=>!['sessionId','scenarioId'].includes(k)) || url.searchParams.getAll('sessionId').length!==1 || url.searchParams.getAll('scenarioId').length>1) return send(400,{error:'Некорректный диалог'});
        try { await mkdir(dataRoot,{recursive:true}); return send(200,getDialogue(dialogueDb,url.searchParams.get('sessionId'),url.searchParams.get('scenarioId') ?? undefined)); }
        catch (error) {if(error.code==='STEP_CONFLICT') return send(409,{error:'Сессия относится к другому сценарию'});if(error instanceof RangeError) return send(400,{error:'Некорректный диалог'}); throw error;}
      }
      if (url.pathname === '/api/v1/kanji') { await mkdir(dataRoot,{recursive:true}); return send(200,getKanji(kanjiDb)); }
      if (url.pathname === '/api/v1/kana') { await mkdir(dataRoot,{recursive:true}); return send(200,getKana(kanaDb)); }
      if (url.pathname === '/api/v1/audio') return send(200, await listAudio(dataRoot));
      const audioMatch = /^\/api\/v1\/audio\/([a-f0-9]{64})$/.exec(url.pathname);
      if (audioMatch) { const result=await readAudio(dataRoot,audioMatch[1],req.headers.range); res.writeHead(result.status,result.headers); return res.end(result.body); }
      if (url.pathname === reviewsPath) {
        if([...url.searchParams.keys()].some(key=>key!=='card') || url.searchParams.getAll('card').length>1)return send(400,{error:'Некорректная карточка'});
        try{return send(200,await nextReview(dataRoot,url.searchParams.get('card') ?? undefined));}catch(error){if(error instanceof RangeError)return send(400,{error:'Некорректная карточка'});throw error;}
      }
      if (url.pathname === '/api/v1/reviews/settings') return send(200,getReviewSettings(dataRoot));
      if (url.pathname === '/api/v1/diagnostic') {
        if ([...url.searchParams.keys()].some(key=>key!=='set') || url.searchParams.getAll('set').length>1) return send(400,{error:'Некорректная диагностика'});
        try{return send(200,getDiagnostic(url.searchParams.get('set') ?? undefined));}catch(error){if(error instanceof RangeError)return send(400,{error:'Некорректная диагностика'});throw error;}
      }
      if (url.pathname === '/api/v1/plan') return send(200, getDailyPlan(dataRoot));
      if (url.pathname === '/api/v1/tutor/status') return send(200, {available:tutor.available(),provider:'ollama'});
      if (url.pathname === '/api/v1/progress') return send(200, getProgress(dataRoot));
      if (url.pathname === '/api/v1/hanabira-coverage') {
        try {
          const report = JSON.parse(await readFile(resolve(dataRoot,'hanabira-coverage.json'),'utf8'));
          if (report?.schema !== 1 || !Array.isArray(report.levels) || report.levels.length !== 5 || report.levels.some(item => !item || !['N5','N4','N3','N2','N1'].includes(item.source_level_label) || !['matched','missing','changed_or_invalid','unavailable'].includes(item.status) || (item.status === 'matched' && ![item.valid,item.quarantined,item.total].every(value => Number.isSafeInteger(value) && value >= 0)))) throw new Error('Invalid report');
          return send(200,report);
        } catch (error) {if (error.code === 'ENOENT') return send(200,null); throw error;}
      }
      if (url.pathname === '/api/v1/error-journal') return send(200, await getErrorJournal(dataRoot));
      if (url.pathname === '/api/v1/suggestions') return send(200, getErrorSuggestions(dataRoot));
      if (url.pathname === '/api/v1/reading/list') return send(200,{readings:listReadings()});
      if (url.pathname === '/api/v1/reading') {
        if ([...url.searchParams.keys()].some(k=>k!=='readingId') || url.searchParams.getAll('readingId').length>1) return send(400,{error:'Некорректный текст'});
        try {const id=url.searchParams.get('readingId') ?? undefined;const reading=getReading(id);await mkdir(dataRoot,{recursive:true});return send(200,{reading,state:getReadingState(readingDb,id)});}
        catch(error) {if(error instanceof RangeError)return send(400,{error:'Некорректный текст'});throw error;}
      }
      if (url.pathname === '/api/v1/writing') {await mkdir(dataRoot,{recursive:true}); return send(200,{writing:getWriting(),state:getWritingState(writingDb)});}
      if (url.pathname === '/api/v1/dictionary') {
        if ([...url.searchParams.keys()].some(k => !['q','partOfSpeech','lesson'].includes(k)) || ['q','partOfSpeech','lesson'].some(k=>url.searchParams.getAll(k).length>1)) return send(400,{error:'Некорректный запрос'});
        try {return send(200,searchDictionary(url.searchParams.get('q') ?? '',url.searchParams.get('partOfSpeech') ?? '',url.searchParams.get('lesson') ?? ''));}
        catch (error) {if (error instanceof RangeError) return send(400,{error:'Некорректный запрос'}); throw error;}
      }
      if (url.pathname === '/api/v1/dictionary/favorites') {await mkdir(dataRoot,{recursive:true}); return send(200,getDictionaryFavorites(dictionaryDb));}
      if (url.pathname === '/api/v1/grammar') {
        if ([...url.searchParams.keys()].some(k => k !== 'q') || url.searchParams.getAll('q').length > 1) return send(400,{error:'Некорректный запрос'});
        try { return send(200,searchGrammar(url.searchParams.get('q') ?? '')); }
        catch (error) {if (error instanceof RangeError) return send(400,{error:'Некорректный запрос'}); throw error;}
      }
      if (url.pathname === '/api/v1/diagnostic/history') {
        if ([...url.searchParams.keys()].some(key=>key!=='set') || url.searchParams.getAll('set').length>1) return send(400,{error:'Некорректная диагностика'});
        try {await mkdir(dataRoot,{recursive:true});return send(200,getDiagnosticHistory(diagnosticDb,url.searchParams.get('set') ?? undefined));}catch(error){if(error instanceof RangeError)return send(400,{error:'Некорректная диагностика'});throw error;}
      }
      if (url.pathname === '/api/v1/curriculum/progress') {
        await mkdir(dataRoot, {recursive:true});
        return send(200, getCurriculumProgress(learnerDb));
      }
      if (url.pathname === '/api/v1/chapter-practice/offline') {
        if ([...url.searchParams.keys()].some(key=>key!=='chapterId') || url.searchParams.getAll('chapterId').length!==1) return send(400,{error:'Некорректная глава'});
        try {return send(200,getOfflineChapterPractice(url.searchParams.get('chapterId')));} catch(error){if(error instanceof RangeError)return send(400,{error:'Некорректная глава'});throw error;}
      }
      if (url.pathname === '/api/v1/chapter-practice') {
        if ([...url.searchParams.keys()].some(key=>key!=='chapterId') || url.searchParams.getAll('chapterId').length!==1) return send(400,{error:'Некорректная глава'});
        try {await mkdir(dataRoot,{recursive:true});return send(200,getChapterPractice(learnerDb,url.searchParams.get('chapterId')));} catch(error){if(error instanceof RangeError)return send(400,{error:'Некорректная глава'});throw error;}
      }
      if (url.pathname === '/api/v1/curriculum') {
        const course = getCurriculum();
        return send(200, {id:course.id, version:course.version, status:course.status, coverage:course.coverage, chapters:course.chapters, lessons:course.lessons.map(({id,title,goal,prerequisites,chapterId}) => ({id,title,goal,prerequisites,chapterId}))});
      }
      if (url.pathname === lessonPath) {
        if ([...url.searchParams.keys()].some(k => k !== 'lesson') || url.searchParams.getAll('lesson').length > 1) return send(400,{error:'Некорректный урок'});
        const lessonId = url.searchParams.get('lesson') ?? undefined;
        let lesson;
        try { lesson = getLesson(lessonId); } catch (error) {if (error instanceof RangeError) return send(400,{error:'Некорректный урок'}); throw error;}
        await mkdir(dataRoot, {recursive:true});
        return send(200, {lesson, state:getLessonState(learnerDb,lessonId)});
      }
      if (postPaths.has(url.pathname)) {
        if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
          return send(415, {error:'Ожидается JSON'});
        }
        if (Number(req.headers['content-length']) > maxAttemptBytes) {
          req.resume();
          return send(413, {error:'Тело запроса слишком большое'});
        }
        try {
          const input = await attemptBody(req);
          if (url.pathname === reviewRevealPath) return send(200, await revealReview(dataRoot, input));
          if (url.pathname === '/api/v1/reviews/settings/save') return send(200,saveReviewSettings(dataRoot,input));
          if (url.pathname === '/api/v1/plan/settings') return send(200, savePlanSettings(dataRoot,input));
          if (url.pathname === '/api/v1/reviews/offline-prepare') { if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key=>key !== 'id')) throw new RangeError('Invalid request'); return send(200, prepareOfflineReview(dataRoot,input.id)); }
          if (url.pathname === '/api/v1/tutor/ask') return send(200, await tutor.ask(input));
          if (url.pathname === '/api/v1/chapter-practice/hint' || url.pathname === '/api/v1/chapter-practice/attempt') {
            await mkdir(dataRoot,{recursive:true});
            return send(200,url.pathname.endsWith('/hint') ? revealChapterHint(learnerDb,input) : submitChapterPractice(learnerDb,input));
          }
          if (url.pathname === reviewRatePath) return send(200, await rateReview(dataRoot, input));
          await mkdir(dataRoot, {recursive:true});
          if (url.pathname === '/api/v1/kanji/attempt') return send(200,submitKanji(kanjiDb,input));
          if (url.pathname === '/api/v1/kana/attempt') return send(200,submitKana(kanaDb,input));
          if (url.pathname === '/api/v1/dialogue/attempt') return send(200,submitDialogue(dialogueDb,input));
          if (url.pathname === '/api/v1/dictionary/favorite') return send(200,setDictionaryFavorite(dictionaryDb,input));
          if (url.pathname === '/api/v1/dictionary/review-card') return send(200,addStudyCard(dataRoot,input));
          if (url.pathname === '/api/v1/reading/context-card') return send(200,addContextStudyCard(dataRoot,input));
          if (url.pathname === '/api/v1/reading/attempt') return send(200,{attempt:submitReading(readingDb,input),state:getReadingState(readingDb,input.readingId)});
          if (url.pathname === '/api/v1/writing/attempt') return send(200,{attempt:submitWriting(writingDb,input),state:getWritingState(writingDb)});
          if (url.pathname === '/api/v1/diagnostic/submit') {
            if(['starter-listening-comprehension','starter-listening-details'].includes(input?.diagnosticId)) {
              try {const audio=await readAudio(dataRoot,'104ecd5d9fc1a7ab36033b187f2242ce4177c052dd29fd4f9fe4ddcd7bad0b09');if(audio.status!==200)return send(503,{error:'Listening audio unavailable'});}
              catch {return send(503,{error:'Listening audio unavailable'});}
            }
            if(input?.diagnosticId==='starter-listening-order-dialogue') {
              try {const audio=await readAudio(dataRoot,'e66cc470123455beb29fcd127e368c8ef0bfa1ad1045e61fab59c611a670628d');if(audio.status!==200)return send(503,{error:'Listening audio unavailable'});}
              catch {return send(503,{error:'Listening audio unavailable'});}
            }
            return send(200, submitDiagnostic(diagnosticDb, input));
          }
          const attempt = submitAttempt(learnerDb, input);
          return send(200, {attempt, state:getLessonState(learnerDb,input.lessonId)});
        } catch (error) {
          if (error.code === 'PRACTICE_CONFLICT') return send(409,{error:'Версия задания или идентификатор изменились'});
          if (error.code === 'REVIEW_VERSION_MISMATCH') return send(409, {error:'Карточка или расписание изменились'});
          if (error.code === 'NEW_CARD_LIMIT') return send(409, {error:'Дневной лимит новых карточек исчерпан'});
          if (error.code === 'STEP_CONFLICT') return send(409,{error:'Шаг диалога изменился'});
          if (error.code === 'ID_CONFLICT') return send(409, {error:'Идентификатор уже занят другой попыткой'});
          if (error instanceof RangeError || error instanceof SyntaxError) {
            return send(400, {error:'Некорректные данные ответа'});
          }
          throw error;
        }
      }
      if (url.pathname === '/api/v1/health') return send(200,{status:'ok',cloudAI:false,version:'0.1.0',processId:process.pid,projectFingerprint});
      if (url.pathname === '/api/v1/catalog') return send(200,await readCatalog(dataRoot));
      if (url.pathname === '/api/v1/catalog/records') {
        try { return send(200,await readRecords(dataRoot,url.searchParams)); }
        catch (error) { if (error instanceof RangeError) return send(400,{error:'Некорректные параметры поиска'}); throw error; }
      }
      if (url.pathname === '/api/v1/sources') {
        try { return send(200,JSON.parse(await readFile(resolve(dataRoot,'manifest.json'),'utf8'))); }
        catch(e) {if(e.code==='ENOENT') return send(200,{files:[],count:0,bytes:0}); throw e;}
      }
      const asset = assets.get(url.pathname);
      if (!asset) return send(404,{error:'Не найдено'});
      return send(200,await readFile(resolve(webRoot,asset[0])),asset[1]);
    } catch {send(500,{error:'Не удалось загрузить данные. Проверьте сборку и реестр источников.'});}
  });
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 8787);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Некорректный PORT');
  createApp().listen(port,'127.0.0.1',()=>console.log(`Nihongo AI: http://127.0.0.1:${port}`));
}
