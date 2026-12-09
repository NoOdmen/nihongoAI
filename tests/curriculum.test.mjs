import test from 'node:test';
import assert from 'node:assert/strict';
import { getCurriculum } from '../server/curriculum.mjs';

test('starter curriculum has navigable prerequisites and answerable choices', () => {
  const course = getCurriculum();
  const lessons = new Set(), exercises = new Set();
  assert.equal(course.status,'review_needed');
  assert.ok(course.lessons.length >= 2);
  for (const lesson of course.lessons) {
    assert.ok(!lessons.has(lesson.id));
    for (const prerequisite of lesson.prerequisites) assert.ok(lessons.has(prerequisite), `Missing or cyclic prerequisite ${prerequisite}`);
    lessons.add(lesson.id);
    assert.ok(lesson.sources.length && lesson.examples.length && lesson.exercises.length);
    for (const example of lesson.examples) assert.ok(example.japanese && example.reading && example.translation);
    for (const exercise of lesson.exercises) {
      assert.ok(!exercises.has(exercise.id)); exercises.add(exercise.id);
      if(exercise.type==='choice') {assert.ok(Number.isInteger(exercise.answerIndex) && exercise.answerIndex >= 0 && exercise.answerIndex < exercise.options.length);assert.equal(new Set(exercise.options).size,exercise.options.length);}
      else if(exercise.type==='input') assert.ok(Array.isArray(exercise.accepted) && exercise.accepted.length && Array.isArray(exercise.errors));
      else assert.fail('Unexpected exercise type');
    }
  }
  course.lessons.length = 0;
  assert.ok(getCurriculum().lessons.length > 0);
});

test('situational sequence distinguishes requests, permission and price questions', () => {
  const lessons = new Map(getCurriculum().lessons.map(item => [item.id,item]));
  const expected = [
    ['starter-polite-request','starter-past-question',['水を飲んでください。','Пожалуйста, съешьте это.']],
    ['starter-permission','starter-polite-request',['水を飲んでもいいですか。','Можно мне прочитать эту книгу?']],
    ['starter-shop-question','starter-permission',['この本はいくらですか。','Сколько это стоит?']]
  ];
  for (const [id,prerequisite,answers] of expected) {
    const lesson=lessons.get(id);
    assert.ok(lesson.prerequisites.includes(prerequisite));
    assert.deepEqual(lesson.exercises.map(item => item.options[item.answerIndex]),answers);
    assert.ok(lesson.examples.every(item => item.japanese && item.reading && item.translation));
    assert.ok(lesson.sources.every(item => item.locator && ['license_unverified','reference_only'].includes(item.status)));
  }
  assert.ok(lessons.get('starter-shop-question').sources.some(item => item.locator === 'https://www.irodori.jpf.go.jp/assets/data/starter/pdf/X_L16.pdf#page=22' && item.status === 'reference_only'));
});

test('past-tense unit follows the first unit and contrasts affirmation, negation and questions', () => {
  const lessons = new Map(getCurriculum().lessons.map(item => [item.id,item]));
  const expected = [
    ['starter-polite-past','starter-time-ni',['昨日、本を読みました。','Я выпил воду в семь часов.']],
    ['starter-past-negative','starter-polite-past',['昨日、本を読みませんでした。','Отрицание относится к прошлому.']],
    ['starter-past-question','starter-past-negative',['昨日、本を読みましたか。','いいえ、飲みませんでした。']]
  ];
  for (const [id,prerequisite,answers] of expected) {
    const lesson=lessons.get(id);
    assert.ok(lesson.prerequisites.includes(prerequisite));
    assert.deepEqual(lesson.exercises.map(item => item.options[item.answerIndex]),answers);
    assert.ok(lesson.examples.every(item => item.japanese && item.reading && item.translation));
    assert.ok(lesson.sources.every(item => item.status === 'license_unverified'));
  }
});

test('new action lessons follow the existing sequence and have stable answer keys', () => {
  const lessons = getCurriculum().lessons;
  const byId = new Map(lessons.map(lesson => [lesson.id,lesson]));
  const expected = [
    ['starter-polite-verbs','starter-possessive-no',['飲みます。','Ем / буду есть.']],
    ['starter-object-wo','starter-polite-verbs',['Книга.','水を飲みます。']],
    ['starter-verb-negative','starter-object-wo',['水を飲みません。','読みません']],
    ['starter-time-ni','starter-verb-negative',['В семь часов.','Читаю книгу в восемь.']]
  ];
  for (const [id,prerequisite,answers] of expected) {
    const lesson = byId.get(id);
    assert.ok(lesson.prerequisites.includes(prerequisite));
    assert.deepEqual(lesson.exercises.map(item => item.options[item.answerIndex]),answers);
    assert.ok(lesson.examples.every(item => item.japanese && item.reading && item.translation));
    assert.ok(lesson.sources.every(item => item.locator && item.status));
  }
});
import { createApp } from '../server/main.mjs';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
test('chapters cover stable lesson IDs and curriculum API exposes public metadata only',async t=>{
  const course=getCurriculum(),chapters=new Set(course.chapters.map(item=>item.id));
  assert.equal(chapters.size,course.chapters.length);
  assert.ok(course.lessons.every(item=>chapters.has(item.chapterId)));
  assert.equal(course.lessons.length,157);
  assert.equal(course.lessons.filter(item=>item.chapterId==='places').length,7);
  assert.deepEqual(course.lessons.find(item=>item.id==='starter-place-existence').prerequisites,['starter-shop-question']);
  assert.ok(course.lessons.filter(item=>item.chapterId==='places').flatMap(item=>item.exercises).filter(item=>item.type==='input').length>=3);
  assert.equal(course.lessons.find(item=>item.id==='starter-time-ni').chapterId,'actions');
  const dir=await mkdtemp(join(tmpdir(),'nihongo-chapters-'));const server=createApp({dataRoot:dir});await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
  t.after(async()=>{await new Promise(ok=>server.close(ok));await rm(dir,{recursive:true,force:true});});
  const data=await (await fetch(`http://127.0.0.1:${server.address().port}/api/v1/curriculum`)).json();
  assert.deepEqual(data.chapters,course.chapters);assert.equal(data.lessons.length,course.lessons.length);
  for(const item of data.lessons) assert.deepEqual(Object.keys(item).sort(),['chapterId','goal','id','prerequisites','title']);
  assert.doesNotMatch(JSON.stringify(data),/answerIndex|"feedback"|"exercises"/);
});

test('description chapter keeps a coherent prerequisite chain and graded inputs', async () => {
  const {gradeCourseInput}=await import('../server/course-grading.mjs');
  const lessons=getCurriculum().lessons.filter(item=>item.chapterId==='description');
  assert.equal(lessons.length,7); let previous='starter-invitation'; const indexes=new Set();
  for (const lesson of lessons) {
    assert.ok(lesson.prerequisites.includes(previous)); previous=lesson.id;
    for (const exercise of lesson.exercises) {
      if (exercise.type==='choice') indexes.add(exercise.answerIndex);
      else {for (const answer of exercise.accepted) assert.equal(gradeCourseInput(exercise,answer).verdict,'correct'); for (const error of exercise.errors) for (const answer of error.answers) assert.equal(gradeCourseInput(exercise,answer).verdict,'incorrect');}
    }
  }
  assert.deepEqual([...indexes].sort(),[0,1,2]);
  const {getChapterPractice}=await import('../server/chapter-practice.mjs');
  const dir=await mkdtemp(join(tmpdir(),'nihongo-description-'));
  try {const practice=getChapterPractice(join(dir,'learner.sqlite'),'description');assert.equal(practice.tasks.length,1);assert.equal(practice.tasks[0].accepted,undefined);}
  finally {await rm(dir,{recursive:true,force:true});}
});

test('quantity chapter includes graded writing and varied choice keys', async () => {
  const {gradeCourseInput}=await import('../server/course-grading.mjs');
  const lessons=getCurriculum().lessons.filter(item=>item.chapterId==='quantity');
  assert.equal(lessons.length,8); let previous='starter-reason-kara',inputs=0; const positions=new Set();
  for (const lesson of lessons) {
    assert.ok(lesson.prerequisites.includes(previous)); previous=lesson.id;
    for (const exercise of lesson.exercises) {
      if (exercise.type==='choice') positions.add(exercise.answerIndex);
      else {inputs++; for (const answer of exercise.accepted) assert.equal(gradeCourseInput(exercise,answer).verdict,'correct'); for (const error of exercise.errors) for (const answer of error.answers) assert.equal(gradeCourseInput(exercise,answer).verdict,'incorrect');}
    }
  }
  assert.ok(inputs>=4); assert.deepEqual([...positions].sort(),[0,1,2]);
  const {getChapterPractice}=await import('../server/chapter-practice.mjs'); const dir=await mkdtemp(join(tmpdir(),'nihongo-quantity-'));
  try {assert.equal(getChapterPractice(join(dir,'learner.sqlite'),'quantity').tasks.length,1);}
  finally {await rm(dir,{recursive:true,force:true});}
});

test('intentions chapter covers six linked skills with bounded productive grading', async () => {
  const {gradeCourseInput}=await import('../server/course-grading.mjs');
  const lessons=getCurriculum().lessons.filter(item=>item.chapterId==='intentions');
  assert.equal(lessons.length,6); let previous='starter-comparison';
  for(const lesson of lessons) {
    assert.ok(lesson.prerequisites.includes(previous));previous=lesson.id;
    assert.ok(lesson.sources.length && lesson.examples.every(item=>item.japanese && item.reading && item.translation));
    const input=lesson.exercises.find(item=>item.type==='input');assert.ok(input);
    for(const answer of input.accepted) assert.equal(gradeCourseInput(input,answer).verdict,'correct');
    for(const error of input.errors)for(const answer of error.answers)assert.equal(gradeCourseInput(input,answer).verdict,'incorrect');
    assert.equal(gradeCourseInput(input,'別の答え').verdict,'disputed');
  }
  const destination=lessons.find(item=>item.id==='starter-purpose-motion').exercises.find(item=>item.type==='input');
  assert.equal(gradeCourseInput(destination,'店へ本を買いに行きます').verdict,'correct');
  assert.equal(gradeCourseInput(destination,'店に本を買いに行きます').verdict,'correct');
  const {getChapterPracticeContent}=await import('../server/chapter-practice-content.mjs');
  const transfer=getChapterPracticeContent().find(item=>item.chapterId==='intentions');
  for(const answer of transfer.accepted) assert.equal(gradeCourseInput({...transfer,type:'input'},answer).verdict,'correct');
  for(const error of transfer.errors)for(const answer of error.answers)assert.equal(gradeCourseInput({...transfer,type:'input'},answer).verdict,'incorrect');
  const {getChapterPractice}=await import('../server/chapter-practice.mjs');const dir=await mkdtemp(join(tmpdir(),'nihongo-intentions-'));
  try {const practice=getChapterPractice(join(dir,'learner.sqlite'),'intentions');assert.equal(practice.tasks.length,1);assert.equal(practice.tasks[0].accepted,undefined);}
  finally {await rm(dir,{recursive:true,force:true});}
});

test('sequence chapter grades choices, explicit written variants and transfer', async () => {
  const {gradeCourseInput}=await import('../server/course-grading.mjs');
  const lessons=getCurriculum().lessons.filter(item=>item.chapterId==='sequence');
  assert.equal(lessons.length,6);let previous='starter-progressive';const positions=new Set();
  for(const lesson of lessons){
    assert.ok(lesson.prerequisites.includes(previous));previous=lesson.id;
    assert.ok(lesson.examples.every(item=>item.japanese && item.reading && item.translation));
    for(const exercise of lesson.exercises){if(exercise.type==='choice')positions.add(exercise.answerIndex);else {for(const answer of exercise.accepted)assert.equal(gradeCourseInput(exercise,answer).verdict,'correct');for(const error of exercise.errors)for(const answer of error.answers)assert.equal(gradeCourseInput(exercise,answer).verdict,'incorrect');assert.equal(gradeCourseInput(exercise,'別の答え').verdict,'disputed');}}
  }
  assert.deepEqual([...positions].sort(),[0,1,2]);
  const after=lessons.find(item=>item.id==='starter-after-tekara').exercises.find(item=>item.type==='input');
  assert.equal(gradeCourseInput(after,'水を飲んで本を読みます').verdict,'disputed');
  const {getChapterPracticeContent}=await import('../server/chapter-practice-content.mjs');
  const transfer=getChapterPracticeContent().find(item=>item.chapterId==='sequence');
  for(const answer of transfer.accepted)assert.equal(gradeCourseInput({...transfer,type:'input'},answer).verdict,'correct');
  for(const error of transfer.errors)for(const answer of error.answers)assert.equal(gradeCourseInput({...transfer,type:'input'},answer).verdict,'incorrect');
  const {getChapterPractice}=await import('../server/chapter-practice.mjs');const dir=await mkdtemp(join(tmpdir(),'nihongo-sequence-'));
  try {const practice=getChapterPractice(join(dir,'learner.sqlite'),'sequence');assert.equal(practice.tasks.length,1);assert.equal(practice.tasks[0].accepted,undefined);}
  finally {await rm(dir,{recursive:true,force:true});}
});

test('experience chapter connects sourced skills, written grading and transfer', async () => {
  const {gradeCourseInput}=await import('../server/course-grading.mjs');
  const {getChapterPracticeContent}=await import('../server/chapter-practice-content.mjs');
  const lessons=getCurriculum().lessons.filter(item=>item.chapterId==='experience');
  assert.equal(lessons.length,9);
  for(const lesson of lessons){
    assert.equal(lesson.examples.length,2);
    assert.ok(lesson.sources.every(source=>source.locator.includes('TaeKim_RU.zip!')));
    const input=lesson.exercises.find(exercise=>exercise.type==='input');
    assert.ok(lesson.exercises.some(exercise=>exercise.type==='choice'));
    assert.equal(gradeCourseInput(input,input.accepted[0]).verdict,'correct');
    assert.equal(gradeCourseInput(input,input.errors[0].answers[0]).verdict,'incorrect');
    assert.equal(gradeCourseInput(input,'別の答え').verdict,'disputed');
  }
  const task=getChapterPracticeContent().find(item=>item.chapterId==='experience');
  assert.equal(task.status,'review_needed');
  assert.equal(gradeCourseInput({...task,type:'input'},task.accepted[0]).verdict,'correct');
  assert.equal(gradeCourseInput({...task,type:'input'},task.errors[0].answers[0]).verdict,'incorrect');
  assert.equal(gradeCourseInput({...task,type:'input'},'別の答え').verdict,'disputed');
});

test('conditions chapter covers linked skills and preserves uncertain answers', async () => {
  const {gradeCourseInput}=await import('../server/course-grading.mjs');
  const {getChapterPracticeContent}=await import('../server/chapter-practice-content.mjs');
  const lessons=getCurriculum().lessons.filter(item=>item.chapterId==='conditions');
  assert.equal(lessons.length,8);
  for(const lesson of lessons){
    assert.equal(lesson.examples.length,2);
    assert.ok(lesson.sources.every(source=>source.kind==='local' && source.status==='license_unverified'));
    const input=lesson.exercises.find(exercise=>exercise.type==='input');
    assert.ok(lesson.exercises.some(exercise=>exercise.type==='choice'));
    assert.equal(gradeCourseInput(input,input.accepted[0]).verdict,'correct');
    assert.equal(gradeCourseInput(input,input.errors[0].answers[0]).verdict,'incorrect');
    assert.equal(gradeCourseInput(input,'別の答え').verdict,'disputed');
  }
  const task=getChapterPracticeContent().find(item=>item.chapterId==='conditions');
  assert.equal(task.status,'review_needed');
  assert.equal(gradeCourseInput({...task,type:'input'},task.accepted[0]).verdict,'correct');
  assert.equal(gradeCourseInput({...task,type:'input'},task.errors[0].answers[0]).verdict,'incorrect');
  assert.equal(gradeCourseInput({...task,type:'input'},'別の答え').verdict,'disputed');
});


test('communication chapter links sourced lessons, dictionary, grammar and transfer', async () => {
  const {gradeCourseInput}=await import('../server/course-grading.mjs');
  const {getChapterPracticeContent}=await import('../server/chapter-practice-content.mjs');
  const {searchGrammar}=await import('../server/grammar.mjs');
  const {searchDictionary}=await import('../server/dictionary.mjs');
  const lessons=getCurriculum().lessons.filter(item=>item.chapterId==='communication');
  assert.equal(lessons.length,7);
  for(const lesson of lessons){
    assert.equal(lesson.examples.length,2);
    assert.ok(lesson.sources.every(source=>source.kind==='local' && source.status==='license_unverified'));
    assert.ok(searchGrammar().entries.some(entry=>entry.lessonId===lesson.id));
    assert.ok(searchDictionary('','',lesson.id).total>0);
    const choice=lesson.exercises.find(item=>item.type==='choice');
    const input=lesson.exercises.find(item=>item.type==='input');
    assert.ok(choice.options[choice.answerIndex]);
    assert.equal(gradeCourseInput(input,input.accepted[0]).verdict,'correct');
    assert.equal(gradeCourseInput(input,input.errors[0].answers[0]).verdict,'incorrect');
    assert.equal(gradeCourseInput(input,'別の答え').verdict,'disputed');
  }
  const task=getChapterPracticeContent().find(item=>item.chapterId==='communication');
  assert.equal(task.status,'review_needed');
  assert.equal(gradeCourseInput({...task,type:'input'},task.accepted[0]).verdict,'correct');
  assert.equal(gradeCourseInput({...task,type:'input'},task.errors[0].answers[0]).verdict,'incorrect');
  assert.equal(gradeCourseInput({...task,type:'input'},'別の答え').verdict,'disputed');
});

test('second continuation chapter links reported speech, decisions and transfer', async () => {
  const {gradeCourseInput}=await import('../server/course-grading.mjs');
  const {getChapterPracticeContent}=await import('../server/chapter-practice-content.mjs');
  const {searchGrammar}=await import('../server/grammar.mjs');
  const {searchDictionary}=await import('../server/dictionary.mjs');
  const lessons=getCurriculum().lessons.filter(item=>item.chapterId==='context');
  assert.equal(lessons.length,6);
  for(const lesson of lessons){
    assert.equal(lesson.examples.length,2);
    assert.ok(lesson.sources.every(source=>source.kind==='local' && source.status==='license_unverified'));
    assert.ok(searchGrammar().entries.some(entry=>entry.lessonId===lesson.id));
    assert.ok(searchDictionary('','',lesson.id).total>0);
    const input=lesson.exercises.find(exercise=>exercise.type==='input');
    assert.ok(lesson.exercises.some(exercise=>exercise.type==='choice'));
    assert.equal(gradeCourseInput(input,input.accepted[0]).verdict,'correct');
    assert.equal(gradeCourseInput(input,input.errors[0].answers[0]).verdict,'incorrect');
    assert.equal(gradeCourseInput(input,'別の答え').verdict,'disputed');
  }
  const task=getChapterPracticeContent().find(item=>item.chapterId==='context');
  assert.equal(task.status,'review_needed');
  for(const [answer,verdict] of [[task.accepted[0],'correct'],[task.errors[0].answers[0],'incorrect'],['別の答え','disputed']])
    assert.equal(gradeCourseInput({...task,type:'input'},answer).verdict,verdict);
});

test('third continuation chapter connects nuanced statements and transfer', async () => {
  const {gradeCourseInput}=await import('../server/course-grading.mjs');
  const {getChapterPracticeContent}=await import('../server/chapter-practice-content.mjs');
  const {searchGrammar}=await import('../server/grammar.mjs');
  const {searchDictionary}=await import('../server/dictionary.mjs');
  const lessons=getCurriculum().lessons.filter(item=>item.chapterId==='nuance');
  assert.equal(lessons.length,6);
  for(const lesson of lessons){
    assert.equal(lesson.examples.length,2);
    assert.ok(lesson.sources.every(source=>source.kind==='local' && source.status==='license_unverified'));
    assert.ok(searchGrammar().entries.some(entry=>entry.lessonId===lesson.id));
    assert.ok(searchDictionary('','',lesson.id).total>0);
    const input=lesson.exercises.find(exercise=>exercise.type==='input');
    assert.ok(lesson.exercises.some(exercise=>exercise.type==='choice'));
    assert.equal(gradeCourseInput(input,input.accepted[0]).verdict,'correct');
    assert.equal(gradeCourseInput(input,input.errors[0].answers[0]).verdict,'incorrect');
    assert.equal(gradeCourseInput(input,'別の答え').verdict,'disputed');
  }
  const task=getChapterPracticeContent().find(item=>item.chapterId==='nuance');
  assert.equal(task.status,'review_needed');
  for(const [answer,verdict] of [[task.accepted[0],'correct'],[task.errors[0].answers[0],'incorrect'],['別の答え','disputed']])
    assert.equal(gradeCourseInput({...task,type:'input'},answer).verdict,verdict);
});

test('fourth continuation chapter teaches conditional arguments and transfer', async () => {
  const {gradeCourseInput}=await import('../server/course-grading.mjs');
  const {getChapterPracticeContent}=await import('../server/chapter-practice-content.mjs');
  const {searchGrammar}=await import('../server/grammar.mjs');
  const {searchDictionary}=await import('../server/dictionary.mjs');
  const lessons=getCurriculum().lessons.filter(item=>item.chapterId==='argument');
  assert.equal(lessons.length,5);
  for(const lesson of lessons){
    assert.equal(lesson.examples.length,2);
    assert.ok(lesson.sources.every(source=>source.kind==='local' && source.status==='license_unverified'));
    assert.ok(searchGrammar().entries.some(entry=>entry.lessonId===lesson.id));
    assert.ok(searchDictionary('','',lesson.id).total>0);
    const input=lesson.exercises.find(exercise=>exercise.type==='input');
    assert.ok(lesson.exercises.some(exercise=>exercise.type==='choice'));
    assert.equal(gradeCourseInput(input,input.accepted[0]).verdict,'correct');
    assert.equal(gradeCourseInput(input,input.errors[0].answers[0]).verdict,'incorrect');
    assert.equal(gradeCourseInput(input,'別の答え').verdict,'disputed');
  }
  const task=getChapterPracticeContent().find(item=>item.chapterId==='argument');
  assert.equal(task.status,'review_needed');
  for(const answer of ['会議が延期されるとしても参加者の希望に応じて資料を準備します','かいぎがえんきされるとしてもさんかしゃのきぼうにおうじてしりょうをじゅんびします'])
    assert.equal(gradeCourseInput({...task,type:'input'},answer).verdict,'correct');
  for(const [answer,verdict] of [[task.accepted[0],'correct'],[task.errors[0].answers[0],'incorrect'],['別の答え','disputed']])
    assert.equal(gradeCourseInput({...task,type:'input'},answer).verdict,verdict);
});

test('fifth continuation chapter connects discourse reading and transfer', async () => {
  const {gradeCourseInput}=await import('../server/course-grading.mjs');
  const {getChapterPracticeContent}=await import('../server/chapter-practice-content.mjs');
  const {searchGrammar}=await import('../server/grammar.mjs');
  const {searchDictionary}=await import('../server/dictionary.mjs');
  const lessons=getCurriculum().lessons.filter(item=>item.chapterId==='reading-discourse');
  assert.equal(lessons.length,5);
  for(const lesson of lessons){
    assert.equal(lesson.examples.length,2);
    assert.ok(lesson.sources.every(source=>source.kind==='local' && source.status==='license_unverified'));
    assert.ok(searchGrammar().entries.some(entry=>entry.lessonId===lesson.id));
    assert.ok(searchDictionary('','',lesson.id).total>0);
    const input=lesson.exercises.find(exercise=>exercise.type==='input');
    assert.ok(lesson.exercises.some(exercise=>exercise.type==='choice'));
    assert.equal(gradeCourseInput(input,input.accepted[0]).verdict,'correct');
    assert.equal(gradeCourseInput(input,input.errors[0].answers[0]).verdict,'incorrect');
    assert.equal(gradeCourseInput(input,'別の答え').verdict,'disputed');
  }
  const task=getChapterPracticeContent().find(item=>item.chapterId==='reading-discourse');
  assert.equal(task.status,'review_needed');
  for(const [answer,verdict] of [[task.accepted[0],'correct'],[task.accepted[1],'correct'],[task.errors[0].answers[0],'incorrect'],['別の答え','disputed']])
    assert.equal(gradeCourseInput({...task,type:'input'},answer).verdict,verdict);
});

test('sixth continuation chapter distinguishes certainty and grades transfer', async () => {
  const {gradeCourseInput}=await import('../server/course-grading.mjs');
  const {getChapterPracticeContent}=await import('../server/chapter-practice-content.mjs');
  const {searchGrammar}=await import('../server/grammar.mjs');
  const {searchDictionary}=await import('../server/dictionary.mjs');
  const lessons=getCurriculum().lessons.filter(item=>item.chapterId==='inference');
  assert.equal(lessons.length,5);
  for(const chapterId of ['inference','reading-discourse'])
    assert.ok(new Set(getCurriculum().lessons.filter(item=>item.chapterId===chapterId).map(item=>item.exercises.find(exercise=>exercise.type==='choice').answerIndex)).size>=3);
  for(const lesson of lessons){
    assert.equal(lesson.examples.length,2);
    assert.ok(lesson.sources.every(source=>source.kind==='local' && source.status==='license_unverified'));
    assert.ok(searchGrammar().entries.some(entry=>entry.lessonId===lesson.id));
    assert.ok(searchDictionary('','',lesson.id).total>0);
    const input=lesson.exercises.find(exercise=>exercise.type==='input');
    assert.ok(lesson.exercises.some(exercise=>exercise.type==='choice'));
    assert.equal(gradeCourseInput(input,input.accepted[0]).verdict,'correct');
    assert.equal(gradeCourseInput(input,input.errors[0].answers[0]).verdict,'incorrect');
    assert.equal(gradeCourseInput(input,'別の答え').verdict,'disputed');
  }
  const task=getChapterPracticeContent().find(item=>item.chapterId==='inference');
  assert.equal(task.status,'review_needed');
  for(const [answer,verdict] of [[task.accepted[0],'correct'],[task.accepted[1],'correct'],[task.errors[0].answers[0],'incorrect'],['別の答え','disputed']])
    assert.equal(gradeCourseInput({...task,type:'input'},answer).verdict,verdict);
});

test('seventh continuation chapter teaches register and grades transfer', async () => {
  const {gradeCourseInput}=await import('../server/course-grading.mjs');
  const {getChapterPracticeContent}=await import('../server/chapter-practice-content.mjs');
  const {searchGrammar}=await import('../server/grammar.mjs');
  const {searchDictionary}=await import('../server/dictionary.mjs');
  const lessons=getCurriculum().lessons.filter(item=>item.chapterId==='register');
  assert.equal(lessons.length,5);
  assert.ok(new Set(lessons.map(item=>item.exercises.find(exercise=>exercise.type==='choice').answerIndex)).size>=3);
  for(const lesson of lessons){
    assert.equal(lesson.examples.length,2);
    assert.ok(lesson.sources.every(source=>source.kind==='local' && source.status==='license_unverified'));
    assert.ok(searchGrammar().entries.some(entry=>entry.lessonId===lesson.id));
    assert.ok(searchDictionary('','',lesson.id).total>0);
    const input=lesson.exercises.find(exercise=>exercise.type==='input');
    assert.equal(gradeCourseInput(input,input.accepted[0]).verdict,'correct');
    assert.equal(gradeCourseInput(input,input.errors[0].answers[0]).verdict,'incorrect');
    assert.equal(gradeCourseInput(input,'別の答え').verdict,'disputed');
  }
  const task=getChapterPracticeContent().find(item=>item.chapterId==='register');
  assert.equal(task.status,'review_needed');
  for(const [answer,verdict] of [[task.accepted[0],'correct'],[task.accepted[2],'correct'],[task.errors[0].answers[0],'incorrect'],['別の答え','disputed']])
    assert.equal(gradeCourseInput({...task,type:'input'},answer).verdict,verdict);
});


test('foundational additions preserve existing lessons and grade independent transfers', async () => {
  const {gradeCourseInput}=await import('../server/course-grading.mjs');
  const {getChapterPracticeContent}=await import('../server/chapter-practice-content.mjs');
  const {searchGrammar}=await import('../server/grammar.mjs');
  const {searchDictionary}=await import('../server/dictionary.mjs');
  const course=getCurriculum();
  for(const id of ['starter-plain-adjectives','starter-plain-noun','starter-deshou-confirm','starter-favor-ageru']) {
    const lesson=course.lessons.find(item=>item.id===id);assert.ok(lesson);
    assert.ok(searchGrammar().entries.some(entry=>entry.lessonId===id));assert.ok(searchDictionary('','',id).total>0);
    const input=lesson.exercises.find(item=>item.type==='input');
    assert.equal(gradeCourseInput(input,input.accepted[0]).verdict,'correct');
    assert.equal(gradeCourseInput(input,input.errors[0].answers[0]).verdict,'incorrect');
    assert.equal(gradeCourseInput(input,'別の答え').verdict,'disputed');
  }
  const writing=getChapterPracticeContent().find(item=>item.id==='chapter-experience-transfer-2');
  for(const answer of ['この学生は先生じゃない。そして部屋は静かだ','このがくせいはせんせいじゃない。そしてへやはしずかだ'])
    assert.equal(gradeCourseInput({...writing,type:'input'},answer).verdict,'correct');
  for(const id of ['chapter-experience-transfer-2','chapter-experience-transfer-3','chapter-conditions-transfer-2']) {
    const task=getChapterPracticeContent().find(item=>item.id===id);assert.equal(task.status,'review_needed');
    assert.equal(gradeCourseInput({...task,type:'input'},task.accepted[0]).verdict,'correct');
    assert.equal(gradeCourseInput({...task,type:'input'},task.errors[0].answers[0]).verdict,'incorrect');
    assert.equal(gradeCourseInput({...task,type:'input'},'別の答え').verdict,'disputed');
  }
});

test('te conjugation chapter connects group rules and grades transfer', async () => {
  const {gradeCourseInput}=await import('../server/course-grading.mjs');
  const {getChapterPracticeContent}=await import('../server/chapter-practice-content.mjs');
  const {searchGrammar}=await import('../server/grammar.mjs');
  const {searchDictionary}=await import('../server/dictionary.mjs');
  const lessons=getCurriculum().lessons.filter(item=>item.chapterId==='te-conjugation');
  assert.equal(lessons.length,5);
  for(const [index,lesson] of lessons.entries()){
    assert.deepEqual(lesson.prerequisites,[index?lessons[index-1].id:'starter-te-form']);
    assert.ok(lesson.sources.every(source=>source.kind==='local' && source.status==='license_unverified'));
    assert.ok(searchGrammar().entries.some(entry=>entry.lessonId===lesson.id));assert.ok(searchDictionary('','',lesson.id).total>0);
    const input=lesson.exercises.find(item=>item.type==='input');
    assert.equal(gradeCourseInput(input,input.accepted[0]).verdict,'correct');
    assert.equal(gradeCourseInput(input,input.errors[0].answers[0]).verdict,'incorrect');
    assert.equal(gradeCourseInput(input,'別の答え').verdict,'disputed');
  }
  assert.ok(lessons.some(item=>item.exercises.some(exercise=>exercise.id==='starter-te-ku-gu-3')));
  assert.ok(lessons.some(item=>item.exercises.some(exercise=>exercise.id==='starter-te-su-irregular-3')));
  const task=getChapterPracticeContent().find(item=>item.chapterId==='te-conjugation');assert.equal(task.status,'review_needed');
  for(const answer of ['駅へ行って、手紙を読んでください','えきへいって、てがみをよんでください','駅へ行って、 手紙を読んでください。','えきにいって、 てがみをよんでください。'])
    assert.equal(gradeCourseInput({...task,type:'input'},answer).verdict,'correct');
  assert.equal(gradeCourseInput({...task,type:'input'},'駅へ行いて、手紙を読んでください').verdict,'incorrect');
  for(const [answer,verdict] of [[task.accepted[0],'correct'],[task.accepted[1],'correct'],[task.errors[1].answers[0],'incorrect'],['別の答え','disputed']])
    assert.equal(gradeCourseInput({...task,type:'input'},answer).verdict,verdict);
});

test('travel meeting chapter connects destination, companion, invitation and weekday', async () => {
  const {gradeCourseInput}=await import('../server/course-grading.mjs');
  const {getChapterPracticeContent}=await import('../server/chapter-practice-content.mjs');
  const {searchGrammar}=await import('../server/grammar.mjs');
  const {searchDictionary}=await import('../server/dictionary.mjs');
  const lessons=getCurriculum().lessons.filter(item=>item.chapterId==='travel-meeting');
  assert.equal(lessons.length,4);
  for(const [index,lesson] of lessons.entries()){
    assert.deepEqual(lesson.prerequisites,[index?lessons[index-1].id:'starter-means-de']);
    assert.equal(lesson.examples.length,2);
    assert.ok(lesson.sources.every(source=>source.kind==='local' && source.status==='license_unverified'));
    assert.ok(searchGrammar().entries.some(entry=>entry.lessonId===lesson.id));assert.ok(searchDictionary('','',lesson.id).total>0);
    const input=lesson.exercises.find(item=>item.type==='input');
    assert.equal(gradeCourseInput(input,input.accepted[0]).verdict,'correct');
    assert.equal(gradeCourseInput(input,input.errors[0].answers[0]).verdict,'incorrect');
    assert.equal(gradeCourseInput(input,'別の答え').verdict,'disputed');
  }
  const day=lessons.find(item=>item.id==='starter-weekday-range').exercises.find(item=>item.type==='input');
  for(const answer of ['図書館へ月曜日に行きます','としょかんへげつようびにいきます']) assert.equal(gradeCourseInput(day,answer).verdict,'correct');
  const task=getChapterPracticeContent().find(item=>item.chapterId==='travel-meeting');assert.equal(task.status,'review_needed');
  for(const answer of ['月曜日に一緒にバスで駅へ行きませんか','げつようびにいっしょにばすでえきにいきませんか','月曜日に、 一緒にバスで駅へ行きませんか？'])
    assert.equal(gradeCourseInput({...task,type:'input'},answer).verdict,'correct');
  assert.equal(gradeCourseInput({...task,type:'input'},'月曜日に一緒にバスに駅へ行きませんか').verdict,'incorrect');
  assert.equal(gradeCourseInput({...task,type:'input'},'月曜日に一緒にバスで駅へ行きません').verdict,'incorrect');
  assert.equal(gradeCourseInput({...task,type:'input'},'別の答え').verdict,'disputed');
  const companion=getChapterPracticeContent().find(item=>item.id==='chapter-travel-meeting-transfer-2');
  for(const answer of ['月曜日から金曜日まで友達と電車で大学へ行きます','げつようびからきんようびまで、ともだちとでんしゃでだいがくにいきます'])
    assert.equal(gradeCourseInput({...companion,type:'input'},answer).verdict,'correct');
  assert.equal(gradeCourseInput({...companion,type:'input'},'月曜日から金曜日まで友達に電車で大学へ行きます').verdict,'incorrect');
  assert.equal(gradeCourseInput({...companion,type:'input'},'金曜日から月曜日まで友達と電車で大学へ行きます').verdict,'incorrect');
  assert.equal(gradeCourseInput({...companion,type:'input'},'別の答え').verdict,'disputed');
});

test('time and calendar chapter covers readings and grades transfers', async () => {
  const {gradeCourseInput}=await import('../server/course-grading.mjs');
  const {getChapterPracticeContent}=await import('../server/chapter-practice-content.mjs');
  const {searchGrammar}=await import('../server/grammar.mjs');
  const {searchDictionary}=await import('../server/dictionary.mjs');
  const lessons=getCurriculum().lessons.filter(item=>item.chapterId==='time-calendar');
  assert.equal(lessons.length,5);
  for(const [index,lesson] of lessons.entries()){
    assert.deepEqual(lesson.prerequisites,[index?lessons[index-1].id:'starter-weekday-range']);
    assert.equal(lesson.examples.length,2);
    assert.ok(lesson.sources.every(source=>source.kind==='local' && source.status==='license_unverified'));
    assert.ok(searchGrammar().entries.some(entry=>entry.lessonId===lesson.id));assert.ok(searchDictionary('','',lesson.id).total>0);
    const input=lesson.exercises.find(item=>item.type==='input');
    assert.equal(gradeCourseInput(input,input.accepted[0]).verdict,'correct');
    assert.equal(gradeCourseInput(input,input.errors[0].answers[0]).verdict,'incorrect');
    assert.equal(gradeCourseInput(input,'別の答え').verdict,'disputed');
  }
  assert.match(lessons.find(item=>item.id==='starter-weekday-tue-sat').explanation,/月曜日.*火曜日.*水曜日.*木曜日.*金曜日.*土曜日.*日曜日/);
  assert.match(lessons.find(item=>item.id==='starter-calendar-special').explanation,/十四日（じゅうよっか）.*二十日（はつか）.*二十四日（にじゅうよっか）/);
  for(const id of ['chapter-time-calendar-transfer-1','chapter-time-calendar-transfer-2']){
    const task=getChapterPracticeContent().find(item=>item.id===id);assert.equal(task.status,'review_needed');
    assert.equal(gradeCourseInput({...task,type:'input'},task.accepted[0]).verdict,'correct');
    assert.equal(gradeCourseInput({...task,type:'input'},task.errors[0].answers[0]).verdict,'incorrect');
    assert.equal(gradeCourseInput({...task,type:'input'},'別の答え').verdict,'disputed');
  }
  const task=getChapterPracticeContent().find(item=>item.id==='chapter-time-calendar-transfer-1');
  for(const answer of ['火曜日の九時六分に友達と会います','かようびに、 くじろっぷんにともだちとあいます。'])
    assert.equal(gradeCourseInput({...task,type:'input'},answer).verdict,'correct');
  const schedule=getChapterPracticeContent().find(item=>item.id==='chapter-time-calendar-transfer-2');
  for(const answer of ['五月二十日の授業は一時から三時までです','5月20日の授業は1時から3時までです','ごがつはつかのじゅぎょうはいちじからさんじまでです','五月二十日は、授業が一時から三時までです','ごがつはつかは、じゅぎょうがいちじからさんじまでです'])
    assert.equal(gradeCourseInput({...schedule,type:'input'},answer).verdict,'correct');
});

test('demonstratives chapter connects object, place, ellipsis and choice', async () => {
  const {gradeCourseInput}=await import('../server/course-grading.mjs');
  const {getChapterPracticeContent}=await import('../server/chapter-practice-content.mjs');
  const {searchGrammar}=await import('../server/grammar.mjs');
  const {searchDictionary}=await import('../server/dictionary.mjs');
  const lessons=getCurriculum().lessons.filter(item=>item.chapterId==='demonstratives');
  assert.equal(lessons.length,6);
  for(const [index,lesson] of lessons.entries()){
    assert.deepEqual(lesson.prerequisites,[index?lessons[index-1].id:'starter-possessive-no']);
    assert.ok(lesson.sources.every(source=>source.kind==='local' && source.status==='license_unverified'));
    assert.ok(searchGrammar().entries.some(entry=>entry.lessonId===lesson.id));assert.ok(searchDictionary('','',lesson.id).total>0);
    const input=lesson.exercises.find(item=>item.type==='input');
    assert.equal(gradeCourseInput(input,input.accepted[0]).verdict,'correct');
    assert.equal(gradeCourseInput(input,input.errors[0].answers[0]).verdict,'incorrect');
    assert.equal(gradeCourseInput(input,'別の答え').verdict,'disputed');
  }
  const preference=getChapterPracticeContent().find(item=>item.id==='chapter-demonstratives-transfer-2');
  assert.equal(gradeCourseInput({...preference,type:'input'},'駅と公園、どちらがいいですか').verdict,'correct');
  const identification=lessons.find(item=>item.id==='starter-alternative-identification').exercises.find(item=>item.type==='input');
  assert.equal(gradeCourseInput(identification,'これは雑誌ですか、辞書ですか').verdict,'correct');
  for(const id of ['chapter-demonstratives-transfer-1','chapter-demonstratives-transfer-2','chapter-demonstratives-transfer-3']){
    const task=getChapterPracticeContent().find(item=>item.id===id);assert.equal(task.status,'review_needed');
    for(const answer of task.accepted) assert.equal(gradeCourseInput({...task,type:'input'},`${answer}？`).verdict,'correct');
    assert.equal(gradeCourseInput({...task,type:'input'},task.errors[0].answers[0]).verdict,'incorrect');
    assert.equal(gradeCourseInput({...task,type:'input'},'別の答え').verdict,'disputed');
  }
});

test('introduction chapter connects identity, age, direction and price with transfer', async () => {
  const {gradeCourseInput}=await import('../server/course-grading.mjs');
  const {getChapterPracticeContent}=await import('../server/chapter-practice-content.mjs');
  const {searchGrammar}=await import('../server/grammar.mjs');
  const {searchDictionary}=await import('../server/dictionary.mjs');
  const lessons=getCurriculum().lessons.filter(item=>item.chapterId==='introduction');
  assert.equal(lessons.length,6);
  for(const [index,lesson] of lessons.entries()){
    assert.deepEqual(lesson.prerequisites,[index?lessons[index-1].id:'starter-alternative-identification']);
    assert.ok(lesson.sources.every(source=>source.kind==='local' && source.status==='license_unverified'));
    assert.ok(searchGrammar().entries.some(entry=>entry.lessonId===lesson.id));assert.ok(searchDictionary('','',lesson.id).total>0);
    const input=lesson.exercises.find(item=>item.type==='input');
    assert.equal(gradeCourseInput(input,input.accepted[0]).verdict,'correct');
    assert.equal(gradeCourseInput(input,input.errors[0].answers[0]).verdict,'incorrect');
    assert.equal(gradeCourseInput(input,'別の答え').verdict,'disputed');
  }
  const organization=lessons.find(item=>item.id==='starter-origin-organization').exercises.find(item=>item.id==='starter-origin-organization-3');
  assert.equal(gradeCourseInput(organization,'私は東京大学の学生です').verdict,'correct');
  assert.equal(gradeCourseInput(organization,'わたしはとうきょうだいがくをがくせいです').verdict,'incorrect');
  const presentation=getChapterPracticeContent().find(item=>item.id==='chapter-introduction-transfer-1');
  assert.equal(gradeCourseInput({...presentation,type:'input'},'ケンさんは中国出身です。 こちらは友達のケンさんです。東京大学の学生です。').verdict,'correct');
  for(const id of ['chapter-introduction-transfer-1','chapter-introduction-transfer-2']){
    const task=getChapterPracticeContent().find(item=>item.id===id);assert.equal(task.status,'review_needed');
    for(const answer of task.accepted) assert.equal(gradeCourseInput({...task,type:'input'},`${answer}。`).verdict,'correct');
    assert.equal(gradeCourseInput({...task,type:'input'},task.errors[0].answers[0]).verdict,'incorrect');
    assert.equal(gradeCourseInput({...task,type:'input'},'別の答え').verdict,'disputed');
  }
});

test('understanding chapter teaches distinct skills and grades transfer contexts', async () => {
  const {gradeCourseInput}=await import('../server/course-grading.mjs');
  const {getChapterPracticeContent}=await import('../server/chapter-practice-content.mjs');
  const {searchGrammar}=await import('../server/grammar.mjs');
  const {searchDictionary}=await import('../server/dictionary.mjs');
  const lessons=getCurriculum().lessons.filter(item=>item.chapterId==='understanding');
  assert.equal(lessons.length,5);
  for(const [index,lesson] of lessons.entries()){
    assert.deepEqual(lesson.prerequisites,[index?lessons[index-1].id:'starter-like']);
    assert.equal(lesson.examples.length,2);
    assert.ok(lesson.sources.every(source=>source.kind==='local' && source.status==='license_unverified'));
    assert.ok(searchGrammar().entries.some(entry=>entry.lessonId===lesson.id));assert.ok(searchDictionary('','',lesson.id).total>0);
    const input=lesson.exercises.find(item=>item.type==='input');
    assert.equal(gradeCourseInput(input,input.accepted[0]).verdict,'correct');
    assert.equal(gradeCourseInput(input,input.errors[0].answers[0]).verdict,'incorrect');
    assert.equal(gradeCourseInput(input,'別の答え').verdict,'disputed');
  }
  const tasks=getChapterPracticeContent().filter(item=>item.chapterId==='understanding');assert.equal(tasks.length,3);
  for(const task of tasks){
    assert.equal(task.status,'review_needed');
    for(const answer of task.accepted) assert.equal(gradeCourseInput({...task,type:'input'},`${answer}。`).verdict,'correct');
    assert.equal(gradeCourseInput({...task,type:'input'},task.errors[0].answers[0]).verdict,'incorrect');
    assert.equal(gradeCourseInput({...task,type:'input'},'別の答え').verdict,'disputed');
  }
  assert.equal(gradeCourseInput({...tasks[1],type:'input'},'今はお金がありませんから、 本を買いません。').verdict,'correct');
  assert.equal(gradeCourseInput({...tasks[1],type:'input'},'今お金がありませんから、本を買いません').verdict,'correct');
  assert.equal(gradeCourseInput({...tasks[1],type:'input'},'お金がありませんから、今は本を買いません').verdict,'disputed');
});

test('past adjective and comparison chapter covers productive cases and independent transfer', async () => {
  const {gradeCourseInput}=await import('../server/course-grading.mjs');
  const {getChapterPracticeContent}=await import('../server/chapter-practice-content.mjs');
  const {searchGrammar}=await import('../server/grammar.mjs');
  const {searchDictionary}=await import('../server/dictionary.mjs');
  const lessons=getCurriculum().lessons.filter(item=>item.chapterId==='comparison-past');
  assert.equal(lessons.length,5);
  for(const [index,lesson] of lessons.entries()){
    assert.deepEqual(lesson.prerequisites,[index?lessons[index-1].id:'starter-comparison']);
    assert.equal(lesson.examples.length,2);
    assert.ok(lesson.sources.every(source=>source.kind==='local' && source.status==='license_unverified'));
    assert.ok(searchGrammar().entries.some(entry=>entry.lessonId===lesson.id));assert.ok(searchDictionary('','',lesson.id).total>0);
    const input=lesson.exercises.find(item=>item.type==='input');
    assert.equal(gradeCourseInput(input,input.accepted[0]).verdict,'correct');
    assert.equal(gradeCourseInput(input,input.errors[0].answers[0]).verdict,'incorrect');
    assert.equal(gradeCourseInput(input,'別の答え').verdict,'disputed');
  }
  const tasks=getChapterPracticeContent().filter(item=>item.chapterId==='comparison-past');assert.equal(tasks.length,3);
  for(const task of tasks){
    assert.equal(task.status,'review_needed');
    for(const answer of task.accepted) assert.equal(gradeCourseInput({...task,type:'input'},`${answer}。`).verdict,'correct');
    assert.equal(gradeCourseInput({...task,type:'input'},task.errors[0].answers[0]).verdict,'incorrect');
    assert.equal(gradeCourseInput({...task,type:'input'},'別の答え').verdict,'disputed');
  }
  assert.equal(gradeCourseInput({...tasks[0],type:'input'},'昨日、 お茶は熱くなかったです。店は静かではありませんでした。').verdict,'correct');
  const iNegative=lessons.find(item=>item.id==='starter-i-past-negative').exercises.find(item=>item.type==='input');
  const naNegative=lessons.find(item=>item.id==='starter-na-past-negative').exercises.find(item=>item.type==='input');
  assert.equal(gradeCourseInput(iNegative,'昨日、寒くないです。').verdict,'incorrect');
  assert.equal(gradeCourseInput(naNegative,'昨日、部屋は静かでした。').verdict,'incorrect');
  assert.equal(gradeCourseInput({...tasks[0],type:'input'},'昨日、お茶は熱いです。店は静かではありませんでした。').verdict,'incorrect');
  assert.equal(gradeCourseInput({...tasks[0],type:'input'},'昨日、お茶は熱くなかったです。店は静かでした。').verdict,'incorrect');
});

test('counting and duration chapter distinguishes counters and grades new contexts', async () => {
  const {gradeCourseInput}=await import('../server/course-grading.mjs');
  const {getChapterPracticeContent}=await import('../server/chapter-practice-content.mjs');
  const {searchGrammar}=await import('../server/grammar.mjs');
  const {searchDictionary}=await import('../server/dictionary.mjs');
  const lessons=getCurriculum().lessons.filter(item=>item.chapterId==='counting-duration');
  assert.equal(lessons.length,5);
  for(const [index,lesson] of lessons.entries()){
    assert.deepEqual(lesson.prerequisites,[index?lessons[index-1].id:'starter-counter-flat']);
    assert.ok(lesson.sources.every(source=>source.kind==='local' && source.status==='license_unverified'));
    assert.ok(searchGrammar().entries.some(entry=>entry.lessonId===lesson.id));assert.ok(searchDictionary('','',lesson.id).total>0);
    const input=lesson.exercises.find(item=>item.type==='input');
    assert.equal(gradeCourseInput(input,input.accepted[0]).verdict,'correct');
    assert.equal(gradeCourseInput(input,input.errors[0].answers[0]).verdict,'incorrect');
    assert.equal(gradeCourseInput(input,'別の答え').verdict,'disputed');
  }
  const tasks=getChapterPracticeContent().filter(item=>item.chapterId==='counting-duration');assert.equal(tasks.length,3);
  for(const task of tasks){
    assert.equal(task.status,'review_needed');
    for(const answer of task.accepted) assert.equal(gradeCourseInput({...task,type:'input'},`${answer}。`).verdict,'correct');
    for(const error of task.errors) assert.equal(gradeCourseInput({...task,type:'input'},error.answers[0]).verdict,'incorrect');
    assert.equal(gradeCourseInput({...task,type:'input'},'別の答え').verdict,'disputed');
  }
  const animals=lessons.find(item=>item.id==='starter-counter-hiki').exercises.find(item=>item.type==='input');
  assert.equal(gradeCourseInput(animals,'公園に、猫が一匹います。').verdict,'incorrect');
  for(const [id,answers] of [
    ['starter-counter-hon',['鉛筆を三冊、買います。','えんぴつをさんさつ、かいます','鉛筆を一本、買います。']],
    ['starter-counter-satsu',['本を二枚買います','本を一冊、買います。']],
    ['starter-counter-hiki',['公園に、猫が2人います。','公園に、猫が1匹います。']]
  ]) {const input=lessons.find(item=>item.id===id).exercises.find(item=>item.type==='input');for(const answer of answers) assert.equal(gradeCourseInput(input,answer).verdict,'incorrect');}
  const days=lessons.find(item=>item.id==='starter-duration-weeks').exercises.find(item=>item.type==='input');
  assert.equal(gradeCourseInput(days,'三日休みます').verdict,'disputed');
  assert.equal(gradeCourseInput({...tasks[1],type:'input'},'公園に、猫が一匹います。二時間歩きました。').verdict,'incorrect');
});

test('location questions distinguish people, objects and existence in new contexts', async () => {
  const {gradeCourseInput}=await import('../server/course-grading.mjs');
  const {getChapterPracticeContent}=await import('../server/chapter-practice-content.mjs');
  const {searchGrammar}=await import('../server/grammar.mjs');
  const {searchDictionary}=await import('../server/dictionary.mjs');
  const lessons=getCurriculum().lessons.filter(item=>item.chapterId==='location-questions');
  assert.equal(lessons.length,5);
  assert.notEqual(lessons[0].title,getCurriculum().lessons.find(item=>item.id==='starter-location').title);
  for(const [index,lesson] of lessons.entries()){
    assert.deepEqual(lesson.prerequisites,[index?lessons[index-1].id:'starter-location']);
    assert.ok(lesson.sources.every(source=>source.kind==='local' && source.status==='license_unverified'));
    assert.ok(searchGrammar().entries.some(entry=>entry.lessonId===lesson.id));assert.ok(searchDictionary('','',lesson.id).total>0);
    const input=lesson.exercises.find(item=>item.type==='input');
    assert.equal(gradeCourseInput(input,input.accepted[0]).verdict,'correct');
    assert.equal(gradeCourseInput(input,input.errors[0].answers[0]).verdict,'incorrect');
    assert.equal(gradeCourseInput(input,'別の答え').verdict,'disputed');
  }
  const tasks=getChapterPracticeContent().filter(item=>item.chapterId==='location-questions');assert.equal(tasks.length,3);
  for(const task of tasks){
    assert.equal(task.status,'review_needed');
    for(const answer of task.accepted) assert.equal(gradeCourseInput({...task,type:'input'},`${answer}。`).verdict,'correct');
    for(const error of task.errors) assert.equal(gradeCourseInput({...task,type:'input'},error.answers[0]).verdict,'incorrect');
    assert.equal(gradeCourseInput({...task,type:'input'},'別の答え').verdict,'disputed');
  }
  assert.equal(gradeCourseInput({...tasks[0],type:'input'},'鍵はどこにありますか？ かばんの中にあります。').verdict,'correct');
  assert.equal(gradeCourseInput({...tasks[0],type:'input'},'鍵はどこにいますか？かばんの中にあります。').verdict,'incorrect');
});
