import { remainingGuidedAnswers } from './lesson-route-flow.mjs';
import { grammarRecoveryConfirmedForms, grammarRecoveryForms, grammarRecoveryResults, isGrammarRecheckId,
  recoveryKanaRoleProgress, recoveryProbeEligibility, supportsKanaFollowUps } from './recovery-flow.mjs';
import { recoveryPracticeKey } from './recovery-practice.mjs';
import { grammarRecoveryRecheck, grammarRecoveryRepair, recoveryErrorRepaired } from './recovery-next-step.mjs';

function hasListeningAudio(exercise) {
  const { audio } = exercise ?? {};
  return exercise?.kind === 'choice' && typeof audio?.url === 'string' && audio.url.startsWith('/audio/') &&
    Number.isSafeInteger(audio.durationMs) && audio.durationMs > 0;
}

function practiceInfo(block, skillId, voiceAvailable) {
  if (!block) return null;
  const mode = skillId === 'speaking' ? 'speaking' : skillId === 'listening' ? 'audio' : 'text';
  const available = mode === 'audio' ? hasListeningAudio(block.exercise) : mode !== 'speaking' || Boolean(voiceAvailable);
  return { id: block.id, title: block.title, mode, available };
}

function pairStatus(probes, answers, latestPractice) {
  if (!probes.size) return 'uncovered';
  const latest = answers.at(-1);
  if (latest?.status === 'incorrect') {
    return recoveryErrorRepaired(latestPractice, latest.at) ? 'recheck' : 'practice';
  }
  return latest?.status === 'correct' && answers.at(-2)?.status === 'correct' ? 'confirmed' : 'check';
}

function measuredWorkload(count, pace) {
  const { samples = 0, days = 0, estimate } = pace ?? {};
  return { count, samples, days, estimate: count && estimate ? {
    medianMs: estimate.medianMs * count,
    lowerMs: estimate.lowerMs * count,
    upperMs: estimate.upperMs * count,
  } : null };
}

function projectLessonWork(topics, { course, lessonRoutes, progress, guidedStates, transfers, topicTransfers }, pace) {
  const lessons = new Map(course.lessons.map(lesson => [lesson.id, lesson]));
  const solved = new Set(progress.solved);
  const attempted = new Set(progress.attempted);
  const completed = new Set(progress.completed);
  const linked = new Map();
  const topicChecks = new Map();
  const counts = { ordinary: 0, guided: 0, delayed: 0, legacyDelayed: 0, topicDelayed: 0 };

  for (const { id: topicId, lessonId } of topics) {
    const topicSchedule = topicTransfers?.get(topicId);
    if (topicSchedule) {
      const { exerciseId: id, title, status, dueAt } = topicSchedule;
      topicChecks.set(topicId, { id, title, status, dueAt, mode: 'recovery' });
      if (status === 'waiting' || status === 'due') counts.topicDelayed++;
    }

    const lesson = lessons.get(lessonId);
    if (!lesson || linked.has(lessonId)) continue;
    const { id, title, exercises } = lesson;
    const route = lessonRoutes.get(id);
    const saved = guidedStates.get(id);
    const guidedStarted = Boolean(saved?.step && saved.step !== 'intro');
    const ordinaryRemaining = exercises.filter(exercise => !solved.has(exercise.id)).length;
    const ordinaryComplete = completed.has(id) || ordinaryRemaining === 0;
    const ordinaryStarted = progress.lastLesson === id || exercises.some(exercise => attempted.has(exercise.id));
    const guided = route && (guidedStarted || !ordinaryComplete && !ordinaryStarted);
    const mode = guided ? 'guided' : 'ordinary';
    const complete = guided ? saved?.step === 'complete' || Boolean(saved?.completedAt) : ordinaryComplete;
    const started = guided ? guidedStarted : ordinaryStarted;
    const status = complete ? 'complete' : started ? 'started' : 'new';
    const remainingAnswers = complete ? 0 : guided ? remainingGuidedAnswers(route, saved) : ordinaryRemaining;
    counts[mode] += remainingAnswers;

    const scheduled = transfers.get(id);
    const transfer = scheduled ? {
      id: scheduled.exerciseId, title: scheduled.title,
      mode: scheduled.lessonRoute ? 'guided' : 'ordinary',
      status: scheduled.status, dueAt: scheduled.dueAt,
    } : null;
    if (transfer?.status === 'due' || transfer?.status === 'waiting') {
      counts[transfer.mode === 'guided' ? 'delayed' : 'legacyDelayed']++;
    }
    linked.set(id, { lesson: { id, title, mode, status, remainingAnswers }, transfer });
  }

  return { linked, topicChecks, workload: {
    ordinary: measuredWorkload(counts.ordinary, pace.find(row => row.kind === 'lesson')),
    guided: measuredWorkload(counts.guided, pace.find(row => row.kind === 'guided')),
    delayed: measuredWorkload(counts.delayed, pace.find(row => row.kind === 'delayed')),
    legacyDelayed: counts.legacyDelayed,
    topicDelayed: counts.topicDelayed,
    topicDelayedTime: measuredWorkload(counts.topicDelayed, pace.find(row => row.kind === 'topicDelayed')),
  } };
}

export function buildLevelWorkload({ level, questions, practice, getEvidence, getPractice, voiceAvailable, dueCards, pace,
  lessonWork, probeEligibility, getVoiceDelayed, practiceForError = block => block, now = new Date() }) {
  const probesByPair = new Map();
  const requiredForms = new Set();
  const byId = new Map();
  for (const question of questions) {
    if (question.level !== level.id || question.skillId === 'listening' && !hasListeningAudio(question) ||
        question.skillId === 'speaking' && question.spoken !== true) continue;
    const key = recoveryPracticeKey(question.topicId, question.skillId);
    if (!probesByPair.has(key)) probesByPair.set(key, new Set());
    probesByPair.get(key).add(question.id);
    byId.set(question.id, question);
    if (question.pairedProbeId && !question.kanaStage) requiredForms.add(question.id);
  }
  const cachedEvidence = new Map();
  const lessons = lessonWork ? projectLessonWork(level.topics, lessonWork, pace) : null;
  const summary = { confirmed: 0, check: 0, practice: 0, recheck: 0, uncovered: 0 };
  const counts = { text: 0, audio: 0, speaking: 0, unavailable: 0 };
  let checks = 0;
  let audioChecks = 0;
  let speakingChecks = 0;
  let unavailableSpeakingChecks = 0;
  const topics = level.topics.map(topic => ({
    id: topic.id, title: topic.title,
    ...(lessons ? lessons.linked.get(topic.lessonId) ?? { lesson: null, transfer: null } : {}),
    ...(lessons ? { topicTransfer: lessons.topicChecks.get(topic.id) ?? null } : {}),
    skills: topic.skills.map(skill => {
      if (!cachedEvidence.has(skill.id)) {
        const history = getEvidence(skill.id);
        cachedEvidence.set(skill.id, { ...history, reviewed: new Set(history.reviewedIds) });
      }
      const { evidence, reviewed, activeTopicId, activeExerciseId, activeGrammarCheck, activeGrammarRecheck,
        activeRepairTopicIds = [], reveals = [] } = cachedEvidence.get(skill.id);
      const key = recoveryPracticeKey(topic.id, skill.id);
      const probes = probesByPair.get(key) ?? new Set();
      const answers = new Map();
      const pairEvidence = [];
      for (const answer of evidence) {
        if (answer.practice !== false || answer.topicId !== topic.id || answer.level !== level.id ||
            !probes.has(answer.exerciseId) || !['correct', 'incorrect'].includes(answer.status)) continue;
        pairEvidence.push(answer);
        if (isGrammarRecheckId(answer.exerciseId)) continue;
        // Moving a repeated answer to the end preserves the order of the selected latest answers.
        answers.delete(answer.exerciseId);
        answers.set(answer.exerciseId, answer);
      }
      const history = [...answers.values()];
      const grammarForms = skill.id === 'grammar' ? grammarRecoveryForms(topic.id) : [];
      const confirmedGrammarForms = grammarForms.length ? grammarRecoveryConfirmedForms(topic.id, pairEvidence) : null;
      const missingGrammarForms = grammarForms.filter(({ id }) => !confirmedGrammarForms.has(id));
      const base = practice.get(key);
      const repairCheckActive = activeRepairTopicIds.includes(topic.id);
      const repair = repairCheckActive ? undefined : grammarRecoveryRepair(base, pairEvidence, { practiceForError, getPractice });
      const block = repairCheckActive ? undefined : repair?.block ?? practiceForError(base, history.at(-1));
      const practiceBlock = practiceInfo(block, skill.id, voiceAvailable);
      const forms = [...probes].filter(id => requiredForms.has(id));
      const correctForms = new Set();
      const delayedForms = new Set();
      for (const id of forms) {
        const probe = byId.get(id);
        const answer = answers.get(id);
        const confirmed = probe.roleId
          ? recoveryKanaRoleProgress(probe, pairEvidence, reveals, now)?.confirmedAt !== undefined
          : answer?.status === 'correct' && answer.bankVersion && answer.bankVersion !== 'recovery-v26';
        if (confirmed) correctForms.add(id);
      }
      for (const answer of history) {
        const probe = byId.get(answer.exerciseId);
        if (probe.kanaStage === 'transfer72h' && correctForms.has(probe.roleId) &&
            answer.status === 'correct' && supportsKanaFollowUps(answer.bankVersion)) delayedForms.add(probe.roleId);
      }
      const hasDelayed = forms.length && [...probes].some(id => byId.get(id).kanaStage === 'transfer72h');
      let freshProbes = 0;
      const freshGrammarProbeIds = grammarForms.length ? new Set() : null;
      let freshRepair = false;
      let availableAt;
      for (const id of probes) {
        if (answers.has(id) || reviewed.has(id) || isGrammarRecheckId(id)) continue;
        const probe = byId.get(id);
        const checkEligibility = probeEligibility ?? (probe.roleId ? recoveryProbeEligibility : undefined);
        const eligibility = checkEligibility?.(probe, evidence, reveals, now);
        if (!eligibility || eligibility.eligible) {
          freshProbes++;
          freshGrammarProbeIds?.add(id);
          if (probe.roleId && probe.kanaStage === 'repair' && eligibility?.eligible) freshRepair = true;
        } else if (eligibility.availableAt && (!availableAt || eligibility.availableAt < availableAt)) {
          availableAt = eligibility.availableAt;
        }
      }
      let status = pairStatus(probes, history, block && !repair ? getPractice(block) : null);
      // In grammar a later independent answer replaces the previous result
      // for that construction even if the previous answer was a miss.
      if (grammarForms.length && !missingGrammarForms.length) status = 'confirmed';
      if (repair) status = repair.repaired ? 'recheck' : 'practice';
      if (repairCheckActive && status !== 'confirmed') status = 'check';
      if (status === 'practice' && freshRepair) status = 'recheck';
      if (status === 'confirmed' && (missingGrammarForms.length || correctForms.size < forms.length ||
          hasDelayed && delayedForms.size < forms.length)) {
        status = 'check';
      }
      summary[status]++;
      if (status === 'practice') counts[practiceBlock?.available ? practiceBlock.mode : 'unavailable']++;
      const needsCheck = status === 'check' || status === 'recheck';
      const speaking = skill.id === 'speaking';
      const activeQuestion = probes.has(activeExerciseId) && !answers.has(activeExerciseId) &&
        !isGrammarRecheckId(activeExerciseId);
      const activeSpeakingQuestion = speaking && activeQuestion;
      const activeGrammarQuestion = grammarForms.length > 0 && activeQuestion;
      const freshForPlan = freshProbes + Number((activeSpeakingQuestion || activeGrammarQuestion) && reviewed.has(activeExerciseId));
      if (activeGrammarQuestion) freshGrammarProbeIds.add(activeExerciseId);
      let target = forms.length ? forms.length - correctForms.size + (hasDelayed ? correctForms.size - delayedForms.size : 0)
        : history.at(-1)?.status === 'correct' ? 1 : 2;
      if (grammarForms.length) {
        // A skipped earlier question is offered again before later forms.
        // Count the ordered steps to each missing form, including that prefix.
        const ordered = [...probes].filter(id => freshGrammarProbeIds.has(id) && id !== activeExerciseId);
        if (activeGrammarQuestion) ordered.unshift(activeExerciseId);
        target = Math.max(0, ...missingGrammarForms.map(form =>
          ordered.findIndex(id => form.probeIds.includes(id)) + 1));
      }
      const ongoing = activeGrammarRecheck?.topicId === topic.id ? activeGrammarRecheck : null;
      // The active pair is excluded by reviewedIds from its first displayed question.
      const reserve = (ongoing || repair?.repaired && !activeGrammarCheck) && grammarRecoveryRecheck(byId, base,
        { evidence, reviewedIds: reviewed, reveals }, { practiceForError, getPractice, now });
      const reserveRemaining = ongoing ? ongoing.remaining + (reserve?.remaining ?? 0) : reserve?.remaining;
      availableAt ??= reserve?.availableAt;
      const remaining = reserveRemaining ?? (needsCheck ? Math.min(freshForPlan, target) : Number(activeSpeakingQuestion));
      if (speaking) {
        if (voiceAvailable) speakingChecks += remaining;
        else unavailableSpeakingChecks += remaining;
      } else if (skill.id === 'listening') audioChecks += remaining;
      else checks += remaining;
      const voiceDelayed = getVoiceDelayed?.(topic.id, skill.id);
      const grammarResults = skill.id === 'grammar' && !repairCheckActive && activeTopicId !== topic.id &&
        grammarRecoveryResults(topic.id, pairEvidence);
      return { id: skill.id, title: skill.title, status, freshProbes: reserveRemaining ?? freshProbes, practice: practiceBlock,
        ...(grammarResults ? { grammarResults } : {}),
        ...(voiceDelayed ? { voiceDelayed } : {}),
        ...(availableAt ? { availableAt } : {}),
        ...(forms.length ? { forms: { correct: correctForms.size, total: forms.length },
          ...(hasDelayed ? { transferForms: delayedForms.size } : {}) } : {}),
        ...(activeTopicId === topic.id || activeSpeakingQuestion || repairCheckActive ? { activeCheck: true } : {}),
        ...(speaking ? { checkAvailable: Boolean(voiceAvailable) } : {}) };
    }),
  }));
  const { text, ...otherCounts } = counts;
  return {
    level: level.id, summary, topics,
    workload: {
      text: measuredWorkload(text, pace.find(row => row.kind === 'skillPractice')),
      checks: measuredWorkload(checks, pace.find(row => row.kind === 'recoveryCheck')),
      audioChecks: measuredWorkload(audioChecks, pace.find(row => row.kind === 'listeningCheck')),
      audioPractice: measuredWorkload(counts.audio, pace.find(row => row.kind === 'listeningPractice')),
      audioChecksTotal: measuredWorkload(audioChecks, pace.find(row => row.kind === 'listeningCheckTotal')),
      audioPracticeTotal: measuredWorkload(counts.audio, pace.find(row => row.kind === 'listeningPracticeTotal')),
      speakingChecks: measuredWorkload(speakingChecks, pace.find(row => row.kind === 'speakingCheck')),
      speakingPractice: measuredWorkload(counts.speaking, pace.find(row => row.kind === 'speakingPractice')),
      unavailableSpeakingChecks,
      cards: measuredWorkload(dueCards, pace.find(row => row.kind === 'cards')),
      ...otherCounts,
      ...(lessons ? { lessons: lessons.workload } : {}),
    },
  };
}

export { buildLevelWorkload as buildN5Workload };
