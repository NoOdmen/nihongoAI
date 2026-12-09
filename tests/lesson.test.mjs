import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getLesson, getLessonState, submitAttempt, getCurriculumProgress } from '../server/lesson.mjs';

test('attempt replay, conflicts, pending review and reopened database', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nihongo-lesson-'));
  const db = join(dir, 'learner.sqlite');
  try {
    assert.equal(getLesson().exercises.length, 3);
    assert.equal(getLesson().examples.length, 3);
    assert.equal(submitAttempt(db, {clientId:'disputed-first', exerciseId:'open', answer:'別の答え'}).verdict, 'disputed');
    assert.equal(getLessonState(db).pending.length, 0);
    const first = {clientId:'one', exerciseId:'choice', answer:'Это книга.'};
    assert.equal(submitAttempt(db, first).verdict, 'incorrect');
    assert.equal(submitAttempt(db, first).replayed, true);
    assert.throws(() => submitAttempt(db, {...first, answer:'Это книга?'}), {code:'ID_CONFLICT'});
    assert.equal(submitAttempt(db, {clientId:'two', exerciseId:'open', answer:'別の答え'}).verdict, 'disputed');
    assert.equal(getLessonState(db).pending.length, 1);
    assert.equal(submitAttempt(db, {clientId:'missing-ka', exerciseId:'open', answer:'これは本です。'}).verdict, 'incorrect');
    assert.equal(submitAttempt(db, {clientId:'disputed-review', exerciseId:'review', answer:'別の答え'}).verdict, 'disputed');
    assert.equal(getLessonState(db).pending.length, 1);
    assert.equal(submitAttempt(db, {clientId:'three', exerciseId:'open', answer:'これは 本 ですか？'}).verdict, 'correct');
    assert.equal(getLessonState(db).pending.length, 1);
    assert.equal(submitAttempt(db, {clientId:'four', exerciseId:'review', answer:'これはねこですか。'}).verdict, 'correct');
    const reopened = getLessonState(db);
    assert.equal(reopened.attempts.length, 7);
    assert.equal(reopened.attempts[0].lessonVersion, '1');
    assert.equal(reopened.attempts[0].skill, 'question-ka');
    assert.equal(reopened.pending.length, 0);
    assert.equal(submitAttempt(db, first).replayed, true);
    assert.equal(getLessonState(db).pending.length, 0);
    assert.throws(() => submitAttempt(db, {clientId:'five', exerciseId:'choice', answer:'invalid'}), RangeError);
  } finally { rmSync(dir, {recursive:true, force:true}); }
});

test('recommendation follows completed prerequisites and survives reopening', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nihongo-progress-'));
  const db = join(dir, 'learner.sqlite');
  try {
    assert.equal(getCurriculumProgress(db).recommendedLessonId,'starter-topic-copula');
    const first = 'starter-topic-copula';
    submitAttempt(db,{clientId:'p1',lessonId:first,exerciseId:'starter-topic-copula-1',answer:'Это книга.'});
    assert.equal(getCurriculumProgress(db).recommendedLessonId,first);
    submitAttempt(db,{clientId:'p2',lessonId:first,exerciseId:'starter-topic-copula-2',answer:'ва'});
    const progress = getCurriculumProgress(db);
    assert.deepEqual(progress.completedLessonIds,[first]);
    assert.equal(progress.recommendedLessonId,'starter-negative-copula');
    assert.equal(progress.lessons.find(item => item.id === 'starter-question-ka').available,false);
  } finally { rmSync(dir,{recursive:true,force:true}); }
});

test('course lessons keep choices and histories separate from the pilot', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nihongo-course-'));
  const db = join(dir, 'learner.sqlite');
  try {
    const lessonId = 'starter-topic-copula';
    const lesson = getLesson(lessonId);
    assert.ok(lesson.exercises.every(item => !('answerIndex' in item)));
    const wrong = {clientId:'course-one',lessonId,exerciseId:'starter-topic-copula-1',answer:'Это кошка.'};
    assert.equal(submitAttempt(db,wrong).verdict,'incorrect');
    assert.equal(submitAttempt(db,wrong).replayed,true);
    assert.equal(submitAttempt(db,{...wrong,clientId:'course-two',answer:'Это книга.'}).verdict,'correct');
    assert.equal(getLessonState(db,lessonId).attempts.length,2);
    assert.equal(getLessonState(db,lessonId).pending.length,0);
    assert.equal(getLessonState(db).attempts.length,0);
    assert.throws(() => getLesson('missing'), RangeError);
  } finally { rmSync(dir,{recursive:true,force:true}); }
});
