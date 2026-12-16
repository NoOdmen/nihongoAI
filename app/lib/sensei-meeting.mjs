import { readFileSync } from 'node:fs';
import { assessmentContentHash } from './course-assessment.mjs';
import { loadAudioAsset, verifyAudioSpec } from './lesson-audio.mjs';
import { allowsSourceAssessment, findSourceFragment } from './source-registry.mjs';

export const meetingVersion = 'sensei-meeting-v1';

const sceneId = 'station-meeting';
const sourceId = 'nihongoai-sensei-meeting';
const locator = 'knowledge/sensei-meeting.json';
const stepIds = ['meeting-place', 'meeting-time', 'meeting-confirmation'];
const requiredFields = new Map([
  ['meeting-place', 'meetingPlace'],
  ['meeting-time', 'meetingTime'],
  ['meeting-confirmation', 'meetingConfirmed'],
]);
const isText = (value, limit = 500) => typeof value === 'string' && value.length <= limit &&
  value.isWellFormed() && Boolean(value.trim()) && !/[\x00-\x1f\x7f]/u.test(value);
const japanese = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

function requireMeeting(condition, message) {
  if (!condition) throw new Error('Встреча у станции. ' + message);
}

function verifyLine(line, suffix) {
  const { ja, ru } = line ?? {};
  requireMeeting(isText(ja) && isText(ru), 'Укажите японскую реплику и русский перевод.');
  const audio = verifyAudioSpec(line.audio, 'sensei-meeting-' + suffix + '.mp3');
  const alternateAudio = verifyAudioSpec(line.alternateAudio, 'sensei-meeting-voice-alternate-' + suffix + '.mp3');
  requireMeeting([audio, alternateAudio].every(spec => spec.transcript === ja && spec.label.includes('VOICEVOX Nemo')),
    'Расшифровка и атрибуция записи должны соответствовать реплике ' + suffix + '.');
  requireMeeting(audio.sha256 !== alternateAudio.sha256, 'Два голоса должны иметь разные записи.');
  return { ja, ru, audio, alternateAudio };
}

export function verifySenseiMeeting(raw, registry, mediaDir) {
  const { id, version, title, steps: rawSteps } = raw ?? {};
  requireMeeting(id === sceneId && version === meetingVersion && title === 'Встреча у станции' &&
    Array.isArray(rawSteps) && rawSteps.length === stepIds.length, 'Проверьте версию и порядок шагов сцены.');
  const steps = rawSteps.map((step, index) => {
    const expectedId = stepIds[index];
    requireMeeting(step?.id === expectedId && [step.instruction, step.hint, step.explanation].every(value => isText(value)),
      'Некорректный шаг ' + expectedId + '.');
    const line = verifyLine(step.line, expectedId.slice('meeting-'.length));
    return { id: expectedId, line, instruction: step.instruction, hint: step.hint, explanation: step.explanation };
  });
  const closing = verifyLine(raw.closing, 'closing');

  const fragments = [
    ...rawSteps.map((step, index) => [step.id, '/steps/' + index, step]),
    ['closing', '/closing', raw.closing],
  ];
  const matches = fragments.map(([fragmentId, pointer, fragment]) => {
    const match = findSourceFragment(registry, { sourceId, version, chapterId: id, fragmentId });
    requireMeeting(allowsSourceAssessment(match, { bundled: true }) && match.source.format === 'json' &&
      match.edition.locator === locator, 'Нет допуска к фрагменту ' + fragmentId + '.');
    requireMeeting(match.fragment.position.kind === 'json-pointer' && match.fragment.position.pointer === pointer &&
      match.fragment.sha256 === assessmentContentHash(fragment), 'Фрагмент не совпадает с зарегистрированным ' + fragmentId + '.');
    return match;
  });
  requireMeeting(matches[0].edition.sha256 === assessmentContentHash(raw), 'Контрольная сумма выпуска не совпадает с реестром.');
  const specs = [...steps.map(step => step.line), closing].flatMap(line => [line.audio, line.alternateAudio]);
  const assets = new Map(specs.map(spec => [spec.file, loadAudioAsset(mediaDir, spec)]));
  return { id, version, title, steps, closing, assets };
}

export function loadSenseiMeeting(file, registry, mediaDir) {
  return verifySenseiMeeting(JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, '')), registry, mediaDir);
}

const places = [
  ['station-front', '駅の前|えきのまえ|駅前|えきまえ|駅の正面'],
  ['east-exit', '(?:駅の|えきの)?(?:東口|ひがしぐち)'],
];
const times = [
  [3, '(?:(?:(?:午後|ごご)の?)?(?:三時|3時|さんじ|3:00)|十五時|じゅうごじ|15時|15:00)(?:ちょうど|丁度|ぴったり)?'],
  [4, '(?:(?:(?:午後|ごご)の?)?(?:四時|4時|よじ|4:00)|十六時|じゅうろくじ|16時|16:00)(?:ちょうど|丁度|ぴったり)?'],
  [5, '(?:(?:(?:午後|ごご)の?)?(?:五時|5時|ごじ|5:00)|十七時|じゅうしちじ|じゅうななじ|17時|17:00)(?:ちょうど|丁度|ぴったり)?'],
];
const exact = source => new RegExp('^(?:' + source + ')$', 'u');
const change = '(?:変えて|かえて)(?:ください|下さい)?|変更(?:します|してください|して下さい)';
const activeChoice = '(?:に(?:して(?:ください|下さい)?|しましょう|します|' + change + ')|が(?:いいです|良いです|いい|希望です))';
const polite = '(?:お願いします|おねがいします|お願いいたします|お願い致します|おねがいいたします)';
const action = '(?:会いましょう|あいましょう|会います|あいます|会えます|あえます|待ち合わせ(?:ましょう|します|です)|まちあわせ(?:ましょう|します|です)|待ちましょう|まちましょう|待っています|まっています|集合(?:しましょう|です)|しゅうごう(?:しましょう|です)|行きます|いきます|' + polite + '|いいです|良いです)';
const affirmation = '(?:大丈夫です|だいじょうぶです|問題ありません|もんだいありません)';
const validConfirmation = exact('(?:はい|ええ)(?:' + affirmation + '|' + polite + ')?|(?:それで|その場所と時間で|その時間と場所で|この場所と時間で|この時間と場所で)?' +
  affirmation + '|(?:それで|その場所と時間で|この場所と時間で)(?:' + polite + '|いいです|結構です)|わかりました|分かりました|了解(?:です|しました)|りょうかい(?:です|しました)|承知しました|しょうちしました');
const denied = exact('いいえ|いえ|無理です|むりです|都合が悪いです|つごうがわるいです|それでは(?:難しいです|むずかしいです|だめです|無理です)');
const declinedTransfer = exact('(?:は|それでは|それで|それは)?(?:大丈夫じゃないです|だいじょうぶじゃないです|大丈夫ではありません|だいじょうぶではありません|大丈夫ではないです|だいじょうぶではないです|難しいです|むずかしいです|無理です|むりです|都合が悪いです|つごうがわるいです)');
const standaloneAction = exact(action);
const changeEnd = new RegExp('に(?:' + change + ')$', 'u');
const changeOf = new RegExp('^(.+?)(?:から|を)(.+に(?:' + change + '))$', 'u');
const distanceQuestion = exact('(?:駅|えき)から(?:遠い|とおい)ですか|(?:駅|えき)からどのくらいですか');
const timeQuestion = exact('(?:何時|なんじ)(?:が|に)(?:(?:いい|良い)(?:です)?|できます|会えます|あえます)か|いつ(?:がいいですか|会えますか|あえますか)|何時ですか');
const scheduleQuestion = exact('(?:電車|でんしゃ|終電|しゅうでん|始発|しはつ)(?:は|が)(?:何時|いつ)(?:です|に(?:来ます|きます|出ます|でます|着きます|つきます))か|(?:時刻表|じこくひょう)(?:は|が)?ありますか');
const placeQuestion = exact('どこ(?:で(?:待ち合わせ(?:です|します)|会います|あいます|会えます|あえます)|です)か|(?:待ち合わせ場所|場所|ばしょ)は(?:どこ|どちら)ですか');
const courtesy = /^(?:(?:すみませんが|すみません|すいません|えっと|あの|それなら|それでは|じゃあ|では)[、,]?)+/u;
const revise = /^(?:やっぱり|やはり|訂正します|訂正です|ていせいします)[、,]?/u;

function choiceRules(field, rows, particle) {
  return rows.map(([value, name]) => ({
    field,
    value,
    name: exact(name),
    choice: new RegExp('^(?:' + name + ')(?:(?:' + particle + ')?(' + affirmation + ')|' + activeChoice + '|(?:' + particle + ')(?:' + action + ')?|です)', 'u'),
    question: exact('(?:' + name + ')(?:(?:は|が)?(?:あります|空いています|あいています)|(?:で|に)(?:大丈夫です|だいじょうぶです|よろしいです|いいです|会えます|あえます|待ち合わせできます))か'),
  }));
}
const placeRules = choiceRules('meetingPlace', places, 'で');
const timeRules = choiceRules('meetingTime', times, 'に|で');
const choices = [...placeRules, ...timeRules];
const transferChoices = [
  ...choices,
  ...choiceRules('meetingPlace', [
    ['library-entrance', '(?:図書館|としょかん)の?(?:入り口|入口|いりぐち|エントランス|正面入口|正面の入り口)'],
    ['library-front', '(?:図書館|としょかん)の?(?:前|まえ|正面)'],
  ], 'で'),
  ...choiceRules('meetingTime', [
    [6, '(?:(?:(?:午後|ごご)の?)?(?:六時|6時|ろくじ|6:00)|十八時|じゅうはちじ|18時|18:00)(?:ちょうど|丁度|ぴったり)?'],
  ], 'に|で'),
];
const placeLabels = new Map([['station-front', 'Перед станцией'], ['east-exit', 'У восточного выхода']]);
const timeLabels = new Map([[3, '15:00'], [4, '16:00'], [5, '17:00']]);
const explanations = new Map([
  ['meeting-place', 'Выбор места принят. В японском で указывает, где состоится встреча.'],
  ['meeting-time', 'Время принято. 午後 указывает, что речь идёт о времени после полудня.'],
  ['meeting-confirmation', 'Встреча согласована. Фразой 大丈夫です можно подтвердить, что место и время подходят.'],
]);
const requiredReply = new Map([
  ['meeting-place', 'Выбери одно из двух мест. Можно встретиться перед станцией или у восточного выхода.'],
  ['meeting-time', 'Выбери три, четыре или пять часов дня.'],
  ['meeting-confirmation', 'Подтверди, что согласен на место и время. Если меняешь деталь, укажи её вместе с подтверждением.'],
]);

export const senseiMeetingClarificationLines = Object.freeze([
  {
    id: 'meeting-station-info',
    ja: '実際の駅の情報はわかりません。駅の案内をご確認ください。',
    ru: 'У меня нет сведений о реальной станции. Проверь информацию на станции.',
  },
  { id: 'meeting-place-options', ja: '駅の前か東口で待ち合わせられます。',
    ru: 'Можно встретиться перед станцией или у восточного выхода.' },
  { id: 'meeting-east-exit', ja: '東口で待ち合わせることもできます。',
    ru: 'Можно договориться о встрече у восточного выхода.' },
  { id: 'meeting-station-front', ja: '駅の前で待ち合わせることもできます。',
    ru: 'Можно договориться о встрече перед станцией.' },
  { id: 'meeting-time-options', ja: 'この練習では、午後三時、四時、五時から選べます。',
    ru: 'В этой сцене можно выбрать три, четыре или пять часов дня.' },
].map(Object.freeze));
const [stationInfo, placeOptions, eastExit, stationFront, timeOptions] = senseiMeetingClarificationLines;

function meetingQuestion(text) {
  const clean = text.replace(courtesy, '').replace(/[。.!?]+$/u, '');
  if (scheduleQuestion.test(clean) || distanceQuestion.test(clean)) return stationInfo;
  if (placeQuestion.test(clean)) return placeOptions;
  const place = placeRules.find(rule => rule.question.test(clean));
  if (place) return place.value === 'east-exit' ? eastExit : stationFront;
  if (timeQuestion.test(clean) || timeRules.some(rule => rule.question.test(clean))) return timeOptions;
  return undefined;
}

function readClause(text, stepId, rules, transfer) {
  if (stepId === 'meeting-confirmation') {
    if (validConfirmation.test(text)) return { facts: {}, approved: true };
    if (denied.test(text) || (transfer && declinedTransfer.test(text))) return { facts: {}, denied: true };
  }
  const bare = rules.find(rule => rule.field === requiredFields.get(stepId) && rule.name.test(text));
  if (bare) return { facts: { [bare.field]: bare.value } };

  const facts = {};
  let remaining = text;
  let approved = false;
  while (remaining) {
    if (Object.keys(facts).length) {
      // Speech recognition can omit punctuation between the new choice and agreement.
      if (stepId === 'meeting-confirmation') {
        if (validConfirmation.test(remaining)) return { facts, approved: true };
        if (transfer && declinedTransfer.test(remaining)) return approved ? null : { facts, denied: true };
      }
      if (standaloneAction.test(remaining)) break;
    }
    const rule = rules.find(candidate => candidate.choice.test(remaining));
    if (!rule || (Object.hasOwn(facts, rule.field) && facts[rule.field] !== rule.value)) return null;
    const match = remaining.match(rule.choice);
    facts[rule.field] = rule.value;
    approved = Boolean(match[1]);
    remaining = remaining.slice(match[0].length);
  }
  return { facts, approved };
}

function readMeetingChoices(text, stepId, rules, transfer = false) {
  const facts = {};
  let approved = false;
  let rejected = false;
  const clauses = text.replace(/((?:ではなく|じゃなく|でなく)て?)[、,]+/gu, '$1')
    .replace(/((?:はい|ええ))[、,](?=(?:お願いします|おねがいします))/gu, '$1')
    .split(/[。.!、,]+/u).filter(Boolean);
  for (const clause of clauses) {
    let phrase = clause.replace(courtesy, '');
    const revising = revise.test(phrase) || changeEnd.test(phrase);
    phrase = phrase.replace(revise, '');
    if (!phrase || (Object.keys(facts).length && standaloneAction.test(phrase))) continue;
    if (phrase.includes('?')) return null;
    const correction = phrase.match(/^(.+?)(?:ではなく|じゃなく|でなく)て?(.+)$/u) ?? phrase.match(changeOf);
    const previous = correction && rules.find(rule => rule.name.test(correction[1]));
    if (correction && !previous) return null;
    const decision = readClause(correction ? correction[2] : phrase, stepId, rules, transfer);
    if (!decision) return null;
    const fields = Object.keys(decision.facts);
    if (previous && (!Object.hasOwn(decision.facts, previous.field) ||
        decision.facts[previous.field] === previous.value)) return null;
    for (const [field, value] of Object.entries(decision.facts)) {
      if (Object.hasOwn(facts, field) && facts[field] !== value && !revising && previous?.field !== field) return null;
      facts[field] = value;
    }
    if (decision.denied && approved) return null;
    if (fields.length) {
      approved = false;
      rejected = false;
    }
    if (decision.denied) rejected = true;
    if (decision.approved) {
      if (rejected) return null;
      approved = true;
    }
  }
  if (stepId === 'meeting-confirmation') {
    if (approved) facts.meetingConfirmed = 'confirmed';
    else if (transfer && rejected) facts.meetingConfirmed = 'declined';
  }
  return Object.keys(facts).length || rejected ? facts : null;
}

function meetingText(stepId, answer) {
  if (!requiredFields.has(stepId) || !isText(answer, 240) || !japanese.test(answer)) return null;
  return answer.normalize('NFKC').replace(/\s+/gu, '');
}

export function readSenseiMeetingTransfer(stepId, answer) {
  const text = meetingText(stepId, answer);
  return text === null ? null : readMeetingChoices(text, stepId, transferChoices, true);
}

export function interpretSenseiMeeting(stepId, answer) {
  const text = meetingText(stepId, answer);
  if (text === null) return null;
  const spoken = meetingQuestion(text);
  if (spoken) {
    const { id: replyId, ja, ru } = spoken;
    return { outcome: 'review', replyId, reply: { ja, ru },
      explanation: 'Sensei ответил на вопрос. Текущий шаг встречи ещё нужно подтвердить.' };
  }
  const facts = readMeetingChoices(text, stepId, choices);
  if (!facts) return { outcome: 'review', explanation: 'Договорённость по этой реплике неясна. Можно сформулировать её иначе.' };
  if (!Object.hasOwn(facts, requiredFields.get(stepId))) {
    return { outcome: 'retry', explanation: requiredReply.get(stepId) };
  }
  return { outcome: 'accepted', facts, explanation: explanations.get(stepId) };
}

export function senseiMeetingContext(facts) {
  const { meetingPlace, meetingTime, meetingConfirmed } = facts ?? {};
  const result = [];
  if (placeLabels.has(meetingPlace)) result.push({ stepId: 'meeting-place', label: placeLabels.get(meetingPlace) });
  if (timeLabels.has(meetingTime)) result.push({ stepId: 'meeting-time', label: timeLabels.get(meetingTime) });
  if (meetingConfirmed === 'confirmed') result.push({ stepId: 'meeting-confirmation', label: 'Встреча подтверждена' });
  return result;
}
