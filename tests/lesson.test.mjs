import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getLesson, getLessonState, submitAttempt } from '../server/lesson.mjs';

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
