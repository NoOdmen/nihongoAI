import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { openProgress } from '../lib/progress.mjs';

const course = {
  version: 'test-v1',
  diagnostic: [],
  lessons: [{ id: 'meeting', title: 'Встреча', exercises: [{ id: 'meeting-time' }], points: [], examples: [] }],
  cards: [],
};
const hiddenAnswer = 'личный ответ ученика';

function open(path) {
  const progress = openProgress(path, course);
  return { ...progress, [Symbol.dispose]: () => progress.close() };
}

test('основания и перенос берут последние принятые результаты, включая данные профиля v14', t => {
  const directory = mkdtempSync(join(tmpdir(), 'nihongo-skill-evidence-'));
  t.after(() => rmSync(directory, { recursive: true, force: true, maxRetries: 3 }));
  const path = join(directory, 'progress.sqlite');
  const day = offset => new Date(Date.now() + offset * 86400000);
  const foundation = {
    requestId: randomUUID(), exerciseId: 'kana-a', contentVersion: 'foundations-v1',
    answer: hiddenAnswer, correct: true,
  };
  const transfer = {
    requestId: randomUUID(), lessonId: 'meeting', exerciseId: 'transfer-meeting',
    contentVersion: 'transfers-v1', answer: hiddenAnswer, correct: false,
  };
  {
    using profile = open(path);
    assert.ok(profile.recordFoundationAttempt(foundation, day(0)));
    assert.ok(profile.recordFoundationAttempt({ ...foundation, requestId: randomUUID(), correct: false }, day(-1)));
    assert.ok(profile.recordFoundationAttempt({ ...foundation, requestId: randomUUID(), contentVersion: 'foundations-v2' }, day(-1)));
    assert.ok(profile.record({ requestId: randomUUID(), exerciseId: 'meeting-time', mode: 'lesson', correct: true }));
    assert.equal(profile.recordTransferAttempt(transfer, day(0)), false);
    assert.deepEqual(profile.transferEvidence('transfers-v1'), new Map());
    assert.ok(profile.recordTransferAttempt(transfer, day(5)));
    assert.ok(profile.recordTransferAttempt({ ...transfer, requestId: randomUUID(), correct: true }, day(4)));
    assert.ok(profile.recordTransferAttempt(transfer, day(6)));
    assert.equal(profile.recordTransferAttempt({ ...transfer, requestId: randomUUID() }, day(7)), false);
  }
  {
    using v14 = new DatabaseSync(path);
    v14.exec(`
      DROP TABLE sensei_listening_preferences;
      DROP TABLE sensei_preferences;
      DROP TABLE sensei_conversation_hints;
      DROP TABLE sensei_conversation_practice_attempts;
      DROP TABLE sensei_conversation_attempts;
      DROP TABLE sensei_conversation_sessions;
      DROP TABLE sensei_cafe_attempts;
      DROP TABLE recovery_practice_attempts;
      DROP TABLE recovery_events;
      DROP TABLE lesson_route_events;
      DROP TABLE lesson_route_preferences;
      ALTER TABLE attempts DROP COLUMN active_answer_ms;
      PRAGMA user_version = 14;
    `);
  }
  using profile = open(path);
  assert.deepEqual(profile.foundationEvidence('foundations-v1'), new Map([['kana-a', 'incorrect']]));
  assert.deepEqual(profile.foundationEvidence('foundations-v2'), new Map([['kana-a', 'correct']]));
  assert.deepEqual(profile.transferEvidence('transfers-v1'), new Map([['transfer-meeting', 'correct']]));
  assert.deepEqual(profile.transferEvidence('transfers-v2'), new Map());
  assert.deepEqual(profile.foundationEvidence(null), new Map());
  assert.deepEqual(profile.transferEvidence(''), new Map());
  assert.doesNotMatch(JSON.stringify(profile.exportHistory()), new RegExp(hiddenAnswer, 'u'));
});

test('маршрут извлекает оценочные события по идентификатору и сохраняет различие подсказки и разбора', () => {
  using profile = open(':memory:');
  const routes = profile.lessonRouteProgress;
  const version = 'lesson-routes-v1';
  let revision = 0;
  function record(feedback, reviewAnswer) {
    const outcome = routes.record('meeting', version, {
      expectedRevision: revision, requestId: randomUUID(), signature: 'route-event',
    }, () => ({ state: { step: 'reinforcement' }, feedback, reviewAnswer }));
    revision += 1;
    assert.equal(outcome.state.revision, revision);
  }
  const feedback = (fragmentId, status) => ({ part: 'main', status, source: { fragmentId } });
  record(feedback('meeting-reading', 'incorrect'));
  record(feedback('meeting-reading', 'assisted'));
  record(feedback('meeting-words', 'incorrect'));
  record(feedback('meeting-grammar', 'correct'));
  record(feedback('meeting-phrase', 'independent'));
  record({ ...feedback('meeting-delayed', 'review'), part: 'delayed' }, hiddenAnswer);
  record(undefined);
  record(feedback('meeting-reading', 'advance'));
  record(feedback('not a valid id', 'correct'));
  assert.equal(routes.setFuriganaMode('on-demand'), 'on-demand');

  assert.deepEqual(routes.evidence('meeting', version), new Map([
    ['meeting-reading', 'assisted'],
    ['meeting-words', 'incorrect'],
    ['meeting-grammar', 'correct'],
    ['meeting-phrase', 'correct'],
    ['meeting-delayed', 'review'],
  ]));
  assert.deepEqual(routes.evidence('other-lesson', version), new Map());
  assert.deepEqual(routes.evidence('meeting', 'lesson-routes-v2'), new Map());
  assert.deepEqual(routes.evidence(null, version), new Map());
  assert.doesNotMatch(JSON.stringify(profile.exportHistory()), new RegExp(hiddenAnswer, 'u'));
});
