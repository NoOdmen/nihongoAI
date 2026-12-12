import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { loadLearningContent } from '../lib/learning-content.mjs';
import { buildGoalSourceReport, formatGoalSourceReport } from '../scripts/goal-source-report.mjs';

const root = resolve(import.meta.dirname, '..');
const content = loadLearningContent(root);
const report = buildGoalSourceReport({ root, content });
const goal = (id, current = report) => current.goals.find(item => item.id === id);
const skill = (topic, id) => topic.skills.find(item => item.id === id);

test('выделяет два сквозных пилота, просьбы и планы N4 сохраняют собственные пробы и перенос', () => {
  assert.deepEqual(report.goals.filter(item => item.scope === 'pilot').map(item => item.id),
    ['meeting-plans', 'n4-plain-forms-and-plans']);
  const meeting = goal('meeting-plans');
  assert.equal(meeting.level, 'N5');
  const lessonTransfer = meeting.transfer.filter(item => item.route !== 'sensei');
  assert.deepEqual(lessonTransfer.map(({ id, route }) => [id, route]),
    [['meeting-route-delayed', 'guided'], ['transfer-meeting-exhibition', 'ordinary']]);
  assert.ok(lessonTransfer.every(item => item.delayHours === 72 && item.provenance === 'registered'));
  assert.deepEqual(lessonTransfer.map(({ skill, format }) => [skill, format]),
    [['writing', 'open-input'], ['grammar', 'particle-input']]);
  const sceneTransfer = meeting.transfer.filter(item => item.route === 'sensei');
  assert.deepEqual(sceneTransfer.map(item => item.id),
    ['sensei-transfer-meeting-place', 'sensei-transfer-meeting-time', 'sensei-transfer-meeting-confirmation']);
  assert.ok(sceneTransfer.every(item => item.skill === 'writing' && item.delayHours === 72 && item.source.rights === null));
  assert.equal(meeting.introduction.version, 'meeting-route-v1');
  assert.ok(meeting.introduction.groups[2].items.some(item => item.id === 'meeting-check-grammar-time'));
  assert.ok(skill(meeting, 'grammar').courseExercises.some(item => item.id === 'diagnostic-meeting-plans' && item.scope === 'diagnostic'));
  assert.equal(meeting.scene.id, 'station-meeting');
  assert.ok(meeting.scene.steps.every(item => item.provenance === 'registered'));

  const plans = goal('n4-plain-forms-and-plans');
  const requests = goal('n4-te-form-and-requests');
  assert.equal(plans.level, 'N4');
  assert.equal(requests.level, 'N4');
  assert.equal(requests.scope, 'related');
  assert.equal(plans.transfer[0].id, 'recovery-transfer-n4-book-return');
  assert.equal(requests.transfer[0].id, 'recovery-transfer-n4-return-key');
  assert.ok(skill(plans, 'listening').independent.length > 0);
  assert.equal(skill(requests, 'listening').inMap, false);
  assert.deepEqual(skill(requests, 'listening').independent, []);
  assert.ok(requests.gaps.some(text => text.includes('пары аудирования')));
  const planIds = new Set(plans.skills.flatMap(item => item.independent.map(probe => probe.id)));
  assert.ok(requests.skills.every(item => item.independent.every(probe => !planIds.has(probe.id))));
});

test('опоры Minna хранят издание, том и урок, историческая выборка не меняет порядок или охват пилотов', () => {
  const historical = report.goals.filter(item => item.scope === 'historical');
  assert.deepEqual(historical.map(item => item.basis.references.find(source => source.kind === 'minna').lessons[0]),
    Array.from({ length: 12 }, (_, index) => index + 1));
  for (const item of historical) {
    const source = item.basis.references.find(reference => reference.kind === 'minna');
    assert.equal(source.volume, 'I');
    assert.equal(source.version, '2-е издание');
    assert.equal(source.rights, '3a');
    assert.equal(item.basis.minnaStatus, 'outline-only');
    assert.ok(item.skills.every(row => row.explanation && row.practice && row.independent.length > 0));
    assert.ok(item.transfer.every(check => check.skill === 'writing'));
  }
  assert.deepEqual(goal('n4-plain-forms-and-plans').basis.references.filter(source => source.kind === 'minna')
    .map(({ volume, lessons }) => [volume, lessons]), [['I', [20, 21]], ['II', [31]]]);
  assert.match(report.scope, /с любого места по отдельным навыкам/u);
});

test('права авторской пробы не дают разрешений на внешний материал или карантинный Word', () => {
  const plans = goal('n4-plain-forms-and-plans');
  assert.equal(skill(plans, 'speaking').independent[0].source.rights.status, 'approved');
  const external = skill(plans, 'speaking').externalPractice.flatMap(item => item.sources);
  assert.ok(external.some(source => source.url.includes('youtube.com') && source.rights === null));
  const postponed = skill(plans, 'reading').externalPractice.find(item => item.id === 'nagoya-bunri-read-a-course-postponement');
  assert.match(postponed.sources[0].version, /26\.06\.2026/u);
  assert.equal(postponed.localAlternative.provenance, 'registered');
  const genki = skill(goal('n5-reference-and-possession'), 'listening').externalPractice.flatMap(item => item.sources);
  assert.ok(genki.some(source => source.url.includes('hh7I1Bdy1MY') && source.rights === 'genki'));
  const word = plans.basis.references.find(source => source.kind === 'local-word');
  assert.equal(word.rights, 'irodori');
  assert.match(word.section, /688–691/u);
  const konomi = goal('n4-te-form-and-requests').basis.references.find(source => source.rights === 'konomi');
  assert.equal(konomi.bibliographicOnly, true);
  assert.match(konomi.access, /карантине/u);
  assert.match(report.rightsProfiles['3a'].model, /Допуск не установлен/u);
  for (const profile of Object.values(report.rightsProfiles)) {
    assert.ok(['terms', 'localStudy', 'model', 'derivatives', 'audio', 'redistribution'].every(axis => profile[axis]));
  }
});

test('недостающие варианты не меняют известное основание, неизвестное основание остаётся отдельным', () => {
  const mapping = JSON.parse(readFileSync(join(root, 'knowledge/goal-source-pilots.json'), 'utf8'));
  const meeting = mapping.goals.find(item => item.topicId === 'meeting-plans');
  assert.ok(skill(goal(meeting.topicId), 'reading').variants.length > 0);
  const withoutVariants = { ...content, recoveryVariants: { byBase: new Map() } };
  const noVariants = goal(meeting.topicId, buildGoalSourceReport({ root, content: withoutVariants }));
  assert.equal(noVariants.basis.status, 'documented-reference');
  assert.equal(noVariants.basis.minnaStatus, 'outline-only');
  assert.deepEqual(skill(noVariants, 'reading').variants, []);
  assert.equal(skill(noVariants, 'reading').variantsStatus, 'no-variants');
  assert.ok(skill(noVariants, 'reading').independent.length);
  const noBasis = buildGoalSourceReport({ root, content, wordSources: [], mapping: { ...mapping,
    goals: [{ ...meeting, minna: [], references: [] }],
  } });
  assert.equal(noBasis.goals[0].basis.status, 'unknown');
  assert.equal(noBasis.goals[0].basis.minnaStatus, 'gap');
  assert.ok(skill(noBasis.goals[0], 'reading').variants.length);
  assert.match(formatGoalSourceReport(noBasis), /Основание — неизвестно/u);

  const supplementaryOnly = buildGoalSourceReport({ root, content, wordSources: [], mapping: { ...mapping,
    goals: [{ ...meeting, minna: [] }],
  } }).goals[0];
  assert.equal(supplementaryOnly.basis.status, 'documented-reference');
  assert.equal(supplementaryOnly.basis.minnaStatus, 'gap');
});

test('CLI выводит репозиторные координаты без текста ключей, внешний доступ не проверяется', () => {
  const output = spawnSync(process.execPath, ['scripts/goal-source-report.mjs', '--json'], { cwd: root, encoding: 'utf8' });
  assert.equal(output.status, 0, output.stderr);
  const decoded = JSON.parse(output.stdout);
  assert.equal(decoded.recoveryVersion, content.recoveryBank.version);
  const check = goal('meeting-plans', decoded).transfer[0];
  assert.equal(check.source.path, 'knowledge/lesson-routes.json');
  assert.match(check.source.position.pointer, /^\/routes\//u);
  assert.doesNotMatch(output.stdout, /"(?:answers|expected|prompt|selfCheck)"\s*:/u);
  const markdown = formatGoalSourceReport(decoded);
  assert.match(markdown, /^### N5 · Время и место встречи/mu);
  assert.match(markdown, /Перенос — 72 ч · письмо/u);
  assert.match(markdown, /доступность внешних страниц/u);
});
