import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { gradeSenseiConversation } from '../lib/sensei-conversation.mjs';
import { senseiConversationHint } from '../lib/sensei-conversation-hints.mjs';
import { freeOrderSteps, freeOrderVersion, interpretFreeOrder } from '../lib/sensei-free-order.mjs';
import { interpretSenseiMeeting } from '../lib/sensei-meeting.mjs';
import { speakingKey } from '../lib/recovery-speaking.mjs';

const cafe = JSON.parse(readFileSync(new URL('../knowledge/sensei-conversation.json', import.meta.url), 'utf8'));
const freeCafe = {
  id: 'tea-free-order',
  version: freeOrderVersion,
  steps: cafe.steps.map(({ id }) => ({ id, ...freeOrderSteps[id] })),
};
const meeting = JSON.parse(readFileSync(new URL('../knowledge/sensei-meeting.json', import.meta.url), 'utf8'));

test('первый уровень сохраняет исходные подсказки, второй уточняет все девять шагов', () => {
  const secondHints = [];
  for (const scene of [cafe, freeCafe, meeting]) {
    assert.equal(scene.steps.length, 3);
    for (const step of scene.steps) {
      assert.equal(senseiConversationHint(scene, step, 1), step.hint);
      const secondHint = senseiConversationHint(scene, step, 2);
      assert.match(secondHint, /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u);
      assert.notEqual(secondHint, step.hint);
      secondHints.push(secondHint);
    }
  }
  assert.equal(new Set(secondHints).size, 9);
});

test('второй уровень не показывает готовую принимаемую реплику', () => {
  for (const step of cafe.steps) {
    const hint = senseiConversationHint(cafe, step, 2);
    assert.notEqual(gradeSenseiConversation(step, hint), 'accepted');
    for (const answer of step.answers) {
      assert.ok(!speakingKey(hint).includes(speakingKey(answer)), step.id + ' раскрывает ' + answer);
    }
  }
  for (const [scene, interpret] of [[freeCafe, interpretFreeOrder], [meeting, interpretSenseiMeeting]]) {
    for (const step of scene.steps) {
      const hint = senseiConversationHint(scene, step, 2);
      assert.notEqual(interpret(step.id, hint)?.outcome, 'accepted', step.id);
      for (const [, phrase] of hint.matchAll(/«([^»]+)»/gu)) {
        assert.notEqual(interpret(step.id, phrase)?.outcome, 'accepted', step.id + ' раскрывает ' + phrase);
      }
    }
  }
});

test('неизвестный сценарий, шаг или уровень не получает подсказку', () => {
  const step = cafe.steps[0];
  for (const level of [0, 3, '1', null, undefined]) {
    assert.equal(senseiConversationHint(cafe, step, level), null);
  }
  for (const level of [1, 2]) {
    assert.equal(senseiConversationHint(null, step, level), null);
    assert.equal(senseiConversationHint({ ...cafe, version: 'unknown' }, step, level), null);
    assert.equal(senseiConversationHint({ ...cafe, id: 'unknown' }, step, level), null);
    assert.equal(senseiConversationHint(cafe, null, level), null);
    assert.equal(senseiConversationHint(cafe, meeting.steps[0], level), null);
    assert.equal(senseiConversationHint(cafe, { ...step, id: 'constructor' }, level), null);
  }
  assert.equal(senseiConversationHint(cafe, { ...step, hint: ' ' }, 1), null);
});
