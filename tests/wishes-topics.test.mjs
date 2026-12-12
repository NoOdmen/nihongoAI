import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { assessmentContentHash } from '../lib/course-assessment.mjs';
import { loadRequests, requestsFiles, wishesFiles } from '../lib/wishes-bank.mjs';
import { advanceRequests, advanceWishes, initialRequests, initialWishes, requestsExplanations,
  requestsTopic, requestsVersion, requestsView, wishesView } from '../lib/wishes.mjs';

const knowledge = join(import.meta.dirname, '..', 'knowledge');
const now = new Date('2026-01-02T10:00:00Z');
const focus14 = { thing: 'request', action: 'offer', purpose: 'ongoing' };

// Reuse the known bank's shape to test registration before the new content is integrated.
function fixture(t, { chapter = 'n4', foreignId = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'nihongo-requests-'));
  const files = new Set();
  t.after(() => {
    for (const path of files) unlinkSync(path);
    rmdirSync(dir);
  });
  function write(file, body) {
    const path = join(dir, file);
    writeFileSync(path, body);
    files.add(path);
  }
  const bank13 = new Map();
  const rights = { status: 'approved', evidence: 'Тестовый реестр', study: true, assessment: true, redistribution: true };
  const sources = requestsFiles.map((file, index) => {
    const name = file.slice(0, -5);
    const { items } = JSON.parse(readFileSync(join(knowledge, wishesFiles[index]), 'utf8'));
    const renamed = items.map((item, position) => {
      bank13.set(item.id, item);
      const id = foreignId && index === 0 && position === 0 ? item.id : item.id.replace(/^wishes-/, 'requests-');
      const next = { ...item, id, focus: focus14[item.focus] };
      if (item.audio) {
        const audio = Buffer.from(id.repeat(20));
        next.audio = { ...item.audio, file: id + '.mp3', sha256: createHash('sha256').update(audio).digest('hex') };
        write(next.audio.file, audio);
      }
      return next;
    });
    const version = name + '-v1';
    const data = { version, items: renamed };
    write(file, JSON.stringify(data));
    return { id: 'nihongoai-' + name, editions: [{ version, sha256: assessmentContentHash(data),
      locator: 'knowledge/' + file, rights, chapters: [{ id: chapter, status: 'reviewed',
        fragments: renamed.map((item, i) => ({ id: item.id, sha256: assessmentContentHash(item), status: 'verified',
          position: { kind: 'json-pointer', pointer: '/items/' + i } })) }] }] };
  });
  return { bank13, load: () => loadRequests(dir, dir, { formatVersion: 1, sources }) };
}

test('Банк урока 14 сверяет главу N4, префиксы и файлы по реестру', t => {
  assert.deepEqual(requestsFiles, ['requests-start.json', 'requests-core.json', 'requests-application.json',
    'requests-assessment.json']);
  assert.equal(requestsTopic, 'n4-requests-help-and-actions');
  const { bank, assets } = fixture(t).load();
  assert.equal(bank.size, 117);
  assert.equal(assets.size, 10);
  assert.deepEqual(new Set([...bank.values()].map(item => item.focus)), new Set(Object.keys(requestsExplanations)));
  assert.throws(fixture(t, { chapter: 'n5' }).load, /requests-intro-01/u);
  assert.throws(fixture(t, { foreignId: true }).load, /wishes-intro-01/u);
});

test('Снимки и задания уроков 13 и 14 разделены, подготовка сохраняется', t => {
  const { bank13, load } = fixture(t);
  const { bank } = load();
  const start = { action: 'start' };
  const prep = { preparation: { version: 'preparation-v1' }, preparationOrigin: '#/today', preparationArchive: [] };
  const intro = requestsView(bank, prep, now);
  assert.equal(intro.version, requestsVersion);
  assert.equal(intro.title, 'Просьбы, предложение помощи и действия сейчас');
  assert.equal(intro.step, 'intro');
  assert.equal(Object.hasOwn(intro, 'lessonVersion'), false);
  assert.equal(initialRequests().lessonVersion, requestsVersion);
  assert.equal(Object.hasOwn(initialWishes(), 'lessonVersion'), false);
  const saved = advanceRequests(bank, prep, start, now);
  assert.deepEqual(Object.fromEntries(Object.keys(prep).map(key => [key, saved[key]])), prep);
  assert.equal(saved.lessonVersion, requestsVersion);
  assert.match(saved.id, /^requests-intro-/u);
  assert.equal(requestsView(bank, JSON.parse(JSON.stringify(saved)), now).question.id, saved.id);
  const help = advanceRequests(bank, saved, { action: 'help' }, now);
  assert.equal(requestsView(bank, help, now).help, requestsExplanations[bank.get(saved.id).focus]);
  assert.equal(requestsView(bank13, null, now), null);
  assert.equal(wishesView(bank, null, now), null);
  assert.equal(advanceRequests(bank13, null, start, now), null);
  assert.equal(advanceRequests(new Map([...bank, ...bank13]), null, start, now), null);
  assert.equal(requestsView(bank, initialWishes(), now), null);
  assert.equal(advanceRequests(bank, initialWishes(), start, now), null);
  assert.equal(wishesView(bank13, initialRequests(), now), null);
  assert.equal(advanceWishes(bank13, initialRequests(), start, now), null);
  assert.equal(advanceRequests(bank, { ...saved, queue: [bank13.keys().next().value] }, { action: 'skip' }, now), null);
  assert.equal(advanceRequests(bank, saved, { action: 'answer', questionId: saved.id.replace(/^requests-/, 'wishes-'),
    answer: bank.get(saved.id).answers[0] }, now), null);
  assert.equal(saved.answered, 0);
});

test('Самостоятельные формы урока 14 скрывают ключи и баллы до завершения', t => {
  const { bank } = fixture(t).load();
  let state;
  let time = now;
  const view = () => requestsView(bank, state, time);
  function act(action, details) {
    state = advanceRequests(bank, state, { action, ...details }, time);
    assert.ok(state, action);
  }
  function answer() {
    const item = bank.get(state.id);
    act(item.kind === 'speak' ? 'reveal' : 'answer', item.kind === 'speak' ? {} : { questionId: item.id, answer: item.answers[0] });
  }
  act('start');
  while (state.step === 'question') {
    const { question } = view();
    if (question.audio) assert.equal(Object.hasOwn(question, 'transcript'), false);
    answer();
    act('next');
  }
  assert.equal(state.passed, true);
  function finish(mode, size) {
    const { correct, independent } = view().stats;
    act(mode);
    const ids = new Set();
    let incorrect;
    while (state.step === 'question') {
      const current = view();
      ids.add(current.question.id);
      assert.deepEqual(current.actions, ['answer', 'skip']);
      for (const key of ['answers', 'explanation', 'transcript']) assert.equal(Object.hasOwn(current.question, key), false);
      for (const key of ['feedback', 'help', 'corrections']) assert.equal(Object.hasOwn(current, key), false);
      assert.equal(current.stats.correct, correct);
      assert.equal(current.stats.independent, independent);
      assert.equal(advanceRequests(bank, state, { action: 'help' }, time), null);
      const item = bank.get(state.id);
      if (mode === 'test' && !incorrect && item.kind === 'choice') {
        incorrect = item;
        act('answer', { questionId: item.id, answer: item.options.find(option => !item.answers.includes(option)) });
      } else answer();
    }
    assert.equal(ids.size, size);
    if (mode === 'test') {
      assert.ok(incorrect);
      assert.deepEqual(view().corrections, [{ prompt: incorrect.prompt, ja: incorrect.ja, status: 'incorrect',
        expected: incorrect.answers[0], explanation: incorrect.explanation }]);
    } else assert.deepEqual(view().corrections, []);
  }
  finish('test', 9);
  assert.equal(view().stats.finalPassed, true);
  time = new Date(+now + 72 * 3600000 - 1);
  assert.equal(view().actions.includes('delayed'), false);
  time = new Date(+time + 1);
  finish('delayed', 6);
  assert.equal(view().stats.mastered, true);
});
