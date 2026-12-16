import { archiveRecoveryQuestions } from './recovery-prompt-history.mjs';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { normalizeAnswer } from './course.mjs';
import { loadAudioAsset, verifyAudioSpec } from './lesson-audio.mjs';
import { loadRecoveryBank, recoveryScreen, recoveryTopics, verifyRecoveryBank } from './recovery-bank.mjs';
import { extendKanaIndependentBank } from './recovery-kana-independent.mjs';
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
const topicEditions = [
  { version: 'recovery-v11', additions: [['n5-reference-and-possession', 'reference']] },
  { version: 'recovery-v12', additions: [['n5-place-origin-and-price', 'place']] },
  { version: 'recovery-v13', additions: [['n5-means-and-giving', 'means']] },
  { version: 'recovery-v14', additions: [
    ['n5-adjective-description', 'adjective'],
    ['n5-quantity-duration-frequency', 'quantity'],
    ['n5-past-descriptions-and-comparison', 'comparison'],
  ] },
  { version: 'recovery-v15', additions: [
    ['n5-nominal-identity', 'identity'],
    ['n5-time-and-polite-verbs', 'routine'],
    ['n5-travel-and-companions', 'journey'],
    ['n5-actions-and-invitations', 'invitation'],
    ['n5-preferences-understanding-and-reasons', 'preference'],
    ['n5-presence-and-location', 'location'],
  ] },
].map(({ version, additions }) => ({
  version,
  additions: additions.map(([topicId, suffix]) => ({
    topicId,
    catalogs: ['grammar', 'reading', 'writing'].map(skill => {
      const name = 'recovery-n5-' + suffix + '-' + skill;
      return { file: name + '.json', sourceId: 'nihongoai-' + name, levels: ['N5'], skill, topicId };
    }),
  })),
}));
const topicAdditions = topicEditions.flatMap(edition => edition.additions);
const topicCatalogs = topicAdditions.flatMap(addition => addition.catalogs);
const skillEditions = [
  ['recovery-v19', [['recovery-n4-requests-reading', 'N4', 'n4-te-form-and-requests', 'reading']]],
  ['recovery-v20', [['recovery-n5-daily-reading', 'N5', 'n5-daily-actions', 'reading']]],
  ['recovery-v21', [['recovery-n4-permission-writing', 'N4', 'n4-permission-and-prohibition', 'writing']]],
  ['recovery-v22', [
    ['recovery-n3-conditions-writing', 'N3', 'n3-conditions-and-assumptions', 'writing'],
    ['recovery-n2-exceptions-writing', 'N2', 'n2-conditions-and-exceptions', 'writing'],
  ]],
  ['recovery-v23', [
    ['recovery-n5-movement-writing', 'N5', 'n5-movement-and-existence', 'writing'],
    ['recovery-n5-menus-writing', 'N5', 'n5-menus-and-schedules', 'writing'],
  ]],
  ['recovery-v24', [['recovery-n5-kana-reading', 'N5', 'n5-kana-and-input', 'reading']]],
].map(([version, entries]) => ({
  version,
  catalogs: entries.map(([name, level, topicId, skill]) => ({
    file: name + '.json', sourceId: 'nihongoai-' + name, levels: [level], topicId, skill,
  })),
}));
const skillCatalogs = skillEditions.flatMap(edition => edition.catalogs);
const n4PlansContrast = {
  file: 'recovery-n4-plans-contrast.json', sourceId: 'nihongoai-recovery-n4-plans-contrast',
  levels: ['N4'], topicId: 'n4-plain-forms-and-plans', independentOnly: true,
};
const n5KanaConfusable = {
  file: 'recovery-n5-kana-confusable-forms.json', sourceId: 'nihongoai-recovery-n5-kana-confusable-forms',
  levels: ['N5'], topicId: 'n5-kana-and-input', skill: 'kana', independentOnly: true, paired: true,
};
const n5KanaConfusableArchive = {
  ...n5KanaConfusable, file: 'recovery-n5-kana-confusable-forms-v1.json', paired: false,
};
const wishesTopicId = 'n5-wishes-and-purpose';
const wishesCatalogs = ['grammar', 'vocabulary', 'reading', 'writing'].map(skill => {
  const name = 'recovery-n5-wishes-' + skill;
  return { file: name + '.json', sourceId: 'nihongoai-' + name, levels: ['N5'], topicId: wishesTopicId, skill };
});
const n4MinnaLessons = [
  [14, 'n4-requests-help-and-actions'],
  [15, 'n4-permission-and-state'],
];
const minnaWrittenSkills = ['grammar', 'reading', 'writing'];
const minnaVoiceSkills = ['listening', 'speaking'];
function minnaLessonCatalogs(lesson, topicId, skills) {
  return skills.map(skill => {
    const name = `recovery-n4-minna-${lesson}-${skill}`;
    return { file: name + '.json', sourceId: 'nihongoai-' + name, levels: ['N4'], topicId, skill,
      ...(skill === 'speaking' && { speaking: true }) };
  });
}
const n4MinnaCatalogs = n4MinnaLessons.flatMap(([lesson, topicId]) => minnaLessonCatalogs(lesson, topicId, minnaWrittenSkills));
const sequenceTopicId = 'n4-sequences-and-descriptions';
const sequenceCatalogs = minnaLessonCatalogs(16, sequenceTopicId, minnaWrittenSkills);
const sequenceVoice = minnaLessonCatalogs(16, sequenceTopicId, minnaVoiceSkills);
const obligationsTopicId = 'n4-negative-requests-and-obligations';
const obligationsText = minnaLessonCatalogs(17, obligationsTopicId, minnaWrittenSkills);
const obligationsVoice = minnaLessonCatalogs(17, obligationsTopicId, minnaVoiceSkills);
const abilitiesTopicId = 'n4-abilities-and-hobbies';
const abilitiesText = minnaLessonCatalogs(18, abilitiesTopicId, minnaWrittenSkills);
const abilitiesVoice = minnaLessonCatalogs(18, abilitiesTopicId, minnaVoiceSkills);
const experienceTopicId = 'n4-experience-and-changes';
const experienceText = minnaLessonCatalogs(19, experienceTopicId, minnaWrittenSkills);
const experienceVoice = minnaLessonCatalogs(19, experienceTopicId, minnaVoiceSkills);
const minna37Lessons = [
  [20, 'n4-plain-conversation'],
  [21, 'n4-opinions-and-quotes'],
  [22, 'n4-noun-modifiers'],
];
const minna38Lessons = [
  [23, 'n4-time-and-results'],
  [24, 'n4-favors-and-gifts'],
  [25, 'n4-conditional-plans'],
];
const minna39Lessons = [
  [26, 'n4-explanations-and-help'],
  [27, 'n4-potential-and-perception'],
  [28, 'n4-habits-and-reasons'],
];
const minna40Lessons = [
  [29, 'n4-resulting-states-and-mishaps'],
  [30, 'n4-preparations-and-arrangements'],
  [31, 'n4-intentions-and-schedules'],
];
const minna41Lessons = [
  [32, 'n4-advice-and-probability'],
  [33, 'n4-signs-and-messages'],
  [34, 'n4-instructions-and-order'],
];
const minna42Lessons = [
  [35, 'n4-conditions-and-advice'],
  [36, 'n4-goals-and-efforts'],
  [37, 'n4-passive-events'],
];
const minna43Lessons = [
  [38, 'n4-actions-as-topics'],
  [39, 'n4-causes-and-reactions'],
  [40, 'n4-indirect-questions-and-trials'],
];
const minna44Lessons = [
  [41, 'n4-polite-gifts-and-help'],
  [42, 'n4-purpose-and-use'],
  [43, 'n4-appearances-and-returns'],
];
const minna45Lessons = [
  [44, 'n4-excess-ease-and-change'],
  [45, 'n4-contingencies-and-setbacks'],
  [46, 'n4-stages-and-expectations'],
];
const minna46Lessons = [
  [47, 'n4-reports-and-clues'],
  [48, 'n4-instructions-and-permission'],
  [49, 'n4-respectful-actions'],
];
const minna47Lessons = [[50, 'n4-humble-messages']];
const completeMinnaCatalogs = lessons => lessons.flatMap(([lesson, topicId]) =>
  minnaLessonCatalogs(lesson, topicId, [...minnaWrittenSkills, ...minnaVoiceSkills]));
const minna37Catalogs = completeMinnaCatalogs(minna37Lessons);
const minna38Catalogs = completeMinnaCatalogs(minna38Lessons);
const minna39Catalogs = completeMinnaCatalogs(minna39Lessons);
const minna40Catalogs = completeMinnaCatalogs(minna40Lessons);
const minna41Catalogs = completeMinnaCatalogs(minna41Lessons);
const minna42Catalogs = completeMinnaCatalogs(minna42Lessons);
const minna43Catalogs = completeMinnaCatalogs(minna43Lessons);
const minna44Catalogs = completeMinnaCatalogs(minna44Lessons);
const minna45Catalogs = completeMinnaCatalogs(minna45Lessons);
const minna46Catalogs = completeMinnaCatalogs(minna46Lessons);
const minna47Catalogs = completeMinnaCatalogs(minna47Lessons);
const laterMinnaCatalogs = [
  ...minna37Catalogs, ...minna38Catalogs, ...minna39Catalogs, ...minna40Catalogs, ...minna41Catalogs, ...minna42Catalogs,
  ...minna43Catalogs, ...minna44Catalogs, ...minna45Catalogs, ...minna46Catalogs, ...minna47Catalogs,
];
const entryText = { file: 'recovery-minna-entry-text.json', sourceId: 'nihongoai-recovery-minna-entry-text',
  levels: ['N5'], topicId: 'n5-actions-and-invitations', independentOnly: true };
const earlyVoice = ['listening', 'speaking'].map(skill => {
  const name = 'recovery-minna-13-15-' + skill;
  return { file: name + '.json', sourceId: 'nihongoai-' + name, levels: ['N5', 'N4'], skill, speaking: skill === 'speaking' };
});
const lateMediaCatalogs = [
  [13, 'n5-wishes-and-purpose', 'N5'],
  [14, 'n4-requests-help-and-actions', 'N4'],
].flatMap(([lesson, topicId, level]) => minnaVoiceSkills.map(skill => {
  const name = 'recovery-minna-' + lesson + '-late-' + skill;
  const prefix = (skill === 'speaking' ? 'speak' : 'listen') + '-minna-' + lesson + '-late-';
  const questionIds = ['01', '02', '03', '04'].map(position => prefix + position);
  return { file: name + '.json', sourceId: 'nihongoai-' + name, version: name + '-v1',
    levels: [level], skill, topicId, speaking: skill === 'speaking', independentOnly: true, questionIds };
}));
const grammarRechecks50 = [
  [15, 'N4', 'n4-permission-and-state', ['permission', 'prohibition', 'state']],
  [16, 'N4', sequenceTopicId, ['sequence', 'after', 'part', 'attributes']],
  [17, 'N4', obligationsTopicId, ['refrain', 'obligation', 'optional', 'deadline']],
].map(grammarCatalog);
const grammarRechecks = [
  [13, 'N5', 'n5-wishes-and-purpose', ['item-action', 'purpose', 'question-negative']],
  [14, 'N4', 'n4-requests-help-and-actions', ['request', 'offer', 'ongoing']],
].map(grammarCatalog);

function grammarCatalog([lesson, level, topicId, forms]) {
  const name = 'recovery-minna-' + lesson + '-grammar-recheck';
  const questionIds = forms.flatMap(form => ['01', '02'].map(number => 'grammar-minna-' + lesson + '-' + form + '-' + number));
  return { file: name + '.json', sourceId: 'nihongoai-' + name, version: name + '-v1',
    levels: [level], skill: 'grammar', topicId, independentOnly: true, questionIds };
}
export const recoveryTextFiles = Object.freeze(['recovery.json', entryText.file,
  ...[...expansions, ...depthCatalogs, ...recheckEditions.flatMap(edition => edition.catalogs), ...topicCatalogs, ...skillCatalogs,
    n4PlansContrast, n5KanaConfusableArchive, n5KanaConfusable, ...wishesCatalogs, ...n4MinnaCatalogs, ...sequenceCatalogs,
    ...obligationsText, ...abilitiesText, ...experienceText, ...grammarRechecks, ...grammarRechecks50,
    ...laterMinnaCatalogs.filter(({ skill }) => minnaWrittenSkills.includes(skill))]
    .map(item => item.file),
]);
const textSkills = new Set(['grammar', 'vocabulary', 'kana', 'kanji', 'reading', 'writing']);
const listening = { file: 'recovery-listening.json', sourceId: 'nihongoai-recovery-listening',
  levels: ['N5', 'N4', 'N3', 'N2', 'N1'] };
const speaking = { file: 'recovery-speaking.json', sourceId: 'nihongoai-recovery-speaking',
  levels: listening.levels, speaking: true };
const minnaVoice = [
  { file: 'recovery-minna-listening-foundations.json', sourceId: 'nihongoai-recovery-minna-listening-foundations', levels: ['N5'] },
  { file: 'recovery-minna-listening-everyday.json', sourceId: 'nihongoai-recovery-minna-listening-everyday', levels: ['N5'] },
  { file: 'recovery-minna-speaking.json', sourceId: 'nihongoai-recovery-minna-speaking', levels: ['N5'], speaking: true },
];
const voiceRecheckEditions = [
  { version: 'recovery-v17', recheckedLevels: ['N5'], catalogs: [
    { file: 'recovery-n5-voice-recheck-listening-foundations.json', sourceId: 'nihongoai-recovery-n5-voice-recheck-listening-foundations' },
    { file: 'recovery-n5-voice-recheck-listening-everyday.json', sourceId: 'nihongoai-recovery-n5-voice-recheck-listening-everyday' },
    { file: 'recovery-n5-voice-recheck-speaking.json', sourceId: 'nihongoai-recovery-n5-voice-recheck-speaking', speaking: true },
  ] },
  { version: 'recovery-v18', recheckedLevels: listening.levels, catalogs: [
    { file: 'recovery-voice-recheck-listening-n4-n3.json', sourceId: 'nihongoai-recovery-voice-recheck-listening-n4-n3' },
    { file: 'recovery-voice-recheck-listening-n2-n1.json', sourceId: 'nihongoai-recovery-voice-recheck-listening-n2-n1' },
    { file: 'recovery-voice-recheck-speaking-n4-n1.json', sourceId: 'nihongoai-recovery-voice-recheck-speaking-n4-n1', speaking: true },
  ] },
];
const minnaTopics = new Set([
  'n5-nominal-identity',
  'n5-reference-and-possession',
  'n5-place-origin-and-price',
  'n5-time-and-polite-verbs',
  'n5-travel-and-companions',
  'n5-actions-and-invitations',
  'n5-means-and-giving',
  'n5-adjective-description',
  'n5-preferences-understanding-and-reasons',
  'n5-presence-and-location',
  'n5-quantity-duration-frequency',
  'n5-past-descriptions-and-comparison',
]);
const voiceSkills = new Set(minnaVoiceSkills);
export const recoveryVoiceFiles = Object.freeze([
  listening.file, speaking.file,
  ...[...earlyVoice, ...sequenceVoice, ...obligationsVoice, ...abilitiesVoice, ...experienceVoice].map(catalog => catalog.file),
  ...laterMinnaCatalogs.filter(({ skill }) => voiceSkills.has(skill)).map(({ file }) => file),
  ...lateMediaCatalogs.map(({ file }) => file),
  ...[...minnaVoice, ...voiceRecheckEditions.flatMap(edition => edition.catalogs)].map(catalog => catalog.file),
]);

function extendVoiceBank(bank, extras, version, skillId, recheckedLevels = []) {
  const questions = new Map(bank.questions);
  const pairs = new Map();
  const screens = new Set([...questions.values()].map(recoveryScreen));
  for (const question of questions.values()) {
    if (question.skillId === skillId) {
      pairs.set(question.topicId, (pairs.get(question.topicId) ?? 0) + 1);
    }
  }
  for (const extra of extras) {
    for (const [id, question] of extra.questions) {
      const screen = recoveryScreen(question);
      if (questions.has(id) || screens.has(screen)) throw new Error('Выпуск диагностики содержит повтор: ' + id);
      questions.set(id, question);
      screens.add(screen);
      pairs.set(question.topicId, (pairs.get(question.topicId) ?? 0) + 1);
    }
  }
  for (const topic of bank.topics.values()) {
    const expected = recheckedLevels.includes(topic.level) ? 4 : 2;
    if (topic.skillIds.includes(skillId) && pairs.get(topic.id) !== expected) {
      throw new Error(`Число независимых проб ${skillId} для темы ${topic.id} должно быть ${expected}.`);
    }
  }
  return { ...bank, version, questions };
}

function extendCatalogBank(directory, coverage, registry, bank, catalogs, pending, version) {
  const questions = new Map(bank.questions);
  const usedScreens = new Set([...questions.values()].map(recoveryScreen));
  for (const catalog of catalogs) {
    const { file, sourceId, levels, skill, topicId, independentOnly, paired, readAudio, speaking, questionIds } = catalog;
    const raw = JSON.parse(readFileSync(join(directory, file), 'utf8').replace(/^\uFEFF/u, ''));
    if (questionIds && (raw?.version !== catalog.version ||
        !Array.isArray(raw.questions) || raw.questions.length !== questionIds.length ||
        questionIds.some((id, index) => raw.questions[index]?.id !== id) ||
        (raw.blocks !== undefined && (!Array.isArray(raw.blocks) || raw.blocks.length !== 0)))) {
      const label = skill === 'grammar' ? 'грамматических' : 'голосовых';
      throw new Error('В резерве ' + label + ' проб нарушена редакция, порядок заданий или граница практики: ' + file);
    }
    const additional = verifyRecoveryBank(raw, coverage, registry, { sourceId, locator: 'knowledge/' + file, readAudio, speaking });
    const probeMetadata = paired && new Map(raw.questions.map(question => [question.id, question]));
    const publicProbeIds = new Map();
    for (const [id, question] of additional.questions) {
      const screen = recoveryScreen(question);
      const key = recoveryPracticeKey(question.topicId, question.skillId);
      const remaining = pending.get(key);
      if (questions.has(id) || usedScreens.has(screen) || !levels.includes(question.level) || !remaining ||
          (skill && question.skillId !== skill) || (topicId && question.topicId !== topicId)) {
        throw new Error('Проба повторяется или не относится к нужной паре: ' + id);
      }
      if (remaining === 1) pending.delete(key);
      else pending.set(key, remaining - 1);
      let metadata;
      if (probeMetadata) {
        const { publicId, pairedProbeId, earlierRevealIds = [] } = probeMetadata.get(id);
        const counterpart = additional.questions.get(pairedProbeId);
        const [reading, typing] = question.ja ? [question, counterpart] : [counterpart, question];
        if (!independentOnly || id === pairedProbeId || probeMetadata.get(pairedProbeId)?.pairedProbeId !== id ||
            !reading || !typing ||
            reading.kind !== 'input' || typing.kind !== 'input' || typing.ja || typing.answers.length !== 1 ||
            reading.ja.match(/【(.)】/u)?.[1] !== typing.answers[0] || !/^q26-[0-9]{8}$/u.test(publicId) ||
            publicProbeIds.has(publicId) || bank.questions.has(publicId) || additional.questions.has(publicId) ||
            !Array.isArray(earlierRevealIds) || earlierRevealIds.some(id => bank.questions.get(id)?.skillId !== skill)) {
          throw new Error('Для самостоятельной пробы нет парной роли: ' + id);
        }
        publicProbeIds.set(publicId, id);
        metadata = { publicId, pairedProbeId, earlierRevealIds,
          ...(!question.ja && /^[シツソン]$/u.test(question.answers[0]) ? { acceptsKanaWidth: true } : {}) };
      }
      questions.set(id, independentOnly ? { ...question, independentOnly, ...metadata } : question);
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
  return extendCatalogBank(directory, coverage, registry, bank, depthCatalogs, pending, 'recovery-v5');
}

function addRechecks(directory, coverage, registry, bank, { level, catalogs, version }) {
  const pending = new Map();
  for (const topic of bank.topics.values()) {
    if (topic.level !== level) continue;
    for (const skillId of topic.skillIds.filter(id => textSkills.has(id))) {
      pending.set(recoveryPracticeKey(topic.id, skillId), 2);
    }
  }
  return extendCatalogBank(directory, coverage, registry, bank, catalogs, pending, version);
}

function coverageWithoutTopics(coverage, topicIds) {
  const excluded = new Set(topicIds);
  return { ...coverage, levels: coverage.levels.map(level => ({
    ...level, topics: level.topics.filter(topic => !excluded.has(topic.id)),
  })) };
}

function coverageBeforeSkills(coverage, laterCatalogs) {
  if (!laterCatalogs.length) return coverage;
  const laterPairs = new Set(laterCatalogs.map(({ topicId, skill }) => recoveryPracticeKey(topicId, skill)));
  return { ...coverage, levels: coverage.levels.map(level => ({
    ...level, topics: level.topics.map(topic => ({
      ...topic, skills: topic.skills.filter(({ id }) => !laterPairs.has(recoveryPracticeKey(topic.id, id))),
    })),
  })) };
}

export function loadRecoveryEditions(directory, coverage, registry, mediaDir = join(directory, '..', 'public', 'audio')) {
  // Earlier versions retain the exact topics used by sessions already stored on them.
  const minna46Coverage = coverageWithoutTopics(coverage, minna47Lessons.map(([, topicId]) => topicId));
  const minna45Coverage = coverageWithoutTopics(minna46Coverage, minna46Lessons.map(([, topicId]) => topicId));
  const minna44Coverage = coverageWithoutTopics(minna45Coverage, minna45Lessons.map(([, topicId]) => topicId));
  const minna43Coverage = coverageWithoutTopics(minna44Coverage, minna44Lessons.map(([, topicId]) => topicId));
  const minna42Coverage = coverageWithoutTopics(minna43Coverage, minna43Lessons.map(([, topicId]) => topicId));
  const minna41Coverage = coverageWithoutTopics(minna42Coverage, minna42Lessons.map(([, topicId]) => topicId));
  const minna40Coverage = coverageWithoutTopics(minna41Coverage, minna41Lessons.map(([, topicId]) => topicId));
  const minna39Coverage = coverageWithoutTopics(minna40Coverage, minna40Lessons.map(([, topicId]) => topicId));
  const minna38Coverage = coverageWithoutTopics(minna39Coverage, minna39Lessons.map(([, topicId]) => topicId));
  const minna37Coverage = coverageWithoutTopics(minna38Coverage, minna38Lessons.map(([, topicId]) => topicId));
  const experienceCoverage = coverageWithoutTopics(minna37Coverage, minna37Lessons.map(([, topicId]) => topicId));
  const abilitiesCoverage = coverageWithoutTopics(experienceCoverage, [experienceTopicId]);
  const obligationsCoverage = coverageWithoutTopics(abilitiesCoverage, [abilitiesTopicId]);
  const sequenceCoverage = coverageWithoutTopics(obligationsCoverage, [obligationsTopicId]);
  const earlyMinnaCoverage = coverageWithoutTopics(sequenceCoverage, [sequenceTopicId]);
  const wishesCoverage = coverageWithoutTopics(earlyMinnaCoverage, n4MinnaLessons.map(([, topicId]) => topicId));
  const archivedCoverage = coverageWithoutTopics(wishesCoverage, [wishesTopicId]);
  const previousCoverage = coverageBeforeSkills(archivedCoverage, skillCatalogs);
  const legacyCoverage = coverageWithoutTopics(previousCoverage, topicAdditions.map(({ topicId }) => topicId));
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
  const heardBank = extendVoiceBank(textBank, [audioBank], 'recovery-v3', 'listening');
  const spokenRaw = JSON.parse(readFileSync(join(directory, speaking.file), 'utf8').replace(/^\uFEFF/u, ''));
  const spokenBank = verifyRecoveryBank(spokenRaw, legacyCoverage, registry, { ...speaking, locator: 'knowledge/' + speaking.file });
  const voiceBank = extendVoiceBank(heardBank, [spokenBank], 'recovery-v4', 'speaking');
  const deepBank = deepenTextBank(directory, legacyCoverage, registry, voiceBank);
  const banks = [original, textBank, heardBank, voiceBank, deepBank];
  for (const edition of recheckEditions) {
    banks.push(addRechecks(directory, legacyCoverage, registry, banks.at(-1), edition));
  }
  const allTopics = recoveryTopics(previousCoverage);
  const textTopics = new Map([...allTopics].map(([id, topic]) => [id, minnaTopics.has(id)
    ? { ...topic, skillIds: topic.skillIds.filter(skill => !voiceSkills.has(skill)) }
    : topic]));
  for (const { version, additions } of topicEditions) {
    const previous = banks.at(-1);
    const available = new Set(previous.topics.keys());
    const pending = new Map();
    for (const { topicId, catalogs } of additions) {
      const topic = textTopics.get(topicId);
      if (available.has(topicId) || topic?.level !== 'N5' || topic.skillIds.length !== catalogs.length ||
          !catalogs.every(({ skill }) => topic.skillIds.includes(skill)) ||
          !topic.prerequisites.every(id => available.has(id))) {
        throw new Error('Проверьте навыки и предпосылки новой темы N5: ' + topicId);
      }
      available.add(topicId);
      for (const skill of topic.skillIds) pending.set(recoveryPracticeKey(topicId, skill), 4);
    }
    const topics = new Map([...textTopics].filter(([id]) => available.has(id)));
    const catalogs = additions.flatMap(addition => addition.catalogs);
    banks.push(extendCatalogBank(directory, coverage, registry, { ...previous, topics }, catalogs, pending, version));
  }
  const minnaCatalogs = minnaVoice.map(catalog => catalog.speaking ? catalog : { ...catalog, readAudio });
  function voiceQuestions(catalogs, skillId) {
    return catalogs.filter(catalog => (catalog.speaking ? 'speaking' : 'listening') === skillId).map(catalog => {
      const { file, speaking } = catalog;
      const raw = JSON.parse(readFileSync(join(directory, file), 'utf8').replace(/^\uFEFF/u, ''));
      return verifyRecoveryBank(raw, coverage, registry, {
        ...catalog, locator: 'knowledge/' + file, ...(speaking ? {} : { readAudio }),
      });
    });
  }
  let current = { ...banks.at(-1), topics: allTopics };
  for (const skillId of voiceSkills) {
    const extras = voiceQuestions(minnaVoice, skillId);
    if (extras.some(bank => [...bank.questions.values()].some(question => !minnaTopics.has(question.topicId)))) {
      throw new Error('Голосовая проба вне тем Minna.');
    }
    current = extendVoiceBank(current, extras, 'recovery-v16', skillId);
  }
  banks.push(current);
  for (const { version, recheckedLevels, catalogs } of voiceRecheckEditions) {
    for (const skillId of voiceSkills) {
      current = extendVoiceBank(current, voiceQuestions(catalogs, skillId), version, skillId, recheckedLevels);
    }
    banks.push(current);
  }
  const topicsBeforeSkillEditions = current.topics;
  for (const [index, { version, catalogs }] of skillEditions.entries()) {
    const laterCatalogs = skillEditions.slice(index + 1).flatMap(edition => edition.catalogs);
    const editionCoverage = coverageBeforeSkills(archivedCoverage, laterCatalogs);
    const topics = recoveryTopics(editionCoverage);
    const pairs = new Map(catalogs.map(({ topicId, skill }) => [recoveryPracticeKey(topicId, skill), 4]));
    current = extendCatalogBank(directory, editionCoverage, registry, { ...current, topics },
      catalogs, pairs, version);
    banks.push(current);
  }
  const contrastPairs = new Map(['grammar', 'writing'].map(skill => [recoveryPracticeKey(n4PlansContrast.topicId, skill), 2]));
  current = extendCatalogBank(directory, coverage, registry, current, [n4PlansContrast], contrastPairs, 'recovery-v25');
  banks.push(current);
  const kanaPair = recoveryPracticeKey(n5KanaConfusable.topicId, n5KanaConfusable.skill);
  const archivedKana = extendCatalogBank(directory, coverage, registry, current, [n5KanaConfusableArchive],
    new Map([[kanaPair, 16]]), 'recovery-v26');
  current = extendCatalogBank(directory, coverage, registry, current, [n5KanaConfusable], new Map([[kanaPair, 16]]), 'recovery-v27');
  const publicProbeIds = new Map();
  const protectedRevealIds = new Set();
  for (const [id, { publicId, pairedProbeId, earlierRevealIds, ja, answers }] of current.questions) {
    if (!pairedProbeId) continue;
    const archived = archivedKana.questions.get(id);
    if (!archived?.independentOnly || Boolean(archived.ja) !== Boolean(ja) ||
        archived.answers.length !== answers.length || archived.answers.some((answer, index) => answer !== answers[index])) {
      throw new Error('В редакции v26 отсутствует равнозначная самостоятельная проба: ' + id);
    }
    archivedKana.questions.set(id, { ...archived, publicId, pairedProbeId, earlierRevealIds });
    publicProbeIds.set(publicId, id);
    protectedRevealIds.add(pairedProbeId);
    for (const revealer of earlierRevealIds) protectedRevealIds.add(revealer);
  }
  banks.push({ ...archivedKana, publicProbeIds, acceptsLegacyProbeIds: true });
  current = { ...current, publicProbeIds, protectedRevealIds };
  banks.push(current);
  current = extendKanaIndependentBank(directory, registry, current);
  banks.push(current);
  const wishesPairs = new Map(wishesCatalogs.map(({ skill }) => [recoveryPracticeKey(wishesTopicId, skill), 4]));
  current = extendCatalogBank(directory, wishesCoverage, registry, { ...current, topics: recoveryTopics(wishesCoverage) },
    wishesCatalogs, wishesPairs, 'recovery-v29');
  banks.push(current);
  const n4MinnaPairs = new Map(n4MinnaCatalogs.map(({ topicId, skill }) => [recoveryPracticeKey(topicId, skill), 4]));
  current = extendCatalogBank(directory, earlyMinnaCoverage, registry, { ...current, topics: recoveryTopics(earlyMinnaCoverage) },
    n4MinnaCatalogs, n4MinnaPairs, 'recovery-v30');
  banks.push(current);
  const voiceCatalogs = earlyVoice.map(catalog => catalog.speaking ? catalog : { ...catalog, readAudio });
  const pairs = new Map();
  for (const topicId of [wishesTopicId, ...n4MinnaLessons.map(([, id]) => id)]) {
    for (const skill of voiceSkills) pairs.set(recoveryPracticeKey(topicId, skill), 4);
  }
  for (const skill of ['reading', 'listening', 'writing']) pairs.set(recoveryPracticeKey(entryText.topicId, skill), 2);
  current = extendCatalogBank(directory, earlyMinnaCoverage, registry, current, [...voiceCatalogs, entryText], pairs, 'recovery-v31');
  banks.push(current);
  const sequencePairs = new Map(sequenceCatalogs.map(({ skill }) => [recoveryPracticeKey(sequenceTopicId, skill), 4]));
  current = extendCatalogBank(directory, sequenceCoverage, registry, { ...current, topics: recoveryTopics(sequenceCoverage) },
    sequenceCatalogs, sequencePairs, 'recovery-v32');
  banks.push(current);
  const sequenceVoiceCatalogs = sequenceVoice.map(catalog => catalog.speaking ? catalog : { ...catalog, readAudio });
  const sequenceVoicePairs = new Map(sequenceVoiceCatalogs.map(({ topicId, skill }) => [recoveryPracticeKey(topicId, skill), 4]));
  current = extendCatalogBank(directory, sequenceCoverage, registry, current, sequenceVoiceCatalogs, sequenceVoicePairs,
    'recovery-v33');
  banks.push(current);
  const obligationsCatalogs = [...obligationsText, ...obligationsVoice.map(catalog =>
    catalog.speaking ? catalog : { ...catalog, readAudio })];
  const obligationsPairs = new Map(obligationsCatalogs.map(({ skill }) => [recoveryPracticeKey(obligationsTopicId, skill), 4]));
  current = extendCatalogBank(directory, obligationsCoverage, registry, { ...current, topics: recoveryTopics(obligationsCoverage) },
    obligationsCatalogs, obligationsPairs, 'recovery-v34');
  banks.push(current);
  const abilitiesCatalogs = [...abilitiesText, ...abilitiesVoice.map(catalog =>
    catalog.speaking ? catalog : { ...catalog, readAudio })];
  const abilitiesPairs = new Map(abilitiesCatalogs.map(({ skill }) => [recoveryPracticeKey(abilitiesTopicId, skill), 4]));
  current = extendCatalogBank(directory, abilitiesCoverage, registry, { ...current, topics: recoveryTopics(abilitiesCoverage) },
    abilitiesCatalogs, abilitiesPairs, 'recovery-v35');
  banks.push(current);
  const experienceCatalogs = [...experienceText, ...experienceVoice.map(catalog =>
    catalog.speaking ? catalog : { ...catalog, readAudio })];
  const experiencePairs = new Map(experienceCatalogs.map(({ skill }) => [recoveryPracticeKey(experienceTopicId, skill), 4]));
  current = extendCatalogBank(directory, experienceCoverage, registry, { ...current, topics: recoveryTopics(experienceCoverage) },
    experienceCatalogs, experiencePairs, 'recovery-v36');
  banks.push(current);
  const laterPracticeCatalogs = [];
  for (const [version, editionCoverage, catalogs] of [
    ['recovery-v37', minna37Coverage, minna37Catalogs], ['recovery-v38', minna38Coverage, minna38Catalogs],
    ['recovery-v39', minna39Coverage, minna39Catalogs], ['recovery-v40', minna40Coverage, minna40Catalogs],
    ['recovery-v41', minna41Coverage, minna41Catalogs], ['recovery-v42', minna42Coverage, minna42Catalogs],
    ['recovery-v43', minna43Coverage, minna43Catalogs], ['recovery-v44', minna44Coverage, minna44Catalogs],
    ['recovery-v45', minna45Coverage, minna45Catalogs], ['recovery-v46', minna46Coverage, minna46Catalogs],
    ['recovery-v47', coverage, minna47Catalogs],
  ]) {
    const withAudio = catalogs.map(catalog => catalog.skill === 'listening' ? { ...catalog, readAudio } : catalog);
    const editionPairs = new Map(withAudio.map(({ topicId, skill }) => [recoveryPracticeKey(topicId, skill), 4]));
    current = extendCatalogBank(directory, editionCoverage, registry, { ...current, topics: recoveryTopics(editionCoverage) },
      withAudio, editionPairs, version);
    banks.push(current);
    laterPracticeCatalogs.push(...withAudio);
  }
  const lateMedia = lateMediaCatalogs.map(catalog => catalog.speaking ? catalog : { ...catalog, readAudio });
  const lateMediaPairs = new Map(lateMedia.map(({ topicId, skill, questionIds }) =>
    [recoveryPracticeKey(topicId, skill), questionIds.length]));
  current = extendCatalogBank(directory, coverage, registry, current, lateMedia, lateMediaPairs, 'recovery-v48');
  banks.push(current);
  for (const [version, catalogs] of [
    ['recovery-v49', grammarRechecks],
    ['recovery-v50', grammarRechecks50],
  ]) {
    const pairs = new Map(catalogs.map(({ topicId, skill, questionIds }) =>
      [recoveryPracticeKey(topicId, skill), questionIds.length]));
    current = extendCatalogBank(directory, coverage, registry, current, catalogs, pairs, version);
    banks.push(current);
  }
  archiveRecoveryQuestions(banks);
  const practice = loadRecoveryPractice(directory, current, registry,
    [...expansions, audioCatalog, speaking, ...topicCatalogs, ...minnaCatalogs, ...skillCatalogs, ...wishesCatalogs, ...n4MinnaCatalogs,
      ...voiceCatalogs, ...sequenceCatalogs, ...sequenceVoiceCatalogs, ...obligationsCatalogs, ...abilitiesCatalogs, ...experienceCatalogs,
      ...laterPracticeCatalogs]);
  const prerequisites = loadRecoveryPrerequisites(join(directory, 'recovery-prerequisites.json'),
    current.topics, practice.byTopicSkill, topicsBeforeSkillEditions);
  return { current, editions: new Map(banks.map(bank => [bank.version, bank])),
    practice, prerequisites, assets };
}
