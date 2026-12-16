import { publicLessonAudio } from './lesson-audio.mjs';
import { isArchivedRecoverySource } from './recovery-prompt-history.mjs';
import { gradeRecoveryPractice } from './recovery-practice.mjs';
import { guidedPhraseIssues, hasClockNotationPolicy } from './answer-format.mjs';
import { foundationKanaForProbe, foundationKanaRevealId } from './foundations-course.mjs';
import { isVoiceDelayedPair, isVoiceDelayedQuestion, voiceDelayedPurpose } from './recovery-voice-delayed.mjs';

const levels = ['N5', 'N4', 'N3', 'N2', 'N1'];
const runLimit = 6;
const confirmationCount = 2;
export const recoveryProbePauseMs = 24 * 60 * 60 * 1000;
const kanaTransferInterval = 3 * recoveryProbePauseMs;
export const recoveryGuidedKanaRevealId = 'practice-n5-hiragana-no';
export const recoveryKanaQuestionRevealId = 'recovery-recheck-n5-basic-kana-pen';
export const recoveryKanaTopicId = 'n5-kana-and-input';
// Keep two independent items per skill for the assigned transition and a retry.
// Previously issued questions remain answerable in their original edition.
const transitionReserve = new Map([
  ['reading', new Set(['recovery-minna-entry-reading-01', 'recovery-minna-entry-reading-02'])],
  ['listening', new Set(['listen-minna-entry-invitation-badminton', 'listen-minna-entry-invitation-bakery'])],
  ['writing', new Set(['recovery-minna-entry-writing-01', 'recovery-minna-entry-writing-02'])],
]);
export const isTransitionReserve = question => transitionReserve.get(question.skillId)?.has(question.id) === true;
const rank = level => levels.indexOf(level);

function skillQuestions(bank, skillId) {
  return [...bank.questions.values()].filter(question => question.skillId === skillId && levels.includes(question.level) &&
    !isVoiceDelayedQuestion(question));
}

export function recoveryProbeAvailableAt(question, reveals, now) {
  const glyph = foundationKanaForProbe(question);
  if (!question?.pairedProbeId && !glyph) return undefined;
  const revealIds = new Set(question.pairedProbeId ? [...(question.relatedProbeIds ?? [question.pairedProbeId]),
    ...(question.earlierRevealIds ?? []), recoveryGuidedKanaRevealId] : []);
  if (glyph) revealIds.add(foundationKanaRevealId(glyph));
  let latest = -Infinity;
  for (const { exerciseId, at } of reveals) {
    if (!revealIds.has(exerciseId)) continue;
    const time = Date.parse(at);
    if (Number.isFinite(time)) latest = Math.max(latest, time);
  }
  const availableAt = latest + recoveryProbePauseMs;
  return availableAt > now.getTime() ? new Date(availableAt).toISOString() : undefined;
}

function kanaAssessment(evidence, exerciseId, now) {
  let latest;
  for (const item of evidence) {
    if (item.exerciseId !== exerciseId || item.practice !== false ||
        !['correct', 'incorrect'].includes(item.status)) continue;
    const time = Date.parse(item.at);
    if (Number.isFinite(time) && time <= now.getTime() && (!latest || time >= latest.time)) latest = { ...item, time };
  }
  return latest;
}

function isLegacyKanaVersion(version) {
  return version === undefined || version === 'recovery-v26';
}

export function supportsKanaFollowUps(version) {
  return ['recovery-v28', 'recovery-v29', 'recovery-v30', 'recovery-v31', 'recovery-v32', 'recovery-v33',
    'recovery-v34', 'recovery-v35', 'recovery-v36', 'recovery-v37', 'recovery-v38', 'recovery-v39',
    'recovery-v40', 'recovery-v41', 'recovery-v42', 'recovery-v43', 'recovery-v44', 'recovery-v45',
    'recovery-v46', 'recovery-v47', 'recovery-v48', 'recovery-v49', 'recovery-v50'].includes(version);
}

function initialKanaRole(roleId, counterpartId, evidence, reveals, now) {
  const attempt = kanaAssessment(evidence, roleId, now);
  const legacy = reveals.filter(item => item.bankVersion === 'recovery-v26' &&
    (item.exerciseId === roleId || item.exerciseId === counterpartId));
  const ownLegacy = legacy.some(item => item.exerciseId === roleId) ||
    attempt && isLegacyKanaVersion(attempt.bankVersion);
  if (!attempt || (attempt.bankVersion !== 'recovery-v27' && !supportsKanaFollowUps(attempt.bankVersion))) {
    return ownLegacy ? { repair: true } : undefined;
  }
  const legacyEvidence = evidence.filter(item => item.practice === false && isLegacyKanaVersion(item.bankVersion) &&
    (item.status === 'correct' || item.status === 'incorrect') &&
    (item.exerciseId === roleId || item.exerciseId === counterpartId));
  const tooClose = [...legacy, ...legacyEvidence].some(item => {
    const time = Date.parse(item.at);
    return !Number.isFinite(time) || time <= attempt.time && attempt.time - time < recoveryProbePauseMs;
  });
  return attempt.status === 'correct' && !tooClose ? { confirmedAt: attempt.time } : { repair: true };
}

export function recoveryKanaRoleProgress(question, evidence, reveals, now) {
  const { roleId, pairedProbeId, repairProbeId } = question;
  const initial = initialKanaRole(roleId, pairedProbeId, evidence, reveals, now);
  if (!initial?.repair) return initial;
  const repair = kanaAssessment(evidence, repairProbeId, now);
  return repair?.status === 'correct' && supportsKanaFollowUps(repair.bankVersion)
    ? { ...initial, confirmedAt: repair.time } : initial;
}

export function selectRecoveryKanaFollowUp(questions) {
  const kana = questions.filter(question => question.topicId === recoveryKanaTopicId &&
    question.skillId === 'kana' && question.level === 'N5' && question.roleId);
  return kana.find(question => question.kanaStage === 'repair') ??
    kana.find(question => question.kanaStage === 'transfer72h');
}

export function recoveryProbeEligibility(question, evidence, reveals, now, assigned = false) {
  if (!question || isVoiceDelayedQuestion(question) || (!assigned && isTransitionReserve(question)) ||
      (isGrammarRecheckId(question.id) && assigned !== 'grammar-recheck')) return { eligible: false };
  const assessed = question.roleId ? evidence.filter(item => item.practice === false &&
    (item.status === 'correct' || item.status === 'incorrect')) : [];
  const availableAt = recoveryProbeAvailableAt(question, [...assessed, ...reveals], now);
  const afterPause = availableAt ? { eligible: false, availableAt } : { eligible: true };
  if (!question.roleId || !question.pairedProbeId) return afterPause;

  const { id, roleId, pairedProbeId, kanaStage } = question;
  const role = recoveryKanaRoleProgress(question, evidence, reveals, now);
  if (!kanaStage) return role ? { eligible: false } : afterPause;
  if (kanaAssessment(evidence, id, now) || !role || !initialKanaRole(pairedProbeId, roleId, evidence, reveals, now)) {
    return { eligible: false };
  }
  if (kanaStage === 'repair') return role.repair ? afterPause : { eligible: false };

  const { confirmedAt } = role;
  if (confirmedAt === undefined) return { eligible: false };
  const dueAt = Math.max(confirmedAt + kanaTransferInterval, availableAt ? Date.parse(availableAt) : -Infinity);
  return dueAt > now.getTime() ? { eligible: false, availableAt: new Date(dueAt).toISOString() } : { eligible: true };
}

function stateReveals(state) {
  return [...(state?.evidence ?? []), ...(state?.attempts ?? [])]
    .filter(item => item.status !== 'skipped' || item.exerciseId === recoveryKanaQuestionRevealId);
}

function coverage(questions) {
  const represented = new Set(questions.map(question => question.level));
  return { coveredLevels: levels.filter(level => represented.has(level)),
    uncoveredLevels: levels.filter(level => !represented.has(level)) };
}

function uncoveredTopics(bank, questions, skillId) {
  const represented = new Set(questions.map(question => question.topicId));
  return [...bank.topics.values()].filter(topic => topic.skillIds?.includes(skillId) && !represented.has(topic.id))
    .map(({ id: topicId, title, level, lessonId }) => ({ topicId, title, level, lessonId, reason: 'uncovered' }));
}

function availableStart(coveredLevels, requestedLevel) {
  return coveredLevels.findLast(level => rank(level) <= rank(requestedLevel));
}

function requestedFrom(previousLevel) {
  return levels.includes(previousLevel) ? previousLevel : 'N5';
}

function supportedEvidence(questions, evidence) {
  const byId = new Map(questions.map(question => [question.id, question]));
  const distinct = new Map();
  for (const item of evidence ?? []) {
    const question = byId.get(item.exerciseId);
    if (question && question.topicId === item.topicId && question.level === item.level &&
        (['correct', 'incorrect'].includes(item.status) || isGrammarRecheckId(item.exerciseId) && item.status === 'skipped')) {
      distinct.set(item.exerciseId, item);
    }
  }
  return [...distinct.values()];
}

function nextStartLevel(questions, state, previousLevel) {
  const confirmed = highestSupported(supportedEvidence(questions, state?.evidence));
  if (confirmed) return confirmed;
  if (state?.targetTopicId) return state.generalStartLevel ?? requestedFrom(previousLevel);
  if (state?.step === 'complete' && state.attempts.some(item => !item.practice && item.status === 'incorrect')) {
    return state.currentLevel;
  }
  return state?.requestedLevel ?? requestedFrom(previousLevel);
}

function publicQuestion(question, practice) {
  const { id, publicId, level, topicId, kind, prompt, ja, options, audio, spoken } = question;
  return { id: publicId ?? id, level, topicId, kind, prompt, ja, ...(options ? { options: [...options] } : {}),
    ...(audio ? { audio: publicLessonAudio(audio) } : {}), ...(spoken ? { spoken: true } : {}), practice };
}

function publicFeedback(feedback, question, bankVersion, sourceLookup) {
  if (sourceLookup && feedback.source && isArchivedRecoverySource({ ...question.source, bankVersion })) {
    const { source, ...details } = feedback;
    const archived = source.fragmentId === question.source.fragmentId && sourceLookup({ ...source, bankVersion });
    feedback = archived ? { ...details, source: archived } : details;
  }
  if (!question.publicId) return feedback;
  const { source, ...details } = feedback;
  return { ...details, exerciseId: question.publicId,
    ...(feedback.status !== 'skipped' && source ? { source } : {}) };
}

export function publicRecoverySummary(bank, summary) {
  if (!summary?.attempts) return summary;
  return { ...summary, attempts: summary.attempts.map(attempt => {
    const id = bank.questions.get(attempt.exerciseId)?.publicId;
    return id ? { ...attempt, exerciseId: id } : attempt;
  }) };
}

function targetTopicFor(bank, state) {
  const topic = bank.topics.get(state?.targetTopicId);
  if (!topic) return null;
  return { id: topic.id, title: topic.title, level: topic.level };
}

function currentVoiceDelayedQuestion(bank, state) {
  const { targetTopicId, skillId, voiceDelayedQuestionIds, attempts, exerciseId, step } = state;
  if (state.targetLimit !== confirmationCount || state.practice !== false ||
      !isVoiceDelayedPair(bank, targetTopicId, skillId, voiceDelayedQuestionIds)) return null;
  const index = attempts.length - Number(step === 'feedback');
  if (voiceDelayedQuestionIds[index] !== exerciseId || !exerciseId ||
      !attempts.every((item, position) => item.exerciseId === voiceDelayedQuestionIds[position] &&
        item.purpose === voiceDelayedPurpose && item.practice === false)) return null;
  return bank.questions.get(exerciseId);
}

function currentGrammarRecheckQuestion(bank, state) {
  const { targetTopicId, skillId, grammarRecheckIds, attempts, exerciseId, step } = state;
  const pair = grammarRecheckQuestions(bank.questions, targetTopicId, grammarRecheckIds[0]);
  if (skillId !== 'grammar' || state.targetLimit !== confirmationCount || state.practice !== false ||
      !pair || grammarRecheckIds.length !== pair.length ||
      !pair.every((question, index) => question.id === grammarRecheckIds[index])) return null;
  const index = attempts.length - Number(step === 'feedback');
  if (pair[index]?.id !== exerciseId || !exerciseId ||
      !attempts.every((item, position) => item.exerciseId === pair[position]?.id && item.practice === false)) return null;
  return pair[index] ?? null;
}

export function recoveryView(bank, saved, skillId, previousLevel, now = new Date(), reveals = stateReveals(saved), sourceLookup) {
  const questions = skillQuestions(bank, skillId);
  const bounds = coverage(questions);
  const state = saved?.skillId === skillId && saved.bankVersion === bank.version ? saved : null;
  const requestedLevel = state?.requestedLevel ?? requestedFrom(previousLevel);
  const startLevel = availableStart(bounds.coveredLevels, requestedLevel);
  const voiceDelayed = state?.purpose === voiceDelayedPurpose;
  const grammarRecheck = Array.isArray(state?.grammarRecheckIds);
  const selected = state && bank.questions.get(state.exerciseId);
  const question = voiceDelayed ? currentVoiceDelayedQuestion(bank, state) : grammarRecheck ?
    currentGrammarRecheckQuestion(bank, state) : isVoiceDelayedQuestion(selected) || isGrammarRecheckId(selected?.id) ? null : selected;
  const targetTopic = targetTopicFor(bank, state);
  const usable = state?.step === 'complete' || question?.skillId === skillId &&
    (!targetTopic || question.topicId === targetTopic.id && question.level === targetTopic.level);
  const step = usable ? state.step : startLevel ? 'intro' : 'unavailable';
  const availableAt = step === 'question' ? recoveryProbeAvailableAt(question, reveals, now) : undefined;
  const revision = saved?.skillId === skillId ? saved.revision ?? 0 : 0;
  const result = step === 'complete' && state.result && !voiceDelayed
    ? { ...state.result, ...topicRecommendations(bank, questions, state.evidence ?? [], {
      highestSupportedLevel: targetTopic ? null : state.result.highestSupportedLevel,
      startLevel: state.startLevel, targetTopicId: targetTopic?.id,
    }) }
    : state?.result;
  return {
    step, skillId, revision, requestedLevel, ...bounds,
    currentLevel: usable ? state.currentLevel : startLevel ?? null,
    startLevel: usable ? state.startLevel : startLevel ?? null,
    uncoveredTopics: uncoveredTopics(bank, questions, skillId),
    progress: { answered: usable ? state.attempts.length : 0, limit: usable && targetTopic ? state.targetLimit : runLimit },
    ...(usable && targetTopic ? { targetTopic } : {}),
    ...(usable && state.purpose ? { purpose: state.purpose } : {}),
    ...(usable && grammarRecheck && step !== 'complete' ? { grammarRecheck: true } : {}),
    ...((step === 'question' && !availableAt) || step === 'feedback' ? { question: publicQuestion(question, state.practice) } : {}),
    ...(availableAt ? { availableAt } : {}),
    ...(step === 'feedback' ? { feedback: grammarRecheck
      ? { status: state.feedback.status === 'skipped' ? 'skipped' : 'saved' }
      : publicFeedback(state.feedback, question, bank.version, sourceLookup) } : {}),
    ...(step === 'complete' ? { result: publicRecoverySummary(bank, result),
      nextStartLevel: nextStartLevel(questions, state, previousLevel) } : {}),
  };
}

function selectAt(questions, level, seenIds, attempts, { topicId, practice = false } = {}) {
  const reservations = new Set(attempts.map(attempt => attempt.exerciseId));
  if (!practice) for (const id of seenIds) reservations.add(id);
  const byTopic = new Map();
  for (const attempt of attempts) byTopic.set(attempt.topicId, (byTopic.get(attempt.topicId) ?? 0) + 1);
  let selected;
  for (const question of questions) {
    if (question.level !== level || reservations.has(question.id) ||
        (topicId && question.topicId !== topicId) || (practice && question.independentOnly)) continue;
    if (!selected || (byTopic.get(question.topicId) ?? 0) < (byTopic.get(selected.topicId) ?? 0)) selected = question;
  }
  return selected;
}

function enterQuestion(previous, question) {
  const practice = previous.seenIds.includes(question.id);
  return {
    ...previous, step: 'question', exerciseId: question.id, currentLevel: question.level, feedback: null, practice,
    seenIds: practice ? previous.seenIds : [...previous.seenIds, question.id],
  };
}

function prerequisiteIds(bank, topicId) {
  const pending = [...(bank.topics.get(topicId)?.prerequisites ?? [])];
  const visited = new Set([topicId]);
  const result = [];
  for (const next of pending) {
    if (visited.has(next)) continue;
    visited.add(next);
    result.push(next);
    pending.push(...(bank.topics.get(next)?.prerequisites ?? []));
  }
  return result;
}

function confirmsLevel(evidence, level) {
  let correct = 0;
  let trailingErrors = 0;
  for (let index = evidence.length - 1; index >= 0; index--) {
    const item = evidence[index];
    if (item.level !== level || item.topicCheck) continue;
    if (item.status === 'correct') {
      trailingErrors = 0;
      if (++correct === confirmationCount) return true;
    } else if (++trailingErrors === confirmationCount) {
      // Two newer misses leave earlier evidence in history but require fresh confirmation.
      return false;
    }
  }
  return false;
}

function highestSupported(evidence) {
  return levels.findLast(level => confirmsLevel(evidence, level)) ?? null;
}

function chooseNext(bank, questions, state) {
  const { currentLevel, seenIds, attempts, feedback, evidence } = state;
  if (state.targetTopicId) return selectAt(questions, state.startLevel, seenIds, attempts, { topicId: state.targetTopicId });
  const select = (level, options) => selectAt(questions, level, seenIds, attempts, options);
  const currentRank = rank(currentLevel);
  if (!feedback.practice && feedback.status === 'incorrect') {
    for (const topicId of prerequisiteIds(bank, feedback.topicId)) {
      const { level } = bank.topics.get(topicId) ?? {};
      if (!levels.includes(level) || rank(level) > currentRank) continue;
      const prerequisite = select(level, { topicId });
      if (prerequisite) return prerequisite;
    }
    for (const lower of levels.slice(0, currentRank).reverse()) {
      const question = select(lower);
      if (question) return question;
    }
  }
  if (feedback.status === 'correct' && confirmsLevel(evidence, currentLevel)) {
    const blocked = new Set(attempts.filter(item => !item.practice && item.status === 'incorrect').map(item => item.level));
    for (const higher of levels.slice(currentRank + 1)) {
      if (blocked.has(higher)) break;
      const question = select(higher);
      if (question) return question;
      if (questions.some(probe => probe.level === higher) && !confirmsLevel(evidence, higher)) break;
    }
  }
  return select(currentLevel) ?? (attempts.every(item => item.practice)
    ? select(currentLevel, { practice: true }) : undefined);
}

function startRun(bank, questions, saved, skillId, requestedLevel, at, target, previousLevel, reveals, entryCheck) {
  const startLevel = target?.level ?? availableStart(coverage(questions).coveredLevels, requestedLevel);
  if (!startLevel) return null;
  const evidence = supportedEvidence(questions, saved?.evidence);
  const now = new Date(at);
  const available = questions.filter(question => (target || !question.kanaStage) &&
    recoveryProbeEligibility(question, evidence, reveals, now, Boolean(entryCheck)).eligible);
  const seen = new Set([...(saved?.seenIds ?? []), ...evidence.map(item => item.exerciseId)]);
  const seenIds = [...seen];
  const fresh = target ? available.filter(question =>
    question.topicId === target.id && question.level === target.level && !seen.has(question.id) &&
    (!entryCheck || entryCheck.matches(question))) : null;
  // Use fresh reviewed applications before spending the dedicated reserve.
  const question = fresh ? selectRecoveryKanaFollowUp(fresh) ?? fresh[0] : selectAt(available, startLevel, seenIds, []) ??
    selectAt(available, startLevel, seenIds, [], { practice: true });
  if (!question) return null;
  return enterQuestion({
    skillId, bankVersion: bank.version, revision: saved?.revision ?? 0, requestedLevel, startLevel,
    startedAt: at, seenIds, evidence, attempts: [],
    ...(target ? {
      targetTopicId: target.id, targetLimit: Math.min(entryCheck ? 1 : confirmationCount, fresh.length),
      generalStartLevel: nextStartLevel(questions, saved, previousLevel),
    } : {}),
    ...(entryCheck ? { purpose: entryCheck.purpose } : {}),
  }, question);
}

function startGrammarRecheck(bank, questions, saved, at, target, previousLevel, reveals, assignment) {
  const pair = target && grammarRecheckQuestions(bank.questions, target.id, assignment[0]);
  if (!pair || assignment.length !== pair.length || !pair.every((question, index) => question.id === assignment[index])) return null;
  const evidence = supportedEvidence(questions, saved?.evidence);
  const seenIds = [...new Set([...(saved?.seenIds ?? []), ...evidence.map(item => item.exerciseId)])];
  if (pair.some(question => seenIds.includes(question.id) ||
      !recoveryProbeEligibility(question, evidence, reveals, new Date(at), 'grammar-recheck').eligible)) return null;
  return enterQuestion({
    skillId: 'grammar', bankVersion: bank.version, revision: saved?.revision ?? 0, requestedLevel: target.level, startLevel: target.level,
    startedAt: at, seenIds, evidence, attempts: [], targetTopicId: target.id, targetLimit: confirmationCount,
    generalStartLevel: nextStartLevel(questions, saved, previousLevel), grammarRecheckIds: [...assignment],
  }, pair[0]);
}

function startVoiceDelayed(bank, questions, saved, skillId, at, target, previousLevel, assignment) {
  if (!target || assignment?.bankVersion !== bank.version || assignment.topicId !== target.id ||
      assignment.skillId !== skillId || !isVoiceDelayedPair(bank, target.id, skillId, assignment.questionIds) ||
      typeof assignment.dueAt !== 'string' || !(Date.parse(assignment.dueAt) <= Date.parse(at))) return null;
  const evidence = supportedEvidence(questions, saved?.evidence);
  const seenIds = [...new Set([...(saved?.seenIds ?? []), ...evidence.map(item => item.exerciseId)])];
  if (assignment.questionIds.some(id => seenIds.includes(id) || saved?.voiceDelayedQuestionIds?.includes(id))) return null;
  const voiceDelayedQuestionIds = [...assignment.questionIds];
  return enterQuestion({
    skillId, bankVersion: bank.version, revision: saved?.revision ?? 0, requestedLevel: target.level, startLevel: target.level,
    startedAt: at, seenIds, evidence, attempts: [], targetTopicId: target.id, targetLimit: confirmationCount,
    generalStartLevel: nextStartLevel(questions, saved, previousLevel), purpose: voiceDelayedPurpose, voiceDelayedQuestionIds,
  }, bank.questions.get(voiceDelayedQuestionIds[0]));
}

function probeResult(question, state, status, at, answer, skipReason) {
  const spokenReview = question.spoken && status === 'review';
  const probe = {
    exerciseId: question.id, topicId: question.topicId, level: question.level, status, practice: state.practice, at,
    ...(question.pairedProbeId ? { bankVersion: state.bankVersion } : {}),
    ...(state.targetTopicId ? { topicCheck: true } : {}),
    ...(state.purpose ? { purpose: state.purpose } : {}),
    ...(status === 'review' && !spokenReview ? { reviewAnswer: answer.trim() } : {}),
    ...(status === 'skipped' && skipReason === 'recognition' ? { skipReason } : {}),
  };
  // A reserved question must not expose a key or change projections during a pair.
  if (state.purpose === voiceDelayedPurpose || state.grammarRecheckIds) {
    return { ...state, step: 'feedback', attempts: [...state.attempts, probe], feedback: probe };
  }
  const assessed = status === 'correct' || status === 'incorrect';
  const feedback = {
    ...probe, source: question.source,
    ...(typeof answer === 'string' && hasClockNotationPolicy(question.id) ? {
      assessment: { entered: answer, status, issues: status === 'correct' ? guidedPhraseIssues(answer, question.answers) : [] },
    } : {}),
    ...(spokenReview ? { explanation: 'Реплика сохранена для сверки.' } :
      status !== 'skipped' && { explanation: question.explanation, expected: question.answers[0] }),
    ...(assessed && question.audio ? { transcript: question.audio.transcript } : {}),
  };
  const evidence = [...state.evidence];
  if (!state.practice && assessed) evidence.push(probe);
  // A skip or an unscored spoken answer reveals no key, so a later run can still assess this probe.
  const seenIds = (status === 'skipped' || spokenReview) && !state.practice
    ? state.seenIds.filter(id => id !== question.id) : state.seenIds;
  return { ...state, step: 'feedback', attempts: [...state.attempts, probe], feedback, evidence, seenIds };
}

function bandCounts(attempts) {
  return levels.flatMap(level => {
    const probes = attempts.filter(item => item.level === level);
    if (!probes.length) return [];
    const review = probes.filter(item => item.status === 'review').length;
    const recognition = probes.filter(item => item.skipReason === 'recognition').length;
    return [{
      level,
      correct: probes.filter(item => !item.practice && item.status === 'correct').length,
      incorrect: probes.filter(item => !item.practice && item.status === 'incorrect').length,
      skipped: probes.filter(item => item.status === 'skipped').length,
      ...(review ? { review } : {}),
      ...(recognition ? { recognition } : {}),
      practiceCorrect: probes.filter(item => item.practice && item.status === 'correct').length,
      practiceIncorrect: probes.filter(item => item.practice && item.status === 'incorrect').length,
    }];
  });
}

function grammarScope(level, lesson, prefix, groups) {
  const forms = Object.freeze(Object.entries(groups).map(([id, suffixes]) =>
    Object.freeze({ id, probeIds: Object.freeze(suffixes.map(suffix => prefix + suffix)) })));
  const formByProbe = new Map(forms.flatMap(({ id, probeIds }) => probeIds.map(probeId => [probeId, id])));
  const rechecks = new Map(forms.map(({ id }) =>
    [id, ['01', '02'].map(suffix => 'grammar-minna-' + lesson + '-' + id + '-' + suffix)]));
  const formByRecheck = new Map([...rechecks].flatMap(([formId, ids]) => ids.map(id => [id, formId])));
  return { level, forms, formByProbe, rechecks, formByRecheck };
}

const grammarRecoveryScopes = new Map([
  ['n5-wishes-and-purpose', grammarScope('N5', 13, 'recovery-n5-wishes-grammar-', {
    'item-action': ['item-and-action'],
    purpose: ['trip-for-lunch', 'trip-for-a-friend'],
    'question-negative': ['question-and-negative'],
  })],
  ['n4-requests-help-and-actions', grammarScope('N4', 14, 'recovery-n4-minna-14-grammar-', {
    request: ['01'],
    offer: ['02', '04'],
    ongoing: ['03'],
  })],
  ['n4-permission-and-state', grammarScope('N4', 15, 'recovery-n4-minna-15-grammar-', {
    permission: ['01'],
    prohibition: ['02'],
    state: ['03', '04'],
  })],
  ['n4-sequences-and-descriptions', grammarScope('N4', 16, 'recovery-n4-minna-16-grammar-', {
    sequence: ['01'],
    after: ['02'],
    part: ['03'],
    attributes: ['04'],
  })],
  ['n4-negative-requests-and-obligations', grammarScope('N4', 17, 'recovery-n4-minna-17-grammar-', {
    refrain: ['01'],
    obligation: ['02'],
    optional: ['03'],
    deadline: ['04'],
  })],
]);

export const grammarRecoveryTopicIds = Object.freeze([...grammarRecoveryScopes.keys()]);

const grammarRecheckIds = new Set([...grammarRecoveryScopes.values()].flatMap(scope => [...scope.formByRecheck.keys()]));

export function isGrammarRecheckId(id) {
  return grammarRecheckIds.has(id);
}

export function grammarRecoveryForms(topicId) {
  return grammarRecoveryScopes.get(topicId)?.forms ?? [];
}

export function grammarRecheckQuestions(bankQuestions, topicId, probeId) {
  const scope = grammarRecoveryScopes.get(topicId);
  const formId = scope?.formByProbe.get(probeId) ?? scope?.formByRecheck.get(probeId);
  const questions = scope?.rechecks.get(formId)?.map(id => bankQuestions.get(id));
  if (questions?.every((question, index) => question?.topicId === topicId && question.level === scope.level &&
      question.skillId === 'grammar' && question.independentOnly === true &&
      question.kind === (index === 0 ? 'choice' : 'input'))) return questions;
}

function* grammarFormVerdicts(scope, topicId, evidence) {
  // The written answer may resolve an old miss only as part of a passed pair.
  const passedChoice = new Set();
  for (const answer of evidence) {
    const { exerciseId, level, practice, status } = answer;
    if (answer.topicId !== topicId || level !== scope.level || practice !== false) continue;
    const formId = scope.formByProbe.get(exerciseId);
    if (formId && ['correct', 'incorrect'].includes(status)) {
      yield [formId, answer];
      continue;
    }
    const recheckForm = scope.formByRecheck.get(exerciseId);
    if (!recheckForm) continue;
    if (exerciseId === scope.rechecks.get(recheckForm)[0]) {
      if (status === 'correct') passedChoice.add(recheckForm);
    } else if (status === 'correct' && passedChoice.has(recheckForm)) {
      yield [recheckForm, answer];
    }
  }
}

export function grammarRecoveryConfirmedForms(topicId, evidence) {
  const scope = grammarRecoveryScopes.get(topicId);
  const confirmed = new Set();
  if (scope) for (const [formId, answer] of grammarFormVerdicts(scope, topicId, evidence)) {
    if (answer.status === 'correct') confirmed.add(formId);
    else confirmed.delete(formId);
  }
  return confirmed;
}

// Only graded independent answers go into this view. A later practice answer
// or a completed pair must not overwrite evidence for another construction.
export function grammarRecoveryResults(topicId, evidence) {
  const scope = grammarRecoveryScopes.get(topicId);
  if (!scope) return;
  const answers = new Map();
  for (const answer of evidence) {
    if (answer.topicId === topicId && answer.level === scope.level && answer.practice === false &&
        (scope.formByProbe.has(answer.exerciseId) || scope.formByRecheck.has(answer.exerciseId)) &&
        ['correct', 'incorrect'].includes(answer.status)) {
      answers.set(answer.exerciseId, answer.status);
    }
  }
  if (!answers.size) return;
  return scope.forms.map(({ id, probeIds }) => {
    const graded = [...probeIds, ...scope.rechecks.get(id)].filter(key => answers.has(key));
    return { id, answered: graded.length, correct: graded.filter(key => answers.get(key) === 'correct').length };
  });
}

export function grammarRecoveryErrors(topicId, evidence) {
  const scope = grammarRecoveryScopes.get(topicId);
  if (!scope) return [];
  const pending = new Map();
  for (const [formId, answer] of grammarFormVerdicts(scope, topicId, evidence)) {
    if (answer.status === 'incorrect') pending.set(formId, answer);
    else pending.delete(formId);
  }
  return [...pending.values()];
}

function topicRecommendations(bank, questions, evidence, { highestSupportedLevel, startLevel, targetTopicId }) {
  const latest = new Map(evidence.map(item => [item.topicId, item.status]));
  const availableTopics = new Set(questions.map(question => question.topicId));
  const inScope = id => targetTopicId === undefined || id === targetTopicId;
  const describe = (topicId, reason) => {
    const { level, title, lessonId } = bank.topics.get(topicId);
    return { topicId, level, title, lessonId, reason };
  };
  const uncheckedTopics = [...availableTopics].filter(id => inScope(id) && !latest.has(id)).map(id => describe(id, 'unchecked'));
  if (questions[0]?.skillId === 'grammar') {
    for (const topicId of grammarRecoveryTopicIds) {
      if (latest.has(topicId) && grammarRecoveryErrors(topicId, evidence).length) latest.set(topicId, 'incorrect');
    }
  }
  const gaps = [...latest].filter(([id, status]) => inScope(id) && status === 'incorrect').map(([id]) => id);
  const prerequisiteTopics = [];
  const recommendedBlocks = [];
  const recommended = new Set();
  const prerequisites = new Set();
  for (const gap of gaps) {
    for (const id of prerequisiteIds(bank, gap)) {
      if (!bank.topics.has(id) || latest.get(id) === 'correct' || prerequisites.has(id)) continue;
      prerequisites.add(id);
      const info = describe(id, availableTopics.has(id) ? 'prerequisite' : 'uncovered-prerequisite');
      prerequisiteTopics.push(info);
      if (!recommended.has(id) && (info.lessonId || availableTopics.has(id))) {
        recommended.add(id);
        recommendedBlocks.push(info);
      }
    }
    if (!recommended.has(gap)) {
      recommended.add(gap);
      recommendedBlocks.push(describe(gap, 'gap'));
    }
  }
  if (!recommendedBlocks.length) {
    const continuationLevel = highestSupportedLevel ?? startLevel;
    const next = uncheckedTopics.find(item => item.level === continuationLevel) ??
      uncheckedTopics.find(item => rank(item.level) > rank(continuationLevel));
    if (next) {
      recommendedBlocks.push({ ...next, reason: 'further-check' });
    } else if (highestSupportedLevel) {
      const practiced = [...latest].find(([id, status]) => status === 'correct' && bank.topics.get(id).level === highestSupportedLevel);
      if (practiced) recommendedBlocks.push(describe(practiced[0], 'continue'));
    }
  }
  return { uncheckedTopics, prerequisiteTopics, recommendedBlocks };
}

function resultFor(bank, questions, state, completedAt) {
  const { skillId, startedAt, requestedLevel, startLevel, attempts, evidence } = state;
  const targetTopic = targetTopicFor(bank, state);
  const generalEvidence = evidence.filter(item => !item.topicCheck);
  const highestSupportedLevel = targetTopic ? null : highestSupported(generalEvidence);
  return {
    skillId, bankVersion: bank.version, startedAt, completedAt, requestedLevel, startLevel,
    ...(targetTopic ? { targetTopic } : {}),
    highestSupportedLevel,
    checkedBands: bandCounts(attempts),
    evidenceBands: targetTopic ? [] : bandCounts(generalEvidence).map(({ level, correct, incorrect }) => ({ level, correct, incorrect })),
    ...coverage(questions), ...topicRecommendations(bank, questions, evidence, {
      highestSupportedLevel, startLevel, targetTopicId: targetTopic?.id,
    }), attempts,
    uncoveredTopics: uncoveredTopics(bank, questions, skillId),
    finishReason: attempts.length === (targetTopic ? state.targetLimit : runLimit) ? 'limit' : 'bank-boundary',
  };
}

function finishVoiceDelayed(bank, questions, state, completedAt) {
  const { skillId, startedAt, requestedLevel, startLevel, attempts } = state;
  const summary = {
    skillId, bankVersion: bank.version, startedAt, completedAt, requestedLevel, startLevel,
    targetTopic: targetTopicFor(bank, state), purpose: voiceDelayedPurpose,
    voiceDelayedOutcome: attempts.length === confirmationCount && attempts.every(item => item.status === 'correct')
      ? 'passed' : 'failed',
    highestSupportedLevel: null, checkedBands: bandCounts(attempts), evidenceBands: [],
    ...coverage(questions), uncheckedTopics: [], prerequisiteTopics: [], recommendedBlocks: [], uncoveredTopics: [],
    attempts, finishReason: 'limit',
  };
  return { state: { ...state, step: 'complete', feedback: null, exerciseId: null, result: summary }, summary };
}

export function applyRecoveryAction(bank, saved, input, now = new Date(), previousLevel, spokenResult,
  reveals = stateReveals(saved), entryCheck, voiceDelayedAssignment, grammarRecheckAssignment) {
  if (!(now instanceof Date) || !Number.isFinite(now.getTime()) || !input || typeof input.skillId !== 'string' ||
      (saved && saved.skillId !== input.skillId)) return null;
  const { skillId, action, level, topicId, exerciseId, answer, skipReason } = input;
  const questions = skillQuestions(bank, skillId);
  const state = saved?.bankVersion === bank.version ? saved : null;
  const { step, availableAt } = recoveryView(bank, saved, skillId, previousLevel, now, reveals);
  const at = now.toISOString();

  if (voiceDelayedAssignment !== undefined && (action !== 'start' || entryCheck)) return null;
  if (grammarRecheckAssignment !== undefined && (action !== 'start' || skillId !== 'grammar' ||
      voiceDelayedAssignment !== undefined || entryCheck || !Array.isArray(grammarRecheckAssignment))) return null;
  if (action === 'start' && (grammarRecheckAssignment !== undefined || saved?.grammarRecheckIds) &&
      ['question', 'feedback'].includes(saved?.step)) return null;
  if (action === 'start' && (voiceDelayedAssignment !== undefined || saved?.purpose === voiceDelayedPurpose) &&
      ['question', 'feedback'].includes(saved?.step)) return null;
  if (action === 'start' && ['intro', 'complete', 'unavailable'].includes(step)) {
    if (level != null && !levels.includes(level)) return null;
    const target = topicId === undefined ? null : bank.topics.get(topicId);
    if (topicId !== undefined && (!target || target.level !== level || !target.skillIds?.includes(skillId))) return null;
    if (voiceDelayedAssignment !== undefined) {
      const fresh = startVoiceDelayed(bank, questions, saved, skillId, at, target, previousLevel, voiceDelayedAssignment);
      return fresh ? { state: fresh } : null;
    }
    if (input.purpose === voiceDelayedPurpose || entryCheck?.purpose === voiceDelayedPurpose) return null;
    if (grammarRecheckAssignment !== undefined) {
      const fresh = startGrammarRecheck(bank, questions, saved, at, target, previousLevel, reveals, grammarRecheckAssignment);
      return fresh ? { state: fresh } : null;
    }
    const fresh = startRun(bank, questions, saved, skillId,
      level ?? nextStartLevel(questions, saved, previousLevel), at, target, previousLevel, reveals, entryCheck);
    return fresh ? { state: fresh } : null;
  }
  if (action === 'advance' && step === 'feedback') {
    if (state.purpose === voiceDelayedPurpose) {
      const { attempts, voiceDelayedQuestionIds } = state;
      return attempts.length < confirmationCount
        ? { state: enterQuestion(state, bank.questions.get(voiceDelayedQuestionIds[attempts.length])) }
        : finishVoiceDelayed(bank, questions, state, at);
    }
    if (state.grammarRecheckIds) {
      if (state.attempts.length < confirmationCount) {
        const next = bank.questions.get(state.grammarRecheckIds[state.attempts.length]);
        return { state: enterQuestion(state, next) };
      }
      const completed = { ...state, evidence: [...state.evidence, ...state.attempts] };
      const summary = resultFor(bank, questions, completed, at);
      return { state: { ...completed, step: 'complete', feedback: null, exerciseId: null, result: summary }, summary };
    }
    const limit = state.targetTopicId ? state.targetLimit : runLimit;
    const closed = state.feedback;
    const updatedReveals = typeof closed.expected === 'string' || closed.exerciseId === recoveryKanaQuestionRevealId
      ? [...reveals, { exerciseId: closed.exerciseId, at }] : reveals;
    const next = state.attempts.length < limit && chooseNext(bank, questions.filter(question =>
      (state.targetTopicId || !question.kanaStage) &&
      recoveryProbeEligibility(question, state.evidence, updatedReveals, now).eligible), state);
    if (next) return { state: enterQuestion(state, next) };
    const summary = resultFor(bank, questions, state, at);
    return { state: { ...state, step: 'complete', feedback: null, exerciseId: null, result: summary }, summary };
  }
  if (step !== 'question' || availableAt || exerciseId !== state.exerciseId ||
      !['answer', 'skip', 'speak'].includes(action)) return null;
  const question = bank.questions.get(exerciseId);
  if (action === 'speak') {
    if (!question.spoken || typeof spokenResult !== 'boolean' && spokenResult !== 'review') return null;
    const status = spokenResult === 'review' ? 'review' : spokenResult ? 'correct' : 'incorrect';
    return { state: probeResult(question, state, status, at) };
  }
  if (action === 'answer' && question.spoken) return null;
  const status = action === 'answer' ? gradeRecoveryPractice(question, answer) : 'skipped';
  return status === null ? null : { state: probeResult(question, state, status, at, answer,
    action === 'skip' && question.spoken ? skipReason : undefined) };
}
