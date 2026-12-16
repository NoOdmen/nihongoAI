import { readFileSync } from 'node:fs';
import { recoveryPracticeKey } from './recovery-practice.mjs';

const bridgeKey = (topicId, skillId, prerequisiteId) => `${topicId}:${skillId}:${prerequisiteId}`;

export function verifyRecoveryPrerequisites(content, topics, practice, previousTopics = topics) {
  if (content?.formatVersion !== 1 || !Array.isArray(content.bridges)) {
    throw new Error('Некорректный формат предпосылок восстановления.');
  }
  const bridges = new Map();
  for (const entry of content.bridges) {
    const { topicId, prerequisiteId, skillId, prerequisiteSkillId, explanation } = entry ?? {};
    const topic = topics.get(topicId);
    const prerequisite = topics.get(prerequisiteId);
    const block = practice.get(recoveryPracticeKey(prerequisiteId, prerequisiteSkillId));
    const key = bridgeKey(topicId, skillId, prerequisiteId);
    // Keep an archived fallback when the new edition adds a direct prerequisite.
    const sameSkillBefore = previousTopics.get(prerequisiteId)?.skillIds.includes(skillId);
    if (!topic?.skillIds.includes(skillId) || !topic.prerequisites.includes(prerequisiteId) ||
        !prerequisite?.skillIds.includes(prerequisiteSkillId) || (prerequisite.skillIds.includes(skillId) && sameSkillBefore !== false) ||
        !block || bridges.has(key) || typeof explanation !== 'string' || !explanation.trim() ||
        !explanation.isWellFormed() || explanation.length > 300) {
      throw new Error('Некорректная дополнительная предпосылка: ' + key);
    }
    bridges.set(key, {
      topicId: prerequisiteId, level: prerequisite.level, title: prerequisite.title,
      skillId: prerequisiteSkillId, explanation, practiceBlockId: block.id,
    });
  }
  return bridges;
}

export function loadRecoveryPrerequisites(file, topics, practice, previousTopics) {
  const content = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''));
  return verifyRecoveryPrerequisites(content, topics, practice, previousTopics);
}

export function recentTopicProbes(evidence) {
  const byTopic = new Map();
  for (const { exerciseId, topicId, status, practice } of evidence) {
    if (practice || !['correct', 'incorrect'].includes(status)) continue;
    if (!byTopic.has(topicId)) byTopic.set(topicId, new Map());
    const results = byTopic.get(topicId);
    results.delete(exerciseId);
    results.set(exerciseId, status);
  }
  return new Map([...byTopic].map(([id, results]) => [id, [...results.values()].slice(-2)]));
}

export function confirmsTopic(probes) {
  return probes?.length === 2 && probes.every(status => status === 'correct');
}

export function supportingRecoveryPractice(result, topics, bridges, evidenceForSkill) {
  const { skillId } = result;
  const pending = new Set(result.recommendedBlocks.filter(item => item.reason === 'gap').map(item => item.topicId));
  const suggestions = new Map();
  const confirmedBySkill = new Map();
  for (const topicId of pending) {
    for (const prerequisiteId of topics.get(topicId)?.prerequisites ?? []) {
      if (topics.get(prerequisiteId)?.skillIds.includes(skillId)) {
        pending.add(prerequisiteId);
        continue;
      }
      const bridge = bridges.get(bridgeKey(topicId, skillId, prerequisiteId));
      if (!bridge) continue;
      const target = recoveryPracticeKey(bridge.topicId, bridge.skillId);
      if (suggestions.has(target)) continue;
      if (!confirmedBySkill.has(bridge.skillId)) {
        confirmedBySkill.set(bridge.skillId, recentTopicProbes(evidenceForSkill(bridge.skillId) ?? []));
      }
      if (!confirmsTopic(confirmedBySkill.get(bridge.skillId).get(bridge.topicId))) suggestions.set(target, bridge);
    }
  }
  return [...suggestions.values()];
}
