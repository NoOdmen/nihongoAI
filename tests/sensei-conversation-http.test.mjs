import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { launch } from '../scripts/qa-server.mjs';
import { backupProfile, restoreProfile } from '../lib/backup.mjs';

const root = resolve(import.meta.dirname, '..');
const path = 'sensei-conversation';
const content = JSON.parse(await readFile(join(root, 'knowledge', path + '.json'), 'utf8'));
const voices = JSON.parse(await readFile(join(root, 'knowledge', path + '-voices.json'), 'utf8'));

async function call(server, route, input) {
  const response = await fetch(server.url + '/api/' + route, input === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  });
  assert.equal(response.headers.get('cache-control'), 'no-store');
  return { status: response.status, data: await response.json() };
}

async function ok(server, route, input) {
  const { status, data } = await call(server, route, input);
  assert.equal(status, 200, JSON.stringify(data));
  return data;
}

function assertReopened(current, previous) {
  assert.notEqual(current.attemptContext, previous.attemptContext);
  assert.deepEqual(current, { ...previous, attemptContext: current.attemptContext });
}

test('Проверки общения скрывают подсказки и результаты до окончания каждого сценария', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-sensei-assessment-http-'));
  const profile = join(workspace, 'profile');
  const cafeRoute = path + '?mode=check-cafe';
  const meetingRoute = path + '?mode=check-meeting';
  const practiceRoute = path + '?mode=free';
  let server;
  const envelope = state => ({ attemptContext: state.attemptContext, profileId: state.profileId, version: state.scene.version, sessionId: state.session.id,
    stepId: state.step.id });
  const submit = (state, answer) => ({ ...envelope(state), action: 'submit', requestId: randomUUID(), answer, assisted: false });
  const assertBlind = state => {
    assert.equal(state.scene.assessment, true);
    assert.equal(state.scene.closing, null);
    assert.deepEqual(Object.keys(state.step.line).sort(), ['audio', 'voices']);
    assert.equal(Object.hasOwn(state.step.line.audio, 'transcript'), false);
    assert.equal(Object.hasOwn(state.step, 'hintLevel'), false);
    assert.equal(Object.hasOwn(state, 'feedback'), false);
    assert.equal(Object.hasOwn(state, 'assessmentReport'), false);
    assert.deepEqual(state.context, []);
    assert.equal(state.report, null);
  };
  try {
    server = await launch(root, profile);
    async function start(route) {
      const state = await ok(server, route);
      return ok(server, path, { attemptContext: state.attemptContext, profileId: state.profileId, version: state.scene.version, action: 'start',
        previousId: state.session?.id ?? null, requestId: randomUUID() });
    }
    const cafe = await start(cafeRoute);
    const meeting = await start(meetingRoute);
    const practice = await start(practiceRoute);
    assert.deepEqual([cafe.scene.id, meeting.scene.id], ['cafe-assessment', 'meeting-assessment']);
    assertBlind(cafe);
    assertBlind(meeting);
    assert.equal((await fetch(server.url + cafe.step.line.audio.url)).status, 200);
    const hints = { ...envelope(cafe), action: 'hint', level: 1 };
    assert.equal((await call(server, path, hints)).status, 403);
    assert.equal((await call(server, cafeRoute + '&' + new URLSearchParams({ hint: '1',
      sessionId: cafe.session.id, stepId: cafe.step.id }))).status, 403);
    assert.equal((await call(server, path, { ...hints, version: practice.scene.version })).status, 409);
    assert.equal((await call(server, path, { ...hints, action: 'practice', requestId: randomUUID() })).status, 403);
    const practiceHint = await ok(server, path, { ...envelope(practice), action: 'hint', level: 1 });
    assert.equal(practiceHint.step.hintLevel, 1);
    const practiceAfterHint = await ok(server, practiceRoute);
    const openingExport = await ok(server, 'progress/export');
    const ordinaryProjection = await ok(server, 'transfers');
    assert.deepEqual(openingExport.senseiConversation.attempts, []);

    const unavailable = await fetch(server.url + '/api/' + path + '/transcribe', { method: 'POST', headers: {
      'Content-Type': 'audio/wav', 'X-Nihongo-Profile-Id': cafe.profileId, 'X-Nihongo-Version': cafe.scene.version,
      'X-Nihongo-Session-Id': cafe.session.id, 'X-Nihongo-Step-Id': cafe.step.id,
    }, body: 'sample' });
    assert.equal(unavailable.status, 503);
    const first = submit(cafe, 'ホットコーヒーを二杯お願いします。');
    assert.equal((await call(server, path, { ...first, assisted: true })).status, 400);
    assert.equal((await call(server, path, { ...first, answer: '   ' })).status, 400);
    assert.deepEqual(await ok(server, 'progress/export'), openingExport);
    const [openedCafe, replay] = await Promise.all([ok(server, path, first), ok(server, path, first)]);
    assert.deepEqual(openedCafe, replay);
    assert.equal(openedCafe.step.id, 'takeaway');
    assertBlind(openedCafe);
    assert.equal((await call(server, path, { ...first, requestId: randomUUID() })).status, 409);

    const openedMeeting = await ok(server, path, submit(meeting, '東口で会いましょう。'));
    assertBlind(openedMeeting);
    const partial = (await ok(server, 'progress/export')).senseiConversation;
    assert.equal(partial.attempts.length, 2);
    assert.ok(partial.attempts.every(attempt => !Object.hasOwn(attempt, 'outcome')));
    await server.stop();
    server = await launch(root, profile);
    assert.equal((await call(server, path, submit(openedCafe, '持ち帰りでお願いします。'))).status, 409);
    const freshCafe = await ok(server, cafeRoute);
    const freshMeeting = await ok(server, meetingRoute);
    assertReopened(freshCafe, openedCafe);
    assertReopened(freshMeeting, openedMeeting);

    const third = await ok(server, path, submit(freshCafe, '持ち帰りでお願いします。'));
    assertBlind(third);
    assert.equal(third.step.id, 'no-sugar');
    const cafeDone = await ok(server, path, submit(third, '昼ご飯について少し考えています。'));
    assert.equal(cafeDone.step, null);
    assert.equal(cafeDone.session.status, 'completed');
    assert.deepEqual(cafeDone.assessmentReport.steps.map(({ status }) => status), ['confirmed', 'mismatch', 'review']);
    assert.equal(cafeDone.assessmentReport.sessionId, cafe.session.id);
    assert.ok(cafeDone.assessmentReport.steps.every(({ explanation }) => explanation));

    const confirm = await ok(server, path, submit(freshMeeting, '午後五時にしましょう。'));
    assertBlind(confirm);
    const meetingDone = await ok(server, path, submit(confirm, 'やっぱり午後四時にしましょう。それで大丈夫です。'));
    assert.deepEqual(meetingDone.assessmentReport.steps.map(({ status }) => status), ['confirmed', 'confirmed', 'mismatch']);
    assertReopened(await ok(server, practiceRoute), practiceAfterHint);
    const refreshed = await ok(server, 'transfers');
    assert.notEqual(refreshed.attemptContext, ordinaryProjection.attemptContext);
    assert.deepEqual(refreshed, { ...ordinaryProjection, attemptContext: refreshed.attemptContext });
    const archived = await ok(server, 'progress/export');
    assert.deepEqual(archived.attempts, openingExport.attempts);
    assert.deepEqual(archived.memory, openingExport.memory);
    assert.deepEqual(archived.senseiConversation.hints, openingExport.senseiConversation.hints);
    assert.deepEqual(archived.senseiConversation.attempts.map(({ outcome }) => outcome),
      ['accepted', 'accepted', 'retry', 'review', 'accepted', 'retry']);
    assert.deepEqual(await ok(server, cafeRoute), cafeDone);

    const next = await start(cafeRoute);
    assert.notEqual(next.session.id, cafeDone.session.id);
    assertBlind(next);
    assert.deepEqual(await ok(server, meetingRoute), meetingDone);
  } finally {
    await server?.stop();
    await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('Разбор открывает проверенные фразы для окончательных вариантов заказа и встречи', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-sensei-pronunciation-http-'));
  const profile = join(workspace, 'profile');
  const manifest = JSON.parse(await readFile(join(root, 'knowledge', 'sensei-pronunciation.json'), 'utf8'));
  const scenarios = [
    { mode: '', steps: [
      ['order-tea', 'アイスティーをください。', 'cafe-drink', 'iced-tea'],
      ['takeaway', '持ち帰りでお願いします。', 'cafe-service', 'takeaway'],
      ['no-sugar', '砂糖なしでお願いします。', 'cafe-sugar', 'without'],
    ] },
    { mode: 'free', steps: [
      ['order-tea', 'アイスティーをください。', 'cafe-drink', 'hot-coffee'],
      ['takeaway', '持ち帰りでお願いします。', 'cafe-service', 'here'],
      ['no-sugar', 'やっぱりホットコーヒーをお願いします。ここで飲みます。砂糖を入れてください。', 'cafe-sugar', 'with'],
    ] },
    { mode: 'meeting', steps: [
      ['meeting-place', '駅の前で会いましょう。', 'station-place', 'east-exit'],
      ['meeting-time', '午後四時に会いましょう。', 'station-time', '5'],
      ['meeting-confirmation', 'やっぱり東口で会いましょう。午後五時にしましょう。それで大丈夫です。', 'station-confirmation', 'confirmed'],
    ] },
  ];
  let server;
  try {
    server = await launch(root, profile);
    const pronunciation = await ok(server, 'phonetics');
    assert.equal(pronunciation.rhythmVersion, manifest.version);
    assert.deepEqual(pronunciation.rhythmExercises.map(item => item.id), manifest.exercises.map(item => item.id));
    const groups = new Map(pronunciation.rhythmExercises.map(group => [group.id, group]));
    for (const { id, words } of manifest.exercises) {
      const actual = groups.get(id);
      assert.equal(actual.kind, 'phrase-rhythm');
      assert.deepEqual(actual.words.map(word => word.id), words.map(word => word.id));
      for (const [index, word] of actual.words.entries()) {
        const source = words[index];
        assert.deepEqual(Object.keys(word).sort(), ['audio', 'id', 'meaning', 'playback', 'reading', 'source', 'surface']);
        assert.equal(word.surface, source.surface);
        assert.deepEqual(Object.keys(word.playback).sort(), ['0.75', '1', '1.15']);
        for (const [speed, variant] of Object.entries(word.playback)) {
          const reference = speed === '1' ? source.audio : source.playback[speed];
          assert.deepEqual(variant, { url: '/audio/' + reference.file, durationMs: reference.durationMs });
          const response = await fetch(server.url + variant.url);
          assert.equal(response.status, 200);
          assert.equal(response.headers.get('content-type'), 'audio/wav');
          assert.equal(createHash('sha256').update(Buffer.from(await response.arrayBuffer())).digest('hex'), reference.sha256);
        }
        assert.deepEqual(word.playback['1'], { url: word.audio.url, durationMs: word.audio.durationMs });
      }
    }

    const reports = new Map();
    for (const { mode, steps } of scenarios) {
      const route = mode ? path + '?mode=' + mode : path;
      const initial = await ok(server, route);
      assert.equal(initial.report, null);
      const envelope = { attemptContext: initial.attemptContext, profileId: initial.profileId, version: initial.scene.version };
      let state = await ok(server, path, { ...envelope, action: 'start', requestId: randomUUID(), previousId: null });
      for (const [index, [stepId, answer]] of steps.entries()) {
        assert.equal(state.step.id, stepId);
        assert.equal(state.report, null);
        state = await ok(server, path, { ...envelope, action: 'submit', requestId: randomUUID(),
          sessionId: state.session.id, stepId, answer, assisted: index === 1 });
        assert.equal(state.feedback.outcome, 'accepted', JSON.stringify(state.feedback));
      }
      assert.equal(state.session.status, 'completed');
      assert.deepEqual(state.report.steps.map(step => [step.stepId, step.pronunciation]),
        steps.map(([stepId, , exerciseId, key]) => {
          const wordId = exerciseId + '-' + key;
          return [stepId, { exerciseId, wordId, ja: groups.get(exerciseId).words.find(word => word.id === wordId).surface }];
        }));
      reports.set(route, state.report);
    }

    await server.stop();
    server = await launch(root, profile);
    for (const [route, report] of reports) {
      const current = (await ok(server, route)).report;
      assert.notEqual(current.attemptContext, report.attemptContext);
      assert.deepEqual(current, { ...report, attemptContext: current.attemptContext });
      reports.set(route, current);
    }
    const freeRoute = path + '?mode=free';
    const free = await ok(server, freeRoute);
    const next = await ok(server, path, { attemptContext: free.attemptContext, profileId: free.profileId, version: free.scene.version, action: 'start',
      previousId: free.session.id, requestId: randomUUID() });
    assert.equal(next.session.status, 'active');
    assert.deepEqual(next.report, reports.get(freeRoute));

    const before = await ok(server, 'progress/export');
    const sample = free.report.steps[0].pronunciation;
    const headers = { 'Content-Type': 'audio/wav', 'X-Nihongo-Profile-Id': free.profileId,
      'X-Nihongo-Version': pronunciation.rhythmVersion, 'X-Nihongo-Pair-Id': sample.exerciseId,
      'X-Nihongo-Word-Id': sample.wordId };
    const mode = (playback, speed) => ({ 'X-Nihongo-Playback': playback, 'X-Nihongo-Speed': speed });
    for (const [extra, expected] of [
      [{ 'X-Nihongo-Version': pronunciation.version }, 409],
      [{ 'X-Nihongo-Version': 'sensei-pronunciation-v1' }, 409],
      [{ 'X-Nihongo-Word-Id': 'station-time-5' }, 400],
      [{ 'X-Nihongo-Playback': 'after' }, 400],
      [{ 'X-Nihongo-Speed': '0.75' }, 400],
      [mode('after', '.75'), 400], [mode('after', '1.0'), 400], [mode('simultaneous', '2'), 400], [mode('repeat', '1'), 400],
      [{ 'X-Nihongo-Profile-Id': randomUUID() }, 409],
      [{}, 503],
      ...['after', 'simultaneous'].flatMap(playback => ['0.75', '1', '1.15'].map(rate => [mode(playback, rate), 503])),
    ]) {
      const response = await fetch(server.url + '/api/phonetics/compare', {
        method: 'POST', headers: { ...headers, ...extra }, body: Buffer.alloc(60),
      });
      assert.equal(response.status, expected);
    }
    assert.deepEqual(await ok(server, 'progress/export'), before);
  } finally {
    await server?.stop();
    await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('Длинные реплики раскрывают две проверенные части для каждого голоса', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-phrase-parts-http-'));
  const directory = join(workspace, 'profile');
  const manifest = JSON.parse(await readFile(join(root, 'knowledge', 'sensei-phrase-parts.json'), 'utf8'));
  const registered = new Map(manifest.lines.map(line => [line.id, line]));
  const checked = new Set();
  let server;
  try {
    server = await launch(root, directory);
    const baseline = await ok(server, 'progress/export');
    async function start(mode) {
      const currentPath = path + (mode ? '?mode=' + mode : '');
      const current = await ok(server, currentPath);
      const envelope = { attemptContext: current.attemptContext, profileId: current.profileId, version: current.scene.version };
      const state = await ok(server, path, { ...envelope, action: 'start', requestId: randomUUID(), previousId: null });
      let next = state.step;
      const turn = async (stepId, answer) => {
        const result = await ok(server, path, { ...envelope, sessionId: state.session.id, stepId,
          attemptRevision: next.attemptRevision, action: 'submit', requestId: randomUUID(), answer, assisted: false });
        next = result.step;
        return result;
      };
      return { state, turn };
    }
    async function compare(id, line) {
      const expected = registered.get(id);
      assert.equal(line.audio.url, '/audio/' + expected.baseFile);
      assert.equal(line.voices.alternate.url, '/audio/' + expected.alternateFile);
      assert.equal(line.parts.length, 2);
      assert.equal(line.parts.map(part => part.ja).join(''), line.ja);
      assert.deepEqual(line.parts.map(part => part.id), ['part-1', 'part-2']);
      const before = await ok(server, 'progress/export');
      for (const [index, part] of line.parts.entries()) {
        assert.deepEqual(Object.keys(part).sort(), ['audio', 'id', 'ja', 'voices']);
        const source = expected.parts[index];
        assert.equal(part.ja, source.ja);
        for (const [recording, spec] of [[part.audio, source.audio], [part.voices.alternate, source.alternateAudio]]) {
          assert.deepEqual(recording, { url: '/audio/' + spec.file, durationMs: spec.durationMs, label: spec.label });
          const response = await fetch(server.url + recording.url);
          assert.equal(response.status, 200);
          assert.equal(response.headers.get('content-type'), 'audio/mpeg');
          assert.equal(createHash('sha256').update(Buffer.from(await response.arrayBuffer())).digest('hex'), spec.sha256);
        }
      }
      assert.deepEqual(await ok(server, 'progress/export'), before);
      checked.add(id);
    }

    const guided = await start();
    assert.equal(Object.hasOwn(guided.state.step.line, 'parts'), false);
    const guidedChoice = await guided.turn('order-tea', 'アイスティーをください。');
    await compare('cafe-takeaway', guidedChoice.step.line);

    const free = await start('free');
    const menu = await free.turn('order-tea', '何がありますか。');
    await compare('clarification-cafe-menu', menu.feedback.reply);
    const price = await free.turn('order-tea', 'いくらですか？');
    await compare('clarification-cafe-price', price.feedback.reply);
    const shortReply = await free.turn('order-tea', '持ち帰りできますか？');
    assert.equal(Object.hasOwn(shortReply.feedback.reply, 'parts'), false);
    const freeChoice = await free.turn('order-tea', 'アイスティーをください。');
    assert.deepEqual(freeChoice.step.line.parts, guidedChoice.step.line.parts);

    const meeting = await start('meeting');
    await compare('meeting-place', meeting.state.step.line);
    await compare('meeting-closing', meeting.state.scene.closing);
    const station = await meeting.turn('meeting-place', '終電は何時ですか？');
    await compare('clarification-meeting-station-info', station.feedback.reply);
    const meetingTime = await meeting.turn('meeting-place', '何時がいいですか？');
    await compare('clarification-meeting-time-options', meetingTime.feedback.reply);
    const chosenPlace = await meeting.turn('meeting-place', '駅の前で会いましょう。');
    await compare('meeting-time', chosenPlace.step.line);
    assert.deepEqual([...checked].sort(), [...registered.keys()].sort());

    const history = await ok(server, 'progress/export');
    assert.deepEqual(history.attempts, baseline.attempts);
    assert.deepEqual(history.memory, baseline.memory);
    const meetingState = await ok(server, path + '?mode=meeting');
    assert.equal(meetingState.step.id, 'meeting-time');
    assert.deepEqual(meetingState.context, [{ stepId: 'meeting-place', label: 'Перед станцией' }]);
  } finally {
    await server?.stop();
    await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('Каждое уточнение даёт обе локальные записи, не продвигая текущую реплику', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-clarification-audio-http-'));
  const directory = join(workspace, 'profile');
  const manifest = JSON.parse(await readFile(join(root, 'knowledge', 'sensei-clarification-audio.json'), 'utf8'));
  const samples = [
    ['free', 'order-tea', [
      ['cafe-menu', '何がありますか。'], ['cafe-here', 'ここで飲めますか？'],
      ['cafe-takeaway', '持ち帰りできますか？'], ['cafe-sugar', '砂糖なしにできますか？'],
      ['cafe-price', 'いくらですか？'], ['cafe-has-iced-tea', 'アイスティーはありますか？'],
      ['cafe-has-hot-tea', 'ホットティーはありますか？'], ['cafe-has-iced-coffee', 'アイスコーヒーはありますか？'],
      ['cafe-has-hot-coffee', 'ホットコーヒーはありますか？'],
    ], 'アイスティーをください。'],
    ['meeting', 'meeting-place', [
      ['meeting-station-info', '終電は何時ですか？'], ['meeting-place-options', '待ち合わせ場所はどこですか？'],
      ['meeting-east-exit', '東口はありますか？'], ['meeting-station-front', '駅の前で会えますか？'],
      ['meeting-time-options', '何時がいいですか？'],
    ], '駅の前で会いましょう。'],
  ];
  assert.deepEqual(manifest.lines.map(line => line.id), samples.flatMap(([, , questions]) => questions.map(([id]) => id)));
  let server;
  try {
    server = await launch(root, directory);
    const baseline = await ok(server, 'progress/export');
    for (const [mode, stepId, questions, chosen] of samples) {
      const currentPath = path + '?mode=' + mode;
      const initial = await ok(server, currentPath);
      assert.equal(initial.voice.transcription, false);
      const envelope = { attemptContext: initial.attemptContext, profileId: initial.profileId, version: initial.scene.version };
      const started = await ok(server, path, { ...envelope, action: 'start', requestId: randomUUID(), previousId: null });
      let attemptRevision = started.step.attemptRevision;
      function turn(answer) {
        return { ...envelope, sessionId: started.session.id, stepId, attemptRevision, action: 'submit', requestId: randomUUID(), answer, assisted: false };
      }
      let earlier;
      for (const [id, question] of questions) {
        const request = turn(question);
        earlier ??= request;
        const state = await ok(server, path, request);
        attemptRevision = state.step.attemptRevision;
        assert.equal(state.feedback.outcome, 'review');
        assert.equal(state.feedback.assisted, false);
        assert.equal(state.step.id, stepId);
        assert.deepEqual(state.context, []);
        const { ja, ru, audio, voices: replyVoices } = state.feedback.reply;
        const registered = manifest.lines.find(item => item.id === id);
        assert.deepEqual([ja, ru], [registered.ja, registered.ru]);
        assert.equal(Object.keys(replyVoices).length, 1);
        assert.equal(Object.hasOwn(state.feedback, 'replyId'), false);
        const afterQuestion = await ok(server, 'progress/export');
        for (const [publicAudio, spec] of [[audio, registered.audio], [replyVoices.alternate, registered.alternateAudio]]) {
          assert.deepEqual(publicAudio, { url: '/audio/' + spec.file, durationMs: spec.durationMs, label: spec.label });
          const response = await fetch(server.url + publicAudio.url);
          assert.equal(response.status, 200);
          assert.equal(response.headers.get('content-type'), 'audio/mpeg');
          assert.equal(createHash('sha256').update(Buffer.from(await response.arrayBuffer())).digest('hex'), spec.sha256);
        }
        assert.deepEqual(await ok(server, 'progress/export'), afterQuestion);
        assert.deepEqual(await ok(server, path, request), state);
        assert.deepEqual(await ok(server, 'progress/export'), afterQuestion);
      }
      const unsupported = await ok(server, path, turn('花の写真を見せてください。'));
      attemptRevision = unsupported.step.attemptRevision;
      assert.equal(unsupported.feedback.outcome, 'review');
      assert.equal(Object.hasOwn(unsupported.feedback, 'reply'), false);
      const advanced = await ok(server, path, turn(chosen));
      assert.notEqual(advanced.step.id, stepId);
      const old = await ok(server, path, earlier);
      assert.equal(old.step.id, advanced.step.id);
      assert.equal(Object.hasOwn(old.feedback, 'reply'), false);
    }
    const history = await ok(server, 'progress/export');
    assert.deepEqual(history.attempts, baseline.attempts);
    assert.deepEqual(history.memory, baseline.memory);
    const { attempts } = history.senseiConversation;
    assert.equal(attempts.filter(item => item.outcome === 'review').length, manifest.lines.length + 2);
    assert.equal(attempts.filter(item => item.outcome === 'accepted').length, 2);
    assert.ok(attempts.every(item => !Object.hasOwn(item, 'reply') && !Object.hasOwn(item, 'answer')));
  } finally {
    await server?.stop();
    await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('Встреча сохраняет место, время и исправление отдельно от кафе и открывает свой разбор', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-sensei-meeting-http-'));
  const directory = join(workspace, 'profile');
  const meetingRoute = path + '?mode=meeting';
  let server;
  try {
    server = await launch(root, directory);
    const baseline = await ok(server, 'progress/export');
    const plain = await ok(server, path);
    const meeting = await ok(server, meetingRoute);
    assert.equal(meeting.scene.id, 'station-meeting');
    assert.equal(meeting.scene.version, 'sensei-meeting-v1');
    assert.equal(meeting.scene.stepCount, 3);
    assert.deepEqual(meeting.context, []);
    assert.equal(meeting.session, null);
    assert.equal(meeting.report, null);

    async function start(state) {
      return ok(server, path, { attemptContext: state.attemptContext, profileId: state.profileId, version: state.scene.version, action: 'start',
        requestId: randomUUID(), previousId: state.session?.id ?? null });
    }
    const cafe = await start(plain);
    const opening = await start(meeting);
    assert.equal(opening.step.id, 'meeting-place');
    assert.notEqual(opening.session.id, cafe.session.id);
    assert.notEqual(opening.step.line.audio.url, cafe.step.line.audio.url);
    assert.equal(Object.hasOwn(opening.step, 'answers'), false);
    for (const audio of [opening.step.line.audio, opening.step.line.voices.alternate, opening.scene.closing.audio]) {
      const response = await fetch(server.url + audio.url);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('content-type'), 'audio/mpeg');
      const served = Buffer.from(await response.arrayBuffer());
      const bundled = await readFile(join(root, 'public', audio.url.slice(1)));
      assert.deepEqual(served, bundled);
    }
    assert.deepEqual(opening.voice.voices.map(voice => voice.id), ['standard', 'alternate']);
    const envelope = { attemptContext: opening.attemptContext, profileId: opening.profileId, version: meeting.scene.version, sessionId: opening.session.id };
    const hint = stepId => new URLSearchParams({ hint: '1', attemptContext: envelope.attemptContext, sessionId: envelope.sessionId, stepId });
    assert.equal(typeof (await ok(server, meetingRoute + '&' + hint('meeting-place'))).hint, 'string');
    assert.equal((await call(server, path + '?' + hint('meeting-place'))).status, 409);
    const openingVoice = { ...envelope, stepId: 'meeting-place', streamId: randomUUID(), action: 'start', language: 'ja' };
    assert.equal((await call(server, path + '/stream', openingVoice)).status, 503);
    assert.equal((await call(server, path + '/stream', { ...openingVoice, version: cafe.scene.version })).status, 409);

    function submission(stepId, answer, assisted = false) {
      return { ...envelope, action: 'submit', requestId: randomUUID(), stepId, answer, assisted };
    }
    const question = submission('meeting-place', '東口はありますか？');
    const clarification = await ok(server, path, question);
    assert.equal(clarification.feedback.outcome, 'review');
    assert.match(clarification.feedback.reply.ja, /東口/u);
    assert.match(clarification.feedback.reply.ru, /восточного выхода/u);
    assert.equal(clarification.step.id, 'meeting-place');
    assert.deepEqual(clarification.context, []);
    const place = submission('meeting-place', '駅の前で会いましょう。');
    place.attemptRevision = clarification.step.attemptRevision;
    const expectedPlace = [{ stepId: 'meeting-place', label: 'Перед станцией' }];
    const acceptedPlace = await ok(server, path, { ...place, facts: { meetingPlace: 'east-exit' } });
    assert.equal(acceptedPlace.step.id, 'meeting-time');
    assert.deepEqual(acceptedPlace.context, expectedPlace);
    assert.equal((await call(server, path + '/stream', openingVoice)).status, 409);
    const time = submission('meeting-time', '午後四時に会いましょう。', true);
    const withTime = await ok(server, path, time);
    assert.equal(withTime.step.id, 'meeting-confirmation');
    assert.deepEqual(withTime.context, [...expectedPlace, { stepId: 'meeting-time', label: '16:00' }]);

    await server.stop();
    server = await launch(root, directory);
    const restored = await ok(server, meetingRoute);
    envelope.attemptContext = restored.attemptContext;
    assert.deepEqual(restored.context, withTime.context);
    assert.deepEqual(restored.session, withTime.session);
    assertReopened(await ok(server, path), cafe);
    assert.equal((await ok(server, path + '?mode=free')).session, null);

    const correction = submission('meeting-confirmation', 'やっぱり午後五時にしましょう。それで大丈夫です。');
    const [closed, replay] = await Promise.all([ok(server, path, correction), ok(server, path, correction)]);
    assert.deepEqual(closed, replay);
    assert.equal(closed.session.status, 'completed');
    assert.deepEqual(closed.context, [...expectedPlace, { stepId: 'meeting-time', label: '17:00' },
      { stepId: 'meeting-confirmation', label: 'Встреча подтверждена' }]);
    assert.deepEqual((await ok(server, path, { ...time, attemptContext: restored.attemptContext })).context, closed.context);
    assert.deepEqual(closed.report.steps.map(step => [step.stepId, step.confirmed, step.unassessed]), [
      ['meeting-place', 'assisted', 1], ['meeting-time', 'assisted', 0], ['meeting-confirmation', 'independent', 0],
    ]);
    assert.deepEqual(closed.report.context, closed.context);
    assert.deepEqual(closed.report.practice.map(item => item.id), ['meeting-review-place', 'meeting-review-time']);
    const practice = { ...envelope, action: 'practice', requestId: randomUUID(), itemId: 'meeting-review-time',
      attemptContext: closed.report.attemptContext, attemptRevision: 0, optionId: 'option-1' };
    assert.equal((await call(server, path, { ...practice, itemId: 'cafe-review-service' })).status, 409);
    assert.equal((await ok(server, path, practice)).practiceFeedback.correct, true);
    const scheduled = (await ok(server, 'transfers')).schedule.filter(item => item.senseiTransfer);
    assert.deepEqual(scheduled.map(item => [item.senseiTransfer, item.status]), [
      ['sensei-transfer-meeting-place', 'waiting'], ['sensei-transfer-meeting-time', 'waiting'],
    ]);
    assert.equal(scheduled[1].exerciseId, 'sensei-transfer-meeting-time-' + opening.session.id);

    const history = await ok(server, 'progress/export');
    assert.deepEqual(history.attempts, baseline.attempts);
    assert.deepEqual(history.memory, baseline.memory);
    assert.equal(history.senseiConversation.attempts.length, 4);
    assert.deepEqual(history.senseiConversation.sessions.find(session => session.id === opening.session.id).facts,
      { meetingPlace: 'station-front', meetingTime: 5, meetingConfirmed: 'confirmed' });
    assert.equal(Object.hasOwn(history.senseiConversation.sessions.find(session => session.id === cafe.session.id), 'facts'), false);
    for (const raw of [question.answer, place.answer, time.answer, correction.answer]) assert.ok(!JSON.stringify(history).includes(raw));
  } finally {
    await server?.stop();
    await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('Разбор отличает помощь, повтор и отсутствие оценки, а практика переживает повторную доставку', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-conversation-review-http-'));
  const directory = join(workspace, 'profile');
  let server;
  try {
    server = await launch(root, directory);
    const baseline = await ok(server, 'progress/export');
    const { attemptContext: sceneContext, profileId, scene: { version }, report } = await ok(server, path);
    assert.equal(report, null);
    const envelope = { profileId, version, attemptContext: sceneContext };
    const start = previousId => ({ ...envelope, action: 'start', requestId: randomUUID(), previousId });
    const { session: { id: sessionId } } = await ok(server, path, start(null));
    const respond = (stepId, answer, assisted = false, attemptRevision = 0) => ok(server, path, {
      ...envelope, action: 'submit', requestId: randomUUID(), sessionId, stepId, answer, assisted, attemptRevision,
    });
    let attemptContext;
    const practice = (itemId, optionId, attemptRevision = 0) => ({
      attemptContext, attemptRevision,
      profileId, version, action: 'practice', requestId: randomUUID(), sessionId, itemId, optionId,
    });
    const drink = 'cafe-review-drink';
    assert.equal((await call(server, path, practice(drink, 'option-1'))).status, 409);
    assert.equal((await respond('order-tea', 'ホットティーをください。')).feedback.outcome, 'retry');
    assert.equal((await call(server, path, { ...envelope, action: 'submit', requestId: randomUUID(), sessionId,
      stepId: 'order-tea', answer: 'ホットティーをください。', assisted: false, attemptRevision: 0 })).status, 409);
    assert.equal((await respond('order-tea', 'アイスティーをください。', false, 1)).report, null);
    assert.equal((await respond('takeaway', '持ち帰りでお願いします。', true)).report, null);
    assert.equal((await respond('no-sugar', '砂糖について詳しく教えていただけませんか。')).feedback.outcome, 'review');
    const finished = await respond('no-sugar', '砂糖はいりません。', false, 1);
    const completeReport = finished.report;
    attemptContext = completeReport.attemptContext;
    assert.equal(completeReport.sessionId, sessionId);
    assert.ok(Number.isFinite(Date.parse(completeReport.completedAt)));
    assert.deepEqual(completeReport.context, finished.context);
    assert.deepEqual(completeReport.steps.map(({ stepId, confirmed, retries, unassessed }) =>
      ({ stepId, confirmed, retries, unassessed })), [
      { stepId: 'order-tea', confirmed: 'independent', retries: 1, unassessed: 0 },
      { stepId: 'takeaway', confirmed: 'assisted', retries: 0, unassessed: 0 },
      { stepId: 'no-sugar', confirmed: 'independent', retries: 0, unassessed: 1 },
    ]);
    assert.deepEqual(completeReport.practice.map(item => item.id), [drink, 'cafe-review-service']);
    for (const item of completeReport.practice) {
      assert.equal(item.attempts, 0);
      assert.equal(item.passed, false);
      assert.deepEqual(Object.keys(item).sort(), ['attempts', 'id', 'options', 'passed', 'prompt', 'stepId']);
      for (const option of item.options) assert.deepEqual(Object.keys(option).sort(), ['id', 'text']);
    }
    assert.equal((await ok(server, path + '?mode=free')).report, null);
    const freeVersion = (await ok(server, path + '?mode=free')).scene.version;
    assert.equal((await call(server, path, { ...practice(drink, 'option-1'), version: freeVersion })).status, 409);
    assert.equal((await call(server, path, practice('cafe-review-sugar', 'option-1'))).status, 409);
    assert.equal((await call(server, path, practice(drink, 'option-invalid'))).status, 400);

    const wrongChoice = practice(drink, 'option-1');
    const [wrong, replayWrong] = await Promise.all([ok(server, path, wrongChoice), ok(server, path, wrongChoice)]);
    assert.deepEqual(wrong, replayWrong);
    assert.equal(wrong.practiceFeedback.correct, false);
    assert.equal(wrong.practiceFeedback.attempts, 1);
    assert.equal(wrong.practiceFeedback.passed, false);
    assert.equal((await call(server, path, { ...wrongChoice, optionId: 'option-2' })).status, 409);
    assert.equal((await call(server, path, practice(drink, 'option-1'))).status, 409);
    assert.equal((await call(server, path, practice(drink, 'option-2'))).status, 409);
    const correctChoice = practice(drink, 'option-2', 1);
    const right = await ok(server, path, correctChoice);
    assert.equal(right.practiceFeedback.correct, true);
    assert.equal(right.practiceFeedback.attempts, 2);
    assert.equal(right.practiceFeedback.passed, true);
    const passed = right.report.practice.find(item => item.id === drink);
    assert.equal(passed.passed, true);
    assert.equal(passed.explanation, right.practiceFeedback.explanation);
    assert.match(right.practiceFeedback.explanation, /[а-я]/iu);
    const earlyReplay = await ok(server, path, wrongChoice);
    assert.equal(earlyReplay.practiceFeedback.correct, false);
    assert.equal(earlyReplay.practiceFeedback.attempts, 2);
    assert.equal(earlyReplay.practiceFeedback.passed, true);
    assert.deepEqual(earlyReplay.report, right.report);
    assert.equal((await call(server, path, practice(drink, 'option-2'))).status, 409);

    await server.stop();
    server = await launch(root, directory);
    const reopened = (await ok(server, path)).report;
    assert.notEqual(reopened.attemptContext, attemptContext);
    assert.equal((await call(server, path, practice('cafe-review-service', 'option-1'))).status, 409);
    assert.equal((await call(server, path, correctChoice)).status, 409);
    attemptContext = reopened.attemptContext;
    envelope.attemptContext = (await ok(server, path)).attemptContext;
    assert.deepEqual(reopened, { ...right.report, attemptContext });
    assert.deepEqual(await ok(server, path, { ...correctChoice, attemptContext }), { ...right, report: reopened });
    const next = await ok(server, path, start(sessionId));
    assert.equal(next.session.status, 'active');
    assert.deepEqual(next.report, reopened);
    assert.deepEqual((await ok(server, path)).report, reopened);
    const continued = await ok(server, path, practice('cafe-review-service', 'option-1'));
    assert.equal(continued.sessionId, sessionId);
    assert.equal((await ok(server, path)).session.id, next.session.id);

    const history = await ok(server, 'progress/export');
    assert.deepEqual(history.attempts, baseline.attempts);
    assert.deepEqual(history.memory, baseline.memory);
    assert.equal(history.senseiConversation.attempts.length, 5);
    const practiceHistory = history.senseiConversation.practiceAttempts;
    assert.deepEqual(practiceHistory.map(row => row.sessionId), [sessionId, sessionId, sessionId]);
    assert.deepEqual(practiceHistory.slice(0, 2).map(row => row.correct), [false, true]);
    assert.ok(practiceHistory.every(row => !Object.hasOwn(row, 'optionId')));
  } finally {
    await server?.stop();
    await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('Свободный заказ сохраняет исправленные детали, проясняет вопросы и изолирует обычный разговор', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-free-order-http-'));
  const directory = join(workspace, 'profile');
  const route = path + '?mode=free';
  let server;
  try {
    server = await launch(root, directory);
    const baseline = await ok(server, 'progress/export');
    const guided = await ok(server, path);
    const initial = await ok(server, route);
    assert.equal(initial.scene.id, 'tea-free-order');
    assert.equal(initial.scene.version, 'sensei-conversation-free-v1');
    assert.equal(initial.scene.stepCount, 3);
    assert.deepEqual(initial.context, []);
    assert.equal(initial.session, null);
    assert.equal((await call(server, path + '?mode=other')).status, 400);

    async function start(state) {
      const { attemptContext, profileId, scene: { version } } = state;
      return ok(server, path, { attemptContext, profileId, version, action: 'start', requestId: randomUUID(),
        previousId: state.session?.id ?? null });
    }
    const guidedOpening = await start(guided);
    const opening = await start(initial);
    assert.notEqual(opening.session.id, guidedOpening.session.id);
    assert.equal(opening.step.id, 'order-tea');
    assert.equal(opening.step.line.voices.alternate.url, guidedOpening.step.line.voices.alternate.url);
    assert.deepEqual(await ok(server, path), guidedOpening);
    const envelope = { attemptContext: opening.attemptContext, profileId: opening.profileId, version: opening.scene.version, sessionId: opening.session.id };
    const hint = stepId => new URLSearchParams({ hint: '1', attemptContext: envelope.attemptContext, sessionId: envelope.sessionId, stepId });
    assert.equal(typeof (await ok(server, route + '&' + hint('order-tea'))).hint, 'string');
    assert.equal((await call(server, path + '?' + hint('order-tea'))).status, 409);
    assert.equal((await call(server, route + '&' + hint('takeaway'))).status, 409);

    function submission(stepId, answer) {
      return { ...envelope, action: 'submit', requestId: randomUUID(), stepId, answer, assisted: false };
    }
    const asking = submission('order-tea', '何がありますか。');
    const menu = await ok(server, path, asking);
    assert.equal(menu.feedback.outcome, 'review');
    assert.match(menu.feedback.reply.ja, /アイスコーヒー/u);
    assert.match(menu.feedback.reply.ru, /кофе/u);
    assert.equal(menu.step.id, 'order-tea');
    assert.deepEqual(menu.context, []);
    assert.deepEqual(await ok(server, path, asking), menu);

    const order = submission('order-tea', '温かい紅茶を二杯お願いします。');
    order.attemptRevision = menu.step.attemptRevision;
    const openingVoice = { ...envelope, stepId: 'order-tea', streamId: randomUUID(), action: 'start', language: 'ja' };
    assert.equal((await call(server, path + '/stream', openingVoice)).status, 503);
    assert.equal((await call(server, path + '/stream', { ...openingVoice, version: guided.scene.version })).status, 409);
    const first = await ok(server, path, { ...order, facts: { drink: 'hot-coffee' } });
    assert.equal(first.step.id, 'takeaway');
    assert.match(first.context[0].label, /Горячий чай|Горячий чёрный чай/u);
    assert.match(first.context[0].label, /2/u);
    assert.equal((await call(server, path + '/stream', openingVoice)).status, 409);
    assert.equal((await call(server, route + '&' + hint('order-tea'))).status, 409);

    const forHere = await ok(server, path, submission('takeaway', '店内でお願いします。'));
    assert.equal(forHere.step.id, 'no-sugar');
    assert.ok(forHere.context.some(entry => entry.label === 'В кафе'));
    const clarify = await ok(server, path, submission('no-sugar', '砂糖について詳しく教えていただけませんか。'));
    assert.equal(clarify.feedback.outcome, 'review');
    assert.equal(clarify.step.id, 'no-sugar');
    assert.deepEqual(clarify.context, forHere.context);

    await server.stop();
    server = await launch(root, directory);
    const restored = await ok(server, route);
    envelope.attemptContext = restored.attemptContext;
    assert.equal(restored.profileId, opening.profileId);
    assert.deepEqual(restored.context, forHere.context);
    assert.deepEqual(restored.session, forHere.session);
    assertReopened(await ok(server, path), guidedOpening);

    const last = submission('no-sugar', 'やっぱりアイスコーヒーにしてください。砂糖なしでお願いします。');
    last.attemptRevision = restored.step.attemptRevision;
    const [closed, replay] = await Promise.all([ok(server, path, last), ok(server, path, last)]);
    assert.deepEqual(closed, replay);
    assert.equal(closed.session.status, 'completed');
    assert.deepEqual(closed.context.map(entry => entry.label), ['Холодный кофе × 2', 'В кафе', 'Без сахара']);
    assert.deepEqual(closed.report.context, closed.context);
    assert.deepEqual(closed.report.practice.map(item => item.id), ['cafe-review-drink']);
    assert.equal(closed.report.steps.find(step => step.stepId === 'order-tea').unassessed, 1);
    assert.equal(closed.report.steps.find(step => step.stepId === 'no-sugar').unassessed, 1);
    assert.deepEqual((await ok(server, path, { ...order, attemptContext: restored.attemptContext })).context, closed.context);
    assert.equal((await call(server, path, { ...last, answer: '砂糖を入れてください。' })).status, 409);

    const history = await ok(server, 'progress/export');
    assert.deepEqual(history.attempts, baseline.attempts);
    assert.deepEqual(history.memory, baseline.memory);
    const [guidedSession, freeSession] = history.senseiConversation.sessions;
    assert.equal(Object.hasOwn(guidedSession, 'facts'), false);
    assert.deepEqual(freeSession.facts, { drink: 'iced-coffee', quantity: 2, service: 'here', sugar: 'without' });
    assert.equal(history.senseiConversation.attempts.length, 5);
    for (const raw of [asking.answer, order.answer, last.answer]) assert.ok(!JSON.stringify(history).includes(raw));

    const restart = await start(closed);
    assert.notEqual(restart.session.id, closed.session.id);
    assert.deepEqual(restart.context, []);
  } finally {
    await server?.stop();
    await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('Два уровня подсказок переживают восстановление и учитываются независимо от вкладки', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-sensei-hints-http-'));
  const directory = join(workspace, 'profile');
  const backup = join(workspace, 'backup');
  const restored = join(workspace, 'restored');
  const meetingRoute = path + '?mode=meeting';
  let server;
  try {
    server = await launch(root, directory);
    async function start(route) {
      const { attemptContext, profileId, scene: { version } } = await ok(server, route);
      return ok(server, path, { attemptContext, profileId, version, action: 'start', previousId: null, requestId: randomUUID() });
    }
    const opening = await start(meetingRoute);
    const cafe = await start(path);
    const envelope = { attemptContext: opening.attemptContext, profileId: opening.profileId, version: opening.scene.version, sessionId: opening.session.id,
      stepId: opening.step.id };
    const hint = level => ({ ...envelope, action: 'hint', level });
    assert.equal(opening.step.hintLevel, 0);
    assert.ok(!Object.hasOwn(opening, 'hint'));
    assert.equal((await call(server, path, hint('1'))).status, 400);
    assert.equal((await call(server, path, hint(2))).status, 409);
    assert.equal((await call(server, path, { ...hint(1), profileId: randomUUID() })).status, 409);
    assert.equal((await call(server, path, { ...hint(1), sessionId: cafe.session.id })).status, 409);
    assert.equal((await call(server, path, { ...hint(1), stepId: 'meeting-time' })).status, 409);
    const before = await ok(server, 'progress/export');
    assert.ok(!Object.hasOwn(before.senseiConversation, 'hints'));

    const first = await ok(server, path, hint(1));
    assert.equal(first.step.hintLevel, 1);
    assert.ok(first.hint);
    const [second, repeated] = await Promise.all([ok(server, path, hint(2)), ok(server, path, hint(2))]);
    assert.deepEqual(second, repeated);
    assert.equal(second.step.hintLevel, 2);
    assert.notEqual(second.hint, first.hint);
    assert.deepEqual(second.session, opening.session);
    assert.equal((await ok(server, path, hint(1))).hint, first.hint);
    assert.deepEqual(await ok(server, path), cafe);
    const history = await ok(server, 'progress/export');
    assert.deepEqual(history.attempts, before.attempts);
    assert.deepEqual(history.memory, before.memory);
    assert.deepEqual(history.senseiConversation.attempts, []);
    assert.deepEqual(history.senseiConversation.hints.map(({ sessionId, stepId, level }) => [sessionId, stepId, level]),
      [1, 2].map(level => [envelope.sessionId, envelope.stepId, level]));
    assert.ok(!JSON.stringify(history).includes(second.hint));

    await backupProfile(directory, backup);
    await restoreProfile(backup, restored);
    await server.stop();
    server = await launch(root, restored);
    assert.deepEqual(await ok(server, 'progress/export'), history);
    const resumed = await ok(server, meetingRoute);
    assert.equal(resumed.step.hintLevel, 2);
    assert.ok(!Object.hasOwn(resumed, 'hint') && !Object.hasOwn(resumed.step, 'hint'));
    assert.deepEqual(resumed.session, opening.session);
    const request = { ...envelope, action: 'submit', requestId: randomUUID(), answer: '駅の前で会いましょう。', assisted: false };
    assert.notEqual(resumed.attemptContext, opening.attemptContext);
    assert.equal((await call(server, path, request)).status, 409);
    assert.equal((await call(server, path, hint(1))).status, 409);
    const staleHint = new URLSearchParams({ hint: '1', sessionId: cafe.session.id, stepId: cafe.step.id,
      attemptContext: cafe.attemptContext });
    assert.equal((await call(server, path + '?' + staleHint)).status, 409);
    assert.equal((await call(server, path, { ...envelope, action: 'start', previousId: opening.session.id,
      requestId: randomUUID() })).status, 409);
    assert.deepEqual(await ok(server, 'progress/export'), history);
    envelope.attemptContext = resumed.attemptContext;
    request.attemptContext = resumed.attemptContext;
    const accepted = await ok(server, path, request);
    assert.equal(accepted.feedback.assisted, true);
    assert.equal(accepted.feedback.outcome, 'accepted');
    assert.equal(accepted.step.hintLevel, 0);
    assert.deepEqual(await ok(server, path, request), accepted);
    assert.equal((await call(server, path, { ...request, assisted: true })).status, 409);
    assert.equal((await call(server, path, hint(2))).status, 409);
    const finalHistory = await ok(server, 'progress/export');
    assert.deepEqual(finalHistory.senseiConversation.hints, history.senseiConversation.hints);
    assert.equal(finalHistory.senseiConversation.attempts.length, 1);
    assert.equal(finalHistory.senseiConversation.attempts[0].assisted, true);
  } finally {
    await server?.stop();
    await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('Разговор проходит три реплики, переживает перезапуск и хранит границы голосового шага', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-conversation-http-'));
  const directory = join(workspace, 'profile');
  let server, peer;
  try {
    server = await launch(root, directory);
    const baseline = await ok(server, 'progress/export');
    const initial = await ok(server, path);
    const { profileId, scene: { version } } = initial;
    assert.equal(initial.session, null);
    assert.equal(initial.step, null);
    assert.equal(initial.scene.stepCount, 3);
    assert.deepEqual(initial.context, []);
    assert.equal(initial.voice.transcription, false);
    assert.deepEqual(initial.voice.languages, ['ja', 'ru', 'mixed']);
    assert.deepEqual(initial.voice.voices.map(voice => voice.id), ['standard', 'alternate']);
    assert.deepEqual(await ok(server, 'progress/export'), baseline);

    const envelope = { profileId, version, attemptContext: initial.attemptContext };
    const start = { ...envelope, action: 'start', requestId: randomUUID(), previousId: null };
    const [opening, startReplay] = await Promise.all([ok(server, path, start), ok(server, path, start)]);
    assert.deepEqual(opening, startReplay);
    assert.deepEqual(opening.session, { id: start.requestId, status: 'active', stepIndex: 0 });
    assert.equal(opening.step.id, 'order-tea');
    const alternate = opening.step.line.voices.alternate;
    const [openingAudio] = voices.voices[0].lines;
    assert.equal(alternate.durationMs, openingAudio.audio.durationMs);
    assert.equal(alternate.url, '/audio/' + openingAudio.audio.file);
    const alternateResponse = await fetch(server.url + alternate.url);
    assert.equal(alternateResponse.status, 200);
    assert.equal(alternateResponse.headers.get('content-type'), 'audio/mpeg');
    assert.equal(createHash('sha256').update(Buffer.from(await alternateResponse.arrayBuffer())).digest('hex'),
      openingAudio.audio.sha256);
    assert.equal(Object.hasOwn(opening.step, 'answers'), false);
    assert.equal(Object.hasOwn(opening.step, 'hint'), false);
    assert.equal((await call(server, path, { ...start, requestId: randomUUID() })).status, 409);

    const currentHint = stepId => path + '?' + new URLSearchParams({ hint: '1', attemptContext: envelope.attemptContext, sessionId: start.requestId, stepId });
    assert.equal((await call(server, currentHint('no-sugar'))).status, 409);
    assert.equal(typeof (await ok(server, currentHint('order-tea'))).hint, 'string');
    const snapshotAfterHint = await ok(server, 'progress/export');
    assert.equal(snapshotAfterHint.senseiConversation.attempts.length, 0);

    function recognize(stepId, extra = {}) {
      return fetch(server.url + '/api/' + path + '/transcribe', {
        method: 'POST', headers: {
          'Content-Type': 'audio/webm', 'X-Nihongo-Profile-Id': profileId, 'X-Nihongo-Version': version,
          'X-Nihongo-Session-Id': start.requestId, 'X-Nihongo-Step-Id': stepId, ...extra,
        }, body: 'sample',
      });
    }
    assert.equal((await recognize('order-tea', { Origin: 'https://other.invalid' })).status, 403);
    assert.equal((await recognize('order-tea', { 'X-Nihongo-Profile-Id': randomUUID() })).status, 409);
    assert.equal((await recognize('order-tea', { 'X-Nihongo-Session-Id': 'missing' })).status, 400);
    assert.equal((await recognize('order-tea', { 'X-Nihongo-Voice-Language': 'auto' })).status, 400);
    assert.equal((await recognize('order-tea', { 'X-Nihongo-Voice-Language': 'ru' })).status, 503);
    assert.equal((await recognize('no-sugar')).status, 409);
    assert.equal((await recognize('order-tea', { 'Content-Type': 'application/json' })).status, 415);
    assert.equal((await recognize('order-tea')).status, 503);
    assert.deepEqual(await ok(server, 'progress/export'), snapshotAfterHint);

    function submit(stepId, answer, assisted = false) {
      return { ...envelope, action: 'submit', requestId: randomUUID(), sessionId: start.requestId,
        stepId, answer, assisted };
    }
    assert.equal((await call(server, path, submit('takeaway', '持ち帰りでお願いします。'))).status, 409);
    const unrecognized = '紅茶の葉についてもう少し教えていただけませんか。';
    const needsReview = await ok(server, path, submit('order-tea', unrecognized));
    assert.equal(needsReview.feedback.outcome, 'review');
    assert.equal(needsReview.step.attemptRevision, 1);
    assert.equal((await call(server, path, submit('order-tea', unrecognized))).status, 409);
    assert.equal(needsReview.step.id, 'order-tea');
    assert.equal(needsReview.context.length, 0);
    const order = submit('order-tea', 'アイスティーをください。', true);
    order.attemptRevision = needsReview.step.attemptRevision;
    const [taken, retry] = await Promise.all([ok(server, path, order), ok(server, path, order)]);
    assert.deepEqual(taken, retry);
    assert.equal(taken.feedback.assisted, true);
    assert.equal(taken.feedback.outcome, 'accepted');
    assert.equal(taken.step.id, 'takeaway');
    assert.deepEqual(taken.context.map(step => step.stepId), ['order-tea']);
    assert.equal((await call(server, path, { ...order, assisted: false })).status, 409);
    assert.equal((await recognize('order-tea')).status, 409);
    assert.equal((await call(server, currentHint('order-tea'))).status, 409);

    await server.stop();
    server = await launch(root, directory);
    const restored = await ok(server, path);
    envelope.attemptContext = restored.attemptContext;
    assert.deepEqual(restored.step, taken.step);
    assert.deepEqual(restored.session, taken.session);
    assert.deepEqual(restored.context, taken.context);
    const audio = await fetch(server.url + restored.step.line.audio.url);
    assert.equal(audio.status, 200);
    assert.equal(audio.headers.get('content-type'), 'audio/mpeg');
    assert.equal(createHash('sha256').update(Buffer.from(await audio.arrayBuffer())).digest('hex'),
      createHash('sha256').update(await readFile(join(root, 'public', restored.step.line.audio.url.slice(1)))).digest('hex'));
    const takeaway = await ok(server, path, submit('takeaway', '持ち帰りでお願いします。'));
    assert.equal(takeaway.step.id, 'no-sugar');
    const completed = await ok(server, path, submit('no-sugar', '砂糖はいりません。'));
    assert.equal(completed.session.status, 'completed');
    assert.equal(completed.session.stepIndex, completed.scene.stepCount);
    assert.equal(completed.step, null);
    assert.deepEqual(completed.context.map(step => step.stepId), content.steps.map(step => step.id));
    assert.deepEqual((await ok(server, path, { ...start, attemptContext: restored.attemptContext })).session, completed.session);
    const history = await ok(server, 'progress/export');
    assert.deepEqual(history.attempts, baseline.attempts);
    assert.deepEqual(history.memory, baseline.memory);
    assert.equal(history.senseiCafe, baseline.senseiCafe);
    assert.equal(history.senseiConversation.sessions.length, 1);
    assert.equal(history.senseiConversation.attempts.length, 4);
    assert.equal(JSON.stringify(history).includes(unrecognized), false);
    assert.equal(JSON.stringify(history).includes(order.answer), false);

    const restart = { ...start, attemptContext: restored.attemptContext, requestId: randomUUID(), previousId: completed.session.id };
    const again = await ok(server, path, restart);
    assert.equal(again.step.id, 'order-tea');
    assert.deepEqual(again.context, []);
    assert.equal((await call(server, path, { ...order, attemptContext: restored.attemptContext })).status, 409);
    assert.equal((await ok(server, 'progress/export')).senseiConversation.sessions.length, 2);
    peer = await launch(root, join(workspace, 'peer'));
    assert.equal((await call(peer, path, restart)).status, 409);
    assert.equal((await ok(peer, path)).session, null);
  } finally {
    await Promise.all([server?.stop(), peer?.stop()]);
    await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
