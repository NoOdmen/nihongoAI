import { recoveryKanaTopicId, selectRecoveryKanaFollowUp } from './recovery-flow.mjs';
import { recoveryPracticeKey } from './recovery-practice.mjs';

function time(value) {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : -Infinity;
}

export const n4EntryPurpose = 'n4-entry';
export const n4EntryPrerequisite = 'n5-actions-and-invitations';
// Reviewed applications of Minna I (2nd ed.) 4–6 and 10. New bank items
// require separate review before they can become a prerequisite.
const entryItems = {
  reading: new Set(['recovery-n5-invitation-reading-picnic', 'recovery-n5-invitation-reading-pingpong',
    'recovery-n5-invitation-reading-kitchen']),
  listening: new Set(['listen-minna-invitation-drawing', 'listen-minna-invitation-read', 'recheck-listen-cookout']),
  writing: new Set(['recovery-n5-invitation-writing-invite-tennis', 'recovery-n5-invitation-writing-agree-to-rest',
    'recovery-n5-invitation-writing-read-on-terrace']),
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
  if (!entryItems[question.skillId].has(question.id)) return false;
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

export function selectRecoveryNextStep({ bank, skills, getProgress, practice, getPractice, getVariation, voiceAvailable,
  continuation }) {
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
    if (!resume || time(latestAt) > time(resume.latestAt)) {
      resume = { skillId, title, latestAt, target: view.targetTopic, purpose: view.purpose };
    }
  }
  if (resume) {
    const { skillId, title, target, purpose } = resume;
    return {
      kind: 'recovery-check', action: 'resume', skillId,
      ...(target ? { topicId: target.id, level: target.level } : {}),
      ...(purpose === n4EntryPurpose ? { purpose } : {}),
      title: target?.title ?? title,
      reason: 'Можно вернуться к сохранённому заданию. В плане учтено время для одного ответа.',
    };
  }
  if (continuation) return continuation;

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
        latestByPair.set(key, { topicId, skillId, status, answeredAt, key });
      }
    }
  }

  const gaps = [...latestByPair.values()].filter(answer => answer.status === 'incorrect')
    .sort((a, b) => b.answeredAt - a.answeredAt);
  const kanaKey = recoveryPracticeKey(recoveryKanaTopicId, 'kana');
  const kanaStep = readyKanaFollowUp(bank, probesByPair.get(kanaKey), snapshots.get('kana'), answeredByPair.get(kanaKey));
  let variation;
  for (const { key, topicId, skillId, answeredAt } of gaps) {
    if (key === kanaKey && kanaStep) return kanaStep;
    const block = practice.get(key);
    if (!block) continue;
    const result = getPractice(block);
    if (result?.status === 'correct' && Number.isFinite(answeredAt) && time(result.createdAt) >= answeredAt) {
      const { reviewedIds } = snapshots.get(skillId);
      const usedIds = answeredByPair.get(key);
      const fresh = [...probesByPair.get(key)].some(id => !reviewedIds.has(id) && !usedIds.has(id));
      if (!fresh) {
        variation ??= getVariation?.(block);
        continue;
      }
      const { title, level } = bank.topics.get(topicId);
      return {
        kind: 'recovery-check', action: 'recheck', skillId, topicId, level, title,
        reason: 'После практики можно проверить навык на новом вопросе. В плане учтено время для одного ответа.',
      };
    }
    return {
      kind: 'recovery-practice', blockId: block.id, title: block.title,
      reason: 'В последней самостоятельной проверке по этой теме была ошибка.',
    };
  }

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
  if (writtenOnly || !['N5', 'N4'].includes(topic.level)) return { written, steps: written };
  const listening = byTopicSkill.get(recoveryPracticeKey(topic.id, 'listening'));
  const speaking = byTopicSkill.get(recoveryPracticeKey(topic.id, 'speaking'));
  return {
    written,
    steps: [...written, ...(listening ? [listening] : []), ...(speaking && voiceAvailable ? [speaking] : [])],
    ...(speaking && !voiceAvailable ? { unavailableSpeaking: speaking } : {}),
  };
}

// The written practice determines topic prerequisites. Voice practice has its own results.
export function selectCourseContinuation({ topics, completed, getRoute, blocks, passed, latest, level, attemptRevision,
  confirmedPrerequisites = [] }) {
  const startedOnly = Boolean(attemptRevision);
  const available = new Set([...completed, ...confirmedPrerequisites]);
  const candidates = [];
  let deferredReview;
  for (const topic of topics.values()) {
    if (topic.level !== level) continue;
    if (topic.lessonId) {
      if (completed.includes(topic.lessonId)) available.add(topic.id);
      continue;
    }
    const course = getRoute(topic);
    if (!course) continue;
    const { written, steps: route } = course;
    const index = route.findIndex(item => !passed(item));
    if (index < 0 || index >= written.length) available.add(topic.id);
    if (index < 0) continue;
    // Activity on any required block resumes this route. Only passed blocks advance it.
    const revision = startedOnly ? Math.max(...route.map(item => attemptRevision(item))) : 0;
    if (!startedOnly || revision > 0) candidates.push({ topic, route, index, revision, remainingMedia: index >= written.length });
  }
  if (startedOnly) candidates.sort((a, b) => b.revision - a.revision);
  let first;
  let media;
  for (const { topic, route, index, remainingMedia } of candidates) {
    if (!startedOnly && !topic.prerequisites.every(id => available.has(id))) continue;
    const block = blocks.get(route[index].id);
    const previous = latest(block);
    const step = {
      kind: 'recovery-practice', action: startedOnly ? 'resume' : 'course', blockId: block.id, topicId: topic.id,
      level, skillId: block.skillId, title: block.title,
      reason: level + ' · ' + topic.title + ' · Блок ' + (index + 1) + ' из ' + route.length + '. ' +
        (previous?.status === 'incorrect' ? 'Вернитесь к разбору и попробуйте ещё раз.' :
          previous?.status === 'review' ? 'Ответ ожидает разбора. Можно попробовать другой вариант.' :
          index || startedOnly ? 'Продолжите тему с этого задания.' : 'Перейдите к объяснению и примеру.'),
    };
    if (startedOnly) return step;
    if (remainingMedia) media ??= step;
    else if (previous?.status === 'review') deferredReview ??= step;
    else if (index > 0 || previous) return step;
    else first ??= step;
  }
  return media ?? first ?? deferredReview;
}
