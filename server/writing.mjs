import { DatabaseSync } from 'node:sqlite';

const tasks = [
  {id:'eat-polite',lessonId:'starter-polite-verbs',prompt:'Напишите вежливо: «Ем / буду есть».',constraints:'Используйте глагол 食べる в форме ます.',accepted:['食べます','たべます'],errors:[{answers:['食べる','たべる'],feedback:'Для этого задания нужна вежливая форма на ます: 食べます.'},{answers:['食べません','たべません'],feedback:'ません выражает отрицание; здесь требуется утвердительное действие: 食べます.'}]},
  {id:'drink-water',lessonId:'starter-object-wo',prompt:'Напишите: «Пью / буду пить воду».',constraints:'Используйте 水 и 飲みます; отметьте объект частицей を.',accepted:['水を飲みます','みずをのみます','水をのみます','みずを飲みます'],errors:[{answers:['水飲みます','みずのみます','水のみます','みず飲みます'],feedback:'В этом задании отметьте воду как объект частицей を: 水を飲みます.'},{answers:['水を飲みません','みずをのみません','水をのみません','みずを飲みません'],feedback:'ません выражает отрицание; нужна утвердительная форма 飲みます.'}]},
  {id:'wake-seven',lessonId:'starter-time-ni',prompt:'Напишите: «Встаю / встану в семь часов».',constraints:'Используйте 七時 и 起きます; отметьте точное время частицей に.',accepted:['七時に起きます','しちじにおきます','七時におきます','しちじに起きます'],errors:[{answers:['七時起きます','しちじおきます','七時おきます','しちじ起きます'],feedback:'В этом задании после времени на часах нужна に: 七時に起きます.'},{answers:['七時に起きません','しちじにおきません','七時におきません','しちじに起きません'],feedback:'ません выражает отрицание; нужна утвердительная форма 起きます.'}]}
];
const coverage = 'Три авторских задания с ограниченным набором автоматически проверяемых вариантов; лингвистическая проверка человеком впереди, уровень JLPT не определяется.';
const normalize = value => value.normalize('NFKC').replace(/\s/gu,'').replace(/[。．.!！]+$/u,'');

export function getWriting() {
  return {id:'starter-writing',version:'1',status:'review_needed',coverage,tasks:tasks.map(({accepted,errors,...task}) => ({...task}))};
}
function openDb(path) {
  const db = new DatabaseSync(path);
  try {db.exec('PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS writing_attempts (client_id TEXT PRIMARY KEY, task_id TEXT NOT NULL, answer TEXT NOT NULL, result_json TEXT NOT NULL)');return db;}
  catch (error) {db.close();throw error;}
}
export function submitWriting(dbPath,input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(k => !['clientId','taskId','answer'].includes(k)) || typeof input.clientId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(input.clientId) || typeof input.answer !== 'string' || !input.answer.trim() || input.answer.length > 500) throw new RangeError('Invalid writing attempt');
  const task = tasks.find(item => item.id === input.taskId);
  if (!task) throw new RangeError('Unknown task');
  const db = openDb(dbPath);
  try {
    db.exec('BEGIN IMMEDIATE');
    try {
      const old = db.prepare('SELECT * FROM writing_attempts WHERE client_id=?').get(input.clientId);
      if (old) {
        if (old.task_id !== input.taskId || old.answer !== input.answer) {const error = new Error('Attempt ID already used');error.code='ID_CONFLICT';throw error;}
        db.exec('COMMIT');return {...JSON.parse(old.result_json),replayed:true};
      }
      const answer = normalize(input.answer);
      const error = task.errors.find(item => item.answers.some(value => normalize(value) === answer));
      const correct = task.accepted.some(value => normalize(value) === answer);
      const verdict = correct ? 'correct' : error ? 'incorrect' : 'disputed';
      const feedback = correct ? 'Верно для условий этого задания.' : error?.feedback ?? 'Ответ не совпал с предусмотренными вариантами. Он может быть верным; автоматическая проверка не может это определить.';
      const result = {clientId:input.clientId,writingId:'starter-writing',version:'1',taskId:task.id,answer:input.answer,verdict,feedback,createdAt:new Date().toISOString()};
      db.prepare('INSERT INTO writing_attempts VALUES (?,?,?,?)').run(input.clientId,task.id,input.answer,JSON.stringify(result));
      db.exec('COMMIT');return {...result,replayed:false};
    } catch (error) {db.exec('ROLLBACK');throw error;}
  } finally {db.close();}
}
export function getWritingState(dbPath) {
  const db = openDb(dbPath);
  try {return {attempts:db.prepare('SELECT result_json FROM writing_attempts ORDER BY rowid').all().map(row => JSON.parse(row.result_json))};}
  finally {db.close();}
}
