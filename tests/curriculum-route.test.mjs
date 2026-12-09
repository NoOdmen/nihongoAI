import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {getCurriculum} from '../server/curriculum.mjs';
import {searchGrammar} from '../server/grammar.mjs';
import {searchDictionary} from '../server/dictionary.mjs';
import {getChapterPracticeContent} from '../server/chapter-practice-content.mjs';
import {gradeCourseInput} from '../server/course-grading.mjs';

test('continuation lessons have linked examples and bounded grading',()=>{
 const lessons=getCurriculum().lessons.filter(item=>item.chapterId==='discourse'); assert.equal(lessons.length,6);
 for(const lesson of lessons){
  assert.equal(lesson.examples.length,2); assert.ok(lesson.sources.every(item=>item.status==='license_unverified' && item.locator.includes('grammar_ja_N4')));
  assert.ok(searchGrammar().entries.some(entry=>entry.lessonId===lesson.id)); assert.ok(searchDictionary('','',lesson.id).total);
  const input=lesson.exercises.find(item=>item.type==='input'); assert.ok(lesson.exercises.some(item=>item.type==='choice'));
  assert.equal(gradeCourseInput(input,input.accepted[0]).verdict,'correct');assert.equal(gradeCourseInput(input,input.errors[0].answers[0]).verdict,'incorrect');assert.equal(gradeCourseInput(input,'別の答え').verdict,'disputed');
 }
 const task=getChapterPracticeContent().find(item=>item.chapterId==='discourse');assert.equal(task.status,'review_needed');
 assert.equal(gradeCourseInput({...task,type:'input'},task.accepted[0]).verdict,'correct');assert.equal(gradeCourseInput({...task,type:'input'},task.errors[0].answers[0]).verdict,'incorrect');assert.equal(gradeCourseInput({...task,type:'input'},'別の答え').verdict,'disputed');
});
test('routes display lesson progress and direct chapter links',async()=>{
 const source=await readFile(new URL('../web/lesson.js',import.meta.url),'utf8');const snippet=source.slice(source.indexOf('const baseChapterIds ='),source.indexOf("selector.addEventListener('change'"));
 class Node {constructor(tag,text=''){this.tag=tag;this.textContent=text;this.children=[];}append(...nodes){this.children.push(...nodes);}replaceChildren(){this.children=[];}setAttribute(){}addEventListener(){}contains(){return false;}querySelectorAll(){return [];} }
 const chapters=new Node('div'),courseData=getCurriculum(),courseProgress={completedLessonIds:['starter-topic-copula']};
 const ctx={chapters,courseData,courseProgress,chapterOpen:new Map(),selectedLesson:'starter-topic-copula',document:{activeElement:null},make:(tag,text)=>new Node(tag,text)};
 runInNewContext(snippet+';showChapters();globalThis.routesForTest={base:baseChapterIds,continuation:continuationChapterIds,practice:practiceChapterIds};',ctx);
 const routes=ctx.routesForTest; assert.deepEqual(Array.from(routes.continuation),['discourse','context','nuance','argument','reading-discourse','inference','register']);
 assert.deepEqual(Array.from(routes.practice),[...routes.base,...routes.continuation]);
 assert.ok([...routes.base,...routes.continuation].every(id=>courseData.chapters.some(chapter=>chapter.id===id)));
 const baseCount=courseData.lessons.filter(item=>routes.base.includes(item.chapterId)).length;
 const continuationCount=courseData.lessons.filter(item=>routes.continuation.includes(item.chapterId)).length;
 const walk=n=>[n,...n.children.flatMap(walk)];const nodes=walk(chapters);
 assert.ok(nodes.some(n=>n.textContent==='Основа'));assert.ok(nodes.some(n=>n.textContent==='Продолжение'));
 assert.ok(nodes.some(n=>n.textContent.includes(`Выполнено уроков: 1 из ${baseCount}`)));assert.ok(nodes.some(n=>n.textContent.includes(`Выполнено уроков: 0 из ${continuationCount}`)));
 assert.equal(continuationCount,38);
 assert.ok(nodes.some(n=>n.href==='/course?lesson=continuation-reason-node'));assert.ok(nodes.some(n=>n.href==='/course?lesson=continuation-reported-source'));assert.ok(nodes.some(n=>n.href==='/course?lesson=continuation-every-time'));assert.ok(nodes.some(n=>n.href==='/course?lesson=continuation-concession-monono'));assert.ok(nodes.some(n=>n.href==='/course?lesson=continuation-topic-tsuite'));assert.ok(nodes.some(n=>n.href==='/course?lesson=continuation-possibility-kamo'));assert.ok(nodes.some(n=>n.href==='/course?lesson=continuation-formal-topic')); assert.ok(nodes.some(n=>n.textContent.includes('не полный уровень JLPT')));
});
