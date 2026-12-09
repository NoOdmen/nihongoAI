import { DatabaseSync } from 'node:sqlite';
import { getCurriculum } from './curriculum.mjs';
import { dictionaryExtra } from './dictionary-extra.mjs';
import { inflectedForms } from './dictionary-inflections.mjs';

// Small authored index; fields and examples require linguistic review.
const words = [
  {id:'hon',japanese:'本',reading:'ほん',meaning:'книга',partOfSpeech:'существительное'},
  {id:'neko',japanese:'猫',reading:'ねこ',meaning:'кошка',partOfSpeech:'существительное'},
  {id:'mizu',japanese:'水',reading:'みず',meaning:'вода',partOfSpeech:'существительное'},
  {id:'watashi',japanese:'私',reading:'わたし',meaning:'я',partOfSpeech:'местоимение'},
  {id:'tomodachi',japanese:'友達',reading:'ともだち',meaning:'друг',partOfSpeech:'существительное'},
  {id:'kore',japanese:'これ',reading:'これ',meaning:'это',partOfSpeech:'местоимение'},
  {id:'sore',japanese:'それ',reading:'それ',meaning:'то',partOfSpeech:'местоимение'},
  {id:'tsukue',japanese:'机',reading:'つくえ',meaning:'стол',partOfSpeech:'существительное'},
  {id:'heya',japanese:'部屋',reading:'へや',meaning:'комната',partOfSpeech:'существительное'},
  {id:'kouen',japanese:'公園',reading:'こうえん',meaning:'парк',partOfSpeech:'существительное'},
  {id:'ue',japanese:'上',reading:'うえ',meaning:'верх, на',partOfSpeech:'существительное'},
  {id:'shita',japanese:'下',reading:'した',meaning:'низ, под',partOfSpeech:'существительное'},
  {id:'eki',japanese:'駅',reading:'えき',meaning:'станция',partOfSpeech:'существительное'},
  {id:'gakkou',japanese:'学校',reading:'がっこう',meaning:'школа',partOfSpeech:'существительное'},
  {id:'toshokan',japanese:'図書館',reading:'としょかん',meaning:'библиотека',partOfSpeech:'существительное'}
];
const existingRefs = {
  hon:[['starter-topic-copula',0],['starter-object-wo',1]], neko:[['starter-topic-copula',1],['starter-like',0]],
  mizu:[['starter-object-wo',0]], watashi:[['starter-possessive-no',0]], tomodachi:[['starter-possessive-no',1]],
  kore:[['starter-topic-copula',0]], sore:[['starter-possessive-no',1]], tsukue:[['starter-place-existence',0]],
  heya:[['starter-place-existence',1]], kouen:[['starter-person-existence',0]], ue:[['starter-location',0]],
  shita:[['starter-location',1]], eki:[['starter-destination',0]], gakkou:[['starter-from-to',0]], toshokan:[['starter-place-action',0]]
};
// Explicit links use only examples containing the exact written form of this entry.
const extraRefs = {
  hon:[['starter-negative-copula',0],['starter-also-mo',0],['starter-verb-negative',0],['starter-past-negative',0],['starter-past-question',0],['starter-permission',1],['starter-shop-question',0],['starter-adjective-noun',0],['starter-reason-kara',1],['starter-adjective-past',0],['starter-want-object',1],['starter-want-action',0],['starter-purpose-motion',0],['starter-te-form',0],['starter-progressive',0],['starter-connect-actions',0],['starter-after-tekara',1],['starter-no-need',0],['starter-before-maeni',0]],
  neko:[['starter-question-ka',0]],
  mizu:[['starter-polite-request',0],['starter-want-object',0],['starter-want-action',1],['starter-purpose-motion',1],['starter-progressive',1],['starter-obligation',0]],
  nihongo:[['starter-ability-koto',0]],
  toshokan:[['starter-purpose-motion',0]],
  pen:[['starter-te-form',1]],
  kouen:[['starter-invitation',0]],
  eki:[['starter-travel-time',0]]
};
extraRefs.hon.push(['starter-relative-clause',0],['starter-toki-before',0],['starter-toki-after',0],['starter-favor-kureru',1],['starter-condition-tara',0],['starter-even-if',1],['starter-tari-list',0],['starter-plain-polite',0],['starter-opinion',1],['starter-quoted-speech',1]);
extraRefs.mizu.push(['starter-tari-list',0]);
extraRefs.tomodachi=[['next-favor-morau',0]];
extraRefs.hon.push(['continuation-contrast-keredo',0]);
extraRefs.mise=[['continuation-reasons-shi',0]];
extraRefs.hon.push(['continuation-decide-koto',0],['continuation-report-instruction',0],['continuation-prepare-oku',1],['continuation-regret-shimau',0]);
extraRefs.toshokan.push(['continuation-reported-source',1]);
words.push({id:'tenkiyohou',japanese:'天気予報',reading:'てんきよほう',meaning:'прогноз погоды',partOfSpeech:'существительное',exampleRefs:[['continuation-reported-source',0]]},{id:'kaigi',japanese:'会議',reading:'かいぎ',meaning:'собрание',partOfSpeech:'существительное',exampleRefs:[['continuation-arranged-koto',0]]});
words.push(
{id:'nuance-sobo',japanese:'祖母',reading:'そぼ',meaning:'бабушка',partOfSpeech:'существительное',exampleRefs:[['continuation-every-time',0]]},
{id:'nuance-rekishi',japanese:'歴史',reading:'れきし',meaning:'история',partOfSpeech:'существительное',exampleRefs:[['continuation-purpose-tame',0]]},
{id:'nuance-ocha',japanese:'お茶',reading:'おちゃ',meaning:'чай',partOfSpeech:'существительное',exampleRefs:[['continuation-while-uchi',0]]},
{id:'nuance-tasuke',japanese:'助け',reading:'たすけ',meaning:'помощь',partOfSpeech:'существительное',exampleRefs:[['continuation-thanks-okage',0]]},
{id:'nuance-juutai',japanese:'渋滞',reading:'じゅうたい',meaning:'пробка',partOfSpeech:'существительное',exampleRefs:[['continuation-cause-sei',0]]},
{id:'nuance-kirai',japanese:'嫌い',reading:'きらい',meaning:'не нравиться',partOfSpeech:'な-прилагательное',exampleRefs:[['continuation-not-necessarily',0]]});
extraRefs.kouen.push(['starter-na-past-negative',1]);
extraRefs.kinou=[['starter-i-past-negative',1]];
extraRefs.pen.push(['starter-existence-question',0]);
words.push(...dictionaryExtra);
words.push({id:'botan',japanese:'ボタン',reading:'ぼたん',meaning:'кнопка',partOfSpeech:'существительное',exampleRefs:[['starter-condition-to',0]]});
words.push({id:'sushi',japanese:'すし',reading:'すし',meaning:'суши',partOfSpeech:'существительное',exampleRefs:[['starter-experience',0]]},{id:'samuku',japanese:'寒く',reading:'さむく',meaning:'холодно (форма 寒い)',partOfSpeech:'い-прилагательное',exampleRefs:[['starter-become',0]]});
const parts = ['существительное','глагол','местоимение','い-прилагательное','な-прилагательное','наречие','счётное слово'];
const normalize = value => value.normalize('NFKC').toLocaleLowerCase('ru').trim();
const coverage = 'Авторские словарные записи по примерам начальных уроков; это не полный словарь и не подтверждение уровня JLPT. Чтения и переводы требуют лингвистической проверки.';

function entries() {
  const course = getCurriculum();
  const lessons = new Map(course.lessons.map(lesson => [lesson.id,lesson]));
  return words.map(word => {
    const refs = [...(word.exampleRefs ?? existingRefs[word.id] ?? []),...(extraRefs[word.id] ?? [])];
    if (!Array.isArray(refs) || !refs.length) throw new Error('Missing dictionary example reference');
    const examples = refs.map(([id,index]) => {const example=lessons.get(id)?.examples[index]; if(!example) throw new Error('Missing dictionary example');return {...example,lessonId:id};});
    const lessonIds = [...new Set(refs.map(([id]) => id))];
    const sources = lessonIds.flatMap(id => lessons.get(id).sources.map(source => ({...source,lessonId:id})));
    const {exampleRefs,...publicWord}=word;
    return {...publicWord,examples,sources,lessonIds};
  });
}

export function searchDictionary(query = '', partOfSpeech = '', lessonId = '') {
  if (typeof query !== 'string' || query.length > 200 || typeof partOfSpeech !== 'string' || (partOfSpeech && !parts.includes(partOfSpeech)) || typeof lessonId !== 'string') throw new RangeError('Invalid dictionary query');
  const lesson = lessonId ? getCurriculum().lessons.find(item => item.id === lessonId) : null;
  if (lessonId && !lesson) throw new RangeError('Unknown lesson');
  const needle = normalize(query);
  const matches = entries().flatMap(word => {
    if ((lessonId && !word.lessonIds.includes(lessonId)) || (partOfSpeech && word.partOfSpeech!==partOfSpeech)) return [];
    const direct = !needle || [word.japanese,word.reading,word.meaning].some(value => normalize(value).includes(needle));
    const form = needle && inflectedForms(word.id).find(value => normalize(value)===needle);
    if (!direct && !form) return [];
    return [{...word,match:direct ? {type:'entry'} : {type:'inflection',form}}];
  });
  return {version:'1',status:'review_needed',coverage,query,partOfSpeech,lessonId,lessonTitle:lesson?.title ?? null,partsOfSpeech:parts,total:matches.length,entries:matches};
}

function openDb(path) {
  const db = new DatabaseSync(path);
  try {db.exec('PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS favorites (word_id TEXT PRIMARY KEY)'); return db;}
  catch (error) {db.close(); throw error;}
}
export function getDictionaryFavorites(dbPath) {
  const db = openDb(dbPath);
  try {return {ids:db.prepare('SELECT word_id FROM favorites ORDER BY word_id').all().map(row => row.word_id)};}
  finally {db.close();}
}
export function setDictionaryFavorite(dbPath,input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(k => !['id','favorite'].includes(k)) || typeof input.favorite !== 'boolean' || !words.some(word => word.id === input.id)) throw new RangeError('Invalid favorite');
  const db = openDb(dbPath);
  try {
    if (input.favorite) db.prepare('INSERT OR IGNORE INTO favorites VALUES (?)').run(input.id);
    else db.prepare('DELETE FROM favorites WHERE word_id=?').run(input.id);
    return {ids:db.prepare('SELECT word_id FROM favorites ORDER BY word_id').all().map(row => row.word_id)};
  } finally {db.close();}
}
