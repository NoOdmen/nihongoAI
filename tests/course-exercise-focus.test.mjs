import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

test('deep link focuses only the exact existing exercise once',async()=>{
  const source=await readFile(new URL('../web/lesson.js',import.meta.url),'utf8');
  const snippet=source.slice(source.indexOf('function focusDeepLinkedExercise()'),source.indexOf('async function loadLesson()'));
  let focused=0,scrolled=0;
  const target={dataset:{exercise:'starter-time-ni-1'},focus(){focused++;},scrollIntoView(){scrolled++;}};
  const context={document:{querySelectorAll:()=>[target]}};
  runInNewContext("let focusExercise='starter-time-ni-1';"+snippet+';globalThis.go=focusDeepLinkedExercise;',context);
  context.go();context.go();assert.equal(focused,1);assert.equal(scrolled,1);assert.equal(target.tabIndex,-1);
  const wrong={document:{querySelectorAll:()=>[target]}};
  runInNewContext("let focusExercise='missing';"+snippet+';globalThis.go=focusDeepLinkedExercise;',wrong);wrong.go();assert.equal(focused,1);
});
