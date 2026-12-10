import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { normalizeAnswer } from './course.mjs';
import { loadRecoveryBank, verifyRecoveryBank } from './recovery-bank.mjs';
import { loadRecoveryPractice, recoveryPracticeKey } from './recovery-practice.mjs';

const expansions = [
  { file: 'recovery-expansion-n5-core.json', sourceId: 'nihongoai-recovery-expansion-n5-core', levels: ['N5'] },
  { file: 'recovery-expansion-n5-n4.json', sourceId: 'nihongoai-recovery-expansion-n5-n4', levels: ['N5', 'N4'] },
  { file: 'recovery-expansion-n3-n1.json', sourceId: 'nihongoai-recovery-expansion-n3-n1', levels: ['N3', 'N2', 'N1'] },
];
const textSkills = new Set(['grammar', 'vocabulary', 'kana', 'kanji', 'reading', 'writing']);
const screen = question => JSON.stringify([normalizeAnswer(question.prompt), normalizeAnswer(question.ja)]);

export function loadRecoveryEditions(directory, coverage, registry) {
  const original = loadRecoveryBank(join(directory, 'recovery.json'), coverage, registry);
  const current = { ...original, version: 'recovery-v2', questions: new Map(original.questions) };
  const usedScreens = new Set([...original.questions.values()].map(screen));
  const originalPairs = new Set([...original.questions.values()].map(({ topicId, skillId }) => recoveryPracticeKey(topicId, skillId)));
  const additionalPairs = new Map();
  for (const { file, sourceId, levels } of expansions) {
    const raw = JSON.parse(readFileSync(join(directory, file), 'utf8').replace(/^\uFEFF/u, ''));
    const additional = verifyRecoveryBank(raw, coverage, registry, { sourceId, locator: 'knowledge/' + file });
    for (const [id, question] of additional.questions) {
      const fingerprint = screen(question);
      const key = recoveryPracticeKey(question.topicId, question.skillId);
      if (current.questions.has(id) || usedScreens.has(fingerprint) || !levels.includes(question.level)) {
        throw new Error('Выпуск диагностики содержит повтор или неверную привязку: ' + id);
      }
      current.questions.set(id, question);
      usedScreens.add(fingerprint);
      additionalPairs.set(key, (additionalPairs.get(key) ?? 0) + 1);
    }
  }
  for (const topic of current.topics.values()) {
    for (const skillId of topic.skillIds.filter(id => textSkills.has(id))) {
      const key = recoveryPracticeKey(topic.id, skillId);
      if (!originalPairs.has(key) && (additionalPairs.get(key) ?? 0) < 2) {
        throw new Error('Для текстовой пары нужны две новые пробы: ' + key);
      }
    }
  }
  const practice = loadRecoveryPractice(directory, current, registry, expansions);
  return { current, editions: new Map([[original.version, original], [current.version, current]]), practice };
}
