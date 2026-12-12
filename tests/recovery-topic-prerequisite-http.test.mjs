import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { progressFilename } from '../lib/profile.mjs';
import { recoveryTextFiles } from '../lib/recovery-editions.mjs';
import { launch } from '../scripts/qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const skillId = 'grammar';
const testedTopic = 'n4-te-form-and-requests';
const prerequisite = 'n5-message-and-dialogue';
const unrelated = 'n2-conditions-and-exceptions';
const skillPath = 'recovery?' + new URLSearchParams({ skill: skillId });
const topicPath = (level, topic) => skillPath + '&' + new URLSearchParams({ level, topic });
const catalogue = await Promise.all(recoveryTextFiles.map(async file => {
  const raw = await readFile(join(root, 'knowledge', file), 'utf8');
  return JSON.parse(raw.replace(/^\uFEFF/u, '')).questions;
}));
const questions = new Map(catalogue.flat().map(question => [question.id, question]));

async function call(server, path, body) {
  const response = await fetch(server.url + '/api/' + path, body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await response.json();
  assert.equal(response.status, 200, JSON.stringify(data));
  assert.equal(response.headers.get('cache-control'), 'no-store');
  return data;
}

function command(view, action, changes) {
  const { profileId, version, skillId, revision, attemptContext } = view;
  return { profileId, version, skillId, revision, attemptContext, requestId: randomUUID(), action, ...changes };
}

async function checkTopic(server, level, topicId, replies) {
  const preview = await call(server, topicPath(level, topicId));
  assert.ok(preview.target.remaining >= replies.length);
  let view = await call(server, 'recovery', command(preview, 'start', {
    version: preview.startVersion, revision: preview.startRevision, level, topicId,
  }));
  for (const reply of replies) {
    assert.equal(view.step, 'question');
    assert.equal(view.question.level, level);
    assert.equal(view.question.topicId, topicId);
    assert.equal(view.question.practice, false);
    const exerciseId = view.question.id;
    const authored = questions.get(exerciseId);
    assert.ok(authored);
    if (reply === 'skipped') {
      view = await call(server, 'recovery', command(view, 'skip', { exerciseId }));
    } else {
      const wrong = authored.options?.find(option => !authored.answers.includes(option)) ?? 'れんしゅうちゅう';
      const answer = reply === 'correct' ? authored.answers[0] : wrong;
      view = await call(server, 'recovery', command(view, 'answer', { exerciseId, answer }));
    }
    assert.equal(view.feedback.status, reply);
    view = await call(server, 'recovery', command(view, 'advance'));
  }
  assert.equal(view.step, 'complete');
  assert.equal(view.result.targetTopic.id, topicId);
  assert.equal(view.result.highestSupportedLevel, null);
  assert.deepEqual(view.result.evidenceBands, []);
  return view.result;
}

function assertScopedRecommendations(result) {
  assert.deepEqual(result.recommendedBlocks.filter(item => item.reason === 'gap').map(item => item.topicId), [testedTopic]);
  assert.equal(result.prerequisiteTopics.some(item => item.topicId === unrelated), false);
  assert.equal(result.recommendedBlocks.some(item => item.topicId === unrelated), false);
  assert.equal(result.highestSupportedLevel, null);
  assert.deepEqual(result.evidenceBands, []);
}

test('Тематическая диагностика N4 находит опубликованную предпосылку N5 и исправляет представление прежней записи', async () => {
  const profile = await mkdtemp(join(tmpdir(), 'nihongo-topic-prerequisite-http-'));
  let server;
  try {
    server = await launch(root, profile);
    await checkTopic(server, 'N2', unrelated, ['incorrect', 'skipped']);
    const result = await checkTopic(server, 'N4', testedTopic, ['incorrect', 'skipped']);
    assertScopedRecommendations(result);
    assert.equal((await call(server, topicPath('N5', prerequisite))).target.remaining, 4);
    const related = result.prerequisiteTopics.find(item => item.topicId === prerequisite);
    assert.equal(related?.reason, 'prerequisite');
    assert.equal(related.level, 'N5');
    const recommended = result.recommendedBlocks.find(item => item.topicId === prerequisite);
    assert.equal(recommended?.reason, 'prerequisite');
    assert.ok(recommended.practiceBlockId);
    const practice = await call(server, 'recovery-practice?' + new URLSearchParams({ block: recommended.practiceBlockId }));
    assert.equal(practice.block.id, recommended.practiceBlockId);
    assert.equal(practice.block.level, 'N5');
    assert.equal(practice.block.skillId, skillId);
    assert.equal(practice.block.topicId, prerequisite);

    await server.stop();
    const dbPath = join(profile, progressFilename);
    let staleRow;
    {
      using database = new DatabaseSync(dbPath);
      const row = database.prepare(`
        SELECT request_id, summary_json, state_json FROM recovery_events
        WHERE skill_id = ? AND summary_json IS NOT NULL ORDER BY sequence DESC LIMIT 1
      `).get(skillId);
      const summary = JSON.parse(row.summary_json);
      assert.equal(summary.targetTopic.id, testedTopic);
      // Re-create the derived fields stored before the prerequisite catalogue was used for scoped results.
      const stale = derived => ({
        ...derived,
        prerequisiteTopics: derived.prerequisiteTopics.map(item => item.topicId === prerequisite
          ? { ...item, reason: 'uncovered-prerequisite' } : item),
        recommendedBlocks: derived.recommendedBlocks.filter(item => item.topicId !== prerequisite),
      });
      const state = JSON.parse(row.state_json);
      staleRow = {
        request_id: row.request_id, summary_json: JSON.stringify(stale(summary)),
        state_json: JSON.stringify({ ...state, result: stale(state.result) }),
      };
      assert.equal(database.prepare('UPDATE recovery_events SET summary_json = ?, state_json = ? WHERE request_id = ?')
        .run(staleRow.summary_json, staleRow.state_json, staleRow.request_id).changes, 1);
    }
    server = await launch(root, profile);
    const beforeReads = await call(server, 'progress/export');
    const saved = beforeReads.recovery.sessions.at(-1);
    assert.equal(saved.targetTopic.id, testedTopic);
    assert.equal(saved.prerequisiteTopics.find(item => item.topicId === prerequisite).reason, 'uncovered-prerequisite');
    assert.equal(saved.recommendedBlocks.some(item => item.topicId === prerequisite), false);
    const reopened = await call(server, skillPath);
    assert.deepEqual(reopened.result, result);
    assertScopedRecommendations(reopened.result);
    assert.deepEqual(await call(server, 'progress/export'), beforeReads);
    {
      using database = new DatabaseSync(dbPath, { readOnly: true });
      const current = database.prepare('SELECT request_id, summary_json, state_json FROM recovery_events WHERE request_id = ?')
        .get(staleRow.request_id);
      assert.deepEqual({ ...current }, staleRow);
    }

    await checkTopic(server, 'N5', prerequisite, ['correct', 'correct']);
    const afterConfirmation = await checkTopic(server, 'N4', testedTopic, ['incorrect', 'skipped']);
    assertScopedRecommendations(afterConfirmation);
    assert.equal(afterConfirmation.prerequisiteTopics.some(item => item.topicId === prerequisite), false);
    assert.equal(afterConfirmation.recommendedBlocks.some(item => item.topicId === prerequisite), false);
  } finally {
    await server?.stop();
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  }
});
