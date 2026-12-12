import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { openCardCandidates } from '../lib/card-candidates.mjs';
import { openCardEditor } from '../lib/card-editor.mjs';
import { openCards } from '../lib/cards.mjs';
import { migrateProgress } from '../lib/schema.mjs';

const now = new Date('2026-12-31T23:30:00.000Z');
const course = {
  version: 'test-v1',
  lessons: [
    { id: 'one', title: 'Первый урок', examples: [{ ja: ' Ａ　です ', ru: 'Ответ ' }],
      points: [{ pattern: '例', explanation: 'Пример' }] },
    { id: 'two', title: 'Второй урок', examples: [{ ja: 'A です', ru: 'Ответ' }, { ja: '質問', ru: 'Вопрос' }],
      points: [{ pattern: '  ', explanation: 'Пропуск' }] },
  ],
};

function openTestQueue(database) {
  migrateProgress(database);
  const queue = openCardCandidates(database, course);
  const editor = openCardEditor(database);
  const cards = openCards(database, course);
  const insertAttempt = database.prepare(`INSERT INTO attempts
    (request_id, exercise_id, mode, correct, created_at, content_version, scope_id)
    VALUES (?, 'exercise', 'lesson', 1, ?, ?, ?)`);

  function offer(lesson, requestId, time = now) {
    database.exec('BEGIN IMMEDIATE');
    try {
      insertAttempt.run(requestId, time.toISOString(), course.version, lesson);
      queue.offer(lesson, requestId, time);
      database.exec('COMMIT');
    } finally {
      if (database.isTransaction) database.exec('ROLLBACK');
    }
  }

  const create = (requestId, prompt, answer, time = now) =>
    editor.mutate('create', { requestId, prompt, answer }, time).card;

  return { queue, cards, editor, offer, create };
}

test('кандидаты дедуплицируются по нормализованной паре и хранят первый урок и исходный текст', () => {
  using database = new DatabaseSync(':memory:');
  const { queue, offer } = openTestQueue(database);
  assert.equal(queue.exportCandidates(), undefined);
  offer('one', 'attempt-one');
  offer('two', 'attempt-two');
  const page = queue.list({ limit: 1 }, now);
  const tail = queue.list({ offset: 1, limit: 2 }, now);
  assert.equal(page.hasMore, true);
  assert.equal(tail.hasMore, false);
  assert.equal(new Set([...page.candidates, ...tail.candidates].map(card => card.id)).size, 3);

  const stored = queue.exportCandidates().candidates.find(candidate => candidate.answer.trim() === 'Ответ');
  assert.match(stored.id, /^candidate-[0-9a-f]{64}$/u);
  assert.equal(stored.prompt, ' Ａ　です ');
  assert.equal(stored.lessonId, 'one');
  assert.equal(stored.introducedByAttempt, 'attempt-one');
  assert.equal(stored.sourceVersion, course.version);
  assert.match(stored.sourceLabel, /Первый урок/u);
  const dismiss = { requestId: 'dismiss', candidateId: stored.id };
  const receipt = { candidateId: stored.id, status: 'dismissed', cardId: null };
  assert.deepEqual(queue.mutate('dismiss', dismiss, now), receipt);
  offer('two', 'attempt-again');
  assert.deepEqual(queue.mutate('dismiss', dismiss, now), receipt);
  assert.equal(queue.list({}, now).candidates.some(card => card.id === stored.id), false);
});

test('принятие сверяет пары даже на паузе и атомарно сохраняет карточку, решение и квитанцию', () => {
  using database = new DatabaseSync(':memory:');
  const { queue, offer, create, editor, cards } = openTestQueue(database);
  offer('one', 'attempt-one');
  const duplicate = create('duplicate', 'A  です', 'Ответ');
  editor.mutate('pause', {
    requestId: 'pause', cardId: duplicate.id, revision: duplicate.revision, contentVersion: duplicate.contentVersion,
  }, now);
  const candidates = queue.list({}, now).candidates;
  const example = candidates.find(row => row.prompt.includes('です'));
  const rule = candidates.find(row => row.prompt === '例');
  assert.deepEqual(queue.mutate('approve', { requestId: 'duplicate-approval', candidateId: example.id }, now),
    { error: 'duplicate' });
  assert.deepEqual(queue.mutate('approve', { requestId: 'pause', candidateId: rule.id }, now), { error: 'changed' });

  database.exec(`
    CREATE TRIGGER reject_approval_receipt BEFORE INSERT ON card_mutation_requests
    WHEN NEW.request_id = 'approval'
    BEGIN SELECT RAISE(ABORT, 'synthetic receipt error'); END;
  `);
  const request = { requestId: 'approval', candidateId: rule.id };
  assert.throws(() => queue.mutate('approve', request, now), /synthetic receipt error/u);
  assert.equal(database.isTransaction, false);
  assert.equal(cards.exportMemory().cards.length, 1);
  assert.ok(queue.list({}, now).candidates.some(row => row.id === rule.id));
  assert.equal(queue.list({}, now).workload.activatedToday, 0);

  database.exec('DROP TRIGGER reject_approval_receipt');
  const approved = queue.mutate('approve', request, now);
  assert.equal(approved.status, 'approved');
  assert.equal(approved.cardId, rule.id.replace(/^candidate-/u, 'approved-'));
  const detail = editor.detail(approved.cardId);
  assert.equal(detail.card.contentVersion, course.version);
  assert.equal(detail.card.linkedLessonId, 'one');
  assert.equal(detail.card.sourceLabel, rule.sourceLabel);
  assert.equal(detail.versions.length, 1);
  assert.deepEqual(queue.mutate('approve', request, now), approved);
  assert.deepEqual(queue.mutate('approve', { ...request, requestId: 'other-tab' }, now), { error: 'changed' });
  assert.deepEqual(queue.mutate('approve', { ...request, candidateId: example.id }, now), { error: 'changed' });
  cards.review({ requestId: 'review', cardId: approved.cardId, rating: 'good', revision: 0,
    contentVersion: course.version }, now);
  assert.deepEqual(queue.mutate('set-limit', { requestId: 'review', dailyLimit: 50 }, now), { error: 'changed' });
  assert.deepEqual(database.prepare('PRAGMA foreign_key_check').all(), []);
});

test('нагрузка учитывает границы дня UTC, просрочку и паузу в семидневном прогнозе', () => {
  using database = new DatabaseSync(':memory:');
  const { queue, offer, create, editor } = openTestQueue(database);
  offer('one', 'attempt-one');
  offer('two', 'attempt-two');
  create('overdue', '一昨日', 'Позавчера', new Date('2026-12-29T23:00:00.000Z'));
  create('last-minute', '最後', 'Последняя минута', new Date('2026-12-31T23:59:59.999Z'));
  create('midnight', '零時', 'Полночь', new Date('2027-01-01T00:00:00.000Z'));
  create('end-of-forecast', '一月六日', 'Шестое января', new Date('2027-01-06T23:59:59.999Z'));
  create('outside-forecast', '一月七日', 'Седьмое января', new Date('2027-01-07T00:00:00.000Z'));
  const paused = create('paused', '休み', 'Пауза');
  editor.mutate('pause', {
    requestId: 'pause', cardId: paused.id, revision: paused.revision, contentVersion: paused.contentVersion,
  }, now);

  assert.deepEqual(queue.mutate('set-limit', { requestId: 'limit', dailyLimit: 3 }, now), { dailyLimit: 3 });
  const initial = queue.list({}, now);
  assert.deepEqual(initial.workload, {
    dailyLimit: 3, dueToday: 2, activatedToday: 0, remaining: 1,
    forecast: [
      { date: '2026-12-31', due: 2 }, { date: '2027-01-01', due: 1 }, { date: '2027-01-02', due: 0 },
      { date: '2027-01-03', due: 0 }, { date: '2027-01-04', due: 0 }, { date: '2027-01-05', due: 0 },
      { date: '2027-01-06', due: 1 },
    ],
  });
  assert.equal(queue.mutate('approve', { requestId: 'first', candidateId: initial.candidates[0].id }, now).status,
    'approved');
  const second = { requestId: 'second', candidateId: initial.candidates[1].id };
  assert.deepEqual(queue.mutate('approve', second, now), { error: 'limit' });
  assert.equal(queue.list({}, now).workload.activatedToday, 1);

  const tomorrow = new Date('2027-01-01T00:00:00.000Z');
  const afterMidnight = queue.list({}, tomorrow).workload;
  assert.equal(afterMidnight.activatedToday, 0);
  assert.equal(afterMidnight.dueToday, 4);
  assert.deepEqual(afterMidnight.forecast.at(-1), { date: '2027-01-07', due: 1 });
  assert.deepEqual(queue.mutate('approve', second, tomorrow), { error: 'limit' });
  queue.mutate('set-limit', { requestId: 'higher-limit', dailyLimit: 5 }, tomorrow);
  assert.equal(queue.mutate('approve', second, tomorrow).status, 'approved');
});

test('кандидаты чтения ждут подтверждения и действующего разбора, принятые карточки сохраняются', () => {
  using database = new DatabaseSync(':memory:');
  const { queue, cards, editor, offer } = openTestQueue(database);
  offer('one', 'lesson-attempt');
  const readingOffer = (requestId, prompt, answer) => ({
    prompt, answer, sourceLabel: 'Разбор чтения · Образец.docx', offeredAt: now.toISOString(),
    reading: { requestId, exerciseId: 'reading-exercise', version: 'reading-v1',
      source: { id: 'word-source', reviewRevision: 1 } },
  });
  const first = readingOffer('reading-attempt', '駅の近くです。', 'Это рядом со станцией.');
  const repeat = readingOffer('reading-repeat', first.prompt, first.answer);
  const other = readingOffer('reading-other', '公園の近くです。', 'Это рядом с парком.');
  const duplicate = readingOffer('reading-duplicate', 'A です', 'Ответ');
  const offers = [first, repeat, other, duplicate];
  const candidates = queue.list({}, now, offers).candidates.filter(card => card.reading);
  assert.equal(candidates.length, 2);
  const accepted = candidates.find(card => card.prompt === first.prompt);
  const pending = candidates.find(card => card.prompt === other.prompt);
  assert.deepEqual(accepted.reading, first.reading);
  assert.equal(accepted.lessonId, null);
  assert.equal(cards.exportMemory().cards.length, 0);

  const approve = { requestId: 'approve', candidateId: accepted.id };
  queue.mutate('set-limit', { requestId: 'limit-zero', dailyLimit: 0 }, now);
  assert.deepEqual(queue.mutate('approve', approve, now, offers), { error: 'limit' });
  queue.mutate('set-limit', { requestId: 'limit-one', dailyLimit: 1 }, now);
  const receipt = queue.mutate('approve', approve, now, offers);
  assert.equal(receipt.status, 'approved');
  assert.equal(queue.list({}, now, offers).workload.dueToday, 1);
  const detail = editor.detail(receipt.cardId);
  assert.equal(detail.card.linkedLessonId, null);
  assert.equal(detail.card.sourceLabel, first.sourceLabel);
  assert.equal(detail.card.prompt, first.prompt);

  assert.deepEqual(queue.list({}, now).candidates.filter(card => card.reading), []);
  const secondApproval = { requestId: 'unavailable-approval', candidateId: pending.id };
  assert.deepEqual(queue.mutate('approve', secondApproval, now), { error: 'source' });
  assert.deepEqual(queue.mutate('approve', approve, now), receipt);
  assert.equal(cards.exportMemory().cards.length, 1);
  assert.equal(queue.list({}, now).workload.dueToday, 1);
  const exported = queue.exportCandidates().candidates.find(card => card.id === accepted.id);
  assert.equal(exported.decision, 'approved');
  assert.deepEqual(exported.reading, first.reading);
  assert.equal(queue.mutate('dismiss', { ...secondApproval, requestId: 'dismiss' }, now).status, 'dismissed');
  assert.deepEqual(queue.list({}, now, offers).candidates.filter(card => card.reading), []);
});
