import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { backupProfile, restoreProfile } from '../lib/backup.mjs';
import { recoveryScreen } from '../lib/recovery-bank.mjs';
import { recoveryTextFiles } from '../lib/recovery-editions.mjs';
import { launch } from '../scripts/qa-server.mjs';
import { practiceBinding } from './fixtures/recovery-practice.mjs';

const root = resolve(import.meta.dirname, '..');

async function call(server, path, body) {
  const response = await fetch(server.url + '/api/' + path, body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  assert.equal(response.headers.get('cache-control'), 'no-store');
  return { status: response.status, data: await response.json() };
}

async function ok(server, path, body) {
  const response = await call(server, path, body);
  assert.equal(response.status, 200, JSON.stringify(response.data));
  return response.data;
}

test('образцы каны выдаются по явному запросу и не дают зачёт после повтора или восстановления', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-guided-http-'));
  const profile = join(workspace, 'profile');
  const backup = join(workspace, 'backup');
  const restored = join(workspace, 'restored');
  const blockId = 'practice-n5-hiragana-no';
  const path = 'recovery-practice?block=' + blockId;
  const reveal = 'recovery-practice/guided-input';
  let server, peer;
  try {
    server = await launch(root, profile);
    const lesson = await ok(server, path);
    assert.equal(lesson.block.guidedInput, true);
    assert.doesNotMatch(JSON.stringify(lesson), /クレヨン|ね — ne/u);
    const request = { profileId: lesson.profileId, blockId, requestId: randomUUID(), ...practiceBinding(lesson) };
    const before = await ok(server, 'progress/export');
    for (const change of [{ profileId: randomUUID() }, { attemptRevision: 7 }, { attemptContext: '' }]) {
      assert.equal((await call(server, reveal, { ...request, ...change })).status, 409);
    }
    assert.deepEqual(await ok(server, 'progress/export'), before);
    const [first, second] = await Promise.all([ok(server, reveal, request), ok(server, reveal, request)]);
    assert.deepEqual(first, second);
    assert.equal(first.guidedInput.pairs.flatMap(pair => pair.signs).length, 8);
    const shown = await ok(server, 'progress/export');
    assert.equal(shown.recoveryPractice.guidedInputs.length, 1);
    assert.deepEqual(shown.recoveryPractice.attempts, []);
    assert.deepEqual(shown.recovery, before.recovery);
    assert.deepEqual(shown.memory, before.memory);
    const target = 'recovery?skill=kana&level=N5&topic=n5-kana-and-input';
    const release = new Date(Date.parse(shown.recoveryPractice.guidedInputs[0].createdAt) + 86_400_000).toISOString();
    const preview = (await ok(server, target)).target;
    assert.equal(preview.availableAt, release);
    assert.equal(preview.remaining, 4);
    const load = (await ok(server, 'n5-workload')).topics.find(topic => topic.id === preview.id)
      .skills.find(skill => skill.id === 'kana');
    assert.equal(load.availableAt, release);
    assert.equal(load.freshProbes, preview.remaining);
    await backupProfile(profile, backup);
    await restoreProfile(backup, restored);
    peer = await launch(root, restored);
    assert.equal((await call(peer, reveal, request)).data.code, 'stale_session');
    assert.deepEqual((await ok(peer, target)).target, preview);
    assert.deepEqual(await ok(peer, 'progress/export'), shown);
    const view = await ok(server, 'recovery?skill=kana');
    await ok(server, 'recovery', { action: 'start', level: 'N5', skillId: 'kana', profileId: view.profileId,
      version: view.version, revision: view.revision, attemptContext: view.attemptContext, requestId: randomUUID() });
    for (const requestId of [request.requestId, randomUUID()]) {
      const refusal = await call(server, reveal, { ...request, requestId });
      assert.equal(refusal.status, 409);
      assert.equal(refusal.data.code, 'recovery_active');
    }
    assert.deepEqual((await ok(server, 'progress/export')).recoveryPractice, shown.recoveryPractice);
  } finally {
    await Promise.all([server?.stop(), peer?.stop()]);
    await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('Блок из карты принимает проверенный вариант, хранит незнакомую фразу для разбора и сохраняет отдельную историю', async () => {
  const raw = JSON.parse(await readFile(join(root, 'knowledge', 'recovery-practice-advanced.json'), 'utf8'));
  const item = raw.blocks.find(block => block.exercise.reviewUnlisted);
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-recovery-practice-http-'));
  const profile = join(workspace, 'profile');
  const getPath = 'recovery-practice?block=' + item.id;
  const submitPath = 'recovery-practice';
  let server = await launch(root, profile);
  let peer;
  try {
    const coverage = await ok(server, 'coverage');
    const topic = coverage.levels.flatMap(level => level.topics).find(topic => topic.id === item.topicId);
    assert.equal(topic.skills.find(skill => skill.id === item.skillId).recoveryPracticeId, item.id);

    const before = await ok(server, 'progress/export');
    const practice = await ok(server, getPath);
    assert.equal(practice.block.topicTitle, topic.title);
    assert.equal(practice.block.example.ja, item.example.ja);
    assert.deepEqual(practice.reviews, []);
    assert.equal(practice.feedback, null);
    assert.equal(Object.hasOwn(practice.block.exercise, 'answers'), false);
    assert.equal(Object.hasOwn(practice.block.exercise, 'explanation'), false);

    const request = {
      profileId: practice.profileId, blockId: item.id, exerciseId: practice.block.exercise.id,
      version: practice.block.version, requestId: randomUUID(), answer: item.exercise.answers[1], activeAnswerMs: 4800,
      ...practiceBinding(practice),
    };
    assert.equal((await call(server, submitPath, { ...request, activeAnswerMs: 0 })).status, 400);
    const [valid, replay] = await Promise.all([ok(server, submitPath, request), ok(server, submitPath, request)]);
    assert.deepEqual(replay, valid);
    assert.deepEqual(await ok(server, submitPath, { ...request, activeAnswerMs: 1000 }), valid);
    assert.equal(valid.feedback.status, 'correct');
    assert.equal(valid.feedback.source.fragmentId, item.id);
    assert.equal(valid.feedback.source.position.kind, 'json-pointer');
    assert.equal((await call(server, submitPath, { ...request, answer: 'ちがう答えです' })).status, 409);

    const alternative = 'この文章の書き方について確認したいです。';
    const fresh = await ok(server, getPath);
    const pending = await ok(server, submitPath, {
      ...request, requestId: randomUUID(), answer: alternative, activeAnswerMs: undefined, ...practiceBinding(fresh),
    });
    assert.equal(pending.feedback.status, 'review');
    assert.equal(Object.hasOwn(pending.feedback, 'expected'), false);
    assert.equal(pending.reviews[0].answer, alternative);
    const current = await ok(server, getPath);
    assert.deepEqual(await ok(server, submitPath, request), current);
    const invalid = { ...request, requestId: randomUUID(), answer: 'no Japanese', ...practiceBinding(current) };
    assert.equal((await call(server, submitPath, invalid)).status, 400);

    const after = await ok(server, 'progress/export');
    for (const key of ['attempts', 'memory', 'preferences', 'recovery']) assert.deepEqual(after[key], before[key]);
    assert.deepEqual(after.recoveryPractice.attempts.map(entry => entry.status), ['correct', 'review']);
    assert.equal(after.recoveryPractice.attempts[0].activeAnswerMs, 4800);
    assert.equal(Object.hasOwn(after.recoveryPractice.attempts[1], 'activeAnswerMs'), false);
    assert.ok(!JSON.stringify(after).includes(alternative));

    await server.stop();
    server = await launch(root, profile);
    const restored = await ok(server, getPath);
    assert.equal(restored.feedback.status, 'review');
    assert.equal(restored.reviews[0].answer, alternative);
    const stale = await call(server, submitPath, request);
    assert.equal(stale.status, 409);
    assert.equal(stale.data.code, 'stale_session');
    assert.deepEqual((await ok(server, 'progress/export')).recoveryPractice, after.recoveryPractice);
    const { days, pace } = await ok(server, 'study-activity');
    assert.deepEqual(days.flatMap(day => day.answerTime ?? []), [{ attempts: 1, activeMs: 4800 }]);
    assert.deepEqual(pace.periods[7].filter(row => row.samples).map(row => [row.kind, row.samples]), [['skillPractice', 1]]);

    peer = await launch(root, join(workspace, 'peer'));
    assert.equal((await call(peer, submitPath, request)).status, 409);
    assert.deepEqual((await ok(peer, getPath)).reviews, []);
  } finally {
    await Promise.all([server.stop(), peer?.stop()]);
    await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('Поздний повтор возвращает свой баланс Sensei и текущий разбор блока', async t => {
  const { blocks: [item] } = JSON.parse(await readFile(join(root, 'knowledge', 'recovery-n5-identity-grammar.json'), 'utf8'));
  const dir = await mkdtemp(join(tmpdir(), 'nihongo-recovery-replay-'));
  let server;
  t.after(async () => {
    await server?.stop();
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  server = await launch(root, dir);
  const submit = 'recovery-practice';
  const path = submit + '?block=' + item.id;
  const firstView = await ok(server, path);
  const wrong = item.exercise.options.find(option => !item.exercise.answers.includes(option));
  const command = (view, answer, sensei) => ({
    profileId: view.profileId, blockId: item.id, version: view.block.version,
    exerciseId: item.exercise.id, answer, requestId: randomUUID(), ...practiceBinding(view),
    ...(sensei && { sensei }),
  });
  // An existing written attempt makes this block the next step for either session.
  await ok(server, submit, command(firstView, wrong));
  const before = (await ok(server, 'progress/export')).recoveryPractice.attempts;
  const openSession = async minutes => {
    const plan = await ok(server, 'sensei-session?minutes=' + minutes);
    assert.equal(plan.steps[0]?.blockId, item.id);
    const { run, start, proof } = plan.senseiBudget;
    assert.ok(proof);
    return { run, start, proof, duration: plan.duration };
  };
  const phone = await openSession(20);
  const computer = await openSession(30);
  const first = command(await ok(server, path), wrong, phone);
  const confirmed = await ok(server, submit, first);
  assert.equal(confirmed.feedback.status, 'incorrect');
  assert.deepEqual(confirmed.sensei, { run: phone.run, spent: 2 });

  const second = command(await ok(server, path), item.exercise.answers[0], computer);
  const updated = await ok(server, submit, second);
  assert.equal(updated.feedback.status, 'correct');
  assert.deepEqual(updated.sensei, { run: computer.run, spent: 2 });
  const expected = await ok(server, path);
  assert.equal(expected.recheck?.id, item.topicId);
  const saved = await ok(server, 'progress/export');

  const { sensei, ...view } = await ok(server, submit, first);
  assert.deepEqual(sensei, confirmed.sensei);
  assert.deepEqual(view, expected);
  assert.equal((await call(server, submit, { ...first, requestId: randomUUID() })).status, 409);
  assert.deepEqual(await ok(server, 'progress/export'), saved);
  const after = saved.recoveryPractice.attempts;
  assert.deepEqual(after.slice(0, before.length), before);
  assert.deepEqual(after.slice(before.length).map(({ id }) => id), [first.requestId, second.requestId]);
});

test('Оба пилота выдают конечные авторские варианты и не меняют независимый зачёт', async () => {
  const contents = async filename => JSON.parse((await readFile(join(root, 'knowledge', filename), 'utf8')).replace(/^\uFEFF/u, ''));
  const bank = await Promise.all(recoveryTextFiles.map(contents));
  const entrance = (await readFile(join(root, 'public', 'course.json'), 'utf8'));
  const independent = [...JSON.parse(entrance.replace(/^\uFEFF/u, '')).diagnostic,
    ...bank.flatMap(({ questions }) => questions)];
  const reserved = new Set(independent.map(recoveryScreen));
  const entranceMeeting = independent.find(({ id }) => id === 'diagnostic-meeting-plans');
  const n4Intention = independent.find(({ id }) => id === 'recovery-n4-recheck-not-buying-a-phone');
  const pilots = [
    { file: 'recovery-expansion-n5-core.json', topicId: 'meeting-plans', level: 'N5', key: /^(二時に店の前|四時に学校の前)で会いましょう。$/u,
      grammarSecond: 'どこで', readingKey: /(?<cue>何時に|どこで)会いますか？$/u,
      readingAnswers: { '何時に': 'Во сколько встретятся?', 'どこで': 'Где встретятся?' } },
    { file: 'recovery-expansion-n5-n4.json', topicId: 'n4-plain-forms-and-plans', level: 'N4', key: /^(使わない|見ない)$/u,
      grammarSecond: '予定だった', readingKey: /わたしは、(?<cue>早く行って|うちで歌を覚える)/u,
      readingAnswers: { '早く行って': 'Прийти пораньше и открыть комнату', 'うちで歌を覚える': 'Выучить песню дома' } },
  ];
  const path = id => 'recovery-practice?' + new URLSearchParams({ block: id });
  const submit = 'recovery-practice';
  const command = (view, answer) => ({
    profileId: view.profileId, blockId: view.block.id, version: view.block.version, exerciseId: view.block.exercise.id,
    answer, activeAnswerMs: 4800, requestId: randomUUID(), ...practiceBinding(view),
  });
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-practice-variants-'));
  const profile = join(workspace, 'live');
  const open = async (server, id) => {
    const view = await ok(server, path(id));
    assert.equal(view.feedback, null);
    for (const key of ['answers', 'expected', 'explanation', 'seed']) {
      assert.equal(Object.hasOwn(view.block.exercise, key), false);
    }
    assert.match(view.variants.seed, /^[a-f0-9]{12}$/u);
    assert.equal(reserved.has(recoveryScreen(view.block.exercise)), false);
    return view;
  };
  let server;
  try {
    server = await launch(root, profile, '0', 'local');
    let restoredVariant;
    for (const pilot of pilots) {
      const { topicId, level } = pilot;
      const { blocks } = await contents(pilot.file);
      const grammar = blocks.find(block => block.topicId === topicId && block.skillId === 'grammar');
      const reading = blocks.find(block => block.topicId === topicId && block.skillId === 'reading');
      const probe = 'recovery?' + new URLSearchParams({ skill: 'grammar', topic: topicId, level });
      const initialCheck = await ok(server, probe);
      const initialSkills = await ok(server, 'skill-progress');
      const initialExport = await ok(server, 'progress/export');
      const clean = await ok(server, path(grammar.id));
      assert.deepEqual(clean.variants, { exhausted: false });
      const firstId = 'practice-variant-' + topicId + (level === 'N5' ? '-repair-meeting-reply' : '-negative-decision');
      assert.equal((await call(server, path(firstId))).status, 409);

      const wrong = grammar.exercise.options.find(option => !grammar.exercise.answers.includes(option));
      const wrongBase = await ok(server, submit, command(clean, wrong));
      assert.equal(wrongBase.feedback.status, 'incorrect');
      assert.equal(wrongBase.variants.nextId, firstId);
      const first = await open(server, firstId);
      const secondTab = await open(server, firstId);
      assert.deepEqual(first, secondTab);
      const firstKey = first.block.exercise.options.find(option => pilot.key.test(option));
      const firstExercise = first.block.exercise;
      if (level === 'N5') {
        assert.equal(entranceMeeting.ja.match(/＿＿/gu).length, 2);
        assert.match(firstExercise.ja, /^A：[^＿]+\nB：[^＿]+$/u);
        assert.match(firstExercise.prompt, /Исправь ответ B/u);
        assert.ok(firstExercise.options.every(option => option.endsWith('ましょう。')));
      } else {
        assert.equal(n4Intention.kind, 'input');
        assert.match(n4Intention.prompt, /つもり/u);
        assert.equal(firstExercise.kind, 'choice');
        assert.match(firstExercise.ja, /［(使いません|見ません)］ことにしました。$/u);
        assert.doesNotMatch(firstExercise.ja, /携帯電話|買|つもり/u);
        assert.ok(firstExercise.ja.includes(firstKey === '使わない' ? 'エアコン' : 'テレビ'));
      }
      const request = command(first, firstKey);
      const [saved, replay] = await Promise.all([ok(server, submit, request), ok(server, submit, request)]);
      assert.deepEqual(saved, replay);
      assert.equal(saved.feedback.status, 'correct');
      assert.equal(saved.feedback.expected, firstKey);
      assert.ok(saved.feedback.explanation.includes(level === 'N5' ? 'точное время' : firstKey));
      assert.equal(saved.recheck, undefined);
      assert.equal(saved.variants.baseId, grammar.id);
      assert.equal(saved.variants.basePassed, false);
      assert.deepEqual(saved.delayedCheck, wrongBase.delayedCheck);
      assert.deepEqual(saved.route, wrongBase.route);
      assert.equal((await call(server, submit, command(secondTab, firstKey))).status, 409);
      assert.equal((await ok(server, path(grammar.id))).feedback.status, 'incorrect');

      const second = await open(server, saved.variants.nextId);
      assert.notEqual(second.variants.seed, first.variants.seed);
      assert.notEqual(second.block.exercise.ja, first.block.exercise.ja);
      assert.notEqual(second.block.version, clean.block.version);
      const last = await ok(server, submit, command(second, pilot.grammarSecond));
      assert.equal(last.feedback.status, 'correct');
      assert.deepEqual(last.variants, { baseId: grammar.id, basePassed: false, seed: second.variants.seed, exhausted: true });

      const beforeReading = await ok(server, path(reading.id));
      assert.equal(beforeReading.variants.nextId, undefined);
      const afterReading = await ok(server, submit, command(beforeReading, reading.exercise.answers[0]));
      const readingVariant = await open(server, afterReading.variants.nextId);
      const readingKey = pilot.readingAnswers[readingVariant.block.exercise.ja.match(pilot.readingKey).groups.cue];
      const resolved = await ok(server, submit, command(readingVariant, readingKey));
      assert.equal(resolved.feedback.status, 'correct');
      assert.equal(resolved.variants.exhausted, true);

      assert.deepEqual(await ok(server, probe), initialCheck);
      assert.deepEqual(await ok(server, 'skill-progress'), initialSkills);
      const savedExport = await ok(server, 'progress/export');
      for (const key of ['attempts', 'memory', 'preferences', 'recovery', 'recoveryTransfers']) {
        assert.deepEqual(savedExport[key], initialExport[key]);
      }
      assert.equal(savedExport.recoveryPractice.attempts.length, (initialExport.recoveryPractice?.attempts.length ?? 0) + 5);
      const repaired = await ok(server, submit, command(await ok(server, path(grammar.id)), grammar.exercise.answers[0]));
      assert.deepEqual(repaired.recheck, { ...initialCheck.target, active: false });
      assert.ok(repaired.recheck.remaining > 0);
      assert.deepEqual(repaired.variants, { exhausted: true });
      restoredVariant = await ok(server, path(second.block.id));
    }

    await server.stop();
    const backup = join(workspace, 'backup');
    const restoredProfile = join(workspace, 'restored');
    await backupProfile(profile, backup);
    await restoreProfile(backup, restoredProfile);
    server = await launch(root, restoredProfile, '0', 'local');
    const restored = await ok(server, path(restoredVariant.block.id));
    assert.notEqual(restored.attemptContext, restoredVariant.attemptContext);
    assert.deepEqual(restored, { ...restoredVariant, attemptContext: restored.attemptContext });
    assert.equal((await call(server, submit, command(restoredVariant, '予定だった'))).status, 409);
  } finally {
    await server?.stop();
    await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
  }
});
