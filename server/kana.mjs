import { DatabaseSync } from 'node:sqlite';

// Authored tables, checked against the active Tae Kim kana sections. Stroke order and kanji remain out of scope.
const readings=['a','i','u','e','o','ka','ki','ku','ke','ko','sa','shi','su','se','so','ta','chi','tsu','te','to','na','ni','nu','ne','no','ha','hi','fu','he','ho','ma','mi','mu','me','mo','ya','yu','yo','ra','ri','ru','re','ro','wa','wo','n'];
const hiragana=Array.from('あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをん');
const katakana=Array.from('アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲン');
const tables={hiragana:hiragana.map((character,index)=>[character,readings[index]]),katakana:katakana.map((character,index)=>[character,readings[index]])};
const voicedReadings=['ga','gi','gu','ge','go','za','ji','zu','ze','zo','da','ji','zu','de','do','ba','bi','bu','be','bo','pa','pi','pu','pe','po'];
const voiced={hiragana:Array.from('がぎぐげござじずぜぞだぢづでどばびぶべぼぱぴぷぺぽ'),katakana:Array.from('ガギグゲゴザジズゼゾダヂヅデドバビブベボパピプペポ')};
const stems=[['き','キ','ky'],['し','シ','sh'],['ち','チ','ch'],['に','ニ','ny'],['ひ','ヒ','hy'],['み','ミ','my'],['り','リ','ry'],['ぎ','ギ','gy'],['じ','ジ','j'],['び','ビ','by'],['ぴ','ピ','py']];
const yoon={hiragana:[],katakana:[]};
for(const [h,k,prefix] of stems) for(const [smallH,smallK,vowel] of [['ゃ','ャ','a'],['ゅ','ュ','u'],['ょ','ョ','o']]) { yoon.hiragana.push([h+smallH,prefix+vowel]); yoon.katakana.push([k+smallK,prefix+vowel]); }
const groups=Object.fromEntries(['hiragana','katakana'].map(script=>[script,{voiced:voiced[script].map((character,index)=>[character,voicedReadings[index]]),yoon:yoon[script]}]));
const allReadings=new Set([...readings,...voicedReadings,...yoon.hiragana.map(row=>row[1])]);
const identifiers=value=>typeof value==='string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
function openDb(path) {
  const db=new DatabaseSync(path);
  try {db.exec(`PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS kana_attempts(client_id TEXT PRIMARY KEY,version TEXT NOT NULL,script TEXT NOT NULL,character TEXT NOT NULL,answer TEXT NOT NULL,correct INTEGER NOT NULL,feedback TEXT NOT NULL,created_at TEXT NOT NULL);`);return db;}
  catch(error) {db.close();throw error;}
}
function state(db) {
  const attempts=db.prepare('SELECT client_id AS clientId,version,script,character,answer,correct,feedback,created_at AS createdAt FROM kana_attempts ORDER BY rowid').all().map(row=>({...row,correct:!!row.correct}));
  return {attempts};
}
export function getKana(dbPath) {
  const db=openDb(dbPath);
  try {
    return {lesson:{id:'kana-basic',version:'3',title:'Основные знаки и сочетания каны',description:'Основные знаки, озвончение и выбранные сочетания с малыми ゃ・ゅ・ょ. Порядок написания и кандзи не рассматриваются.',provenance:'Чтения сверены с локальными таблицами хираганы и катаканы руководства Тэ Кима; таблица составлена для приложения.',drills:Object.entries(tables).map(([id,rows])=>({id,title:id==='hiragana'?'Хирагана':'Катакана',table:rows.map(([character,reading])=>({character,reading})),options:[...readings],groups:Object.fromEntries(Object.entries(groups[id]).map(([name,items])=>[name,items.map(([character,reading])=>({character,reading}))]))}))},state:state(db)};
  } finally {db.close();}
}
export function submitKana(dbPath,input) {
  if(!input || typeof input!=='object' || Array.isArray(input) || Object.keys(input).some(k=>!['clientId','script','character','answer'].includes(k)) || !identifiers(input.clientId) || typeof input.script!=='string' || !Object.hasOwn(tables,input.script) || typeof input.character!=='string' || typeof input.answer!=='string' || !allReadings.has(input.answer)) throw new RangeError('Invalid kana attempt');
  const row=[...tables[input.script],...groups[input.script].voiced,...groups[input.script].yoon].find(([character])=>character===input.character);
  if(!row) throw new RangeError('Invalid kana character');
  const db=openDb(dbPath);
  try {
    db.exec('BEGIN IMMEDIATE');
    try {
      const previous=db.prepare('SELECT * FROM kana_attempts WHERE client_id=?').get(input.clientId);
      if(previous) {
        if(previous.script!==input.script || previous.character!==input.character || previous.answer!==input.answer) {const error=new Error('Attempt ID already used');error.code='ID_CONFLICT';throw error;}
        const result=state(db);db.exec('COMMIT');
        return {attempt:{clientId:previous.client_id,version:previous.version,script:previous.script,character:previous.character,answer:previous.answer,correct:!!previous.correct,feedback:previous.feedback,createdAt:previous.created_at},state:result,replayed:true};
      }
      const correct=input.answer===row[1],feedback=correct?`Верно: ${row[0]} читается «${row[1]}».`:`${row[0]} читается «${row[1]}». Попробуйте ещё раз.`,createdAt=new Date().toISOString();
      db.prepare('INSERT INTO kana_attempts VALUES(?,?,?,?,?,?,?,?)').run(input.clientId,'3',input.script,input.character,input.answer,correct?1:0,feedback,createdAt);
      const result=state(db);db.exec('COMMIT');
      return {attempt:{clientId:input.clientId,version:'3',script:input.script,character:input.character,answer:input.answer,correct,feedback,createdAt},state:result,replayed:false};
    } catch(error) {db.exec('ROLLBACK');throw error;}
  } finally {db.close();}
}
