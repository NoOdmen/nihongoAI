import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { normalizeAnswer } from './course.mjs';
import { loadAudioAsset, verifyAudioSpec } from './lesson-audio.mjs';
import { loadRecoveryBank, recoveryScreen, recoveryTopics, verifyRecoveryBank } from './recovery-bank.mjs';
import { loadRecoveryPractice, recoveryPracticeKey } from './recovery-practice.mjs';
import { loadRecoveryPrerequisites } from './recovery-prerequisites.mjs';

const expansions = [
  { file: 'recovery-expansion-n5-core.json', sourceId: 'nihongoai-recovery-expansion-n5-core', levels: ['N5'] },
  { file: 'recovery-expansion-n5-n4.json', sourceId: 'nihongoai-recovery-expansion-n5-n4', levels: ['N5', 'N4'] },
  { file: 'recovery-expansion-n3-n1.json', sourceId: 'nihongoai-recovery-expansion-n3-n1', levels: ['N3', 'N2', 'N1'] },
];
const depthCatalogs = [
  { file: 'recovery-depth-n5-n4.json', sourceId: 'nihongoai-recovery-depth-n5-n4', levels: ['N5', 'N4'] },
  { file: 'recovery-depth-n3.json', sourceId: 'nihongoai-recovery-depth-n3', levels: ['N3'] },
  { file: 'recovery-depth-n2-n1.json', sourceId: 'nihongoai-recovery-depth-n2-n1', levels: ['N2', 'N1'] },
];
const recheckEditions = [
  { level: 'N5', version: 'recovery-v6', names: [
    'recovery-recheck-n5-intro-cafe', 'recovery-recheck-n5-meeting-kana-daily', 'recovery-recheck-n5-movement-menus-dialogue',
  ] },
  { level: 'N4', version: 'recovery-v7', names: [
    'recovery-recheck-n4-requests', 'recovery-recheck-n4-permission', 'recovery-recheck-n4-plans-reasons',
  ] },
  { level: 'N3', version: 'recovery-v8', names: [
    'recovery-recheck-n3-cause', 'recovery-recheck-n3-condition-speech', 'recovery-recheck-n3-registers',
  ] },
  { level: 'N2', version: 'recovery-v9', names: [
    'recovery-recheck-n2-conditions', 'recovery-recheck-n2-contrasts-materials', 'recovery-recheck-n2-register',
  ] },
  { level: 'N1', version: 'recovery-v10', names: [
    'recovery-recheck-n1-argument', 'recovery-recheck-n1-style', 'recovery-recheck-n1-synthesis',
  ] },
].map(({ level, version, names }) => ({ level, version, catalogs: names.map(name => ({
  file: name + '.json', sourceId: 'nihongoai-' + name, levels: [level],
})) }));
const referenceTopicId = 'n5-reference-and-possession';
const referenceCatalogs = ['grammar', 'reading', 'writing'].map(skill => ({
  file: 'recovery-n5-reference-' + skill + '.json',
  sourceId: 'nihongoai-recovery-n5-reference-' + skill,
  levels: ['N5'],
}));
export const recoveryTextFiles = Object.freeze(['recovery.json',
  ...[...expansions, ...depthCatalogs, ...recheckEditions.flatMap(edition => edition.catalogs), ...referenceCatalogs]
    .map(item => item.file),
]);
const textSkills = new Set(['grammar', 'vocabulary', 'kana', 'kanji', 'reading', 'writing']);
const listening = { file: 'recovery-listening.json', sourceId: 'nihongoai-recovery-listening',
  levels: ['N5', 'N4', 'N3', 'N2', 'N1'] };
const speaking = { file: 'recovery-speaking.json', sourceId: 'nihongoai-recovery-speaking',
  levels: listening.levels, speaking: true };

function extendVoiceBank(bank, extra, version, skillId) {
  const questions = new Map(bank.questions);
  const pairs = new Map();
  for (const [id, question] of extra.questions) {
    if (questions.has(id)) throw new Error('Выпуск диагностики содержит повтор: ' + id);
    questions.set(id, question);
    pairs.set(question.topicId, (pairs.get(question.topicId) ?? 0) + 1);
  }
  for (const topic of bank.topics.values()) {
    if (topic.skillIds.includes(skillId) && (pairs.get(topic.id) ?? 0) < 2) {
      throw new Error('Для темы голосовой диагностики нужны две независимые пробы: ' + topic.id);
    }
  }
  return { ...bank, version, questions };
}

function extendTextBank(directory, coverage, registry, bank, catalogs, pending, version) {
  const questions = new Map(bank.questions);
  const usedScreens = new Set([...questions.values()].map(recoveryScreen));
  for (const { file, sourceId, levels } of catalogs) {
    const raw = JSON.parse(readFileSync(join(directory, file), 'utf8').replace(/^\uFEFF/u, ''));
    const additional = verifyRecoveryBank(raw, coverage, registry, { sourceId, locator: 'knowledge/' + file });
    for (const [id, question] of additional.questions) {
      const screen = recoveryScreen(question);
      const key = recoveryPracticeKey(question.topicId, question.skillId);
      const remaining = pending.get(key);
      if (questions.has(id) || usedScreens.has(screen) || !levels.includes(question.level) || !remaining) {
        throw new Error('Проба повторяется или не относится к нужной паре: ' + id);
      }
      if (remaining === 1) pending.delete(key);
      else pending.set(key, remaining - 1);
      questions.set(id, question);
      usedScreens.add(screen);
    }
  }
  if (pending.size) throw new Error('В выпуске ' + version + ' не хватает проб для пар: ' + [...pending.keys()].join(', '));
  return { ...bank, version, questions };
}

function deepenTextBank(directory, coverage, registry, bank) {
  const pairCounts = new Map();
  for (const { topicId, skillId } of bank.questions.values()) {
    if (!textSkills.has(skillId)) continue;
    const key = recoveryPracticeKey(topicId, skillId);
    pairCounts.set(key, (pairCounts.get(key) ?? 0) + 1);
  }
  const pending = new Map([...pairCounts].filter(([, count]) => count === 1));
  return extendTextBank(directory, coverage, registry, bank, depthCatalogs, pending, 'recovery-v5');
}

function addRechecks(directory, coverage, registry, bank, { level, catalogs, version }) {
  const pending = new Map();
  for (const topic of bank.topics.values()) {
    if (topic.level !== level) continue;
    for (const skillId of topic.skillIds.filter(id => textSkills.has(id))) {
      pending.set(recoveryPracticeKey(topic.id, skillId), 2);
    }
  }
  return extendTextBank(directory, coverage, registry, bank, catalogs, pending, version);
}

export function loadRecoveryEditions(directory, coverage, registry, mediaDir = join(directory, '..', 'public', 'audio')) {
  // Earlier versions retain the exact topics used by sessions already stored on them.
  const legacyCoverage = { ...coverage, levels: coverage.levels.map(level => ({
    ...level, topics: level.topics.filter(topic => topic.id !== referenceTopicId),
  })) };
  const original = loadRecoveryBank(join(directory, 'recovery.json'), legacyCoverage, registry);
  const textBank = { ...original, version: 'recovery-v2', questions: new Map(original.questions) };
  const usedScreens = new Set([...original.questions.values()].map(recoveryScreen));
  const originalPairs = new Set([...original.questions.values()].map(({ topicId, skillId }) => recoveryPracticeKey(topicId, skillId)));
  const additionalPairs = new Map();
  for (const { file, sourceId, levels } of expansions) {
    const raw = JSON.parse(readFileSync(join(directory, file), 'utf8').replace(/^\uFEFF/u, ''));
    const additional = verifyRecoveryBank(raw, legacyCoverage, registry, { sourceId, locator: 'knowledge/' + file });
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
  const audioBank = verifyRecoveryBank(audioRaw, legacyCoverage, registry, { ...audioCatalog, locator: 'knowledge/' + listening.file });
  const heardBank = extendVoiceBank(textBank, audioBank, 'recovery-v3', 'listening');
  const spokenRaw = JSON.parse(readFileSync(join(directory, speaking.file), 'utf8').replace(/^\uFEFF/u, ''));
  const spokenBank = verifyRecoveryBank(spokenRaw, legacyCoverage, registry, { ...speaking, locator: 'knowledge/' + speaking.file });
  const voiceBank = extendVoiceBank(heardBank, spokenBank, 'recovery-v4', 'speaking');
  const deepBank = deepenTextBank(directory, legacyCoverage, registry, voiceBank);
  const banks = [original, textBank, heardBank, voiceBank, deepBank];
  for (const edition of recheckEditions) {
    banks.push(addRechecks(directory, legacyCoverage, registry, banks.at(-1), edition));
  }
  const topics = recoveryTopics(coverage);
  const referenceTopic = topics.get(referenceTopicId);
  if (referenceTopic?.level !== 'N5' || referenceTopic.skillIds.length !== referenceCatalogs.length ||
      referenceTopic.skillIds.some(skill => !textSkills.has(skill))) {
    throw new Error('Для темы о предметах и принадлежности нужны текстовые навыки N5.');
  }
  const pending = new Map(referenceTopic.skillIds.map(skill => [recoveryPracticeKey(referenceTopic.id, skill), 4]));
  const current = extendTextBank(directory, coverage, registry, { ...banks.at(-1), topics }, referenceCatalogs, pending,
    'recovery-v11');
  banks.push(current);
  const practice = loadRecoveryPractice(directory, current, registry, [...expansions, audioCatalog, speaking, ...referenceCatalogs]);
  const prerequisites = loadRecoveryPrerequisites(join(directory, 'recovery-prerequisites.json'), current.topics, practice.byTopicSkill);
  return { current, editions: new Map(banks.map(bank => [bank.version, bank])),
    practice, prerequisites, assets };
}
