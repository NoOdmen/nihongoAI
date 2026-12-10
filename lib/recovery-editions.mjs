import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { normalizeAnswer } from './course.mjs';
import { loadAudioAsset, verifyAudioSpec } from './lesson-audio.mjs';
import { loadRecoveryBank, recoveryScreen, verifyRecoveryBank } from './recovery-bank.mjs';
import { loadRecoveryPractice, recoveryPracticeKey } from './recovery-practice.mjs';

const expansions = [
  { file: 'recovery-expansion-n5-core.json', sourceId: 'nihongoai-recovery-expansion-n5-core', levels: ['N5'] },
  { file: 'recovery-expansion-n5-n4.json', sourceId: 'nihongoai-recovery-expansion-n5-n4', levels: ['N5', 'N4'] },
  { file: 'recovery-expansion-n3-n1.json', sourceId: 'nihongoai-recovery-expansion-n3-n1', levels: ['N3', 'N2', 'N1'] },
];
const textSkills = new Set(['grammar', 'vocabulary', 'kana', 'kanji', 'reading', 'writing']);
const listening = { file: 'recovery-listening.json', sourceId: 'nihongoai-recovery-listening',
  levels: ['N5', 'N4', 'N3', 'N2', 'N1'] };

export function loadRecoveryEditions(directory, coverage, registry, mediaDir = join(directory, '..', 'public', 'audio')) {
  const original = loadRecoveryBank(join(directory, 'recovery.json'), coverage, registry);
  const textBank = { ...original, version: 'recovery-v2', questions: new Map(original.questions) };
  const usedScreens = new Set([...original.questions.values()].map(recoveryScreen));
  const originalPairs = new Set([...original.questions.values()].map(({ topicId, skillId }) => recoveryPracticeKey(topicId, skillId)));
  const additionalPairs = new Map();
  for (const { file, sourceId, levels } of expansions) {
    const raw = JSON.parse(readFileSync(join(directory, file), 'utf8').replace(/^\uFEFF/u, ''));
    const additional = verifyRecoveryBank(raw, coverage, registry, { sourceId, locator: 'knowledge/' + file });
    for (const [id, question] of additional.questions) {
      const fingerprint = recoveryScreen(question);
      const key = recoveryPracticeKey(question.topicId, question.skillId);
      if (textBank.questions.has(id) || usedScreens.has(fingerprint) || !levels.includes(question.level)) {
        throw new Error('Выпуск диагностики содержит повтор или неверную привязку: ' + id);
      }
      textBank.questions.set(id, question);
      usedScreens.add(fingerprint);
      additionalPairs.set(key, (additionalPairs.get(key) ?? 0) + 1);
    }
  }
  for (const topic of textBank.topics.values()) {
    for (const skillId of topic.skillIds.filter(id => textSkills.has(id))) {
      const key = recoveryPracticeKey(topic.id, skillId);
      if (!originalPairs.has(key) && (additionalPairs.get(key) ?? 0) < 2) {
        throw new Error('Для текстовой пары нужны две новые пробы: ' + key);
      }
    }
  }
  const assets = new Map();
  const transcripts = new Set();
  const audioDigests = new Set();
  function readAudio(spec, id) {
    const clip = verifyAudioSpec(spec, 'recovery-' + id + '.mp3', { maximumDurationMs: 75000, transcriptLimit: 1600 });
    const transcript = normalizeAnswer(clip.transcript).replace(/[\p{Punctuation}\s]/gu, '');
    if (assets.has(clip.file) || transcripts.has(transcript) || audioDigests.has(clip.sha256)) {
      throw new Error('В диагностике повторяется аудио: ' + id);
    }
    transcripts.add(transcript);
    audioDigests.add(clip.sha256);
    assets.set(clip.file, loadAudioAsset(mediaDir, clip, 512 * 1024));
    return clip;
  }
  const audioCatalog = { ...listening, readAudio };
  const audioRaw = JSON.parse(readFileSync(join(directory, listening.file), 'utf8').replace(/^\uFEFF/u, ''));
  const audioBank = verifyRecoveryBank(audioRaw, coverage, registry, { ...audioCatalog, locator: 'knowledge/' + listening.file });
  const current = { ...textBank, version: 'recovery-v3', questions: new Map(textBank.questions) };
  const listeningPairs = new Map();
  for (const [id, question] of audioBank.questions) {
    if (current.questions.has(id)) throw new Error('Выпуск диагностики содержит повтор: ' + id);
    current.questions.set(id, question);
    listeningPairs.set(question.topicId, (listeningPairs.get(question.topicId) ?? 0) + 1);
  }
  for (const topic of current.topics.values()) {
    if (topic.skillIds.includes('listening') && (listeningPairs.get(topic.id) ?? 0) < 2) {
      throw new Error('Для темы на слух нужны две независимые пробы: ' + topic.id);
    }
  }
  const practice = loadRecoveryPractice(directory, current, registry, [...expansions, audioCatalog]);
  return { current, editions: new Map([[original.version, original], [textBank.version, textBank], [current.version, current]]),
    practice, assets };
}
