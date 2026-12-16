import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { loadCourse } from '../lib/course.mjs';
import { assessmentContentHash, verifyCourseAssessment } from '../lib/course-assessment.mjs';
import { loadCourseCoverage } from '../lib/course-coverage.mjs';
import { loadRecoveryEditions, recoveryVoiceFiles } from '../lib/recovery-editions.mjs';
import { minnaCoursePositions } from '../lib/minna-sequence.mjs';
import { coursePracticeRoute, selectCourseContinuation, isN4EntryProbe, n4EntryPurpose,
  n4EntryPrerequisite } from '../lib/recovery-next-step.mjs';
import { loadRecoveryTransfers, publicRecoveryTransfer } from '../lib/recovery-transfer.mjs';
import { applyRecoveryAction, recoveryProbeAvailableAt, recoveryView } from '../lib/recovery-flow.mjs';
import { gradeRecoveryPractice, recoveryPracticeKey } from '../lib/recovery-practice.mjs';
import { supportingRecoveryPractice, verifyRecoveryPrerequisites } from '../lib/recovery-prerequisites.mjs';
import { gradeSpeaking } from '../lib/recovery-speaking.mjs';
import { loadSourceRegistry } from '../lib/source-registry.mjs';

const root = resolve(import.meta.dirname, '..');
const knowledge = join(root, 'knowledge');
const course = loadCourse(join(root, 'public', 'course.json'));
const registry = loadSourceRegistry(join(knowledge, 'sources.json'));
const coverage = loadCourseCoverage(join(knowledge, 'coverage.json'), course, verifyCourseAssessment(course, registry));
const wishesId = 'n5-wishes-and-purpose';
const voiceSkills = ['listening', 'speaking'];
const minnaN4 = [
  [14, 'n4-requests-help-and-actions', ['n5-time-and-polite-verbs', 'n5-actions-and-invitations']],
  [15, 'n4-permission-and-state', ['n4-requests-help-and-actions']],
];
const sequences = [16, 'n4-sequences-and-descriptions', ['n5-adjective-description', 'n4-requests-help-and-actions']];
const obligations = [17, 'n4-negative-requests-and-obligations',
  ['n4-requests-help-and-actions', 'n4-permission-and-state']];
const abilities = [18, 'n4-abilities-and-hobbies',
  ['n4-requests-help-and-actions', 'n4-negative-requests-and-obligations']];
const experience = [19, 'n4-experience-and-changes', ['n4-requests-help-and-actions', 'n4-abilities-and-hobbies']];
const minna37 = [
  [20, 'n4-plain-conversation', ['n4-experience-and-changes', 'n4-negative-requests-and-obligations']],
  [21, 'n4-opinions-and-quotes', ['n4-plain-conversation']],
  [22, 'n4-noun-modifiers', ['n4-plain-conversation', 'n4-opinions-and-quotes']],
];
const minna38 = [
  [23, 'n4-time-and-results', ['n4-plain-conversation', 'n4-sequences-and-descriptions']],
  [24, 'n4-favors-and-gifts', ['n5-means-and-giving', 'n4-requests-help-and-actions']],
  [25, 'n4-conditional-plans', ['n4-plain-conversation', 'n4-time-and-results']],
];
const minna39 = [
  [26, 'n4-explanations-and-help', ['n4-plain-conversation', 'n4-favors-and-gifts', 'n4-conditional-plans']],
  [27, 'n4-potential-and-perception', ['n4-abilities-and-hobbies', 'n5-presence-and-location']],
  [28, 'n4-habits-and-reasons',
    ['n4-sequences-and-descriptions', 'n5-quantity-duration-frequency', 'n5-preferences-understanding-and-reasons']],
];
const minna40 = [
  [29, 'n4-resulting-states-and-mishaps', ['n4-experience-and-changes', 'n4-habits-and-reasons']],
  [30, 'n4-preparations-and-arrangements', ['n4-resulting-states-and-mishaps', 'n5-presence-and-location']],
  [31, 'n4-intentions-and-schedules',
    ['n5-actions-and-invitations', 'n4-opinions-and-quotes', 'n4-preparations-and-arrangements']],
];
const minna41 = [
  [32, 'n4-advice-and-probability', ['n4-opinions-and-quotes', 'n4-negative-requests-and-obligations']],
  [33, 'n4-signs-and-messages', ['n4-permission-and-state', 'n4-opinions-and-quotes']],
  [34, 'n4-instructions-and-order',
    ['n4-signs-and-messages', 'n4-time-and-results', 'n4-negative-requests-and-obligations']],
];
const minna42 = [
  [35, 'n4-conditions-and-advice', ['n4-conditional-plans', 'n4-advice-and-probability']],
  [36, 'n4-goals-and-efforts', ['n4-potential-and-perception', 'n4-habits-and-reasons']],
  [37, 'n4-passive-events', ['n4-plain-conversation', 'n4-favors-and-gifts']],
];
const minna43 = [
  [38, 'n4-actions-as-topics',
    ['n4-plain-conversation', 'n5-preferences-understanding-and-reasons', 'n4-resulting-states-and-mishaps']],
  [39, 'n4-causes-and-reactions',
    ['n4-sequences-and-descriptions', 'n4-plain-conversation', 'n5-means-and-giving']],
  [40, 'n4-indirect-questions-and-trials',
    ['n4-opinions-and-quotes', 'n4-permission-and-state']],
];
const minna44 = [
  [41, 'n4-polite-gifts-and-help', ['n4-favors-and-gifts', 'n4-explanations-and-help']],
  [42, 'n4-purpose-and-use',
    ['n4-goals-and-efforts', 'n4-actions-as-topics', 'n5-quantity-duration-frequency']],
  [43, 'n4-appearances-and-returns',
    ['n4-advice-and-probability', 'n4-sequences-and-descriptions', 'n5-travel-and-companions']],
];
const minna45 = [
  [44, 'n4-excess-ease-and-change', ['n5-adjective-description', 'n4-experience-and-changes', 'n4-requests-help-and-actions']],
  [45, 'n4-contingencies-and-setbacks',
    ['n4-plain-conversation', 'n4-conditions-and-advice', 'n4-purpose-and-use']],
  [46, 'n4-stages-and-expectations',
    ['n4-plain-conversation', 'n4-advice-and-probability', 'n4-appearances-and-returns']],
];
const minna46 = [
  [47, 'n4-reports-and-clues', ['n4-opinions-and-quotes', 'n4-signs-and-messages', 'n4-appearances-and-returns']],
  [48, 'n4-instructions-and-permission', ['n4-permission-and-state', 'n4-passive-events']],
  [49, 'n4-respectful-actions',
    ['n4-requests-help-and-actions', 'n4-polite-gifts-and-help', 'n4-instructions-and-permission']],
];
const minna47 = [
  [50, 'n4-humble-messages', ['n4-respectful-actions', 'n4-polite-gifts-and-help', 'n5-travel-and-companions']],
];
const voicedTopics = [wishesId, ...minnaN4.map(([, id]) => id)];

test('После исчерпания прежних проб переход к N4 получает отдельную пару по каждому навыку', () => {
  const { current, editions } = loadRecoveryEditions(knowledge, coverage, registry);
  const archive = editions.get('recovery-v30');
  const prior = editions.get('recovery-v32');
  const entry = { purpose: n4EntryPurpose, matches: isN4EntryProbe };
  for (const skillId of ['reading', 'listening', 'writing']) {
    let saved;
    const start = { action: 'start', skillId, level: 'N5', topicId: n4EntryPrerequisite };
    const apply = (bank, input, check) => applyRecoveryAction(bank, saved,
      { skillId, ...input }, new Date(), undefined, undefined, undefined, check);
    const issued = new Set();
    function answer(bank) {
      const { exerciseId } = saved;
      assert.ok(!issued.has(exerciseId));
      issued.add(exerciseId);
      saved = apply(bank, { action: 'answer', exerciseId, answer: bank.questions.get(exerciseId).answers[0] }).state;
      assert.equal(saved.feedback.status, 'correct');
      saved = apply(bank, { action: 'advance' }).state;
    }
    for (let round = 0; round < 2; round++) {
      saved = apply(archive, start).state;
      answer(archive);
      answer(archive);
      assert.equal(saved.step, 'complete');
    }
    assert.equal(saved.evidence.length, 4);
    for (const [round, bank] of [prior, current].entries()) {
      assert.equal(apply(bank, start), null);
      saved = apply(bank, start, entry).state;
      assert.equal(saved.evidence.length, 4 + round);
      assert.ok(!archive.questions.has(saved.exerciseId));
      const question = bank.questions.get(saved.exerciseId);
      assert.ok(isN4EntryProbe(question));
      assert.equal(recoveryView(bank, saved, skillId).question.id, question.id);
      assert.equal(saved.bankVersion, bank.version);
      assert.equal(current.questions.get(question.id), question);
      answer(bank);
      assert.equal(saved.step, 'complete');
      assert.equal(saved.evidence.at(-1).purpose, n4EntryPurpose);
      assert.equal(saved.result.bankVersion, bank.version);
      assert.equal(saved.result.attempts.at(-1).exerciseId, question.id);
    }
    assert.equal(apply(current, start, entry), null);
    assert.equal(issued.size, 6);
  }
});

test('Прежние банки неизменны, а текущий покрывает текстовые и голосовые темы карты', () => {
  const { current, editions, practice, assets } = loadRecoveryEditions(knowledge, coverage, registry);
  const original = editions.get('recovery-v1');
  const textBank = editions.get('recovery-v2');
  const heardBank = editions.get('recovery-v3');
  const voiceBank = editions.get('recovery-v4');
  const deepBank = editions.get('recovery-v5');
  const n5Bank = editions.get('recovery-v6');
  const n4Bank = editions.get('recovery-v7');
  const n3Bank = editions.get('recovery-v8');
  const n2Bank = editions.get('recovery-v9');
  const n1Bank = editions.get('recovery-v10');
  const referenceBank = editions.get('recovery-v11');
  const placeBank = editions.get('recovery-v12');
  const meansBank = editions.get('recovery-v13');
  const descriptionsBank = editions.get('recovery-v14');
  const minnaTextBank = editions.get('recovery-v15');
  const minnaVoiceBank = editions.get('recovery-v16');
  const n5VoiceBank = editions.get('recovery-v17');
  const voiceRecheckBank = editions.get('recovery-v18');
  const requestsBank = editions.get('recovery-v19');
  const dailyBank = editions.get('recovery-v20');
  const permissionBank = editions.get('recovery-v21');
  const conditionsBank = editions.get('recovery-v22');
  const movementBank = editions.get('recovery-v23');
  const kanaBank = editions.get('recovery-v24');
  const contrastBank = editions.get('recovery-v25');
  const kanaArchive = editions.get('recovery-v26');
  const kanaOriginal = editions.get('recovery-v27');
  const kanaIndependent = editions.get('recovery-v28');
  const wishesBank = editions.get('recovery-v29');
  const orderedBanks = [...editions.values()];
  assert.equal(original.questions.size, 56);
  assert.equal(textBank.questions.size, 146);
  assert.equal(heardBank.questions.size, 176);
  assert.equal(voiceBank.questions.size, 204);
  assert.equal(deepBank.questions.size, 248);
  assert.equal(n5Bank.questions.size, 320);
  assert.equal(n4Bank.questions.size, 352);
  assert.equal(n3Bank.questions.size, 382);
  assert.equal(n2Bank.questions.size, 412);
  assert.equal(n1Bank.questions.size, 438);
  assert.equal(referenceBank.questions.size, 450);
  assert.equal(placeBank.questions.size, 462);
  assert.equal(meansBank.questions.size, 474);
  assert.equal(descriptionsBank.questions.size, 510);
  assert.equal(minnaTextBank.questions.size, 582);
  assert.equal(minnaVoiceBank.questions.size, 630);
  assert.equal(n5VoiceBank.questions.size, 694);
  assert.equal(voiceRecheckBank.questions.size, 736);
  assert.equal(requestsBank.questions.size, 740);
  assert.equal(dailyBank.questions.size, 744);
  assert.equal(permissionBank.questions.size, 748);
  assert.equal(conditionsBank.questions.size, 756);
  assert.equal(movementBank.questions.size, 764);
  assert.equal(kanaBank.questions.size, 768);
  assert.equal(contrastBank.questions.size, 772);
  assert.equal(kanaArchive.questions.size, 788);
  assert.equal(kanaOriginal.questions.size, 788);
  assert.equal(kanaIndependent.questions.size, 820);
  assert.equal(wishesBank.questions.size, 836);
  const textMinna = editions.get('recovery-v30');
  assert.equal(textMinna.questions.size, 860);
  for (const [id, question] of textMinna.questions) assert.equal(current.questions.get(id), question);
  const earlyVoice = editions.get('recovery-v31');
  assert.equal(earlyVoice.questions.size, 890);
  for (const [id, question] of earlyVoice.questions) assert.equal(current.questions.get(id), question);
  const sequenceText = editions.get('recovery-v32');
  assert.equal(sequenceText.questions.size, 902);
  const sequenceVoice = editions.get('recovery-v33');
  assert.equal(sequenceVoice.questions.size, 910);
  const obligationsBank = editions.get('recovery-v34');
  assert.equal(obligationsBank.questions.size, 930);
  assert.equal(obligationsBank.topics.size, 41);
  assert.equal(obligationsBank.topics.has(abilities[1]), false);
  assert.equal(assessmentContentHash([...obligationsBank.topics, ...obligationsBank.questions]),
    '4094bc8389210f08535c699e58c7b1a9fd8abed7e4ec64f799c57b2307b1a1bf');
  const abilitiesBank = editions.get('recovery-v35');
  assert.equal(abilitiesBank.questions.size, 950);
  assert.equal(abilitiesBank.topics.size, 42);
  assert.equal(abilitiesBank.topics.has(experience[1]), false);
  const bankHash = bank => assessmentContentHash([...bank.topics, ...bank.questions]);
  assert.equal(bankHash(abilitiesBank), 'ef2583608a5dab5d92760dce218e83070c8a3ebbe5788c5b1706edb0c010fbb8');
  const experienceBank = editions.get('recovery-v36');
  assert.equal(experienceBank.questions.size, 970);
  assert.equal(experienceBank.topics.size, 43);
  assert.equal(bankHash(experienceBank), 'a322e97ce09202476358be0766f5de31c4399e7ee49788286d31f458fb400ddf');
  const minna37Bank = editions.get('recovery-v37');
  assert.equal(minna37Bank.questions.size, 1030);
  assert.equal(minna37Bank.topics.size, 46);
  assert.equal(bankHash(minna37Bank), 'c701af056e7363ca5159efc5cd52a564379464233fa534b1b1cf399fa23b0c70');
  const minna38Bank = editions.get('recovery-v38');
  assert.equal(minna38Bank.questions.size, 1090);
  assert.equal(minna38Bank.topics.size, 49);
  assert.equal(bankHash(minna38Bank), '2fe6d606b692d30bd4ca01e529fe93c5557eba7e8831ce08336a0317697a00ac');
  const minna39Bank = editions.get('recovery-v39');
  assert.equal(minna39Bank.questions.size, 1150);
  assert.equal(minna39Bank.topics.size, 52);
  assert.equal(bankHash(minna39Bank), '7dd7ca38bb0bcbe5938f62c4e6505d91d86b335df88a90fc4bff2bd2658b6525');
  const minna40Bank = editions.get('recovery-v40');
  assert.equal(minna40Bank.questions.size, 1210);
  assert.equal(minna40Bank.topics.size, 55);
  assert.equal(bankHash(minna40Bank), 'fe4469a9c743298e34b5c17ea65c66d7b9a32a590cc779b00bc018a35d12a397');
  const minna41Bank = editions.get('recovery-v41');
  assert.equal(minna41Bank.questions.size, 1270);
  assert.equal(minna41Bank.topics.size, 58);
  assert.equal(bankHash(minna41Bank), '476f0d0ea8e5703c40029dddaef41cbb277accc43c186b9538c367a9427c5545');
  const minna42Bank = editions.get('recovery-v42');
  assert.equal(minna42Bank.questions.size, 1330);
  assert.equal(minna42Bank.topics.size, 61);
  assert.equal(bankHash(minna42Bank), '864def4253158107a0d58e93c118e701962e33a0b1afd89e16fbf5f1c9b1e479');
  const minna43Bank = editions.get('recovery-v43');
  assert.equal(minna43Bank.questions.size, 1390);
  assert.equal(minna43Bank.topics.size, 64);
  assert.equal(bankHash(minna43Bank), '0e8717085136db4edc78292fcc6d2256bded0ee75f7be2c67651103ba0fa1d94');
  const minna44Bank = editions.get('recovery-v44');
  assert.equal(minna44Bank.questions.size, 1450);
  assert.equal(minna44Bank.topics.size, 67);
  assert.equal(bankHash(minna44Bank), 'b1d40d08693b13b9fa79c3255b6fc267780b919b7d54998353af2c925dd5ae79');
  assert.equal(assessmentContentHash([...editions].slice(0, 44).map(([version, bank]) => [version, bankHash(bank)])),
    '9a41cb7b6f44906bbfce082ba89936563113dfc6c0bb3fad5b063adc1fcfddb4');
  const minna45Bank = editions.get('recovery-v45');
  assert.equal(minna45Bank.questions.size, 1510);
  assert.equal(minna45Bank.topics.size, 70);
  assert.equal(bankHash(minna45Bank), '56d17da83ca0440ce2fb5988f984d5d8f3f3931d1bd1c6dcc22f3badc2d7ccc3');
  assert.equal(assessmentContentHash([...editions].slice(0, 45).map(([version, bank]) => [version, bankHash(bank)])),
    'f831de3d1b69e40c4f2ede28600e6b9647026ef689a522cdb6bb95660c0a5c55');
  const minna46Bank = editions.get('recovery-v46');
  assert.equal(minna46Bank.questions.size, 1570);
  assert.equal(minna46Bank.topics.size, 73);
  assert.equal(bankHash(minna46Bank), '35001e66e1e56f3082b6c45b325081cb1e83cc8763d769f4c409a2c7f55effd7');
  assert.equal(assessmentContentHash([...editions].slice(0, 46).map(([version, bank]) => [version, bankHash(bank)])),
    '654c7d61534b2e417a2ad203b1c305c882954755e80880dccbd96f3be6a90649');
  const minna47Bank = editions.get('recovery-v47');
  assert.equal(minna47Bank.questions.size, 1590);
  assert.equal(minna47Bank.topics.size, 74);
  assert.equal(bankHash(minna47Bank), 'e610afcd2755927fff1f873e5a03069d54bd72ba8cad39ca84d085b55c376fd4');
  const minna48Bank = editions.get('recovery-v48');
  assert.equal(minna48Bank.questions.size, 1606);
  assert.equal(minna48Bank.topics, minna47Bank.topics);
  assert.equal(bankHash(minna48Bank), '504bfb2e82f4d86d905896140d3ef9adeacca3c2139372521a927c1502812e87');
  assert.equal(assessmentContentHash([...editions].slice(0, 48).map(([version, bank]) => [version, bankHash(bank)])),
    '0fdfd6710c883f55e3f4be1790c86b5459275652a2343210c73aebdb8b2954e6');
  const minna49Bank = editions.get('recovery-v49');
  assert.equal(minna49Bank.questions.size, 1618);
  assert.equal(minna49Bank.topics, minna48Bank.topics);
  assert.equal(bankHash(minna49Bank), '803e264265cea2e978b45d4e7f38d79a46a1f241ed0ad5aa0472f1a32d44457a');
  assert.equal(assessmentContentHash([...editions].slice(0, 49).map(([version, bank]) => [version, bankHash(bank)])),
    'e05cd0a18a97dfa3d939eed960029e247cb139540cd439f0a81fda2511389a47');
  assert.equal(current.version, 'recovery-v50');
  assert.equal(current.questions.size, 1640);
  assert.equal(current.topics, minna49Bank.topics);
  assert.equal(editions.size, 50);
  assert.equal(assets.size, 335);
  assertLateMedia(minna48Bank, new Map([...editions].slice(0, 48)), practice, assets, minna47Bank);
  const fresh = [...minna49Bank.questions.values()].filter(q => !minna48Bank.questions.has(q.id));
  assert.equal(fresh.length, 12);
  for (const [index, question] of fresh.entries()) {
    assert.equal(question.independentOnly, true);
    assert.equal(question.skillId, 'grammar');
    assert.equal(question.kind, index % 2 ? 'input' : 'choice');
    assert.equal(question.topicId, index < 6 ? 'n5-wishes-and-purpose' : 'n4-requests-help-and-actions');
    assert.ok([...practice.blocks.values()].every(block => block.exercise.id !== question.id));
    assert.ok([...editions.values()].slice(0, 48).every(bank => !bank.questions.has(question.id)));
    assert.deepEqual(current.questions.get(question.id), question);
  }
  const additions = [...current.questions.values()].filter(q => !minna49Bank.questions.has(q.id));
  assert.equal(additions.length, 22);
  for (const [index, question] of additions.entries()) {
    assert.equal(question.independentOnly, true);
    assert.equal(question.skillId, 'grammar');
    assert.equal(question.kind, index % 2 ? 'input' : 'choice');
    assert.equal(question.topicId, index < 6 ? 'n4-permission-and-state' :
      index < 14 ? 'n4-sequences-and-descriptions' : 'n4-negative-requests-and-obligations');
    assert.ok([...practice.blocks.values()].every(block => block.exercise.id !== question.id));
    assert.ok([...editions.values()].every(bank => bank === current || !bank.questions.has(question.id)));
  }
  assert.deepEqual(sequenceVoice.topics, sequenceText.topics);
  assert.deepEqual(new Map([...obligationsBank.topics].filter(([id]) => id !== obligations[1])), sequenceVoice.topics);
  assert.deepEqual(new Map([...abilitiesBank.topics].filter(([id]) => id !== abilities[1])), obligationsBank.topics);
  assert.deepEqual(new Map([...experienceBank.topics].filter(([id]) => id !== experience[1])), abilitiesBank.topics);
  assert.deepEqual(new Map([...minna37Bank.topics].filter(([id]) => experienceBank.topics.has(id))), experienceBank.topics);
  assert.deepEqual(new Map([...minna38Bank.topics].filter(([id]) => minna37Bank.topics.has(id))), minna37Bank.topics);
  assert.deepEqual(new Map([...minna39Bank.topics].filter(([id]) => minna38Bank.topics.has(id))), minna38Bank.topics);
  assert.deepEqual(new Map([...minna40Bank.topics].filter(([id]) => minna39Bank.topics.has(id))), minna39Bank.topics);
  assert.deepEqual(new Map([...minna41Bank.topics].filter(([id]) => minna40Bank.topics.has(id))), minna40Bank.topics);
  assert.deepEqual(new Map([...minna42Bank.topics].filter(([id]) => minna41Bank.topics.has(id))), minna41Bank.topics);
  assert.deepEqual(new Map([...minna43Bank.topics].filter(([id]) => minna42Bank.topics.has(id))), minna42Bank.topics);
  assert.deepEqual(new Map([...minna44Bank.topics].filter(([id]) => minna43Bank.topics.has(id))), minna43Bank.topics);
  assert.deepEqual(new Map([...minna45Bank.topics].filter(([id]) => minna44Bank.topics.has(id))), minna44Bank.topics);
  assert.deepEqual(new Map([...minna46Bank.topics].filter(([id]) => minna45Bank.topics.has(id))), minna45Bank.topics);
  assert.deepEqual(new Map([...minna47Bank.topics].filter(([id]) => minna46Bank.topics.has(id))), minna46Bank.topics);
  for (const [id, question] of minna45Bank.questions) assert.equal(minna46Bank.questions.get(id), question, id);
  for (const [id, question] of minna46Bank.questions) assert.equal(minna47Bank.questions.get(id), question, id);
  for (const [id, question] of minna47Bank.questions) assert.equal(current.questions.get(id), question, id);
  for (const [id, question] of sequenceText.questions) assert.equal(sequenceVoice.questions.get(id), question);
  for (const [id, question] of sequenceVoice.questions) assert.equal(obligationsBank.questions.get(id), question);
  for (const [id, question] of obligationsBank.questions) assert.equal(abilitiesBank.questions.get(id), question);
  for (const [id, question] of abilitiesBank.questions) assert.equal(experienceBank.questions.get(id), question);
  for (const [id, question] of experienceBank.questions) assert.equal(minna37Bank.questions.get(id), question);
  for (const [id, question] of minna37Bank.questions) assert.equal(minna38Bank.questions.get(id), question);
  for (const [id, question] of minna38Bank.questions) assert.equal(minna39Bank.questions.get(id), question);
  for (const [id, question] of minna39Bank.questions) assert.equal(minna40Bank.questions.get(id), question);
  for (const [id, question] of minna40Bank.questions) assert.equal(minna41Bank.questions.get(id), question);
  for (const [id, question] of minna41Bank.questions) assert.equal(minna42Bank.questions.get(id), question);
  for (const [id, question] of minna42Bank.questions) assert.equal(minna43Bank.questions.get(id), question);
  for (const [id, question] of minna43Bank.questions) assert.equal(minna44Bank.questions.get(id), question);
  const revised = [];
  for (const [id, question] of minna44Bank.questions) {
    const next = minna45Bank.questions.get(id);
    if (question === next) continue;
    assert.ok(['writing', 'speaking'].includes(question.skillId));
    assert.notEqual(next.prompt, question.prompt, id);
    assert.deepEqual(next, { ...question, prompt: next.prompt }, id);
    revised.push(id);
  }
  assert.equal(revised.length, 139);
  assert.match(minna44Bank.questions.get('speak-minna-38-paper-boats').prompt, /のが好きです/u);
  assert.doesNotMatch(minna45Bank.questions.get('speak-minna-38-paper-boats').prompt, /のが好きです/u);
  const freshVoice = [...sequenceVoice.questions.values()].filter(question => !sequenceText.questions.has(question.id));
  assert.ok(freshVoice.every(({ level, topicId }) => level === 'N4' && topicId === sequences[1]));
  assert.deepEqual(voiceSkills.map(skill => freshVoice.filter(({ skillId }) => skillId === skill).length), [4, 4]);
  const lessonSkills = ['grammar', 'reading', 'writing', ...voiceSkills];
  for (const [previous, bank, lessons] of [[sequenceVoice, obligationsBank, [obligations]],
    [obligationsBank, abilitiesBank, [abilities]], [abilitiesBank, experienceBank, [experience]],
    [experienceBank, minna37Bank, minna37], [minna37Bank, minna38Bank, minna38], [minna38Bank, minna39Bank, minna39],
    [minna39Bank, minna40Bank, minna40], [minna40Bank, minna41Bank, minna41], [minna41Bank, minna42Bank, minna42],
    [minna42Bank, minna43Bank, minna43], [minna43Bank, minna44Bank, minna44], [minna44Bank, minna45Bank, minna45],
    [minna45Bank, minna46Bank, minna46], [minna46Bank, minna47Bank, minna47]]) {
    const fresh = [...bank.questions.values()].filter(question => !previous.questions.has(question.id));
    assert.ok(fresh.every(({ level, topicId }) => level === 'N4' && lessons.some(([, id]) => id === topicId)));
    for (const [, id] of lessons) {
      assert.deepEqual(lessonSkills.map(skill => fresh.filter(({ skillId, topicId }) => skillId === skill && topicId === id).length),
        [4, 4, 4, 4, 4]);
    }
  }
  for (const [id, question] of original.questions) assert.deepEqual(current.questions.get(id), question);
  for (const [id, question] of textBank.questions) assert.deepEqual(current.questions.get(id), question);
  for (const [id, question] of heardBank.questions) assert.deepEqual(current.questions.get(id), question);
  for (const [id, question] of voiceBank.questions) assert.deepEqual(current.questions.get(id), question);
  for (const [id, question] of deepBank.questions) assert.deepEqual(current.questions.get(id), question);
  for (const [id, question] of n2Bank.questions) assert.equal(current.questions.get(id), question);
  for (const [id, question] of n1Bank.questions) assert.equal(current.questions.get(id), question);
  for (const [id, question] of referenceBank.questions) assert.equal(current.questions.get(id), question);
  for (const [id, question] of placeBank.questions) assert.equal(current.questions.get(id), question);
  for (const [id, question] of meansBank.questions) assert.equal(current.questions.get(id), question);
  for (const [id, question] of descriptionsBank.questions) assert.equal(current.questions.get(id), question);
  for (const [id, question] of minnaTextBank.questions) assert.equal(current.questions.get(id), question);
  for (const [id, question] of minnaVoiceBank.questions) assert.equal(current.questions.get(id), question);
  for (const [id, question] of n5VoiceBank.questions) assert.equal(current.questions.get(id), question);
  for (const [id, question] of voiceRecheckBank.questions) assert.equal(current.questions.get(id), question);
  for (const [id, question] of requestsBank.questions) assert.equal(current.questions.get(id), question);
  for (const [id, question] of dailyBank.questions) assert.equal(current.questions.get(id), question);
  for (const [id, question] of permissionBank.questions) assert.equal(current.questions.get(id), question);
  for (const [id, question] of conditionsBank.questions) assert.equal(current.questions.get(id), question);
  for (const [id, question] of movementBank.questions) assert.equal(current.questions.get(id), question);
  for (const [id, question] of kanaBank.questions) assert.equal(current.questions.get(id), question);
  for (const [id, question] of contrastBank.questions) assert.equal(current.questions.get(id), question);
  assert.deepEqual(kanaIndependent.topics, kanaBank.topics);
  assert.deepEqual(new Map([...wishesBank.topics].filter(([id]) => id !== wishesId)), kanaIndependent.topics);
  assert.deepEqual(new Map([...current.topics].filter(([id]) => wishesBank.topics.has(id))), wishesBank.topics);
  for (const [id, question] of kanaIndependent.questions) assert.equal(current.questions.get(id), question);
  for (const [id, question] of wishesBank.questions) assert.equal(current.questions.get(id), question);
  assert.deepEqual(current.publicProbeIds, kanaIndependent.publicProbeIds);
  assert.deepEqual(current.protectedRevealIds, kanaIndependent.protectedRevealIds);
  for (const [previous, expanded, level, total, written] of [
    [deepBank, n5Bank, 'N5', 72, 12], [n5Bank, n4Bank, 'N4', 32, 6],
    [n4Bank, n3Bank, 'N3', 30, 6], [n3Bank, n2Bank, 'N2', 30, 6], [n2Bank, n1Bank, 'N1', 26, 6],
    [n1Bank, referenceBank, 'N5', 12, 4], [referenceBank, placeBank, 'N5', 12, 4],
    [placeBank, meansBank, 'N5', 12, 4], [meansBank, descriptionsBank, 'N5', 36, 12],
    [descriptionsBank, minnaTextBank, 'N5', 72, 24], [minnaTextBank, minnaVoiceBank, 'N5', 48, 0],
    [minnaVoiceBank, n5VoiceBank, 'N5', 64, 0],
  ]) {
    const fresh = [...expanded.questions.values()].filter(question => !previous.questions.has(question.id));
    assert.equal(fresh.length, total);
    assert.ok(fresh.every(question => question.level === level));
    const writing = fresh.filter(question => question.skillId === 'writing');
    assert.equal(writing.length, written);
    assert.ok(writing.every(question => question.kind === 'input'));
  }
  const advanced = [...voiceRecheckBank.questions.values()].filter(question => !n5VoiceBank.questions.has(question.id));
  assert.ok(advanced.every(question => ['listening', 'speaking'].includes(question.skillId)));
  assert.deepEqual(['N4', 'N3', 'N2', 'N1'].map(level => advanced.filter(item => item.level === level).length), [12, 12, 10, 8]);
  for (const [previous, expanded, topicId, skill, practiceId] of [
    [voiceRecheckBank, requestsBank, 'n4-te-form-and-requests', 'reading', 'practice-n4-reading-requests'],
    [requestsBank, dailyBank, 'n5-daily-actions', 'reading', 'practice-n5-reading-daily-actions'],
    [dailyBank, permissionBank, 'n4-permission-and-prohibition', 'writing', 'practice-n4-writing-permission'],
    [permissionBank, conditionsBank, 'n3-conditions-and-assumptions', 'writing', 'practice-n3-writing-conditions'],
    [permissionBank, conditionsBank, 'n2-conditions-and-exceptions', 'writing', 'practice-n2-writing-exceptions'],
    [conditionsBank, movementBank, 'n5-movement-and-existence', 'writing', 'practice-n5-writing-movement'],
    [conditionsBank, movementBank, 'n5-menus-and-schedules', 'writing', 'practice-n5-writing-menus-and-schedules'],
    [movementBank, kanaBank, 'n5-kana-and-input', 'reading', 'practice-n5-reading-kana-messages'],
  ]) {
    const fresh = [...expanded.questions.values()].filter(question =>
      question.topicId === topicId && !previous.questions.has(question.id));
    assert.equal(fresh.length, 4);
    assert.ok(fresh.every(question => question.topicId === topicId && question.skillId === skill &&
      (skill === 'writing' ? question.kind === 'input' && question.reviewUnlisted === true : question.kind === 'choice')));
    const archives = orderedBanks.slice(0, orderedBanks.indexOf(expanded));
    assert.ok(archives.every(bank => !bank.topics.get(topicId).skillIds.includes(skill)));
    assert.equal(practice.byTopicSkill.get(recoveryPracticeKey(topicId, skill)).id, practiceId);
  }

  const pairs = new Map();
  for (const { topicId, skillId } of current.questions.values()) {
    const key = recoveryPracticeKey(topicId, skillId);
    pairs.set(key, (pairs.get(key) ?? 0) + 1);
  }
  const expected = new Set([...current.topics.values()].flatMap(topic => topic.skillIds
    .map(skillId => recoveryPracticeKey(topic.id, skillId))));
  const sequenceTextPairs = new Set([...sequenceText.questions.values()]
    .map(({ topicId, skillId }) => recoveryPracticeKey(topicId, skillId)));
  const sequenceVoicePairs = new Set([...sequenceVoice.questions.values()]
    .map(({ topicId, skillId }) => recoveryPracticeKey(topicId, skillId)));
  const obligationsPairs = new Set([...obligationsBank.questions.values()]
    .map(({ topicId, skillId }) => recoveryPracticeKey(topicId, skillId)));
  const abilitiesPairs = new Set([...abilitiesBank.questions.values()]
    .map(({ topicId, skillId }) => recoveryPracticeKey(topicId, skillId)));
  const experiencePairs = new Set([...experienceBank.questions.values()]
    .map(({ topicId, skillId }) => recoveryPracticeKey(topicId, skillId)));
  const minna37Pairs = new Set([...minna37Bank.questions.values()]
    .map(({ topicId, skillId }) => recoveryPracticeKey(topicId, skillId)));
  const minna38Pairs = new Set([...minna38Bank.questions.values()]
    .map(({ topicId, skillId }) => recoveryPracticeKey(topicId, skillId)));
  const minna39Pairs = new Set([...minna39Bank.questions.values()]
    .map(({ topicId, skillId }) => recoveryPracticeKey(topicId, skillId)));
  const minna40Pairs = new Set([...minna40Bank.questions.values()]
    .map(({ topicId, skillId }) => recoveryPracticeKey(topicId, skillId)));
  const minna41Pairs = new Set([...minna41Bank.questions.values()]
    .map(({ topicId, skillId }) => recoveryPracticeKey(topicId, skillId)));
  const minna42Pairs = new Set([...minna42Bank.questions.values()]
    .map(({ topicId, skillId }) => recoveryPracticeKey(topicId, skillId)));
  const minna43Pairs = new Set([...minna43Bank.questions.values()]
    .map(({ topicId, skillId }) => recoveryPracticeKey(topicId, skillId)));
  const minna44Pairs = new Set([...minna44Bank.questions.values()]
    .map(({ topicId, skillId }) => recoveryPracticeKey(topicId, skillId)));
  const minna45Pairs = new Set([...minna45Bank.questions.values()]
    .map(({ topicId, skillId }) => recoveryPracticeKey(topicId, skillId)));
  const minna46Pairs = new Set([...minna46Bank.questions.values()]
    .map(({ topicId, skillId }) => recoveryPracticeKey(topicId, skillId)));
  const referenceId = 'n5-reference-and-possession';
  const placeId = 'n5-place-origin-and-price';
  const meansId = 'n5-means-and-giving';
  const adjectiveId = 'n5-adjective-description';
  const quantityId = 'n5-quantity-duration-frequency';
  const comparisonId = 'n5-past-descriptions-and-comparison';
  const identityId = 'n5-nominal-identity';
  const routineId = 'n5-time-and-polite-verbs';
  for (const [prior, first, additions] of [
    [n1Bank, referenceBank, [[referenceId, ['introductions']]]],
    [referenceBank, placeBank, [[placeId, [referenceId]]]],
    [placeBank, meansBank, [[meansId, ['n5-daily-actions', referenceId]]]],
    [meansBank, descriptionsBank, [
      [adjectiveId, [referenceId]],
      [quantityId, ['n5-menus-and-schedules', 'n5-daily-actions']],
      [comparisonId, [adjectiveId]],
    ]],
    [descriptionsBank, minnaTextBank, [
      [identityId, ['introductions']],
      [routineId, ['n5-daily-actions', 'n5-menus-and-schedules']],
      ['n5-travel-and-companions', [routineId, placeId]],
      ['n5-actions-and-invitations', ['cafe-order', routineId]],
      ['n5-preferences-understanding-and-reasons', [identityId, adjectiveId]],
      ['n5-presence-and-location', [placeId, 'n5-movement-and-existence']],
    ]],
  ]) {
    assert.deepEqual([...first.topics.keys()].filter(topicId => !prior.topics.has(topicId)), additions.map(([id]) => id));
    for (const [id, prerequisites] of additions) {
      assert.ok(orderedBanks.slice(0, orderedBanks.indexOf(first)).every(bank => !bank.topics.has(id)));
      assert.deepEqual(first.topics.get(id).skillIds, ['grammar', 'reading', 'writing']);
      assert.deepEqual(minnaTextBank.topics.get(id).skillIds, first.topics.get(id).skillIds);
      assert.deepEqual(current.topics.get(id).skillIds, ['grammar', 'reading', 'writing', 'listening', 'speaking']);
      assert.deepEqual(current.topics.get(id).prerequisites, prerequisites);
    }
  }
  assert.equal(sequenceTextPairs.size, 211);
  assert.equal(sequenceVoicePairs.size, 213);
  assert.equal(obligationsPairs.size, 218);
  assert.equal(abilitiesPairs.size, 223);
  assert.equal(experiencePairs.size, 228);
  assert.equal(minna37Pairs.size, 243);
  assert.equal(minna38Pairs.size, 258);
  assert.equal(minna39Pairs.size, 273);
  assert.equal(minna40Pairs.size, 288);
  assert.equal(minna41Pairs.size, 303);
  assert.equal(minna42Pairs.size, 318);
  assert.equal(minna43Pairs.size, 333);
  assert.equal(minna44Pairs.size, 348);
  assert.equal(minna45Pairs.size, 363);
  assert.equal(minna46Pairs.size, 378);
  assert.equal(expected.size, 383);
  assert.equal(practice.blocks.size, 383);
  assert.equal(assessmentContentHash([...practice.blocks]), 'ec1165dc727eb0db227fbed97794fbeac1b67249ed43cf5df79e193cc21508e9');
  const minna46Blocks = [...practice.blocks].filter(([, block]) => minna46Bank.topics.has(block.topicId));
  assert.equal(minna46Blocks.length, 378);
  assert.equal(assessmentContentHash(minna46Blocks), '3dd7efe725a7b95981e283c0059f5ba2f5df755f670aa94398b26de0a959d947');
  const minna45Blocks = [...practice.blocks].filter(([, block]) => minna45Bank.topics.has(block.topicId));
  assert.equal(minna45Blocks.length, 363);
  assert.equal(assessmentContentHash(minna45Blocks), '5c2f59d36f29975ab4d05081ff101ab8ccb35aa0f9b6e35218cb28be1529ae2d');
  const archivedBlocks = [...practice.blocks].filter(([, block]) => minna44Bank.topics.has(block.topicId));
  assert.equal(archivedBlocks.length, 348);
  assert.equal(assessmentContentHash(archivedBlocks), '7e90c75adc8844015e27a55e38cdcbabb4a42448f2f130db2c47595404bbb37c');
  assert.deepEqual([...sequenceVoicePairs].filter(key => !sequenceTextPairs.has(key)),
    voiceSkills.map(skill => recoveryPracticeKey(sequences[1], skill)));
  assert.deepEqual([...obligationsPairs].filter(key => !sequenceVoicePairs.has(key)),
    lessonSkills.map(skill => recoveryPracticeKey(obligations[1], skill)));
  assert.deepEqual([...abilitiesPairs].filter(key => !obligationsPairs.has(key)),
    lessonSkills.map(skill => recoveryPracticeKey(abilities[1], skill)));
  assert.deepEqual([...experiencePairs].filter(key => !abilitiesPairs.has(key)),
    lessonSkills.map(skill => recoveryPracticeKey(experience[1], skill)));
  assert.deepEqual([...minna37Pairs].filter(key => !experiencePairs.has(key)),
    minna37.flatMap(([, id]) => lessonSkills.map(skill => recoveryPracticeKey(id, skill))));
  assert.deepEqual([...minna38Pairs].filter(key => !minna37Pairs.has(key)),
    minna38.flatMap(([, id]) => lessonSkills.map(skill => recoveryPracticeKey(id, skill))));
  assert.deepEqual([...minna39Pairs].filter(key => !minna38Pairs.has(key)),
    minna39.flatMap(([, id]) => lessonSkills.map(skill => recoveryPracticeKey(id, skill))));
  assert.deepEqual([...minna40Pairs].filter(key => !minna39Pairs.has(key)),
    minna40.flatMap(([, id]) => lessonSkills.map(skill => recoveryPracticeKey(id, skill))));
  assert.deepEqual([...minna41Pairs].filter(key => !minna40Pairs.has(key)),
    minna41.flatMap(([, id]) => lessonSkills.map(skill => recoveryPracticeKey(id, skill))));
  assert.deepEqual([...minna42Pairs].filter(key => !minna41Pairs.has(key)),
    minna42.flatMap(([, id]) => lessonSkills.map(skill => recoveryPracticeKey(id, skill))));
  assert.deepEqual([...minna43Pairs].filter(key => !minna42Pairs.has(key)),
    minna43.flatMap(([, id]) => lessonSkills.map(skill => recoveryPracticeKey(id, skill))));
  assert.deepEqual([...minna44Pairs].filter(key => !minna43Pairs.has(key)),
    minna44.flatMap(([, id]) => lessonSkills.map(skill => recoveryPracticeKey(id, skill))));
  assert.deepEqual([...minna45Pairs].filter(key => !minna44Pairs.has(key)),
    minna45.flatMap(([, id]) => lessonSkills.map(skill => recoveryPracticeKey(id, skill))));
  assert.deepEqual([...minna46Pairs].filter(key => !minna45Pairs.has(key)),
    minna46.flatMap(([, id]) => lessonSkills.map(skill => recoveryPracticeKey(id, skill))));
  assert.deepEqual([...expected].filter(key => !minna46Pairs.has(key)),
    minna47.flatMap(([, id]) => lessonSkills.map(skill => recoveryPracticeKey(id, skill))));
  for (const topicId of voicedTopics) {
    for (const skillId of voiceSkills) {
      const row = recoveryView(textMinna, null, skillId).uncoveredTopics.find(item => item.topicId === topicId);
      assert.equal(row.reason, 'uncovered');
      assert.ok(!recoveryView(current, null, skillId).uncoveredTopics.some(item => item.topicId === topicId));
      assert.ok(practice.byTopicSkill.has(recoveryPracticeKey(topicId, skillId)));
    }
  }
  assert.deepEqual(new Set(pairs.keys()), expected);
  assert.deepEqual(new Set(practice.byTopicSkill.keys()), expected);
  const plansTopic = 'n4-plain-forms-and-plans';
  const contrastPairs = new Set(['grammar', 'writing'].map(skill => recoveryPracticeKey(plansTopic, skill)));
  const newProbes = [...contrastBank.questions.values()].filter(question => !kanaBank.questions.has(question.id));
  assert.equal(newProbes.length, 4);
  assert.ok(newProbes.every(question => question.topicId === plansTopic && question.independentOnly &&
    !practice.blocks.has(question.id)));
  assert.deepEqual(newProbes.map(({ skillId, kind, reviewUnlisted }) => [skillId, kind, reviewUnlisted]), [
    ['grammar', 'choice', undefined], ['grammar', 'choice', undefined],
    ['writing', 'input', true], ['writing', 'input', true],
  ]);
  const latePairs = new Set([wishesId, 'n4-requests-help-and-actions'].flatMap(id =>
    voiceSkills.map(skill => recoveryPracticeKey(id, skill))));
  const kanaPair = recoveryPracticeKey('n5-kana-and-input', 'kana');
  const extraGrammar = new Map([
    [wishesId, 6], ['n4-requests-help-and-actions', 6], ['n4-permission-and-state', 6],
    ['n4-sequences-and-descriptions', 8], ['n4-negative-requests-and-obligations', 8],
  ].map(([id, count]) => [recoveryPracticeKey(id, 'grammar'), count]));
  for (const key of expected) {
    const transitionSkill = ['reading', 'listening', 'writing'].some(skill =>
      key === recoveryPracticeKey('n5-actions-and-invitations', skill));
    const baseCount = key === kanaPair ? 52 : contrastPairs.has(key) || transitionSkill ? 6 : 4;
    assert.equal(pairs.get(key), baseCount + (latePairs.has(key) ? 4 : 0) + (extraGrammar.get(key) ?? 0), key);
    if (key.endsWith(':listening')) {
      assert.ok(practice.byTopicSkill.get(key).exercise.audio);
    }
    if (key.endsWith(':speaking')) {
      assert.equal(practice.byTopicSkill.get(key).exercise.spoken, true);
    }
  }
});

function assertLateMedia(current, editions, practice, assets, previous) {
  const late = [...current.questions.values()].filter(({ id }) => !previous.questions.has(id));
  const expected = [];
  for (const [lesson, topicId, level] of [[13, wishesId, 'N5'], [14, 'n4-requests-help-and-actions', 'N4']]) {
    for (const skillId of voiceSkills) {
      const file = 'recovery-minna-' + lesson + '-late-' + skillId;
      assert.ok(recoveryVoiceFiles.includes(file + '.json'));
      const priorBlock = practice.byTopicSkill.get(recoveryPracticeKey(topicId, skillId));
      assert.ok(priorBlock);
      assert.notEqual(priorBlock.source.sourceId, 'nihongoai-' + file);
      const prefix = (skillId === 'speaking' ? 'speak' : 'listen') + '-minna-' + lesson + '-late-';
      for (const [index, suffix] of ['01', '02', '03', '04'].entries()) {
        const id = prefix + suffix;
        expected.push(id);
        const probe = current.questions.get(id);
        assert.equal(probe.topicId, topicId);
        assert.equal(probe.level, level);
        assert.equal(probe.skillId, skillId);
        assert.equal(probe.independentOnly, true);
        assert.equal(probe.source.sourceId, 'nihongoai-' + file);
        assert.equal(probe.source.version, file + '-v1');
        assert.equal(probe.source.chapterId, level.toLowerCase());
        assert.equal(probe.source.position.pointer, '/questions/' + index);
        if (skillId === 'listening') {
          assert.equal(probe.audio.file, 'recovery-' + id + '.mp3');
          assert.ok(assets.has(probe.audio.file));
        } else assert.equal(probe.spoken, true);
      }
    }
  }
  assert.deepEqual(late.map(({ id }) => id), expected);
  const lateIds = new Set(expected);
  for (const bank of editions.values()) {
    if (bank !== current) assert.ok(expected.every(id => !bank.questions.has(id)), bank.version);
  }
  assert.ok([...practice.blocks.values()].every(block => !lateIds.has(block.id) && !lateIds.has(block.exercise.id)));
}

test('Две самостоятельные пробы на каждый из восьми похожих знаков используют раздельные ключи', () => {
  const { editions, practice } = loadRecoveryEditions(knowledge, coverage, registry);
  const current = editions.get('recovery-v27');
  const archived = editions.get('recovery-v25');
  const previous = editions.get('recovery-v26');
  const topicId = 'n5-kana-and-input';
  const skillId = 'kana';
  const fresh = new Map([...current.questions].filter(([id]) => !archived.questions.has(id)));
  const expectations = [
    ['ne', 'ね', 'れ'], ['re', 'れ', 'ね'], ['nu', 'ぬ', 'め'], ['me', 'め', 'ぬ'],
    ['shi', 'シ', 'ツ', 'si'], ['tsu', 'ツ', 'シ', 'tu'], ['so', 'ソ', 'ン'], ['n', 'ン', 'ソ'],
  ];
  assert.equal(fresh.size, expectations.length * 2);
  const ordered = [...fresh.values()];
  for (const [index, [roman, sign, confusable, alternate]] of expectations.entries()) {
    const reading = ordered.find(item => item.ja.includes('【' + sign + '】'));
    const typing = fresh.get(reading.pairedProbeId);
    assert.equal(ordered[index], reading);
    assert.ok(ordered.indexOf(typing) >= expectations.length);
    assert.equal(typing.pairedProbeId, reading.id);
    for (const item of [reading, typing]) {
      assert.match(item.publicId, /^q26-[0-9]{8}$/u);
      assert.equal(current.publicProbeIds.get(item.publicId), item.id);
      assert.equal(previous.questions.get(item.id)?.publicId, item.publicId);
      assert.deepEqual(previous.questions.get(item.id).answers, item.answers);
      assert.deepEqual([item.topicId, item.skillId, item.level, item.kind, item.independentOnly],
        [topicId, skillId, 'N5', 'input', true]);
      assert.equal(item.options, undefined);
      assert.equal(item.tutorHint, undefined);
      assert.equal(practice.blocks.has(item.id), false);
      assert.ok([...practice.blocks.values()].every(block => block.exercise.id !== item.id));
    }
    assert.deepEqual(reading.answers, alternate ? [roman, alternate] : [roman]);
    assert.ok(reading.ja.includes('【' + sign + '】'));
    assert.match(reading.ja.replace(/【.】/u, ''), /[\p{Script=Hiragana}\p{Script=Katakana}]/u);
    assert.equal(gradeRecoveryPractice(reading, roman), 'correct');
    if (alternate) assert.equal(gradeRecoveryPractice(reading, alternate), 'correct');
    assert.equal(gradeRecoveryPractice(reading, sign), 'incorrect');
    assert.equal(typing.ja, '');
    assert.equal(typing.prompt.includes(sign), false);
    assert.deepEqual(typing.answers, [sign]);
    assert.equal(gradeRecoveryPractice(typing, sign), 'correct');
    assert.equal(gradeRecoveryPractice(typing, roman), 'incorrect');
    assert.equal(gradeRecoveryPractice(typing, confusable), 'incorrect');
    if (roman === 'n') {
      for (const item of [reading, typing]) assert.equal(gradeRecoveryPractice(item, 'nn'), 'incorrect');
      assert.equal(gradeRecoveryPractice(typing, 'ﾝ'), 'correct');
      assert.equal(gradeRecoveryPractice(typing, 'ん'), 'incorrect');
      assert.equal(gradeRecoveryPractice(previous.questions.get(typing.id), 'ﾝ'), 'incorrect');
      assert.equal(gradeRecoveryPractice(reading, 'ｎ'), 'incorrect');
    }
  }
  const ne = 'recovery-n5-kana-confusable-read-ne';
  assert.equal(previous.questions.get(ne).ja, 'こ【ね】こ');
  assert.equal(current.questions.get(ne).ja, 'おか【ね】');
  const lesson = practice.byTopicSkill.get(recoveryPracticeKey(topicId, skillId));
  assert.equal(lesson.exercise.kind, 'choice');
  const existing = [...archived.questions.values()].find(item => item.topicId === topicId && item.skillId === skillId);
  const bank = { ...current, questions: new Map([...fresh, [existing.id, existing]]) };
  const snapshot = { bankVersion: bank.version, skillId, step: 'complete',
    seenIds: [...bank.questions.keys()], evidence: [], attempts: [] };
  const start = { action: 'start', skillId, level: 'N5' };
  const retry = applyRecoveryAction(bank, snapshot, start);
  assert.equal(retry.state.exerciseId, existing.id);
  assert.equal(retry.state.practice, true);
  assert.equal(applyRecoveryAction({ ...bank, questions: fresh }, snapshot, start), null);
});

test('Ответ временно закрывает только парную роль, пропуск её не закрывает', () => {
  const { current } = loadRecoveryEditions(knowledge, coverage, registry);
  const first = [...current.questions.values()].find(item => item.pairedProbeId);
  const paired = current.questions.get(first.pairedProbeId);
  const other = [...current.questions.values()].find(item => item.pairedProbeId && ![first.id, paired.id].includes(item.id));
  const now = new Date('2026-12-10T12:00:00.000Z');
  const tomorrow = new Date('2026-12-11T12:00:00.000Z');
  const start = { action: 'start', skillId: first.skillId, topicId: first.topicId, level: first.level };
  for (const [opening, alternate] of [[first, paired], [paired, first]]) {
    const bank = { ...current, questions: new Map([opening, alternate].map(item => [item.id, item])) };
    const initial = applyRecoveryAction(bank, null, start, now).state;
    assert.equal(initial.exerciseId, opening.id);
    const skip = applyRecoveryAction(bank, initial, { ...start, action: 'skip', exerciseId: opening.id }, now).state;
    assert.equal(skip.feedback.expected, undefined);
    assert.equal(applyRecoveryAction(bank, skip, { ...start, action: 'advance' }, now).state.exerciseId, alternate.id);
    const miss = applyRecoveryAction(bank, initial, { ...start, action: 'answer',
      exerciseId: opening.id, answer: 'другой' }, now).state;
    assert.equal(miss.feedback.status, 'incorrect');
    assert.equal(recoveryProbeAvailableAt(alternate, miss.evidence, now), tomorrow.toISOString());
    const answer = applyRecoveryAction(bank, initial, { ...start, action: 'answer',
      exerciseId: opening.id, answer: opening.answers[0] }, now).state;
    assert.equal(answer.feedback.expected, opening.answers[0]);
    assert.equal(recoveryProbeAvailableAt(alternate, answer.evidence, now), tomorrow.toISOString());
    assert.equal(recoveryProbeAvailableAt(other, answer.evidence, now), undefined);
    const expanded = { ...bank, questions: new Map([...bank.questions, [other.id, other]]) };
    assert.equal(applyRecoveryAction(expanded, answer, { ...start, action: 'advance' }, now).state.exerciseId, other.id);
    assert.equal(applyRecoveryAction(expanded, answer, { ...start, action: 'advance' }, tomorrow).state.exerciseId, other.id);
    const complete = applyRecoveryAction(bank, answer, { ...start, action: 'advance' }, now).state;
    assert.equal(complete.step, 'complete');
    assert.equal(applyRecoveryAction(bank, complete, start, new Date(tomorrow.valueOf() - 1)), null);
    const next = applyRecoveryAction(bank, complete, start, tomorrow).state;
    assert.equal(next.exerciseId, alternate.id);
    assert.equal(next.practice, false);
  }
});

test('После исчерпания контроль N4 не возвращается как тренировочный повтор', () => {
  const { current } = loadRecoveryEditions(knowledge, coverage, registry);
  const contrast = current.questions.get('recovery-n4-plans-contrast-write-email');
  const legacy = current.questions.get('recovery-n4-recheck-not-buying-a-phone');
  const bank = { ...current, questions: new Map([contrast, legacy].map(question => [question.id, question])) };
  const snapshot = { bankVersion: bank.version, skillId: 'writing', step: 'complete',
    seenIds: [contrast.id, legacy.id], evidence: [], attempts: [] };
  const start = { action: 'start', skillId: 'writing', level: 'N4' };
  const fallback = applyRecoveryAction(bank, snapshot, start);
  assert.equal(fallback.state.exerciseId, legacy.id);
  assert.equal(fallback.state.practice, true);
  const alone = { ...bank, questions: new Map([[contrast.id, contrast]]) };
  assert.equal(applyRecoveryAction(alone, snapshot, start), null);
});

test('Новая устная проверка сохраняет старые независимые ответы и проверяет содержание свежих реплик', () => {
  const { current, editions } = loadRecoveryEditions(knowledge, coverage, registry);
  const archive = editions.get('recovery-v17');
  const now = new Date('2026-03-26T01:00:00.000Z');
  const skillId = 'speaking';
  const start = { action: 'start', skillId, level: 'N1', topicId: 'n1-source-synthesis' };
  let state = null;
  for (const [bank, correct] of [[archive, false], [current, true]]) {
    state = applyRecoveryAction(bank, state, start, now).state;
    for (let count = 0; count < 2; count++) {
      assert.equal(state.practice, false);
      const { exerciseId } = state;
      const question = bank.questions.get(exerciseId);
      assert.equal(question.topicId, start.topicId);
      assert.equal(archive.questions.has(exerciseId), !correct);
      assert.equal(gradeSpeaking(question, '聞き直してもいいですか。'), null);
      const marked = gradeSpeaking(question, correct ? question.answers[0] : question.missed[0]);
      assert.equal(marked, correct);
      const outcome = applyRecoveryAction(bank, state, { action: 'speak', exerciseId, skillId }, now, undefined, marked);
      state = applyRecoveryAction(bank, outcome.state, { action: 'advance', skillId }, now).state;
    }
    assert.equal(state.step, 'complete');
  }
  assert.deepEqual(state.evidence.map(item => item.status), ['incorrect', 'incorrect', 'correct', 'correct']);
});

test('Для межнавыковых связей зарегистрированы доступные блоки, а непокрытая кана отображается без ссылки', () => {
  const { current, editions, practice, prerequisites } = loadRecoveryEditions(knowledge, coverage, registry);
  const raw = JSON.parse(readFileSync(join(knowledge, 'recovery-prerequisites.json'), 'utf8'));
  const missing = new Set();
  for (const topic of current.topics.values()) {
    for (const prerequisiteId of topic.prerequisites) {
      const prerequisite = current.topics.get(prerequisiteId);
      for (const skillId of topic.skillIds) {

        if (!prerequisite.skillIds.includes(skillId)) missing.add(`${topic.id}:${skillId}:${prerequisiteId}`);
      }
    }
  }
  assert.equal(missing.size, 44);
  assert.ok(missing.delete('n1-abstract-vocabulary-and-style:kana:n1-argument-and-subtext'));
  const dailyFallbacks = new Map([
    ['n5-time-and-polite-verbs', 'practice-n5-past-negative'],
    ['n5-quantity-duration-frequency', 'practice-n5-daily-frequency'],
    ['n5-means-and-giving', 'practice-n5-past-negative'],
    ['n5-movement-and-existence', 'practice-n5-past-negative'],
  ]);
  const n5WritingFallbacks = [
    ['n5-time-and-polite-verbs', 'n5-menus-and-schedules', 'practice-n5-reading-schedule'],
    ['n5-quantity-duration-frequency', 'n5-menus-and-schedules', 'practice-n5-reading-schedule'],
    ['n5-message-and-dialogue', 'n5-menus-and-schedules', 'practice-n5-reading-schedule'],
    ['n5-message-and-dialogue', 'n5-movement-and-existence', 'practice-n5-position'],
    ['n5-presence-and-location', 'n5-movement-and-existence', 'practice-n5-position'],
  ];
  const historicalBridges = new Set([
    'n4-permission-and-prohibition:reading:n4-te-form-and-requests',
    'n4-plain-forms-and-plans:writing:n4-permission-and-prohibition',
    'n3-reported-speech:writing:n3-conditions-and-assumptions',
    'n2-concessions-and-contrasts:writing:n2-conditions-and-exceptions',
    ...[...dailyFallbacks.keys()].map(id => id + ':reading:n5-daily-actions'),
    ...n5WritingFallbacks.map(([topicId, prerequisiteId]) => topicId + ':writing:' + prerequisiteId),
  ]);
  assert.deepEqual(new Set([...prerequisites.keys()].filter(key => !historicalBridges.has(key))), missing);
  assert.equal(prerequisites.size, 56);
  const result = { skillId: 'reading', recommendedBlocks: [{ topicId: 'n4-permission-and-prohibition', reason: 'gap' }] };
  assert.deepEqual(supportingRecoveryPractice(result, editions.get('recovery-v18').topics, prerequisites, () => [])
    .map(item => item.practiceBlockId), ['practice-n4-te-request']);
  assert.deepEqual(supportingRecoveryPractice(result, editions.get('recovery-v19').topics, prerequisites, () => [])
    .map(item => item.practiceBlockId), ['practice-n5-past-negative']);
  assert.deepEqual(supportingRecoveryPractice(result, current.topics, prerequisites, () => []), []);
  for (const [topicId, practiceId] of dailyFallbacks) {
    const dailyResult = { skillId: 'reading', recommendedBlocks: [{ topicId, reason: 'gap' }] };
    const supportsFor = bank => supportingRecoveryPractice(dailyResult, bank.topics, prerequisites, () => [])
      .filter(item => item.topicId === 'n5-daily-actions').map(item => item.practiceBlockId);
    assert.deepEqual(supportsFor(editions.get('recovery-v19')), [practiceId]);
    assert.deepEqual(supportsFor(current), []);
    assert.ok(current.topics.get(topicId).prerequisites.includes('n5-daily-actions'));
  }
  assert.deepEqual(current.topics.get('n5-daily-actions').prerequisites, ['meeting-plans']);
  assert.ok(current.topics.get('meeting-plans').skillIds.includes('reading'));
  const plans = { skillId: 'writing', recommendedBlocks: [{ topicId: 'n4-plain-forms-and-plans', reason: 'gap' }] };
  assert.deepEqual(supportingRecoveryPractice(plans, editions.get('recovery-v20').topics, prerequisites, () => [])
    .map(item => item.practiceBlockId), ['practice-n4-prohibition']);
  assert.deepEqual(supportingRecoveryPractice(plans, editions.get('recovery-v22').topics, prerequisites, () => [])
    .map(item => item.practiceBlockId), ['practice-n5-position', 'practice-n5-reading-schedule']);
  assert.deepEqual(supportingRecoveryPractice(plans, current.topics, prerequisites, () => []), []);
  assert.deepEqual(current.topics.get('n4-permission-and-prohibition').prerequisites, ['n4-te-form-and-requests']);
  assert.ok(current.topics.get('n4-te-form-and-requests').skillIds.includes('writing'));
  for (const [topicId, prerequisiteId, earlierBlock, newBlock, olderVersion] of [
    ['n3-reported-speech', 'n3-conditions-and-assumptions', 'practice-n3-negative-condition', 'practice-n3-writing-conditions', 'recovery-v21'],
    ['n2-concessions-and-contrasts', 'n2-conditions-and-exceptions', 'practice-n2-conditions-vocabulary', 'practice-n2-writing-exceptions', 'recovery-v21'],
    ...n5WritingFallbacks.map(([topicId, prerequisiteId, earlierBlock]) => [
      topicId, prerequisiteId, earlierBlock, prerequisiteId === 'n5-movement-and-existence'
        ? 'practice-n5-writing-movement' : 'practice-n5-writing-menus-and-schedules', 'recovery-v22',
    ]),
  ]) {
    const writing = { skillId: 'writing', recommendedBlocks: [{ topicId, reason: 'gap' }] };
    const supportsFor = bank => supportingRecoveryPractice(writing, bank.topics, prerequisites, () => [])
      .filter(item => item.topicId === prerequisiteId).map(item => item.practiceBlockId);
    assert.deepEqual(supportsFor(editions.get(olderVersion)), [earlierBlock]);
    assert.deepEqual(supportsFor(current), []);
    assert.ok(current.topics.get(topicId).prerequisites.includes(prerequisiteId));
    assert.equal(practice.byTopicSkill.get(recoveryPracticeKey(prerequisiteId, 'writing')).id, newBlock);
  }
  assert.equal(prerequisites.get('n5-quantity-duration-frequency:writing:n5-menus-and-schedules').practiceBlockId,
    'practice-n5-reading-schedule');
  assert.equal(prerequisites.get('n5-time-and-polite-verbs:writing:n5-menus-and-schedules').practiceBlockId,
    'practice-n5-reading-schedule');
  assert.equal(prerequisites.get('n5-presence-and-location:writing:n5-movement-and-existence').practiceBlockId,
    'practice-n5-position');
  for (const item of prerequisites.values()) {
    assert.equal(item.practiceBlockId, practice.byTopicSkill.get(recoveryPracticeKey(item.topicId, item.skillId)).id);
  }
  const first = raw.bridges[0];
  for (const invalid of [[first, first], [{ ...first, prerequisiteSkillId: first.skillId }],
    [{ ...first, prerequisiteId: first.topicId }], [{ ...first, explanation: '' }]]) {
    assert.throws(() => verifyRecoveryPrerequisites({ ...raw, bridges: invalid }, current.topics, practice.byTopicSkill),
      /Некорректная дополнительная предпосылка/u);
  }
});

test('Межнавыковая практика дополняет пробел и учитывает только независимые ответы другого навыка', () => {
  const { current, prerequisites } = loadRecoveryEditions(knowledge, coverage, registry);
  const result = { skillId: 'listening', recommendedBlocks: [
    { topicId: 'n4-permission-and-prohibition', reason: 'gap' },
  ] };
  const saved = structuredClone(result);
  const practice = evidence => supportingRecoveryPractice(result, current.topics, prerequisites,
    id => id === 'grammar' ? evidence : []);
  const target = item => item.practiceBlockId === 'practice-n4-te-request';
  const answers = [...current.questions.values()].filter(item => item.topicId === 'n4-te-form-and-requests' &&
    item.skillId === 'grammar').map(item => ({ exerciseId: item.id, topicId: item.topicId, status: 'correct' }));
  assert.equal(answers.length, 4);
  assert.ok(practice([]).some(target));
  assert.ok(practice([answers[0], { ...answers[1], practice: true }]).some(target));
  assert.ok(!practice(answers).some(target));
  assert.ok(practice([...answers, { ...answers[0], status: 'incorrect' }]).some(target));
  assert.deepEqual(result, saved);
  const kana = { skillId: 'kana', recommendedBlocks: [{ topicId: 'n1-abstract-vocabulary-and-style', reason: 'gap' }] };
  assert.deepEqual(supportingRecoveryPractice(kana, current.topics, prerequisites, () => []), []);
});

test('Урок 13 входит в общий маршрут N5 с тремя обязательными письменными блоками', () => {
  const { current, editions, practice } = loadRecoveryEditions(knowledge, coverage, registry);
  const transfers = loadRecoveryTransfers(knowledge, registry, current, practice);
  const check = transfers.byTopic.get(wishesId);
  const positions = minnaCoursePositions();
  const topics = positions.flatMap(({ topicIds }) => topicIds.map(id => current.topics.get(id)));
  const topic = topics.find(({ id }) => id === wishesId);
  assert.deepEqual(topics.slice(topics.indexOf(topic) - 1, topics.indexOf(topic) + 1).map(({ id }) => id),
    ['n5-past-descriptions-and-comparison', wishesId]);
  for (const archive of [...editions.values()].slice(0, 28)) assert.ok(!archive.topics.has(wishesId), archive.version);
  assert.ok(editions.get('recovery-v29').topics.has(wishesId));
  const completedTopics = new Set(topics.slice(0, topics.indexOf(topic)).map(({ id }) => id));
  assert.deepEqual(topic.prerequisites.filter(id => completedTopics.has(id)),
    ['n5-nominal-identity', 'n5-actions-and-invitations', 'n5-travel-and-companions']);
  assert.deepEqual(topic.prerequisites.filter(id => !completedTopics.has(id)), ['n5-daily-actions']);
  const passed = new Set([...practice.blocks.values()].filter(block => completedTopics.has(block.topicId))
    .map(({ id }) => id));
  const select = () => selectCourseContinuation({
    topics: current.topics, positions, blocks: practice.blocks, passed: block => passed.has(block.id),
    latest: () => undefined,
    getRoute: item => coursePracticeRoute({ topic: item, written: transfers.byTopic.get(item.id)?.requiredBlocks,
      byTopicSkill: practice.byTopicSkill, voiceAvailable: true }),
  });
  assert.deepEqual(check.requiredBlocks.map(({ skillId }) => skillId), ['grammar', 'reading', 'writing']);
  for (const { id, skillId } of check.requiredBlocks) {
    const next = select();
    assert.equal(next.topicId, wishesId);
    assert.equal(next.skillId, skillId);
    assert.equal(next.blockId, id);
    passed.add(id);
  }
  for (const skill of voiceSkills) {
    const next = select();
    assert.equal(next.topicId, wishesId);
    assert.equal(next.skillId, skill);
    passed.add(next.blockId);
  }
  assert.notEqual(select()?.topicId, wishesId);
  const vocabulary = practice.byTopicSkill.get(recoveryPracticeKey(wishesId, 'vocabulary'));
  assert.equal(vocabulary.id, 'practice-n5-wishes-vocabulary');

  const transfer = publicRecoveryTransfer(check);
  assert.equal(transfer.exercises[0].id, 'recovery-transfer-n5-wishes');
  assert.equal(Object.hasOwn(transfer.exercises[0], 'answers'), false);
  assert.equal(gradeRecoveryPractice(check.exercise, '小さいなべが欲しいです。スープが作りたいです。いちばに野菜を買いに行きます。'), 'correct');
  assert.equal(gradeRecoveryPractice(check.exercise, '小さい鍋がほしいです。'), 'review');
});

test('Урок 13 использует разные самостоятельные пробы в двух заходах, а разбор не создаёт зачёт', () => {
  const { current, practice } = loadRecoveryEditions(knowledge, coverage, registry);
  const now = new Date('2026-12-13T04:05:06.000Z');
  for (const skillId of ['grammar', 'reading', 'writing', 'vocabulary']) {
    const start = { action: 'start', topicId: wishesId, level: 'N5', skillId };
    const probes = [...current.questions.values()].filter(item => item.topicId === wishesId && item.skillId === skillId);
    const block = practice.byTopicSkill.get(recoveryPracticeKey(wishesId, skillId));
    let state = null;
    const seen = new Set();
    for (let run = 0; run < 2; run++) {
      state = applyRecoveryAction(current, state, start, now).state;
      for (let index = 0; index < 2; index++) {
        const { exerciseId } = state;
        const question = current.questions.get(exerciseId);
        assert.ok(probes.includes(question));
        assert.ok(!seen.has(exerciseId));
        assert.notEqual(question.prompt, block.exercise.prompt);
        if (skillId === 'writing') {
          assert.equal(question.ja, '');
          assert.equal(question.kind, 'input');
          assert.ok(!question.answers.some(answer => block.exercise.answers.includes(answer)));
        }
        seen.add(exerciseId);
        const unlisted = skillId === 'writing' && run === 0 && index === 0;
        const answer = unlisted ? 'ラジオをください。' : question.answers[0];
        const shown = recoveryView(current, state, skillId).question;
        assert.equal(shown.practice, false);
        assert.equal(Object.hasOwn(shown, 'answers'), false);
        state = applyRecoveryAction(current, state, { ...start, action: 'answer', exerciseId, answer }, now).state;
        assert.equal(state.feedback.status, unlisted ? 'review' : 'correct');
        state = applyRecoveryAction(current, state, { ...start, action: 'advance' }, now).state;
      }
      assert.equal(state.step, 'complete');
      assert.equal(state.result.highestSupportedLevel, null);
    }
    assert.equal(seen.size, 4);
    assert.equal(state.evidence.length, skillId === 'writing' ? 3 : 4);
    assert.equal(applyRecoveryAction(current, state, start, now), null);
  }
});

for (const [title, version, oldLevel, oldTopicId, topicId] of [
  ['Сеанс v42 по прежним причинам сохраняется, а урок 39 получает свои пробы',
    'recovery-v42', 'N4', 'n4-reasons-and-short-story', 'n4-causes-and-reactions'],
  ['Сеанс v44 по условиям N3 сохраняется, а урок 45 получает свои пробы',
    'recovery-v44', 'N3', 'n3-conditions-and-assumptions', 'n4-contingencies-and-setbacks'],
  ['Сеанс v45 по передаче сообщений N3 сохраняется, а урок 47 получает свои пробы',
    'recovery-v45', 'N3', 'n3-reported-speech', 'n4-reports-and-clues'],
  ['Сеанс v46 по уроку 49 сохраняется, а урок 50 получает свои пробы',
    'recovery-v46', 'N4', 'n4-respectful-actions', 'n4-humble-messages'],
]) {
  test(title, () => {
    const { current, editions } = loadRecoveryEditions(knowledge, coverage, registry);
    const archive = editions.get(version);
    const skillId = 'grammar';
    const now = new Date('2026-12-16T12:00:00Z');
    const start = (target, level) => ({ action: 'start', topicId: target, level, skillId });
    const issued = applyRecoveryAction(archive, null, start(oldTopicId, oldLevel), now).state;
    let saved = JSON.parse(JSON.stringify(issued));

    assert.equal(archive.topics.has(topicId), false);
    assert.deepEqual(current.topics.get(oldTopicId), archive.topics.get(oldTopicId));
    assert.equal(recoveryView(archive, saved, skillId).question.id, issued.exerciseId);
    for (let index = 0; index < 2; index++) {
      const { id, answers } = archive.questions.get(saved.exerciseId);
      saved = applyRecoveryAction(archive, saved, { action: 'answer', skillId, exerciseId: id, answer: answers[0] }, now).state;
      assert.equal(saved.feedback.status, 'correct');
      saved = applyRecoveryAction(archive, saved, { action: 'advance', skillId }, now).state;
    }
    assert.equal(saved.result.bankVersion, archive.version);
    assert.equal(saved.result.targetTopic.id, oldTopicId);
    assert.equal(saved.result.highestSupportedLevel, null);

    const opened = applyRecoveryAction(current, saved, start(topicId, 'N4'), now).state;
    assert.equal(opened.bankVersion, current.version);
    assert.equal(opened.targetTopicId, topicId);
    assert.equal(opened.attempts.length, 0);
    assert.deepEqual(opened.evidence, saved.evidence);
    assert.equal(opened.evidence.length, 2);
    assert.ok(opened.evidence.every(attempt => attempt.topicId === oldTopicId));
    const probes = [...current.questions.values()].filter(item => item.topicId === topicId && item.skillId === skillId);
    assert.equal(probes.length, 4);
    assert.deepEqual(probes.filter(item => opened.seenIds.includes(item.id)).map(item => item.id), [opened.exerciseId]);
    assert.equal(recoveryView(current, opened, skillId).question.topicId, topicId);
  });
}

test('Minna 14–50 открывают текстовую и голосовую практику и сохраняют прежние банки', () => {
  const { current, editions, practice } = loadRecoveryEditions(knowledge, coverage, registry);
  const transfers = loadRecoveryTransfers(knowledge, registry, current, practice);
  const written = ['grammar', 'reading', 'writing'];
  assert.ok(editions.get('recovery-v29').topics.has(wishesId));
  const archivedTransfers = loadRecoveryTransfers(knowledge, registry, editions.get('recovery-v33'), practice);
  assert.equal(archivedTransfers.byExercise.size, 36);
  const previousTransfers = loadRecoveryTransfers(knowledge, registry, editions.get('recovery-v34'), practice);
  assert.equal(previousTransfers.byExercise.size, 37);
  assert.equal(previousTransfers.byTopic.has(abilities[1]), false);
  const abilitiesTransfers = loadRecoveryTransfers(knowledge, registry, editions.get('recovery-v35'), practice);
  assert.equal(abilitiesTransfers.byExercise.size, 38);
  assert.equal(abilitiesTransfers.byTopic.has(experience[1]), false);
  assert.equal(assessmentContentHash([...abilitiesTransfers.byExercise]),
    '029b3dfc7521ced029bf69e66f01e4ffc2496ed40d6505fbd7369bfc09c44d13');
  const experienceTransfers = loadRecoveryTransfers(knowledge, registry, editions.get('recovery-v36'), practice);
  assert.equal(experienceTransfers.byExercise.size, 39);
  assert.equal(assessmentContentHash([...experienceTransfers.byExercise]),
    'a7a738b0166631b7f4660bf0f924490c7117419ead716599dc1ba7d1d4449cac');
  const minna37Transfers = loadRecoveryTransfers(knowledge, registry, editions.get('recovery-v37'), practice);
  assert.equal(minna37Transfers.byExercise.size, 42);
  assert.equal(assessmentContentHash([...minna37Transfers.byExercise]),
    '6f1228684ec38a30363ba00eca0ad120f3301ed348d338752d26fadb93a0894c');
  const minna38Transfers = loadRecoveryTransfers(knowledge, registry, editions.get('recovery-v38'), practice);
  assert.equal(minna38Transfers.byExercise.size, 45);
  assert.equal(assessmentContentHash([...minna38Transfers.byExercise]),
    '06718bc559d897ad30e88e7c4dfe24c89eef1607cf1456179c4dd454a6611a66');
  const minna39Transfers = loadRecoveryTransfers(knowledge, registry, editions.get('recovery-v39'), practice);
  assert.equal(minna39Transfers.byExercise.size, 48);
  assert.equal(assessmentContentHash([...minna39Transfers.byExercise]),
    '909ddce15fefcd8a4ffed48aaf78013e7ce6a2d33bb5c1615ecdc2a20ca72669');
  const minna40Transfers = loadRecoveryTransfers(knowledge, registry, editions.get('recovery-v40'), practice);
  assert.equal(minna40Transfers.byExercise.size, 51);
  assert.equal(assessmentContentHash([...minna40Transfers.byExercise]),
    'ce63b9536e9fbb85b3ec9fba78f4d6dfa391c5491ee1c39d28060c7c090aeaa3');
  const minna41Transfers = loadRecoveryTransfers(knowledge, registry, editions.get('recovery-v41'), practice);
  assert.equal(minna41Transfers.byExercise.size, 54);
  assert.equal(assessmentContentHash([...minna41Transfers.byExercise]),
    '81dc70f4604a763beb3c6ceb9d206e2fd031f5a5c8e14c0cfcd9c429e59b950d');
  const minna42Transfers = loadRecoveryTransfers(knowledge, registry, editions.get('recovery-v42'), practice);
  assert.equal(minna42Transfers.byExercise.size, 57);
  assert.equal(assessmentContentHash([...minna42Transfers.byExercise]),
    '8f8521a2555d0de27470e927b9891d0171c10660731833c9ee487717db76a1e4');
  const minna43Transfers = loadRecoveryTransfers(knowledge, registry, editions.get('recovery-v43'), practice);
  assert.equal(minna43Transfers.byExercise.size, 60);
  assert.equal(assessmentContentHash([...minna43Transfers.byExercise]),
    '8fcd05a10440405fe4c6f7323078c61028acb49fd41e039b0d78ae27ac0822fc');
  const minna44Transfers = loadRecoveryTransfers(knowledge, registry, editions.get('recovery-v44'), practice);
  assert.equal(minna44Transfers.byExercise.size, 63);
  assert.equal(assessmentContentHash([...minna44Transfers.byExercise]),
    '91fd6d474b33bf9eb003f5cb673df2ad53aca7304dc5b500d66a8ace7c560273');
  const minna45Transfers = loadRecoveryTransfers(knowledge, registry, editions.get('recovery-v45'), practice);
  assert.equal(minna45Transfers.byExercise.size, 66);
  assert.equal(assessmentContentHash([...minna45Transfers.byExercise]),
    '9dcca73a0ce2db9f6c4363a80cd39531d50d50b5f2a974ad432cd56095a12b69');
  for (const [id, check] of minna45Transfers.byExercise) assert.deepEqual(transfers.byExercise.get(id), check);
  for (const [, id] of minna46) assert.equal(minna45Transfers.byTopic.has(id), false);
  const minna46Transfers = loadRecoveryTransfers(knowledge, registry, editions.get('recovery-v46'), practice);
  assert.equal(minna46Transfers.byExercise.size, 69);
  assert.equal(assessmentContentHash([...minna46Transfers.byExercise]),
    '9eddd371e66f0ff451c600e3fa99092f27d68b59a251cb623b1df2fb67f10f65');
  for (const [id, check] of minna46Transfers.byExercise) assert.deepEqual(transfers.byExercise.get(id), check);
  for (const [, id] of minna47) assert.equal(minna46Transfers.byTopic.has(id), false);
  assert.equal(transfers.byExercise.size, 70);
  for (const [, id] of minna37) assert.equal(experienceTransfers.byTopic.has(id), false);
  for (const [, id] of minna38) assert.equal(minna37Transfers.byTopic.has(id), false);
  for (const [, id] of minna39) assert.equal(minna38Transfers.byTopic.has(id), false);
  for (const [, id] of minna40) assert.equal(minna39Transfers.byTopic.has(id), false);
  for (const [, id] of minna41) assert.equal(minna40Transfers.byTopic.has(id), false);
  for (const [, id] of minna42) assert.equal(minna41Transfers.byTopic.has(id), false);
  for (const [, id] of minna43) assert.equal(minna42Transfers.byTopic.has(id), false);
  for (const [, id] of minna44) assert.equal(minna43Transfers.byTopic.has(id), false);
  for (const [, id] of minna45) assert.equal(minna44Transfers.byTopic.has(id), false);
  for (const [id, check] of archivedTransfers.byExercise) assert.deepEqual(minna44Transfers.byExercise.get(id), check);
  for (const [id, check] of previousTransfers.byExercise) assert.deepEqual(minna44Transfers.byExercise.get(id), check);
  for (const [id, check] of abilitiesTransfers.byExercise) assert.deepEqual(minna44Transfers.byExercise.get(id), check);
  for (const [id, check] of experienceTransfers.byExercise) assert.deepEqual(minna44Transfers.byExercise.get(id), check);
  for (const [id, check] of minna37Transfers.byExercise) assert.deepEqual(minna44Transfers.byExercise.get(id), check);
  for (const [id, check] of minna38Transfers.byExercise) assert.deepEqual(minna44Transfers.byExercise.get(id), check);
  for (const [id, check] of minna39Transfers.byExercise) assert.deepEqual(minna44Transfers.byExercise.get(id), check);
  for (const [id, check] of minna40Transfers.byExercise) assert.deepEqual(minna44Transfers.byExercise.get(id), check);
  for (const [id, check] of minna41Transfers.byExercise) assert.deepEqual(minna44Transfers.byExercise.get(id), check);
  for (const [id, check] of minna42Transfers.byExercise) assert.deepEqual(minna44Transfers.byExercise.get(id), check);
  for (const [id, check] of minna43Transfers.byExercise) assert.deepEqual(minna44Transfers.byExercise.get(id), check);
  let updated = 0;
  for (const [id, check] of minna44Transfers.byExercise) {
    const next = minna45Transfers.byExercise.get(id);
    if (next.exercise.prompt !== check.exercise.prompt) updated++;
    assert.deepEqual(next, { ...check, exercise: { ...check.exercise, prompt: next.exercise.prompt } }, id);
  }
  assert.equal(updated, 20);
  const oldAdvice = minna44Transfers.byExercise.get('recovery-transfer-n4-minna-35');
  assert.match(oldAdvice.exercise.prompt, /ばいいですか/u);
  assert.doesNotMatch(minna45Transfers.byExercise.get(oldAdvice.exercise.id).exercise.prompt, /ばいいですか/u);
  const introduced = new Map([[14, 30], [15, 30], [16, 32], [17, 34], [18, 35], [19, 36],
    ...minna37.map(([lesson]) => [lesson, 37]), ...minna38.map(([lesson]) => [lesson, 38]),
    ...minna39.map(([lesson]) => [lesson, 39]), ...minna40.map(([lesson]) => [lesson, 40]),
    ...minna41.map(([lesson]) => [lesson, 41]), ...minna42.map(([lesson]) => [lesson, 42]),
    ...minna43.map(([lesson]) => [lesson, 43]), ...minna44.map(([lesson]) => [lesson, 44]), ...minna45.map(([lesson]) => [lesson, 45]),
    ...minna46.map(([lesson]) => [lesson, 46]), ...minna47.map(([lesson]) => [lesson, 47])]);
  for (const [lesson, topicId, prerequisites] of [...minnaN4, sequences, obligations, abilities, experience,
    ...minna37, ...minna38, ...minna39, ...minna40, ...minna41, ...minna42, ...minna43, ...minna44, ...minna45, ...minna46, ...minna47]) {
    const firstEdition = introduced.get(lesson);
    for (const archive of [...editions.values()].slice(0, firstEdition - 1)) {
      assert.equal(archive.topics.has(topicId), false, archive.version);
      assert.ok([...archive.questions.values()].every(item => item.topicId !== topicId), archive.version);
    }
    const topic = current.topics.get(topicId);
    assert.deepEqual(topic.prerequisites, prerequisites);
    assert.deepEqual(topic.skillIds, [...written, ...voiceSkills]);
    for (const skillId of written) {
      const probes = [...current.questions.values()].filter(item => item.topicId === topicId && item.skillId === skillId);
      const expectedIds = [1, 2, 3, 4].map(number => `recovery-n4-minna-${lesson}-${skillId}-0${number}`);
      const forms = {
        14: ['request', 'offer', 'ongoing'], 15: ['permission', 'prohibition', 'state'],
        16: ['sequence', 'after', 'part', 'attributes'], 17: ['refrain', 'obligation', 'optional', 'deadline'],
      }[lesson];
      if (forms && skillId === 'grammar') {
        expectedIds.push(...forms.flatMap(form =>
          ['01', '02'].map(number => 'grammar-minna-' + lesson + '-' + form + '-' + number)));
      }
      assert.deepEqual(probes.map(({ id }) => id), expectedIds);
      const block = practice.byTopicSkill.get(recoveryPracticeKey(topicId, skillId));
      assert.equal(block.id, `practice-n4-minna-${lesson}-${skillId}`);
      assert.equal(block.exercise.id, block.id + '-exercise');
      assert.ok(probes.every(({ prompt }) => prompt !== block.exercise.prompt));
    }
    for (const skillId of voiceSkills) {
      if (lesson < 17) {
        const archive = editions.get(lesson === 16 ? 'recovery-v32' : 'recovery-v30');
        assert.equal(recoveryView(archive, null, skillId).uncoveredTopics
          .find(item => item.topicId === topicId)?.reason, 'uncovered');
      }
      assert.ok(!recoveryView(current, null, skillId).uncoveredTopics.some(item => item.topicId === topicId));
      const block = practice.byTopicSkill.get(recoveryPracticeKey(topicId, skillId));
      assert.ok(block);
      if (lesson >= 18) {
        assert.equal(block.id, `practice-n4-minna-${lesson}-${skillId}`);
        if (skillId === 'listening') assert.equal(block.exercise.id, `listen-minna-${lesson}-05`);
        else if (lesson === 34) assert.equal(block.exercise.id, 'speak-minna-34-practice-fold-towel');
        else assert.equal(block.exercise.id, block.id + '-exercise');
      }
      if (lesson >= 23) {
        const probes = [...current.questions.values()].filter(item => item.topicId === topicId && item.skillId === skillId);
        if (skillId === 'listening') {
          assert.deepEqual(probes.map(({ id }) => id), [1, 2, 3, 4].map(number => `listen-minna-${lesson}-0${number}`));
          for (const { id, audio } of [...probes, block.exercise]) assert.equal(audio.file, `recovery-${id}.mp3`);
        } else {
          assert.ok(probes.every(({ id, spoken }) => spoken === true && id.startsWith(`speak-minna-${lesson}-`)));
        }
      }
    }
    const transfer = transfers.byTopic.get(topicId);
    assert.equal(transfer.exercise.id, `recovery-transfer-n4-minna-${lesson}`);
    assert.deepEqual(transfer.requiredBlocks.map(({ skillId }) => skillId), written);
    assert.equal(gradeRecoveryPractice(transfer.exercise, transfer.exercise.answers[0]), 'correct');
    assert.equal(gradeRecoveryPractice(transfer.exercise, 'おはようございます。'), 'review');
    assert.equal(Object.hasOwn(publicRecoveryTransfer(transfer).exercises[0], 'answers'), false);
    if (lesson === experience[0]) {
      const { exercise } = transfer;
      const answer = exercise.answers.find(text => text.includes('展望台') && text.includes('たことがあります'));
      assert.ok(answer);
      const withReading = answer.replace('展望台', 'てんぼうだい');
      assert.equal(gradeRecoveryPractice(exercise, withReading), 'correct');
      assert.equal(gradeRecoveryPractice(exercise, withReading.replace('たことがあります', 'たことがありません')), 'review');
    }
  }
});

test('Маршрут Minna открывает урок 50 в v47 после урока 49', () => {
  const { editions, practice } = loadRecoveryEditions(knowledge, coverage, registry);
  const current = editions.get('recovery-v47');
  const transfers = loadRecoveryTransfers(knowledge, registry, current, practice);
  const positions = minnaCoursePositions().filter(({ lesson }) => lesson >= 46);
  const previousLessons = [minna45.at(-1), ...minna46];
  const newTopics = [...previousLessons, ...minna47];
  assert.deepEqual(positions.map(({ lesson, topicIds }) => [lesson, topicIds]),
    newTopics.map(([lesson, topicId]) => [lesson, [topicId]]));
  const oldTopicIds = ['n3-reported-speech', 'n3-study-and-work-registers'];
  const previous = editions.get('recovery-v46');
  for (const id of oldTopicIds) {
    assert.equal(current.topics.get(id).level, 'N3');
    assert.deepEqual(current.topics.get(id), previous.topics.get(id));
  }
  const passed = new Set([...practice.blocks.values()].filter(block => oldTopicIds.includes(block.topicId))
    .map(({ id }) => id));
  const route = (bank = current) => selectCourseContinuation({
    topics: bank.topics, positions, blocks: practice.blocks, passed: block => passed.has(block.id),
    latest: block => passed.has(block.id) ? { status: 'correct' } : undefined,
    getRoute: item => coursePracticeRoute({ topic: item, written: transfers.byTopic.get(item.id)?.requiredBlocks,
      byTopicSkill: practice.byTopicSkill, voiceAvailable: true }),
  });
  const finish = ([, topicId]) => {
    for (const skillId of ['grammar', 'reading', 'writing', ...voiceSkills]) {
      const next = route();
      assert.equal(next.kind, 'recovery-practice');
      assert.equal(next.topicId, topicId);
      assert.equal(next.skillId, skillId);
      passed.add(next.blockId);
    }
  };
  for (const entry of previousLessons) finish(entry);
  const boundary = route(previous);
  assert.equal(boundary.kind, 'course-gap');
  assert.deepEqual([boundary.minna.edition, boundary.minna.volume, boundary.minna.lesson], [2, 'II', 50]);
  for (const entry of minna47) finish(entry);
  assert.equal(route(), undefined);
});
