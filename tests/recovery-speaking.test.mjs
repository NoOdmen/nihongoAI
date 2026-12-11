import assert from 'node:assert/strict';
import test from 'node:test';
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
  assert.equal(gradeSpeaking({ ...coffee, spoken: false }, coffee.answers[0]), null);
  for (const invalid of ['', ' \u3000', 'coffee', 'コーヒー\u0000', 'コーヒー\ud800', 'あ'.repeat(241), undefined]) {
    assert.equal(gradeSpeaking(coffee, invalid), null);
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
  assert.notEqual(acceptedId, missedId);
  for (const otherScope of ['profile-b:session-a:question-a', 'profile-a:session-b:question-a', 'profile-a:session-a:question-b']) {
    assert.equal(tickets.get(acceptedId, otherScope), undefined);
  }
  assert.deepEqual(tickets.get(acceptedId, scope), { correct: true, speechDurationMs: 1460 });
  assert.deepEqual(tickets.get(missedId, scope), { correct: false });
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
