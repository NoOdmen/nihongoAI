import { strict as assert } from 'node:assert';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { grade } from '../lib/course.mjs';
import { assessmentContentHash } from '../lib/course-assessment.mjs';
import { allowsSourceAssessment, findSourceFragment, loadSourceRegistry } from '../lib/source-registry.mjs';

const directory = new URL('../knowledge/', import.meta.url);
const catalogFile = 'recovery-kana-independent.json';
const diagnosticFile = 'recovery-n5-kana-confusable-forms.json';
const readSource = file => readFileSync(new URL(file, directory), 'utf8').replace(/^\uFEFF/u, '');
const catalog = JSON.parse(readSource(catalogFile));
const allProbes = Object.values(catalog.sets).flat();
const signs = [
  ['ね', ['ne'], 'хираганы'],
  ['れ', ['re'], 'хираганы'],
  ['ぬ', ['nu'], 'хираганы'],
  ['め', ['me'], 'хираганы'],
  ['シ', ['shi', 'si'], 'катаканы'],
  ['ツ', ['tsu', 'tu'], 'катаканы'],
  ['ソ', ['so'], 'катаканы'],
  ['ン', ['n'], 'катаканы'],
];
const rolePrefix = 'recovery-n5-kana-confusable-';
const expectedRoles = new Map(signs.flatMap(([sign, readings, script]) => [
  [rolePrefix + 'read-' + readings[0], { sign, readings, script, answers: readings, direction: 'read' }],
  [rolePrefix + 'type-' + readings[0], { sign, readings, script, answers: [sign], direction: 'type' }],
]));
const removeBrackets = text => text.replace(/[【】]/gu, '');
const contextWord = probe => removeBrackets(probe.ja).replace('＿', expectedRoles.get(probe.roleId).sign);

test('обе независимые серии закрывают 16 ролей с раздельными ключами чтения и ввода', () => {
  assert.equal(catalog.version, 'recovery-kana-independent-v1');
  assert.equal(catalog.topicId, 'n5-kana-and-input');
  assert.equal(catalog.skillId, 'kana');
  assert.deepEqual(Object.keys(catalog.sets).sort(), ['repair', 'transfer72h']);
  const ids = new Set();
  for (const [setId, probes] of Object.entries(catalog.sets)) {
    assert.deepEqual(probes.map(probe => probe.roleId).sort(), [...expectedRoles.keys()].sort(), setId);
    for (const probe of probes) {
      const { sign, readings, script, answers, direction } = expectedRoles.get(probe.roleId);
      assert.match(probe.id, /^ki-[a-f0-9]{12}$/u);
      assert.ok(!ids.has(probe.id), probe.id);
      ids.add(probe.id);
      assert.equal(probe.kind, 'input');
      assert.deepEqual(probe.answers, answers, probe.roleId);
      assert.ok(probe.explanation.includes(`В слове ${contextWord(probe)} («`), probe.roleId);
      assert.ok(probe.explanation.includes(sign), probe.roleId);
      if (direction === 'read') {
        assert.deepEqual(probe.ja.match(/【[^】]+】/gu), [`【${sign}】`], probe.roleId);
        assert.match(probe.prompt, /латиницей/u);
        for (const reading of readings) assert.equal(grade(probe, reading), true, probe.roleId);
        assert.equal(grade(probe, sign), false, probe.roleId);
      } else {
        assert.deepEqual(probe.ja.match(/【[^】]+】/gu), ['【＿】'], probe.roleId);
        assert.doesNotMatch((probe.ja + probe.prompt).normalize('NFKC'), /[ねれぬめシツソン]/u, probe.roleId);
        assert.ok(probe.prompt.includes(`знак ${script} с чтением ${readings[0]}.`), probe.roleId);
        assert.equal(grade(probe, sign), true, probe.roleId);
        for (const reading of readings) assert.equal(grade(probe, reading), false, probe.roleId);
      }
    }
  }
});

// В записи さんは練習用の каной は завершает тему, а れ начинает слово 練習用.
// Отмечаем только эту границу. Остальные части ответа тоже проверяем.
const markWordBoundary = text => text.replace(/さんは(?=れんしゅうようの)/gu, 'さんは ');

test('граница частицы и 練習用 не скрывает повтор отдельного слова はれ', () => {
  assert.equal(markWordBoundary('今井さんはれんしゅうようの文字盤').includes('はれ'), false);
  assert.equal(markWordBoundary('今井さんはれんしゅうようの紙にはれと書いた').includes('はれ'), true);
  assert.equal(markWordBoundary('「はれ」'), '「はれ」');
});

test('контексты независимых проб не повторяют друг друга и прежние задания', () => {
  const existing = readdirSync(directory)
    .filter(file => /^recovery(?:-.*)?\.json$/u.test(file) && file !== catalogFile)
    .map(file => [file, markWordBoundary(removeBrackets(readSource(file)).normalize('NFKC'))]);
  const words = allProbes.map(probe => contextWord(probe).normalize('NFKC'));
  assert.equal(new Set(words).size, allProbes.length);
  for (const word of words) {
    assert.match(word, /^[\p{Script=Hiragana}\p{Script=Katakana}ー]+$/u);
    for (const [file, source] of existing) {
      assert.ok(!source.includes(word), `${word} повторяется в ${file}`);
    }
  }
});

test('роли и ключи независимых проб соответствуют установленному банку каны', {
  skip: !existsSync(new URL(diagnosticFile, directory)) && 'банк v27 появится при интеграции',
}, () => {
  const diagnostic = JSON.parse(readSource(diagnosticFile));
  assert.deepEqual(diagnostic.questions.map(question => question.id).sort(), [...expectedRoles.keys()].sort());
  for (const question of diagnostic.questions) {
    assert.equal(question.topicId, catalog.topicId);
    assert.equal(question.skillId, catalog.skillId);
    assert.equal(question.kind, 'input');
    assert.deepEqual(question.answers, expectedRoles.get(question.id).answers, question.id);
  }
});

test('версия каталога допущена для оценки в поставке и привязана к каноническому SHA-256', () => {
  const registry = loadSourceRegistry(fileURLToPath(new URL('sources.json', directory)));
  const match = findSourceFragment(registry, {
    sourceId: 'nihongoai-recovery-kana-independent',
    version: catalog.version,
    chapterId: 'n5',
    fragmentId: 'recovery-kana-independent',
  });
  assert.ok(allowsSourceAssessment(match, { bundled: true }));
  assert.equal(match.source.format, 'json');
  assert.equal(match.edition.locator, `knowledge/${catalogFile}`);
  assert.deepEqual(match.fragment.position, { kind: 'json-pointer', pointer: '' });
  assert.equal(match.edition.sha256, assessmentContentHash(catalog));
  assert.equal(match.fragment.sha256, match.edition.sha256);
});
