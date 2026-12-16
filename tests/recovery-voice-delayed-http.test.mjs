import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { writePcmWave } from '../lib/lesson-audio.mjs';
import { progressFilename } from '../lib/profile.mjs';
import { recoveryVoiceFiles } from '../lib/recovery-editions.mjs';
import { openRecoveryPracticeProgress } from '../lib/recovery-practice-progress.mjs';
import { launch } from '../scripts/qa-server.mjs';
import { practiceBinding } from './fixtures/recovery-practice.mjs';

const root = resolve(import.meta.dirname, '..');
const purpose = 'voice-delayed';
const hour = 3_600_000;
const firstCorrect = Date.parse('2026-12-16T08:10:04.007Z');
const due = firstCorrect + 72 * hour;

function scope(lesson, skillId, blockId) {
  const [level, topicId] = lesson === 13
    ? ['N5', 'n5-wishes-and-purpose'] : ['N4', 'n4-requests-help-and-actions'];
  const query = new URLSearchParams({ skill: skillId, level, topic: topicId });
  const prefix = skillId === 'listening' ? 'listen' : 'speak';
  return { level, skillId, topicId, blockId,
    ordinary: 'recovery?' + query, delayed: 'recovery?' + query + '&purpose=' + purpose,
    practice: 'recovery-practice?block=' + blockId,
    ids: [1, 2, 3, 4].map(position => prefix + '-minna-' + lesson + '-late-0' + position),
  };
}
const listening13 = scope(13, 'listening', 'practice-minna-listen-wishes-and-purpose');
const listening14 = scope(14, 'listening', 'practice-minna-listen-requests-help-and-actions');
const speaking13 = scope(13, 'speaking', 'practice-minna-speak-13-wishes');
const speaking14 = scope(14, 'speaking', 'practice-minna-speak-14-actions');

async function fixtures(workspace) {
  const clock = join(workspace, 'clock.txt');
  const transcript = join(workspace, 'asr.txt');
  const model = join(workspace, 'voice-model.bin');
  const preload = join(workspace, 'preload.mjs');
  const tool = join(workspace, 'voice-tool.mjs');
  const pcm = Buffer.alloc(32 * 2160);
  for (let index = 0; index < pcm.length / 2; index++) {
    const ms = index / 16;
    if (ms < 200 || ms >= 1920 || (ms >= 720 && ms < 1240)) continue;
    const phase = 2 * Math.PI * (ms < 720 ? 145 : 190) * index / 16000;
    const envelope = 0.55 + (Math.floor(index / 320) % 9) * 0.055;
    pcm.writeInt16LE(Math.round(2400 * envelope * (0.86 * Math.sin(phase) + 0.24 * Math.sin(2 * phase + 0.2))), index * 2);
  }
  async function setTime(now) {
    const next = clock + '.next';
    await writeFile(next, String(now));
    await rename(next, clock);
  }
  // The clock and voice fixture affect only the temporary test server and its child tools.
  await Promise.all([
    setTime(firstCorrect - hour),
    writeFile(model, 'synthetic ASR fixture'),
    writeFile(preload, `import childProcess from 'node:child_process';
      import { readFileSync } from 'node:fs';
      import { syncBuiltinESMExports } from 'node:module';
      const RealDate = globalThis.Date;
      const now = () => Number(readFileSync(${JSON.stringify(clock)}, 'utf8'));
      globalThis.Date = class extends RealDate {
        constructor(...args) { super(...(args.length ? args : [now()])); }
        static now() { return now(); }
      };
      const { spawn } = childProcess;
      childProcess.spawn = (command, args, options) => {
        const voiceTool = command === process.execPath && ['-hide_banner', '-m'].includes(args[0]);
        return spawn(command, voiceTool ? [${JSON.stringify(tool)}, ...args] : args, options);
      };
      syncBuiltinESMExports();`),
    writeFile(tool, `import { copyFile } from 'node:fs/promises';
      const args = process.argv.slice(2);
      if (args[0] === '-hide_banner') await copyFile(args[args.indexOf('-i') + 1], args.at(-1));
      else if (args[0] === '-m') await copyFile(${JSON.stringify(transcript)}, args[args.indexOf('-of') + 1] + '.txt');
      else throw new Error('Unsupported voice command');`),
  ]);
  return { setTime, wav: writePcmWave(pcm), transcript, env: {
    NODE_OPTIONS: '--import=' + pathToFileURL(preload).href,
    NIHONGO_VOICE_FFMPEG: process.execPath, NIHONGO_VOICE_WHISPER: process.execPath, NIHONGO_VOICE_MODEL: model,
  } };
}

async function request(server, path, body) {
  const response = await fetch(server.url + '/api/' + path, {
    headers: { 'Connection': 'close', ...(body && { 'Content-Type': 'application/json' }) },
    ...(body && { method: 'POST', body: JSON.stringify(body) }),
  });
  return { status: response.status, data: await response.json() };
}

function command({ profileId, version, skillId, revision, attemptContext }, action, fields) {
  return { profileId, version, skillId, revision, attemptContext, action, requestId: randomUUID(), ...fields };
}

function assertHidden(value) {
  for (const key of ['answer', 'answers', 'expected', 'explanation', 'transcript', 'source', 'missed']) {
    assert.equal(Object.hasOwn(value, key), false, key);
  }
}

test('Через 72 часа открывается отдельная пара устного контроля, запасная пара сохраняет независимость', async () => {
  const catalogs = await Promise.all(recoveryVoiceFiles.map(async file =>
    JSON.parse(await readFile(join(root, 'knowledge', file), 'utf8'))));
  const questions = new Map(catalogs.flatMap(({ questions }) => questions.map(question => [question.id, question])));
  const blocks = new Map(catalogs.flatMap(({ blocks = [] }) => blocks.map(block => [block.id, block])));
  const workspace = await mkdtemp(join(tmpdir(), 'nihongo-voice-delayed-http-'));
  const profile = join(workspace, 'profile');
  let server;
  try {
    const { wav, transcript, setTime, env } = await fixtures(workspace);
    const launchServer = () => launch(root, profile, '0', undefined, env);
    server = await launchServer();
    const api = async (path, body, expected = 200) => {
      const { status, data } = await request(server, path, body);
      assert.equal(status, expected, path + ' · ' + (data.error ?? status));
      return data;
    };
    const post = (body, status) => api('recovery', body, status);
    const projected = async media => {
      const report = await api('n5-workload?timeZone=UTC&level=' + media.level);
      const topic = report.topics.find(item => item.id === media.topicId);
      return topic.skills.find(item => item.id === media.skillId);
    };
    const checkPlan = async (media, status, dueTime) => {
      const skill = await projected(media);
      assert.deepEqual(skill.voiceDelayed, { status, dueAt: new Date(dueTime).toISOString() });
      assert.equal(media.ids.some(id => JSON.stringify(skill).includes(id)), false);
    };
    const checkAudio = async (id, status) => {
      const expected = questions.get(id).audio;
      const url = server.url + '/audio/' + expected.file;
      const head = await fetch(url, { method: 'HEAD' });
      assert.equal(head.status, status, 'HEAD ' + id);
      const get = await fetch(url);
      assert.equal(get.status, status, 'GET ' + id);
      const bytes = Buffer.from(await get.arrayBuffer());
      if (status === 200) {
        assert.equal(head.headers.get('content-type'), 'audio/mpeg');
        assert.equal(get.headers.get('content-type'), 'audio/mpeg');
        assert.ok(bytes.length > 0);
        assert.equal(createHash('sha256').update(bytes).digest('hex'), expected.sha256);
      }
    };
    const advance = view => post(command(view, 'advance'));
    const schedule = async (media, status, dueTime = null) => {
      const expected = { status, dueAt: dueTime === null ? null : new Date(dueTime).toISOString() };
      const view = await api(media.delayed);
      assert.deepEqual(view.target.voiceDelayed, expected);
      assert.equal(view.target.remaining, status === 'due' ? 2 : 0);
      assert.deepEqual((await api(media.practice)).voiceDelayed, expected);
      return view;
    };
    const start = (media, view, expected) => post(command(view, 'start', {
      topicId: media.topicId, level: media.level, purpose,
    }), expected);
    const voicePreview = async (binding, text) => {
      await writeFile(transcript, text);
      const response = await fetch(server.url + '/api/recovery/speaking-preview', {
        method: 'POST',
        headers: {
          'Content-Type': 'audio/wav', 'X-Nihongo-Profile-Id': binding.profileId,
          'X-Nihongo-Version': binding.version, 'X-Nihongo-Exercise-Id': binding.exerciseId,
          ...(binding.blockId ? { 'X-Nihongo-Block-Id': binding.blockId } :
            { 'X-Nihongo-Revision': String(binding.revision) }),
        },
        body: wav,
      });
      const result = await response.json();
      assert.equal(response.status, 200, result.error);
      assert.equal(result.text, text);
      assert.equal(result.profileId, binding.profileId);
      return result;
    };
    const exerciseAnswer = (exercise, correct) => correct ? exercise.answers[0] :
      exercise.options.find(option => !exercise.answers.includes(option));
    const train = async (media, correct = true) => {
      const view = await api(media.practice);
      const { id: exerciseId } = view.block.exercise;
      const exercise = blocks.get(media.blockId).exercise;
      assert.equal(exerciseId, exercise.id);
      const binding = { ...practiceBinding(view), profileId: view.profileId, version: view.block.version,
        blockId: view.block.id, exerciseId, requestId: randomUUID() };
      let payload;
      if (media.skillId === 'speaking') {
        const recognized = await voicePreview(binding, exercise.answers[0]);
        assert.equal(Object.hasOwn(recognized, 'reviewOnly'), false);
        assert.equal(typeof recognized.ticket, 'string');
        payload = { ...binding, ticket: recognized.ticket };
      } else {
        payload = { ...binding, answer: exerciseAnswer(exercise, correct) };
      }
      const result = await api('recovery-practice', payload);
      assert.equal(result.feedback.status, correct ? 'correct' : 'incorrect');
      return { result, payload };
    };
    const verifyQuestion = (view, media, position) => {
      assert.equal(view.step, 'question');
      assert.equal(view.purpose, purpose);
      assert.equal(view.targetTopic.id, media.topicId);
      assert.equal(view.question.id, media.ids[position - 1]);
      assert.equal(view.question.practice, false);
      assertHidden(view.question);
      const authored = questions.get(view.question.id);
      assert.ok(authored, view.question.id);
      if (authored.audio) {
        assert.equal(view.question.audio.url, '/audio/' + authored.audio.file);
        assertHidden(view.question.audio);
        assert.equal(JSON.stringify(view).includes(authored.audio.transcript), false);
      }
      return authored;
    };
    const verifyFeedback = (view, status, authored) => {
      assert.equal(view.step, 'feedback');
      assert.equal(view.purpose, purpose);
      assert.equal(view.feedback.status, status);
      assertHidden(view.feedback);
      if (authored.audio) assert.equal(JSON.stringify(view).includes(authored.audio.transcript), false);
    };
    const completed = (view, outcome, statuses) => {
      assert.equal(view.step, 'complete');
      assert.equal(view.result.purpose, purpose);
      assert.equal(view.result.voiceDelayedOutcome, outcome);
      assert.deepEqual(view.result.attempts.map(({ status }) => status), statuses);
    };

    for (const media of [listening13, listening14, speaking13, speaking14]) {
      await schedule(media, 'locked');
      assert.ok(media.ids.every(id => questions.has(id)), media.blockId);
    }
    for (const id of [...listening13.ids, ...listening14.ids]) await checkAudio(id, 404);
    const originalOrdinary = await api(listening13.ordinary);
    const locked = await api(listening13.delayed);
    assert.ok(originalOrdinary.target.remaining > 0);
    await start(listening13, locked, 409);
    await api('recovery?skill=listening&level=N4&topic=' + listening13.topicId + '&purpose=' + purpose, undefined, 400);
    await post(command(locked, 'start', { topicId: listening13.topicId, level: 'N4', purpose }), 400);

    // An archived success for the same block cannot unlock the current edition.
    {
      using database = new DatabaseSync(join(profile, progressFilename));
      const saved = openRecoveryPracticeProgress(database).record({
        blockId: listening13.blockId, contentVersion: 'retired-voice-practice-v1',
        requestId: randomUUID(), answer: blocks.get(listening13.blockId).exercise.answers[0], status: 'correct',
      }, new Date(firstCorrect - 96 * hour));
      assert.equal(saved?.status, 'correct');
    }
    await schedule(listening13, 'locked');
    await train(listening13, false);
    await schedule(listening13, 'locked');

    await setTime(firstCorrect);
    const first = await train(listening13);
    assert.equal(first.result.feedback.createdAt, new Date(firstCorrect).toISOString());
    await schedule(listening13, 'waiting', due);
    // An actual written request is a separate skill. It must not start the speaking timer.
    const writing = { ...speaking14, skillId: 'writing', blockId: 'practice-n4-minna-14-writing',
      practice: 'recovery-practice?block=practice-n4-minna-14-writing' };
    // Make the normal thematic writing check due at the same time as the speaking pair.
    for (const skill of ['grammar', 'reading']) {
      const file = 'recovery-n4-minna-14-' + skill + '.json';
      const [base] = JSON.parse(await readFile(join(root, 'knowledge', file), 'utf8')).blocks;
      blocks.set(base.id, base);
      await train({ ...speaking14, skillId: skill, blockId: base.id, practice: 'recovery-practice?block=' + base.id });
    }
    const written = await api(writing.practice);
    const savedWriting = await api('recovery-practice', {
      ...practiceBinding(written), profileId: written.profileId, version: written.block.version,
      exerciseId: written.block.exercise.id, blockId: writing.blockId, requestId: randomUUID(), answer: '袋を開けてください。',
    });
    assert.equal(savedWriting.feedback.status, 'correct');
    assert.equal(savedWriting.delayedCheck.status, 'waiting');
    assert.equal(savedWriting.delayedCheck.dueAt, new Date(due).toISOString());
    const today = () => api('study-plan?mode=today');
    await schedule(speaking14, 'locked');
    assert.equal((await projected(speaking14)).voiceDelayed, undefined);
    const writtenSkill = await projected(writing);
    assert.equal(writtenSkill.voiceDelayed, undefined);
    await train(speaking14);
    await checkPlan(speaking14, 'waiting', due);
    assert.deepEqual(await projected(writing), writtenSkill);
    await schedule(speaking14, 'waiting', due);
    await schedule(speaking13, 'locked');

    await setTime(firstCorrect + hour);
    await train(listening14);
    const repeated = await train(listening13);
    assert.equal(repeated.result.feedback.createdAt, new Date(firstCorrect + hour).toISOString());
    assert.equal((await api('recovery-practice', first.payload)).voiceDelayed.dueAt, new Date(due).toISOString());
    await schedule(listening13, 'waiting', due);
    await schedule(listening14, 'waiting', due + hour);

    await setTime(due - 1);
    await checkPlan(speaking14, 'waiting', due);
    assert.equal((await today()).voiceChecks, undefined);
    const tooSoon = await schedule(listening13, 'waiting', due);
    await start(listening13, tooSoon, 409);
    await setTime(due);
    await schedule(listening13, 'due', due);
    await checkAudio(listening13.ids[0], 404);
    await schedule(speaking14, 'due', due);
    await checkPlan(speaking14, 'due', due);
    await checkPlan(listening13, 'due', due);
    const simultaneous = await today();
    assert.equal(simultaneous.transfers.due, 1);
    assert.deepEqual((await api('transfers')).voiceChecks, simultaneous.voiceChecks);
    assert.deepEqual(simultaneous.voiceChecks.map(item => [item.skillId, item.topicId, item.status]).sort(),
      [['listening', listening13.topicId, 'due'], ['speaking', speaking14.topicId, 'due']]);
    for (const item of simultaneous.voiceChecks) {
      assertHidden(item);
      assert.equal(item.dueAt, new Date(due).toISOString());
      assert.equal(Object.hasOwn(item, 'questionIds'), false);
    }
    await checkPlan(listening14, 'waiting', due + hour);
    const ordinary = await api(listening13.ordinary);
    assert.equal(ordinary.target.remaining, originalOrdinary.target.remaining);
    assert.equal(ordinary.step, 'intro');
    assert.equal(ordinary.result, undefined);
    let general = await post(command(ordinary, 'start', { topicId: listening13.topicId, level: listening13.level }));
    assert.equal(general.step, 'question');
    while (general.step === 'question') {
      assert.equal(Object.hasOwn(general, 'purpose'), false);
      assert.equal(listening13.ids.includes(general.question.id), false);
      general = await advance(await post(command(general, 'skip', { exerciseId: general.question.id })));
    }
    assert.equal(general.step, 'complete');

    const firstPair = await start(listening13, await schedule(listening13, 'due', due));
    const firstQuestion = verifyQuestion(firstPair, listening13, 1);
    await checkAudio(firstQuestion.id, 200);
    await checkAudio(listening13.ids[1], 404);
    await checkAudio(listening13.ids[2], 404);
    await checkAudio(listening14.ids[0], 404);
    const firstCommand = command(firstPair, 'answer', { exerciseId: firstQuestion.id, answer: exerciseAnswer(firstQuestion, true) });
    await schedule(listening13, 'active', due);

    // Opening the same assignment from a fresh server preserves its exact question and revision.
    await server.stop();
    server = undefined;
    server = await launchServer();
    const resumed = await schedule(listening13, 'active', due);
    verifyQuestion(resumed, listening13, 1);
    assert.equal(resumed.revision, firstPair.revision);
    assert.notEqual(resumed.attemptContext, firstPair.attemptContext);
    await post(firstCommand, 409);

    await setTime(due + hour);
    const otherScope = await api(listening14.delayed);
    assert.deepEqual(otherScope.target.voiceDelayed, { status: 'due', dueAt: new Date(due + hour).toISOString() });
    assert.equal(otherScope.target.remaining, 0);
    const pending = await today();
    assert.equal(pending.voiceChecks.some(item => item.skillId === 'listening' && item.topicId === listening14.topicId), false);
    assert.equal(pending.voiceChecks[0].status, 'active');
    assert.equal(pending.voiceChecks[0].topicId, listening13.topicId);
    assert.deepEqual((await projected(listening14)).voiceDelayed, { ...otherScope.target.voiceDelayed, pendingCheck: true });
    for (const interrupted of [otherScope, await api(listening13.ordinary), await api('recovery?skill=listening')]) {
      assert.equal(interrupted.step, 'resume');
      assert.equal(interrupted.voiceDelayedResume.id, listening13.topicId);
      assert.equal(interrupted.question ?? interrupted.feedback ?? interrupted.result, undefined);
      assert.ok(!JSON.stringify(interrupted).includes(firstQuestion.id));
    }
    await start(listening14, otherScope, 409);
    const competing = [0, 1].map(() => command(resumed, 'answer', {
      exerciseId: firstQuestion.id, answer: exerciseAnswer(firstQuestion, true),
    }));
    const race = await Promise.all(competing.map(body => request(server, 'recovery', body)));
    assert.deepEqual(race.map(({ status }) => status).sort(), [200, 409]);
    const winner = race.findIndex(({ status }) => status === 200);
    const feedback = race[winner].data;
    assert.equal(feedback.revision, resumed.revision + 1);
    verifyFeedback(feedback, 'correct', firstQuestion);
    await checkAudio(firstQuestion.id, 404);
    await checkAudio(listening13.ids[1], 404);
    const retried = await post(competing[winner]);
    assert.equal(retried.revision, feedback.revision);
    assert.deepEqual(retried.feedback, feedback.feedback);

    const second = await advance(feedback);
    const secondQuestion = verifyQuestion(second, listening13, 2);
    await checkAudio(secondQuestion.id, 200);
    const skipped = await post(command(second, 'skip', { exerciseId: secondQuestion.id }));
    verifyFeedback(skipped, 'skipped', secondQuestion);
    completed(await advance(skipped), 'failed', ['correct', 'skipped']);
    let backup = await start(listening13, await schedule(listening13, 'due', due));
    for (const position of [3, 4]) {
      const question = verifyQuestion(backup, listening13, position);
      await checkAudio(question.id, 200);
      const graded = await post(command(backup, 'answer', { exerciseId: question.id, answer: exerciseAnswer(question, true) }));
      verifyFeedback(graded, 'correct', question);
      backup = await advance(graded);
    }
    completed(backup, 'passed', ['correct', 'correct']);
    await start(listening13, await schedule(listening13, 'complete', due), 409);
    await checkAudio(firstQuestion.id, 404);
    await checkAudio(secondQuestion.id, 404);

    // Two failed forms consume the four reserved IDs without turning them into practice.
    for (const startPosition of [1, 3]) {
      const prepared = await start(listening14, await schedule(listening14, 'due', due + hour));
      const question = verifyQuestion(prepared, listening14, startPosition);
      await checkAudio(question.id, 200);
      const failed = await post(command(prepared, 'answer', { exerciseId: question.id, answer: exerciseAnswer(question, false) }));
      verifyFeedback(failed, 'incorrect', question);
      const last = await advance(failed);
      const lastQuestion = verifyQuestion(last, listening14, startPosition + 1);
      const unavailable = await post(command(last, 'skip', { exerciseId: lastQuestion.id }));
      verifyFeedback(unavailable, 'skipped', lastQuestion);
      completed(await advance(unavailable), 'failed', ['incorrect', 'skipped']);
    }
    await start(listening14, await schedule(listening14, 'exhausted', due + hour), 409);

    const voice = await start(speaking14, await schedule(speaking14, 'due', due));
    await checkPlan(speaking14, 'active', due);
    const rejectedQuestion = verifyQuestion(voice, speaking14, 1);
    const rejected = await voicePreview({ ...voice, exerciseId: rejectedQuestion.id }, 'no recognizable words');
    assert.equal(rejected.ticket, null);
    const voiceSkip = await post(command(voice, 'skip', { exerciseId: rejectedQuestion.id, skipReason: 'recognition' }));
    verifyFeedback(voiceSkip, 'skipped', rejectedQuestion);
    assert.equal(voiceSkip.feedback.skipReason, 'recognition');
    const speakCorrectly = async (view, position) => {
      const question = verifyQuestion(view, speaking14, position);
      const recognized = await voicePreview({ ...view, exerciseId: question.id }, question.answers[0]);
      assert.equal(Object.hasOwn(recognized, 'reviewOnly'), false);
      assert.equal(typeof recognized.ticket, 'string');
      const graded = await post(command(view, 'speak', { exerciseId: question.id, ticket: recognized.ticket }));
      verifyFeedback(graded, 'correct', question);
      return advance(graded);
    };
    completed(await speakCorrectly(await advance(voiceSkip), 2), 'failed', ['skipped', 'correct']);
    const secondVoice = await start(speaking14, await schedule(speaking14, 'due', due));
    const pendingVoice = await speakCorrectly(secondVoice, 3);
    const last = verifyQuestion(pendingVoice, speaking14, 4);
    const preview = await voicePreview({ ...pendingVoice, exerciseId: last.id }, last.answers[0]);
    assert.equal(typeof preview.ticket, 'string');
    const interrupted = command(pendingVoice, 'speak', { exerciseId: last.id, ticket: preview.ticket });

    // Restart at the same time with the same profile, without the recognition tools.
    await server.stop();
    server = undefined;
    server = await launch(root, profile, '0', undefined, { NODE_OPTIONS: env.NODE_OPTIONS });
    const checkPendingVoice = async transcription => {
      const current = await schedule(speaking14, 'active', due);
      verifyQuestion(current, speaking14, 4);
      assert.equal(current.profileId, pendingVoice.profileId);
      assert.equal(current.revision, pendingVoice.revision);
      assert.equal(current.voice.transcription, transcription);
      assert.notEqual(current.attemptContext, pendingVoice.attemptContext);
      const { voiceChecks } = await today();
      assert.equal(voiceChecks.length, 1);
      const [check] = voiceChecks;
      assert.equal(check.topicId, speaking14.topicId);
      assert.equal(check.skillId, 'speaking');
      assert.equal(check.status, 'active');
      assert.equal(Boolean(check.unavailable), !transcription);
      assertHidden(check);
      return current;
    };
    await checkPendingVoice(false);
    const beforeRetry = await api('progress/export');
    await post(interrupted, 409);
    assert.deepEqual(await api('progress/export'), beforeRetry);

    // Writing can finish independently while the last spoken answer is still pending.
    assert.equal((await today()).transfers.due, 1);
    assert.deepEqual(await projected(writing), writtenSkill);
    const transfers = await api('transfers');
    const catalog = JSON.parse(await readFile(join(root, 'knowledge', 'recovery-n4-minna-14-transfer.json'), 'utf8'));
    const { exercise } = catalog.units[0];
    const writtenCheck = transfers.units.find(unit => unit.id === writing.topicId).exercises[0];
    assert.equal(writtenCheck.id, exercise.id);
    assert.equal(writtenCheck.checkVersion, catalog.version);
    assertHidden(writtenCheck);
    const accepted = await api('transfers', {
      profileId: transfers.profileId, attemptRevision: transfers.attemptRevisions[exercise.id],
      attemptContext: transfers.attemptContext, version: transfers.version, checkVersion: writtenCheck.checkVersion,
      requestId: randomUUID(), exerciseId: exercise.id, answer: exercise.answers[0],
    });
    assert.equal(accepted.result.status, 'independent');
    assert.equal((await today()).transfers, undefined);
    const afterWriting = await projected(writing);
    await checkPendingVoice(false);

    await server.stop();
    server = undefined;
    server = await launchServer();
    const resumedVoice = await checkPendingVoice(true);
    await post(command(resumedVoice, 'speak', { exerciseId: last.id, ticket: preview.ticket }), 409);
    completed(await speakCorrectly(resumedVoice, 4), 'passed', ['correct', 'correct']);
    await schedule(speaking14, 'complete', due);
    await checkPlan(speaking14, 'complete', due);
    const finished = await today();
    assert.equal(finished.voiceChecks, undefined);
    assert.equal(finished.transfers, undefined);
    await checkPlan(listening14, 'exhausted', due + hour);
    assert.deepEqual(await projected(writing), afterWriting);
    await schedule(speaking13, 'locked');
  } finally {
    await server?.stop();
    await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
