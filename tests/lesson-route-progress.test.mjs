import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { backupProfile, restoreProfile } from '../lib/backup.mjs';
import { openLessonRouteProgress } from '../lib/lesson-route-progress.mjs';
import { progressFilename } from '../lib/profile.mjs';
import { migrateProgress, progressSchemaVersion } from '../lib/schema.mjs';

const lessonId = 'meeting-plans';
const version = 'meeting-route-v1';
const now = new Date('2026-12-11T12:00:00.000Z');
const request = (expectedRevision, signature) => ({ requestId: randomUUID(), expectedRevision, signature });

test('журнал урока возвращает исходный результат повтора и отклоняет новую запись со старой ревизией', () => {
  using database = new DatabaseSync(':memory:');
  migrateProgress(database);
  const routes = openLessonRouteProgress(database);
  assert.equal(routes.get(lessonId, version), null);
  assert.equal(routes.exportHistory(), null);

  const start = request(0, 'start');
  const first = routes.record(lessonId, version, start, previous => {
    assert.equal(previous, null);
    return { state: { step: 'words' } };
  }, now);
  assert.deepEqual(first, { state: { step: 'words', revision: 1 }, feedback: null });
  const badAdvance = request(1, 'advance');
  assert.throws(() => routes.record(lessonId, version, badAdvance, () => {
    throw new Error('injected');
  }, now), /injected/u);
  assert.deepEqual(routes.get(lessonId, version), first.state);

  const review = request(1, 'submit:七時に駅でお目にかかりたいです。');
  const saved = routes.record(lessonId, version, review, previous => {
    assert.deepEqual(previous, first.state);
    return {
      state: { step: 'complete', delayed: 'review' },
      feedback: { part: 'delayed', status: 'review' },
      reviewAnswer: '七時に駅でお目にかかりたいです。',
    };
  }, now);
  assert.deepEqual(saved, { state: { step: 'complete', delayed: 'review', revision: 2 },
    feedback: { part: 'delayed', status: 'review' } });
  const noUpdate = () => assert.fail('Повтор и конфликт не меняют состояние.');
  assert.deepEqual(routes.record(lessonId, version, start, noUpdate, new Date()), first);
  assert.deepEqual(routes.record(lessonId, version, review, noUpdate, new Date()), saved);
  assert.equal(routes.record(lessonId, version, { ...review, signature: 'different' }, noUpdate, now), null);
  assert.equal(routes.record(lessonId, version, { ...review, expectedRevision: 2 }, noUpdate, now), null);
  assert.equal(routes.record(lessonId, version, request(1, 'advance'), noUpdate, now), null);
  assert.equal(routes.record(lessonId, 'meeting-route-v2', review, noUpdate, now), null);
  assert.deepEqual(routes.get(lessonId, version), saved.state);

  assert.deepEqual(routes.reviews(lessonId, version), [{
    answer: '七時に駅でお目にかかりたいです。', createdAt: now.toISOString(), part: 'delayed',
  }]);
  assert.deepEqual(routes.reviews(lessonId, 'meeting-route-v2'), []);
  const history = routes.exportHistory();
  assert.deepEqual(history.routes, [{ lessonId, version, revision: 2, state: saved.state }]);
  assert.deepEqual(history.events.map(event => [event.part, event.needsReview]), [['main', false], ['delayed', true]]);
  assert.doesNotMatch(JSON.stringify(history), /お目にかかり|signature|feedback/u);
});

test('профиль v14 сохраняет прежний перенос и хранит выбор фуриганы и очередь разбора после резерва', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-lesson-route-'));
  const source = join(workspace, 'source');
  const snapshot = join(workspace, 'snapshot');
  const restored = join(workspace, 'restored');
  const legacyTransferId = randomUUID();
  const review = request(0, 'variant:また駅で会いましょう。');
  try {
    await mkdir(source);
    {
      using database = new DatabaseSync(join(source, progressFilename));
      migrateProgress(database);
      database.exec(`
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
      database.prepare(`
        INSERT INTO transfer_attempts
          (request_id, lesson_id, exercise_id, content_version, answer, correct, created_at)
        VALUES (?, ?, 'transfer-meeting-exhibition', 'transfers-v1', 'にで', 1, ?)
      `).run(legacyTransferId, lessonId, now.toISOString());
    }

    let history;
    {
      using database = new DatabaseSync(join(source, progressFilename));
      migrateProgress(database);
      assert.equal(database.prepare('PRAGMA user_version').get().user_version, progressSchemaVersion);
      assert.equal(database.prepare('SELECT request_id FROM transfer_attempts').get().request_id, legacyTransferId);
      database.exec('PRAGMA journal_mode = WAL');
      const routes = openLessonRouteProgress(database);
      assert.equal(routes.furiganaMode(), 'unfamiliar');
      assert.equal(routes.setFuriganaMode('always'), 'always');
      assert.equal(routes.setFuriganaMode('invalid'), null);
      assert.equal(routes.setFuriganaMode('on-demand'), 'on-demand');
      routes.record(lessonId, version, review, () => ({
        state: { step: 'complete', reinforcement: 'review' },
        feedback: { part: 'main', status: 'review' },
        reviewAnswer: 'また駅で会いましょう。',
      }), now);
      history = routes.exportHistory();
      await backupProfile(source, snapshot);
    }

    await restoreProfile(snapshot, restored);
    using database = new DatabaseSync(join(restored, progressFilename), { readOnly: true });
    const routes = openLessonRouteProgress(database);
    assert.equal(routes.furiganaMode(), 'on-demand');
    assert.deepEqual(routes.get(lessonId, version), { step: 'complete', reinforcement: 'review', revision: 1 });
    assert.deepEqual(routes.exportHistory(), history);
    assert.equal(routes.reviews(lessonId, version)[0].answer, 'また駅で会いましょう。');
    assert.equal(database.prepare('SELECT request_id FROM transfer_attempts').get().request_id, legacyTransferId);
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});
