import { DatabaseSync } from 'node:sqlite';
import { searchDictionary } from './dictionary.mjs';

const reading = {
  id:'starter-two-books',version:'1',title:'Две книги',status:'review_needed',
  coverage:'Авторский короткий текст по начальным конструкциям; ожидает лингвистической проверки. Уровень JLPT не установлен.',
  passage:[
    {segments:[{text:'これは'},{text:'私',reading:'わたし'},{text:'の'},{text:'本',reading:'ほん'},{text:'です。'}],translation:'Это моя книга.'},
    {segments:[{text:'それも'},{text:'私',reading:'わたし'},{text:'の'},{text:'本',reading:'ほん'},{text:'です。'}],translation:'То тоже моя книга.'},
    {segments:[{text:'これは'},{text:'水',reading:'みず'},{text:'ですか。'}],translation:'Это вода?'},
    {segments:[{text:'いいえ、これは'},{text:'水',reading:'みず'},{text:'ではありません。'}],translation:'Нет, это не вода.'}
  ],
  glossary:[{japanese:'私',reading:'わたし',meaning:'я'},{japanese:'本',reading:'ほん',meaning:'книга'},{japanese:'水',reading:'みず',meaning:'вода'},{japanese:'それ',reading:'それ',meaning:'то'},{japanese:'も',reading:'も',meaning:'тоже'}],
  questions:[
    {id:'owner',prompt:'Чья это книга?',options:['Моя','Друга','Не сказано'],answer:'Моя',feedback:'私の本 — «моя книга».'},
    {id:'also',prompt:'Что сказано о другом предмете?',options:['Это тоже моя книга.','Это вода.','Это кошка.'],answer:'Это тоже моя книга.',feedback:'それも私の本です — «то тоже моя книга».'},
    {id:'water',prompt:'Это вода?',options:['Да.','Нет.','Ответа нет.'],answer:'Нет.',feedback:'水ではありません — вежливое отрицание: «не вода».'}
  ],
  sources:[{kind:'local',locator:'МАТЕРИАЛ/TaeKim/TaeKim_RU.zip!TaeKimJapaneseGuideRu-master/particles.html',status:'license_unverified'},{kind:'local',locator:'МАТЕРИАЛ/TaeKim/TaeKim_RU.zip!TaeKimJapaneseGuideRu-master/particles3.html',status:'license_unverified'},{kind:'local',locator:'МАТЕРИАЛ/TaeKim/TaeKim_RU.zip!TaeKimJapaneseGuideRu-master/question.html',status:'license_unverified'},{kind:'public',locator:'https://www.irodori.jpf.go.jp/assets/data/starter/pdf/X_L03.pdf#page=17',status:'reference_only'}]
};

const source=name=>({kind:'local',locator:`МАТЕРИАЛ/TaeKim/TaeKim_RU.zip!TaeKimJapaneseGuideRu-master/${name}`,status:'license_unverified'});
const newReadings=[
  {id:'starter-library-schedule',version:'1',title:'Клуб чтения в библиотеке',status:'review_needed',coverage:'Авторское объявление; лингвистическая проверка впереди, уровень JLPT не установлен.',wordIds:['toshokan','shichiji','hachiji','hon','yomimasu'],
   passage:[{segments:[{text:'図書館',reading:'としょかん'},{text:'で、'},{text:'本',reading:'ほん'},{text:'を'},{text:'読',reading:'よ'},{text:'みます。'}],translation:'В библиотеке читаем книги.'},{segments:[{text:'七時',reading:'しちじ'},{text:'から'},{text:'八時',reading:'はちじ'},{text:'までです。'}],translation:'С семи до восьми часов.'}],
   questions:[{id:'schedule-start',prompt:'Во сколько начинается указанное время?',options:['В семь.','В восемь.','В девять.'],answer:'В семь.',feedback:'七時から — начиная с семи часов.'},{id:'schedule-end',prompt:'До какого времени указана библиотека?',options:['До семи.','До восьми.','До десяти.'],answer:'До восьми.',feedback:'八時まで — до восьми часов.'},{id:'schedule-action',prompt:'Что делают с книгами?',options:['Читают.','Покупают.','Получают.'],answer:'Читают.',feedback:'本を読みます — читать книги.'}],sources:[source('particles2.html'),source('numbers.html')]},
  {id:'starter-cafe-order',version:'1',title:'Заказ фруктов',status:'review_needed',coverage:'Авторская сценка; лингвистическая проверка впереди, уровень JLPT не установлен.',wordIds:['ringo','hitotsu','futatsu'],
   passage:[{segments:[{text:'りんごをひとつください。'}],translation:'Одно яблоко, пожалуйста.'},{segments:[{text:'みかんをふたつください。'}],translation:'Два мандарина, пожалуйста.'},{segments:[{text:'はい、どうぞ。'}],translation:'Да, пожалуйста.'}],
   questions:[{id:'order-water',prompt:'Сколько яблок заказано?',options:['Одна.','Две.','Три.'],answer:'Одна.',feedback:'りんごをひとつ — одно яблоко.'},{id:'order-apples',prompt:'Что заказали в количестве двух штук?',options:['Книги.','Мандарины.','Билеты.'],answer:'Мандарины.',feedback:'みかんをふたつ — два мандарина.'}],sources:[source('numbers.html'),source('requests.html')]},
  {id:'starter-route-message',version:'1',title:'Сообщение о маршруте',status:'review_needed',coverage:'Авторское сообщение; лингвистическая проверка впереди, уровень JLPT не установлен.',wordIds:['gakkou','eki','arukimasu','tomodachi'],
   passage:[{segments:[{text:'学校',reading:'がっこう'},{text:'で'},{text:'友達',reading:'ともだち'},{text:'に'},{text:'会',reading:'あ'},{text:'います。'}],translation:'Встречаюсь с другом в школе.'},{segments:[{text:'駅',reading:'えき'},{text:'まで'},{text:'一緒',reading:'いっしょ'},{text:'に'},{text:'歩',reading:'ある'},{text:'きます。'}],translation:'Вместе идём пешком до станции.'}],
   questions:[{id:'route-start',prompt:'Где происходит встреча?',options:['В школе.','На станции.','В парке.'],answer:'В школе.',feedback:'学校で友達に会います — встречаюсь с другом в школе.'},{id:'route-end',prompt:'Куда они идут?',options:['В библиотеку.','На станцию.','В школу.'],answer:'На станцию.',feedback:'駅まで — до станции.'},{id:'route-friends',prompt:'С кем идёт говорящий?',options:['С другом.','С преподавателем.','Один.'],answer:'С другом.',feedback:'В тексте упомянут друг; 一緒に означает «вместе».'}],sources:[source('particles2.html'),source('numbers.html')]}
];
const readings=[reading,...newReadings];
export function listReadings() {return readings.map(({id,title})=>({id,title}));}
function selectReading(id='starter-two-books') {const found=readings.find(item=>item.id===id);if(!found)throw new RangeError('Unknown reading');return found;}

export function getReading(id='starter-two-books') {
  const selected=selectReading(id);
  const {questions,...rest} = selected;
  if(selected.wordIds) {const words=new Map(searchDictionary().entries.map(item=>[item.id,item]));rest.glossary=selected.wordIds.map(wordId=>{const word=words.get(wordId);if(!word)throw new Error('Missing glossary word');return {id:word.id,japanese:word.japanese,reading:word.reading,meaning:word.meaning};});}
  return structuredClone({...rest,questions:questions.map(({answer,feedback,...item}) => item)});
}
function openDb(path) {
  const db = new DatabaseSync(path);
  try {db.exec('PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS reading_attempts (client_id TEXT PRIMARY KEY, question_id TEXT NOT NULL, answer TEXT NOT NULL, result_json TEXT NOT NULL)'); return db;}
  catch (error) {db.close(); throw error;}
}
export function submitReading(dbPath,input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(k => !['clientId','questionId','answer','readingId'].includes(k)) || typeof input.clientId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(input.clientId)) throw new RangeError('Invalid reading attempt');
  const selected=selectReading(input.readingId ?? 'starter-two-books');
  const question = selected.questions.find(item => item.id === input.questionId);
  if (!question || !question.options.includes(input.answer)) throw new RangeError('Invalid answer');
  const db = openDb(dbPath);
  try {
    db.exec('BEGIN IMMEDIATE');
    try {
      const old = db.prepare('SELECT * FROM reading_attempts WHERE client_id=?').get(input.clientId);
      if (old) {
        if (old.question_id !== input.questionId || old.answer !== input.answer || JSON.parse(old.result_json).readingId!==selected.id) {const error = new Error('Attempt ID already used'); error.code='ID_CONFLICT'; throw error;}
        db.exec('COMMIT'); return {...JSON.parse(old.result_json),replayed:true};
      }
      const result = {clientId:input.clientId,readingId:selected.id,version:selected.version,questionId:question.id,answer:input.answer,verdict:input.answer === question.answer ? 'correct' : 'incorrect',feedback:question.feedback,createdAt:new Date().toISOString()};
      db.prepare('INSERT INTO reading_attempts VALUES (?,?,?,?)').run(input.clientId,question.id,input.answer,JSON.stringify(result));
      db.exec('COMMIT'); return {...result,replayed:false};
    } catch (error) {db.exec('ROLLBACK'); throw error;}
  } finally {db.close();}
}
export function getReadingState(dbPath,id='starter-two-books') {
  selectReading(id);
  const db = openDb(dbPath);
  try {return {attempts:db.prepare('SELECT result_json FROM reading_attempts ORDER BY rowid').all().map(row => JSON.parse(row.result_json)).filter(item=>item.readingId===id)};}
  finally {db.close();}
}
