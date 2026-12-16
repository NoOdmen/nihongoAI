export const freeOrderVersion = 'sensei-conversation-free-v1';

export const freeOrderSteps = Object.freeze({
  'order-tea': Object.freeze({
    instruction: 'Закажи горячий или холодный чёрный чай либо кофе. Можно указать одну или две порции.',
    hint: 'Укажи напиток и температуру. Можно добавить количество и закончить вежливой просьбой.',
    explanation: 'Напиток и температуру можно назвать вместе. Число перед 杯 указывает количество чашек.',
  }),
  takeaway: Object.freeze({
    instruction: 'Скажи, будешь пить здесь или возьмёшь заказ с собой.',
    hint: 'Можно коротко выбрать зал или сказать, что заберёшь напиток с собой.',
    explanation: '店内で означает «здесь, в зале», а 持ち帰りで — «с собой».',
  }),
  'no-sugar': Object.freeze({
    instruction: 'Скажи, нужен ли сахар. При желании уточни остальные детали заказа в той же реплике.',
    hint: 'Подтверди предложение, вежливо откажись или прямо скажи, нужен ли сахар.',
    explanation: '砂糖あり означает «с сахаром», а 砂糖なし — «без сахара».',
  }),
});

const drinkNames = [
  ['iced-tea', 'アイスティー|アイスティ|あいすてぃー|冷たい紅茶|つめたいこうちゃ|アイスの紅茶|冷やした紅茶'],
  ['hot-tea', 'ホットティー|ホットティ|ほっとてぃー|温かい紅茶|暖かい紅茶|あたたかいこうちゃ|熱い紅茶|あついこうちゃ|ホットの紅茶'],
  ['iced-coffee', 'アイスコーヒー|あいすこーひー|冷たいコーヒー|つめたいコーヒー|冷たい珈琲|アイスのコーヒー'],
  ['hot-coffee', 'ホットコーヒー|ほっとこーひー|温かいコーヒー|暖かいコーヒー|あたたかいコーヒー|熱いコーヒー|あついコーヒー|温かい珈琲|ホットのコーヒー'],
];
const quantities = [
  [1, '一杯|1杯|一つ|1つ|ひとつ|1個|一個'],
  [2, '二杯|2杯|にはい|二つ|2つ|ふたつ|2個|二個'],
];
const places = [
  ['here', '店内|てんない|ここ|こちら|イートイン'],
  ['takeaway', 'お?持ち帰り|お?もちかえり|テイクアウト'],
];
const sugarOptions = [
  ['without', '(?:(?:お?砂糖|お?さとう)(?:は)?(?:無し|なし|抜き|ぬき)|無糖|むとう)'],
  ['with', '(?:(?:お?砂糖|お?さとう)(?:は)?(?:あり|有り|入り|いり)|加糖|かとう)'],
];

const group = rows => '(?:' + rows.map(([, names]) => names).join('|') + ')';
const request = '(?:ください|下さい|お願いします|おねがいします|お願いいたします|お願い致します|おねがいいたします|いただけますか|頂けますか|もらえますか|貰えますか|いただきたいです)';
const change = '(?:変えて|かえて)(?:ください|下さい)?|変更(?:します|してください|して下さい)';
const switchChoice = '(?:に(?:して(?:ください|下さい)?|します|' + change + '))';
const politeEnding = '(?:で(?:' + request + ')?|です|' + switchChoice + ')';
const orderEnding = '(?:を?' + request + '|で(?:' + request + ')?|' + switchChoice + ')';
const sugar = '(?:お?砂糖|お?さとう)';
const drinkGroup = group(drinkNames);
const quantityGroup = group(quantities);
const fillStart = /^(?:(?:すみませんが|すみません|すいません|ええと|えっと|あのう|あの|それなら|それでは|じゃあ|では)[、,]?)+/u;
const reviseStart = /^(?:やっぱり|やはり|訂正します|訂正です|ていせいします)[、,]?/u;
const reviseEnd = new RegExp('に(?:' + change + ')$', 'u');
const japanese = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

const requiredFields = new Map([
  ['order-tea', 'drink'],
  ['takeaway', 'service'],
  ['no-sugar', 'sugar'],
]);
const pendingChoice = new Map([
  ['order-tea', 'назови напиток и температуру'],
  ['takeaway', 'уточни, здесь или с собой'],
  ['no-sugar', 'скажи, нужен ли сахар'],
]);

const drinkLabels = new Map([
  ['iced-tea', 'Холодный чёрный чай'],
  ['hot-tea', 'Горячий чёрный чай'],
  ['iced-coffee', 'Холодный кофе'],
  ['hot-coffee', 'Горячий кофе'],
]);
const drinkJapanese = new Map([
  ['iced-tea', 'アイスティー'],
  ['hot-tea', 'ホットティー'],
  ['iced-coffee', 'アイスコーヒー'],
  ['hot-coffee', 'ホットコーヒー'],
]);
const serviceLabels = new Map([['here', 'В кафе'], ['takeaway', 'С собой']]);
const sugarLabels = new Map([['with', 'С сахаром'], ['without', 'Без сахара']]);

function exact(pattern) {
  return new RegExp('^(?:' + pattern + ')$', 'u');
}

function meaningRows(field, rows, end, extraFields = () => ({})) {
  return rows.map(([value, name]) => ({
    field,
    value,
    prefix: new RegExp('^(?:' + name + ')' + end, 'u'),
    name: exact(name),
    extraFields,
  }));
}

const amountMeanings = quantities.map(([value, name]) => [value, exact(name)]);
const amountValue = text => amountMeanings.find(([, match]) => match.test(text))?.[0];
const selectionRules = [
  ...meaningRows('drink', drinkNames, 'を?(' + quantityGroup + ')(?:を?' + request + '|' + politeEnding + ')?',
    match => ({ quantity: amountValue(match[1]) })),
  ...meaningRows('drink', drinkNames, orderEnding),
  ...meaningRows('quantity', quantities, '(?:' + request + '|' + politeEnding + ')?'),
  ...meaningRows('service', [places[0]], '(?:で(?:お?(?:飲みます|のみます|飲んでいきます|のみたいです|いただきます|頂きます|食べます|たべます)|' + request + ')?|です|' + switchChoice + ')'),
  ...meaningRows('service', [places[1]], politeEnding),
  ...meaningRows('service', [['takeaway', '持ち帰ります|もちかえります|持って帰ります|もってかえります|持ち帰りたいです|もちかえりたいです']], ''),
  ...meaningRows('sugar', [['without', sugar + '(?:は|を)?(?:入れないで|いれないで|付けないで|つけないで)(?:' + request + ')?|' +
    sugar + '(?:は|を)?(?:入れずに|いれずに)(?:' + request + ')?|' +
    sugar + '(?:は|が)?(?:いりません|要りません|不要です|ふようです|結構です|けっこうです)']], ''),
  ...meaningRows('sugar', [['with', sugar + '(?:を)?(?:入れて|いれて|付けて|つけて)(?:' + request + ')?|' +
    sugar + 'を?' + request]], ''),
  ...meaningRows('sugar', sugarOptions, '(?:' + orderEnding + '|でお願い|にして|です)?'),
];
const contextSugarRules = [
  ...meaningRows('sugar', [['without', '(?:いいえ|いえ)(?:いりません|要りません|結構です|けっこうです|大丈夫です|だいじょうぶです)?|(?:入れなくて|いれなくて|付けなくて|つけなくて)(?:大丈夫です|だいじょうぶです)|なしで(?:' + request + ')?']], '$'),
  ...meaningRows('sugar', [['with', 'はい(?:' + request + '|入れて(?:ください|下さい)?|いれて(?:ください|下さい)?)?|ありで(?:' + request + ')?']], '$'),
];
const namedChoices = [
  ...meaningRows('drink', drinkNames, ''),
  ...meaningRows('quantity', quantities, ''),
  ...meaningRows('service', places, ''),
  ...meaningRows('sugar', sugarOptions, ''),
];

const simpleQuestions = [
  [exact('何がありますか|なにがありますか|何がある|どんな(?:飲み物|のみもの|ドリンク)がありますか|何が飲めますか|(?:飲み物|のみもの|ドリンク)(?:は|に)何がありますか|メニュー(?:は|を)?(?:ありますか|見せて(?:ください|下さい)|見せてもらえますか|見せていただけますか)'), {
    id: 'cafe-menu',
    ja: 'アイスティーとホットティー、アイスコーヒーとホットコーヒーがあります。',
    ru: 'Есть холодный и горячий чёрный чай, холодный и горячий кофе.',
  }],
  [exact('(?:店内|てんない|ここ|こちら)(?:で(?:飲めます|のめます|いただけます)|は?(?:利用できます|りようできます))か'), {
    id: 'cafe-here',
    ja: 'はい、店内でもお召し上がりいただけます。',
    ru: 'Да, можно выпить напиток в кафе.',
  }],
  [exact('(?:お?持ち帰り|お?もちかえり|テイクアウト)(?:は|が|に)?(?:できます|出来ます|可能です|かのうです)か|持って帰れますか|もってかえれますか'), {
    id: 'cafe-takeaway',
    ja: 'はい、お持ち帰りもできます。',
    ru: 'Да, можно взять напиток с собой.',
  }],
  [exact(sugar + '(?:は|が|を)?(?:ありますか|入っていますか|いれられますか|入れられますか|付けられますか|つけられますか)|' +
    sugar + '(?:なし|無し|抜き)(?:に)?できますか|無糖にできますか'), {
    id: 'cafe-sugar',
    ja: '砂糖は、あり・なしをお選びいただけます。',
    ru: 'Можно выбрать напиток с сахаром или без сахара.',
  }],
  [exact('(?:(?:' + drinkGroup + 'の)?(?:値段|ねだん|価格|かかく)(?:は)?|' + drinkGroup + '(?:は)?|それ(?:は)?)?(?:お?いくら|幾ら)ですか|' +
    '(?:値段|ねだん|価格|かかく)(?:は|を)?(?:教えて(?:ください|下さい)|わかりますか)'), {
    id: 'cafe-price',
    ja: '申し訳ありません。この練習では値段を設定していません。',
    ru: 'Извините, в этом упражнении цены не заданы.',
  }],
];
const availabilityQuestion = exact('(' + drinkGroup + ')(?:は|が|も)?(?:あります|有ります|できます)か');
const drinkMeanings = drinkNames.map(([value, name]) => [value, exact(name)]);
const availabilityReplies = new Map([...drinkJapanese].map(([drink, name]) => [drink, Object.freeze({
  id: 'cafe-has-' + drink,
  ja: 'はい、' + name + 'があります。',
  ru: 'Да, этот напиток есть.',
})]));

export const senseiCafeClarificationLines = Object.freeze([
  ...simpleQuestions.map(([, line]) => Object.freeze(line)),
  ...availabilityReplies.values(),
]);

function answerQuestion(text) {
  const clean = text.replace(fillStart, '').replace(/\?+$/u, '').replace(/[。.!]+$/u, '');
  const reply = simpleQuestions.find(([match]) => match.test(clean))?.[1];
  if (reply) return reply;
  const availability = clean.match(availabilityQuestion);
  if (!availability) return undefined;
  const drink = drinkMeanings.find(([, match]) => match.test(availability[1]))[0];
  return availabilityReplies.get(drink);
}

function collectSelections(text, stepId) {
  const selections = [];
  let remaining = text;
  if (stepId === 'no-sugar') {
    const contextual = contextSugarRules.find(rule => rule.prefix.test(remaining));
    if (contextual) return [{ sugar: contextual.value }];
  }
  while (remaining) {
    let found = false;
    for (const rule of selectionRules) {
      const match = remaining.match(rule.prefix);
      if (!match) continue;
      selections.push({ [rule.field]: rule.value, ...rule.extraFields(match) });
      remaining = remaining.slice(match[0].length);
      found = true;
      break;
    }
    if (!found) return null;
  }
  return selections;
}

function readChoices(text, stepId) {
  const facts = {};
  const clauses = text
    .replace(/((?:ではなく|じゃなく|でなく)て?)[、,]+/gu, '$1')
    .replace(/((?:いいえ|いえ|はい))[、,](?=(?:お願いします|おねがいします|いりません|要りません|結構です|けっこうです|大丈夫です|だいじょうぶです|入れて|いれて))/gu, '$1')
    .split(/[。.!、,]+|(?=やっぱり|やはり)/u).filter(Boolean);
  for (const clause of clauses) {
    let phrase = clause.replace(fillStart, '');
    if (!phrase || (phrase === 'お願いします' && Object.keys(facts).length)) continue;
    const explicitlyRevised = reviseStart.test(phrase) || reviseEnd.test(phrase);
    phrase = phrase.replace(reviseStart, '');
    if (!phrase) continue;
    if (phrase.includes('?') && !/(?:いただけますか|頂けますか|もらえますか|貰えますか)\?$/u.test(phrase)) return null;
    phrase = phrase.replace(/\?$/u, '');
    const correction = phrase.match(/^(.+?)(?:ではなく|じゃなく|でなく)て?(.+)$/u) ??
      phrase.match(new RegExp('^(.+?)(?:から|を)(.+に(?:' + change + '))$', 'u'));
    const previous = correction && namedChoices.find(rule => rule.name.test(correction[1]));
    if (correction && !previous) return null;
    const choices = collectSelections(correction ? correction[2] : phrase, stepId);
    if (!choices) return null;

    // A correction can replace an earlier choice, but opposing choices within
    // the same clause still need clarification.
    const current = {};
    for (const choice of choices) {
      for (const [field, value] of Object.entries(choice)) {
        if (field in current && current[field] !== value) return null;
        current[field] = value;
      }
    }
    if (previous && (!(previous.field in current) || current[previous.field] === previous.value)) return null;
    for (const [field, value] of Object.entries(current)) {
      if (field in facts && facts[field] !== value && !explicitlyRevised && previous?.field !== field) return null;
      facts[field] = value;
    }
  }
  return Object.keys(facts).length ? facts : null;
}

export function interpretFreeOrder(stepId, answer) {
  if (!requiredFields.has(stepId) || typeof answer !== 'string' || answer.length > 240 ||
    !answer.isWellFormed() || !japanese.test(answer) || /[\x00-\x1f\x7f]/u.test(answer)) return null;
  const text = answer.normalize('NFKC').replace(/\s+/gu, '');
  const spoken = answerQuestion(text);
  if (spoken) {
    const { id: replyId, ja, ru } = spoken;
    return { outcome: 'review', explanation: 'Sensei ответил на вопрос. Можно продолжить заказ с этого же шага.',
      replyId, reply: { ja, ru } };
  }
  const facts = readChoices(text, stepId);
  if (!facts) return { outcome: 'review', explanation: 'По этой реплике выбор неясен. Можно сформулировать его иначе.' };
  if (!(requiredFields.get(stepId) in facts)) {
    return { outcome: 'retry', explanation: 'Чтобы подтвердить этот шаг, ' + pendingChoice.get(stepId) +
      '. Укажи эту деталь вместе с остальными изменениями.' };
  }
  return { outcome: 'accepted', facts, explanation: freeOrderSteps[stepId].explanation };
}

export function freeOrderContext(facts) {
  const { drink, quantity, service, sugar: sweetened } = facts ?? {};
  const context = [];
  if (drinkLabels.has(drink)) {
    const count = quantity === 1 || quantity === 2 ? ' × ' + quantity : '';
    context.push({ stepId: 'order-tea', label: drinkLabels.get(drink) + count });
  }
  if (serviceLabels.has(service)) context.push({ stepId: 'takeaway', label: serviceLabels.get(service) });
  if (sugarLabels.has(sweetened)) context.push({ stepId: 'no-sugar', label: sugarLabels.get(sweetened) });
  return context;
}
