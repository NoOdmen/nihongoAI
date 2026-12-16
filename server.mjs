import { createServer } from 'node:http';
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFileSync, mkdirSync } from 'node:fs';
import { access } from 'node:fs/promises';
import { join } from 'node:path';
import { cardDetailFields, cardDirections, cardLevels, cardTypes } from './public/card-format.js';
import { loadLearningContent } from './lib/learning-content.mjs';
import { grade, publicCourse } from './lib/course.mjs';
import { coverageTopicSkills } from './lib/course-coverage.mjs';
import { particlePracticeVersion } from './lib/particle-practice.mjs';
import { createLessonPreparation } from './lib/lesson-preparation.mjs';
import { hasRecoveryWorkBeforePreparation, withCoursePreparation } from './lib/course-preparation.mjs';
import { courseFinalStep, textCourseFinal, withCoursePractice } from './lib/course-practice.mjs';
import { practiceResumeHref, preparationOrigin, readSenseiBudget, senseiBudgetCap } from './public/sensei-session.js';
import { hasFreshFinal } from './lib/wishes.mjs';
import { applyRecoveryAction, grammarRecoveryConfirmedForms, grammarRecoveryForms, grammarRecoveryResults, grammarRecoveryTopicIds,
  isGrammarRecheckId, publicRecoverySummary, recoveryKanaQuestionRevealId, recoveryProbeEligibility, recoveryView,
  selectRecoveryKanaFollowUp } from './lib/recovery-flow.mjs';
import { assignVoiceDelayedPair, getVoiceDelayedStatus, isVoiceDelayedQuestion, isVoiceDelayedScope, voiceDelayedPurpose } from './lib/recovery-voice-delayed.mjs';
import { gradeRecoveryPractice, publicRecoveryPractice, recoveryPracticeKey } from './lib/recovery-practice.mjs';
import { nextRecoveryPracticeVariant, recoveryPracticeForError } from './lib/recovery-practice-variants.mjs';
import { coursePracticeRoute, grammarRecoveryRecheck, grammarRecoveryRepair, isN4EntryProbe, isN4EntryScope, n4EntryPurpose,
  recoveryErrorRepaired, selectCourseContinuation, selectN4EntryCheck, selectRecoveryNextStep } from './lib/recovery-next-step.mjs';
import { publicRecoveryTransfer } from './lib/recovery-transfer.mjs';
import { createRecoverySourceLookup } from './lib/recovery-prompt-history.mjs';
import { confirmsTopic, recentTopicProbes, supportingRecoveryPractice } from './lib/recovery-prerequisites.mjs';
import { gradeSpeaking, openSpeakingReviews } from './lib/recovery-speaking.mjs';
import { gradeSenseiCafe } from './lib/sensei-cafe.mjs';
import { gradeSenseiConversation } from './lib/sensei-conversation.mjs';
import { senseiConversationHint } from './lib/sensei-conversation-hints.mjs';
import { buildSenseiAssessmentReport, buildSenseiAssessments, gradeSenseiAssessment,
  isSenseiAssessmentVersion } from './lib/sensei-assessment.mjs';
import { buildSenseiWorkspace } from './lib/sensei-workspace.mjs';
import { gradeSenseiRepair, senseiRepairHint, senseiRepairIds, senseiRepairUnit } from './lib/sensei-repair.mjs';
import { buildSenseiConversationReview, gradeSenseiConversationPractice } from './lib/sensei-conversation-review.mjs';
import { gradeSenseiConversationTransfer, senseiTransferItems } from './lib/sensei-conversation-transfer.mjs';
import { publicSenseiPronunciation, senseiPronunciationTargets } from './lib/sensei-pronunciation.mjs';
import { freeOrderContext, freeOrderSteps, freeOrderVersion, interpretFreeOrder } from './lib/sensei-free-order.mjs';
import { interpretSenseiMeeting, meetingVersion, senseiMeetingContext } from './lib/sensei-meeting.mjs';
import { dictationAssessment, gradeSenseiComprehension, gradeSenseiDictation, gradeSenseiRetell } from './lib/sensei-listening.mjs';
import { recommendSenseiListening } from './lib/sensei-listening-plan.mjs';
import { createSenseiVoice, phoneticLimits, VoiceError, voiceLimits, voiceMediaType } from './lib/sensei-voice.mjs';
import { senseiRecognitionLanguages } from './lib/sensei-voice-language.mjs';
import { createSenseiVoiceStreams, VoiceStreamError, voiceStreamChunkBytes } from './lib/sensei-voice-stream.mjs';
import { publicLessonAudio } from './lib/lesson-audio.mjs';
import { publicPhonetics } from './lib/phonetics-content.mjs';
import { alignPhoneticWindows, comparePhoneticPhrase, comparePhoneticRhythm, comparePhoneticTiming } from './lib/phonetics.mjs';
import { hasAnyReferenceEcho } from './lib/phonetics-echo.mjs';
import { measurePitchDirection } from './lib/phonetics-pitch.mjs';
import { applyLessonRouteAction, initialLessonRoute, lessonRouteStep, lessonRouteView, routeTransferStatus } from './lib/lesson-route-flow.mjs';
import { normalizeGlossaryQuery } from './lib/course-glossary.mjs';
import { librarySearchKinds } from './lib/library-search.mjs';
import { answerLibraryQuestion } from './lib/library-questions.mjs';
import { openProgress } from './lib/progress.mjs';
import { foundationKanaForProbe, foundationResultKana, foundationRouteState, foundationUnitKana,
  publicFoundationUnits } from './lib/foundations-course.mjs';
import { assessCourseAnswer } from './lib/answer-format.mjs';
import { defaultProfileDir, progressFilename } from './lib/profile.mjs';
import { assertProfilePublished } from './lib/backup.mjs';
import { openKnowledgeStore } from './lib/knowledge-store.mjs';
import { normalizePersonalLessonFolder, normalizePersonalLessonTag } from './lib/knowledge-personal-lessons.mjs';
import { buildSkillProgress } from './lib/skill-progress.mjs';
import { isActiveAnswerMs, studyActivityPeriod, validRecoveryPlaybackMs } from './lib/study-activity.mjs';
import { buildLevelWorkload } from './lib/n5-workload.mjs';
import { buildStudyPlan, senseiSessionDurations, studyDurations } from './lib/study-plan.mjs';
import { createSimulatedTutorProvider, createTutor } from './lib/tutor.mjs';
import { createTutorShadow } from './lib/tutor-shadow.mjs';
import { createHybridTutor, createTutorExerciseGate } from './lib/tutor-hybrid.mjs';
import { courseTopicPosition, minnaCoursePositions, orderCourseTopics } from './lib/minna-sequence.mjs';

import { readBuildIdentity } from './lib/build-identity.mjs';
// Reject invalid network settings before reading the course or touching a profile.
const portText = process.env.NIHONGO_PORT ?? '4173';
const port = Number(portText);
if (!/^\d+$/u.test(portText) || !Number.isInteger(port) || port > 65535) {
  throw new Error('NIHONGO_PORT должен быть целым числом от 0 до 65535.');
}
const databaseUrl = process.env.DATABASE_URL;
const hosted = databaseUrl !== undefined;
const sqliteLanOption = process.env.NIHONGO_SQLITE_LAN ?? '0';
if (!['0', '1'].includes(sqliteLanOption)) throw new Error('NIHONGO_SQLITE_LAN должен быть 0 или 1.');
const sqliteLan = sqliteLanOption === '1';
if (sqliteLan && (hosted || process.env.NIHONGO_BIND)) {
  throw new Error('Режим SQLite для домашней сети использует 127.0.0.1. Уберите DATABASE_URL и NIHONGO_BIND.');
}
let publicOrigin;
let credentialsHash;
if (hosted && !/^postgres(?:ql)?:\/\//u.test(databaseUrl)) throw new Error('Ожидается DATABASE_URL для PostgreSQL.');
if (hosted || sqliteLan) {
  const originText = process.env.NIHONGO_PUBLIC_ORIGIN;
  try { publicOrigin = new URL(originText); } catch { /* Проверяется ниже. */ }
  if (publicOrigin?.protocol !== 'https:' || publicOrigin.origin !== originText) {
    throw new Error('NIHONGO_PUBLIC_ORIGIN должен быть HTTPS-адресом без завершающего слеша.');
  }
  const password = process.env.NIHONGO_PASSWORD ?? '';
  if (!/^[a-f0-9]{64}$/u.test(password)) {
    throw new Error('NIHONGO_PASSWORD должен содержать 64 шестнадцатеричных символа.');
  }
  credentialsHash = hash('Basic ' + Buffer.from('nihongo:' + password).toString('base64'));
} else if (process.env.NIHONGO_PUBLIC_ORIGIN || process.env.NIHONGO_PASSWORD || process.env.NIHONGO_BIND) {
  throw new Error('Для доступа по HTTPS задайте DATABASE_URL или NIHONGO_SQLITE_LAN=1.');
}

const publicDir = join(import.meta.dirname, 'public');
const { version } = JSON.parse(readFileSync(join(import.meta.dirname, 'package.json'), 'utf8'));
const build = readBuildIdentity(import.meta.dirname);
if (build && build.version !== version) throw new Error('Версия манифеста сборки не совпадает с package.json.');
const {
  course, sourceRegistry, assessmentSources, coverage, libraryGrammar, libraryReadingPractice, publishedCoverage,
  recoveryBank, recoveryEditions, recoveryPractice, recoveryVariants, recoveryPrerequisites, recoveryAudioAssets,
  practices: deepLessons, practiceAudioAssets, lessonSound,
  recoveryTransfers, senseiCafe, senseiListening, senseiDictation, listeningTranslations,
  senseiComprehension, senseiRetell, senseiColloquial, senseiNoise, senseiConversation, senseiMeeting,
  conversationVoices, clarificationAudio, phraseParts, phonetics, senseiPronunciation, foundations, foundationsRoute,
  transferCourse, lessonRoutes, courseGlossary, courseKanjiGlossary, glossaryAudio, glossaryAccent,
  recoveryGlossary, glossaryRelations,
} = loadLearningContent(import.meta.dirname);
const recoverySourceLookup = createRecoverySourceLookup({
  directory: import.meta.dirname, registry: sourceRegistry, editions: recoveryEditions, transfers: recoveryTransfers,
});
const practicePaths = new Map(Array.from(deepLessons, ([id, engine]) => ['/api/' + engine.page, id]));
const coverageTopicsByLevel = coverageTopicSkills(coverage);
const orderedTopics = orderCourseTopics(recoveryBank.topics.values());
const coursePositions = minnaCoursePositions();
// The picker and the automatic route share the same first teaching block.
const lessonDirectory = coursePositions.flatMap(({ volume, lesson, title, topicIds }) =>
  topicIds.flatMap(topicId => {
    const topic = recoveryBank.topics.get(topicId);
    const first = recoveryTransfers.byTopic.get(topicId)?.requiredBlocks[0];
    if (!['N5', 'N4'].includes(topic?.level) || first?.skillId !== 'grammar') return [];
    return [{ volume, lesson, title: topic.title, goal: title, topicId, level: topic.level, grammar: first.id }];
  }));
const senseiListeningBanks = {
  choice: senseiListening, dictation: senseiDictation, comprehension: senseiComprehension,
  retell: senseiRetell, colloquial: senseiColloquial, noise: senseiNoise,
};
const senseiListeningVersions = Object.values(senseiListeningBanks).map(bank => bank.version);
const listeningFeedbackAudio = new Map([
  ...senseiRetell.items.flatMap(item => item.criteria.map(detail =>
    [detail.audio.url, { id: item.id, version: senseiRetell.version, requiresCriteria: true }])),
  ...senseiColloquial.items.map(item => [item.form.audio.url, { id: item.id, version: senseiColloquial.version }]),
  ...senseiNoise.items.map(item => [item.cleanAudio.url, { id: item.id, version: senseiNoise.version }]),
]);
const senseiFreeOrder = {
  id: 'tea-free-order', version: freeOrderVersion, title: 'Свободный заказ в кафе', closing: senseiConversation.closing,
  steps: senseiConversation.steps.map(({ id, line }) => ({ id,
    line: id === 'takeaway' ? { ...line, ru: 'Будете здесь или возьмёте с собой?' } : line,
    ...freeOrderSteps[id],
  })),
};
const senseiAssessments = buildSenseiAssessments(senseiFreeOrder, senseiMeeting);
const conversationModes = new Map([[null, senseiConversation], ['free', senseiFreeOrder], ['meeting', senseiMeeting],
  ['check-cafe', senseiAssessments.cafe], ['check-meeting', senseiAssessments.meeting]]);
const senseiConversations = new Map([...conversationModes.values()].map(scene => [scene.version, scene]));
const conversationInterpreters = new Map([[freeOrderVersion, interpretFreeOrder], [meetingVersion, interpretSenseiMeeting]]);
const conversationVoiceChoices = [{ id: 'standard', label: 'Женский голос' },
  ...conversationVoices.voices.map(({ id, label }) => ({ id, label }))];
const dialoguePronunciationWords = [...senseiPronunciation.exercises.values()].flatMap(exercise => exercise.words);
const playbackSamples = words => words.flatMap(word => [...word.playback.values()].map(variant => variant.samples));
const dialoguePlaybackSamples = playbackSamples(dialoguePronunciationWords);
const recoverySkills = new Map(coverage.levels.flatMap(level =>
  level.topics.flatMap(topic => topic.skills.map(({ id, title }) => [id, title]))));
const coverageTopicsByLesson = new Map();
for (const { topics } of coverage.levels) {
  for (const { id, lessonId } of topics) {
    if (!lessonId) continue;
    coverageTopicsByLesson.set(lessonId, coverageTopicsByLesson.has(lessonId) ? null : id);
  }
}
const transferMapping = transferCourse.units.map(unit => ({ lessonId: unit.id, exerciseId: unit.exercises[0].id }));
const transferUnitByLesson = new Map(transferCourse.units.map(unit => [unit.id, unit]));
const senseiTransferById = new Map(senseiTransferItems.map(item => [item.itemId, item]));
const senseiRepairPrefix = 'sensei-repair-';
const repairLessonNames = new Map(course.lessons.flatMap(lesson => lesson.exercises.map(exercise => [exercise.id, lesson.title])));
const lessonsById = new Map(course.lessons.map(lesson => [lesson.id, lesson]));
const lessonIds = new Set(course.lessons.map(lesson => lesson.id));
const diagnostics = new Map(course.diagnostic.map(exercise => [exercise.id, exercise]));
const lessonExercises = new Map(course.lessons.flatMap(lesson =>
  lesson.exercises.map(exercise => [exercise.id, exercise])));

const tutorKey = process.env.DEEPSEEK_API_KEY;
delete process.env.DEEPSEEK_API_KEY;
const localVoice = createSenseiVoice(hosted ? {} : process.env);
const voiceAvailability = { transcription: localVoice.enabled, ...voiceLimits };
const conversationVoiceAvailability = { ...voiceAvailability, streaming: localVoice.enabled,
  languages: senseiRecognitionLanguages, voices: conversationVoiceChoices };
const conversationStreams = createSenseiVoiceStreams({ transcribe: localVoice.transcribePcm });
const speakingReviews = openSpeakingReviews();

const dataDir = defaultProfileDir();
const progressPath = join(dataDir, progressFilename);
let progress;
if (hosted) {
  const { openPostgresProgress } = await import('./lib/postgres-progress.mjs');
  progress = await openPostgresProgress(databaseUrl, course);
} else {
  assertProfilePublished(dataDir);
  mkdirSync(dataDir, { recursive: true });
  assertProfilePublished(dataDir);
  progress = openProgress(progressPath, course, lessonRoutes, foundationsRoute.questions);
}
const tutorMode = process.env.NIHONGO_TUTOR_MODE ?? 'local';
if (!['local', 'hybrid', 'simulated-ok', 'simulated-timeout', 'simulated-failure', 'qwen-shadow'].includes(tutorMode)) {
  throw new Error('NIHONGO_TUTOR_MODE должен быть local, hybrid, simulated-ok, simulated-timeout, simulated-failure или qwen-shadow.');
}
const shadowEnabled = tutorMode === 'qwen-shadow' || (tutorMode === 'hybrid' && process.env.NIHONGO_QWEN_SHADOW === '1');
const tutorShadow = shadowEnabled && !hosted && !sqliteLan && !localVoice.enabled
  ? createTutorShadow({ port: Number(process.env.NIHONGO_TUTOR_OLLAMA_PORT ?? 11438) }) : null;
const tutorExerciseGate = createTutorExerciseGate(deepLessons, topicId => progress.wishes?.get(topicId)?.state);
const hybrid = createHybridTutor({
  env: hosted ? {} : {
    NIHONGO_TUTOR_MODE: tutorMode, DEEPSEEK_API_KEY: tutorKey,
    NIHONGO_DEEPSEEK_ENABLED: process.env.NIHONGO_DEEPSEEK_ENABLED,
    NIHONGO_DEEPSEEK_MONTHLY_CENTS: process.env.NIHONGO_DEEPSEEK_MONTHLY_CENTS,
  },
  version: course.version, profileDir: dataDir, fetchImpl: globalThis.fetch,
  current() {
    const profileId = progress.profileId?.() ?? '';
    return { profileId, attemptContext: attemptContext([profileId, 'tutor/hybrid']) };
  },
  exerciseLevels: () => progress.readSnapshot(tutorExerciseGate.levels),
});
const askTutor = createTutor({
  course,
  hybrid,
  ledger: progress.tutorLedger,
  authorizeExplanation: hasTutorAttempt,
  provider: tutorMode.startsWith('simulated-') ? createSimulatedTutorProvider(tutorMode.slice('simulated-'.length)) : null,
  shadow: tutorShadow,
});
const delayedListeningFiles = new Map();
for (const question of recoveryBank.questions.values()) {
  if (question.audio && isVoiceDelayedQuestion(question)) {
    delayedListeningFiles.set(question.audio.url, question.id);
  }
}
const staticFiles = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/tutor-hybrid.js', ['tutor-hybrid.js', 'text/javascript; charset=utf-8']],
  ['/particle-practice.js', ['particle-practice.js', 'text/javascript; charset=utf-8']],
  ['/practice-topics.js', ['practice-topics.js', 'text/javascript; charset=utf-8']],
  ['/wishes.js', ['wishes.js', 'text/javascript; charset=utf-8']],
  ['/card-format.js', ['card-format.js', 'text/javascript; charset=utf-8']],
  ['/card-collection-view.js', ['card-collection-view.js', 'text/javascript; charset=utf-8']],
  ['/lesson-sound.js', ['lesson-sound.js', 'text/javascript; charset=utf-8']],
  ['/lesson-preparation.js', ['lesson-preparation.js', 'text/javascript; charset=utf-8']],
  ['/lesson-route.js', ['lesson-route.js', 'text/javascript; charset=utf-8']],
  ['/answer-draft.js', ['answer-draft.js', 'text/javascript; charset=utf-8']],
  ['/answer-assessment.js', ['answer-assessment.js', 'text/javascript; charset=utf-8']],
  ['/recovery.js', ['recovery.js', 'text/javascript; charset=utf-8']],
  ['/recovery-audio.js', ['recovery-audio.js', 'text/javascript; charset=utf-8']],
  ['/recovery-practice.js', ['recovery-practice.js', 'text/javascript; charset=utf-8']],
  ['/sensei-cafe.js', ['sensei-cafe.js', 'text/javascript; charset=utf-8']],
  ['/sensei-conversation.js', ['sensei-conversation.js', 'text/javascript; charset=utf-8']],
  ['/sensei-workspace.js', ['sensei-workspace.js', 'text/javascript; charset=utf-8']],
  ['/sensei-session.js', ['sensei-session.js', 'text/javascript; charset=utf-8']],
  ['/sensei-repair.js', ['sensei-repair.js', 'text/javascript; charset=utf-8']],
  ['/sensei-voice-controls.js', ['sensei-voice-controls.js', 'text/javascript; charset=utf-8']],
  ['/sensei-stream.js', ['sensei-stream.js', 'text/javascript; charset=utf-8']],
  ['/sensei-stream-capture.js', ['sensei-stream-capture.js', 'text/javascript; charset=utf-8']],
  ['/sensei-stream-worklet.js', ['sensei-stream-worklet.js', 'text/javascript; charset=utf-8']],
  ['/sensei-listening.js', ['sensei-listening.js', 'text/javascript; charset=utf-8']],
  ['/phonetics.js', ['phonetics.js', 'text/javascript; charset=utf-8']],
  ['/sensei-voice.js', ['sensei-voice.js', 'text/javascript; charset=utf-8']],
  ['/speech-observations.js', ['speech-observations.js', 'text/javascript; charset=utf-8']],
  ['/study-focus.js', ['study-focus.js', 'text/javascript; charset=utf-8']],
  ['/answer-timer.js', ['answer-timer.js', 'text/javascript; charset=utf-8']],
  ['/offline-store.js', ['offline-store.js', 'text/javascript; charset=utf-8']],
  ['/library-reading-guide.js', ['library-reading-guide.js', 'text/javascript; charset=utf-8']],
  ['/personal-lessons.js', ['personal-lessons.js', 'text/javascript; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/mark.svg', ['mark.svg', 'image/svg+xml']],
].map(([path, [file, type]]) => [path, { type, body: readFileSync(join(publicDir, file)) }]));
for (const [file, body] of [...senseiListening.assets, ...senseiDictation.assets, ...senseiComprehension.assets, ...senseiRetell.assets,
  ...senseiColloquial.assets,
  ...senseiNoise.assets,
  ...senseiConversation.assets,
  ...conversationVoices.assets, ...senseiMeeting.assets, ...clarificationAudio.assets, ...phraseParts.assets,
  ...recoveryAudioAssets, ...glossaryAudio.assets, ...practiceAudioAssets, ...lessonSound.assets]) {
  staticFiles.set('/audio/' + file, { type: 'audio/mpeg', body });
}
for (const [file, body] of [...phonetics.assets, ...senseiPronunciation.assets]) {
  staticFiles.set('/audio/' + file, { type: 'audio/wav', body });
}
staticFiles.set('/lesson-pronunciation.js', {
  type: 'text/javascript; charset=utf-8',
  body: Buffer.concat([readFileSync(join(publicDir, 'lesson-pronunciation.js')), Buffer.from(lessonSound.binding)]),
});
const shellWorker = readFileSync(join(publicDir, 'sw.js'), 'utf8');
const shellHash = createHash('sha256').update(shellWorker);
for (const [path, { body }] of staticFiles) shellHash.update(path).update(body);
staticFiles.set('/sw.js', {
  type: 'text/javascript; charset=utf-8',
  body: Buffer.from(shellWorker.replace('__NIHONGO_SHELL_VERSION__', shellHash.digest('hex')), 'utf8'),
});

class RequestError extends Error {
  constructor(status, message, code) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

function hash(value) {
  return createHash('sha256').update(value).digest();
}

function json(response, status, data) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(data));
}

async function reportReadiness(response) {
  try {
    if (await progress.isReady()) {
      json(response, 200, { status: 'ready', version, ...(build && { buildId: build.buildId }) });
      return;
    }
  } catch (error) {
    console.error('Хранилище профиля недоступно:', error.code);
  }
  json(response, 503, { status: 'unavailable', version });
}

async function readBody(request, maxBytes) {
  if (Number(request.headers['content-length']) > maxBytes) {
    request.resume();
    throw new RequestError(413, 'Слишком большой запрос.');
  }
  let bytes = 0;
  const chunks = [];
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > maxBytes) {
      request.resume();
      throw new RequestError(413, 'Слишком большой запрос.');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, bytes);
}

async function readJson(request, maxBytes = 4096) {
  if (request.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
    throw new RequestError(415, 'Ожидается ответ в формате JSON.');
  }
  const body = await readBody(request, maxBytes);
  try {
    return JSON.parse(body.toString('utf8'));
  } catch {
    throw new RequestError(400, 'Не удалось прочитать ответ.');
  }
}

// Restored databases may retain both profile ID and sequence numbers.
const serverGeneration = randomUUID();
function attemptContext(profileId) {
  return createHash('sha256').update(JSON.stringify([serverGeneration, profileId, course.version])).digest('hex');
}

function localAttemptSnapshot() {
  const context = { attemptRevisions: Object.create(null) };
  const state = progress.snapshot(context);
  return { state, stateRevision: progress.stateRevision(), attemptContext: attemptContext(context.profileId),
    attemptRevisions: context.attemptRevisions, learningEntry: progress.learningEntry() };
}

async function attemptSnapshot() {
  if (progress.readSnapshot) return progress.readSnapshot(localAttemptSnapshot);
  const context = { attemptRevisions: Object.create(null) };
  const state = await progress.snapshot(context);
  return { state, attemptContext: attemptContext(context.profileId), attemptRevisions: context.attemptRevisions };
}

async function hasTutorAttempt({ exerciseId, attemptId, attemptContext: context }) {
  const localProfile = progress.profileId?.();
  if (localProfile && context !== attemptContext(localProfile)) return false;
  const { profileId, attempt } = await progress.lookupTutorAttempt(exerciseId);
  if (!profileId || context !== attemptContext(profileId)) return false;
  // A newer attempt with an incompatible mode or version invalidates older proofs.
  return attempt !== null && attempt.id === attemptId && attempt.contentVersion === course.version &&
    (attempt.mode === 'lesson' || attempt.mode === 'review');
}

async function recordAttempt(request) {
  const body = await readJson(request);
  if (!body || typeof body !== 'object' ||
      typeof body.requestId !== 'string' || !/^[a-f0-9-]{36}$/u.test(body.requestId)) {
    throw new RequestError(400, 'Некорректный идентификатор попытки.');
  }
  const { requestId, exerciseId, mode, answer, activeAnswerMs, draft } = body;
  validateDraftReceipt(draft);
  if (activeAnswerMs !== undefined && !isActiveAnswerMs(activeAnswerMs)) {
    throw new RequestError(400, 'Не удалось прочитать замер времени ответа.');
  }
  const isDiagnostic = diagnostics.has(exerciseId);
  const exercise = diagnostics.get(exerciseId) ?? lessonExercises.get(exerciseId);
  if (!exercise || (mode !== 'review' && mode !== (isDiagnostic ? 'diagnostic' : 'lesson'))) {
    throw new RequestError(400, 'Задание недоступно в этом режиме.');
  }
  const evaluated = isCardText(answer, 240) ? assessCourseAnswer(exercise, answer) : null;
  if (!evaluated) throw new RequestError(400, 'Проверьте, что ответ заполнен полностью.');
  const expectedProfile = progress.profileId?.() ?? await progress.attemptProfile();
  const { attemptRevision } = body;
  if (body.attemptContext !== attemptContext(expectedProfile) ||
      !Number.isSafeInteger(attemptRevision) || attemptRevision < 0) {
    throw new RequestError(409, 'Профиль или занятие изменились. Обновите страницу и проверьте задание.', 'stale_session');
  }
  const { status, assessment } = evaluated;
  const correct = status === 'format' ? null : status === 'correct';
  if ((correct !== null || progress.answerAssessments) &&
      !await progress.record({ requestId, exerciseId, mode, correct, activeAnswerMs, draft, assessment, attemptRevision, expectedProfile,
        ...(mode === 'diagnostic' ? { particleAnswer: answer } : {}),
        textAnswer: exercise.kind === 'input' ? answer : undefined })) {
    throw new RequestError(409, 'Это задание уже обновилось. Перезагрузите страницу.');
  }
  return {
    result: { correct, ...(status === 'format' ? { status } : { expected: exercise.answers[0],
      explanation: exercise.explanation, source: assessmentSources.get(exerciseId) }), ...(assessment ? { assessment } : {}) },
    ...await attemptSnapshot(),
  };
}

const isUuid = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(value);
const isCardKey = value => typeof value === 'string' && /^[a-z][a-z0-9-]{0,119}$/u.test(value);
const isCardRevision = value => Number.isSafeInteger(value) && value >= 0;
const isRating = value => ['again', 'hard', 'good', 'easy'].includes(value);
const isCardText = (value, limit) => typeof value === 'string' && value.length <= limit &&
  value.isWellFormed() && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(value);

const preparationLessons = new Map(Array.from(lessonSound.decks, ([topicId, cards]) =>
  [topicId, createLessonPreparation(topicId, cards)]));

function preparationEdition(lesson, state) {
  const active = state?.preparation;
  if (!active || active.version === lesson.version) return { snapshot: active ?? null };
  // Reading another edition never replaces an issued question or its results. Move the
  // snapshot into the archive only on the first successful action in the selected edition.
  const snapshot = state.preparationArchive?.find(item => item.version === lesson.version) ?? null;
  const editionNotice = snapshot ? 'Открыта сохранённая позиция этой редакции. Результаты другой редакции остаются в профиле.' :
    'Задания изменились. Прежние результаты сохранены. Новая редакция начинается с первой карточки.';
  return { snapshot, editionNotice };
}

function lessonOrigin(value, topicId) {
  return preparationOrigin(value, id => recoveryPractice.blocks.get(id)?.topicId === topicId,
    undefined, deepLessons.get(topicId)?.page);
}

function preparationContext(profileId, topicId, version) {
  return attemptContext([profileId, 'lesson-preparation', topicId, version]);
}

function preparationDraftBinding(topicId, itemId, version) {
  // Preparation item IDs identify an edition, round and position.
  return { mode: 'guided', exerciseId: `preparation:${topicId}:${itemId}`, version };
}

function isPreparationInput(lesson, state, itemId) {
  const { snapshot } = preparationEdition(lesson, state);
  const active = lesson.view(snapshot);
  return active?.step === 'question' && active.itemId === itemId &&
    active.question?.kind === 'input' && !active.question.audio;
}

async function localLessonPreparation(request) {
  const store = progress.wishes;
  if (!store) throw new RequestError(501, 'Занятие доступно в локальном профиле.');
  const read = request.method === 'GET';
  const input = read ? null : await readJson(request);
  const topicId = read ? new URL(request.url, 'http://localhost').searchParams.get('topic') : input?.topicId;
  const lesson = preparationLessons.get(topicId);
  if (!lesson) throw new RequestError(404, 'Для этой темы ещё нет этапов слов и кандзи.');
  const context = profileId => preparationContext(profileId, topicId, lesson.version);
  const present = (profileId, { revision, state }) => {
    const { snapshot, editionNotice } = preparationEdition(lesson, state);
    const view = lesson.view(snapshot);
    if (!view) throw new RequestError(409, 'Проверьте сохранённое состояние занятия.', 'stale_session');
    return { profileId, revision, attemptContext: context(profileId), ...view, editionNotice };
  };
  if (read) return progress.readSnapshot(() => present(progress.profileId(), store.get(topicId)));
  const profileId = progress.profileId();
  if (profileId !== input.profileId) throw new RequestError(409, 'Открыт другой профиль.', 'profile_changed');
  if (input.attemptContext !== context(profileId) || input.version !== lesson.version) {
    throw new RequestError(409, 'Обновите занятие и продолжите с текущего шага.', 'stale_session');
  }
  const { action, requestId, revision, itemId, answer, draft } = input;
  const origin = lessonOrigin(input.origin, topicId);
  if (!isUuid(requestId) || !isCardRevision(revision) || !isCardKey(itemId) ||
      ((input.heard !== undefined || draft !== undefined) && action !== 'answer') ||
      (input.heard !== undefined && input.heard !== true) ||
      (input.origin !== undefined && (!origin || origin !== input.origin)) ||
      !['next', 'answer', 'skip', 'skip-phase', 'repeat'].includes(action) ||
      (action === 'answer' ? !isCardText(answer, 240) || !answer.trim() : answer !== undefined) ||
      Object.keys(input).some(key => !['action', 'profileId', 'topicId', 'attemptContext', 'version',
        'revision', 'requestId', 'itemId', 'answer', 'origin', 'heard', 'draft'].includes(key))) {
    throw new RequestError(400, 'Проверьте действие и ответ.');
  }
  validateDraftReceipt(draft);
  if (draft && (draft.itemId !== itemId || draft.attemptContext !== input.attemptContext)) {
    throw new RequestError(409, 'Черновик относится к другому вопросу или запуску.', 'stale_draft');
  }
  const draftFor = action === 'answer' ? state => {
    if (!isPreparationInput(lesson, state, itemId)) return null;
    const binding = preparationDraftBinding(topicId, itemId, lesson.version);
    // Older clients may still submit an answer without a shared draft.
    return draft || progress.answerDrafts.get(binding).revision > 0 ? binding : null;
  } : undefined;
  const result = store.record(input, state => {
    const { snapshot, editionNotice } = preparationEdition(lesson, state);
    // This is a client-reported end of playback for practice only. It cannot certify mastery.
    if (action === 'answer' && Boolean(lesson.view(snapshot)?.question?.audio) !== Boolean(input.heard)) return null;
    const preparation = lesson.advance(snapshot, { action, itemId, ...(answer !== undefined ? { answer } : {}) });
    if (!preparation) return null;
    const saved = { ...(state ?? deepLessons.get(topicId)?.initial() ?? {}), preparationOrigin: origin };
    if (editionNotice) {
      const archive = (saved.preparationArchive ?? []).filter(item => item.version !== lesson.version);
      return { ...saved, preparationArchive: [...archive, saved.preparation], preparation };
    }
    return { ...saved, preparation };
  }, topicId, draftFor);
  if (!result) throw new RequestError(409, 'Занятие уже изменилось. Проверьте текущий шаг.', 'preparation_changed');
  if (result.staleDraft) throw new RequestError(409, 'Ответ уже отправлялся из другого окна. Откройте текущий шаг.', 'stale_draft');
  return present(profileId, result);
}

function practiceContext(profileId, { page, version }) {
  return attemptContext([profileId, page, version]);
}

function practiceDraftBinding(topicId, exerciseId, version) {
  // Guided catalog IDs cannot contain colons.
  return { mode: 'guided', exerciseId: `practice:${topicId}:${exerciseId}`, version };
}

function isPracticeInput({ bank, view }, state, exerciseId) {
  if (bank.get(exerciseId)?.kind !== 'input' || state?.step !== 'question' || state.id !== exerciseId) return false;
  return view(bank, state) !== null;
}

function practiceReturnFor(topicId, value, previous) {
  if (typeof value !== 'string') return undefined;
  const page = deepLessons.get(topicId).page;
  const acceptsBlock = blockId =>
    recoveryPractice.blocks.get(blockId)?.topicId === topicId &&
    recoveryTransfers.byTopic.get(topicId)?.requiredBlocks.some(block => block.id === blockId);
  const href = practiceResumeHref(page, value, acceptsBlock);
  if (!href || href === '#/' + page) return undefined;
  if (!previous) return href;
  const params = new URLSearchParams(href.split('?')[1]);
  const budget = readSenseiBudget(params, 'session');
  const merged = practiceResumeHref(page, previous, acceptsBlock, budget);
  if (!params.has('origin') && !params.has('course')) return merged;
  const mergedBudget = readSenseiBudget(new URLSearchParams(merged.split('?')[1]), 'session');
  return practiceResumeHref(page, href, acceptsBlock, mergedBudget);
}

function currentCourseFinal(topicId, mode) {
  if (!['final', 'final-text'].includes(mode)) return undefined;
  const state = progress.snapshot();
  const entry = progress.learningEntry?.();
  if (entry?.path !== 'beginner' || entry.target) return undefined;
  const step = activeRecoveryCourseStep(state, entry);
  if (step?.topicId !== topicId) return undefined;
  if (step.kind === 'course-final') return step;
  if (mode === 'final-text' && step.kind === 'recovery-practice' &&
      ['listening', 'speaking'].includes(step.skillId)) {
    return textCourseFinal(step, activeRecoveryCourseStep(state, entry, true, topicId), topicId);
  }
}

async function localWishes(request, topicId) {
  const engine = deepLessons.get(topicId);
  const { version, bank, view, advance } = engine;
  const store = progress.wishes;
  if (!store) throw new RequestError(501, 'Практика урока доступна в локальном профиле.');
  const present = (profileId, { revision, state }, mode) => {
    const lesson = view(bank, state);
    if (!lesson) throw new RequestError(409, 'Проверьте сохранённую версию практики.', 'stale_session');
    const final = currentCourseFinal(topicId, mode);
    // A replay can arrive after another client finished the last question.
    // The receipt still needs the saved balance when there is no next step.
    const saved = ['final', 'final-text'].includes(mode) && practiceReturnFor(topicId, state?.practiceReturn);
    return { profileId, attemptContext: practiceContext(profileId, engine), revision, ...lesson,
      ...(saved && saved.startsWith('#/' + engine.page + '?course=') && { returnHref: saved }),
      ...(final && { canDeclineCourseFinal: true, ...(final.textOnly && { courseFinalTextAvailable: true }) }) };
  };
  if (request.method === 'GET') {
    const mode = new URL(request.url, 'http://localhost').searchParams.get('course');
    return progress.readSnapshot(() => present(progress.profileId(), store.get(topicId), mode));
  }
  const input = await readJson(request);
  const profileId = progress.profileId();
  if (input?.profileId !== profileId) throw new RequestError(409, 'Открыт другой профиль.', 'profile_changed');
  if (input.attemptContext !== practiceContext(profileId, engine) || input.version !== version) {
    throw new RequestError(409, 'Обновите урок и продолжите с сохранённого места.', 'stale_session');
  }
  const { action, requestId, revision, questionId, answer, draft, returnHref, courseFinal } = input;
  const practiceReturn = practiceReturnFor(topicId, returnHref);
  const declineFinal = action === 'decline-course-final';
  const skipMedia = action === 'continue-course-final-text';
  if (!isUuid(requestId) || !isCardRevision(revision) ||
      (returnHref !== undefined && returnHref !== practiceReturn) ||
      (courseFinal !== undefined && !['final', 'final-text'].includes(courseFinal)) ||
      declineFinal && courseFinal === undefined || skipMedia && courseFinal !== 'final-text' ||
      !declineFinal && !skipMedia && !['start', 'next', 'answer', 'skip', 'reveal', 'help', 'easy', 'test', 'more', 'delayed', 'review'].includes(action) ||
      (action === 'answer' ? !isCardKey(questionId) || !isCardText(answer, 240) || !answer.trim() :
        questionId !== undefined || answer !== undefined || draft !== undefined) ||
      Object.keys(input).some(key => !['action', 'profileId', 'attemptContext', 'version', 'requestId',
        'revision', 'questionId', 'answer', 'draft', 'returnHref', 'courseFinal'].includes(key))) throw new RequestError(400, 'Проверьте действие и ответ.');
  validateDraftReceipt(draft);
  const draftFor = action === 'answer' ? state => isPracticeInput(engine, state, questionId) &&
    (!draft || isCardRevision(draft.questionRound) && draft.questionRound > 0 && draft.questionRound === state.round)
    ? practiceDraftBinding(topicId, questionId, version) : null : undefined;
  const result = store.record(input, (state, now) => {
    if (declineFinal || skipMedia) {
      const final = currentCourseFinal(topicId, courseFinal);
      if (!final || skipMedia && !final.textOnly) return null;
      return { ...(state?.step ? state : { ...engine.initial(), ...state }),
        ...(declineFinal && { courseFinalDeclined: version }),
        ...(final.textOnly && { courseFinalMediaSkipped: version }) };
    }
    const updated = advance(bank, state, input, now);
    if (!updated) return null;
    if (action === 'answer') tutorExerciseGate.recordAnswer(topicId, updated);
    const newRound = ['start', 'more', 'review', 'delayed'].includes(action);
    if (practiceReturn) updated.practiceReturn = practiceReturnFor(topicId, practiceReturn, newRound ? undefined : state?.practiceReturn);
    else if (newRound || action === 'test') delete updated.practiceReturn;
    return updated;
  }, topicId, draftFor);
  if (!result) throw new RequestError(409, 'Шаг уже изменился. Откройте урок ещё раз.', 'wishes_changed');
  if (result.staleDraft) throw new RequestError(409, 'Ответ уже отправлялся из другого окна. Откройте текущий шаг.', 'stale_draft');
  return progress.readSnapshot(() => present(profileId, result, courseFinal));
}

async function localParticlePractice(request) {
  const store = progress.particlePractice;
  if (!store) throw new RequestError(501, 'Практика частиц доступна в локальном профиле.');
  const contextFor = profileId => attemptContext([profileId, 'particle-practice', particlePracticeVersion]);
  if (request.method === 'GET') {
    return progress.readSnapshot(() => {
      const profileId = progress.profileId();
      return { profileId, attemptContext: contextFor(profileId), ...store.getView() };
    });
  }
  const input = await readJson(request);
  const profileId = progress.profileId();
  const context = contextFor(profileId);
  if (input?.profileId !== profileId) {
    throw new RequestError(409, 'Открыт другой локальный профиль.', 'profile_changed');
  }
  if (input.attemptContext !== context || input.version !== particlePracticeVersion) {
    throw new RequestError(409, 'Практика изменилась. Откройте текущий шаг.', 'stale_session');
  }
  const { action, requestId, revision, questionId, answer } = input;
  if (!isUuid(requestId) || !isCardRevision(revision) ||
      !['start', 'continue', 'answer', 'exit', 'resume', 'start-transfer'].includes(action) ||
      (action === 'answer' ? !isCardKey(questionId) || !isCardText(answer, 240) || !answer.trim() :
        questionId !== undefined || answer !== undefined)) {
    throw new RequestError(400, 'Проверьте действие и ответ.');
  }
  const view = store.record(input);
  if (!view) throw new RequestError(409, 'Шаг уже обновился. Откройте практику ещё раз.', 'particle_practice_changed');
  if (view.invalidAnswer) throw new RequestError(400, 'Проверьте формат ответа.', 'particle_practice_invalid_answer');
  return { profileId, attemptContext: context, ...view };
}

function validateDraftReceipt(draft) {
  if (draft === undefined) return;
  if (!isUuid(draft?.writer) || !(draft.revision === null || isCardRevision(draft.revision)) ||
      !(draft.generation === null || isCardRevision(draft.generation))) {
    throw new RequestError(400, 'Не удалось прочитать редакцию черновика.');
  }
  if (draft.profileId !== progress.profileId?.()) throw new RequestError(409, 'Открыт другой локальный профиль.');
}

function requireDraftWrite({ revision, text, writer }) {
  if (!isCardRevision(revision) || !isUuid(writer) || (text !== null && (!isCardText(text, 240) || !text.length))) {
    throw new RequestError(400, 'Не удалось сохранить черновик.');
  }
}

function scopedAnswerDraft(input, saving, store, binding, available) {
  if (!saving) return progress.readSnapshot(() => {
    if (available()) return { draft: store.get(binding), available: true };
    return { draft: { revision: 0, generation: 0, text: null, previousText: null }, available: false };
  });
  requireDraftWrite(input);
  const { revision, text, writer } = input;
  return store.save({ ...binding, revision, text, writer }, () => {
    if (!available()) throw new RequestError(409, 'Откройте текущий письменный вопрос.', 'stale_question');
    return true;
  });
}

function practiceAnswerDraft(input, saving, store) {
  const { profileId, lessonId, exerciseId, version } = input;
  const engine = deepLessons.get(lessonId);
  if (!engine) throw new RequestError(404, 'Практика урока недоступна.');
  if (!isCardKey(exerciseId)) throw new RequestError(400, 'Проверьте идентификатор задания.');
  const binding = practiceDraftBinding(lessonId, exerciseId, version);
  const questionRound = saving ? input.questionRound : Number(input.questionRound);
  const available = () => {
    if (profileId !== progress.profileId()) throw new RequestError(409, 'Открыт другой профиль.', 'profile_changed');
    if (version !== engine.version || input.attemptContext !== practiceContext(profileId, engine)) {
      throw new RequestError(409, 'Практика обновилась. Откройте текущий шаг.', 'stale_session');
    }
    const state = progress.wishes.get(lessonId)?.state;
    return isCardRevision(questionRound) && questionRound > 0 && state?.round === questionRound &&
      isPracticeInput(engine, state, exerciseId);
  };
  return scopedAnswerDraft(input, saving, store, binding, available);
}

function preparationAnswerDraft(input, saving, store) {
  const { profileId, lessonId, exerciseId, version } = input;
  const lesson = preparationLessons.get(lessonId);
  if (!lesson) throw new RequestError(404, 'Для этой темы ещё нет этапов слов и кандзи.');
  if (!isCardKey(exerciseId)) throw new RequestError(400, 'Проверьте идентификатор задания.');
  const binding = preparationDraftBinding(lessonId, exerciseId, version);
  const available = () => {
    if (profileId !== progress.profileId()) throw new RequestError(409, 'Открыт другой профиль.', 'profile_changed');
    if (version !== lesson.version || input.attemptContext !== preparationContext(profileId, lessonId, lesson.version)) {
      throw new RequestError(409, 'Занятие обновилось. Откройте текущий шаг.', 'stale_session');
    }
    return isPreparationInput(lesson, progress.wishes.get(lessonId)?.state, exerciseId);
  };
  return scopedAnswerDraft(input, saving, store, binding, available);
}

async function localAnswerDraft(request) {
  const store = progress.answerDrafts;
  if (!store) throw new RequestError(501, 'Общие черновики доступны в профиле SQLite.');
  const saving = request.method === 'PUT';
  const input = saving ? await readJson(request) : Object.fromEntries(new URL(request.url, 'http://localhost').searchParams);
  const { profileId, mode, exerciseId, version, lessonId, revision, text, writer } = input ?? {};
  if (mode === 'practice') return practiceAnswerDraft(input, saving, store);
  if (mode === 'preparation') return preparationAnswerDraft(input, saving, store);
  if (profileId !== progress.profileId()) throw new RequestError(409, 'Открыт другой локальный профиль.');
  let actualVersion, question, available;
  if (mode === 'guided' || mode === 'guided-delayed') {
    const route = lessonRoutes.get(lessonId);
    if (!route) throw new RequestError(404, 'Маршрут урока недоступен.');
    const part = mode === 'guided' ? 'main' : 'delayed';
    const questions = part === 'main' ? [...route.words.checks, ...route.kanji.checks, ...route.grammar.checks, route.reinforcement]
      : [route.delayed];
    question = questions.find(item => item.id === exerciseId);
    actualVersion = route.version;
    available = () => {
      const saved = progress.lessonRouteProgress.get(lessonId, route.version);
      const view = lessonRouteView(route, lessonsById.get(lessonId), saved, part, new Date());
      return view.content?.question?.id === exerciseId && (!view.feedback ||
        (['reinforcement', 'delayed'].includes(view.step) && view.feedback.status === 'incorrect'));
    };
  } else {
    const diagnostic = diagnostics.has(exerciseId);
    if (mode === 'review' || mode === (diagnostic ? 'diagnostic' : 'lesson')) {
      question = diagnostics.get(exerciseId) ?? lessonExercises.get(exerciseId);
    }
    actualVersion = course.version;
    available = () => progress.draftQuestionAvailable(mode, exerciseId);
  }
  if (question?.kind !== 'input') throw new RequestError(404, 'У этого задания нет текстового черновика.');
  if (version !== actualVersion) throw new RequestError(409, 'Редакция задания обновилась.');
  const binding = { mode, exerciseId, version };
  if (!saving) return { draft: store.get(binding), available: available() };
  if (input.attemptContext !== attemptContext(profileId)) {
    throw new RequestError(409, 'Профиль обновился. Перезагрузите страницу перед сохранением.', 'stale_session');
  }
  requireDraftWrite(input);
  return store.save({ ...binding, revision, text, writer }, available);
}

function cardContext() {
  const profileId = progress.profileId();
  return { profileId, attemptContext: attemptContext(profileId) };
}

function requireCardContext(body) {
  const context = cardContext();
  if (body?.profileId !== context.profileId || body?.attemptContext !== context.attemptContext) {
    throw new RequestError(409, 'Профиль или список карточек изменился. Откройте карточку заново.', 'stale_session');
  }
  return context.profileId;
}

async function cardAction(request, path) {
  if (!progress.revealCard) throw new RequestError(501, 'Карточки доступны в локальной версии.');
  const body = await readJson(request);
  if (!isCardKey(body?.cardId)) {
    throw new RequestError(400, 'Укажите карточку.');
  }
  if (body.activeReviewMs !== undefined &&
      (path !== '/api/cards/review' || body.early === true || !isActiveAnswerMs(body.activeReviewMs))) {
    throw new RequestError(400, 'Не удалось прочитать замер времени повторения.');
  }
  if (body.receiptOnly !== undefined && (path === '/api/cards/reveal' || typeof body.receiptOnly !== 'boolean')) {
    throw new RequestError(400, 'Проверьте режим сверки оценки.');
  }
  requireCardContext(body);
  if (path === '/api/cards/undo') {
    if (!isUuid(body.requestId) || !isUuid(body.reviewRequestId) ||
        !isCardRevision(body.revision) || !isCardKey(body.contentVersion)) {
      throw new RequestError(400, 'Укажите оценку и текущую версию карточки.');
    }
    const receipt = progress.undoCardReview(body);
    if (!receipt) throw new RequestError(409, 'Эту оценку нельзя отменить в текущей версии карточки.');
    return receipt;
  }
  if (body.early !== undefined && typeof body.early !== 'boolean') {
    throw new RequestError(400, 'Проверьте режим повторения карточки.');
  }
  if (body.newPractice !== undefined && (path !== '/api/cards/review' || typeof body.newPractice !== 'boolean' || body.early)) {
    throw new RequestError(400, 'Проверьте режим новых карточек.');
  }
  if (path === '/api/cards/reveal') {
    if (!isCardRevision(body.revision) || !isCardKey(body.contentVersion)) {
      throw new RequestError(400, 'Укажите версию карточки.');
    }
    const revealed = progress.readSnapshot(() => progress.revealCard(body.cardId, undefined, body));
    if (revealed === undefined) throw new RequestError(404, 'Карточка ещё не открыта.');
    if (revealed === null) throw new RequestError(409, 'Карточка сейчас недоступна. Обновите список.');
    return revealed;
  }
  const correcting = path === '/api/cards/correct';
  if (!isUuid(body.requestId) || (correcting && (!isUuid(body.reviewRequestId) || body.early)) ||
      !isRating(body.rating) ||
      !isCardRevision(body.revision) || !isCardKey(body.contentVersion)) {
    throw new RequestError(400, 'Проверьте оценку и версию карточки.');
  }
  const reviewed = correcting ? progress.correctCard(body) : progress.reviewCard(body);
  if (!reviewed) throw new RequestError(409, body.newPractice
    ? 'Карточка уже оценена или дневной лимит исчерпан. Обновите список.'
    : 'Расписание изменилось. Обновите список карточек.');
  return reviewed;
}

async function offlineCardAction(request, path) {
  if (!progress.prepareOfflineCards) throw new RequestError(501, 'Офлайн-карточки доступны в локальном профиле.');
  if (request.method === 'GET') {
    return progress.readSnapshot(() => {
      const context = cardContext();
      return { ...context, previousBatchId: progress.offlinePreparationRevision(context.profileId) };
    });
  }
  const body = await readJson(request);
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new RequestError(400, 'Проверьте запрос.');
  if (path.endsWith('/prepare')) {
    const limit = body.limit ?? 40;
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new RequestError(400, 'Выберите от 1 до 100 карточек.');
    const profileId = requireCardContext(body);
    const { requestId, previousBatchId } = body;
    if (!isUuid(requestId) || (previousBatchId !== null && !isUuid(previousBatchId))) {
      throw new RequestError(400, 'Не удалось прочитать редакцию подготовки набора.');
    }
    const prepared = progress.prepareOfflineCards(limit, undefined, { profileId, requestId, previousBatchId });
    if (!prepared) throw new RequestError(409, 'Набор или карточки изменились. Обновите подготовку.', 'offline_preparation_changed');
    return prepared;
  }

  const { requestId, batchId, profileId, cardId, rating, revision, contentVersion, reviewedAt } = body;
  if (!isUuid(requestId) || !isUuid(batchId) || !isCardKey(cardId) || !isRating(rating) ||
      !isCardRevision(revision) || !isCardKey(contentVersion) || typeof profileId !== 'string' ||
      !profileId || profileId.length > 128 || typeof reviewedAt !== 'string' || reviewedAt.length !== 24) {
    throw new RequestError(400, 'Проверьте карточку, оценку и время офлайн-ответа.');
  }
  const date = new Date(reviewedAt);
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== reviewedAt) {
    throw new RequestError(400, 'Укажите время офлайн-ответа в UTC.');
  }
  if (progress.profileId() !== profileId) throw new RequestError(409, 'Офлайн-ответ относится к другому профилю.', 'profile_changed');
  const receipt = progress.reviewOfflineCard({ requestId, batchId, profileId, cardId, rating, revision, contentVersion, reviewedAt });
  if (!receipt) throw new RequestError(409, 'Версия карточки, время ответа или подготовленный набор изменились.', 'card_conflict');
  return receipt;
}

const editorActions = new Set(['create', 'edit', 'pause', 'resume', 'restore-version']);
const cardTypeKeys = new Set(cardTypes.map(type => type.key));
const cardDirectionKeys = new Set(cardDirections.map(direction => direction.key));
const cardOrigins = new Set(['course', 'anki', 'manual']);
const detailKeys = new Set(cardDetailFields.map(field => field.key));
const filterKeys = ['q', 'cardType', 'direction', 'origin', 'level', 'lessonId', 'chapter'];

function cardFormatInput(body) {
  const { cardType, direction, details } = body;
  if ((cardType !== undefined && !cardTypeKeys.has(cardType)) ||
      (direction !== undefined && !cardDirectionKeys.has(direction)) ||
      (cardType !== undefined && !['text', 'sentence-translation'].includes(cardType) &&
        direction !== undefined && direction !== 'custom')) {
    throw new RequestError(400, 'Проверьте тип карточки и направление.');
  }
  const format = {};
  if (cardType !== undefined) format.cardType = cardType;
  if (direction !== undefined) format.direction = direction;
  if (details === undefined) return format;
  if (!details || typeof details !== 'object' || Array.isArray(details) ||
      Object.keys(details).some(key => !detailKeys.has(key))) {
    throw new RequestError(400, 'Проверьте дополнительные поля карточки.');
  }
  format.details = {};
  for (const { key, maxLength } of cardDetailFields) {
    if (!Object.hasOwn(details, key)) continue;
    if (!isCardText(details[key], maxLength)) throw new RequestError(400, 'Проверьте дополнительные поля карточки.');
    const value = details[key].trim();
    if (!value) continue;
    if (key === 'level' && !cardLevels.includes(value)) throw new RequestError(400, 'Выберите уровень JLPT.');
    format.details[key] = value;
  }
  return format;
}

function cardFilter(source) {
  if (!source || typeof source !== 'object' || Array.isArray(source) ||
      Object.keys(source).some(key => !filterKeys.includes(key))) {
    throw new RequestError(400, 'Проверьте фильтры карточек.');
  }
  const filter = {};
  for (const key of filterKeys) {
    if (!Object.hasOwn(source, key)) continue;
    if (!isCardText(source[key], 200)) throw new RequestError(400, 'Проверьте фильтры карточек.');
    const value = source[key].trim();
    if (value) filter[key] = value;
  }
  if ((filter.cardType && !cardTypeKeys.has(filter.cardType)) ||
      (filter.direction && !cardDirectionKeys.has(filter.direction)) ||
      (filter.origin && !cardOrigins.has(filter.origin)) ||
      (filter.level && !cardLevels.includes(filter.level)) ||
      (filter.lessonId && !lessonIds.has(filter.lessonId))) {
    throw new RequestError(400, 'Проверьте фильтры карточек.');
  }
  return filter;
}

function cardCollectionFor(request) {
  const id = new URL(request.url, 'http://localhost').searchParams.get('collectionId');
  if (id === null) return null;
  if (!isUuid(id)) throw new RequestError(400, 'Укажите подборку карточек.');
  const collection = progress.cardCollections?.get(id.toLowerCase());
  if (!collection) throw new RequestError(404, 'Подборка карточек не найдена.');
  return collection;
}

async function cardCollectionAction(request) {
  const collections = progress.cardCollections;
  if (!collections) throw new RequestError(501, 'Подборки карточек доступны в локальном профиле.');
  if (request.method === 'GET') {
    return progress.readSnapshot(() => ({ collections: collections.list(), ...cardContext() }));
  }
  const body = await readJson(request);
  if (!isUuid(body?.id) || !['save', 'remove'].includes(body.action) ||
      (body.revision !== undefined && (!isCardRevision(body.revision) || body.revision < 1))) {
    throw new RequestError(400, 'Проверьте запрос к подборке.');
  }
  const profileId = requireCardContext(body);
  const id = body.id.toLowerCase();
  if (body.action === 'remove') {
    if (body.revision === undefined) throw new RequestError(400, 'Укажите версию подборки.');
    if (!collections.remove(id, body.revision, undefined, profileId)) throw new RequestError(409, 'Подборка уже изменилась.');
    return { removed: id };
  }
  if (!isCardText(body.name, 80) || !body.name.trim()) throw new RequestError(400, 'Введите название подборки.');
  const collection = collections.save({ id, revision: body.revision, name: body.name.trim(), filter: cardFilter(body.filter), profileId });
  if (!collection) throw new RequestError(409, 'Подборка уже изменилась.');
  return { collection };
}

function listPage(params, defaultLimit) {
  const index = (name, fallback) => {
    const value = params.get(name);
    return value === null ? fallback : /^\d+$/u.test(value) ? Number(value) : NaN;
  };
  const offset = index('offset', 0);
  const limit = index('limit', defaultLimit);
  if (!isCardRevision(offset) || !Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new RequestError(400, 'Проверьте номер страницы и размер списка.');
  }
  return { offset, limit };
}

async function cardEditorAction(request) {
  const editor = progress.cardEditor;
  if (!editor) throw new RequestError(501, 'Редактор карточек доступен в локальном профиле.');
  if (request.method === 'GET') {
    const delimiter = request.url.indexOf('?');
    const params = new URLSearchParams(delimiter === -1 ? '' : request.url.slice(delimiter + 1));
    const cardId = params.get('cardId');
    if (cardId !== null) {
      if (!isCardKey(cardId)) throw new RequestError(400, 'Укажите карточку.');
      return progress.readSnapshot(() => {
        const detail = editor.detail(cardId);
        if (!detail) throw new RequestError(404, 'Карточка не найдена.');
        return { ...detail, ...cardContext() };
      });
    }
    const filter = cardFilter(Object.fromEntries(filterKeys.filter(key => params.has(key)).map(key => [key, params.get(key)])));
    const page = listPage(params, 100);
    return progress.readSnapshot(() => ({ ...editor.list({ ...filter, ...page }), ...cardContext() }));
  }

  const body = await readJson(request, 64 * 1024);
  const action = body?.action;
  if (!editorActions.has(action) || !isUuid(body.requestId)) {
    throw new RequestError(400, 'Укажите действие редактора и идентификатор запроса.');
  }
  const profileId = requireCardContext(body);
  if (body.receiptOnly !== undefined && typeof body.receiptOnly !== 'boolean') {
    throw new RequestError(400, 'Проверьте режим сверки изменения.');
  }
  const data = { requestId: body.requestId, profileId, receiptOnly: body.receiptOnly === true };
  if (action !== 'create') {
    if (!isCardKey(body.cardId) || !isCardRevision(body.revision) || !isCardKey(body.contentVersion)) {
      throw new RequestError(400, 'Укажите карточку и её версию.');
    }
    Object.assign(data, { cardId: body.cardId, revision: body.revision, contentVersion: body.contentVersion });
  }
  if (action === 'create' || action === 'edit') {
    const linkedLessonId = body.linkedLessonId ?? null;
    const sourceLabel = body.sourceLabel ?? null;
    if (!isCardText(body.prompt, 2000) || !body.prompt.trim() || !isCardText(body.answer, 6000) || !body.answer.trim() ||
        (linkedLessonId !== null && !lessonIds.has(linkedLessonId)) ||
        (sourceLabel !== null && !isCardText(sourceLabel, 300))) {
      throw new RequestError(400, 'Проверьте текст карточки, связанный урок и источник.');
    }
    Object.assign(data, { prompt: body.prompt, answer: body.answer, linkedLessonId, sourceLabel: sourceLabel?.trim() || null },
      cardFormatInput(body));
  }
  if (action === 'restore-version') {
    if (!isCardKey(body.restoreVersion)) throw new RequestError(400, 'Укажите версию для восстановления.');
    data.restoreVersion = body.restoreVersion;
  }
  const result = editor.mutate(action, data);
  if (!result) throw new RequestError(409, 'Карточка уже изменилась. Откройте её заново.');
  return result;
}

const candidateConflicts = {
  limit: 'Дневной лимит исчерпан. Завершите часть повторений или измените лимит.',
  duplicate: 'Такая карточка уже есть в профиле. Можно скрыть это предложение.',
  changed: 'Другой запрос уже изменил кандидата или занял этот идентификатор. Обновите список.',
  source: 'Сохранённый разбор чтения больше недоступен. Обновите список кандидатов.',
  stale_limit: 'Дневной лимит уже изменился. Обновите список и проверьте текущее значение.',
  stale_session: 'Профиль или список кандидатов изменился. Откройте список заново.',
};

async function localReadingCandidateOffers() {
  const store = await openLocalKnowledge();
  if (!store) return [];
  try {
    return store.readingCandidateOffers();
  } finally {
    store.close();
  }
}

async function cardCandidateAction(request) {
  const candidates = progress.cardCandidates;
  if (!candidates) throw new RequestError(501, 'Кандидаты в карточки доступны в локальном профиле.');
  if (request.method === 'GET') {
    const params = new URL(request.url, 'http://localhost').searchParams;
    const page = listPage(params, 20);
    const context = cardContext();
    const offers = await localReadingCandidateOffers();
    requireCardContext(context);
    const result = candidates.list(page, new Date(), offers, context.profileId);
    if (result.error) throw new RequestError(409, candidateConflicts[result.error], result.error);
    return { ...result, ...context };
  }

  const body = await readJson(request);
  const action = body?.action;
  if (!isUuid(body?.requestId)) throw new RequestError(400, 'Укажите идентификатор запроса.');
  const data = { requestId: body.requestId };
  if (action === 'set-limit') {
    if (!Number.isInteger(body.dailyLimit) || body.dailyLimit < 0 || body.dailyLimit > 100) {
      throw new RequestError(400, 'Укажите дневной лимит от 0 до 100.');
    }
    data.dailyLimit = body.dailyLimit;
  } else {
    if ((action !== 'approve' && action !== 'dismiss') || !isCardKey(body.candidateId)) {
      throw new RequestError(400, 'Укажите действие и кандидата в карточки.');
    }
    data.candidateId = body.candidateId;
  }
  data.profileId = requireCardContext(body);
  if (body.receiptOnly !== undefined && typeof body.receiptOnly !== 'boolean') {
    throw new RequestError(400, 'Проверьте режим сверки изменения.');
  }
  data.receiptOnly = body.receiptOnly === true;
  if (action === 'set-limit') {
    if ((!data.receiptOnly || body.limitRevision !== undefined) && !isCardRevision(body.limitRevision)) {
      throw new RequestError(409, candidateConflicts.stale_limit, 'stale_limit');
    }
    data.limitRevision = body.limitRevision;
  } else {
    if ((!data.receiptOnly || body.candidateRevision !== undefined) &&
        (typeof body.candidateRevision !== 'string' || !/^[a-f0-9]{64}$/u.test(body.candidateRevision))) {
      throw new RequestError(409, candidateConflicts.changed, 'changed');
    }
    data.candidateRevision = body.candidateRevision;
  }
  const readingOffers = action === 'approve' && !data.receiptOnly ? await localReadingCandidateOffers() : [];
  requireCardContext(body);
  const result = candidates.mutate(action, data, new Date(), readingOffers);
  if (result.error) throw new RequestError(409, candidateConflicts[result.error], result.error);
  return result;
}

async function studyPlan(request) {
  const { searchParams } = new URL(request.url, 'http://localhost');
  const mode = searchParams.get('mode') === 'today' ? 'today' : undefined;
  let minutes;
  if (request.method === 'PUT') {
    const input = (await readJson(request)) ?? {};
    minutes = input.minutes;
    if (!studyDurations.includes(minutes)) {
      throw new RequestError(400, 'Выберите длительность из списка.');
    }
    const profileId = progress.profileId?.() ?? await progress.attemptProfile();
    if (input.attemptContext !== attemptContext(profileId) || !studyDurations.includes(input.previousMinutes) ||
        !await progress.setStudyMinutes(minutes, { profileId, previousMinutes: input.previousMinutes })) {
      throw new RequestError(409, 'Профиль или длительность занятия изменились. Обновите план.', 'stale_plan');
    }
  } else {
    minutes = await progress.studyMinutes();
  }
  const home = mode === 'today' && searchParams.get('home') === '1';
  return { ...await planForMinutes(minutes, mode, false, home), durations: studyDurations };
}

async function planForMinutes(minutes, mode, reviewOnly = false, home = false) {
  if (progress.readSnapshot) return progress.readSnapshot(() => {
    const snapshot = home ? localAttemptSnapshot() : null;
    const duration = mode === 'session' ? minutes : progress.studyMinutes();
    return localStudyPlan(duration, mode, reviewOnly, snapshot);
  });
  const context = {};
  const state = await progress.snapshot(context);
  return { ...planFromState(state, minutes, mode, reviewOnly), attemptContext: attemptContext(context.profileId) };
}

function localStudyPlan(minutes, mode, reviewOnly, homeSnapshot) {
  const state = homeSnapshot?.state ?? progress.snapshot();
  return { ...planFromState(state, minutes, mode, reviewOnly), stateRevision: progress.stateRevision(),
    attemptContext: attemptContext(progress.profileId()), ...(homeSnapshot && { homeSnapshot }) };
}

function coursePreparationFor(topicId) {
  const engine = preparationLessons.get(topicId);
  if (!progress.wishes || !engine) return null;
  const state = progress.wishes.get(topicId).state;
  const { snapshot, editionNotice } = preparationEdition(engine, state);
  const origin = lessonOrigin(state?.preparationOrigin, topicId);
  return { view: engine.view(snapshot), snapshot, editionChanged: Boolean(editionNotice),
    originBlockId: snapshot && origin?.startsWith('#/recovery-practice/')
      ? origin.split('?')[0].split('/').at(-1) : undefined };
}

function courseWorkSince(topicId, lesson, afterGrammar = false) {
  const atOrAfter = id => {
    const position = courseTopicPosition(id);
    return position?.kind === 'goal' && position.lesson >= lesson;
  };
  const states = [...recoverySkills.keys()].map(skillId => progress.recoveryProgress?.getLatest(skillId)?.state);
  if (hasRecoveryWorkBeforePreparation(states, atOrAfter)) return true;
  // Stable IDs on older editions still indicate that this learner went further.
  const history = progress.recoveryPracticeProgress?.exportHistory();
  const alreadyStarted = ({ blockId }) => {
    const variant = recoveryVariants.byId.get(blockId);
    if (variant?.repair) return false;
    const block = recoveryPractice.blocks.get(blockId) ?? variant?.base;
    if (afterGrammar && block?.topicId === topicId && block.skillId === 'grammar') return false;
    return atOrAfter(block?.topicId);
  };
  if (history?.attempts.some(alreadyStarted) || history?.guidedInputs?.some(alreadyStarted)) return true;
  // Independent practice and preparation have separate snapshots, even on older profiles.
  const laterTopicIds = coursePositions.filter(position => position.lesson > lesson)
    .flatMap(position => position.topicIds);
  return progress.wishes?.hasWorkIn(laterTopicIds) ?? false;
}

function coursePracticeFor(topicId, savedState) {
  const engine = deepLessons.get(topicId);
  if (!engine || !progress.wishes) return;
  const saved = savedState === undefined ? progress.wishes.get(topicId).state : savedState;
  const view = engine.view(engine.bank, saved);
  if (!view) return;
  const finals = saved?.runs?.filter(run => run.mode === 'test') ?? [];
  const failedFinal = finals.at(-1)?.passed === false;
  const freshFinal = hasFreshFinal(engine.bank, saved?.step ? saved : engine.initial());
  return { page: engine.page, view, failedFinal, canRetryFinal: failedFinal && freshFinal, freshFinal,
    activeFinal: saved?.mode === 'test' && view.step === 'question',
    declined: saved?.courseFinalDeclined === engine.version };
}

function prepareCourseStep(step, automaticCourse) {
  if (!automaticCourse || !progress.wishes) return step;
  const firstBlockFor = id => recoveryTransfers.byTopic.get(id)?.requiredBlocks[0]?.id;
  const prepared = withCoursePreparation(step, {
    automaticCourse, firstBlockFor, positionFor: courseTopicPosition, preparationFor: coursePreparationFor,
    hasEarlierWork(topicId, lesson) {
      const saved = progress.wishes.get(topicId).state;
      return Boolean(saved?.step && saved.step !== 'intro') || courseWorkSince(topicId, lesson);
    },
  });
  return withCoursePractice(prepared, {
    automaticCourse, firstBlockFor, practiceFor: coursePracticeFor,
    previousBlockFor(topicId, blockId) {
      const blocks = recoveryTransfers.byTopic.get(topicId)?.requiredBlocks;
      const previous = blocks?.[blocks.findIndex(block => block.id === blockId) - 1];
      if (previous && progress.recoveryPracticeProgress?.passed(previous)) {
        return { ...previous, topicId, status: 'correct' };
      }
    },
    hasLaterWork(topicId) {
      const position = courseTopicPosition(topicId);
      return position?.kind !== 'goal' || courseWorkSince(topicId, position.lesson, true);
    },
  });
}

function planFromState(state, minutes, mode, reviewOnly) {
  const useTodayQueue = mode === 'today' || mode === 'session';
  const entry = progress.learningEntry?.();
  const beginnerFoundations = remainingBeginnerFoundations(entry, state);
  const automaticCourse = entry?.path === 'beginner' && !beginnerFoundations;
  const selected = !reviewOnly && entry?.target ? selectedRecoveryStep(entry) : undefined;
  const continuation = reviewOnly || selected ? undefined : activeRecoveryCourseStep(state, entry);
  let ordinary = selected ?? continuation;
  if (!reviewOnly && !selected) {
    if (automaticCourse && continuation) {
      ordinary = assignedTransitionStep(continuation);
    } else if (!automaticCourse && (continuation || entry?.path === 'returning')) {
      ordinary = nextRecoveryStep(entry?.previousLevel, continuation);
    }
  }
  const notice = continuation?.atCourseEnd ? continuation : ordinary;
  const entryNotice = ['entry-check-exhausted', 'course-gap', 'course-end', 'course-follow-up'].includes(notice?.kind)
    ? notice : undefined;
  const scheduleTime = new Date();
  const transfers = (useTodayQueue || continuation?.atCourseEnd) && progress.transferStatus
    ? currentTransferSchedule(scheduleTime) : undefined;
  const contrast = !reviewOnly && progress.particlePractice?.getView(new Date());
  const pendingContrast = contrast && contrast.step !== 'unavailable' &&
    (contrast.step !== 'complete' || contrast.actions.includes('start'));
  const ready = pendingContrast && contrast.step !== 'paused' &&
    (contrast.step !== 'waiting' || contrast.actions.includes('start-transfer'));
  const prioritize = ready && !selected && !continuation?.atCourseEnd && !entryNotice && ordinary?.action !== 'resume' &&
    ordinary?.kind !== 'course-final' && ordinary?.purpose !== n4EntryPurpose;
  const recommendation = prioritize ? {
    kind: 'particle-practice', action: contrast.actions.includes('start') ? 'start' : 'resume',
    title: 'Где что-то есть и где что-то делают',
    reason: contrast.actions.includes('start-transfer') ? 'Прошло три дня. Попробуйте применить に и で в новой ситуации.' :
      'В разных заданиях возникла одна и та же ошибка. Сравните частицы に и で.',
  } : ordinary;
  const recoveryStep = recommendation === entryNotice ? undefined : prepareCourseStep(
    continuation?.atCourseEnd && recommendation ? { ...recommendation, atCourseEnd: true } : recommendation,
    automaticCourse && !reviewOnly && !entry?.target);
  const plan = buildStudyPlan({ course, state, memory: progress.cardStudyQueue?.() ?? null, minutes, mode, transfers, beginnerFoundations,
    recoveryStep, entryNotice, automaticCourse, reviewOnly,
    guidedLessonIds: [...lessonRoutes.keys()] });
  if (mode === 'today') {
    const voiceChecks = availableVoiceChecks(scheduleTime);
    if (voiceChecks) plan.voiceChecks = voiceChecks;
  }
  if (pendingContrast && !plan.steps.some(step => step.kind === 'particle-practice') &&
      plan.nextRecovery?.kind !== 'particle-practice') {
    plan.optionalContrast = { kind: 'particle-practice', paused: contrast.step === 'paused',
      waiting: contrast.step === 'waiting' && !ready };
  }
  if (!reviewOnly && progress.wishes) {
    const preparations = [];
    for (const [topicId, engine] of preparationLessons) {
      const savedLesson = progress.wishes.get(topicId).state;
      const { snapshot: current } = preparationEdition(engine, savedLesson);
      if (!current) continue;
      const view = engine.view(current);
      if (view && view.step !== 'summary') {
        const { phase, position, total } = view;
        const origin = lessonOrigin(savedLesson.preparationOrigin, topicId);
        preparations.push({ topicId, phase, position, total, origin });
      }
    }
    if (preparations.length) plan.preparations = preparations;
    for (const [topicId, engine] of deepLessons) {
      const state = progress.wishes.get(topicId).state;
      const saved = state?.step ? state : undefined;
      const laterLesson = courseTopicPosition(ordinary?.topicId)?.lesson > courseTopicPosition(topicId).lesson;
      const wasPracticed = laterLesson && ['grammar', 'reading', 'writing'].some(skill => {
        const block = recoveryPractice.byTopicSkill.get(recoveryPracticeKey(topicId, skill));
        return block && progress.recoveryPracticeProgress?.latest(block.id, block.version)?.status === 'correct';
      });
      if (!state && !wasPracticed && entryNotice?.kind !== 'course-follow-up' &&
          ordinary?.topicId !== topicId && entry?.target?.topicId !== topicId) continue;
      const lesson = engine.view(engine.bank, saved);
      if (!lesson) continue;
      const action = lesson.step === 'intro' ? 'start' : lesson.actions.includes('delayed') ? 'delayed' :
        lesson.step !== 'summary' || lesson.actions.includes('test') ? 'resume' :
          lesson.actions.includes('more') ? 'more' : 'review';
      const returnHref = action === 'resume' && practiceReturnFor(topicId, saved?.practiceReturn);
      plan[engine.page] = { title: lesson.title, action, ...(returnHref ? { returnHref } : {}),
        description: wasPracticed && !state ? engine.reminder : lesson.description };
    }
  }
  return plan;
}

function recoveryCourseRoute(topic, writtenOnly = false) {
  const written = recoveryTransfers.byTopic.get(topic.id)?.requiredBlocks;
  return coursePracticeRoute({ topic, written, writtenOnly, byTopicSkill: recoveryPractice.byTopicSkill,
    voiceAvailable: voiceAvailability.transcription });
}

function assignedTransitionStep(continuation = activeRecoveryCourseStep(progress.snapshot(), progress.learningEntry?.())) {
  if (!continuation) return;
  return nextRecoveryStep(progress.learningEntry()?.previousLevel, continuation, n4EntryPurpose);
}

function currentN4EntryCheck(onlySkill) {
  const diagnostics = progress.recoveryProgress;
  const practice = progress.recoveryPracticeProgress;
  if (!diagnostics || !practice) return undefined;
  return selectN4EntryCheck({
    bank: recoveryBank, practice: recoveryPractice.byTopicSkill, onlySkill,
    getPractice: block => practice.latest(block.id, block.version),
    getProgress: skillId => recoveryProbeHistory(diagnostics, skillId, diagnostics.getLatest(skillId)?.state),
  });
}

function furthestCourseWork(savedFor) {
  const position = id => {
    const place = courseTopicPosition(id);
    return place?.kind === 'goal' ? place.lesson : 0;
  };
  let latest = 0;
  const history = progress.recoveryPracticeProgress?.exportHistory();
  for (const { blockId, voiceReview } of [...(history?.attempts ?? []), ...(history?.guidedInputs ?? [])]) {
    const variant = recoveryVariants.byId.get(blockId);
    if (voiceReview || variant?.repair) continue;
    const block = recoveryPractice.blocks.get(blockId) ?? variant?.base;
    latest = Math.max(latest, position(block?.topicId));
  }
  for (const skillId of recoverySkills.keys()) {
    const state = progress.recoveryProgress?.getLatest(skillId)?.state;
    if (['question', 'feedback'].includes(state?.step)) latest = Math.max(latest, position(state.targetTopicId));
    for (const item of state?.evidence ?? []) {
      if (['correct', 'incorrect', 'review'].includes(item.status)) latest = Math.max(latest, position(item.topicId));
    }
  }
  for (const topicId of deepLessons.keys()) {
    const lesson = position(topicId);
    if (lesson <= latest) continue;
    const saved = savedFor(topicId);
    if (saved?.preparation || saved?.step && saved.step !== 'intro') latest = lesson;
  }
  return latest;
}

function activeRecoveryCourseStep(state, entry, writtenOnly = false, finalTopic) {
  const practice = progress.recoveryPracticeProgress;
  if (!practice || entry?.target || remainingBeginnerFoundations(entry, state)) return undefined;
  const automatic = entry?.path === 'beginner';
  const saved = new Map();
  const savedFor = id => {
    if (!saved.has(id)) saved.set(id, progress.wishes?.get(id)?.state ?? null);
    return saved.get(id);
  };
  let latestCourseWork;
  const getCourseFinal = (topic, { lesson }) => {
    if (writtenOnly && topic.id !== finalTopic) return undefined;
    const final = courseFinalStep(topic, coursePracticeFor(topic.id, savedFor(topic.id)));
    if (!final) return undefined;
    if (final.practice.action === 'resume') {
      const href = practiceReturnFor(topic.id, savedFor(topic.id)?.practiceReturn);
      if (href?.startsWith('#/' + final.practice.page + '?course=')) final.practice.returnHref = href;
    }
    latestCourseWork ??= furthestCourseWork(savedFor);
    return latestCourseWork <= lesson ? final : undefined;
  };
  const continuation = selectCourseContinuation({
    topics: recoveryBank.topics,
    getRoute(topic, ordered) {
      const engine = (automatic || ordered) && deepLessons.get(topic.id);
      const textOnly = writtenOnly || engine && savedFor(topic.id)?.courseFinalMediaSkipped === engine.version;
      return recoveryCourseRoute(topic, textOnly);
    },
    blocks: recoveryPractice.blocks,
    passed: practice.passed, latest: block => practice.latest(block.id, block.version),
    ...((automatic || entry?.path === 'returning') && { positions: coursePositions, resumeOnly: !automatic }),
    ...(automatic ? { getN4EntryCheck: currentN4EntryCheck, getCourseFinal } :
      { attemptRevision: block => practice.revision(block.id, block.version) }),
    hasPendingCourseFinal(topic) {
      const lesson = deepLessons.get(topic.id);
      if (!lesson) return false;
      const snapshot = savedFor(topic.id);
      return snapshot?.finalPassed !== true || snapshot.lessonVersion !== lesson.initial().lessonVersion;
    },
  });
  if (writtenOnly) return ['course-final', 'recovery-practice'].includes(continuation?.kind) && ['course', 'resume'].includes(continuation.action)
    ? continuation : undefined;
  if (automatic || continuation?.atCourseEnd || continuation?.level !== 'N4') return continuation;
  const confirmed = currentN4EntryCheck()?.kind === 'entry-check-confirmed';
  const basis = confirmed ? 'Пройдены входные пробы чтения, аудирования и письма.' :
    'Выбранная тема N4. Входные пробы ещё не завершены.';
  return { ...continuation, reason: basis + ' ' + continuation.reason };
}

function nextRecoveryStep(previousLevel, continuation, resumePurpose) {
  const diagnostics = progress.recoveryProgress;
  const practice = progress.recoveryPracticeProgress;
  if (!diagnostics || !practice) return continuation;
  const latest = block => practice.latest(block.id, block.version, { includeVoiceReview: false });
  // Resume a repair before another block of the same lesson in the returning route.
  const resumeBase = continuation?.action === 'resume' && !continuation.atCourseEnd && !resumePurpose
    ? recoveryPractice.byTopicSkill.get(recoveryPracticeKey(continuation.topicId, 'grammar')) : undefined;
  const repairBeforeContinuation = resumeBase && currentRecoveryRepair(resumeBase)?.block;
  return selectRecoveryNextStep({
    bank: recoveryBank, skills: recoverySkills, practice: recoveryPractice.byTopicSkill,
    voiceAvailable: voiceAvailability.transcription,
    continuation, resumePurpose, repairBeforeContinuation,
    getPractice: latest,
    practiceForError: practiceForRecoveryError,
    getVariation: block => nextRecoveryPracticeVariant(recoveryVariants, block, latest),
    getProgress: skillId => {
      const current = diagnostics.getLatest(skillId);
      const { state } = current ?? {};
      const bank = recoveryEditions.get(current?.version) ?? recoveryBank;
      const now = new Date();
      const reveals = recentRecoveryReveals(diagnostics, skillId, now);
      return {
        evidence: state?.evidence ?? [], reveals,
        get reviewedIds() {
          const { reviewedIds, evidence } = recoveryProbeHistory(diagnostics, skillId, state, now);
          for (const question of recoveryBank.questions.values()) {
            if (question.skillId === skillId && !isGrammarRecheckId(question.id) &&
                !recoveryProbeEligibility(question, evidence, reveals, now).eligible) {
              reviewedIds.add(question.id);
            }
          }
          return reviewedIds;
        },
        view: recoveryView(bank, state, skillId, previousLevel, now, reveals),
        latestAt: state?.attempts?.at(-1)?.at ?? state?.startedAt,
        get assessed() {
          return Boolean(diagnostics.latestSummary(skillId, { targeted: false, requireIndependentAnswer: true }));
        },
      };
    },
  });
}

function senseiRecoveryBlock(block) {
  return block && ['grammar', 'reading', 'writing'].includes(block.skillId) &&
    !block.exercise.audio && !block.exercise.spoken;
}

function senseiRecoveryProof({ profileId, run, duration, start }, block, cost) {
  const signature = createHmac('sha256', serverGeneration)
    .update(JSON.stringify([profileId, run, duration, start, block.id, block.version, block.exercise.id, cost]))
    .digest('hex');
  return cost + '.' + signature;
}

function senseiRecoveryAttempt(input, profileId, block) {
  if (input === undefined) return;
  const { run, duration, start, proof } = input ?? {};
  const match = typeof proof === 'string' && /^([1-9][0-9]{0,2})\.[a-f0-9]{64}$/u.exec(proof);
  const scope = { profileId, run, duration, start };
  if (!match || !senseiRecoveryBlock(block) || !senseiSessionDurations.includes(duration) ||
      typeof run !== 'string' || !Number.isSafeInteger(start) || start < Number(match[1]) || start > duration ||
      !timingSafeEqual(Buffer.from(proof), Buffer.from(senseiRecoveryProof(scope, block, Number(match[1]))))) {
    throw new RequestError(409, 'Шаг занятия изменился. Вернитесь к занятию Sensei.', 'sensei_step_changed');
  }
  return { ...scope, cost: Number(match[1]) };
}

async function localSenseiSession(request) {
  if (!progress.recoveryPracticeProgress) throw new RequestError(501, 'Занятие Sensei доступно в локальном профиле SQLite.');
  const { searchParams } = new URL(request.url, 'http://localhost');
  const initial = searchParams.get('minutes');
  const budget = searchParams.get('remaining');
  const duration = initial === null ? await progress.studyMinutes() : Number(initial);
  const remaining = budget === null ? duration : Number(budget);
  if (!senseiSessionDurations.includes(duration) || (initial !== null && initial !== String(duration)) ||
      searchParams.getAll('minutes').length > 1) {
    throw new RequestError(400, 'Выберите длительность занятия из списка.');
  }
  if (!Number.isSafeInteger(remaining) || remaining < 0 || remaining > duration ||
      (budget !== null && budget !== String(remaining)) || searchParams.getAll('remaining').length > 1) {
    throw new RequestError(400, 'Укажите остаток времени в пределах занятия.');
  }
  searchParams.set('minutes', duration);
  const requested = readSenseiBudget(searchParams);
  if (['run', 'start', 'spent', 'cap'].some(key => searchParams.getAll(key).length > 1) ||
      searchParams.has('run') && !requested.run ||
      searchParams.has('spent') && requested.spent === undefined ||
      searchParams.has('cap') && requested.cap === undefined) {
    throw new RequestError(400, 'Проверьте ссылку на занятие Sensei.');
  }
  return progress.readSnapshot(() => {
    const profileId = progress.profileId();
    const scope = { profileId, duration, run: requested.run ?? Date.now() + '-' + randomUUID(),
      start: requested.start ?? remaining };
    const balance = progress.recoveryPracticeProgress.senseiBalance(scope);
    if (!balance) throw new RequestError(409, 'Длительность этого занятия изменилась.', 'sensei_run_changed');
    const spent = balance.spent;
    const cap = Math.min(scope.start, senseiBudgetCap({ ...requested, remaining }));
    const budget = Math.max(0, cap - spent);
    const plan = localStudyPlan(budget, 'session', requested.reviewOnly);
    const step = plan.steps[0] ?? plan.ending?.step;
    const variant = step?.kind === 'recovery-practice' && recoveryVariants.byId.get(step.blockId);
    const block = variant?.repair ? variant.block : step?.kind === 'recovery-practice' &&
      ['course', 'resume'].includes(step.action) && !step.selected && !step.purpose &&
      recoveryPractice.blocks.get(step.blockId);
    const proof = senseiRecoveryBlock(block) && step.minutes <= budget
      ? senseiRecoveryProof(scope, block, step.minutes) : undefined;
    return { profileId, duration, durations: senseiSessionDurations, ...plan,
      ...((requested.run || proof) && { senseiBudget: { run: scope.run, start: scope.start, spent,
        ...(cap < spent && { cap }), ...(proof && { proof }) } }) };
  });
}

function remainingBeginnerFoundations(learningEntry, state) {
  if (learningEntry?.path !== 'beginner' || state.lastLesson || state.attempted.length) return 0;
  return foundationRouteState(foundationsRoute, progress.foundationState).remaining;
}

function entryCatalog() {
  const now = new Date();
  const store = progress.recoveryProgress;
  const snapshots = new Map();
  return orderedTopics.map(topic => {
    const { id, title, level, skillIds } = topic;
    const skills = skillIds.map(skillId => {
      if (!snapshots.has(skillId)) {
        const state = store.getLatest(skillId)?.state;
        snapshots.set(skillId, recoveryProbeHistory(store, skillId, state, now));
      }
      const history = snapshots.get(skillId);
      const ready = skillId !== 'speaking' || voiceAvailability.transcription;
      const available = ready && (history.activeTopicId === id ||
        recoveryTargetPreview(topic, skillId, history, now).remaining > 0);
      return { id: skillId, title: recoverySkills.get(skillId), available };
    });
    return { id, title, level, skills };
  });
}

function latestIndependentRecoveryAnswer(evidence, topicId, level) {
  return evidence?.findLast(item => item.topicId === topicId && item.level === level && item.practice === false &&
    ['correct', 'incorrect'].includes(item.status));
}

function practiceForRecoveryError(base, answer) {
  return recoveryPracticeForError(recoveryVariants, base, answer);
}

function activeGrammarRecoveryTopics(state) {
  if (state?.skillId !== 'grammar' || !['question', 'feedback'].includes(state.step)) return [];
  const question = recoveryEditions.get(state.bankVersion)?.questions.get(state.exerciseId);
  const topics = new Set([state.targetTopicId, question?.topicId, ...(state.attempts ?? []).map(answer => answer.topicId)]);
  return [...topics].filter(topicId => grammarRecoveryForms(topicId).length);
}

function currentRecoveryRepair(base) {
  if (base?.skillId !== 'grammar' || !grammarRecoveryForms(base.topicId).length) return;
  const { state } = progress.recoveryProgress.getLatest(base.skillId) ?? {};
  if (activeGrammarRecoveryTopics(state).includes(base.topicId)) return { active: true };
  return grammarRecoveryRepair(base, state?.evidence ?? [], {
    practiceForError: practiceForRecoveryError,
    getPractice: block => progress.recoveryPracticeProgress.latest(block.id, block.version),
  });
}

function selectedRecoveryStep({ target: { topicId, skillId }, previousLevel }) {
  const topic = recoveryBank.topics.get(topicId);
  const unavailable = reason => ({ kind: 'entry-check-exhausted', reason, selectedLevel: previousLevel });
  if (!topic || topic.level !== previousLevel || !topic.skillIds.includes(skillId)) {
    return unavailable('Выбранная тема сейчас недоступна. Выберите другую тему или диагностику.');
  }
  if (skillId === 'speaking' && !voiceAvailability.transcription) {
    return unavailable('Для выбранной устной пробы нужно локальное распознавание. Другие навыки доступны отдельно.');
  }
  const store = progress.recoveryProgress;
  const latest = store.getLatest(skillId);
  const state = latest?.state;
  const now = new Date();
  const history = recoveryProbeHistory(store, skillId, state, now);
  const view = recoveryView(recoveryEditions.get(latest?.version) ?? recoveryBank, state, skillId,
    previousLevel, now, history.reveals);
  if (view.step === 'question' || view.step === 'feedback') {
    if (view.availableAt) return unavailable('После показа подсказки для новой проверки нужно дождаться окончания паузы.');
    return { kind: 'recovery-check', action: 'resume', skillId, title: view.targetTopic?.title ?? recoverySkills.get(skillId),
      ...(view.targetTopic && { topicId: view.targetTopic.id, level: view.targetTopic.level }),
      ...(view.purpose && { purpose: view.purpose }),
      reason: history.activeTopicId === topicId ? 'Продолжите выбранную проверку.' :
        'У этого навыка есть незавершённая проверка. После неё вернёмся к выбранной теме.' };
  }
  const scope = { topicId, skillId, level: topic.level, title: topic.title, selected: true };
  const base = recoveryPractice.byTopicSkill.get(recoveryPracticeKey(topicId, skillId));
  const repair = currentRecoveryRepair(base);
  const answer = repair?.answer ?? latestIndependentRecoveryAnswer(history.evidence, topicId, topic.level);
  const block = repair?.block ?? practiceForRecoveryError(base, answer);
  const practice = block && progress.recoveryPracticeProgress.latest(block.id, block.version, { includeVoiceReview: false });
  const target = recoveryTargetPreview(topic, skillId, history, now);
  const kanaFollowUp = skillId === 'kana' && selectRecoveryKanaFollowUp([...recoveryBank.questions.values()]
    .filter(question => question.topicId === topicId && !history.reviewedIds.has(question.id) &&
      recoveryProbeEligibility(question, history.evidence, history.reveals, now).eligible));
  if (!kanaFollowUp && answer?.status === 'incorrect' && block &&
      !recoveryErrorRepaired(practice, answer.at)) {
    return { ...scope, kind: 'recovery-practice', blockId: block.id,
      reason: target.remaining ? 'Разберите ошибку в выбранной теме и вернитесь к самостоятельной пробе.' :
        'Разберите ошибку в выбранной теме. Свежая самостоятельная проба сейчас недоступна.' };
  }
  if (!target.remaining) {
    if (target.availableAt) return unavailable('Следующая проба выбранного навыка откроется после паузы.');
    if (answer?.status === 'correct') {
      return unavailable('Доступные пробы выбранного навыка пройдены. Выберите следующую тему или навык.');
    }
    return unavailable('Для выбранной темы нужны новые самостоятельные задания. Выберите другой навык или диагностику.');
  }
  return { ...scope, kind: 'recovery-check', action: answer ? 'recheck' : 'start',
    reason: 'Выбранная тема · ' + recoverySkills.get(skillId) + '. Пропущенные темы не получают зачёт.' };
}

async function localLearningEntry(request) {
  if (!progress.learningEntry) throw new RequestError(501, 'Выбор учебного маршрута доступен в локальном профиле.');
  const profileId = progress.profileId();
  if (request.method === 'GET') {
    if (new URL(request.url, 'http://localhost').searchParams.get('catalog') === '1') {
      return { profileId, attemptContext: attemptContext(profileId), topics: entryCatalog() };
    }
    return { profileId, learningEntry: progress.learningEntry() };
  }
  const input = await readJson(request, 2048);
  if (!isCardText(input?.profileId, 128) || !input.profileId) {
    throw new RequestError(400, 'Укажите открытый локальный профиль.');
  }
  if (input.profileId !== profileId) throw new RequestError(409, 'Открыт другой локальный профиль.');
  if (input.target !== undefined) {
    if (input.attemptContext !== attemptContext(profileId)) {
      throw new RequestError(409, 'Обновите страницу для выбора темы.', 'stale_entry');
    }
    const choice = entryCatalog().find(topic => topic.id === input.target?.topicId && topic.level === input.previousLevel);
    const skill = choice?.skills.find(skill => skill.id === input.target?.skillId);
    if (input.path !== 'returning' || !skill) {
      throw new RequestError(400, 'Выберите доступную тему и навык своего уровня.');
    }
    const current = progress.learningEntry();
    if (!skill.available && !(current?.target?.topicId === choice.id && current.target.skillId === skill.id)) {
      throw new RequestError(409, 'Доступность проверки изменилась. Обновите список тем.', 'stale_entry');
    }
  }
  const learningEntry = progress.setLearningEntry(input, {
    profileId, previousEntry: input.previousEntry, contextMatches: input.attemptContext === attemptContext(profileId),
  });
  if (learningEntry === false) throw new RequestError(409, 'Маршрут изменился. Проверьте текущий выбор и повторите при необходимости.', 'stale_entry');
  if (!learningEntry) throw new RequestError(400, 'Проверьте маршрут и указанный прежний уровень.');
  return { profileId, learningEntry };
}

async function localSenseiWorkspace(request, response) {
  const store = progress.senseiPreferences;
  if (!store) throw new RequestError(501, 'Раздел Sensei доступен в локальном профиле SQLite.');
  const saving = request.method === 'PUT';
  const input = saving ? await readJson(request, 2048) : null;
  const profileId = progress.profileId();
  const context = attemptContext([profileId, 'sensei-workspace']);
  let preferences;
  if (saving) {
    if (!isCardText(input?.profileId, 128) || !input.profileId) {
      throw new RequestError(400, 'Укажите открытый локальный профиль.');
    }
    if (input.profileId !== profileId) throw new RequestError(409, 'Открыт другой локальный профиль.', 'profile_changed');
    if (input.attemptContext !== context) throw new RequestError(409, 'Откройте настройки Sensei ещё раз.', 'stale_session');
    if (Object.keys(input).some(key => !['profileId', 'attemptContext', 'focus', 'scene', 'revision'].includes(key))) {
      throw new RequestError(400, 'Проверьте выбранные настройки Sensei.');
    }
    const result = store.update({ profileId, focus: input.focus, scene: input.scene, revision: input.revision });
    if (result.status === 'profile_changed') throw new RequestError(409, 'Открыт другой локальный профиль.', 'profile_changed');
    if (result.status === 'invalid') throw new RequestError(400, 'Проверьте выбранные настройки Sensei.');
    if (result.status === 'conflict') {
      json(response, 409, { error: 'Настройки Sensei изменились в другом окне.', preferences: result.preferences });
      return;
    }
    preferences = result.preferences;
  } else {
    preferences = store.get();
  }

  const learningEntry = progress.learningEntry();
  const conversations = Object.fromEntries([...conversationModes].map(([mode, scene]) =>
    [mode ?? 'standard', progress.senseiConversationProgress.current(scene.version)]));
  const state = progress.snapshot();
  json(response, 200, { profileId, attemptContext: context, ...buildSenseiWorkspace({ preferences, learningEntry, state,
    course, studyMinutes: progress.studyMinutes(), foundationPending: remainingBeginnerFoundations(learningEntry, state) > 0,
    conversations, repairPending: repairQuestions(state).length > 0 }) });
}

function repairQuestions(state) {
  return state.pending.filter(id => senseiRepairIds.includes(id) && lessonExercises.has(id)).map(id => {
    const { kind, prompt, ja, options } = lessonExercises.get(id);
    return { id, lessonTitle: repairLessonNames.get(id), kind, prompt, ja, ...(options ? { options } : {}) };
  });
}

async function localSenseiRepair(request) {
  const store = progress.senseiRepairProgress;
  if (!store) throw new RequestError(501, 'Разбор с Sensei доступен в локальном профиле SQLite.');
  const readQueue = () => {
    const snapshot = localAttemptSnapshot();
    return { profileId: progress.profileId(), ...snapshot, items: repairQuestions(snapshot.state) };
  };
  if (request.method === 'GET') {
    const params = new URL(request.url, 'http://localhost').searchParams;
    return progress.readSnapshot(() => {
      const queue = readQueue();
      if (!params.has('exerciseId')) return queue;
      const exerciseId = params.get('exerciseId');
      const hint = senseiRepairHint(exerciseId);
      if (!hint) throw new RequestError(404, 'Разбор этого задания недоступен.');
      if (!queue.items.some(item => item.id === exerciseId)) throw new RequestError(409, 'Проверьте текущую очередь ошибок.');
      return { profileId: queue.profileId, attemptContext: queue.attemptContext, stateRevision: queue.stateRevision,
        exerciseId, attemptRevision: queue.attemptRevisions[exerciseId], hint };
    });
  }

  const input = await readJson(request, 2048);
  if (!isCardText(input?.profileId, 128) || !input.profileId || !isUuid(input.requestId) || !isCardKey(input.exerciseId) ||
      !isCardText(input.answer, 240) || !input.answer.trim()) throw new RequestError(400, 'Заполните ответ на задание.');
  const profileId = progress.profileId();
  if (input.profileId !== profileId || input.attemptContext !== attemptContext(profileId) || !isCardRevision(input.attemptRevision)) {
    throw new RequestError(409, 'Профиль или занятие изменились. Откройте очередь ошибок ещё раз.', 'stale_session');
  }
  const { exerciseId, requestId, answer, attemptRevision } = input;
  const exercise = senseiRepairIds.includes(exerciseId) ? lessonExercises.get(exerciseId) : null;
  if (!exercise) throw new RequestError(404, 'Разбор этого задания недоступен.');
  const correct = grade(exercise, answer);
  if (correct === null) throw new RequestError(400, 'Проверьте, что ответ заполнен полностью.');
  if (!progress.record({ requestId, exerciseId, mode: 'review', correct, attemptRevision, expectedProfile: profileId })) {
    throw new RequestError(409, 'Очередь ошибок уже изменилась. Откройте её ещё раз.');
  }
  const explanation = correct ? 'Верно. Задание закрыто в очереди ошибок.'
    : 'Ответ пока не подошёл. Сравните задание с примером или попробуйте ещё раз.';
  return progress.readSnapshot(() => {
    const queue = readQueue();
    const [followup] = correct ? store.schedule([exerciseId]) : [];
    return { ...queue, exerciseId, result: { correct, explanation },
      followup: followup ? { exerciseId: followup.exerciseId, status: followup.status, dueAt: followup.dueAt } : null };
  });
}

async function readSupplementalInput(request, profileId, version) {
  const input = await readJson(request, 4096);
  if (!isCardText(input?.profileId, 128) || !input.profileId || !isUuid(input.requestId) ||
      !isCardKey(input.exerciseId) || !isCardKey(input.version) || !isCardText(input.answer, 240) || !input.answer.trim()) {
    throw new RequestError(400, 'Проверьте задание и ответ.');
  }
  if (input.profileId !== profileId) throw new RequestError(409, 'Открыт другой локальный профиль.');
  if (input.version !== version) throw new RequestError(409, 'Курс изменился. Откройте раздел ещё раз.');
  return input;
}

async function readSupplementalAttempt(request, profileId, { version, questions }) {
  const input = await readSupplementalInput(request, profileId, version);
  const question = questions.get(input.exerciseId);
  if (!question) throw new RequestError(404, 'Задание недоступно.');
  return { input, question };
}

function gradeSupplemental({ exercise, source }, answer) {
  const correct = grade(exercise, answer);
  if (correct === null) throw new RequestError(400, 'Проверьте, что ответ заполнен полностью.');
  return { correct, expected: exercise.answers[0], explanation: exercise.explanation, source };
}

async function localSenseiCafe(request) {
  const store = progress.senseiCafeProgress;
  if (!store) throw new RequestError(501, 'Диалог с Sensei доступен в локальном профиле.');
  const profileId = progress.profileId();
  const { id, version, title, opening, closing, exercise, source } = senseiCafe;
  const context = attemptContext([profileId, id, version, exercise.id]);
  let hint;
  if (request.method === 'POST') {
    const input = await readJson(request);
    if (input?.profileId !== profileId) throw new RequestError(409, 'Открыт другой локальный профиль.');
    if (input.sceneId !== id || input.version !== version) throw new RequestError(409, 'Сцена обновилась. Откройте её ещё раз.');
    if (!isUuid(input.requestId) || input.exerciseId !== exercise.id || !isCardText(input.answer, 240) || !input.answer.trim()) {
      throw new RequestError(400, 'Введите реплику на японском.');
    }
    const status = gradeSenseiCafe(exercise, input.answer);
    if (status === null) throw new RequestError(400, 'Введите реплику на японском.');
    if (input.attemptContext !== context || !isCardRevision(input.attemptRevision) || progress.profileId() !== profileId) {
      throw new RequestError(409, 'Профиль или сцена изменились. Загрузите диалог ещё раз.', 'stale_session');
    }
    const saved = store.record({
      attemptRevision: input.attemptRevision, requestId: input.requestId, sceneId: id, contentVersion: version, answer: input.answer, correct: status === 'correct',
    });
    if (!saved) throw new RequestError(409, 'Ответ уже изменился. Откройте текущую реплику.', 'cafe_changed');
  } else if (new URL(request.url, 'http://localhost').searchParams.get('hint') === '1') {
    hint = exercise.hint;
  }
  const { latest, attemptRevision } = progress.readSnapshot(() => ({
    latest: store.latest(id, version), attemptRevision: store.revision(id, version),
  }));
  return {
    profileId, attemptContext: context, attemptRevision,
    scene: { id, version, title, opening, closing, exercise: { id: exercise.id, prompt: exercise.prompt } },
    playback: { opening: publicLessonAudio(senseiListening.opening), closing: publicLessonAudio(senseiListening.closing) },
    voice: voiceAvailability,
    feedback: latest ? { ...latest, expected: exercise.answers[0], explanation: exercise.explanation, source } : null,
    ...(hint ? { hint } : {}),
  };
}

function conversationStore() {
  const store = progress.senseiConversationProgress;
  if (!store) throw new RequestError(501, 'Разговор с Sensei доступен в локальном профиле.');
  return store;
}

function publicConversationPlayback({ audio, alternateAudio }, stepId) {
  const voices = alternateAudio ? { alternate: publicLessonAudio(alternateAudio) }
    : Object.fromEntries(conversationVoices.voices.map(voice => [voice.id, publicLessonAudio(voice.lines.get(stepId))]));
  return { audio: publicLessonAudio(audio), voices };
}

function publicConversationLine({ audio, alternateAudio, ...line }, stepId) {
  const parts = phraseParts.lines.get(audio.file)?.map(part => ({ id: part.id, ja: part.ja,
    audio: publicLessonAudio(part.audio), voices: { alternate: publicLessonAudio(part.alternateAudio) } }));
  return { ...line, ...publicConversationPlayback({ audio, alternateAudio }, stepId), ...(parts ? { parts } : {}) };
}

function conversationContext(scene, stepIndex, facts) {
  if (scene.version === freeOrderVersion) return freeOrderContext(facts);
  if (scene.version === meetingVersion) return senseiMeetingContext(facts);
  return scene.steps.slice(0, stepIndex).map(({ id: stepId, acceptedContext: label }) => ({ stepId, label }));
}

function reviewFromEvidence(scene, evidence) {
  const context = evidence ? conversationContext(scene, scene.steps.length, evidence.facts) : [];
  const report = buildSenseiConversationReview(evidence, context, scene.id);
  if (!report) return null;
  const targets = senseiPronunciationTargets(senseiPronunciation, scene.id, evidence.facts);
  const contextId = attemptContext([progress.profileId(), scene.version, report.sessionId]);
  return { ...report, attemptContext: contextId, steps: report.steps.map(step => {
    const pronunciation = targets.get(step.stepId);
    return pronunciation ? { ...step, pronunciation } : step;
  }) };
}

function conversationAttemptContext(scene) {
  return attemptContext([progress.profileId(), 'conversation', scene.id, scene.version]);
}

function conversationView(store, scene, { session, facts }) {
  const { id, version, title, steps, closing } = scene;
  const step = session?.status === 'active' ? steps[session.stepIndex] : null;
  const completedId = session?.status === 'completed' ? session.id : undefined;
  if (isSenseiAssessmentVersion(version)) {
    return {
      profileId: progress.profileId(),
      attemptContext: conversationAttemptContext(scene),
      scene: { id, version, title, stepCount: steps.length, closing: null, assessment: true },
      session,
      step: step ? { id: step.id, line: publicConversationPlayback(step.line, step.id), instruction: step.instruction } : null,
      context: [],
      report: null,
      ...(completedId ? { assessmentReport: buildSenseiAssessmentReport(version, store.report(version, completedId)) } : {}),
      voice: conversationVoiceAvailability,
    };
  }
  return {
    profileId: progress.profileId(),
    attemptContext: conversationAttemptContext(scene),
    scene: { id, version, title, stepCount: steps.length, closing: publicConversationLine(closing, 'closing') },
    session,
    step: step ? { id: step.id, line: publicConversationLine(step.line, step.id), instruction: step.instruction,
      attemptRevision: store.attemptRevision(session.id, step.id),
      hintLevel: store.hintLevel(session.id, step.id) } : null,
    context: conversationContext(scene, session?.stepIndex ?? 0, facts),
    report: reviewFromEvidence(scene, store.report(version, completedId)),
    voice: conversationVoiceAvailability,
  };
}

function conversationStep(store, version, sessionId, stepId) {
  if (!isUuid(sessionId) || !isCardKey(stepId)) throw new RequestError(400, 'Откройте реплику разговора.');
  const scene = senseiConversations.get(version);
  const session = scene ? store.current(version) : null;
  const step = scene?.steps[session?.stepIndex];
  if (session?.id !== sessionId || session.status !== 'active' ||
      step?.id !== stepId) throw new RequestError(409, 'Реплика уже обновилась. Откройте текущий шаг.');
  return step;
}

function showConversationHint(store, scene, { sessionId, stepId, level, attemptContext: context }) {
  if (isSenseiAssessmentVersion(scene.version)) throw new RequestError(403, 'Подсказки доступны в тренировочных разговорах.');
  if (context !== conversationAttemptContext(scene)) throw new RequestError(409, 'Обновите разговор перед подсказкой.');
  if (level !== 1 && level !== 2) throw new RequestError(400, 'Выберите уровень подсказки.');
  const step = conversationStep(store, scene.version, sessionId, stepId);
  const hint = senseiConversationHint(scene, step, level);
  if (!hint) throw new RequestError(400, 'Для этой реплики нет такой подсказки.');
  const opened = store.recordHint({ version: scene.version, sessionId, stepId, stepIndex: scene.steps.indexOf(step), level });
  if (!opened) throw new RequestError(409, 'Откройте текущую реплику и начните с первой подсказки.');
  const view = conversationView(store, scene, store.snapshot(scene.version));
  if (view.session?.id !== sessionId || view.step?.id !== stepId) {
    throw new RequestError(409, 'Реплика уже обновилась. Откройте текущий шаг.');
  }
  return { ...view, hint };
}

function submitConversationPractice(store, scene, input) {
  const { sessionId, requestId, itemId, optionId } = input;
  if (!isUuid(sessionId) || !isCardKey(itemId) || !isCardKey(optionId)) {
    throw new RequestError(400, 'Выберите вариант ответа в разборе разговора.');
  }
  const report = reviewFromEvidence(scene, store.report(scene.version, sessionId));
  if (!report?.practice.some(item => item.id === itemId)) {
    throw new RequestError(409, 'Это упражнение недоступно для выбранного разбора.');
  }
  const grade = gradeSenseiConversationPractice(itemId, optionId);
  if (!grade) throw new RequestError(400, 'Выберите предложенный вариант ответа.');
  if (input.attemptContext !== report.attemptContext || !Number.isSafeInteger(input.attemptRevision) || input.attemptRevision < 0) {
    throw new RequestError(409, 'Обновите разбор перед проверкой ответа.');
  }
  const saved = store.submitPractice({ version: scene.version, sessionId, requestId, itemId, optionId,
    correct: grade.correct, attemptRevision: input.attemptRevision });
  if (!saved) throw new RequestError(409, 'Упражнение уже завершено или отправка изменилась. Откройте разбор ещё раз.');
  const updatedReview = reviewFromEvidence(scene, store.report(scene.version, sessionId));
  const { attempts, passed } = updatedReview.practice.find(item => item.id === itemId);
  return { profileId: progress.profileId(), sessionId,
    report: updatedReview, practiceFeedback: { itemId, correct: saved.correct, attempts, passed, explanation: grade.explanation } };
}

async function localSenseiConversation(request) {
  const store = conversationStore();
  if (request.method === 'GET') {
    const params = new URL(request.url, 'http://localhost').searchParams;
    const scene = conversationModes.get(params.get('mode'));
    if (!scene) throw new RequestError(400, 'Выберите режим разговора.');
    // Старый интерфейс запрашивает первый уровень через GET.
    if (params.get('hint') === '1') {
      return showConversationHint(store, scene, { sessionId: params.get('sessionId'), stepId: params.get('stepId'),
        attemptContext: params.get('attemptContext'), level: 1 });
    }
    return conversationView(store, scene, store.snapshot(scene.version));
  }

  const input = await readJson(request);
  if (input?.profileId !== progress.profileId()) throw new RequestError(409, 'Открыт другой локальный профиль.');
  const scene = senseiConversations.get(input.version);
  if (!scene) throw new RequestError(409, 'Разговор обновился. Откройте его ещё раз.');
  const { version, steps } = scene;
  const assessment = isSenseiAssessmentVersion(version);
  if (input.action === 'hint') return showConversationHint(store, scene, input);
  if (!isUuid(input.requestId)) throw new RequestError(400, 'Проверьте действие и повторите.');
  if (input.action === 'practice') {
    if (assessment) throw new RequestError(403, 'Упражнения доступны в тренировочных разговорах.');
    return submitConversationPractice(store, scene, input);
  }
  if (input.attemptContext !== conversationAttemptContext(scene)) {
    throw new RequestError(409, 'Разговор открыт до обновления профиля. Загрузите текущий шаг.');
  }
  if (input.action === 'start') {
    if (input.previousId !== null && !isUuid(input.previousId)) throw new RequestError(400, 'Откройте разговор ещё раз.');
    const session = store.start({ version, requestId: input.requestId, previousId: input.previousId });
    if (!session) throw new RequestError(409, 'Разговор уже начат. Откройте текущий шаг.');
    return conversationView(store, scene, conversationInterpreters.has(version) ? store.snapshot(version) : { session });
  }
  const stepIndex = steps.findIndex(step => step.id === input.stepId);
  if (input.action !== 'submit' || !isUuid(input.sessionId) || stepIndex < 0 ||
      typeof input.assisted !== 'boolean' || (assessment && input.assisted) ||
      !isCardText(input.answer, 240) || !input.answer.trim()) {
    throw new RequestError(400, 'Проверьте ответ на открытую реплику.');
  }
  const step = steps[stepIndex];
  const interpret = conversationInterpreters.get(version);
  const feedback = interpret?.(step.id, input.answer);
  const result = assessment ? gradeSenseiAssessment(version, step.id, input.answer)
    : interpret ? feedback?.outcome : gradeSenseiConversation(step, input.answer);
  if (!result) throw new RequestError(400, 'Введите реплику на японском.');
  const saved = store.submit({
    version, sessionId: input.sessionId, stepId: step.id, stepIndex, stepCount: steps.length,
    requestId: input.requestId, answer: input.answer, assisted: input.assisted, result,
    attemptRevision: input.attemptRevision === undefined ? 0 : input.attemptRevision,
    ...(result === 'accepted' && feedback?.facts ? { facts: feedback.facts } : {}),
  });
  if (!saved) throw new RequestError(409, 'Разговор уже изменился. Откройте текущий шаг.');
  if (assessment || result === 'accepted') {
    conversationStreams.dropScope(conversationStreamScope(input.profileId, version, input.sessionId, step.id));
  }
  if (assessment) return conversationView(store, scene, saved);
  const explanation = feedback?.explanation ?? (result === 'review'
    ? 'Этот вариант требует разбора. Можно попробовать другую формулировку.' : step.explanation);
  const currentReply = saved.session.status === 'active' && saved.session.stepIndex === stepIndex;
  const spoken = currentReply ? clarificationAudio.lines.get(feedback?.replyId) : undefined;
  const reply = spoken ? publicConversationLine(spoken) : currentReply ? feedback?.reply : undefined;
  return { ...conversationView(store, scene, saved), feedback: { ...saved.feedback, explanation,
    ...(reply ? { reply } : {}),
  } };
}

async function transcribeSenseiConversation(request, response) {
  const store = conversationStore();
  const profileId = progress.profileId();
  const { 'x-nihongo-profile-id': openedProfile, 'x-nihongo-version': version,
    'x-nihongo-session-id': sessionId, 'x-nihongo-step-id': stepId, 'x-nihongo-voice-language': selection } = request.headers;
  if (openedProfile !== profileId) throw new RequestError(409, 'Открыт другой локальный профиль.');
  conversationStep(store, version, sessionId, stepId);
  const language = conversationLanguage(selection);
  await transcribeLocalVoice(request, response, (text, observation) => {
    conversationStep(store, version, sessionId, stepId);
    return { profileId, sessionId, stepId, language, text, observation };
  }, { language });
}

function conversationLanguage(selection = 'ja') {
  if (!senseiRecognitionLanguages.includes(selection)) throw new RequestError(400, 'Выберите язык распознавания.');
  return selection;
}

function conversationStreamScope(profileId, version, sessionId, stepId) {
  return JSON.stringify([profileId, version, sessionId, stepId]);
}

function requireConversationStream(profileId, version, sessionId, stepId, streamId, cancel = false) {
  const store = conversationStore();
  if (profileId !== progress.profileId()) throw new RequestError(409, 'Открыт другой локальный профиль.');
  if (!isUuid(streamId) || !isUuid(sessionId) || !isCardKey(version) || !isCardKey(stepId)) {
    throw new RequestError(400, 'Откройте текущий голосовой ход ещё раз.');
  }
  if (!cancel) {
    conversationStep(store, version, sessionId, stepId);
    if (!localVoice.enabled) throw new RequestError(503, 'Локальное распознавание сейчас недоступно.');
  }
  return conversationStreamScope(profileId, version, sessionId, stepId);
}

async function localConversationStream(request) {
  const input = await readJson(request);
  const { action, profileId, version, sessionId, stepId, streamId, sequence, language: selection } = input ?? {};
  const scope = requireConversationStream(profileId, version, sessionId, stepId, streamId, action === 'cancel');
  const language = conversationLanguage(selection);
  let stream = null;
  if (action === 'start') stream = conversationStreams.open(scope, streamId, language);
  else if (action === 'status') stream = conversationStreams.status(scope, streamId, language);
  else if (action === 'finish') stream = conversationStreams.finish(scope, streamId, sequence, language);
  else if (action === 'cancel') conversationStreams.cancel(scope, streamId);
  else throw new RequestError(400, 'Выберите действие для голосового потока.');
  return { profileId, sessionId, stepId, language, stream };
}

async function pushConversationStream(request) {
  const { 'x-nihongo-profile-id': profileId, 'x-nihongo-version': version,
    'x-nihongo-session-id': sessionId, 'x-nihongo-step-id': stepId, 'x-nihongo-voice-stream': streamId,
    'x-nihongo-chunk-sequence': rawSequence, 'x-nihongo-voice-language': selection } = request.headers;
  const scope = requireConversationStream(profileId, version, sessionId, stepId, streamId);
  const language = conversationLanguage(selection);
  if (request.headers['content-type'] !== 'audio/pcm') throw new RequestError(415, 'Ожидается звук PCM.');
  if (typeof rawSequence !== 'string' || !/^(?:0|[1-9][0-9]{0,8})$/u.test(rawSequence)) {
    throw new RequestError(400, 'Некорректный номер фрагмента.');
  }
  const pcm = await readBody(request, voiceStreamChunkBytes);
  if (request.aborted) throw new RequestError(499, 'Получение звука отменено.');
  conversationStep(conversationStore(), version, sessionId, stepId);
  const stream = conversationStreams.push(scope, streamId, Number(rawSequence), pcm, language);
  return { profileId, sessionId, stepId, language, stream };
}

function listeningFeedback(item, version, result) {
  if (!result) return null;
  const expected = item.options ? item.options.find(option => option.id === item.answerId).label : item.expected;
  const wording = listeningTranslations.get(version)?.get(item.id);
  const translation = wording?.translation ?? item.translation;
  const { correct, createdAt, criteria: statuses } = result;
  const criteria = item.criteria && Array.isArray(statuses) && statuses.length === item.criteria.length ?
    item.criteria.map((detail, index) => ({ id: detail.id, label: detail.label, expected: detail.expected,
      status: statuses[index], audio: publicLessonAudio(detail.audio) })) : null;
  return {
    correct, createdAt,
    ...(expected === undefined ? {} : { expected }),
    transcript: item.audio.transcript,
    translation,
    explanation: wording?.explanation ?? item.explanation,
    source: item.source,
    ...(criteria ? { criteria } : {}),
    ...(result.assessment ? { assessment: result.assessment } : {}),
    ...(item.form ? { form: { short: item.form.short, full: item.form.full, audio: publicLessonAudio(item.form.audio) } } : {}),
    ...(item.cleanAudio ? { cleanAudio: publicLessonAudio(item.cleanAudio) } : {}),
  };
}

function publicListeningBank({ version, items }, store) {
  return { version, items: items.map(item => ({
    attemptRevision: store.revision(item.id, version),
    id: item.id,
    prompt: item.prompt,
    audio: publicLessonAudio(item.audio),
    ...(item.options ? { options: item.options } : {}),
    feedback: listeningFeedback(item, version, store.latest(item.id, version)),
  })) };
}

function listeningRecommendation(store) {
  return recommendSenseiListening(senseiListeningBanks, store.listeningEvidence(senseiListeningVersions));
}

function listeningContext(profileId) {
  return attemptContext([profileId, 'listening', ...senseiListeningVersions]);
}

async function localSenseiListeningPreferences(request, response) {
  const store = progress.senseiListeningPreferences;
  if (!store) throw new RequestError(501, 'Настройки аудирования доступны в локальном профиле SQLite.');
  const input = await readJson(request, 2048);
  const profileId = progress.profileId();
  if (!isCardText(input?.profileId, 128) || !input.profileId) {
    throw new RequestError(400, 'Укажите открытый локальный профиль.');
  }
  if (input.profileId !== profileId) throw new RequestError(409, 'Открыт другой локальный профиль.', 'profile_changed');
  if (input.attemptContext !== listeningContext(profileId)) {
    throw new RequestError(409, 'Откройте настройки аудирования ещё раз.', 'stale_session');
  }
  if (Object.keys(input).some(key => !['profileId', 'attemptContext', 'revision', 'showJapanese', 'showRussian', 'rates'].includes(key))) {
    throw new RequestError(400, 'Проверьте настройки аудирования.');
  }
  const { revision, showJapanese, showRussian, rates } = input;
  const result = store.update({ profileId, revision, showJapanese, showRussian, rates });
  if (result.status === 'profile_changed') throw new RequestError(409, 'Открыт другой локальный профиль.', 'profile_changed');
  if (result.status === 'invalid') throw new RequestError(400, 'Проверьте настройки аудирования.');
  if (result.status === 'conflict') {
    json(response, 409, { error: 'Настройки аудирования изменились в другом окне.', profileId, preferences: result.preferences });
    return;
  }
  json(response, 200, { profileId, preferences: result.preferences });
}

async function localSenseiListening(request) {
  const store = progress.senseiCafeProgress;
  if (!store) throw new RequestError(501, 'Аудирование с Sensei доступно в локальном профиле.');
  if (request.method === 'GET') {
    return progress.readSnapshot(() => {
      const profileId = progress.profileId();
      return {
        profileId, attemptContext: listeningContext(profileId),
        ...publicListeningBank(senseiListening, store),
        dictation: publicListeningBank(senseiDictation, store),
        comprehension: publicListeningBank(senseiComprehension, store),
        retell: publicListeningBank(senseiRetell, store),
        colloquial: publicListeningBank(senseiColloquial, store),
        noise: publicListeningBank(senseiNoise, store),
        preferences: progress.senseiListeningPreferences.get(),
        recommendation: listeningRecommendation(store),
      };
    });
  }

  const input = await readJson(request);
  const profileId = progress.profileId();
  if (input?.profileId !== profileId) throw new RequestError(409, 'Открыт другой локальный профиль.', 'profile_changed');
  const bank = Object.values(senseiListeningBanks).find(candidate => candidate.version === input.version);
  if (!bank) throw new RequestError(409, 'Задание обновилось. Откройте его ещё раз.', 'stale_session');
  if (input.attemptContext !== listeningContext(profileId) ||
      !isCardRevision(input.attemptRevision)) {
    throw new RequestError(409, 'Обновите задания на слух перед отправкой ответа.', 'stale_session');
  }
  const { version, items } = bank;
  const item = items.find(candidate => candidate.id === input.itemId);
  if (!item) throw new RequestError(404, 'Задание на слух недоступно.');
  let answer, correct, criteria, assessment;
  if (item.options) {
    if (!isUuid(input.requestId) || !item.options.some(option => option.id === input.optionId) ||
        (bank !== senseiListening && Object.hasOwn(input, 'answer'))) {
      throw new RequestError(400, 'Выберите один из вариантов ответа.');
    }
    answer = input.optionId;
    correct = input.optionId === item.answerId;
  } else {
    const dictation = bank === senseiDictation;
    const retell = bank === senseiRetell;
    const grade = retell ? gradeSenseiRetell(item, input.answer) :
      dictation ? gradeSenseiDictation(item, input.answer) : gradeSenseiComprehension(item, input.answer);
    if (!isUuid(input.requestId) || Object.hasOwn(input, 'optionId') || grade === undefined || (dictation && grade === null)) {
      throw new RequestError(400, dictation ? 'Введите ответ диктанта на японском, от 1 до 240 символов.' :
        'Введите короткий ответ словами или цифрами, от 1 до 240 символов.');
    }
    if (retell) ({ correct, criteria } = grade);
    else correct = grade;
    if (dictation) assessment = dictationAssessment(item, input.answer, correct);
    answer = input.answer.trim();
  }
  const latest = store.record({
    profileId, attemptRevision: input.attemptRevision, requestId: input.requestId, sceneId: item.id, contentVersion: version,
    answer, correct, ...(criteria ? { criteria } : {}), ...(assessment ? { assessment } : {}),
  });
  if (!latest) {
    if (progress.profileId() !== profileId) throw new RequestError(409, 'Открыт другой локальный профиль.', 'profile_changed');
    throw new RequestError(409, 'Ответ на это задание уже изменился. Обновите задания на слух.', 'listening_changed');
  }
  return { profileId, version, itemId: item.id, feedback: listeningFeedback(item, version, latest),
    recommendation: listeningRecommendation(store) };
}

async function respondToVoice(request, response, useAudio, { available, limits, unavailable }) {
  const mediaType = voiceMediaType(request.headers['content-type']);
  if (!mediaType) throw new RequestError(415, 'Формат записи не поддерживается.');
  if (!available) throw new RequestError(503, unavailable);

  const controller = new AbortController();
  const abort = () => controller.abort();
  response.once('close', abort);
  if (response.destroyed) abort();
  try {
    const audio = await readBody(request, limits.maximumBytes);
    const result = await useAudio(audio, mediaType, controller.signal);
    if (!controller.signal.aborted) json(response, 200, result);
  } catch (error) {
    if (error instanceof VoiceError) throw new RequestError(error.status, error.message);
    throw error;
  } finally {
    response.off('close', abort);
  }
}

function transcribeLocalVoice(request, response, presentResult, { forAssessment = false, language = 'ja' } = {}) {
  return respondToVoice(request, response, async (audio, mediaType, signal) => {
    const { text, observation } = await localVoice.transcribe(audio, mediaType, { signal, forAssessment, language, observe: true });
    return signal.aborted ? null : presentResult(text, observation);
  }, { available: localVoice.enabled, limits: voiceLimits, unavailable: 'Локальное распознавание сейчас недоступно.' });
}

function phoneticsProfile() {
  const profileId = progress.profileId?.();
  if (!profileId) throw new RequestError(501, 'Практика произношения доступна в локальном профиле.');
  return profileId;
}

function measureWordAccent(samples, exercise, target) {
  const alignAndMeasure = reference => {
    const aligned = alignPhoneticWindows(samples, reference.samples, reference.windows);
    if (aligned.reason) return { status: 'unclear', reason: aligned.reason };
    return measurePitchDirection(samples, aligned.windows);
  };
  const result = alignAndMeasure(target);
  if (!['unaligned', 'insufficient-voicing'].includes(result.reason)) return result;
  // The accent pair has the same spoken segments, so the second token can supply a clearer alignment.
  const other = alignAndMeasure(exercise.words.find(word => word !== target));
  return other.status === 'measured' || other.reason === 'flat' ? other : result;
}

async function comparePronunciation(request, response) {
  const profileId = phoneticsProfile();
  const { 'x-nihongo-profile-id': openedProfile, 'x-nihongo-version': version,
    'x-nihongo-pair-id': pairId, 'x-nihongo-word-id': targetId,
    'x-nihongo-playback': playback, 'x-nihongo-speed': rate } = request.headers;
  if (openedProfile !== profileId) throw new RequestError(409, 'Открыт другой локальный профиль.');
  const dialogueExercise = senseiPronunciation.exercises.get(pairId);
  const openedVersion = dialogueExercise ? senseiPronunciation.version : phonetics.version;
  if (version !== openedVersion) throw new RequestError(409, 'Упражнение обновилось. Откройте его ещё раз.');
  const pair = phonetics.pairs.get(pairId);
  const exercise = phonetics.pitchExercises.get(pairId) ?? dialogueExercise;
  const target = (pair ?? exercise)?.words.find(word => word.id === targetId);
  if (!target) throw new RequestError(400, 'Выберите образец из открытого упражнения.');
  const phrase = exercise?.kind === 'phrase-intonation';
  const knownMode = playback === 'simultaneous' || ((phrase || dialogueExercise) && playback === 'after');
  const reference = playback === undefined && rate === undefined ? target : knownMode ? target.playback?.get(rate) : null;
  if (!reference) {
    throw new RequestError(400, 'Укажите режим и скорость открытого образца.');
  }
  const exerciseSamples = dialogueExercise ? dialoguePlaybackSamples : pair || phrase ? playbackSamples((pair ?? exercise).words) :
    exercise.words.map(word => word.samples);
  const echoReferences = [reference.samples, ...exerciseSamples.filter(samples => samples !== reference.samples)];
  await respondToVoice(request, response, async (audio, mediaType, signal) => {
    const result = await localVoice.inspectPronunciation(audio, mediaType, samples => {
      if (hasAnyReferenceEcho(samples, echoReferences)) return { status: 'unclear', reason: 'reference-echo' };
      if (pair) return comparePhoneticTiming(samples, pair.words);
      if (phrase) {
        const { pitch: intonation, rhythm } = comparePhoneticPhrase(samples, reference.samples, reference.windows);
        return { ...intonation, rhythm };
      }
      if (dialogueExercise) {
        const alternatives = dialoguePronunciationWords.filter(word => word !== target)
          .map(word => word.playback.get(rate ?? '1').samples);
        return comparePhoneticRhythm(samples, reference.samples, alternatives);
      }
      return measureWordAccent(samples, exercise, target);
    }, { signal });
    if (pair) return { profileId, ...result };
    const identity = { profileId, targetId, ...(result.rhythm ? { rhythm: result.rhythm } : {}) };
    if (result.status === 'unclear') return { ...identity, status: 'unclear', reason: result.reason };
    const measured = { ...identity, status: 'measured', kind: exercise.kind, targetSurface: target.surface };
    if (dialogueExercise) return measured;
    return { ...measured, targetDirection: target.direction, direction: result.direction,
      matchesTarget: result.direction === target.direction };
  }, { available: localVoice.analysis, limits: phoneticLimits, unavailable: 'Для сравнения нужен локальный FFmpeg.' });
}

async function transcribeSenseiCafe(request, response) {
  if (!progress.senseiCafeProgress) throw new RequestError(501, 'Диалог с Sensei доступен в локальном профиле.');
  const profileId = progress.profileId();
  if (request.headers['x-nihongo-profile-id'] !== profileId) {
    throw new RequestError(409, 'Открыт другой локальный профиль.');
  }
  await transcribeLocalVoice(request, response, (text, observation) => ({ profileId, text, observation }));
}

const speakingScope = ({ profileId, version, exerciseId, revision, blockId }) =>
  JSON.stringify([profileId, version, exerciseId, blockId ?? null, blockId ? null : revision]);

async function previewSpeaking(request, response) {
  const store = progress.recoveryProgress;
  if (!store) throw new RequestError(501, 'Говорение доступно в локальном профиле.');
  const profileId = progress.profileId();
  const { 'x-nihongo-profile-id': openedProfile, 'x-nihongo-exercise-id': exerciseId,
    'x-nihongo-version': version, 'x-nihongo-revision': rawRevision, 'x-nihongo-block-id': blockId } = request.headers;
  if (openedProfile !== profileId) throw new RequestError(409, 'Открыт другой локальный профиль.');
  const revision = typeof rawRevision === 'string' && /^\d+$/u.test(rawRevision) ? Number(rawRevision) : NaN;
  if (!isCardKey(exerciseId) || !isCardKey(version) ||
      (blockId !== undefined ? !isCardKey(blockId) || rawRevision !== undefined : !isCardRevision(revision))) {
    throw new RequestError(400, 'Запись должна относиться к открытому заданию.');
  }

  function currentExercise() {
    if (blockId !== undefined) {
      const block = recoveryPractice.blocks.get(blockId);
      return block?.version === version && block.exercise.id === exerciseId && block.exercise.spoken ? block.exercise : null;
    }
    const head = store.getLatest('speaking');
    if (head?.version !== version || head.state.revision !== revision || head.state.step !== 'question' ||
        head.state.exerciseId !== exerciseId) return null;
    const exercise = recoveryEditions.get(version)?.questions.get(exerciseId);
    return exercise?.spoken ? exercise : null;
  }

  const exercise = currentExercise();
  if (!exercise) throw new RequestError(409, 'Задание уже обновилось. Откройте текущий шаг.');
  await transcribeLocalVoice(request, response, (text, observation) => {
    if (currentExercise() !== exercise) throw new RequestError(409, 'Задание уже обновилось. Откройте текущий шаг.');
    const result = gradeSpeaking(exercise, text, { reviewUnlisted: true });
    const ticket = result === null ? null :
      speakingReviews.issue(speakingScope({ profileId, version, exerciseId, revision, blockId }), result, observation?.durationMs);
    return { profileId, text, ticket, observation, ...(result === 'review' && { reviewOnly: true }) };
  }, { forAssessment: true });
}

function recentRecoveryReveals(store, skillId, now) {
  return skillId === 'kana' ? store.recentProbeReveals(skillId, now) : [];
}

function recoveryProbeHistory(store, skillId, state, now = new Date()) {
  const { evidence = [], attempts = [] } = state ?? {};
  const reviewedIds = new Set(store.reviewedExerciseIds(skillId));
  for (const item of [...evidence, ...attempts]) {
    if (item.status === 'correct' || item.status === 'incorrect' || skillId !== 'speaking' && item.status === 'review' ||
        isGrammarRecheckId(item.exerciseId)) {
      reviewedIds.add(item.exerciseId);
    }
  }
  if (state?.step === 'question') reviewedIds.add(state.exerciseId);
  const active = ['question', 'feedback'].includes(state?.step);
  const activeTopicId = active ? state.targetTopicId : undefined;
  const activeGrammarCheck = active && skillId === 'grammar';
  const activeGrammarRecheck = activeGrammarCheck && state.grammarRecheckIds
    ? { topicId: activeTopicId, remaining: state.grammarRecheckIds.length - attempts.length } : undefined;
  return { evidence, reviewedIds, activeTopicId, activeGrammarCheck, activeGrammarRecheck,
    reveals: recentRecoveryReveals(store, skillId, now) };
}

function checkedRecoveryTopic(skillId, level, topicId) {
  if (!isCardKey(topicId) || !coverageTopicsByLevel.get(level)?.get(topicId)?.has(skillId)) {
    throw new RequestError(400, 'Укажите тему, уровень и навык из программы.');
  }
  return recoveryBank.topics.get(topicId);
}

function grammarReserveForTarget(topicId, skillId, history, now) {
  if (skillId !== 'grammar' || history.activeGrammarCheck || !grammarRecoveryForms(topicId).length) return;
  const base = recoveryPractice.byTopicSkill.get(recoveryPracticeKey(topicId, skillId));
  return grammarRecoveryRecheck(recoveryBank.questions, base, history, {
    practiceForError: practiceForRecoveryError,
    getPractice: block => progress.recoveryPracticeProgress.latest(block.id, block.version), now,
  });
}

function recoveryTargetPreview(topic, skillId, history, now = new Date(), matches) {
  const { id, title, level } = topic;
  const { reviewedIds, reveals, evidence, activeGrammarRecheck } = history;
  if (!matches && activeGrammarRecheck?.topicId === id) return { id, title, level, remaining: activeGrammarRecheck.remaining };
  let remaining = 0;
  let availableAt;
  for (const question of recoveryBank.questions.values()) {
    if (question.topicId !== id || question.level !== level || question.skillId !== skillId ||
        reviewedIds.has(question.id) || (matches && !matches(question))) continue;
    const eligibility = recoveryProbeEligibility(question, evidence, reveals, now, matches === isN4EntryProbe);
    if (eligibility.eligible) remaining++;
    else if (eligibility.availableAt && (!availableAt || eligibility.availableAt < availableAt)) {
      availableAt = eligibility.availableAt;
    }
  }
  if (!remaining && !matches) {
    const reserve = grammarReserveForTarget(id, skillId, history, now);
    remaining = reserve?.questionIds?.length ?? 0;
    availableAt ??= reserve?.availableAt;
  }
  return { id, title, level, remaining, ...(availableAt ? { availableAt } : {}) };
}

function showSavedAnswerAssessment(view) {
  if (!view.feedback?.assessmentId) return view;
  const { assessmentId, ...feedback } = view.feedback;
  const assessment = progress.answerAssessments?.get(assessmentId);
  return { ...view, feedback: assessment ? { ...feedback, assessment } : feedback };
}

function recoveryTextAlternative(topicId, skillId) {
  const textSkill = skillId === 'speaking' ? 'writing' : skillId === 'listening' ? 'reading' : null;
  const block = textSkill && topicId && recoveryPractice.byTopicSkill.get(recoveryPracticeKey(topicId, textSkill));
  return block ? { blockId: block.id, skillId: textSkill } : null;
}

function isAssignedCheck(purpose, skillId, level, topicId) {
  if (purpose === n4EntryPurpose) return isN4EntryScope(skillId, level, topicId);
  return purpose === voiceDelayedPurpose && isVoiceDelayedScope(skillId, level, topicId);
}

// The practical block and the voice attempts belong to the same profile.
// A start reads both inside recoveryProgress.record's transaction.
function delayedVoiceOptions(topicId, skillId, now) {
  const block = recoveryPractice.byTopicSkill.get(recoveryPracticeKey(topicId, skillId));
  if (!block || !isVoiceDelayedScope(skillId, block.level, topicId)) return null;
  return { topicId, skillId, now,
    firstCorrectAt: progress.recoveryPracticeProgress.firstCorrectAt(block),
    pastPairs: progress.recoveryProgress.voiceDelayedPairs(skillId, topicId) };
}

function voiceCheckStatus(topicId, skillId, level, now) {
  if (!isVoiceDelayedScope(skillId, level, topicId)) return;
  const options = delayedVoiceOptions(topicId, skillId, now);
  const check = options && getVoiceDelayedStatus(recoveryBank, options);
  if (check?.status === 'due' && ['question', 'feedback'].includes(progress.recoveryProgress.getLatest(skillId)?.state.step)) {
    return { ...check, pendingCheck: true };
  }
  if (check && check.status !== 'locked') return check;
}

function availableVoiceChecks(now) {
  if (!progress.recoveryProgress || !progress.recoveryPracticeProgress) return;
  const checks = [];
  for (const { id: topicId, title, level } of recoveryBank.topics.values()) {
    for (const skillId of ['listening', 'speaking']) {
      const check = voiceCheckStatus(topicId, skillId, level, now);
      if (!check || check.pendingCheck || !['active', 'due'].includes(check.status)) continue;
      checks.push({ topicId, title, level, skillId, ...check,
        ...(skillId === 'speaking' && !voiceAvailability.transcription ? { unavailable: true } : {}) });
    }
  }
  if (checks.length) return checks.sort((a, b) => Number(b.status === 'active') - Number(a.status === 'active') ||
    Number(Boolean(a.unavailable)) - Number(Boolean(b.unavailable)) || String(a.dueAt).localeCompare(String(b.dueAt)));
}

function delayedVoicePreview(topic, skillId, now, step) {
  const { id, title, level } = topic;
  const options = delayedVoiceOptions(id, skillId, now);
  const voiceDelayed = options && getVoiceDelayedStatus(recoveryBank, options);
  const ready = voiceDelayed?.status === 'due' && !['question', 'feedback', 'resume'].includes(step) &&
    (skillId !== 'speaking' || voiceAvailability.transcription);
  return { id, title, level, remaining: ready ? 2 : 0, voiceDelayed };
}

async function localRecovery(request) {
  const store = progress.recoveryProgress;
  if (!store) throw new RequestError(501, 'Оценка навыков доступна в локальном профиле.');
  const saving = request.method === 'POST';
  const params = new URL(request.url, 'http://localhost').searchParams;
  const input = saving ? await readJson(request) : null;
  const profileId = progress.profileId();
  const previousLevel = progress.learningEntry()?.previousLevel;
  const skillId = saving ? input?.skillId : params.get('skill');
  if (saving && input?.profileId !== profileId) {
    throw new RequestError(409, 'Открыт другой локальный профиль.', 'profile_changed');
  }
  const previewTopicId = params.get('topic');
  const previewPurpose = params.get('purpose');
  // Keep old deep links usable to finish an existing run. A new start still
  // requires the current scope and an assigned step in the same transaction.
  const legacyEntry = previewTopicId === 'n5-message-and-dialogue' && params.get('level') === 'N5' &&
    ['reading', 'listening', 'writing'].includes(skillId);
  if (previewPurpose !== null && !(legacyEntry && previewPurpose === n4EntryPurpose) &&
      !isAssignedCheck(previewPurpose, skillId, params.get('level'), previewTopicId)) {
    throw new RequestError(400, 'Укажите навык и тему назначенной проверки.');
  }
  if (skillId == null && !saving && previewTopicId === null) {
    const skills = [...recoverySkills].map(([id, title]) => {
      const current = store.getLatest(id);
      const bank = recoveryEditions.get(current?.version) ?? recoveryBank;
      const { step, targetTopic } = recoveryView(bank, current?.state, id, previousLevel);
      const { coveredLevels } = recoveryView(recoveryBank, null, id, previousLevel);
      const latest = publicRecoverySummary(recoveryBank, store.history(id, 1)[0]) ?? null;
      const targeted = Boolean(latest?.targetTopic);
      return {
        id, title, step, levels: coveredLevels, latest,
        latestGeneral: targeted ? publicRecoverySummary(recoveryBank, store.latestSummary(id, { targeted: false })) : latest,
        latestTopic: targeted ? latest : latest && publicRecoverySummary(recoveryBank, store.latestSummary(id, { targeted: true })),
        activeTopic: ['question', 'feedback'].includes(step) ? targetTopic ?? null : null,
      };
    });
    return { profileId, version: recoveryBank.version, skills, voice: voiceAvailability };
  }
  const title = recoverySkills.get(skillId);
  if (!title) throw new RequestError(404, 'Такого навыка нет в программе.');
  const context = attemptContext([profileId, 'recovery', skillId]);
  const previewTopic = previewTopicId === null ? null : checkedRecoveryTopic(skillId, params.get('level'), previewTopicId);
  const latest = store.getLatest(skillId);
  let bank = recoveryEditions.get(latest?.version) ?? recoveryBank;
  let state = latest?.state;
  if (saving) {
    if (input.attemptContext !== context) {
      throw new RequestError(409, 'Диагностика изменилась. Откройте текущий шаг.', 'stale_session');
    }
    const { requestId, revision, level, action, exerciseId: submittedExerciseId,
      answer, ticket, topicId, activeAnswerMs, playbackMs, skipReason, purpose } = input;
    bank = recoveryEditions.get(input.version);
    if (!bank) throw new RequestError(409, 'Банк заданий обновился. Откройте диагностику ещё раз.');
    const spoken = action === 'speak';
    const exerciseId = bank.publicProbeIds?.get(submittedExerciseId) ?? submittedExerciseId;
    const exercise = bank.questions.get(exerciseId);
    if (exercise?.publicId && submittedExerciseId !== exercise.publicId && !bank.acceptsLegacyProbeIds) {
      throw new RequestError(409, 'Задание уже обновилось. Откройте текущий шаг.', 'recovery_changed');
    }
    const answerTimeMode = skillId === 'listening' ? 'listening' : 'text';
    if (!isUuid(requestId) || !isCardRevision(revision) || !['start', 'answer', 'skip', 'advance', 'speak'].includes(action) ||
        (action === 'start' && level !== undefined && !coverageTopicsByLevel.has(level)) ||
        (action !== 'start' && topicId !== undefined) ||
        (purpose !== undefined && (action !== 'start' || !isAssignedCheck(purpose, skillId, level, topicId))) ||
        (['answer', 'skip', 'speak'].includes(action) && !isCardKey(submittedExerciseId)) ||
        (action === 'answer' && (exercise?.spoken || !isCardText(answer, 240) || !answer.trim())) ||
        (spoken && (skillId !== 'speaking' || !exercise?.spoken || !isUuid(ticket) || answer !== undefined)) ||
        (skipReason !== undefined && (action !== 'skip' || skillId !== 'speaking' || !exercise?.spoken ||
          skipReason !== 'recognition' || answer !== undefined || ticket !== undefined))) {
      throw new RequestError(400, 'Проверьте действие и ответ.');
    }
    if (!validRecoveryPlaybackMs(playbackMs, activeAnswerMs, answerTimeMode) ||
        activeAnswerMs !== undefined && (action !== 'answer' || !exercise || exercise.skillId !== skillId ||
          exercise.spoken || skillId === 'speaking' || Boolean(exercise.audio) !== (skillId === 'listening') ||
          !isActiveAnswerMs(activeAnswerMs))) {
      throw new RequestError(400, 'Замер доступен для самостоятельного ответа в текстовом задании или аудировании.');
    }
    const startTopic = topicId === undefined ? null : checkedRecoveryTopic(skillId, level, topicId);
    const signatureFields = [action, action === 'start' ? level : exerciseId,
      spoken ? ticket : action === 'answer' ? answer : null];
    if (startTopic) signatureFields.push(topicId);
    if (skipReason) signatureFields.push(skipReason);
    if (purpose) signatureFields.push(purpose);
    const signature = JSON.stringify(signatureFields);
    let boundary;
    const timing = { activeAnswerMs, answerTimeMode, playbackMs };
    const outcome = store.record(skillId, bank.version, { profileId, requestId, expectedRevision: revision, signature, ...timing },
      (saved, recordedAt) => {
        const head = store.getLatest(skillId);
        if (action !== 'start') {
          if (head?.version !== bank.version) return null;
          if (activeAnswerMs !== undefined && saved?.step === 'question' && saved.exerciseId === exerciseId && saved.practice) {
            throw new RequestError(400, 'Замер доступен для самостоятельного ответа в текстовом задании или аудировании.');
          }
          const confirmed = spoken ? speakingReviews.get(ticket, speakingScope({
            profileId, version: bank.version, exerciseId, revision,
          })) : undefined;
          const reveals = recentRecoveryReveals(store, skillId, recordedAt);
          const release = saved?.step === 'question' && saved.exerciseId === exerciseId && exercise &&
            recoveryProbeEligibility(exercise, saved.evidence ?? [], reveals, recordedAt,
              saved.grammarRecheckIds ? 'grammar-recheck' : false).availableAt;
          if (release) {
            boundary = { availableAt: release };
            return null;
          }
          const verdict = confirmed?.reviewOnly ? 'review' : confirmed?.correct;
          const result = applyRecoveryAction(bank, saved, { ...input, exerciseId }, recordedAt, previousLevel, verdict, reveals);
          if (action === 'answer' && saved?.step === 'question' && saved.practice === false &&
              saved.purpose !== voiceDelayedPurpose && !saved.grammarRecheckIds &&
              ['correct', 'incorrect'].includes(result?.state.feedback?.status)) {
            progress.particlePractice.recordFact('recovery', requestId, exercise, answer, recordedAt);
          }
          if (result && confirmed?.speechDurationMs !== undefined) return { ...result, speechDurationMs: confirmed.speechDurationMs };
          return result;
        }
        if (bank !== recoveryBank || (head?.version !== bank.version && head && head.state.step !== 'complete')) return null;
        const prior = saved ?? (head ? { ...head.state, revision: 0 } : null);
        const history = recoveryProbeHistory(store, skillId, prior, recordedAt);
        if (startTopic && (!prior || prior.step === 'complete')) {
          if (purpose === voiceDelayedPurpose) {
            if (skillId === 'speaking' && !voiceAvailability.transcription) {
              throw new RequestError(409, 'Для устной проверки включите распознавание речи на ПК.', 'voice_unavailable');
            }
            const options = delayedVoiceOptions(topicId, skillId, recordedAt);
            const pair = options && assignVoiceDelayedPair(bank, options);
            if (!pair) {
              const status = options && getVoiceDelayedStatus(bank, options);
              if (status?.status === 'waiting') boundary = { availableAt: status.dueAt };
              else if (['complete', 'exhausted'].includes(status?.status)) boundary = {};
              return null;
            }
            return applyRecoveryAction(bank, { ...prior, skillId, seenIds: [...history.reviewedIds] }, input, recordedAt,
              previousLevel, undefined, history.reveals, undefined, pair);
          }
          const entryCheck = purpose ? { purpose, matches: isN4EntryProbe } : undefined;
          const target = recoveryTargetPreview(startTopic, skillId, history, recordedAt, entryCheck?.matches);
          if (target.remaining === 0) {
            boundary = target;
            return null;
          }
          if (entryCheck) {
            const step = assignedTransitionStep();
            if (step?.kind !== 'recovery-check' || step.purpose !== purpose || step.skillId !== skillId ||
                step.topicId !== topicId) {
              throw new RequestError(409, 'Следующий шаг изменился. Вернитесь к плану.', 'recovery_changed');
            }
          }
          const reserve = !entryCheck && grammarReserveForTarget(startTopic.id, skillId, history, recordedAt);
          return applyRecoveryAction(bank, { ...prior, skillId, seenIds: [...history.reviewedIds] }, input, recordedAt,
            previousLevel, undefined, history.reveals, entryCheck, undefined, reserve?.questionIds);
        }
        const savedRun = prior?.step === 'complete' ? { ...prior, seenIds: [...history.reviewedIds] } : prior;
        return applyRecoveryAction(bank, savedRun, input, recordedAt, previousLevel, undefined, history.reveals);
      });
    if (!outcome) {
      if (progress.profileId() !== profileId) throw new RequestError(409, 'Открыт другой локальный профиль.', 'profile_changed');
      if (boundary?.availableAt) throw new RequestError(409, 'Следующая проба по теме станет доступна позже.', 'recovery_waiting');
      if (boundary) throw new RequestError(409, 'По этой теме пока нет свежих заданий.', 'recovery_exhausted');
      throw new RequestError(409, 'Задание уже обновилось. Откройте текущий шаг.', 'recovery_changed');
    }
    const recorded = outcome.state;
    const exposesPairedProbe = skillId === 'kana' && (
      recorded.exerciseId === recoveryKanaQuestionRevealId || typeof recorded.feedback?.expected === 'string' &&
      recoveryBank.protectedRevealIds.has(recorded.feedback.exerciseId)
    );
    const head = store.getLatest(skillId);
    if ((exposesPairedProbe || recorded.purpose === voiceDelayedPurpose || head?.state.purpose === voiceDelayedPurpose ||
        recorded.grammarRecheckIds || head?.state.grammarRecheckIds) &&
        (head?.version !== bank.version || head.state.revision !== recorded.revision)) {
      throw new RequestError(409, 'Задание уже обновилось. Откройте текущий шаг.', 'recovery_changed');
    }
    if (spoken) speakingReviews.consume(ticket);
    state = recorded;
  }
  const now = new Date();
  const history = recoveryProbeHistory(store, skillId, saving ? store.getLatest(skillId)?.state : state, now);
  const view = showSavedAnswerAssessment(recoveryView(bank, state, skillId, previousLevel, now, history.reveals, recoverySourceLookup));
  // The issued exercise and result belong to the saved edition. The next start uses today's catalog.
  if (bank !== recoveryBank) {
    const availability = recoveryView(recoveryBank, null, skillId, previousLevel, now);
    view.coveredLevels = availability.coveredLevels;
    view.uncoveredLevels = availability.uncoveredLevels;
    view.uncoveredTopics = availability.uncoveredTopics;
  }
  const textAlternative = recoveryTextAlternative(view.question?.topicId ?? previewTopic?.id ?? view.targetTopic?.id, skillId);
  if (view.result) {
    const supportingPractice = supportingRecoveryPractice(view.result, bank.topics, recoveryPrerequisites,
      id => store.getLatest(id)?.state.evidence);
    const grammarResults = skillId === 'grammar' && view.step === 'complete' &&
      grammarRecoveryResults(view.result.targetTopic?.id, state.evidence);
    view.result = {
      ...view.result, ...(grammarResults ? { grammarResults } : {}),
      recommendedBlocks: view.result.recommendedBlocks.map(item => {
        const base = recoveryPractice.byTopicSkill.get(recoveryPracticeKey(item.topicId, skillId));
        const repair = currentRecoveryRepair(base);
        const block = repair?.block ?? base;
        const reason = repair?.block ? repair.repaired ? 'further-check' : 'gap' : item.reason;
        const topic = reason === 'further-check' && recoveryBank.topics.get(item.topicId);
        const check = topic ? recoveryTargetPreview(topic, skillId, history, now) : null;
        return { ...item, reason, ...(block ? { practiceBlockId: block.id } : {}), ...(check ? { check } : {}) };
      }),
      supportingPractice: supportingPractice.map(item => ({ ...item, skillTitle: recoverySkills.get(item.skillId) })),
    };
  }
  // A plain skill screen may link back to the assigned pair. Only its own
  // target may expose the question or the summary on a fresh GET.
  if (!saving && view.purpose === voiceDelayedPurpose &&
      (previewPurpose !== voiceDelayedPurpose || previewTopicId !== state.targetTopicId)) {
    const active = ['question', 'feedback'].includes(view.step);
    const resume = active && view.targetTopic;
    for (const key of ['purpose', 'targetTopic', 'question', 'feedback', 'result']) delete view[key];
    view.step = active ? 'resume' : 'intro';
    view.progress = { answered: 0, limit: 0 };
    if (resume) view.voiceDelayedResume = resume;
  }
  if (!saving && view.grammarRecheck && previewTopicId !== state.targetTopicId) {
    view.grammarRecheckResume = view.targetTopic;
    for (const key of ['grammarRecheck', 'targetTopic', 'question', 'feedback', 'availableAt']) delete view[key];
    view.step = 'intro';
    view.progress = { answered: 0, limit: 0 };
  }
  const previewEntry = previewPurpose === n4EntryPurpose;
  let entryTarget = previewEntry ? currentN4EntryCheck(skillId) : undefined;
  if (previewEntry && (legacyEntry || entryTarget?.kind === 'recovery-check')) {
    const assigned = assignedTransitionStep();
    if (legacyEntry || assigned?.purpose !== previewPurpose || assigned.skillId !== skillId ||
        assigned.topicId !== previewTopicId || assigned.kind !== 'recovery-check') {
      entryTarget = { kind: 'entry-check-changed' };
    }
  }
  return {
    profileId, attemptContext: context, version: bank.version, title, ...view,
    history: store.history(skillId).map(summary => publicRecoverySummary(recoveryBank, summary)),
    ...(textAlternative ? { textAlternative } : {}),
    ...(previewTopic ? { target: {
      ...(previewPurpose === voiceDelayedPurpose ? delayedVoicePreview(previewTopic, skillId, now, view.step) :
        recoveryTargetPreview(previewTopic, skillId, history, now, previewEntry ? isN4EntryProbe : undefined)),
      ...(entryTarget ? { entryStatus: entryTarget.kind } : {}),
    } } : {}),
    ...(skillId === 'speaking' ? { voice: voiceAvailability } : {}),
    startVersion: recoveryBank.version,
    startRevision: bank === recoveryBank ? view.revision : (store.get(skillId, recoveryBank.version)?.revision ?? 0),
  };
}

function practiceFeedback(block, attempt, previousCorrect) {
  if (!attempt) return null;
  const { status, createdAt } = attempt;
  const { explanation, answers, audio } = block.exercise;
  return { status, createdAt, source: block.source,
    ...(status === 'review' ? block.exercise.spoken && { explanation: 'Реплика сохранена для сверки.',
      ...(previousCorrect && { previousCorrect: true }) } :
      { explanation, expected: answers[0] }),
    ...(audio ? { transcript: audio.transcript } : {}) };
}

async function localGuidedInput(request) {
  const store = progress.recoveryPracticeProgress;
  if (!store) throw new RequestError(501, 'Учебный ввод доступен в локальном профиле.');
  const input = await readJson(request);
  const block = recoveryPractice.blocks.get(input?.blockId);
  const guidedInput = recoveryPractice.guidedInputByBlock?.get(input?.blockId);
  if (!block || !guidedInput) throw new RequestError(404, 'Для этого задания нет вводного упражнения.');
  if (!isUuid(input.requestId)) throw new RequestError(400, 'Не указан идентификатор запроса.');
  const profileId = progress.profileId();
  if (input.profileId !== profileId || input.attemptContext !== attemptContext([profileId, block.id, block.version, block.exercise.id])) {
    throw new RequestError(409, 'Профиль или занятие изменились. Откройте блок ещё раз.', 'stale_session');
  }
  const result = store.revealGuidedInput(input, block, guidedInput);
  if (!result) throw new RequestError(409, 'Обновите блок и откройте упражнение ещё раз.', 'practice_changed');
  if (result.active) throw new RequestError(409, 'Сначала завершите текущую проверку навыка.', 'recovery_active');
  return { guidedInput };
}

async function localRecoveryPractice(request) {
  const store = progress.recoveryPracticeProgress;
  if (!store) throw new RequestError(501, 'Практика восстановления доступна в локальном профиле.');
  const saving = request.method === 'POST';
  const params = new URL(request.url, 'http://localhost').searchParams;
  const input = saving ? await readJson(request) : null;
  const profileId = progress.profileId();
  if (saving && input?.profileId !== profileId) {
    throw new RequestError(409, 'Открыт другой локальный профиль.');
  }
  const blockId = saving ? input?.blockId : params.get('block');
  const variant = recoveryVariants.byId.get(blockId);
  const block = variant?.block ?? recoveryPractice.blocks.get(blockId);
  if (!block) throw new RequestError(404, 'Такого блока нет в программе.');
  const lastAttempt = item => store.latest(item.id, item.version);
  const repairBase = variant?.base ?? block;
  const repair = currentRecoveryRepair(repairBase);
  const repairConflict = saved => saved
    ? new RequestError(409, 'Ответ уже сохранён. Завершите проверку, чтобы вернуться к разбору.', 'practice_already_saved')
    : new RequestError(409, 'Завершите самостоятельную проверку, чтобы открыть отработку.', 'recovery_active');
  if (repair?.active && !saving) throw repairConflict(false);
  if (variant && !repair?.active && !lastAttempt(block)) {
    const available = variant.repair ? repair?.block : nextRecoveryPracticeVariant(recoveryVariants, variant.base, lastAttempt);
    if (available !== block) throw new RequestError(409, variant.repair
      ? 'Сначала завершите проверку, в которой нужна эта отработка.'
      : 'Сначала выполните предыдущее задание практики.', 'practice_changed');
  }
  const context = attemptContext([profileId, block.id, block.version, block.exercise.id]);
  let receipt;
  if (saving) {
    if (input.version !== block.version) throw new RequestError(409, 'Блок обновился. Откройте его ещё раз.');
    if (!isUuid(input.requestId) || input.exerciseId !== block.exercise.id) {
      throw new RequestError(400, 'Проверьте, что ответ заполнен полностью.');
    }
    const { activeAnswerMs, playbackMs } = input;
    const answerTimeMode = block.skillId === 'listening' ? 'listening' : 'text';
    if (!validRecoveryPlaybackMs(playbackMs, activeAnswerMs, answerTimeMode) ||
        activeAnswerMs !== undefined && (block.skillId === 'speaking' || block.exercise.spoken ||
          Boolean(block.exercise.audio) !== (block.skillId === 'listening') || !isActiveAnswerMs(activeAnswerMs))) {
      throw new RequestError(400, 'Не удалось прочитать замер времени ответа.');
    }
    if (input.attemptContext !== context || !Number.isSafeInteger(input.attemptRevision) || input.attemptRevision < 0) {
      throw new RequestError(409, 'Сессия изменилась. Откройте блок ещё раз.', 'stale_session');
    }
    const attempt = { requestId: input.requestId, blockId: block.id, contentVersion: block.version,
      attemptRevision: input.attemptRevision };
    const sensei = senseiRecoveryAttempt(input.sensei, profileId, variant && !variant.repair ? null : block);
    if (repair?.active) throw repairConflict(store.replay({ ...attempt, answer: input.answer }));
    if (block.exercise.spoken) {
      if (!isUuid(input.ticket) || input.answer !== undefined) throw new RequestError(400, 'Подтвердите распознанную реплику.');
      attempt.answer = 'voice:' + input.ticket;
      receipt = store.replay(attempt);
      if (!receipt) {
        const confirmed = speakingReviews.get(input.ticket, speakingScope({
          profileId, version: block.version, exerciseId: block.exercise.id, blockId: block.id,
        }));
        if (!confirmed) throw new RequestError(409, 'Распознайте запись ещё раз.');
        receipt = store.record({
          ...attempt, status: confirmed.reviewOnly ? 'review' : confirmed.correct ? 'correct' : 'incorrect',
          voiceReview: confirmed.reviewOnly, speechDurationMs: confirmed.speechDurationMs,
        });
      }
      if (receipt) speakingReviews.consume(input.ticket);
    } else {
      const status = isCardText(input.answer, 240) && input.answer.trim() ? gradeRecoveryPractice(block.exercise, input.answer) : null;
      if (status === null) throw new RequestError(400, 'Введите или выберите ответ в указанном формате.');
      receipt = store.record({ ...attempt, answer: input.answer, status, activeAnswerMs, answerTimeMode, playbackMs, sensei });
    }
    if (!receipt) throw new RequestError(409, 'Ответ или блок уже изменился. Откройте блок ещё раз.', 'practice_changed');
  }
  return progress.readSnapshot(() => {
    if (profileId !== progress.profileId()) throw new RequestError(409, 'Открыт другой локальный профиль.');
    if (currentRecoveryRepair(repairBase)?.active) throw repairConflict(receipt);
    return recoveryPracticeSnapshot(block, variant, profileId, context, receipt);
  });
}

function recoveryPracticeSnapshot(block, variant, profileId, context, receipt) {
  const store = progress.recoveryPracticeProgress;
  const base = variant?.base ?? block;
  const lastAttempt = item => store.latest(item.id, item.version);
  // A retry acknowledges the original command, but the block reflects the current profile.
  const latest = lastAttempt(block);
  const voiceReview = block.exercise.spoken && latest?.status === 'review';
  let resultForRecheck = variant && !variant.repair ? lastAttempt(base) : latest;
  if (voiceReview) resultForRecheck = store.latest(block.id, block.version, { includeVoiceReview: false });
  const previousCorrect = voiceReview && resultForRecheck?.status === 'correct';
  const repair = currentRecoveryRepair(base);
  const canRecheck = repair ? repair.repaired && (!variant?.repair || resultForRecheck?.status === 'correct')
    : resultForRecheck?.status === 'correct';
  let recheck;
  if (canRecheck) {
    const diagnostics = progress.recoveryProgress;
    const topic = recoveryBank.topics.get(block.topicId);
    const history = recoveryProbeHistory(diagnostics, block.skillId, diagnostics.getLatest(block.skillId)?.state);
    recheck = { ...recoveryTargetPreview(topic, block.skillId, history), active: history.activeTopicId === topic.id };
  }
  const voiceOptions = delayedVoiceOptions(base.topicId, base.skillId, new Date());
  const voiceDelayed = voiceOptions && getVoiceDelayedStatus(recoveryBank, voiceOptions);
  const delayed = recoveryTransfers.byTopic.get(block.topicId);
  const delayedCheck = delayed && progress.recoveryTransferProgress.status(delayed);
  const courseRoute = recoveryCourseRoute(recoveryBank.topics.get(block.topicId));
  const steps = courseRoute?.steps ?? [];
  const position = variant?.repair ? -1 : steps.findIndex(item => item.id === base.id);
  const next = steps.slice(position + 1).find(item => !store.passed(item));
  const nextBlock = position < 0 ? null : recoveryPractice.blocks.get(next?.id);
  let connected;
  if (nextBlock && base.skillId === 'grammar' && deepLessons.has(base.topicId) && store.passed(base) &&
      progress.learningEntry?.()?.path === 'beginner') {
    const assigned = assignedTransitionStep();
    if (assigned?.blockId === nextBlock.id) connected = prepareCourseStep(assigned, true);
  }
  const isMedia = block.skillId === 'listening' || block.skillId === 'speaking';
  const blockPassed = store.passed(base);
  const lastMedia = position >= 0 && isMedia && !nextBlock;
  const fallback = lastMedia
    ? activeRecoveryCourseStep(progress.snapshot(), progress.learningEntry?.(), true, block.topicId) : null;
  const courseResult = position >= 0 && !nextBlock && (blockPassed || lastMedia)
    ? activeRecoveryCourseStep(progress.snapshot(), progress.learningEntry?.()) : null;
  const final = courseResult?.kind === 'course-final' && (lastMedia || courseResult.topicId === block.topicId) ? courseResult :
    lastMedia ? textCourseFinal(courseResult, fallback, block.topicId) : null;
  const skipBlock = isMedia ? nextBlock ?? recoveryPractice.blocks.get(fallback?.blockId) : null;
  // A text fallback can cross a lesson boundary. Use the same entry point as the course plan.
  const skipStep = fallback && prepareCourseStep(fallback, fallback.action === 'course');
  const speakingPending = courseRoute?.unavailableSpeaking && !store.passed(courseRoute.unavailableSpeaking);
  const glossary = recoveryGlossary.forBlock(base.id);
  const textAlternative = recoveryTextAlternative(block.topicId, block.skillId);
  const deck = recoveryVariants.byBase.get(base.id);
  const nextPractice = deck && nextRecoveryPracticeVariant(recoveryVariants, base, lastAttempt);
  return {
    profileId, attemptContext: context, attemptRevision: store.revision(block.id, block.version),
    block: { ...publicRecoveryPractice(block), ...(glossary.length ? { glossary } : {}) },
    feedback: practiceFeedback(block, latest, previousCorrect),
    ...(voiceDelayed && { voiceDelayed }),
    ...(receipt?.sensei && { sensei: receipt.sensei }),
    reviews: store.reviews(block.id, block.version),
    ...(repair?.block && !repair.repaired && repair.block !== block ? { repairPractice: { id: repair.block.id, title: repair.block.title } } : {}),
    ...(deck || variant?.repair ? { variants: {
      ...(variant ? { seed: variant.seed, baseId: base.id, basePassed: store.passed(base) } : {}),
      ...(nextPractice && nextPractice !== block ? { nextId: nextPractice.id } : {}),
      exhausted: Boolean(deck && !nextPractice && lastAttempt(base)),
    } } : {}),
    ...(textAlternative ? { textAlternative } : {}),
    ...(recheck ? { recheck } : {}),
    ...(delayedCheck ? { delayedCheck: { topicId: delayed.topicId,
      requiredSkills: delayed.requiredBlocks.map(({ skillId }) => skillId), ...delayedCheck } } : {}),
    ...(position >= 0 ? { route: { position: position + 1, total: steps.length,
      ...(nextBlock ? { next: { id: nextBlock.id, title: nextBlock.title,
        ...(connected?.practice && { step: connected }) } } : {}),
      ...(position === courseRoute.written.length - 1 ? { lastWritten: true } : {}),
      ...(final && { final }),
      ...(skipBlock ? { skip: { id: skipBlock.id, title: skipBlock.title,
        ...(skipStep?.preparation && { step: skipStep }) } } : {}),
      ...(speakingPending ? { speakingPending: true } : {}) } } : {}),
    ...(block.exercise.spoken ? { voice: voiceAvailability } : {}),
  };
}

function activityPeriod(request) {
  const { searchParams } = new URL(request.url, 'http://localhost');
  const period = studyActivityPeriod(searchParams.get('timeZone') ?? 'UTC');
  if (!period) throw new RequestError(400, 'Не удалось определить часовой пояс.');
  return period;
}

async function localStudyActivity(request) {
  const period = activityPeriod(request);
  return period.summarize(await progress.studyActivity(period));
}

function workloadLessonPaceItems(level) {
  const items = new Map();
  const related = new Set(level.topics.map(topic => topic.lessonId));
  for (const lesson of course.lessons) {
    if (!related.has(lesson.id)) continue;
    for (const { id } of lesson.exercises) items.set('lesson:' + id, course.version);
    const route = lessonRoutes.get(lesson.id);
    if (!route) continue;
    for (const { id } of [...route.words.checks, ...route.kanji.checks, ...route.grammar.checks, route.reinforcement]) {
      items.set(`guided:${lesson.id}/${id}`, route.version);
    }
    items.set(`delayed:${lesson.id}/${route.delayed.id}`, route.version);
  }
  return items;
}

function localN5Workload(request) {
  const diagnostics = progress.recoveryProgress;
  const practice = progress.recoveryPracticeProgress;
  if (!diagnostics || !practice) throw new RequestError(501, 'Практика по темам доступна в локальном профиле.');
  const period = activityPeriod(request);
  const { searchParams } = new URL(request.url, 'http://localhost');
  const levelId = searchParams.get('level') ?? 'N5';
  const level = coverage.levels.find(item => item.id === levelId);
  if (!level || searchParams.getAll('level').length > 1) {
    throw new RequestError(400, 'Укажите один уровень от N5 до N1.');
  }
  const history = progress.studyActivity(period);
  const lessonPaceItems = workloadLessonPaceItems(level);
  const checkKinds = new Map([['recoveryCheck', 'text'], ['listeningCheck', 'listening'], ['speakingCheck', 'speaking']]);
  const practiceKinds = new Map([['skillPractice', 'text'], ['listeningPractice', 'listening'], ['speakingPractice', 'speaking']]);
  const exerciseMode = exercise => exercise.spoken ? 'speaking' : exercise.audio ? 'listening' : 'text';
  const sameProbeScreen = (current, recorded) => recorded === current || current?.publicId &&
    recorded?.publicId === current.publicId && recorded.level === current.level && recorded.topicId === current.topicId &&
    recorded.skillId === current.skillId && recorded.prompt === current.prompt && recorded.ja === current.ja;
  const events = history.events.filter(event => {
    if (event.paceKind === 'cards') return true;
    if (checkKinds.has(event.paceKind)) {
      const current = recoveryBank.questions.get(event.paceItem);
      const recorded = recoveryEditions.get(event.paceVersion)?.questions.get(event.paceItem);
      // Appended editions share the same question objects for unchanged items.
      return current?.level === level.id && sameProbeScreen(current, recorded) && checkKinds.get(event.paceKind) === exerciseMode(current);
    }
    if (practiceKinds.has(event.paceKind)) {
      const block = recoveryPractice.blocks.get(event.paceItem) ?? recoveryVariants.byId.get(event.paceItem)?.block;
      return block?.level === level.id && event.paceVersion === block.version && practiceKinds.get(event.paceKind) === exerciseMode(block.exercise);
    }
    if (event.paceKind === 'topicDelayed') {
      const check = recoveryTransfers.byExercise.get(event.paceItem);
      return Boolean(check && event.paceVersion === check.version && recoveryBank.topics.get(check.topicId)?.level === level.id);
    }
    return event.paceVersion != null && lessonPaceItems.get(event.paceKind + ':' + event.paceItem) === event.paceVersion;
  }).map(event => checkKinds.has(event.paceKind) && event.paceVersion !== recoveryBank.version
    ? { ...event, paceVersion: recoveryBank.version } : event);
  const { pace } = period.summarize({ ...history, events, delayedResults: [] });
  const transfers = new Map();
  const topicTransfers = new Map();
  for (const row of currentTransferSchedule()) {
    // The shared transfer route carries the topic ID as lessonId for thematic checks.
    const index = row.recoveryTransfer ? topicTransfers : transfers;
    index.set(row.lessonId, row);
  }
  const lessonWork = {
    course, lessonRoutes, progress: progress.snapshot(),
    guidedStates: new Map([...lessonRoutes].map(([id, route]) => [id, progress.lessonRouteProgress.get(id, route.version)])),
    transfers, topicTransfers,
  };
  const now = new Date();
  function getEvidence(skillId) {
    const head = diagnostics.getLatest(skillId);
    const { activeTopicId, ...result } = recoveryProbeHistory(diagnostics, skillId, head?.state, now);
    const { step, practice, exerciseId, startLevel } = head?.state ?? {};
    if (activeTopicId && startLevel === level.id) result.activeTopicId = activeTopicId;
    const activeRepairTopicIds = activeGrammarRecoveryTopics(head?.state);
    if (activeRepairTopicIds.length) result.activeRepairTopicIds = activeRepairTopicIds;
    if (step === 'question' && practice === false) {
      const current = recoveryBank.questions.get(exerciseId);
      const recorded = recoveryEditions.get(head.version)?.questions.get(exerciseId);
      if (current?.level === level.id && sameProbeScreen(current, recorded)) return { ...result, activeExerciseId: exerciseId };
    }
    return result;
  }
  return {
    formatVersion: 1,
    profileId: history.profileId,
    ...buildLevelWorkload({
      level, questions: recoveryBank.questions.values(), practice: recoveryPractice.byTopicSkill,
      getEvidence, now, probeEligibility: recoveryProbeEligibility, practiceForError: practiceForRecoveryError,
      getPractice: block => practice.latest(block.id, block.version, { includeVoiceReview: false }),
      getVoiceDelayed: (topicId, skillId) => voiceCheckStatus(topicId, skillId, level.id, now),
      voiceAvailable: voiceAvailability.transcription,
      dueCards: progress.listCards().summary.due,
      pace: pace.periods[30],
      lessonWork,
    }),
  };
}

async function localSkillProgress() {
  const supplements = [];
  function add(topicId, skills, questions, evidence) {
    if (!topicId) return;
    for (const { id } of questions) {
      for (const skillId of skills) {
        supplements.push({ topicId, skillId, exerciseId: id, status: evidence.get(id) ?? 'unseen' });
      }
    }
  }
  if (progress.foundationEvidence) {
    const evidence = progress.foundationEvidence(foundations.version);
    for (const unit of foundations.units) {
      if (unit.id === 'hiragana-vowels' || unit.id === 'katakana-vowels') {
        add('n5-kana-and-input', ['kana'], unit.exercises, evidence);
        add('n5-kana-and-input', ['writing'], unit.exercises.filter(question => question.kind === 'input'), evidence);
      } else if (unit.id === 'first-phrases') {
        add(coverageTopicsByLesson.get('introductions'), ['vocabulary'], unit.exercises, evidence);
      }
    }
  }
  if (progress.transferEvidence) {
    const evidence = progress.transferEvidence(transferCourse.version);
    const now = new Date();
    for (const unit of transferCourse.units) {
      if (!guidedTransfer(unit.id, now)) add(coverageTopicsByLesson.get(unit.id), ['grammar'], unit.exercises, evidence);
    }
  }
  if (progress.lessonRouteProgress) {
    for (const [lessonId, route] of lessonRoutes) {
      const evidence = progress.lessonRouteProgress.evidence(lessonId, route.version);
      const topic = coverageTopicsByLesson.get(lessonId);
      add(topic, ['vocabulary'], route.words.checks, evidence);
      add(topic, ['kanji', 'reading'], route.kanji.checks, evidence);
      add(topic, ['grammar'], route.grammar.checks, evidence);
      add(topic, ['grammar', 'writing'], [route.reinforcement, route.delayed], evidence);
    }
  }
  if (progress.recoveryProgress) {
    const outcomesBySkill = new Map([...recoverySkills.keys()].map(skillId => {
      const evidence = progress.recoveryProgress.getLatest(skillId)?.state.evidence ?? [];
      const outcomes = new Map(evidence.map(item => [item.exerciseId, item.status]));
      if (skillId === 'grammar') {
        for (const topicId of grammarRecoveryTopicIds) {
          const confirmed = grammarRecoveryConfirmedForms(topicId, evidence);
          for (const { id, probeIds } of grammarRecoveryForms(topicId)) {
            if (!confirmed.has(id)) continue;
            for (const probeId of probeIds) {
              if (outcomes.get(probeId) === 'incorrect') outcomes.set(probeId, 'resolved-incorrect');
            }
          }
        }
      }
      return [skillId, outcomes];
    }));
    for (const question of recoveryBank.questions.values()) {
      add(question.topicId, [question.skillId], [question], outcomesBySkill.get(question.skillId));
    }
  }
  return { profileId: progress.profileId?.() ?? null, ...buildSkillProgress(coverage, await progress.snapshot(), supplements) };
}

function coverageWithPractice() {
  if (!progress.recoveryPracticeProgress) return publishedCoverage;
  return {
    ...publishedCoverage,
    levels: publishedCoverage.levels.map(level => ({
      ...level,
      topics: level.topics.map(topic => ({
        ...topic,
        skills: topic.skills.map(skill => {
          const block = recoveryPractice.byTopicSkill.get(recoveryPracticeKey(topic.id, skill.id));
          return block ? { ...skill, recoveryPracticeId: block.id } : skill;
        }),
      })),
    })),
  };
}

function foundationRevealBlocked(glyphs) {
  const active = progress.recoveryProgress.getLatest('kana');
  if (!['question', 'feedback'].includes(active?.state.step)) return false;
  const question = recoveryEditions.get(active.version)?.questions.get(active.state.exerciseId);
  const glyph = foundationKanaForProbe(question);
  return Boolean(glyph && glyphs.includes(glyph));
}

function assertFoundationRevealAllowed(receipt) {
  if (receipt?.active) throw new RequestError(409, 'Сначала завершите текущую проверку для этого знака.', 'recovery_active');
}

async function localFoundations(request, revealing = false) {
  if (!progress.foundationProgress) throw new RequestError(501, 'Тренажёр каны доступен в локальном профиле.');
  const route = new URL(request.url, 'http://localhost').searchParams.get('route') === 'kana';
  const content = route ? foundationsRoute : foundations;
  const profileId = progress.profileId();
  const { version, units } = content;
  const context = attemptContext([profileId, 'foundations', version]);
  const routeState = () => foundationRouteState(content, progress.foundationState);
  const readState = () => route ? progress.readSnapshot(() => {
    const state = routeState();
    return { ...state, units: publicFoundationUnits(state.units) };
  }) : progress.foundationState(version);
  if (request.method === 'GET') {
    return { profileId, version, attemptContext: context, ...(!route ? { units: publicFoundationUnits(units) } : {}), ...readState() };
  }
  if (revealing) {
    const input = await readJson(request, 4096);
    if (!isUuid(input?.requestId) || !isCardKey(input.unitId)) throw new RequestError(400, 'Укажите раздел и идентификатор запроса.');
    if (input.profileId !== profileId || input.version !== version || input.attemptContext !== context) {
      throw new RequestError(409, 'Занятие изменилось. Откройте раздел ещё раз.', 'stale_session');
    }
    const unit = units.find(({ id }) => id === input.unitId);
    if (!unit) throw new RequestError(404, 'Раздел недоступен.');
    const glyphs = foundationUnitKana(unit);
    const available = () => !route || Boolean(routeState().units.find(({ id }) => id === unit.id)?.examples);
    const receipt = glyphs && progress.revealFoundationUnit(input, glyphs, available, foundationRevealBlocked);
    assertFoundationRevealAllowed(receipt);
    if (!receipt) throw new RequestError(409, 'Примеры пока недоступны. Обновите тренажёр.', 'practice_changed');
    return { profileId, version, unitId: unit.id, requestId: input.requestId, ...receipt, intro: unit.intro, examples: unit.examples };
  }
  const { input, question } = await readSupplementalAttempt(request, profileId, content);
  const result = gradeSupplemental(question, input.answer);
  if (input.attemptContext !== context || !Number.isSafeInteger(input.attemptRevision) || input.attemptRevision < 0) {
    throw new RequestError(409, 'Занятие изменилось. Откройте раздел ещё раз.', 'stale_session');
  }
  const glyphs = foundationResultKana(question.exercise);
  const saved = progress.recordFoundationAttempt({
    profileId, attemptRevision: input.attemptRevision,
    requestId: input.requestId, exerciseId: input.exerciseId, contentVersion: question.source.version,
    answer: input.answer, correct: result.correct,
  }, undefined, route ? content.requirements.get(input.exerciseId) : null,
  glyphs ? { glyphs, version, blocked: foundationRevealBlocked } : null);
  assertFoundationRevealAllowed(saved);
  if (!saved) {
    throw new RequestError(409, 'Ответ уже изменился. Обновите тренажёр.', 'practice_changed');
  }
  const state = readState();
  return { profileId, result, solvedIds: state.solvedIds, attemptRevision: state.attemptRevisions[input.exerciseId],
    ...(route ? { route: state } : {}) };
}

function guidedTransfer(lessonId, now) {
  const guided = lessonRoutes.get(lessonId);
  if (!guided) return null;
  const state = progress.lessonRouteProgress.get(lessonId, guided.version);
  const scheduled = routeTransferStatus(guided, state, now);
  return scheduled && { ...scheduled, lessonRoute: true, ...(state.delayed ? { result: state.delayed } : {}) };
}

function currentTransferSchedule(now = new Date()) {
  const legacy = progress.transferStatus(transferCourse.version, transferMapping, now);
  const rows = new Map(legacy.map(item => [
    item.lessonId, { ...item, title: transferUnitByLesson.get(item.lessonId).title },
  ]));
  for (const lessonId of lessonRoutes.keys()) {
    const replacement = guidedTransfer(lessonId, now);
    if (replacement) rows.set(lessonId, replacement);
  }
  const conversation = progress.senseiConversationProgress?.transferSchedule(now) ?? [];
  const repair = progress.senseiRepairProgress?.schedule(senseiRepairIds, now) ?? [];
  const recoveryChecks = [...recoveryTransfers.byExercise.values()];
  const recoveryRows = progress.recoveryTransferProgress?.schedule(recoveryChecks, now) ?? [];
  const recovery = recoveryRows.flatMap((schedule, index) => {
    if (schedule.status === 'locked') return [];
    const check = recoveryChecks[index];
    return [{ ...schedule, lessonId: check.topicId, exerciseId: check.exercise.id, title: check.title, recoveryTransfer: true }];
  });
  return [...rows.values(), ...conversation.map(({ itemId, sessionId, status, dueAt }) => {
    const id = itemId + '-' + sessionId;
    return { lessonId: id, exerciseId: id, title: senseiTransferById.get(itemId).title,
      status, dueAt, senseiTransfer: itemId };
  }), ...repair.map(({ originalExerciseId, exerciseId, status, dueAt }) => ({ lessonId: exerciseId, exerciseId,
    title: senseiRepairUnit(originalExerciseId).title, status, dueAt, senseiRepair: originalExerciseId })), ...recovery];
}

function solvedTransfers(rows) {
  return rows.filter(item => item.status === 'complete').map(item => item.exerciseId);
}

function publicTransferUnit(item) {
  if (item.lessonRoute) return { id: item.lessonId, title: item.title, lessonRoute: true, exercises: [] };
  if (item.recoveryTransfer) {
    const check = recoveryTransfers.byExercise.get(item.exerciseId);
    const review = progress.recoveryTransferProgress.latestReview(check);
    return { ...publicRecoveryTransfer(check), ...(review ? { review } : {}) };
  }
  if (item.senseiRepair) {
    const { intro, prompt, ja } = senseiRepairUnit(item.senseiRepair);
    return { id: item.lessonId, title: item.title, intro, examples: [],
      exercises: [{ id: item.exerciseId, kind: 'input', prompt, ja }] };
  }
  if (!item.senseiTransfer) return transferUnitByLesson.get(item.lessonId);
  const { intro, prompt } = senseiTransferById.get(item.senseiTransfer);
  return { id: item.lessonId, title: item.title, intro, examples: [],
    exercises: [{ id: item.exerciseId, kind: 'input', prompt, ja: '' }] };
}

function transferRevision(exerciseId) {
  if (exerciseId.startsWith('sensei-transfer-')) {
    return progress.senseiConversationProgress.transferRevision(exerciseId.slice(-36), exerciseId.slice(0, -37));
  }
  if (exerciseId.startsWith(senseiRepairPrefix)) return progress.senseiRepairProgress.revision(exerciseId);
  const check = recoveryTransfers.byExercise.get(exerciseId);
  return check ? progress.recoveryTransferProgress.revision(check) : progress.transferRevision(transferCourse.version, exerciseId);
}

function submitSenseiTransfer({ exerciseId, requestId, answer, attemptRevision }, profileId, now) {
  const store = progress.senseiConversationProgress;
  const sessionId = exerciseId.slice(-36);
  const itemId = exerciseId.slice(0, -37);
  if (!store || !senseiTransferById.has(itemId) || !isUuid(sessionId) || exerciseId !== itemId + '-' + sessionId) {
    throw new RequestError(404, 'Задание недоступно.');
  }
  const submission = { sessionId, itemId, requestId, answer, attemptRevision };
  if (!store.canSubmitTransfer(submission, now)) throw new RequestError(409, 'Проверка Sensei пока недоступна или уже пройдена.');
  const result = gradeSenseiConversationTransfer(itemId, answer);
  if (!result) throw new RequestError(400, 'Не удалось проверить эту формулировку. Попробуйте выразить тот же смысл по-японски иначе.');
  if (!store.submitTransfer({ ...submission, correct: result.correct }, now)) {
    throw new RequestError(409, 'Проверка Sensei уже изменилась или этот запрос сохранён с другим ответом.');
  }
  const solvedIds = solvedTransfers(currentTransferSchedule(now));
  if (result.correct && !solvedIds.includes(exerciseId)) solvedIds.push(exerciseId);
  return { profileId, result, solvedIds };
}

function submitSenseiRepairTransfer({ exerciseId, requestId, answer, attemptRevision }, profileId, now) {
  const originalExerciseId = exerciseId.slice(senseiRepairPrefix.length, -37);
  const store = progress.senseiRepairProgress;
  if (!store || !senseiRepairIds.includes(originalExerciseId) || !isUuid(exerciseId.slice(-36))) {
    throw new RequestError(404, 'Задание недоступно.');
  }
  const result = gradeSenseiRepair(originalExerciseId, answer);
  if (!result) throw new RequestError(400, 'Проверьте, что ответ заполнен полностью.');
  if (!store.submit({ originalExerciseId, exerciseId, requestId, answer, attemptRevision, correct: result.correct }, now)) {
    throw new RequestError(409, 'Отложенная проверка ещё недоступна или уже изменилась.');
  }
  const solvedIds = solvedTransfers(currentTransferSchedule(now));
  if (result.correct && !solvedIds.includes(exerciseId)) solvedIds.push(exerciseId);
  return { profileId, result: result.correct ? result : {
    correct: false, explanation: 'Ответ пока не подошёл. Сверьте его с условиями новой ситуации.',
  }, solvedIds };
}

function submitRecoveryTransfer(check, { requestId, answer, checkVersion, activeAnswerMs, attemptRevision }, profileId, now) {
  if (checkVersion !== check.version) throw new RequestError(409, 'Проверка обновилась. Откройте её ещё раз.');
  if (activeAnswerMs !== undefined && !isActiveAnswerMs(activeAnswerMs)) {
    throw new RequestError(400, 'Не удалось сохранить время ответа.');
  }
  const graded = gradeRecoveryPractice(check.exercise, answer);
  if (graded === null) throw new RequestError(400, 'Введите реплику на японском.');
  const status = graded === 'correct' ? 'independent' : 'review';
  const receipt = progress.recoveryTransferProgress.record(check, { requestId, answer, status, activeAnswerMs, attemptRevision }, now);
  if (!receipt) throw new RequestError(409, 'Отложенная проверка ещё недоступна или уже изменилась.');
  const result = status === 'independent'
    ? { correct: true, status, explanation: check.exercise.explanation, source: check.source }
    : { correct: false, status };
  return { profileId, result, solvedIds: solvedTransfers(currentTransferSchedule(now)) };
}

async function localTransfers(request) {
  if (!progress.transferStatus) throw new RequestError(501, 'Отложенные проверки доступны в локальном профиле.');
  const profileId = progress.profileId();
  const { version } = transferCourse;
  const context = attemptContext([profileId, 'transfers', version]);
  if (request.method === 'GET') {
    return progress.readSnapshot(() => {
      const now = new Date();
      const rows = currentTransferSchedule(now);
      const voiceChecks = availableVoiceChecks(now);
      const units = rows.filter(item => item.status === 'due').map(publicTransferUnit);
      const attemptRevisions = Object.fromEntries(units.flatMap(unit =>
        unit.exercises.map(({ id }) => [id, transferRevision(id)])));
      return { profileId, version, attemptContext: context, attemptRevisions, solvedIds: solvedTransfers(rows), schedule: rows, units,
        ...(voiceChecks && { voiceChecks }) };
    });
  }
  const input = await readSupplementalInput(request, profileId, version);
  if (input.attemptContext !== context || profileId !== progress.profileId()) {
    throw new RequestError(409, 'Профиль или проверка изменились. Обновите задание.', 'stale_session');
  }
  if (!Number.isSafeInteger(input.attemptRevision) || input.attemptRevision < 0) {
    throw new RequestError(409, 'Обновите отложенную проверку перед ответом.', 'stale_session');
  }
  const receipt = recordDelayedAnswer(input, profileId, version, new Date());
  return { ...receipt, attemptRevision: transferRevision(input.exerciseId) };
}

function recordDelayedAnswer(input, profileId, version, now) {
  if (input.exerciseId.startsWith('sensei-transfer-')) return submitSenseiTransfer(input, profileId, now);
  if (input.exerciseId.startsWith(senseiRepairPrefix)) return submitSenseiRepairTransfer(input, profileId, now);
  const recoveryCheck = recoveryTransfers.byExercise.get(input.exerciseId);
  if (recoveryCheck) return submitRecoveryTransfer(recoveryCheck, input, profileId, now);
  const question = transferCourse.questions.get(input.exerciseId);
  if (!question) throw new RequestError(404, 'Задание недоступно.');
  const lessonId = question.source.chapterId;
  const item = { lessonId, exerciseId: input.exerciseId };
  const [check] = progress.transferStatus(version, [item], now);
  if (check.status === 'locked' || check.status === 'waiting') {
    throw new RequestError(409, 'Отложенная проверка ещё недоступна.');
  }
  const result = gradeSupplemental(question, input.answer);
  if (!progress.recordTransferAttempt({
    ...item, attemptRevision: input.attemptRevision, requestId: input.requestId, contentVersion: version, answer: input.answer, correct: result.correct,
  }, now, () => !guidedTransfer(lessonId, now))) {
    throw new RequestError(409, 'Проверка уже обновилась или такой запрос сохранён с другим ответом.');
  }
  return { profileId, result, solvedIds: solvedTransfers(currentTransferSchedule(now)) };
}

async function localLessonRoute(request) {
  const store = progress.lessonRouteProgress;
  if (!store) throw new RequestError(501, 'Этот маршрут доступен в локальном профиле.');
  const profileId = progress.profileId();
  const saving = request.method === 'POST';
  const query = new URL(request.url, 'http://localhost').searchParams;
  const input = saving ? await readJson(request) : null;
  const lessonId = saving ? input?.lessonId : query.get('lesson');
  const part = saving ? input?.part : (query.get('part') ?? 'main');
  const route = lessonRoutes.get(lessonId);
  if (!route) throw new RequestError(404, 'Маршрут урока недоступен.');
  if (part !== 'main' && part !== 'delayed') throw new RequestError(400, 'Неизвестный раздел урока.');
  const now = new Date();
  let format;
  const context = attemptContext(profileId);
  if (saving) {
    if (input.attemptContext !== context || profileId !== progress.profileId()) {
      throw new RequestError(409, 'Профиль или занятие изменились. Откройте текущий шаг.', 'stale_session');
    }
    if (input.profileId !== profileId) throw new RequestError(409, 'Открыт другой локальный профиль.');
    if (input.version !== route.version) throw new RequestError(409, 'Урок обновился. Откройте его ещё раз.');
    const { requestId, revision, step, action, answer, value, activeAnswerMs, draft } = input;
    if (action === 'answer') validateDraftReceipt(draft);
    if (!isUuid(requestId) || !isCardRevision(revision) || !isCardKey(step) ||
        !['advance', 'answer', 'hint', 'preference'].includes(action)) {
      throw new RequestError(400, 'Проверьте действие в уроке.');
    }
    if (action === 'answer' && (!isCardText(answer, 240) || !answer.trim() ||
        ((step === 'reinforcement' || step === 'delayed') && !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(answer)))) {
      throw new RequestError(400, 'Введите ответ на вопрос урока.');
    }
    if (activeAnswerMs !== undefined && (action !== 'answer' || !isActiveAnswerMs(activeAnswerMs))) {
      throw new RequestError(400, 'Не удалось прочитать замер времени ответа.');
    }
    if (action === 'preference' && !['always', 'unfamiliar', 'on-demand'].includes(value)) {
      throw new RequestError(400, 'Выберите режим фуриганы.');
    }
    const fields = [part, step, action, action === 'answer' ? answer : value ?? null];
    if (action === 'preference') {
      if (!isCardRevision(input.stateRevision)) {
        throw new RequestError(409, 'Настройка фуриганы или шаг изменились. Откройте текущий шаг.', 'stale_furigana');
      }
      fields.push(input.stateRevision);
    }
    const signature = JSON.stringify(fields);
    const event = { requestId, expectedRevision: revision, signature, activeAnswerMs,
      ...(action === 'answer' ? { draftAnswer: { answer, draft, part } } : {}) };
    const update = store.record(lessonId, route.version, event, (saved, recordedAt) => {
      if (action !== 'preference') return applyLessonRouteAction(route, saved, input, recordedAt);
      const current = saved ?? initialLessonRoute();
      if (lessonRouteStep(route, current, part, recordedAt) !== step) return null;
      if (!store.setFuriganaMode(value, { profileId, stateRevision: input.stateRevision })) return null;
      return { state: current };
    }, now);
    if (!update) throw (action === 'preference'
      ? new RequestError(409, 'Настройка фуриганы или шаг изменились. Откройте текущий шаг.', 'stale_furigana')
      : new RequestError(409, 'Шаг уже обновился. Откройте текущий шаг.'));
    format = update.format;
  }
  // A retry can arrive after another device has already moved on.
  return progress.readSnapshot(() => {
    const state = store.get(lessonId, route.version);
    const view = showSavedAnswerAssessment(lessonRouteView(route, lessonsById.get(lessonId), state, part, now));
    if (view.step === 'complete' || view.step === 'delayed-complete') {
      view.progress.reviews = store.reviews(lessonId, route.version).filter(review => review.part === part);
    }
    return {
      profileId, lessonId, version: route.version, part, mode: store.furiganaMode(), ...view,
      attemptContext: context, stateRevision: progress.stateRevision(),
      ...(format && view.revision === input.revision ? { format } : {}),
      ...(saving ? { state: progress.snapshot() } : {}),
    };
  });
}

const knowledgeSourceId = /^source-[0-9a-f]{64}$/u;
const annotationId = /^note-[0-9a-f]{64}$/u;
const exerciseIdPattern = /^exercise-[0-9a-f]{64}$/u;
const fragmentDigest = /^[0-9a-f]{64}$/u;
const offlineDocumentVersion = /^(?<original>[0-9a-f]{64})(?:\.(?<adaptation>[0-9a-f]{64}))?(?:\.(?<readings>r[0-9a-f]{64}))?(?:\.(?<grammar>g[0-9a-f]{64}))?(?:\.(?<translation>t[0-9a-f]{64}))?$/u;
const positiveRevision = value => /^[1-9]\d*$/u.test(value ?? '') && isCardRevision(Number(value));

async function openLocalKnowledge() {
  if (hosted) throw new RequestError(501, 'Библиотека доступна в локальном профиле.');
  const database = join(dataDir, 'knowledge.sqlite');
  try {
    await access(database);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  return openKnowledgeStore(database, { bundledPractice: libraryReadingPractice });
}

function libraryGrammarChecks(fragments) {
  const skillId = 'grammar';
  const topics = new Map(fragments.flatMap(({ grammar = [] }) => grammar.map(({ topic }) => [topic.id, topic])));
  const store = progress.recoveryProgress;
  if (!topics.size || !store) return null;
  const head = store.getLatest(skillId);
  const history = recoveryProbeHistory(store, skillId, head?.state);
  const { evidence, reviewedIds } = history;
  const activeQuestion = ['question', 'feedback'].includes(head?.state.step)
    ? recoveryEditions.get(head.version)?.questions.get(head.state.exerciseId) : null;
  const byTopic = recentTopicProbes(evidence.filter(({ exerciseId, topicId, level, practice }) => {
    const question = recoveryBank.questions.get(exerciseId);
    return practice === false && question?.skillId === skillId && question.topicId === topicId &&
      question.level === level && topics.get(topicId)?.level === level;
  }));
  const remainingByTopic = new Map();
  for (const { id, topicId, level, skillId: questionSkill } of recoveryBank.questions.values()) {
    if (questionSkill !== skillId || topics.get(topicId)?.level !== level) continue;
    const remaining = remainingByTopic.get(topicId) ?? 0;
    remainingByTopic.set(topicId, remaining + Number(!reviewedIds.has(id)));
  }
  const checks = new Map();
  for (const [topicId, { level }] of topics) {
    const forms = grammarRecoveryForms(topicId);
    const remaining = forms.length
      ? recoveryTargetPreview(topics.get(topicId), skillId, history).remaining
      : remainingByTopic.get(topicId) ?? 0;
    const probes = byTopic.get(topicId);
    const confirmed = forms.length
      ? grammarRecoveryConfirmedForms(topicId, evidence).size === forms.length
      : confirmsTopic(probes);
    let status = 'unchecked';
    if (!remainingByTopic.has(topicId)) status = 'uncovered';
    else if (confirmed) status = 'confirmed';
    else if (probes?.at(-1) === 'incorrect') status = 'needs-review';
    else if (probes?.length) status = 'partial';
    const resume = activeQuestion?.skillId === skillId && activeQuestion.topicId === topicId && activeQuestion.level === level;
    const base = recoveryPractice.byTopicSkill.get(recoveryPracticeKey(topicId, skillId));
    const repair = forms.length && currentRecoveryRepair(base);
    const practice = repair?.active ? null : repair?.block ?? base;
    if (repair?.block && !repair.repaired) status = 'needs-review';
    checks.set(topicId, { topicId, status, remaining, ...(resume ? { resume } : {}),
      ...(practice ? { practiceId: practice.id } : {}) });
  }
  return fragments.map(fragment => fragment.grammar?.length ? { ...fragment,
    grammarChecks: [...new Set(fragment.grammar.map(({ topic }) => topic.id))].map(id => checks.get(id)) } : fragment);
}

async function localLibrary(request) {
  const { searchParams } = new URL(request.url, 'http://localhost');
  const sourceId = searchParams.get('sourceId');
  const q = searchParams.get('q') ?? '';
  if ((sourceId !== null && !knowledgeSourceId.test(sourceId)) ||
      !isCardText(q, 200) || (sourceId === null && q.trim())) {
    throw new RequestError(400, 'Проверьте источник и поисковый запрос.');
  }
  const fragmentSha256 = searchParams.get('anchorSha256');
  const anchorPosition = searchParams.get('anchorPosition');
  const reviewRevision = searchParams.get('reviewRevision');
  let anchor;
  if ([fragmentSha256, anchorPosition, reviewRevision].some(value => value !== null)) {
    if (!sourceId || !fragmentDigest.test(fragmentSha256 ?? '') || !anchorPosition || anchorPosition.length > 512 ||
        !positiveRevision(reviewRevision)) throw new RequestError(400, 'Проверьте точную ссылку на фрагмент.');
    let position;
    try {
      position = JSON.parse(anchorPosition);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      throw new RequestError(400, 'Проверьте позицию фрагмента.');
    }
    if (!position || typeof position !== 'object' || Array.isArray(position)) {
      throw new RequestError(400, 'Проверьте позицию фрагмента.');
    }
    anchor = { fragmentSha256, position, reviewRevision: Number(reviewRevision) };
  }
  const pagination = listPage(searchParams, 30);
  const unavailable = () => new RequestError(404, 'Источник сейчас недоступен для чтения.');
  const store = await openLocalKnowledge();
  if (!store) {
    if (sourceId !== null) throw unavailable();
    return { sources: [], hasMore: false };
  }

  try {
    if (sourceId === null) return store.librarySources(pagination);
    const result = store.libraryPage(sourceId, { ...pagination, q, anchor, includePractice: true });
    if (!result) throw unavailable();
    const profileId = progress.profileId();
    const fragments = libraryGrammar.annotate(result.source, result.fragments).map(fragment => {
      if (!fragment.audio) return fragment;
      const { revision, sha256 } = fragment.audio;
      const audioParams = new URLSearchParams({ sourceId, reviewRevision: result.reviewRevision,
        position: JSON.stringify(fragment.position), fragmentSha256: fragment.sha256, revision, sha256, profileId });
      return { ...fragment, audio: { ...fragment.audio, url: '/api/library/audio?' + audioParams } };
    });
    return { ...result, profileId, fragments: libraryGrammarChecks(fragments) ?? fragments };
  } finally {
    store.close();
  }
}

function audioRange(header, length) {
  const match = /^bytes=(\d{0,16})-(\d{0,16})$/u.exec(header);
  if (!match || (!match[1] && !match[2])) return null;
  const [, from, to] = match;
  const start = from ? Number(from) : Math.max(0, length - Number(to));
  const end = from && to ? Math.min(Number(to), length - 1) : length - 1;
  return Number.isSafeInteger(start) && Number.isSafeInteger(end) && start <= end ? { start, end } : null;
}

async function localLibraryAudio(request, response) {
  const { searchParams } = new URL(request.url, 'http://localhost');
  const profileId = progress.profileId?.();
  if (!profileId) throw new RequestError(501, 'Запись доступна в локальном профиле.');
  if (searchParams.get('profileId') !== profileId) throw new RequestError(409, 'Открыт другой локальный профиль.');
  const sourceId = searchParams.get('sourceId');
  const fragmentSha256 = searchParams.get('fragmentSha256');
  const reviewRevision = searchParams.get('reviewRevision');
  const revision = searchParams.get('revision');
  const sha256 = searchParams.get('sha256');
  const positionJson = searchParams.get('position');
  if (!knowledgeSourceId.test(sourceId ?? '') || !fragmentDigest.test(fragmentSha256 ?? '') ||
      !fragmentDigest.test(sha256 ?? '') || !positiveRevision(reviewRevision) || !positiveRevision(revision) ||
      !positionJson || positionJson.length > 512) throw new RequestError(400, 'Проверьте точную ссылку на запись.');
  let position;
  try {
    position = JSON.parse(positionJson);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    throw new RequestError(400, 'Проверьте позицию записи.');
  }
  const store = await openLocalKnowledge();
  try {
    const bytes = store?.readLibraryAudio({ sourceId, position, fragmentSha256, reviewRevision: Number(reviewRevision),
      revision: Number(revision), sha256 });
    if (!bytes) throw new RequestError(404, 'Запись изменилась или больше недоступна.');
    const headers = { 'Content-Type': 'audio/wav', 'X-Content-Type-Options': 'nosniff', 'Accept-Ranges': 'bytes' };
    if (request.headers.range === undefined) {
      response.writeHead(200, { ...headers, 'Content-Length': bytes.length });
      response.end(request.method === 'HEAD' ? undefined : bytes);
      return;
    }
    const range = audioRange(request.headers.range, bytes.length);
    if (!range) {
      response.writeHead(416, { ...headers, 'Content-Range': 'bytes */' + bytes.length });
      response.end();
      return;
    }
    const { start, end } = range;
    response.writeHead(206, { ...headers, 'Content-Length': end - start + 1,
      'Content-Range': `bytes ${start}-${end}/${bytes.length}` });
    response.end(request.method === 'HEAD' ? undefined : bytes.subarray(start, end + 1));
  } finally {
    store?.close();
  }
}

async function localLibraryGrammar(request) {
  const { searchParams } = new URL(request.url, 'http://localhost');
  const q = searchParams.get('q') ?? '';
  const level = searchParams.get('level');
  if (!isCardText(q, 200) || (level !== null && !coverageTopicsByLevel.has(level))) {
    throw new RequestError(400, 'Проверьте поисковый запрос и уровень программы.');
  }
  const pagination = listPage(searchParams, 12);
  const store = await openLocalKnowledge();
  try {
    const references = libraryGrammar.search(q, level);
    const { items, hasMore } = store?.resolveLibraryAnchors(references, pagination) ?? { items: [], hasMore: false };
    return { profileId: progress.profileId(), hasMore, items: items.map(({ reference: { note }, source, anchor }) => {
      const block = progress.recoveryPracticeProgress && recoveryPractice.byTopicSkill.get(recoveryPracticeKey(note.topic.id, 'grammar'));
      return { ...note, source, anchor, ...(block ? { practice: { id: block.id, title: block.title } } : {}) };
    }) };
  } finally {
    store?.close();
  }
}

async function localLibrarySearch(request) {
  const { searchParams } = new URL(request.url, 'http://localhost');
  const q = searchParams.get('q');
  const kind = searchParams.get('kind') ?? 'all';
  if (!isCardText(q, 200) || !q.trim() || (kind !== 'all' && !librarySearchKinds.includes(kind))) {
    throw new RequestError(400, 'Введите запрос до 200 знаков и выберите, где искать.');
  }
  const pagination = listPage(searchParams, kind === 'all' ? 3 : 20);
  const store = await openLocalKnowledge();
  try {
    const categories = kind === 'all' ? librarySearchKinds : [kind];
    const results = store?.librarySearch({ q, kind, ...pagination }) ??
      Object.fromEntries(categories.map(category => [category, { items: [], hasMore: false }]));
    return { profileId: progress.profileId(), results };
  } finally {
    store?.close();
  }
}

async function localLibraryQuestion(request) {
  const body = await readJson(request);
  const profileId = progress.profileId?.();
  if (!profileId) throw new RequestError(501, 'Вопросы по выделению доступны в локальном профиле.');
  if (body?.profileId !== profileId) throw new RequestError(409, 'Открыт другой локальный профиль.');
  const { sourceId, anchor, start, end, question } = body;
  if (typeof sourceId !== 'string' || !knowledgeSourceId.test(sourceId) ||
      typeof anchor?.fragmentSha256 !== 'string' || !fragmentDigest.test(anchor.fragmentSha256) ||
      !anchor.position || typeof anchor.position !== 'object' || Array.isArray(anchor.position) ||
      !isCardRevision(anchor.reviewRevision) || !anchor.reviewRevision ||
      !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start || end - start > 2000 ||
      !isCardText(question, 200) || !question.trim()) {
    throw new RequestError(400, 'Проверьте выделение и вопрос до 200 знаков.');
  }
  const store = await openLocalKnowledge();
  try {
    const { fragmentSha256, reviewRevision, position } = anchor;
    const page = store?.libraryPage(sourceId, { anchor: { fragmentSha256, reviewRevision, position } });
    if (!page) throw new RequestError(404, 'Исходный фрагмент изменился или больше недоступен.');
    const [fragment] = libraryGrammar.annotate(page.source, page.fragments);
    const answer = answerLibraryQuestion(fragment, { start, end, question }, query =>
      [...courseGlossary(query, 8), ...recoveryGlossary.lookup(query, 8)]);
    if (!answer) throw new RequestError(400, 'Выделите японский текст внутри исходного фрагмента.');
    return { profileId, ...answer, source: { id: page.source.id, displayName: page.source.displayName,
      position: fragment.position, fragmentSha256: fragment.sha256, offset: page.anchorOffset, reviewRevision: page.reviewRevision } };
  } finally {
    store?.close();
  }
}

async function localLibraryOffline(request, response) {
  const { searchParams } = new URL(request.url, 'http://localhost');
  const sourceId = searchParams.get('sourceId');
  const version = searchParams.get('version');
  const adaptations = searchParams.get('adaptations');
  const readings = searchParams.get('readings');
  const grammar = searchParams.get('grammar');
  const translations = searchParams.get('translations');
  const match = version === null ? null : offlineDocumentVersion.exec(version);
  const saved = match && match[0] === version ? match.groups : null;
  if (!knowledgeSourceId.test(sourceId ?? '') || (adaptations !== null && adaptations !== '1') ||
      (readings !== null && readings !== '1') || (grammar !== null && grammar !== '1') ||
      (translations !== null && translations !== '1') || (version !== null && !saved)) {
    throw new RequestError(400, 'Проверьте источник и версию сохранённого документа.');
  }

  const profileId = progress.profileId?.();
  if (profileId) response.setHeader('X-Nihongo-Profile-Id', profileId);
  const store = await openLocalKnowledge();
  try {
    const includeGrammar = saved ? Boolean(saved.grammar) : grammar === '1';
    const base = store?.libraryOfflineSnapshot(sourceId, {
      includeFragments: version === null || includeGrammar,
      includeAdaptations: saved ? Boolean(saved.adaptation) : adaptations === '1',
      includeReadings: saved ? Boolean(saved.readings) : readings === '1',
      includeTranslations: saved ? Boolean(saved.translation) : translations === '1',
    });
    if (!base) throw new RequestError(404, 'Источник сейчас недоступен для чтения.');
    const snapshot = includeGrammar ? libraryGrammar.offline(base) : base;
    const now = new Date().toISOString();
    if (version === null) return { formatVersion: 1, profileId, savedAt: now, ...snapshot };
    if (version !== snapshot.version) {
      const current = offlineDocumentVersion.exec(snapshot.version).groups;
      const overlays = ['adaptation', 'readings', 'grammar', 'translation'];
      if (current.original === saved.original && overlays.some(field => saved[field])) {
        const retained = [current.original, ...overlays
          .map(field => current[field] === saved[field] && current[field]).filter(Boolean)].join('.');
        return { profileId, sourceId, version: retained, replacedVersion: version, checkedAt: now };
      }
      throw new RequestError(409, 'Сохранённая копия устарела. Скачайте материал заново.');
    }
    return { profileId, sourceId, version, checkedAt: now };
  } finally {
    store?.close();
  }
}

async function localReadingPreferences(request) {
  const store = progress.lessonRouteProgress;
  if (!store) throw new RequestError(501, 'Настройки чтения доступны в локальном профиле.');
  if (request.method === 'PUT') {
    const body = await readJson(request, 2048);
    if (!['always', 'unfamiliar', 'on-demand'].includes(body?.mode)) throw new RequestError(400, 'Выберите режим фуриганы.');
    const profileId = progress.profileId();
    if (body.profileId !== profileId || body.attemptContext !== attemptContext(profileId)) {
      throw new RequestError(409, 'Профиль или настройка фуриганы изменились. Откройте материал заново.', 'stale_session');
    }
    if (!isCardRevision(body.stateRevision) || !store.setFuriganaMode(body.mode, { profileId, stateRevision: body.stateRevision })) {
      throw new RequestError(409, 'Настройка фуриганы уже изменилась. Проверьте текущий режим.', 'stale_furigana');
    }
  }
  return progress.readSnapshot(() => {
    const knownWords = new Map();
    for (const { lessonId, version, words } of lessonRoutes.values()) {
      const remembered = new Set(store.get(lessonId, version)?.knownWords);
      for (const { id, term: text, reading } of words.cards) {
        if (remembered.has(id)) knownWords.set(JSON.stringify([text, reading]), { text, reading });
      }
    }
    const profileId = progress.profileId();
    return { profileId, attemptContext: attemptContext(profileId), stateRevision: progress.stateRevision(),
      mode: store.furiganaMode(), knownWords: [...knownWords.values()] };
  });
}

const libraryExercisesContext = profileId => attemptContext([profileId, 'library-exercises']);
const libraryVoiceDraftVersion = (context, exerciseId, version, attemptRevision) =>
  createHash('sha256').update(JSON.stringify(['library-voice', context, exerciseId, version, attemptRevision])).digest('hex');

async function localLibraryExercises(request) {
  const unavailable = () => new RequestError(404, 'Источник или задание сейчас недоступны.');
  if (request.method === 'GET') {
    const { searchParams } = new URL(request.url, 'http://localhost');
    const sourceId = searchParams.get('sourceId');
    const exerciseId = searchParams.get('exerciseId') ?? undefined;
    const version = searchParams.get('version') ?? undefined;
    const after = searchParams.get('after') ?? undefined;
    const attempt = searchParams.get('attempt') ?? undefined;
    if (!knowledgeSourceId.test(sourceId ?? '') || (exerciseId !== undefined && !exerciseIdPattern.test(exerciseId)) ||
        (version !== undefined && (!exerciseId || !fragmentDigest.test(version))) ||
        [after, attempt].some(value => value !== undefined && (!exerciseId || !version || !isUuid(value)))) {
      throw new RequestError(400, 'Проверьте источник, задание и его версию.');
    }
    const pagination = listPage(searchParams, 30);
    const store = await openLocalKnowledge();
    try {
      const result = store?.practiceExercises(sourceId, { ...pagination, exerciseId, version, after, attempt,
        includeAttemptRevision: true });
      if (!result) throw unavailable();
      const voice = voiceAvailability.transcription && attempt === undefined && result.exercises.some(item => item.kind === 'input');
      const profileId = progress.profileId();
      return { profileId, attemptContext: libraryExercisesContext(profileId),
        ...result, ...(voice ? { voice: voiceAvailability } : {}) };
    } finally {
      store?.close();
    }
  }

  const body = await readJson(request, 8 * 1024);
  const { profileId, exerciseId, version, requestId, answer, after, voiceDraftId, attemptRevision } = body ?? {};
  if (!isCardText(profileId, 128) || !profileId || typeof exerciseId !== 'string' || !exerciseIdPattern.test(exerciseId) ||
      typeof version !== 'string' || !fragmentDigest.test(version) || !isUuid(requestId) ||
      !isCardText(answer, 240) || !answer.trim() || (after !== undefined && !isUuid(after)) ||
      (voiceDraftId !== undefined && !isUuid(voiceDraftId))) {
    throw new RequestError(400, 'Проверьте задание, версию и ответ.');
  }
  const store = await openLocalKnowledge();
  try {
    if (profileId !== progress.profileId()) throw new RequestError(409, 'Открыт другой локальный профиль.', 'profile_changed');
    const context = libraryExercisesContext(profileId);
    if (body.attemptContext !== context || !isCardRevision(attemptRevision)) {
      throw new RequestError(409, 'Загрузите задания библиотеки ещё раз перед ответом.', 'stale_session');
    }
    const draftVersion = voiceDraftId === undefined ? undefined : libraryVoiceDraftVersion(context, exerciseId, version, attemptRevision);
    const outcome = store?.checkPracticeExercise({ exerciseId, version, requestId, answer, after, voiceDraftId, attemptRevision, draftVersion });
    if (!outcome || outcome.status === 'unavailable') throw unavailable();
    if (outcome.status === 'conflict') {
      throw new RequestError(409, 'Задание или отправленный ответ изменились. Обновите список.', 'library_exercise_changed');
    }
    if (outcome.status !== 'ok') throw new RequestError(400, 'Проверьте формат ответа в задании.');
    return { profileId, result: outcome.result, attemptRevision: outcome.attemptRevision };
  } finally {
    store?.close();
  }
}

async function previewLibraryVoiceAnswer(request, response) {
  const profileId = progress.profileId?.();
  if (!profileId) throw new RequestError(501, 'Голосовой ответ доступен в локальном профиле.');
  const { 'x-nihongo-profile-id': openedProfile, 'x-nihongo-source-id': sourceId,
    'x-nihongo-exercise-id': exerciseId, 'x-nihongo-version': version,
    'x-nihongo-attempt-context': context, 'x-nihongo-attempt-revision': rawRevision } = request.headers;
  const attemptRevision = typeof rawRevision === 'string' && /^(?:0|[1-9]\d*)$/u.test(rawRevision) ? Number(rawRevision) : NaN;
  const requireCurrentContext = () => {
    if (openedProfile !== profileId || profileId !== progress.profileId()) {
      throw new RequestError(409, 'Открыт другой локальный профиль.', 'profile_changed');
    }
    if (context !== libraryExercisesContext(profileId) || !isCardRevision(attemptRevision)) {
      throw new RequestError(409, 'Загрузите задания библиотеки ещё раз перед записью.', 'stale_session');
    }
  };
  requireCurrentContext();
  if (typeof sourceId !== 'string' || !knowledgeSourceId.test(sourceId) ||
      typeof exerciseId !== 'string' || !exerciseIdPattern.test(exerciseId) ||
      typeof version !== 'string' || !fragmentDigest.test(version)) {
    throw new RequestError(400, 'Запись должна относиться к открытому заданию библиотеки.');
  }
  const store = await openLocalKnowledge();
  try {
    const unavailable = () => new RequestError(404, 'Источник или задание со свободным ответом сейчас недоступны.');
    const updated = () => new RequestError(409, 'Задание изменилось. Обновите список перед записью.', 'library_exercise_changed');
    const requireCurrentExercise = () => {
      const exercise = store?.practiceExercises(sourceId, { exerciseId, version, includeAttemptRevision: true })?.exercises[0];
      if (exercise?.kind !== 'input') throw unavailable();
      if (exercise.attemptRevision !== attemptRevision) throw updated();
    };
    requireCurrentContext();
    requireCurrentExercise();
    await transcribeLocalVoice(request, response, text => {
      requireCurrentContext();
      requireCurrentExercise();
      if (!isCardText(text, 240) || !text.trim()) throw new RequestError(422, 'Запишите более короткую реплику или введите ответ текстом.');
      const draftVersion = libraryVoiceDraftVersion(context, exerciseId, version, attemptRevision);
      const voiceDraftId = store.issueLibraryVoiceDraft({ sourceId, exerciseId, version, text, attemptRevision, draftVersion });
      if (!voiceDraftId) throw updated();
      return { profileId, sourceId, exerciseId, version, attemptContext: context, attemptRevision, text, voiceDraftId };
    });
  } finally {
    store?.close();
  }
}

async function localLibraryWrittenReviews(request) {
  const { searchParams } = new URL(request.url, 'http://localhost');
  const pagination = listPage(searchParams, 30);
  const store = await openLocalKnowledge();
  try {
    const result = store?.writtenReviews(pagination) ?? { answers: [], hasMore: false };
    return { profileId: progress.profileId(), ...result };
  } finally {
    store?.close();
  }
}

async function localLibraryReadingHistory(request) {
  const { searchParams } = new URL(request.url, 'http://localhost');
  const status = searchParams.get('status');
  const stage = searchParams.get('stage');
  const sourceId = searchParams.get('sourceId');
  if (status !== null && !['correct', 'incorrect', 'review'].includes(status)) {
    throw new RequestError(400, 'Выберите результат чтения.');
  }
  if (stage !== null && !['initial', 'follow-up', 'written', 'unknown'].includes(stage)) {
    throw new RequestError(400, 'Выберите вид задания.');
  }
  if (sourceId !== null && !knowledgeSourceId.test(sourceId)) throw new RequestError(400, 'Выберите материал библиотеки.');
  const pagination = listPage(searchParams, 20);
  const store = await openLocalKnowledge();
  try {
    const result = store?.readingHistory({ ...pagination, status, stage, sourceId }) ?? {
      attempts: [], summary: { correct: 0, incorrect: 0, review: 0 },
      breakdown: { stages: [], answerModes: [], materials: [], unavailable: [] }, hasMore: false,
    };
    return { profileId: progress.profileId(), ...result };
  } finally {
    store?.close();
  }
}

async function localCoverage(request) {
  const { searchParams } = new URL(request.url, 'http://localhost');
  const topics = coverageTopicsByLevel.get(searchParams.get('level'));
  if (!topics) throw new RequestError(400, 'Укажите уровень программы от N5 до N1.');
  const pagination = listPage(searchParams, 30);
  const store = await openLocalKnowledge();
  try {
    const result = store?.coverageLinks(topics, pagination) ?? { links: [], hasMore: false };
    return { profileId: progress.profileId(), ...result };
  } finally {
    store?.close();
  }
}

async function localAnnotations(request) {
  if (hosted) throw new RequestError(501, 'Библиотека доступна в локальном профиле.');
  const context = attemptContext([progress.profileId(), 'library-annotations']);
  if (request.method === 'GET') {
    const { searchParams } = new URL(request.url, 'http://localhost');
    const sourceId = searchParams.get('sourceId');
    const id = searchParams.get('id');
    const archived = searchParams.get('includeArchived');
    if ((id !== null && !annotationId.test(id)) || (sourceId !== null && !knowledgeSourceId.test(sourceId)) ||
        (id !== null && sourceId !== null) || (archived !== null && archived !== '1')) {
      throw new RequestError(400, 'Укажите источник или идентификатор записи.');
    }
    const pagination = listPage(searchParams, 30);
    const store = await openLocalKnowledge();
    try {
      if (id === null) {
        const page = store?.annotationList({ ...pagination, sourceId: sourceId ?? undefined, includeArchived: archived === '1' });
        return { attemptContext: context, ...(page ?? { annotations: [], hasMore: false }) };
      }
      const result = store?.annotation(id, pagination);
      if (!result) throw new RequestError(404, 'Запись не найдена.');
      return { attemptContext: context, ...result };
    } finally {
      store?.close();
    }
  }

  const body = await readJson(request, 16 * 1024);
  const { action, requestId, revision } = body ?? {};
  if (!isUuid(requestId) || !isCardRevision(revision) || (action !== 'save' && action !== 'archive')) {
    throw new RequestError(400, 'Проверьте действие, версию записи и идентификатор запроса.');
  }
  let payload;
  if (action === 'archive') {
    if (typeof body.id !== 'string' || !annotationId.test(body.id)) throw new RequestError(400, 'Укажите запись.');
    payload = { id: body.id, revision, requestId };
  } else {
    const { sourceId, kind, fragmentSha256, position, text } = body;
    if (typeof sourceId !== 'string' || !knowledgeSourceId.test(sourceId) ||
        typeof fragmentSha256 !== 'string' || !fragmentDigest.test(fragmentSha256) ||
        !position || typeof position !== 'object' || Array.isArray(position) ||
        (kind !== 'note' && kind !== 'bookmark') || !isCardText(text, 2000) ||
        (kind === 'note' ? !text.trim() : text !== '')) {
      throw new RequestError(400, 'Проверьте фрагмент, тип записи и текст заметки.');
    }
    payload = { sourceId, kind, fragmentSha256, position, revision, text, requestId };
  }

  if (body.attemptContext !== context) {
    throw new RequestError(409, 'Профиль обновился. Загрузите текущую версию записи.', 'stale_session');
  }
  const store = await openLocalKnowledge();
  try {
    const receipt = action === 'save' ? store?.saveAnnotation(payload) : store?.archiveAnnotation(payload);
    if (!receipt) throw new RequestError(409, 'Запись или фрагмент изменились. Обновите страницу.');
    return receipt;
  } finally {
    store?.close();
  }
}

async function localPersonalLessons(request) {
  if (hosted) throw new RequestError(501, 'Личные уроки доступны в локальном профиле.');
  const profileId = progress.profileId();
  const context = attemptContext([profileId, 'library-personal-lessons']);
  const unavailable = () => new RequestError(404, 'Личный урок или связанный материал сейчас недоступны.');
  if (request.method === 'GET') {
    const { searchParams } = new URL(request.url, 'http://localhost');
    const id = searchParams.get('id');
    const revision = searchParams.get('revision');
    const includeArchived = searchParams.get('includeArchived');
    const exportOption = searchParams.get('export');
    const forEdit = searchParams.get('forEdit');
    const rawFolder = searchParams.get('folder');
    const rawTag = searchParams.get('tag');
    const facets = searchParams.get('facets');
    const folder = rawFolder === null ? undefined : normalizePersonalLessonFolder(rawFolder);
    const tag = rawTag === null ? undefined : normalizePersonalLessonTag(rawTag);
    if ((id !== null && !isUuid(id)) || (revision !== null && (!id || !positiveRevision(revision))) ||
        (includeArchived !== null && (id !== null || includeArchived !== '1')) ||
        (exportOption !== null && (!id || exportOption !== '1')) ||
        (forEdit !== null && (!id || revision !== null || exportOption !== null || forEdit !== '1')) || folder === null || tag === null ||
        (facets !== null && facets !== '1') || (id !== null && (folder !== undefined || tag !== undefined || facets !== null))) {
      throw new RequestError(400, 'Проверьте ссылку или фильтры личных уроков.');
    }
    const options = { ...listPage(searchParams, 30), revision: revision === null ? undefined : Number(revision) };
    const store = await openLocalKnowledge();
    try {
      if (id === null) {
        const page = store?.personalLessons({ ...options, includeArchived: includeArchived === '1', folder, tag, facets: facets === '1' });
        const empty = { lessons: [], hasMore: false, ...(facets === '1' ? { folders: [], tags: [] } : {}) };
        return { profileId, attemptContext: context, ...(page ?? empty) };
      }
      if (exportOption === '1') {
        const document = store?.exportPersonalLesson(id, options);
        if (!document) throw unavailable();
        return { profileId, document };
      }
      const detail = store?.personalLesson(id, options);
      if (!detail && forEdit === null) throw unavailable();
      return { profileId, attemptContext: context, ...(detail ?? { lesson: null, history: [], hasMore: false }) };
    } finally {
      store?.close();
    }
  }

  const body = await readJson(request, 96 * 1024);
  const { profileId: submittedProfileId, id, revision, requestId, title, text, references, archived, folder = '', tags = [] } = body ?? {};
  if (!isCardText(submittedProfileId, 128) || !submittedProfileId || !isUuid(id) || !isUuid(requestId) ||
      !isCardRevision(revision) || revision === Number.MAX_SAFE_INTEGER || !isCardText(title, 160) || !title.trim() ||
      /[\r\n\t]/u.test(title) || !isCardText(text, 8000) || !Array.isArray(references) || references.length > 20 ||
      typeof archived !== 'boolean' || normalizePersonalLessonFolder(folder) === null || !Array.isArray(tags) ||
      tags.length > 12 || tags.some(tag => normalizePersonalLessonTag(tag) === null)) {
    throw new RequestError(400, 'Проверьте название, текст, ссылки, папку и теги личного урока.');
  }
  if (submittedProfileId !== profileId) throw new RequestError(409, 'Открыт другой локальный профиль.', 'profile_changed');
  if (body.attemptContext !== context) {
    throw new RequestError(409, 'Профиль обновился. Проверьте сохранённую редакцию урока.', 'stale_session');
  }
  let store = await openLocalKnowledge();
  if (!store) {
    if (revision !== 0 || references.length) throw unavailable();
    store = openKnowledgeStore(join(dataDir, 'knowledge.sqlite'));
  }
  try {
    const result = store.savePersonalLesson({ id, revision, requestId, title, text, references, archived, folder, tags });
    if (result.status === 'unavailable') throw unavailable();
    if (result.status === 'conflict') throw new RequestError(409, 'Урок уже изменён. Откройте последнюю редакцию.');
    if (result.status !== 'ok') throw new RequestError(400, 'Проверьте название, текст и связи личного урока.');
    return { profileId, lesson: result.lesson };
  } finally {
    store.close();
  }
}

function lookupGlossary(request) {
  const { searchParams } = new URL(request.url, 'http://localhost');
  const text = searchParams.get('q');
  if (!isCardText(text, 80)) throw new RequestError(400, 'Введите слово или короткое выражение до 80 знаков.');
  const query = normalizeGlossaryQuery(text);
  if (!query || query.length > 80) throw new RequestError(400, 'Введите слово или короткое выражение до 80 знаков.');
  const teaching = courseGlossary(query, 8).map(entry => {
    const pronunciation = glossaryAudio.forEntry(entry);
    const accent = glossaryAccent.forEntry(entry);
    return { ...entry, ...(pronunciation ? { pronunciation } : {}), ...(accent ? { accent } : {}) };
  });
  const examples = recoveryGlossary.lookup(query, 8 - teaching.length).map(entry => ({
    ...entry, source: { ...entry.source, canOpen: Boolean(progress.recoveryPracticeProgress) },
  }));
  const supplemental = glossaryRelations.lookup(query, 8 - teaching.length - examples.length);
  const builtIn = [...teaching, ...examples, ...supplemental,
    ...glossaryAccent.lookup(query, 8 - teaching.length - examples.length - supplemental.length)];
  const remaining = 8 - builtIn.length;
  const personal = remaining > 0 ? progress.ankiGlossary?.(query, remaining) ?? [] : [];
  const kanji = courseKanjiGlossary(query);
  return { query: text.trim(), entries: [...builtIn.map(glossaryRelations.annotate), ...personal], ...(kanji.length ? { kanji } : {}) };
}

const server = createServer(async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Content-Security-Policy',
    "default-src 'self'; media-src 'self' blob:; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
  const method = request.method;
  const path = request.url.split('?')[0];
  try {
    if (publicOrigin) {
      if (request.headers.host !== publicOrigin.host ||
          (sqliteLan && request.headers['x-forwarded-proto'] !== 'https') ||
          (request.headers.origin && request.headers.origin !== publicOrigin.origin)) {
        throw new RequestError(403, 'Откройте приложение по его HTTPS-адресу.');
      }
      const authorization = (request.headers.authorization ?? '').replace(/^basic /iu, 'Basic ');
      if (!timingSafeEqual(hash(authorization), credentialsHash)) {
        response.setHeader('WWW-Authenticate', 'Basic realm="NihongoAI", charset="UTF-8"');
        throw new RequestError(401, 'Войдите в личный профиль NihongoAI.');
      }
    } else if (!['127.0.0.1:', 'localhost:'].some(host => request.headers.host === host + server.address().port) ||
        (request.headers.origin && request.headers.origin !== 'http://' + request.headers.host)) {
      throw new RequestError(403, 'Откройте приложение по локальному адресу.');
    }
    if (method === 'GET' && path === '/api/health') {
      await reportReadiness(response);
    } else if (method === 'GET' && path === '/api/session') {
      const profileId = progress.profileId?.();
      json(response, 200, {
        course: { ...publicCourse(course), ...(progress.recoveryPracticeProgress && { units: lessonDirectory }) },
        ...await attemptSnapshot(),
        ...(build && { build }),
        ...(profileId ? { profileId } : {}),
        ...(progress.lessonRouteProgress ? { guidedLessonIds: [...lessonRoutes.keys()] } : {}),
        ...(progress.answerDrafts ? { draftCourseVersion: course.version } : {}),
        ...(progress.senseiRepairProgress ? { repairExerciseIds: senseiRepairIds } : {}),
      });
    } else if ((method === 'GET' || method === 'PUT') && path === '/api/learning-entry') {
      json(response, 200, await localLearningEntry(request));
    } else if ((method === 'GET' || method === 'PUT') && path === '/api/sensei-workspace') {
      await localSenseiWorkspace(request, response);
    } else if (method === 'GET' && path === '/api/sensei-session') {
      json(response, 200, await localSenseiSession(request));
    } else if ((method === 'GET' || method === 'POST') && path === '/api/sensei-repair') {
      json(response, 200, await localSenseiRepair(request));
    } else if ((method === 'GET' || method === 'POST') && path === '/api/foundations') {
      json(response, 200, await localFoundations(request));
    } else if (method === 'POST' && path === '/api/foundations/reveal') {
      json(response, 200, await localFoundations(request, true));
    } else if ((method === 'GET' || method === 'POST') && path === '/api/transfers') {
      json(response, 200, await localTransfers(request));
    } else if ((method === 'GET' || method === 'POST') && path === '/api/lesson-route') {
      json(response, 200, await localLessonRoute(request));
    } else if ((method === 'GET' || method === 'POST') && path === '/api/recovery') {
      json(response, 200, await localRecovery(request));
    } else if ((method === 'GET' || method === 'POST') && path === '/api/lesson-preparation') {
      json(response, 200, await localLessonPreparation(request));
    } else if ((method === 'GET' || method === 'POST') && practicePaths.has(path)) {
      json(response, 200, await localWishes(request, practicePaths.get(path)));
    } else if ((method === 'GET' || method === 'POST') && path === '/api/particle-practice') {
      json(response, 200, await localParticlePractice(request));
    } else if (method === 'POST' && path === '/api/recovery/speaking-preview') {
      await previewSpeaking(request, response);
    } else if (method === 'GET' && path === '/api/phonetics') {
      json(response, 200, { profileId: phoneticsProfile(), ...publicPhonetics(phonetics),
        rhythmVersion: senseiPronunciation.version, rhythmExercises: publicSenseiPronunciation(senseiPronunciation),
        voice: { analysis: localVoice.analysis, ...phoneticLimits } });
    } else if (method === 'POST' && path === '/api/phonetics/compare') {
      await comparePronunciation(request, response);
    } else if (method === 'POST' && path === '/api/recovery-practice/guided-input') {
      json(response, 200, await localGuidedInput(request));
    } else if ((method === 'GET' || method === 'POST') && path === '/api/recovery-practice') {
      json(response, 200, await localRecoveryPractice(request));
    } else if ((method === 'GET' || method === 'POST') && path === '/api/sensei-cafe') {
      json(response, 200, await localSenseiCafe(request));
    } else if (method === 'PUT' && path === '/api/sensei-cafe/listening/preferences') {
      await localSenseiListeningPreferences(request, response);
    } else if ((method === 'GET' || method === 'POST') && path === '/api/sensei-cafe/listening') {
      json(response, 200, await localSenseiListening(request));
    } else if (method === 'POST' && path === '/api/sensei-cafe/transcribe') {
      await transcribeSenseiCafe(request, response);
    } else if ((method === 'GET' || method === 'POST') && path === '/api/sensei-conversation') {
      json(response, 200, await localSenseiConversation(request));
    } else if (method === 'POST' && path === '/api/sensei-conversation/transcribe') {
      await transcribeSenseiConversation(request, response);
    } else if (method === 'POST' && path === '/api/sensei-conversation/stream') {
      json(response, 200, await localConversationStream(request));
    } else if (method === 'POST' && path === '/api/sensei-conversation/stream/chunk') {
      json(response, 200, await pushConversationStream(request));
    } else if (method === 'GET' && path === '/api/coverage') {
      json(response, 200, coverageWithPractice());
    } else if (method === 'GET' && path === '/api/skill-progress') {
      json(response, 200, await localSkillProgress());
    } else if (method === 'GET' && path === '/api/study-activity') {
      json(response, 200, await localStudyActivity(request));
    } else if (method === 'GET' && path === '/api/n5-workload') {
      json(response, 200, localN5Workload(request));
    } else if (method === 'GET' && path === '/api/coverage/local') {
      json(response, 200, await localCoverage(request));
    } else if ((method === 'GET' || method === 'PUT') && path === '/api/study-plan') {
      json(response, 200, await studyPlan(request));
    } else if (method === 'GET' && path === '/api/progress/export') {
      response.setHeader('Content-Disposition', 'attachment; filename="nihongoai-progress.json"');
      json(response, 200, await progress.exportHistory());
    } else if (method === 'GET' && path === '/api/answer-assessments') {
      if (!progress.answerAssessments) throw new RequestError(501, 'История вариантов доступна в профиле SQLite.');
      const guided = [...lessonRoutes.values()].flatMap(route =>
        [...route.words.checks, ...route.kanji.checks, ...route.grammar.checks, route.reinforcement, route.delayed]);
      const entries = progress.answerAssessments.list().map(entry => {
        const { exerciseId } = entry;
        const question = diagnostics.get(exerciseId) ?? lessonExercises.get(exerciseId) ??
          guided.find(item => item.id === exerciseId) ?? recoveryBank.questions.get(exerciseId) ??
          senseiDictation.items.find(item => item.id === exerciseId);
        return { ...entry, ...(question ? { prompt: question.prompt } : {}) };
      });
      json(response, 200, { profileId: progress.profileId(), entries });
    } else if ((method === 'GET' || method === 'PUT') && path === '/api/answer-draft') {
      const result = await localAnswerDraft(request);
      json(response, result.conflict ? 409 : 200, result.conflict ? { ...result, error: 'Черновик или задание уже изменились.' } : result);
    } else if (method === 'POST' && path === '/api/attempts') {
      json(response, 200, await recordAttempt(request));
    } else if (method === 'GET' && path === '/api/tutor/hybrid') {
      json(response, 200, hybrid.describe());
    } else if (method === 'POST' && path === '/api/tutor/hybrid') {
      const result = await askTutor(await readJson(request), 'hybrid');
      json(response, result.status, result.body);
    } else if (method === 'POST' && path === '/api/tutor') {
      const result = await askTutor(await readJson(request));
      json(response, result.status, result.body);
    } else if (method === 'GET' && path === '/api/glossary') {
      json(response, 200, lookupGlossary(request));
    } else if (method === 'GET' && path === '/api/library') {
      json(response, 200, await localLibrary(request));
    } else if (method === 'GET' && path === '/api/library/search') {
      json(response, 200, await localLibrarySearch(request));
    } else if ((method === 'GET' || method === 'HEAD') && path === '/api/library/audio') {
      await localLibraryAudio(request, response);
    } else if (method === 'GET' && path === '/api/library/grammar') {
      json(response, 200, await localLibraryGrammar(request));
    } else if (method === 'POST' && path === '/api/library/questions') {
      json(response, 200, await localLibraryQuestion(request));
    } else if (method === 'GET' && path === '/api/library/offline') {
      json(response, 200, await localLibraryOffline(request, response));
    } else if ((method === 'GET' || method === 'PUT') && path === '/api/reading/preferences') {
      json(response, 200, await localReadingPreferences(request));
    } else if ((method === 'GET' || method === 'POST') && path === '/api/library/exercises') {
      json(response, 200, await localLibraryExercises(request));
    } else if (method === 'POST' && path === '/api/library/exercises/voice') {
      await previewLibraryVoiceAnswer(request, response);
    } else if (method === 'GET' && path === '/api/library/written-reviews') {
      json(response, 200, await localLibraryWrittenReviews(request));
    } else if (method === 'GET' && path === '/api/library/reading-history') {
      json(response, 200, await localLibraryReadingHistory(request));
    } else if ((method === 'GET' || method === 'POST') && path === '/api/library/annotations') {
      json(response, 200, await localAnnotations(request));
    } else if ((method === 'GET' || method === 'POST') && path === '/api/library/personal-lessons') {
      json(response, 200, await localPersonalLessons(request));
    } else if (method === 'GET' && path === '/api/cards') {
      const collection = cardCollectionFor(request);
      const { searchParams } = new URL(request.url, 'http://localhost');
      const cards = progress.listCards && progress.readSnapshot(() => {
        const list = searchParams.get('new') === '1' ? progress.listNewCards()
          : progress.listCards(undefined, collection?.filter, { dueOnly: searchParams.get('due') === '1' });
        return { ...list, ...cardContext() };
      });
      json(response, 200, cards || {
        supported: false,
        cards: [],
        summary: { due: 0, new: 0, future: 0, nextDueAt: null },
      });
    } else if ((method === 'GET' || method === 'POST') && path === '/api/cards/editor') {
      json(response, 200, await cardEditorAction(request));
    } else if ((method === 'GET' || method === 'POST') && path === '/api/cards/collections') {
      json(response, 200, await cardCollectionAction(request));
    } else if ((method === 'GET' || method === 'POST') && path === '/api/cards/candidates') {
      json(response, 200, await cardCandidateAction(request));
    } else if (((method === 'GET' || method === 'POST') && path === '/api/cards/offline/prepare') ||
        (method === 'POST' && path === '/api/cards/offline/review')) {
      json(response, 200, await offlineCardAction(request, path));
    } else if (method === 'POST' && ['/api/cards/reveal', '/api/cards/review', '/api/cards/correct', '/api/cards/undo'].includes(path)) {
      json(response, 200, await cardAction(request, path));
    } else if ((method === 'GET' || method === 'HEAD') && staticFiles.has(path)) {
      const reserved = delayedListeningFiles.get(path);
      if (reserved) {
        const head = progress.recoveryProgress?.getLatest('listening');
        const state = head?.state;
        const question = recoveryEditions.get(head?.version)?.questions.get(reserved);
        if (state?.purpose !== voiceDelayedPurpose || state.step !== 'question' ||
            state.exerciseId !== reserved || question?.audio?.url !== path) {
          throw new RequestError(404, 'Страница не найдена.');
        }
      }
      const listeningReplay = listeningFeedbackAudio.get(path);
      if (listeningReplay) {
        const saved = progress.senseiCafeProgress?.latest(listeningReplay.id, listeningReplay.version);
        if (!saved || (listeningReplay.requiresCriteria && !saved.criteria)) {
          throw new RequestError(404, 'Аудиозапись разбора появится после отправки ответа.');
        }
      }
      const { type, body } = staticFiles.get(path);
      response.writeHead(200, { 'Content-Type': type, 'Content-Length': body.length });
      response.end(method === 'HEAD' ? undefined : body);
    } else {
      throw new RequestError(404, 'Страница не найдена.');
    }
  } catch (error) {
    if (response.destroyed) return;
    if (error instanceof RequestError || error instanceof VoiceStreamError) {
      json(response, error.status, { error: error.message, code: error.code });
    } else {
      console.error(error);
      json(response, 500, { error: 'Не удалось обработать запрос. Попробуйте ещё раз.' });
    }
  }
});

server.once('close', async () => {
  try {
    conversationStreams.close();
    hybrid.close();
    await progress.close();
  } catch (error) {
    console.error('Ошибка закрытия хранилища:', error.message);
    process.exitCode = 1;
  }
});
server.on('error', error => {
  console.error('Ошибка запуска NihongoAI:', error.message);
  server.close();
  process.exitCode = 1;
});
server.listen(port, hosted ? process.env.NIHONGO_BIND || '127.0.0.1' : '127.0.0.1', () => {
  const { address, port } = server.address();
  console.log('NihongoAI v' + version + ' — ' + (publicOrigin?.origin ?? 'http://127.0.0.1:' + port));
  if (publicOrigin && address === '127.0.0.1') console.log('HTTP для прокси — http://127.0.0.1:' + port);
  console.log('Прогресс — ' + (hosted ? 'PostgreSQL' : progressPath));
});

process.once('SIGINT', () => server.close());
process.once('SIGTERM', () => server.close());
