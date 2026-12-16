import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { assessmentContentHash } from '../lib/course-assessment.mjs';
import { loadLearningContent } from '../lib/learning-content.mjs';
import { applyRecoveryAction, recoveryGuidedKanaRevealId, recoveryProbeEligibility, recoveryView } from '../lib/recovery-flow.mjs';
import { extendKanaIndependentBank, recoveryKanaIndependentFile } from '../lib/recovery-kana-independent.mjs';
import { gradeRecoveryPractice } from '../lib/recovery-practice.mjs';
import { openRecoveryProgress } from '../lib/recovery-progress.mjs';
import { migrateProgress } from '../lib/schema.mjs';

const root = resolve(import.meta.dirname, '..');
const { recoveryBank, recoveryEditions, recoveryPractice, sourceRegistry } = loadLearningContent(root);
const v26 = recoveryEditions.get('recovery-v26');
const v27 = recoveryEditions.get('recovery-v27');
const skillId = 'kana';
const topicId = 'n5-kana-and-input';
const level = 'N5';
const read = recoveryBank.questions.get('recovery-n5-kana-confusable-read-ne');
const type = recoveryBank.questions.get(read.pairedProbeId);
const pair = new Set(read.relatedProbeIds);
const probes = [...recoveryBank.questions.values()].filter(question => pair.has(question.id));
const find = (role, stage) => probes.find(question => question.roleId === role.id && question.kanaStage === stage);
const repair = find(read, 'repair');
const typeRepair = find(type, 'repair');
const readTransfer = find(read, 'transfer72h');
const typeTransfer = find(type, 'transfer72h');
const reduced = (bank, ids) => ({ ...bank, questions: new Map([...bank.questions].filter(([id]) => ids.has(id))) });
const bank = reduced(recoveryBank, pair);
const start = { skillId, level, topicId, action: 'start' };
const advance = { skillId, action: 'advance' };
const hours = 60 * 60 * 1000;
const t = new Date('2026-12-10T12:00:00.000Z');
const later = (hoursLater, ms = 0) => new Date(t.getTime() + hoursLater * hours + ms);
const eligible = (question, evidence = [], reveals = [], now = t) => recoveryProbeEligibility(question, evidence, reveals, now);
const attempts = (question, status, at = t, bankVersion = 'recovery-v28') => ({
  exerciseId: question.id, topicId, level, status, practice: false, bankVersion, at: at.toISOString(),
});
const waiting = date => ({ eligible: false, availableAt: date.toISOString() });
const denied = { eligible: false };
const admitted = { eligible: true };

test('Новый банк добавляет по две отдельные пробы к каждой роли и сохраняет старые публичные ID', () => {
  const originals = [...recoveryBank.questions.values()].filter(question => question.roleId === question.id);
  const newProbes = [...recoveryBank.questions.values()].filter(question => question.kanaStage);
  assert.equal(originals.length, 16);
  assert.equal(newProbes.length, 32);
  for (const original of originals) {
    assert.equal(v27.questions.get(original.id).publicId, original.publicId);
    assert.equal(v27.questions.get(original.id).roleId, undefined);
    assert.equal(v26.questions.get(original.id).roleId, undefined);
    assert.equal(new Set(original.relatedProbeIds).size, 6);
    const additional = newProbes.filter(question => question.roleId === original.id);
    assert.deepEqual(additional.map(question => question.kanaStage), ['repair', 'transfer72h']);
    for (const question of additional) {
      assert.match(question.id, /^ki-[0-9a-f]{12}$/u);
      assert.equal(question.publicId, question.id);
      assert.equal(question.pairedProbeId, original.pairedProbeId);
      assert.equal(question.repairProbeId, additional[0].id);
      assert.deepEqual(question.answers, original.answers);
      assert.ok(question.independentOnly);
      assert.ok(recoveryBank.protectedRevealIds.has(question.id));
      assert.ok(!recoveryPractice.blocks.has(question.id));
      assert.ok(!v26.questions.has(question.id) && !v27.questions.has(question.id));
    }
  }
  const katakana = newProbes.find(question => question.kanaStage === 'transfer72h' && question.answers[0] === 'ン');
  assert.equal(gradeRecoveryPractice(katakana, 'ﾝ'), 'correct');
  assert.equal(gradeRecoveryPractice(katakana, 'ん'), 'incorrect');
});

test('Загрузчик отклоняет незарегистрированную правку и зарегистрированную подмену ответа', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nihongo-kana-bank-'));
  try {
    const raw = JSON.parse(await readFile(join(root, 'knowledge', recoveryKanaIndependentFile), 'utf8'));
    raw.sets.repair[0].answers = ['re'];
    await writeFile(join(directory, recoveryKanaIndependentFile), JSON.stringify(raw));
    assert.throws(() => extendKanaIndependentBank(directory, sourceRegistry, v27), /Не совпадает зарегистрированный выпуск/u);
    const approved = structuredClone(sourceRegistry);
    const { editions: [edition] } = approved.sources.find(source => source.id === 'nihongoai-recovery-kana-independent');
    edition.sha256 = assessmentContentHash(raw);
    edition.chapters[0].fragments[0].sha256 = edition.sha256;
    assert.throws(() => extendKanaIndependentBank(directory, approved, v27), /меняет исходный знак/u);
    edition.rights.redistribution = false;
    assert.throws(() => extendKanaIndependentBank(directory, approved, v27), /отсутствует допуск/u);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('У каждого действия свои основания и срок, а раскрытие любой связанной пробы продлевает паузу', () => {
  assert.deepEqual(eligible(read), admitted);
  assert.deepEqual(eligible(repair), denied);
  assert.deepEqual(eligible(readTransfer), denied);
  const mistake = attempts(read, 'incorrect', later(-24));
  assert.deepEqual(eligible(repair, [mistake]), denied);
  assert.deepEqual(eligible(read, [mistake]), denied);
  assert.deepEqual(eligible(type, [mistake]), admitted);
  const rightTyping = attempts(type, 'correct');
  const onlyInitial = [mistake, rightTyping];
  assert.deepEqual(eligible(repair, onlyInitial, [], later(24, -1)), waiting(later(24)));
  assert.deepEqual(eligible(repair, onlyInitial, [], later(24)), admitted);
  assert.deepEqual(eligible(typeRepair, onlyInitial), denied);
  assert.deepEqual(eligible(readTransfer, onlyInitial), denied);
  assert.deepEqual(eligible(typeTransfer, onlyInitial), waiting(later(72)));
  const latestRepair = attempts(repair, 'correct', later(24));
  const earned = [...onlyInitial, latestRepair];
  assert.deepEqual(eligible(repair, earned, [], later(24)), denied);
  assert.deepEqual(eligible(readTransfer, earned, [], later(24)), waiting(later(96)));
  assert.deepEqual(eligible(typeTransfer, earned, [], later(72, -1)), waiting(later(72)));
  assert.deepEqual(eligible(typeTransfer, earned, [], later(72)), admitted);
  const anotherDay = [{ exerciseId: typeTransfer.id, at: later(90).toISOString() }];
  assert.deepEqual(eligible(readTransfer, earned, anotherDay, later(96)), waiting(later(114)));
  assert.deepEqual(eligible(readTransfer, earned, anotherDay, later(114)), admitted);
  const olderClue = { exerciseId: read.earlierRevealIds[0], at: later(71).toISOString() };
  const guided = { exerciseId: recoveryGuidedKanaRevealId, at: later(74).toISOString() };
  assert.deepEqual(eligible(typeTransfer, earned, [olderClue, guided], later(80)), waiting(later(98)));
  const noCredit = attempts(repair, 'incorrect', later(24));
  assert.deepEqual(eligible(readTransfer, [...onlyInitial, noCredit], [], later(100)), denied);
  const assisted = { ...latestRepair, practice: true };
  assert.deepEqual(eligible(readTransfer, [...onlyInitial, assisted], [], later(100)), denied);
});

test('Правильный ответ v27 после показа v26 учитывается при доказанной паузе от обеих ролей', () => {
  const successful = [
    attempts(read, 'correct', later(-96), v27.version),
    attempts(type, 'correct', later(-72), v27.version),
  ];
  const early = { exerciseId: read.id, bankVersion: v26.version, at: later(-120).toISOString() };
  assert.deepEqual(eligible(readTransfer, successful, [early]), admitted);
  assert.deepEqual(eligible(repair, successful, [early]), denied);
  const late = { exerciseId: read.id, bankVersion: v26.version, at: later(-120, 1).toISOString() };
  assert.deepEqual(eligible(readTransfer, successful, [late]), denied);
  assert.deepEqual(eligible(repair, successful, [late]), admitted);
  const otherRole = { exerciseId: type.id, bankVersion: v26.version, at: late.at };
  assert.deepEqual(eligible(readTransfer, successful, [otherRole]), denied);
  assert.deepEqual(eligible(typeTransfer, successful, [otherRole]), admitted);
});

test('SQLite сохраняет давний показ v26, возобновляет старый шаг и выдаёт новые пробы по прежнему журналу', () => {
  using database = new DatabaseSync(':memory:');
  migrateProgress(database);
  const original = reduced(v26, new Set([read.id]));
  const store = openRecoveryProgress(database);
  const save = (edition, revision, update, now) => store.record(skillId, edition, {
    requestId: randomUUID(), expectedRevision: revision, signature: 'kana-test',
  }, update, now).state;
  const old = later(-24 * 50);
  const oldState = save(v26.version, 0,
    (prior, now) => applyRecoveryAction(original, prior, start, now), old);
  const reopened = openRecoveryProgress(database);
  const legacy = reopened.recentProbeReveals(skillId, t);
  assert.deepEqual(legacy.map(item => ({ ...item })),
    [{ exerciseId: read.id, bankVersion: v26.version, at: old.toISOString() }]);
  const question = recoveryView(original, oldState, skillId, undefined, t, legacy).question;
  assert.equal(question.id, read.publicId);
  assert.equal(question.ja, 'こ【ね】こ');
  assert.deepEqual(eligible(read, [], legacy), denied);
  assert.deepEqual(eligible(repair, [], legacy), denied);
  const submission = { skillId, action: 'answer', exerciseId: read.id, answer: 'ne' };
  let state = save(v26.version, 1, (prior, now) => applyRecoveryAction(original, prior, submission, now, undefined, undefined, legacy), old);
  assert.equal(state.evidence[0].bankVersion, v26.version);
  state = save(v26.version, 2, (prior, now) => applyRecoveryAction(original, prior, advance, now), old);
  assert.equal(state.result.bankVersion, v26.version);
  assert.equal(state.result.attempts[0].exerciseId, read.id);
  assert.deepEqual(probes.filter(item => eligible(item, state.evidence, legacy).eligible), [type]);

  const oldComplete = state;
  const step = (input, when) => {
    state = save(bank.version, state.bankVersion === bank.version ? state.revision : 0, (prior, now) =>
      applyRecoveryAction(bank, prior ?? oldComplete, input, now, undefined, undefined,
        reopened.recentProbeReveals(skillId, now)), when);
    return state;
  };
  step(start, t);
  assert.equal(state.exerciseId, type.id);
  step({ skillId, action: 'answer', exerciseId: type.id, answer: 'ね' }, t);
  step(advance, t);
  assert.deepEqual(probes.filter(item => eligible(item, state.evidence, legacy).eligible), []);
  assert.equal(state.result.bankVersion, 'recovery-v47');
  assert.equal(state.result.attempts[0].bankVersion, 'recovery-v47');
  step(start, later(24));
  assert.equal(state.exerciseId, repair.id);
  const publicQuestion = recoveryView(bank, state, skillId, undefined, later(24)).question;
  assert.ok(publicQuestion);
  assert.equal(publicQuestion.id, repair.id);
  for (const key of ['roleId', 'kanaStage', 'pairedProbeId', 'answers']) assert.ok(!Object.hasOwn(publicQuestion, key));
  step({ skillId, action: 'answer', exerciseId: repair.id, answer: 'ne' }, later(24));
  step(advance, later(24));
  assert.deepEqual(eligible(typeTransfer, state.evidence, legacy, later(24)), waiting(later(72)));
  assert.deepEqual(eligible(readTransfer, state.evidence, legacy, later(24)), waiting(later(96)));
  assert.deepEqual(reopened.exportHistory().sessions.map(({ bankVersion, version }) => [bankVersion, version]),
    [[v26.version, v26.version], [bank.version, bank.version], [bank.version, bank.version]]);
});

test('Пропуск после раскрытия ID v26 сохраняет основание для новой пробы без зачёта старой', () => {
  using database = new DatabaseSync(':memory:');
  migrateProgress(database);
  const store = openRecoveryProgress(database);
  const original = reduced(v26, new Set([read.id]));
  const old = later(-24 * 50);
  const skippedAt = new Date(old.getTime() + hours);
  const save = (revision, input, at) => store.record(skillId, v26.version, {
    requestId: randomUUID(), expectedRevision: revision, signature: 'kana-test',
  }, (prior, now) => applyRecoveryAction(original, prior, input, now), at).state;
  assert.equal(save(0, start, old).exerciseId, read.id);
  const skipped = save(1, { skillId, exerciseId: read.id, action: 'skip' }, skippedAt);
  assert.deepEqual(skipped.evidence, []);
  const reveals = store.recentProbeReveals(skillId, t);
  assert.deepEqual(reveals.map(item => ({ ...item })),
    [{ exerciseId: read.id, bankVersion: v26.version, at: skippedAt.toISOString() }]);
  assert.deepEqual(eligible(read, skipped.evidence, reveals), denied);
  assert.deepEqual(eligible(repair, skipped.evidence, reveals), denied);
  assert.deepEqual(eligible(type, skipped.evidence, reveals), admitted);
  assert.deepEqual(eligible(repair, [attempts(type, 'correct', later(-24))], reveals), admitted);
});

test('Пропуски не дают зачёта, а новые этапы не попадают в общую диагностику', () => {
  let state = applyRecoveryAction(bank, null, start, t).state;
  state = applyRecoveryAction(bank, state, { skillId, action: 'skip', exerciseId: read.id }, t).state;
  assert.deepEqual(state.evidence, []);
  assert.deepEqual(eligible(repair, state.attempts), denied);
  assert.deepEqual(eligible(read, state.attempts), admitted);
  const original = attempts(read, 'correct', later(-96), v27.version);
  const other = attempts(type, 'correct', later(-72), v27.version);
  const intro = { bankVersion: bank.version, skillId, evidence: [original, other], seenIds: [read.id, type.id],
    step: 'complete', attempts: [], result: { highestSupportedLevel: null }, revision: 1 };
  const general = { action: 'start', level, skillId };
  assert.equal(applyRecoveryAction(bank, intro, general, t), null);
  assert.equal(applyRecoveryAction(bank, intro, start, t).state.exerciseId, readTransfer.id);
  const ordinaryId = 'recovery-recheck-n5-basic-kana-mountain';
  const ordinary = recoveryBank.questions.get(ordinaryId);
  const mixed = reduced(recoveryBank, new Set([...pair, ordinaryId]));
  const opened = applyRecoveryAction(mixed, intro, general, t).state;
  assert.equal(opened.exerciseId, ordinaryId);
  const feedback = applyRecoveryAction(mixed, opened, {
    skillId, action: 'answer', exerciseId: ordinaryId, answer: ordinary.answers[0],
  }, t).state;
  assert.equal(applyRecoveryAction(mixed, feedback, advance, t).state.step, 'complete');
});
