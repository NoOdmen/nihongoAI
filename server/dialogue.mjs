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
// Author-written scenarios: bounded input checking, pending linguistic review.
const newDialogues=[
 {id:'route-to-museum',title:'Как добраться до музея',description:'Вы у станции и спрашиваете прохожего о пути к музею. После ответа уточните транспорт и поблагодарите.',lessonIds:['starter-location','starter-means-de','starter-permission'],steps:[
  {id:'destination',line:'こんにちは。',translation:'Здравствуйте.',prompt:'Спросите, где музей. Используйте 博物館 и どこ.',accepted:['博物館はどこですか','はくぶつかんはどこですか'],errors:[{answers:['博物館はいくらですか','はくぶつかんはいくらですか'],feedback:'いくら спрашивает цену; для места используйте どこ.'}],feedback:'どこですか спрашивает о месте.',correctReply:'駅の近くです。'},
  {id:'transport',line:'駅の近くです。',translation:'Рядом со станцией.',prompt:'Спросите, можно ли доехать на автобусе. Используйте バスで行ってもいいですか.',accepted:['バスで行ってもいいですか','バスでいってもいいですか'],errors:[{answers:['バスで行きます','バスでいきます'],feedback:'Это утверждение. Для вопроса о возможности используйте 〜てもいいですか.'}],feedback:'バスで обозначает средство передвижения; 〜てもいいですか спрашивает о возможности.',correctReply:'はい、バスで行けます。'},
  {id:'thanks',line:'はい、バスで行けます。',translation:'Да, можно доехать на автобусе.',prompt:'Поблагодарите вежливо: ありがとうございます.',accepted:['ありがとうございます'],errors:[{answers:['すみません'],feedback:'すみません может означать «извините», но в этом задании требуется благодарность.'}],feedback:'ありがとうございます — вежливая благодарность.',correctReply:'どういたしまして。'}],
 ending:{speaker:'Прохожий',line:'どういたしまして。',translation:'Пожалуйста.',explanation:'Вы спросили дорогу и уточнили транспорт.'}},
 {id:'meeting-time',title:'Время встречи',description:'Вы договариваетесь с другом о встрече перед библиотекой. Предложите время, уточните место и согласитесь.',lessonIds:['starter-time-ni','starter-invitation','starter-location','starter-place-action'],steps:[
  {id:'time',line:'何時に会いますか。',translation:'Во сколько встретимся?',prompt:'Предложите встретиться в три часа: 三時に会いましょう.',accepted:['三時に会いましょう','さんじにあいましょう','三時にあいましょう','さんじに会いましょう'],errors:[{answers:['三時に会います','さんじにあいます'],feedback:'会います сообщает о действии; для предложения здесь используйте 会いましょう.'}],feedback:'三時に会いましょう предлагает встретиться в три часа.',correctReply:'三時ですね。どこで会いますか。'},
  {id:'place',line:'三時ですね。どこで会いますか。',translation:'В три часа, верно. Где встретимся?',prompt:'Предложите встретиться перед библиотекой: 図書館の前で会いましょう.',accepted:['図書館の前で会いましょう','としょかんのまえであいましょう','図書館の前であいましょう'],errors:[{answers:['図書館の後ろで会いましょう','としょかんのうしろであいましょう'],feedback:'後ろ означает «сзади»; перед библиотекой — 前.'}],feedback:'図書館の前で — перед библиотекой; で отмечает место встречи.',correctReply:'はい、図書館の前ですね。'},
  {id:'agree',line:'はい、図書館の前ですね。',translation:'Да, перед библиотекой.',prompt:'Подтвердите: はい、そうです.',accepted:['はいそうです','はい、そうです','はい,そうです','そうです'],errors:[{answers:['いいえそうです'],feedback:'いいえ выражает несогласие; для подтверждения используйте はい.'}],feedback:'はい、そうです подтверждает сказанное.',correctReply:'では、三時に。'}],
 ending:{speaker:'Друг',line:'では、三時に。',translation:'Тогда до трёх.',explanation:'Вы согласовали время и место встречи.'}},
 {id:'wrong-drink',title:'Проблема с заказом',description:'В кафе вам принесли кофе вместо заказанного чая. Вежливо сообщите об ошибке и попросите чай.',lessonIds:['starter-negative-copula','starter-polite-past','starter-counter-general'],steps:[
  {id:'problem',line:'お待たせしました。コーヒーです。',translation:'Спасибо за ожидание. Это кофе.',prompt:'Скажите: «Это не чай». Используйте これはお茶ではありません.',accepted:['これはお茶ではありません','これはおちゃではありません'],errors:[{answers:['これはお茶です','これはおちゃです'],feedback:'です утверждает, что это чай; для отрицания используйте ではありません.'}],feedback:'ではありません выражает вежливое отрицание.',correctReply:'すみません。何を注文しましたか。'},
  {id:'ordered',line:'すみません。何を注文しましたか。',translation:'Извините. Что вы заказали?',prompt:'Скажите: «Я заказал(а) чай». Используйте お茶を注文しました.',accepted:['お茶を注文しました','おちゃをちゅうもんしました','お茶をちゅうもんしました'],errors:[{answers:['お茶を注文します','おちゃをちゅうもんします'],feedback:'注文します относится к непрошедшему; здесь заказ уже сделан — 注文しました.'}],feedback:'注文しました — вежливая прошедшая форма «заказал(а)».',correctReply:'申し訳ありません。'},
  {id:'request',line:'申し訳ありません。',translation:'Приношу извинения.',prompt:'Вежливо попросите чай: お茶をください.',accepted:['お茶をください','おちゃをください'],errors:[{answers:['コーヒーをください'],feedback:'コーヒー — кофе; в этом заказе нужен お茶.'}],feedback:'お茶をください — вежливая просьба принести чай.',correctReply:'はい、お持ちします。'}],
 ending:{speaker:'Сотрудник',line:'はい、お持ちします。',translation:'Да, сейчас принесу.',explanation:'Вы сообщили об ошибке и попросили нужный напиток.'}}
 ,{id:'reschedule-appointment',title:'Перенос записи',description:'Вы звоните в клинику и хотите перенести запись на пятницу. Уточните возможность и подтвердите новое время.',lessonIds:['starter-want-action','starter-permission'],sources:[source('desire.html'),source('haveto.html')],steps:[
  {id:'change',line:'はい、受付です。',translation:'Здравствуйте, регистратура слушает.',prompt:'Скажите, что хотите изменить запись. Используйте 予約 и 変更したいです.',accepted:['予約を変更したいです','よやくをへんこうしたいです','予約をへんこうしたいです'],errors:[{answers:['予約を変更したくないです','よやくをへんこうしたくないです'],feedback:'したくないです выражает нежелание менять запись.'}],feedback:'変更したいです выражает желание изменить запись.',correctReply:'いつに変更しますか。'},
  {id:'day',line:'いつに変更しますか。',translation:'На когда перенести?',prompt:'Спросите, можно ли перенести запись на пятницу. Используйте 金曜日 и 変更してもいいですか.',accepted:['金曜日に変更してもいいですか','きんようびにへんこうしてもいいですか','金曜日にへんこうしてもいいですか'],errors:[{answers:['月曜日に変更してもいいですか','げつようびにへんこうしてもいいですか'],feedback:'月曜日 — понедельник; нужна пятница, 金曜日.'}],feedback:'金曜日に указывает новый день, 〜てもいいですか задаёт вопрос о возможности.',correctReply:'金曜日の三時はいかがですか。'},
  {id:'confirm',line:'金曜日の三時はいかがですか。',translation:'Как насчёт пятницы в три часа?',prompt:'Согласитесь и вежливо подтвердите просьбу, используя はい и お願いします.',accepted:['はいお願いします','はい、お願いします','はい,お願いします','はいおねがいします','はい、おねがいします'],errors:[{answers:['いいえお願いします','いいえおねがいします'],feedback:'いいえ выражает отказ; для согласия используйте はい.'}],feedback:'はい、お願いします вежливо подтверждает предложение.',correctReply:'では、金曜日の三時に変更します。'}],
 ending:{speaker:'Сотрудник',line:'では、金曜日の三時に変更します。',translation:'Тогда переносим на пятницу, на три часа.',explanation:'Вы попросили перенести запись и согласовали новое время.'}},
 {id:'address-procedure',title:'Смена адреса',description:'Вы в местном учреждении и хотите сообщить об изменении адреса. Узнайте, что нужно, и спросите о заполнении бланка.',lessonIds:['starter-want-action','starter-permission'],sources:[source('desire.html'),source('haveto.html')],steps:[
  {id:'purpose',line:'こんにちは。どうしましたか。',translation:'Здравствуйте. Чем помочь?',prompt:'Скажите, что хотите изменить адрес. Используйте 住所 и 変更したいです.',accepted:['住所を変更したいです','じゅうしょをへんこうしたいです','住所をへんこうしたいです'],errors:[{answers:['住所を変更したくないです','じゅうしょをへんこうしたくないです'],feedback:'したくないです означает, что вы не хотите менять адрес.'}],feedback:'住所を変更したいです сообщает о желании изменить адрес.',correctReply:'はい。'},
  {id:'requirements',line:'はい。',translation:'Да, слушаю.',prompt:'Спросите, что необходимо. Используйте 何 и 必要ですか.',accepted:['何が必要ですか','なにがひつようですか','何がひつようですか'],errors:[{answers:['何が必要ではありませんか','なにがひつようではありませんか'],feedback:'Отрицание меняет вопрос; спросите, что необходимо.'}],feedback:'何が必要ですか спрашивает, что требуется.',correctReply:'この書類が必要です。'},
  {id:'form',line:'この書類が必要です。',translation:'Нужен этот бланк.',prompt:'Спросите, можно ли писать в этом бланке. Используйте この書類に и 書いてもいいですか.',accepted:['この書類に書いてもいいですか','このしょるいにかいてもいいですか','この書類にかいてもいいですか'],errors:[{answers:['この書類に書いてください','このしょるいにかいてください'],feedback:'書いてください просит собеседника написать; спросите разрешения для себя.'}],feedback:'書いてもいいですか спрашивает разрешение писать.',correctReply:'はい、どうぞ。'}],
 ending:{speaker:'Сотрудник',line:'はい、どうぞ。',translation:'Да, пожалуйста.',explanation:'Вы объяснили цель, спросили о необходимом и уточнили заполнение бланка.'}}

];
for(const entry of newDialogues){const {steps,...rest}=entry;scenarios[entry.id]={dialogue:{...rest,version:'1',status:'review_needed',attribution:'Авторский сценарий; языковая проверка человеком впереди.',steps:steps.map(step=>({...step,speaker:entry.id==='route-to-museum'?'Прохожий':entry.id==='meeting-time'?'Друг':'Сотрудник',type:'input'}))},responses:{}};}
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
  try {const d=structuredClone(selected.dialogue);d.steps=d.steps.map(({accepted,errors,feedback,correctReply,...step})=>step);const lessonMap=new Map(getCurriculum().lessons.map(item=>[item.id,item.title]));d.relatedLessons=(d.lessonIds ?? []).filter(id=>lessonMap.has(id)).map(id=>({id,title:lessonMap.get(id)}));return {dialogue:d,state:readState(db,sessionId,scenarioId)};} finally {db.close();}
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
      if(configured.type==='input') {const grade=gradeCourseInput(configured,input.choice);outcome={...grade,correct:grade.verdict==='correct',reply:grade.verdict==='correct'?(configured.correctReply ?? writtenReplies[scenarioId]):grade.verdict==='disputed'?'':'もう一度お願いします。'};}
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
