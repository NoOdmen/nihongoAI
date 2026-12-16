import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { openRecoveryPracticeProgress } from '../lib/recovery-practice-progress.mjs';
import { migrateProgress } from '../lib/schema.mjs';
import { gradeSpeaking, openSpeakingReviews, speakingKey, verifySpeakingExercise } from '../lib/recovery-speaking.mjs';

const coffee = {
  id: 'speak-test-hot-coffee',
  spoken: true,
  kind: 'input',
  ja: '',
  prompt: 'Попроси принести одну чашку горячего кофе.',
  answers: ['ホットコーヒーを1杯ください。', '温かいコーヒーを一杯お願いします。', 'ホットコーヒーを一杯いただけますか。'],
  missed: ['アイスコーヒーを1杯ください。', 'ホットコーヒーを2杯ください。'],
};

test('Устный рубрикатор различает подходящий ответ, смысловую ошибку и незнакомый вариант', () => {
  assert.doesNotThrow(() => verifySpeakingExercise(coffee));
  assert.equal(gradeSpeaking(coffee, '温かいコーヒーを一杯お願いします。'), true);
  assert.equal(gradeSpeaking(coffee, 'アイスコーヒーを1杯ください。'), false);
  assert.equal(gradeSpeaking(coffee, 'ホットコーヒーをお願いします。'), null);
  const review = { reviewUnlisted: true };
  assert.equal(gradeSpeaking(coffee, 'ホットコーヒーをお願いします。', review), 'review');
  assert.equal(gradeSpeaking(coffee, coffee.answers[0], review), true);
  assert.equal(gradeSpeaking(coffee, coffee.missed[0], review), false);
  assert.equal(gradeSpeaking(coffee, '請給我一杯咖啡。', review), null);
  assert.equal(gradeSpeaking({ ...coffee, spoken: false }, coffee.answers[0]), null);
  for (const invalid of ['', ' \u3000', 'coffee', 'コーヒー\u0000', 'コーヒー\ud800', 'あ'.repeat(241), undefined]) {
    assert.equal(gradeSpeaking(coffee, invalid), null);
    assert.equal(gradeSpeaking(coffee, invalid, review), null);
  }
});

test('Нормализация учитывает пробелы, ширину и пунктуацию без потери смысловых различий', () => {
  const transcript = '　ﾎｯﾄｺｰﾋｰ を １ 杯、ください。 ';
  assert.equal(speakingKey(transcript), 'ホットコーヒーを1杯ください');
  assert.equal(gradeSpeaking(coffee, transcript), true);
  assert.equal(gradeSpeaking(coffee, ' ｱｲｽｺｰﾋｰ を１杯ください！'), false);
  assert.notEqual(speakingKey(transcript), speakingKey('ホットコーヒーを１杯くださいません。'));
});

test('Рубрикатор отвергает готовую реплику в условии и пересекающиеся варианты', () => {
  assert.throws(() => verifySpeakingExercise({
    ...coffee, prompt: 'Повтори ﾎｯﾄｺｰﾋｰ を １ 杯、ください。',
  }), /Условие раскрывает готовую реплику/u);
  assert.throws(() => verifySpeakingExercise({ ...coffee, ja: coffee.answers[0] }), /самостоятельный устный ответ/u);
  assert.throws(() => verifySpeakingExercise({
    ...coffee, missed: ['別の飲み物にします。', 'ﾎｯﾄｺｰﾋｰを１杯ください'],
  }), /варианты и ошибки должны отличаться/u);
  assert.throws(() => verifySpeakingExercise({
    ...coffee, answers: [coffee.answers[0], coffee.answers[1], 'ホットコーヒーを！１杯ください。'],
  }), /варианты и ошибки должны отличаться/u);
  assert.throws(() => verifySpeakingExercise({
    ...coffee, answers: coffee.answers.slice(0, 2),
  }), /Нужны японские примеры/u);
});

test('Билет привязан к своей области и после использования недоступен', () => {
  const tickets = openSpeakingReviews({ now: () => 100 });
  const scope = 'profile-a:session-a:question-a';
  const acceptedId = tickets.issue(scope, true, 1460);
  const missedId = tickets.issue(scope, false, NaN);
  const reviewId = tickets.issue(scope, 'review', 1250);
  assert.equal(tickets.issue(scope, null), null);
  assert.deepEqual(tickets.get(reviewId, scope), { reviewOnly: true, speechDurationMs: 1250 });
  assert.notEqual(acceptedId, missedId);
  for (const otherScope of ['profile-b:session-a:question-a', 'profile-a:session-b:question-a', 'profile-a:session-a:question-b']) {
    assert.equal(tickets.get(acceptedId, otherScope), undefined);
    assert.equal(tickets.get(reviewId, otherScope), undefined);
  }
  assert.deepEqual(tickets.get(acceptedId, scope), { correct: true, speechDurationMs: 1460 });
  assert.deepEqual(tickets.get(missedId, scope), { correct: false });
  tickets.consume(reviewId);
  assert.equal(tickets.get(reviewId, scope), undefined);
  tickets.consume(acceptedId);
  assert.equal(tickets.get(acceptedId, scope), undefined);
  assert.deepEqual(tickets.get(missedId, scope), { correct: false });
  tickets.consume(acceptedId);
  tickets.consume(missedId);
  assert.equal(tickets.get(missedId, scope), undefined);
});

test('Срок действия билетов проверяется на точной временной границе', () => {
  let time = 10;
  const tickets = openSpeakingReviews({ now: () => time, lifetime: 20 });
  const id = tickets.issue('scope', true);
  time = 29;
  assert.deepEqual(tickets.get(id, 'scope'), { correct: true });
  time = 30;
  assert.equal(tickets.get(id, 'scope'), undefined);
  assert.equal(tickets.get(id, 'scope'), undefined);
});

test('При заполнении лимита вытесняется самый старый действующий билет', () => {
  let time = 0;
  const tickets = openSpeakingReviews({ now: () => time, lifetime: 200, capacity: 2 });
  const expiredId = tickets.issue('expired', false);
  time = 10;
  const oldest = tickets.issue('oldest', true);
  time = 201;
  const newer = tickets.issue('newer', false);
  assert.equal(tickets.get(expiredId, 'expired'), undefined);
  assert.deepEqual(tickets.get(oldest, 'oldest'), { correct: true });
  time = 202;
  const latest = tickets.issue('latest', true);
  assert.equal(tickets.get(oldest, 'oldest'), undefined);
  assert.deepEqual(tickets.get(newer, 'newer'), { correct: false });
  assert.deepEqual(tickets.get(latest, 'latest'), { correct: true });
});

test('Устный блок сохраняет факт сверки и длительность без текста, зачёта и повторной записи', () => {
  using db = new DatabaseSync(':memory:');
  migrateProgress(db);
  const block = { id: 'plain-speaking', version: 'v1' };
  const at = new Date('2026-01-02T03:04:05.000Z');
  const review = { requestId: randomUUID(), attemptRevision: 0, blockId: block.id, contentVersion: block.version,
    status: 'review', answer: 'voice:' + randomUUID(), voiceReview: true, speechDurationMs: 1250 };
  const store = openRecoveryPracticeProgress(db);
  for (const change of [{ answer: '日本語' }, { status: 'correct' }, { activeAnswerMs: 300 }, { speechDurationMs: -1 }]) {
    assert.equal(store.record({ ...review, ...change }, at), null);
  }
  assert.equal(store.exportHistory(), null);
  const receipt = store.record(review, at);
  assert.deepEqual(receipt, { status: 'review', createdAt: at.toISOString() });
  const peer = openRecoveryPracticeProgress(db);
  assert.deepEqual(peer.latest(block.id, block.version), receipt);
  assert.deepEqual(peer.replay(review), receipt);
  assert.deepEqual(peer.record(review, at), receipt);
  assert.equal(peer.record({ ...review, requestId: randomUUID() }, at), null);
  assert.equal(peer.passed(block), false);
  assert.deepEqual(peer.reviews(block.id, block.version), []);
  const row = db.prepare('SELECT review_answer, voice_review FROM recovery_practice_attempts').get();
  assert.equal(row.review_answer, null);
  assert.equal(row.voice_review, 1);
  assert.deepEqual(peer.exportHistory().attempts, [{
    sequence: 1, id: review.requestId, blockId: block.id, contentVersion: block.version, status: 'review',
    voiceReview: true, createdAt: at.toISOString(), speechDurationMs: 1250,
  }]);

  const resultForPlan = () => peer.latest(block.id, block.version, { includeVoiceReview: false });
  assert.equal(resultForPlan(), null);
  const correct = { ...review, requestId: randomUUID(), answer: 'voice:' + randomUUID(),
    attemptRevision: 1, status: 'correct', voiceReview: false };
  assert.equal(store.record(correct, at).status, 'correct');
  const later = { ...review, requestId: randomUUID(), attemptRevision: 2, answer: 'voice:' + randomUUID() };
  assert.equal(store.record(later, at).status, 'review');
  assert.equal(peer.latest(block.id, block.version).status, 'review');
  assert.equal(resultForPlan().status, 'correct');
  assert.equal(peer.passed(block), true);
  assert.equal(store.record({ ...correct, requestId: randomUUID(), attemptRevision: 3, status: 'incorrect' }, at).status, 'incorrect');
  assert.equal(resultForPlan().status, 'incorrect');
});
