import { readFileSync } from 'node:fs';
import { recoveryPracticeKey } from './recovery-practice.mjs';

const bridgeKey = (topicId, skillId, prerequisiteId) => `${topicId}:${skillId}:${prerequisiteId}`;

export function verifyRecoveryPrerequisites(content, topics, practice) {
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
    if (!topic?.skillIds.includes(skillId) || !topic.prerequisites.includes(prerequisiteId) ||
        !prerequisite?.skillIds.includes(prerequisiteSkillId) || prerequisite.skillIds.includes(skillId) ||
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

export function loadRecoveryPrerequisites(file, topics, practice) {
  const content = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''));
  return verifyRecoveryPrerequisites(content, topics, practice);
}

function confirmedTopics(evidence) {
  const byTopic = new Map();
  for (const { exerciseId, topicId, status, practice } of evidence) {
    if (practice || !['correct', 'incorrect'].includes(status)) continue;
    if (!byTopic.has(topicId)) byTopic.set(topicId, new Map());
    const results = byTopic.get(topicId);
    results.delete(exerciseId);
    results.set(exerciseId, status);
  }
  return new Set([...byTopic].filter(([, results]) => {
    const latest = [...results.values()].slice(-2);
    return latest.length === 2 && latest.every(status => status === 'correct');
  }).map(([id]) => id));
}

export function supportingRecoveryPractice(result, topics, bridges, evidenceForSkill) {
  const { skillId } = result;
  const pending = new Set(result.recommendedBlocks.filter(item => item.reason === 'gap').map(item => item.topicId));
  const suggestions = new Map();
  const confirmedBySkill = new Map();
  for (const topicId of pending) {
    for (const prerequisiteId of topics.get(topicId)?.prerequisites ?? []) {
      const bridge = bridges.get(bridgeKey(topicId, skillId, prerequisiteId));
      if (!bridge) {
        if (topics.get(prerequisiteId)?.skillIds.includes(skillId)) pending.add(prerequisiteId);
        continue;
      }
      const target = recoveryPracticeKey(bridge.topicId, bridge.skillId);
      if (suggestions.has(target)) continue;
      if (!confirmedBySkill.has(bridge.skillId)) {
        confirmedBySkill.set(bridge.skillId, confirmedTopics(evidenceForSkill(bridge.skillId) ?? []));
      }
      if (!confirmedBySkill.get(bridge.skillId).has(bridge.topicId)) suggestions.set(target, bridge);
    }
  }
  return [...suggestions.values()];
}
