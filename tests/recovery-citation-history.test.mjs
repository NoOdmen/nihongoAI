import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { loadCourse } from '../lib/course.mjs';
import { assessmentContentHash, verifyCourseAssessment } from '../lib/course-assessment.mjs';
import { loadCourseCoverage } from '../lib/course-coverage.mjs';
import { loadRecoveryEditions } from '../lib/recovery-editions.mjs';
import { applyRecoveryAction, recoveryView } from '../lib/recovery-flow.mjs';
import { createRecoverySourceLookup } from '../lib/recovery-prompt-history.mjs';
import { loadRecoveryTransfers } from '../lib/recovery-transfer.mjs';
import { findSourceFragment, loadSourceRegistry } from '../lib/source-registry.mjs';

const root = resolve(import.meta.dirname, '..');
const knowledge = join(root, 'knowledge');
const registry = loadSourceRegistry(join(knowledge, 'sources.json'));
const course = loadCourse(join(root, 'public', 'course.json'));
const coverage = loadCourseCoverage(join(knowledge, 'coverage.json'), course, verifyCourseAssessment(course, registry));
const { current, editions, practice } = loadRecoveryEditions(knowledge, coverage, registry);
const edition44 = editions.get('recovery-v44');
const transfers = loadRecoveryTransfers(knowledge, registry, current, practice);
const oldTransfers = loadRecoveryTransfers(knowledge, registry, edition44, practice);
const lookup = createRecoverySourceLookup({ directory: root, registry, editions, transfers });
const versioned = (entry, bank = edition44) => ({ ...entry.source, bankVersion: bank.version });
const compareId = ([a], [b]) => a.localeCompare(b, 'en');

test('Все 159 архивных формулировок и SHA совпадают с 1eb9c04', () => {
  const sources = [...edition44.questions.values()].filter(item => item.prompt !== current.questions.get(item.id)?.prompt);
  const oldChecks = [...oldTransfers.byExercise.values()].filter(({ exercise }) =>
    exercise.prompt !== transfers.byExercise.get(exercise.id)?.exercise.prompt);
  assert.equal(sources.length, 139);
  assert.equal(oldChecks.length, 20);

  const prompts = [];
  const releases = new Map();
  for (const item of [...sources, ...oldChecks]) {
    const reference = versioned(item);
    const resolved = lookup(reference);
    assert.ok(resolved, reference.fragmentId);
    const { sourceId, version, locator, editionSha256, fragmentId, fragmentSha256, position } = resolved;
    const live = lookup(versioned(item, current));
    assert.notEqual(editionSha256, live.editionSha256, fragmentId);
    assert.notEqual(fragmentSha256, live.fragmentSha256, fragmentId);
    assert.deepEqual(Object.keys(resolved).sort(), [
      'bankVersion', 'chapterId', 'editionSha256', 'fragmentId', 'fragmentSha256',
      'locator', 'position', 'sourceId', 'title', 'version',
    ]);
    if (!releases.has(sourceId)) releases.set(sourceId, [sourceId, version, locator, editionSha256, []]);
    const release = releases.get(sourceId);
    assert.equal(release[3], editionSha256);
    release[4].push([fragmentId, position.pointer, fragmentSha256]);
    prompts.push([fragmentId, item.exercise?.prompt ?? item.prompt]);
  }
  assert.equal(releases.size, 58);
  const manifest = [...releases.values()].map(([source, version, locator, sha, fragments]) =>
    [source, version, locator, sha, fragments.sort(compareId)]).sort(compareId);
  assert.equal(assessmentContentHash(manifest), 'bba411858cf77dfd463962991d64d802ff43060157b00e4a7e09bdc046a38f38');
  assert.equal(assessmentContentHash(prompts.sort(compareId)), 'fa20f21017b4fa794f72fc7cab2a3d97dd7964e4afac6376fc324152fa964fd3');
});

test('Ссылка связывает редакцию, фрагмент, позицию и допуск текущего реестра', () => {
  const item = edition44.questions.get('recovery-n4-minna-16-writing-01');
  const sameCatalog = edition44.questions.get('recovery-n4-minna-16-writing-02');
  const reference = versioned(item);
  assert.ok(lookup(reference));
  assert.equal(lookup(versioned(sameCatalog)).fragmentSha256, lookup(versioned(sameCatalog, current)).fragmentSha256);
  assert.notEqual(lookup(versioned(sameCatalog)).editionSha256, lookup(versioned(sameCatalog, current)).editionSha256);
  for (const overrides of [
    { bankVersion: 'recovery-v31' },
    { bankVersion: 'recovery-v044' }, { bankVersion: 'recovery-v999' },
    { version: 'recovery-n4-minna-16-writing-v2' },
    { sourceId: 'nihongoai-recovery-n4-minna-17-writing' },
    { chapterId: 'n5' }, { fragmentId: sameCatalog.id },
    { position: sameCatalog.source.position },
    { position: { kind: 'json-pointer', pointer: '/questions/00' } },
    { position: { kind: 'page', pointer: reference.position.pointer } },
  ]) assert.equal(lookup({ ...reference, ...overrides }), null, JSON.stringify(overrides));
  assert.equal(lookup({ bankVersion: edition44.version, fragmentId: 'absent-id' }), null);

  const { source, edition, chapter, fragment } = findSourceFragment(registry, reference);
  for (const [rights, chapterStatus, fragmentStatus] of [
    [{ status: 'denied', study: false, assessment: false, redistribution: false }, chapter.status, fragment.status],
    [{ ...edition.rights, assessment: false }, chapter.status, fragment.status],
    [{ ...edition.rights, redistribution: false }, chapter.status, fragment.status],
    [edition.rights, 'quarantined', fragment.status],
    [edition.rights, chapter.status, 'unverified'],
  ]) {
    const restricted = { formatVersion: 1, sources: [{ ...source, editions: [{
      ...edition, rights, chapters: [{ ...chapter, status: chapterStatus, fragments: [{ ...fragment, status: fragmentStatus }] }],
    }] }] };
    const restrictedLookup = createRecoverySourceLookup({ directory: root, registry: restricted, editions, transfers });
    assert.equal(restrictedLookup(reference), null);
  }

  const item46 = current.questions.get('recovery-n4-minna-46-writing-01');
  const currentReference = versioned(item46, current);
  const real = findSourceFragment(registry, currentReference);
  assert.equal(lookup(currentReference).editionSha256, real.edition.sha256);
  assert.equal(lookup(currentReference).fragmentSha256, real.fragment.sha256);
  assert.equal(lookup(versioned(item46)), null);
});

test('Доступные переносы совпадают с загрузчиком прежних редакций', () => {
  for (let revision = 32; revision <= 45; revision++) {
    const bank = editions.get('recovery-v' + revision);
    const expected = loadRecoveryTransfers(knowledge, registry, bank, practice);
    for (const check of transfers.byExercise.values()) {
      assert.equal(Boolean(lookup(versioned(check, bank))), expected.byExercise.has(check.exercise.id),
        bank.version + '/' + check.exercise.id);
    }
  }
  const transfer16 = oldTransfers.byExercise.get('recovery-transfer-n4-minna-16');
  assert.ok(lookup(versioned(transfer16, editions.get('recovery-v32'))));
  assert.equal(lookup(versioned(transfer16, editions.get('recovery-v31'))), null);
  const transfer46 = transfers.byExercise.get('recovery-transfer-n4-minna-46');
  assert.ok(lookup(versioned(transfer46, current)));
  assert.equal(lookup(versioned(transfer46)), null);
});

test('Изменение соседнего фрагмента исключает неподтверждённый архив выпуска', t => {
  const item = edition44.questions.get('recovery-n4-minna-16-writing-01');
  const reference = versioned(item);
  const { source, edition } = findSourceFragment(registry, reference);
  const dir = mkdtempSync(join(tmpdir(), 'nihongo-citation-history-'));
  const catalogDir = join(dir, 'knowledge');
  mkdirSync(catalogDir);
  const file = join(dir, edition.locator);
  t.after(() => {
    unlinkSync(file);
    rmdirSync(catalogDir);
    rmdirSync(dir);
  });
  const catalog = JSON.parse(readFileSync(join(root, edition.locator), 'utf8'));
  catalog.questions[1].explanation = 'Синтетическое изменение соседнего фрагмента';
  writeFileSync(file, JSON.stringify(catalog));
  const pending = { formatVersion: 1, sources: [{
    ...source, editions: [{ ...edition, sha256: assessmentContentHash(catalog) }],
  }] };
  const alteredLookup = createRecoverySourceLookup({ directory: dir, registry: pending, editions, transfers });
  assert.equal(alteredLookup(reference), null);
});

test('Архивная метка появляется в разборе из фактически выданной редакции', () => {
  const skill = 'writing';
  const now = new Date('2026-01-01T12:00:00Z');
  const started = applyRecoveryAction(edition44, null, {
    skillId: skill, action: 'start', topicId: 'n4-goals-and-efforts', level: 'N4',
  }, now).state;
  const question = edition44.questions.get(started.exerciseId);
  const open = state => recoveryView(edition44, state, skill, 'N4', now, [], lookup);
  assert.equal(open(started).question.prompt, question.prompt);
  assert.equal(open(started).feedback, undefined);
  const answered = applyRecoveryAction(edition44, started, {
    skillId: skill, action: 'answer', exerciseId: question.id, answer: question.answers[0],
  }, now).state;
  assert.equal(open(answered).feedback.status, 'correct');
  assert.deepEqual(open(answered).feedback.source, lookup(versioned(question)));
  assert.equal(answered.feedback.source.bankVersion, undefined);
  const corrupted = { ...answered, feedback: { ...answered.feedback, source: {
    ...answered.feedback.source, position: { kind: 'json-pointer', pointer: '/questions/99' },
  } } };
  assert.equal(open(corrupted).feedback.source, undefined);
});
