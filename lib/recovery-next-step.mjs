import { recoveryPracticeKey } from './recovery-practice.mjs';

function time(value) {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : -Infinity;
}

export function selectRecoveryNextStep({ bank, skills, getProgress, practice, getPractice, voiceAvailable }) {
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
  for (const { key, topicId, skillId, answeredAt } of gaps) {
    const block = practice.get(key);
    if (!block) continue;
    const result = getPractice(block);
    if (result?.status === 'correct' && Number.isFinite(answeredAt) && time(result.createdAt) >= answeredAt) {
      const { reviewedIds } = snapshots.get(skillId);
      const usedIds = answeredByPair.get(key);
      const fresh = [...probesByPair.get(key)].some(id => !reviewedIds.has(id) && !usedIds.has(id));
      if (!fresh) continue;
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
  return null;
}
