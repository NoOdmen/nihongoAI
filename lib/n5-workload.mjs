import { recoveryPracticeKey } from './recovery-practice.mjs';

function practiceInfo(block, skillId, voiceAvailable) {
  if (!block) return null;
  const mode = skillId === 'speaking' ? 'speaking' : skillId === 'listening' ? 'audio' : 'text';
  return { id: block.id, title: block.title, mode, available: mode !== 'speaking' || Boolean(voiceAvailable) };
}

function pairStatus(probes, answers, latestPractice) {
  if (!probes.size) return 'uncovered';
  const latest = answers.at(-1);
  if (latest?.status === 'incorrect') {
    return latestPractice?.status === 'correct' && Date.parse(latestPractice.createdAt) >= Date.parse(latest.at)
      ? 'recheck' : 'practice';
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

export function buildN5Workload({ level, questions, practice, getEvidence, getPractice, voiceAvailable, dueCards, pace }) {
  const probesByPair = new Map();
  for (const question of questions) {
    if (question.level !== level.id) continue;
    const key = recoveryPracticeKey(question.topicId, question.skillId);
    if (!probesByPair.has(key)) probesByPair.set(key, new Set());
    probesByPair.get(key).add(question.id);
  }
  const cachedEvidence = new Map();
  const summary = { confirmed: 0, check: 0, practice: 0, recheck: 0, uncovered: 0 };
  const counts = { text: 0, audio: 0, speaking: 0, unavailable: 0 };
  let checks = 0;
  const topics = level.topics.map(topic => ({
    id: topic.id, title: topic.title,
    skills: topic.skills.map(skill => {
      if (!cachedEvidence.has(skill.id)) {
        const { evidence, reviewedIds, activeTopicId } = getEvidence(skill.id);
        cachedEvidence.set(skill.id, { evidence, reviewed: new Set(reviewedIds), activeTopicId });
      }
      const { evidence, reviewed, activeTopicId } = cachedEvidence.get(skill.id);
      const key = recoveryPracticeKey(topic.id, skill.id);
      const probes = probesByPair.get(key) ?? new Set();
      const answers = new Map();
      for (const answer of evidence) {
        if (answer.practice !== false || answer.topicId !== topic.id || answer.level !== level.id ||
            !probes.has(answer.exerciseId) || !['correct', 'incorrect'].includes(answer.status)) continue;
        // Moving a repeated answer to the end preserves the order of the selected latest answers.
        answers.delete(answer.exerciseId);
        answers.set(answer.exerciseId, answer);
      }
      const block = practice.get(key);
      const practiceBlock = practiceInfo(block, skill.id, voiceAvailable);
      const history = [...answers.values()];
      const status = pairStatus(probes, history, block ? getPractice(block) : null);
      summary[status]++;
      if (status === 'practice') counts[practiceBlock?.available ? practiceBlock.mode : 'unavailable']++;
      const freshProbes = [...probes].filter(id => !answers.has(id) && !reviewed.has(id)).length;
      if ((status === 'check' || status === 'recheck') && !['listening', 'speaking'].includes(skill.id)) {
        checks += Math.min(freshProbes, history.at(-1)?.status === 'correct' ? 1 : 2);
      }
      return { id: skill.id, title: skill.title, status, freshProbes, practice: practiceBlock,
        ...(activeTopicId === topic.id ? { activeCheck: true } : {}) };
    }),
  }));
  const { text, ...otherCounts } = counts;
  return {
    level: level.id, summary, topics,
    workload: {
      text: measuredWorkload(text, pace.find(row => row.kind === 'skillPractice')),
      checks: measuredWorkload(checks, pace.find(row => row.kind === 'recoveryCheck')),
      cards: measuredWorkload(dueCards, pace.find(row => row.kind === 'cards')),
      ...otherCounts,
    },
  };
}
