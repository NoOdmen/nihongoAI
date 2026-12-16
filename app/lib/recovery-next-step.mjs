import { grammarRecheckQuestions, grammarRecoveryErrors, grammarRecoveryForms, grammarRecoveryTopicIds,
  isGrammarRecheckId, isTransitionReserve, recoveryKanaTopicId, recoveryProbeEligibility,
  selectRecoveryKanaFollowUp } from './recovery-flow.mjs';
import { recoveryPracticeKey } from './recovery-practice.mjs';

function time(value) {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : -Infinity;
}

export const n4EntryPurpose = 'n4-entry';
export const n4EntryPrerequisite = 'n5-actions-and-invitations';
// Reviewed applications of Minna I (2nd ed.) 4–6 and 10. New bank items
// require separate review before they can become a prerequisite.
const entryFallback = {
  reading: ['recovery-n5-invitation-reading-kitchen', 'recovery-n5-invitation-reading-pingpong', 'recovery-n5-invitation-reading-picnic'],
  listening: ['recheck-listen-cookout', 'listen-minna-invitation-read', 'listen-minna-invitation-drawing'],
  writing: ['recovery-n5-invitation-writing-read-on-terrace', 'recovery-n5-invitation-writing-invite-tennis',
    'recovery-n5-invitation-writing-agree-to-rest'],
};
const n4EntrySkills = new Map([
  ['reading', 'чтение короткого сообщения'],
  ['listening', 'понимание реплики на слух'],
  ['writing', 'самостоятельный письменный ответ'],
]);

export function isN4EntryScope(skillId, level, topicId) {
  return level === 'N5' && topicId === n4EntryPrerequisite && n4EntrySkills.has(skillId);
}

export function isN4EntryProbe(question) {
  if (!question || !isN4EntryScope(question.skillId, question.level, question.topicId)) return false;
  if (!isTransitionReserve(question) && !entryFallback[question.skillId].includes(question.id)) return false;
  if (question.skillId === 'writing') {
    // The full-phrase prompts have an empty Japanese stem. Cloze items supply the rest of the answer.
    return question.kind === 'input' && question.ja === '' && !question.spoken;
  }
  return question.skillId === 'reading' || (question.skillId === 'listening' && Boolean(question.audio));
}

export function selectN4EntryCheck({ bank, practice, getProgress, getPractice, onlySkill }) {
  const topic = bank.topics.get(n4EntryPrerequisite);
  if (!topic) return null;
  const scope = { topicId: topic.id, level: topic.level };
  let check;
  let exhausted;
  for (const [skillId, skillTitle] of n4EntrySkills) {
    if (onlySkill && onlySkill !== skillId) continue;
    const probes = new Set([...bank.questions.values()]
      .filter(question => question.skillId === skillId && isN4EntryProbe(question)).map(question => question.id));
    const { evidence, reviewedIds } = getProgress(skillId);
    const latest = evidence.findLast(answer => answer.practice === false && answer.topicId === topic.id &&
      answer.level === topic.level && probes.has(answer.exerciseId) &&
      (answer.status === 'incorrect' || answer.status === 'correct' && answer.topicCheck === true &&
        answer.purpose === n4EntryPurpose));
    if (latest?.status === 'correct') continue;
    const title = 'Основа для N4 · ' + skillTitle;
    const fresh = [...probes].some(id => !reviewedIds.has(id) && id !== latest?.exerciseId);
    if (!fresh) {
      exhausted ??= { kind: 'entry-check-exhausted',
        reason: 'Осталось подтвердить ' + skillTitle + '. Для этого нужны новые задания.' };
      continue;
    }
    if (latest?.status === 'incorrect') {
      const block = practice.get(recoveryPracticeKey(topic.id, skillId));
      const result = block && getPractice(block);
      if (block && !(result?.status === 'correct' && Number.isFinite(time(latest.at)) &&
          time(result.createdAt) > time(latest.at))) {
        return { kind: 'recovery-practice', ...scope, skillId, blockId: block.id, title, purpose: n4EntryPurpose,
          reason: 'Отработайте навык после ошибки. Затем план предложит новую самостоятельную пробу.' };
      }
    }
    check ??= { kind: 'recovery-check', ...scope, skillId, title, purpose: n4EntryPurpose,
      action: latest?.status === 'incorrect' ? 'recheck' : 'start',
      reason: latest?.status === 'incorrect' ? 'Проверьте навык на новом задании после разбора.' :
        'Выполните самостоятельное задание перед переходом к теме N4.' };
  }
  return check ?? exhausted ?? { kind: 'entry-check-confirmed' };
}

export function recoveryErrorRepaired(practice, errorAt) {
  const answeredAt = time(errorAt);
  return practice?.status === 'correct' && Number.isFinite(answeredAt) && time(practice.createdAt) >= answeredAt;
}

export function grammarRecoveryRepair(base, evidence, { practiceForError, getPractice }) {
  if (base?.skillId !== 'grammar') return;
  let completed;
  for (const answer of grammarRecoveryErrors(base.topicId, evidence)) {
    const block = practiceForError(base, answer);
    const repaired = recoveryErrorRepaired(getPractice(block), answer.at);
    const assignment = { block, answer, repaired };
    if (!repaired) return assignment;
    completed = assignment;
  }
  return completed;
}

export function grammarRecoveryRecheck(questions, base, { evidence, reviewedIds, reveals = [] },
  { practiceForError, getPractice, now = new Date() }) {
  if (base?.skillId !== 'grammar') return;
  const { topicId } = base;
  const forms = grammarRecoveryForms(topicId);
  if (!forms.length) return;
  const independent = evidence.filter(answer => {
    const question = questions.get(answer.exerciseId);
    return answer.topicId === topicId && answer.practice === false && question?.topicId === topicId &&
      question.level === answer.level && question.skillId === 'grammar';
  });
  const graded = new Set(independent.filter(answer => ['correct', 'incorrect'].includes(answer.status)).map(answer => answer.exerciseId));
  if (!forms.every(form => form.probeIds.every(id => graded.has(id)))) return;

  const consumed = new Set(independent.map(answer => answer.exerciseId));
  let availableAt;
  let questionIds;
  let remaining = 0;
  for (const error of grammarRecoveryErrors(topicId, independent)) {
    const pair = grammarRecheckQuestions(questions, topicId, error.exerciseId);
    if (!pair || pair.some(question => reviewedIds.has(question.id) || consumed.has(question.id)) ||
        !recoveryErrorRepaired(getPractice(practiceForError(base, error)), error.at)) continue;
    const eligibility = pair.map(question => recoveryProbeEligibility(question, evidence, reveals, now, 'grammar-recheck'));
    if (eligibility.every(item => item.eligible)) {
      // Only the first pair may be issued. Count the other ready pairs in the workload.
      questionIds ??= pair.map(question => question.id);
      remaining += pair.length;
      continue;
    }
    const opens = eligibility.every(item => item.eligible || item.availableAt)
      ? eligibility.map(item => item.availableAt).filter(Boolean).sort().at(-1) : undefined;
    if (opens && (!availableAt || opens < availableAt)) availableAt = opens;
  }
  if (questionIds) return { questionIds, remaining };
  if (availableAt) return { availableAt };
}

export function selectRecoveryNextStep({ bank, skills, getProgress, practice, getPractice, getVariation,
  practiceForError = block => block, voiceAvailable,
  continuation, resumePurpose, repairBeforeContinuation }) {
  const probesByPair = new Map();
  const availableSkills = new Set();
  for (const question of bank.questions.values()) {
    const topic = bank.topics.get(question.topicId);
    if (topic?.level !== question.level || !topic.skillIds.includes(question.skillId)) continue;
    const key = recoveryPracticeKey(topic.id, question.skillId);
    if (!probesByPair.has(key)) probesByPair.set(key, new Set());
    probesByPair.get(key).add(question.id);
    availableSkills.add(question.skillId);
  }

  const snapshots = new Map();
  let resume = null;
  for (const [skillId, title] of skills) {
    if (!availableSkills.has(skillId) || skillId === 'speaking' && !voiceAvailable) continue;
    const progress = getProgress(skillId);
    // A suspended probe can be resumed from its own screen once the hint expires.
    if (progress.view?.step === 'question' && progress.view.availableAt) continue;
    snapshots.set(skillId, progress);
    const { view, latestAt } = progress;
    if (view?.step !== 'question' && view?.step !== 'feedback') continue;
    if (continuation && view.question?.practice === true) continue;
    if (resumePurpose && view.purpose !== resumePurpose) continue;
    if (!resume || time(latestAt) > time(resume.latestAt)) {
      resume = { skillId, title, latestAt, target: view.targetTopic, purpose: view.purpose };
    }
  }
  if (resume) {
    const { skillId, title, target, purpose } = resume;
    return {
      kind: 'recovery-check', action: 'resume', skillId,
      ...(target ? { topicId: target.id, level: target.level } : {}),
      ...([n4EntryPurpose, 'voice-delayed'].includes(purpose) ? { purpose } : {}),
      title: target?.title ?? title,
      reason: 'Можно вернуться к сохранённому заданию. В плане учтено время для одного ответа.',
    };
  }
  if (continuation && !repairBeforeContinuation) return continuation;

  const latestByPair = new Map();
  const answeredByPair = new Map();
  for (const [skillId, { evidence }] of snapshots) {
    for (const answer of evidence) {
      const { topicId, exerciseId, level, status, at } = answer;
      if (answer.practice !== false || status !== 'correct' && status !== 'incorrect') continue;
      const key = recoveryPracticeKey(topicId, skillId);
      if (level !== bank.topics.get(topicId)?.level || !probesByPair.get(key)?.has(exerciseId)) continue;
      if (!answeredByPair.has(key)) answeredByPair.set(key, new Set());
      answeredByPair.get(key).add(exerciseId);
      const previous = latestByPair.get(key);
      const answeredAt = time(at);
      if (!previous || answeredAt >= previous.answeredAt) {
        latestByPair.set(key, { topicId, skillId, status, exerciseId, at, answeredAt, key });
      }
    }
  }

  const grammarEvidence = snapshots.get('grammar')?.evidence ?? [];
  const grammarRepairs = new Map();
  for (const topicId of grammarRecoveryTopicIds) {
    const key = recoveryPracticeKey(topicId, 'grammar');
    const probes = probesByPair.get(key);
    if (!probes) continue;
    const repair = grammarRecoveryRepair(practice.get(key), grammarEvidence.filter(answer => probes.has(answer.exerciseId)),
      { practiceForError, getPractice });
    if (!repair) continue;
    const { answer } = repair;
    grammarRepairs.set(key, repair.block);
    latestByPair.set(key, { ...answer, skillId: 'grammar', answeredAt: time(answer.at), key });
  }
  const gaps = [...latestByPair.values()].filter(answer => answer.status === 'incorrect')
    .sort((a, b) => b.answeredAt - a.answeredAt);
  const kanaKey = recoveryPracticeKey(recoveryKanaTopicId, 'kana');
  const kanaStep = readyKanaFollowUp(bank, probesByPair.get(kanaKey), snapshots.get('kana'), answeredByPair.get(kanaKey));
  let variation;
  for (const gap of gaps) {
    const { key, topicId, skillId, at } = gap;
    if (!continuation && key === kanaKey && kanaStep) return kanaStep;
    const block = grammarRepairs.get(key) ?? practiceForError(practice.get(key), gap);
    if (!block || (continuation && block !== repairBeforeContinuation)) continue;
    const result = getPractice(block);
    if (recoveryErrorRepaired(result, at)) {
      const history = snapshots.get(skillId);
      const { reviewedIds } = history;
      const usedIds = answeredByPair.get(key);
      const fresh = [...probesByPair.get(key)].some(id => !isGrammarRecheckId(id) && !reviewedIds.has(id) && !usedIds.has(id));
      const recheck = !fresh && grammarRepairs.has(key) && grammarRecoveryRecheck(bank.questions, practice.get(key),
        { ...history, reviewedIds }, { practiceForError, getPractice });
      if (!fresh && !recheck?.questionIds) {
        variation ??= getVariation?.(block);
        continue;
      }
      const { title, level } = bank.topics.get(topicId);
      return {
        kind: 'recovery-check', action: 'recheck', skillId, topicId, level, title,
        reason: recheck?.questionIds ? 'После отработки предстоят выбор ответа и самостоятельный ввод по той же конструкции.' :
          'После практики можно проверить навык на новом вопросе. В плане учтено время для одного ответа.',
      };
    }
    return {
      kind: 'recovery-practice', blockId: block.id, title: block.title,
      reason: 'В последней самостоятельной проверке по этой теме была ошибка.',
    };
  }

  if (continuation) return continuation;
  if (kanaStep) return kanaStep;
  for (const [skillId, progress] of snapshots) {
    if (!progress.assessed) {
      return {
        kind: 'recovery-check', action: 'start', skillId, title: skills.get(skillId),
        reason: 'У вас ещё нет общей оценки по этому навыку. В плане учтено время для одного ответа.',
      };
    }
  }
  return variation ? {
    kind: 'recovery-practice', action: 'variation', blockId: variation.id, title: variation.title,
    reason: 'Можно закрепить тему на дополнительном задании.',
  } : null;
}

function readyKanaFollowUp(bank, ids, snapshot, usedIds) {
  if (!ids || !snapshot) return null;
  const { reviewedIds } = snapshot;
  const fresh = [...ids].filter(id => !reviewedIds.has(id) && !usedIds?.has(id)).map(id => bank.questions.get(id));
  const probe = selectRecoveryKanaFollowUp(fresh);
  if (!probe) return null;
  const { level, skillId, topicId, kanaStage } = probe;
  return {
    kind: 'recovery-check', action: 'recheck', skillId, topicId, level, title: bank.topics.get(topicId).title,
    reason: kanaStage === 'repair' ? 'Доступна новая самостоятельная проба по кане.' :
      'Доступна отложенная проверка каны в новом контексте.',
  };
}

export function coursePracticeRoute({ topic, written, byTopicSkill, voiceAvailable, writtenOnly = false }) {
  if (!written?.length) return null;
  if (!['N5', 'N4'].includes(topic.level)) return { written, steps: written };
  const listening = byTopicSkill.get(recoveryPracticeKey(topic.id, 'listening'));
  const speaking = byTopicSkill.get(recoveryPracticeKey(topic.id, 'speaking'));
  if (writtenOnly) return { written, steps: written, deferredMedia: [listening, speaking].filter(Boolean) };
  return {
    written,
    steps: [...written, ...(listening ? [listening] : []), ...(speaking && voiceAvailable ? [speaking] : [])],
    ...(speaking && !voiceAvailable ? { unavailableSpeaking: speaking } : {}),
  };
}

export function selectCourseContinuation({ topics, getRoute, blocks, passed, latest, positions, attemptRevision,
  getN4EntryCheck, getCourseFinal, hasPendingCourseFinal, resumeOnly = false }) {
  const firstUnpassed = route => route.findIndex(item => !blocks.has(item.id) || !passed(item));
  function practiceStep(topic, route, index, action) {
    const block = blocks.get(route[index].id);
    const previous = latest(block);
    return {
      kind: 'recovery-practice', action, blockId: block.id, topicId: topic.id,
      level: topic.level, skillId: block.skillId, title: block.title,
      reason: topic.level + ' · ' + topic.title + ' · Блок ' + (index + 1) + ' из ' + route.length + '. ' +
        (previous?.status === 'incorrect' ? 'Вернитесь к разбору и попробуйте ещё раз.' :
          previous?.status === 'review' ? 'Ответ ожидает разбора. Можно попробовать другой вариант.' :
          index || action === 'resume' ? 'Продолжите тему с этого задания.' : 'Перейдите к объяснению и примеру.'),
    };
  }

  function orderedContinuation() {
    const mediaSkills = new Set(['listening', 'speaking']);
    function availableBlock({ id, version }) {
      const block = blocks.get(id);
      return block && (version === undefined || version === block.version) ? block : null;
    }
    const unpassed = item => {
      const block = availableBlock(item);
      return !block || !passed(block);
    };
    const attempted = item => {
      const block = availableBlock(item);
      return block && ['correct', 'incorrect', 'review'].includes(latest(block)?.status);
    };
    let pendingMedia;
    let pendingFinal = false;
    const deferredSkills = new Set();
    for (const { topicIds, ...minna } of positions) {
      const gap = details => pendingMedia ?? ({
        kind: 'course-gap', minna,
        reason: 'Minna no Nihongo · том ' + minna.volume + ' · издание ' + minna.edition + ' · урок ' + minna.lesson +
          '. «' + minna.title + '». ' + details,
      });
      if (!topicIds.length) return gap('Учебная цель для этой позиции ещё не подтверждена.');
      for (const topicId of topicIds) {
        const topic = topics.get(topicId);
        const course = topic && getRoute(topic, true);
        const route = course?.steps;
        if (!route?.length) return gap('Учебные материалы для этой цели пока недоступны.');
        const index = route.findIndex(unpassed);
        if (index >= 0 && !availableBlock(route[index])) return gap('Обязательный учебный блок пока недоступен.');
        const deferred = course.deferredMedia ?? (course.unavailableSpeaking ? [course.unavailableSpeaking] : []);
        for (const block of deferred) {
          if (unpassed(block)) deferredSkills.add(block.skillId);
        }
        const n4Entry = !resumeOnly && topicId === 'n4-requests-help-and-actions';
        if (n4Entry) {
          const check = getN4EntryCheck?.();
          if (!check) return gap('Входные пробы для этой цели пока недоступны.');
          if (check.kind !== 'entry-check-confirmed') return pendingMedia ?? check;
        }
        if (index < 0) {
          pendingFinal ||= Boolean(hasPendingCourseFinal?.(topic));
          const final = getCourseFinal?.(topic, minna);
          if (final) return pendingMedia && !course.written?.some(attempted) ? pendingMedia : final;
          continue;
        }
        const step = practiceStep(topic, route, index, 'course');
        const planned = n4Entry ? { ...step, ...(index === 0 && { purpose: n4EntryPurpose }),
          reason: 'Пройдены входные пробы чтения, аудирования и письма. ' + step.reason } : step;
        const written = course.written ?? route.filter(item => !mediaSkills.has(availableBlock(item)?.skillId ?? item.skillId));
        // A later written answer can anchor continuation while audio remains pending.
        if (mediaSkills.has(step.skillId)) {
          if (written.some(unpassed)) return pendingMedia ?? planned;
          pendingMedia ??= planned;
          continue;
        }
        return !pendingMedia || written.some(attempted) ? planned : pendingMedia;
      }
    }
    const fullSequence = positions.length === 50 && positions.every(({ lesson }, index) => lesson === index + 1);
    if (!fullSequence) return pendingMedia;
    if (pendingMedia) return { ...pendingMedia, ...(resumeOnly && { action: 'resume' }), atCourseEnd: true };
    const remaining = [
      ...(deferredSkills.has('listening') ? ['аудирование'] : []),
      ...(deferredSkills.has('speaking') ? ['говорение'] : []),
      ...(pendingFinal ? ['итоговые задания'] : []),
    ];
    const reached = 'Вы дошли до конца последовательности уроков Minna no Nihongo.';
    return remaining.length ? {
      kind: 'course-follow-up', atCourseEnd: true, reason: reached + ' Остались: ' + remaining.join(', ') + '.',
    } : { kind: 'course-end', atCourseEnd: true, reason: reached };
  }

  if (positions) {
    const ordered = orderedContinuation();
    if (!resumeOnly || ordered?.atCourseEnd) return ordered;
  }

  let latestRevision = 0;
  let resume;
  for (const topic of topics.values()) {
    const course = getRoute(topic);
    // Audio or speech alone can be targeted recovery. A written course block anchors a resumed route.
    if (!course?.written.some(item => attemptRevision(item) > 0)) continue;
    const route = course.steps;
    const index = firstUnpassed(route);
    if (index < 0 || !blocks.has(route[index].id)) continue;
    const revision = Math.max(...route.map(item => attemptRevision(item)));
    if (revision <= latestRevision) continue;
    latestRevision = revision;
    resume = practiceStep(topic, route, index, 'resume');
  }
  return resume;
}
