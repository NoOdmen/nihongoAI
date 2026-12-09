import { DatabaseSync } from 'node:sqlite';
import { gradeCourseInput } from './course-grading.mjs';
import { getCurriculum } from './curriculum.mjs';

// Author-written practice. The ですか question grammar is based on the same
// verified Tae Kim reference as the pilot lesson; this dialogue is not a quote.
const dialogue={
  id:'water-at-class',version:'1',title:'Вопрос на занятии',
  description:'Вы на занятии японского и хотите спросить, вода ли это. Выберите реплики; собеседник отвечает по заранее составленному сценарию.',
  attribution:'Авторский учебный диалог. Правило о вопросе с ですか сверено с руководством Тэ Кима; реплики составлены для приложения.',
  steps:[
    {id:'greeting', speaker:'Собеседник', line:'こんにちは。', translation:'Здравствуйте.', prompt:'Поздоровайтесь в ответ.', choices:[
      {id:'hello',text:'こんにちは。'}, {id:'thanks',text:'ありがとう。'}, {id:'goodbye',text:'さようなら。'}]},
    {id:'question', speaker:'Собеседник', line:'どうぞ。', translation:'Пожалуйста (угощайтесь).', prompt:'Спросите вежливо: «Это вода?»', choices:[
      {id:'water-question',text:'これは水ですか。'}, {id:'water-statement',text:'これは水です。'}, {id:'book-question',text:'これは本ですか。'}]},
  ],
  ending:{speaker:'Собеседник',line:'はい、水です。',translation:'Да, это вода.',explanation:'Вы задали вежливый вопрос с ですか.'},
};
const responses={
  greeting:{hello:{correct:true,feedback:'Верно: こんにちは — приветствие.',reply:'こんにちは。'},thanks:{correct:false,feedback:'ありがとう означает «спасибо». Здесь сначала поздоровайтесь.',reply:'もう一度お願いします。'},goodbye:{correct:false,feedback:'さようなら означает «до свидания». Здесь диалог только начинается.',reply:'もう一度お願いします。'}},
  question:{'water-question':{correct:true,feedback:'Верно: 水 — вода, а ですか оформляет вежливый вопрос.',reply:'はい、水です。'},'water-statement':{correct:false,feedback:'Это утверждение «Это вода». Добавьте か после です, чтобы спросить.',reply:'もう一度お願いします。'},'book-question':{correct:false,feedback:'本 означает «книга». Для воды используйте 水.',reply:'もう一度お願いします。'}},
};
const source=name=>({kind:'local',locator:`МАТЕРИАЛ/TaeKim/TaeKim_RU.zip!TaeKimJapaneseGuideRu-master/${name}`,status:'license_unverified'});
const scenarios={
  'water-at-class':{dialogue,responses},
  'cafe-permission':{
    dialogue:{id:'cafe-permission',version:'1',title:'В кафе',status:'review_needed',description:'Закажите один чай и спросите разрешения воспользоваться розеткой.',attribution:'Авторский сценарий; языковая проверка человеком впереди.',lessonIds:['starter-counter-general','starter-permission'],sources:[source('numbers.html'),source('haveto.html')],steps:[
      {id:'order',speaker:'Сотрудник',line:'いらっしゃいませ。',translation:'Добро пожаловать.',prompt:'Попросите один чай.',choices:[{id:'one',text:'お茶をひとつください。'},{id:'one-kana',text:'おちゃをひとつください。'},{id:'two',text:'お茶をふたつください。'}]},
      {id:'socket',speaker:'Сотрудник',line:'はい、どうぞ。',translation:'Да, пожалуйста.',prompt:'Спросите, можно ли воспользоваться розеткой.',choices:[{id:'permission',text:'コンセントを使ってもいいですか。'},{id:'permission-kana',text:'コンセントをつかってもいいですか。'},{id:'request',text:'コンセントを使ってください。'}]}
    ],ending:{speaker:'Сотрудник',line:'はい、どうぞ。',translation:'Да, пожалуйста.',explanation:'Вы заказали один чай и попросили разрешение.'}},
    responses:{order:{one:{correct:true,feedback:'ひとつ обозначает одну штуку.',reply:'はい。'},'one-kana':{correct:true,feedback:'ひとつ обозначает одну штуку.',reply:'はい。'},two:{correct:false,feedback:'ふたつ обозначает две штуки; нужно одно.',reply:'もう一度お願いします。'}},socket:{permission:{correct:true,feedback:'〜てもいいですか спрашивает разрешение.',reply:'はい、どうぞ。'},'permission-kana':{correct:true,feedback:'〜てもいいですか спрашивает разрешение.',reply:'はい、どうぞ。'},request:{correct:false,feedback:'〜てください просит собеседника выполнить действие; здесь нужно разрешение.',reply:'もう一度お願いします。'}}}
  },
  'station-route':{
    dialogue:{id:'station-route',version:'1',title:'Дорога до станции',status:'review_needed',description:'Спросите, где станция, затем уточните время и способ движения.',attribution:'Авторский сценарий; языковая проверка человеком впереди.',lessonIds:['starter-destination','starter-travel-time','starter-means-de'],sources:[source('particles2.html'),source('numbers.html')],steps:[
      {id:'where',speaker:'Прохожий',line:'こんにちは。',translation:'Здравствуйте.',prompt:'Спросите, где находится станция.',choices:[{id:'where',text:'駅はどこですか。'},{id:'where-kana',text:'えきはどこですか。'},{id:'price',text:'駅はいくらですか。'}]},
      {id:'time',speaker:'Прохожий',line:'あちらです。',translation:'Вон там.',prompt:'Спросите, сколько минут пешком до станции.',choices:[{id:'minutes',text:'駅まで歩いて何分ですか。'},{id:'minutes-kana',text:'えきまであるいてなんぷんですか。'},{id:'hours',text:'駅まで歩いて何時ですか。'}]}
    ],ending:{speaker:'Прохожий',line:'十分です。',translation:'Десять минут.',explanation:'Вы уточнили расположение и время пути пешком.'}},
    responses:{where:{where:{correct:true,feedback:'どこですか спрашивает о месте.',reply:'あちらです。'},'where-kana':{correct:true,feedback:'どこですか спрашивает о месте.',reply:'あちらです。'},price:{correct:false,feedback:'いくら спрашивает цену; для места используйте どこ.',reply:'もう一度お願いします。'}},time:{minutes:{correct:true,feedback:'歩いて — пешком; 何分 — сколько минут.',reply:'十分です。'},'minutes-kana':{correct:true,feedback:'歩いて — пешком; 何分 — сколько минут.',reply:'十分です。'},hours:{correct:false,feedback:'何時 спрашивает время на часах; длительность в минутах — 何分.',reply:'もう一度お願いします。'}}}
  },
  'introductions':{
    dialogue:{id:'introductions',version:'1',title:'Знакомство',status:'review_needed',description:'Поздоровайтесь и представьтесь. Имя в сценарии условное.',attribution:'Авторский сценарий; языковая проверка человеком впереди.',lessonIds:['starter-topic-copula'],sources:[source('polite.html')],steps:[
      {id:'hello',speaker:'Собеседник',line:'こんにちは。',translation:'Здравствуйте.',prompt:'Поздоровайтесь в ответ.',choices:[{id:'hello',text:'こんにちは。'},{id:'thanks',text:'ありがとう。'},{id:'goodbye',text:'さようなら。'}]},
      {id:'name',speaker:'Собеседник',line:'はじめまして。',translation:'Приятно познакомиться.',prompt:'Представьтесь условным именем Мика.',choices:[{id:'mika',text:'ミカです。'},{id:'mika-hira',text:'みかです。'},{id:'book',text:'本です。'}]}
    ],ending:{speaker:'Собеседник',line:'よろしくお願いします。',translation:'Рад знакомству.',explanation:'Вы поздоровались и назвали имя.'}},
    responses:{hello:{hello:{correct:true,feedback:'こんにちは — приветствие.',reply:'こんにちは。'},thanks:{correct:false,feedback:'ありがとう означает «спасибо».',reply:'もう一度お願いします。'},goodbye:{correct:false,feedback:'さようなら — прощание.',reply:'もう一度お願いします。'}},name:{mika:{correct:true,feedback:'ミカです — представление именем Мика.',reply:'よろしくお願いします。'},'mika-hira':{correct:true,feedback:'みかです — представление именем Мика.',reply:'よろしくお願いします。'},book:{correct:false,feedback:'本 означает «книга»; здесь нужно имя.',reply:'もう一度お願いします。'}}}
  }
};
export function listDialogueScenarios() {return Object.values(scenarios).map(({dialogue:d})=>({id:d.id,title:d.title}));}
const writtenSteps={
  'cafe-permission':{id:'socket',prompt:'Спросите, можно ли воспользоваться розеткой. Используйте コンセント и 使って.',accepted:['コンセントを使ってもいいですか','コンセントをつかってもいいですか'],errors:[{answers:['コンセントを使ってください','コンセントをつかってください'],feedback:'Это просьба к собеседнику, а нужно спросить разрешение.'}]},
  'station-route':{id:'where',prompt:'Спросите, где станция. Используйте 駅 и どこ.',accepted:['駅はどこですか','えきはどこですか'],errors:[{answers:['駅はいくらですか','えきはいくらですか'],feedback:'いくら спрашивает цену; для места используйте どこ.'}]},
  'introductions':{id:'name',prompt:'Представьтесь условным именем Мика, используя です.',accepted:['ミカです','みかです'],errors:[{answers:['本です','ほんです'],feedback:'本 означает книгу; здесь нужно имя.'}]}
};
const writtenReplies={'cafe-permission':'はい、どうぞ。','station-route':'あちらです。','introductions':'よろしくお願いします。'};
for(const [id,exercise] of Object.entries(writtenSteps)) {const step=scenarios[id].dialogue.steps.find(item=>item.id===exercise.id);Object.assign(step,{...exercise,type:'input'});delete step.choices;}
function selectScenario(id) {if(typeof id!=='string' || !Object.hasOwn(scenarios,id)) throw new RangeError('Invalid scenario');return scenarios[id];}
const identifier=value=>typeof value==='string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
function validateSession(id) {if(!identifier(id)) throw new RangeError('Invalid dialogue session');}
function openDb(path) {
  const db=new DatabaseSync(path);
  try {
    db.exec(`PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS dialogue_sessions(session_id TEXT PRIMARY KEY, version TEXT NOT NULL, step INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS dialogue_attempts(client_id TEXT PRIMARY KEY, session_id TEXT NOT NULL, step TEXT NOT NULL, choice TEXT NOT NULL, correct INTEGER NOT NULL, feedback TEXT NOT NULL, reply TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS dialogue_session_scenarios(session_id TEXT PRIMARY KEY, scenario_id TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS dialogue_attempt_verdicts(client_id TEXT PRIMARY KEY, verdict TEXT NOT NULL);`);
    return db;
  } catch(e) {db.close(); throw e;}
}
function readState(db,sessionId,scenarioId) {
  const {dialogue}=selectScenario(scenarioId);
  const session=db.prepare('SELECT version,step FROM dialogue_sessions WHERE session_id=?').get(sessionId);
  if (!session) return {sessionId,step:dialogue.steps[0].id,complete:false,history:[]};
  const stored=db.prepare('SELECT scenario_id FROM dialogue_session_scenarios WHERE session_id=?').get(sessionId)?.scenario_id ?? 'water-at-class';
  if(stored!==scenarioId) {const error=new Error('Dialogue session belongs to another scenario');error.code='STEP_CONFLICT';throw error;}
  if (session.version!==dialogue.version || !Number.isInteger(session.step) || session.step<0 || session.step>dialogue.steps.length) throw new Error('Unsupported dialogue session');
  const history=db.prepare('SELECT a.client_id AS clientId,a.step,a.choice,a.correct,a.feedback,a.reply,a.created_at AS createdAt,v.verdict FROM dialogue_attempts a LEFT JOIN dialogue_attempt_verdicts v ON v.client_id=a.client_id WHERE a.session_id=? ORDER BY a.rowid').all(sessionId).map(row=>({...row,correct:row.verdict==='disputed'?null:!!row.correct,verdict:row.verdict ?? (row.correct?'correct':'incorrect')}));
  return {sessionId,step:dialogue.steps[session.step]?.id ?? null,complete:session.step===dialogue.steps.length,history};
}
export function getDialogue(dbPath,sessionId,scenarioId='water-at-class') {
  validateSession(sessionId);
  const selected=selectScenario(scenarioId);
  const db=openDb(dbPath);
  try {const d=structuredClone(selected.dialogue);d.steps=d.steps.map(({accepted,errors,feedback,...step})=>step);const lessonMap=new Map(getCurriculum().lessons.map(item=>[item.id,item.title]));d.relatedLessons=(d.lessonIds ?? []).filter(id=>lessonMap.has(id)).map(id=>({id,title:lessonMap.get(id)}));return {dialogue:d,state:readState(db,sessionId,scenarioId)};} finally {db.close();}
}
export function submitDialogue(dbPath,input) {
  if (!input || typeof input!=='object' || Array.isArray(input) || Object.keys(input).some(k=>!['sessionId','clientId','step','choice','scenarioId'].includes(k)) || !identifier(input.sessionId) || !identifier(input.clientId) || typeof input.step!=='string' || typeof input.choice!=='string') throw new RangeError('Invalid dialogue attempt');
  const scenarioId=input.scenarioId ?? 'water-at-class'; const {dialogue,responses}=selectScenario(scenarioId);
  const configured=dialogue.steps.find(step=>step.id===input.step);
  if(!configured || (configured.type==='input' ? !input.choice.trim() || input.choice.length>500 : !Object.hasOwn(responses,input.step) || !Object.hasOwn(responses[input.step],input.choice))) throw new RangeError('Invalid dialogue attempt');
  const db=openDb(dbPath);
  try {
    db.exec('BEGIN IMMEDIATE');
    try {
      const old=db.prepare('SELECT * FROM dialogue_attempts WHERE client_id=?').get(input.clientId);
      if (old) {
        if(old.session_id!==input.sessionId || old.step!==input.step || old.choice!==input.choice) {const error=new Error('Attempt ID already used');error.code='ID_CONFLICT';throw error;}
        const state=readState(db,input.sessionId,scenarioId);db.exec('COMMIT');
        const verdict=db.prepare('SELECT verdict FROM dialogue_attempt_verdicts WHERE client_id=?').get(input.clientId)?.verdict ?? (old.correct?'correct':'incorrect');
        return {attempt:{clientId:old.client_id,step:old.step,choice:old.choice,correct:verdict==='disputed'?null:!!old.correct,verdict,feedback:old.feedback,reply:old.reply,createdAt:old.created_at},state,replayed:true};
      }
      const state=readState(db,input.sessionId,scenarioId);
      if (state.complete || state.step!==input.step) {const error=new Error('Dialogue step changed');error.code='STEP_CONFLICT';throw error;}
      let outcome;
      if(configured.type==='input') {const grade=gradeCourseInput(configured,input.choice);outcome={...grade,correct:grade.verdict==='correct',reply:grade.verdict==='correct'?writtenReplies[scenarioId]:grade.verdict==='disputed'?'':'もう一度お願いします。'};}
      else {outcome=responses[input.step][input.choice];outcome={...outcome,verdict:outcome.correct?'correct':'incorrect'};}
      const createdAt=new Date().toISOString();
      db.prepare('INSERT INTO dialogue_sessions(session_id,version,step) VALUES(?,?,0) ON CONFLICT(session_id) DO NOTHING').run(input.sessionId,dialogue.version);
      db.prepare('INSERT INTO dialogue_session_scenarios(session_id,scenario_id) VALUES(?,?) ON CONFLICT(session_id) DO NOTHING').run(input.sessionId,scenarioId);
      db.prepare('INSERT INTO dialogue_attempts VALUES(?,?,?,?,?,?,?,?)').run(input.clientId,input.sessionId,input.step,input.choice,outcome.correct?1:0,outcome.feedback,outcome.reply,createdAt);
      db.prepare('INSERT INTO dialogue_attempt_verdicts VALUES(?,?)').run(input.clientId,outcome.verdict);
      if(outcome.correct) db.prepare('UPDATE dialogue_sessions SET step=step+1 WHERE session_id=?').run(input.sessionId);
      const updated=readState(db,input.sessionId,scenarioId);db.exec('COMMIT');
      return {attempt:{clientId:input.clientId,step:input.step,choice:input.choice,correct:outcome.verdict==='disputed'?null:outcome.correct,verdict:outcome.verdict,feedback:outcome.feedback,reply:outcome.reply,createdAt},state:updated,replayed:false};
    } catch(e) {db.exec('ROLLBACK');throw e;}
  } finally {db.close();}
}
