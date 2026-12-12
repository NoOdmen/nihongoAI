import { recoveryPracticeKey } from './recovery-practice.mjs';

function time(value) {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : -Infinity;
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
    snapshots.set(skillId, progress);
    const { view, latestAt } = progress;
    if (view?.step !== 'question' && view?.step !== 'feedback') continue;
    if (continuation && view.question?.practice === true) continue;
    if (!resume || time(latestAt) > time(resume.latestAt)) {
      resume = { skillId, title, latestAt, target: view.targetTopic };
    }
  }
  if (resume) {
    const { skillId, title, target } = resume;
    return {
      kind: 'recovery-check', action: 'resume', skillId,
      ...(target ? { topicId: target.id, level: target.level } : {}),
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
  let variation;
  for (const { key, topicId, skillId, answeredAt } of gaps) {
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

// A finished teaching block opens the next one. Independent transfer is assessed separately.
export function selectCourseContinuation({ topics, completed, checks, blocks, passed, latest, level, attemptRevision }) {
  const startedOnly = Boolean(attemptRevision);
  const available = new Set(completed);
  const candidates = [];
  let deferredReview;
  for (const topic of topics.values()) {
    if (topic.level !== level) continue;
    if (topic.lessonId) {
      if (completed.includes(topic.lessonId)) available.add(topic.id);
      continue;
    }
    const route = checks.get(topic.id)?.requiredBlocks;
    if (!route?.length) continue;
    const index = route.findIndex(item => !passed(item));
    if (index < 0) {
      available.add(topic.id);
      continue;
    }
    // Activity on any required block resumes this route. Only passed blocks advance it.
    const revision = startedOnly ? Math.max(...route.map(item => attemptRevision(item))) : 0;
    if (!startedOnly || revision > 0) candidates.push({ topic, route, index, revision });
  }
  if (startedOnly) candidates.sort((a, b) => b.revision - a.revision);
  let first;
  for (const { topic, route, index } of candidates) {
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
    if (previous?.status === 'review') deferredReview ??= step;
    else if (index > 0 || previous) return step;
    else first ??= step;
  }
  return first ?? deferredReview;
}
