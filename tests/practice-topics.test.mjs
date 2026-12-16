import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';
import { assessmentContentHash } from '../lib/course-assessment.mjs';
import { withCoursePractice } from '../lib/course-practice.mjs';
import { hasFreshFinal, initialRequests, initialWishes } from '../lib/wishes.mjs';
import { loadPractices, loadRequests, loadWishes, practiceFiles, requestsFiles, wishesFiles } from '../lib/wishes-bank.mjs';
import { practiceTopicById, practiceTopicByPage, practiceTopics } from '../public/practice-topics.js';

const directory = 'synthetic-practice-topics';
const sample = wishesFiles.map(file => JSON.parse(fs.readFileSync(new URL('../knowledge/' + file, import.meta.url), 'utf8')));
const now = new Date('2026-01-02T10:00:00Z');
const day = 86_400_000;
const start = { action: 'start' };
const beginnerPages = ['identity', 'objects', 'places', 'routine', 'travel', 'invitations', 'giving', 'adjectives', 'preferences',
  'presence', 'quantity', 'comparison'];
const laterPages = ['abilities', 'experience', 'plain', 'opinions', 'modifiers', 'timing', 'favors', 'conditions',
  'explanations', 'potential', 'habits', 'mishaps', 'arrangements', 'intentions', 'advice', 'messages', 'instructions',
  'provisos', 'efforts', 'passive', 'nominalization', 'causes', 'inquiries', 'courtesies', 'purposes', 'appearances', 'excess', 'setbacks', 'stages', 'reports', 'assignments', 'respect', 'humility'];
const isolatedPages = [...beginnerPages, ...laterPages];
const legacyPages = ['wishes', 'requests'];

function fixture(t, { mutateHelp, mutateCatalog } = {}) {
  const files = new Map();
  const sources = [];
  const rights = { status: 'approved', study: true, assessment: true, redistribution: true, evidence: 'Тестовый реестр' };
  for (const { page, version, chapterId, focuses } of practiceTopics) {
    const focusMap = new Map(practiceTopicByPage('wishes').focuses.map((focus, index) => [focus, focuses[index]]));
    for (const raw of sample) {
      const { version: oldVersion, items, ...rest } = structuredClone(raw);
      const catalogVersion = oldVersion.replace(/^wishes-/u, page + '-');
      const catalogName = catalogVersion.slice(0, -3);
      for (const item of items) {
        item.id = item.id.replace(/^wishes-/u, page + '-');
        item.focus = focusMap.get(item.focus);
        if (!item.audio) continue;
        const file = item.id + '.mp3';
        const body = Buffer.from(file.repeat(20));
        item.audio = { ...item.audio, file, sha256: createHash('sha256').update(body).digest('hex') };
        files.set(join(directory, file), body);
      }
      const content = { version: catalogVersion, items, ...rest };
      const name = catalogName + '.json';
      sources.push({ id: 'nihongoai-' + catalogName, editions: [{ version: catalogVersion,
        locator: 'knowledge/' + name, sha256: assessmentContentHash(content), rights,
        chapters: [{ id: chapterId, status: 'reviewed', fragments: items.map((item, index) => ({
          id: item.id, sha256: assessmentContentHash(item), status: 'verified',
          position: { kind: 'json-pointer', pointer: '/items/' + index },
        })) }] }] });
      mutateCatalog?.(page, name, content);
      files.set(join(directory, name), JSON.stringify(content));
    }
    if (['wishes-v1', 'requests-v1'].includes(version)) continue;
    const help = { version: page + '-help-v1', lines: [], explanations: Object.fromEntries(focuses.map(focus => [focus, {
      text: 'Учебная опора ' + focus, example: '猫がいます。', translation: 'Есть кошка.',
    }])) };
    sources.push({ id: 'nihongoai-' + page + '-help', editions: [{ version: help.version,
      locator: 'knowledge/' + page + '-help.json', sha256: assessmentContentHash(help),
      rights: { ...rights, assessment: false }, chapters: [{ id: 'pronunciation', status: 'reviewed',
        fragments: [{ id: 'lines', status: 'verified', sha256: assessmentContentHash(help.lines),
          position: { kind: 'json-pointer', pointer: '/lines' } }] }] }] });
    mutateHelp?.(page, help);
    files.set(join(directory, page + '-help.json'), JSON.stringify(help));
  }
  const io = t.mock.method(fs, 'readFileSync', path => {
    assert.ok(files.has(path), String(path));
    return files.get(path);
  });
  syncBuiltinESMExports();
  t.after(() => {
    io.mock.restore();
    syncBuiltinESMExports();
  });
  const registry = { formatVersion: 1, sources };
  return { load: () => loadPractices(directory, directory, registry), registry };
}

test('Регистрация 50 тем совпадает с банками и сохраняет состояния прежних уроков', t => {
  const { load, registry } = fixture(t);
  const engines = load();
  assert.deepEqual([...engines.keys()], practiceTopics.map(({ topicId }) => topicId));
  assert.deepEqual(practiceTopics.map(({ page }) => page), [...beginnerPages, ...legacyPages,
    'permission', 'sequence', 'obligations', ...laterPages]);
  assert.equal(new Set(practiceFiles).size, 200);
  assert.deepEqual(practiceFiles.filter(file => /^(?:wishes|requests)-/u.test(file)), [...wishesFiles, ...requestsFiles]);
  assert.ok(practiceFiles.every(file => /-(start|core|application|assessment)\.json$/u.test(file)));
  assert.doesNotMatch(JSON.stringify(practiceTopics), /"(?:answers|expected|explanations|bank|assets)":/u);
  for (const topic of practiceTopics) {
    const { topicId, page, version, title, reminder } = topic;
    assert.equal(practiceTopicByPage(page), topic);
    assert.equal(practiceTopicById(topicId), topic);
    assert.equal(version, page + '-v1');
    const engine = engines.get(topicId);
    assert.equal(engine.page, page);
    assert.equal(engine.version, version);
    assert.equal(engine.reminder, reminder);
    assert.equal(engine.bank.size, 117);
    assert.equal(engine.assets.size, 10);
    assert.deepEqual(Object.keys(engine.explanations), topic.focuses);
    const intro = engine.view(engine.bank, null, now);
    assert.equal(intro.title, title);
    assert.equal(intro.version, version);
    assert.equal(intro.step, 'intro');
    assert.equal(Object.hasOwn(intro, 'lessonVersion'), false);
  }
  for (const [page, legacyLoad, legacyInitial] of [['wishes', loadWishes, initialWishes], ['requests', loadRequests, initialRequests]]) {
    const { bank, assets, initial } = engines.get(practiceTopicByPage(page).topicId);
    assert.deepEqual(legacyLoad(directory, directory, registry), { bank, assets });
    assert.deepEqual(initial(), legacyInitial());
  }
});

test('Помощь загружается с ожидаемыми полями и общей регистрации следует главный маршрут', t => {
  const engines = fixture(t).load();
  for (const topic of practiceTopics.filter(({ page }) => !legacyPages.includes(page))) {
    const engine = engines.get(topic.topicId);
    const prepOnly = { preparation: { version: 'preparation-v1' }, preparationOrigin: '#/today', preparationArchive: [] };
    const step = { kind: 'recovery-practice', action: 'course', blockId: topic.blockPrefix + '-reading',
      topicId: topic.topicId, level: topic.level, skillId: 'reading' };
    const grammar = { id: topic.blockPrefix + '-grammar', topicId: topic.topicId, skillId: 'grammar', status: 'correct' };
    const options = { automaticCourse: true, firstBlockFor: () => grammar.id, previousBlockFor: () => grammar,
      hasLaterWork: () => false, practiceFor: () => ({ page: engine.page, view: engine.view(engine.bank, prepOnly, now) }) };
    assert.deepEqual(withCoursePractice(step, options), { ...step, practice: { page: topic.page, action: 'start', phase: 'intro' } });
    const mixedStep = { ...step, blockId: 'practice-n4-minna-14-reading' };
    assert.equal(withCoursePractice(mixedStep, options), mixedStep);
    if (beginnerPages.includes(topic.page)) {
      const noPractice = () => assert.fail('Несвязанный шаг не должен открывать состояние практики.');
      const guarded = { ...options, practiceFor: noPractice };
      for (const other of [{ ...step, level: 'N4' }, { ...step, selected: true }, { ...step, action: 'resume' },
        { ...step, purpose: 'n4-entry' },
        { ...step, blockId: topic.blockPrefix + '-writing' }, { ...step, blockId: step.blockId + '-old' }]) {
        assert.equal(withCoursePractice(other, guarded), other);
      }
      assert.equal(withCoursePractice(step, { ...guarded, hasLaterWork: () => true }), step);
      const unrelatedGrammar = { ...grammar, id: grammar.id + '-other' };
      assert.equal(withCoursePractice(step, { ...guarded,
        firstBlockFor: () => unrelatedGrammar.id, previousBlockFor: () => unrelatedGrammar }), step);
      const writing = { ...step, blockId: topic.blockPrefix + '-writing', skillId: 'writing' };
      assert.equal(withCoursePractice(writing, { ...guarded,
        previousBlockFor: () => ({ id: step.blockId, topicId: topic.topicId, skillId: 'reading', status: 'correct' }) }), writing);
    }
    const saved = engine.advance(engine.bank, prepOnly, start, now);
    assert.equal(saved.lessonVersion, topic.version);
    assert.deepEqual(saved.preparation, prepOnly.preparation);
    assert.deepEqual(saved.preparationArchive, prepOnly.preparationArchive);
    assert.equal(saved.preparationOrigin, prepOnly.preparationOrigin);
    const withHelp = engine.advance(engine.bank, saved, { action: 'help' }, now);
    const focus = engine.bank.get(withHelp.id).focus;
    assert.deepEqual(engine.view(engine.bank, withHelp, now).help, engine.explanations[focus]);
    assert.ok(hasFreshFinal(engine.bank, saved));
    const foreign = engines.get(practiceTopicByPage('requests').topicId);
    assert.equal(engine.view(foreign.bank, saved, now), null);
    assert.equal(engine.advance(new Map([...engine.bank, ...foreign.bank]), saved, { action: 'help' }, now), null);
    assert.equal(engine.advance(engine.bank, foreign.initial(), start, now), null);
    assert.equal(foreign.advance(foreign.bank, saved, { action: 'help' }, now), null);
    assert.equal(hasFreshFinal(foreign.bank, saved), false);
    assert.equal(hasFreshFinal(engine.bank, { ...saved, lessonVersion: 'stale-v0' }), false);
  }
});

test('Движок проверяет хеш самого пояснения даже при прежних примере и карте чтений', t => {
  const { load } = fixture(t, { mutateHelp(page, help) {
    if (page === 'obligations') help.explanations.request.translation = 'Чужой перевод';
  } });
  assert.throws(load, /Проверьте источник obligations-help/u);
});

test('Отклоняет постороннее поле в учебном объяснении', t => {
  const { load } = fixture(t, { mutateHelp(page, help) {
    if (page === 'permission') help.explanations.permission.answers = ['закрытый ключ'];
  } });
  assert.throws(load, /Проверьте объяснения углублённой практики permission-help\.json/u);
});

for (const page of isolatedPages) {
  test(`${page} отклоняет контрольный файл с другим ключом при прежней регистрации`, t => {
    let firstItemId;
    const { load } = fixture(t, { mutateCatalog(currentPage, name, data) {
      if (currentPage !== page || name !== page + '-assessment.json') return;
      firstItemId = data.items[0].id;
      data.items.find(row => row.kind === 'input').answers[0] = '別の答え';
    } });
    assert.ok(firstItemId?.startsWith(page + '-final-'));
    assert.throws(load, error => error.message.endsWith('Проверьте ' + firstItemId));
  });
}

for (const page of ['sequence', ...isolatedPages]) {
  test(`${page} использует две неповторяющиеся итоговые формы и независимую проверку через 72 часа`, t =>
    exerciseIndependentForms(t, page));
}

function exerciseIndependentForms(t, page) {
  const engines = fixture(t).load();
  const engine = engines.get(practiceTopicByPage(page).topicId);
  const otherPage = isolatedPages[(isolatedPages.indexOf(page) + 1) % isolatedPages.length];
  const foreign = engines.get(practiceTopicByPage(otherPage).topicId);
  const { bank, advance, view } = engine;
  let state;
  let time = now;
  const current = () => view(bank, state, time);
  function act(action, details) {
    state = advance(bank, state, { action, ...details }, time);
    assert.ok(state, action);
  }
  function finish(mode, skip = false) {
    const initialStats = current().stats;
    const assessed = ['test', 'delayed'].includes(mode);
    act(mode);
    const ids = [];
    while (state.step === 'question') {
      const shown = current();
      const item = bank.get(state.id);
      assert.equal(['final', 'delayed'].includes(item.section), assessed, `${page} · ${mode} · ${item.id}`);
      assert.equal(shown.question.id, item.id);
      ids.push(item.id);
      if (assessed) {
        assert.deepEqual(shown.actions, ['answer', 'skip']);
        assert.equal(shown.stats.correct, initialStats.correct);
        assert.equal(shown.stats.independent, initialStats.independent);
        assert.doesNotMatch(JSON.stringify(shown), /"(?:answers|expected|feedback|help|corrections|transcript)"/u);
        assert.equal(advance(bank, state, { action: 'help' }, time), null);
        assert.equal(advance(bank, state, { action: 'answer', questionId: item.id.replace(page + '-', otherPage + '-'),
          answer: item.answers[0] }, time), null);
        assert.equal(foreign.view(foreign.bank, state, time), null);
      }
      if (skip) act('skip');
      else if (item.kind === 'speak') act('reveal');
      else act('answer', { questionId: item.id, answer: item.answers[0] });
      if (!assessed) act('next');
    }
    assert.equal(state.step, 'summary');
    return ids;
  }
  finish('start');
  const failed = finish('test', true);
  assert.equal(current().stats.finalPassed, false);
  assert.ok(hasFreshFinal(bank, state));
  assert.ok(!current().actions.includes('test'));
  finish('more');
  const final = finish('test');
  assert.equal(failed.length, 9);
  assert.equal(final.length, 9);
  assert.equal(new Set([...failed, ...final]).size, 18);
  assert.equal(hasFreshFinal(bank, state), false);
  assert.equal(current().stats.finalPassed, true);
  time = new Date(+now + 3 * day - 1);
  assert.ok(!current().actions.includes('delayed'));
  time = new Date(+time + 1);
  const firstDelayed = finish('delayed', true);
  assert.equal(firstDelayed.length, 6);
  assert.equal(current().stats.mastered, false);
  finish('more');
  time = new Date(+time + 3 * day - 1);
  assert.ok(!current().actions.includes('delayed'));
  time = new Date(+time + 1);
  const secondDelayed = finish('delayed');
  assert.equal(secondDelayed.length, 6);
  assert.equal(new Set([...failed, ...final, ...firstDelayed, ...secondDelayed]).size, 30);
  assert.equal(current().stats.mastered, true);
}
