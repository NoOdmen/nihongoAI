import test from 'node:test';
import assert from 'node:assert/strict';
import { gradePilotOpen } from '../server/pilot-grading.mjs';

test('pilot recognizes correct written and phonetic answers with punctuation and spacing', () => {
  for (const answer of ['これは本ですか。',' これは ほん ですか？ ','これはﾎﾝですか']) {
    // Katakana ホン is a different spelling, not a confirmed accepted answer.
    assert.equal(gradePilotOpen('open',answer).verdict,answer.includes('ﾎﾝ')?'disputed':'correct');
  }
  assert.equal(gradePilotOpen('review','これは ねこ ですか？').verdict,'correct');
  assert.equal(gradePilotOpen('review','これは猫ですか').verdict,'correct');
});
test('incomplete answers receive targeted feedback and an example', () => {
  const answer=gradePilotOpen('open','これ 本');
  assert.equal(answer.verdict,'incorrect');
  assert.match(answer.feedback,/は/); assert.match(answer.feedback,/ですか/); assert.match(answer.feedback,/これは本ですか。/);
  assert.match(gradePilotOpen('open','これは本です').feedback,/か/);
  assert.match(gradePilotOpen('review','これは猫').feedback,/ですか/);
  assert.match(gradePilotOpen('review','これねこ').feedback,/これは猫ですか。/);
});
test('ambiguous and unrecognized answers are disputed rather than silently accepted', () => {
  for (const answer of ['これ本ですか','これは本か','これは本です？','これは本?','別の答え','これは本ではありません']) assert.equal(gradePilotOpen('open',answer).verdict,'disputed');
  for (const answer of ['これは猫です？','これは猫？']) assert.equal(gradePilotOpen('review',answer).verdict,'disputed');
  assert.throws(()=>gradePilotOpen('unknown','これは本ですか'),RangeError);
});
