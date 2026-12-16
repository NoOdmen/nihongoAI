import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { minnaCoursePositions } from '../lib/minna-sequence.mjs';
import { recoveryTextFiles, recoveryVoiceFiles } from '../lib/recovery-editions.mjs';
import { recoveryTransferFiles } from '../lib/recovery-transfer.mjs';
import { practiceTopics } from '../public/practice-topics.js';

const knowledge = new URL('../knowledge/', import.meta.url);
const japanese = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const attachedReading = /(?<=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー])[\p{Zs}\t]*\([\p{Script=Hiragana}\p{Script=Katakana}ー・\s]+(?:[,、]\s*([^()]+))?\)/gu;
const word = '[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Latin}\\p{N}ー]+';
const writtenFragment = new RegExp(word + '(?:・' + word + ')*', 'gu');
const normalized = text => text.normalize('NFKC').replace(/[\p{P}\s]+/gu, '');

function availableFragments(prompt) {
  const text = prompt.normalize('NFKC').replace(attachedReading, (_, note) => note && japanese.test(note) ? ' ' + note : '');
  return (text.match(writtenFragment) ?? []).map(normalized);
}

function assembledAnswer(prompt, answers) {
  const counts = new Map();
  for (const fragment of availableFragments(prompt)) {
    counts.set(fragment, (counts.get(fragment) ?? 0) + 1);
  }
  for (const answer of answers) {
    const expected = normalized(answer);
    if (!japanese.test(expected)) continue;

    function findParts(offset) {
      if (offset === expected.length) return [];
      for (const [fragment, count] of counts) {
        if (!count || !expected.startsWith(fragment, offset)) continue;
        counts.set(fragment, count - 1);
        const rest = findParts(offset + fragment.length);
        counts.set(fragment, count);
        if (rest) return [fragment, ...rest];
      }
      return null;
    }

    const parts = findParts(0);
    if (parts) return { answer, parts };
  }
  return null;
}

test('Готовый ключ обнаруживается при перестановке, замене ширины и игнорировании знаков', () => {
  assert.deepEqual(assembledAnswer('Используй で, затем 霜（しも）, 茶の葉が и 黒くなりました。',
    ['霜で、茶の葉が黒くなりました。']), {
    answer: '霜で、茶の葉が黒くなりました。',
    parts: ['霜', 'で', '茶の葉が', '黒くなりました'],
  });
  assert.deepEqual(assembledAnswer('Дано 次（つぎ）の交流会 （こうりゅうかい）は, ﾃｰﾌﾟ, を使います。',
    ['次の交流会はテープを使いません', '次の交流会はテープを使います！']), {
    answer: '次の交流会はテープを使います！',
    parts: ['次の交流会は', 'テープ', 'を使います'],
  });
  assert.deepEqual(assembledAnswer('Дано Ａ店（えーてん）、３０分、待ちます.',
    ['A店。30分待ちます。']), { answer: 'A店。30分待ちます。', parts: ['A店', '30分', '待ちます'] });
  assert.deepEqual(assembledAnswer('Чай — 茶（ちゃ, が好きです）.', ['茶が好きです']),
    { answer: '茶が好きです', parts: ['茶', 'が好きです'] });
});

test('Словарная форма, чтение и одна выданная копия фрагмента не заменяют самостоятельный ответ', () => {
  assert.equal(assembledAnswer('Слова для ответа 雪（ゆき）, 遅れる（おくれる）, 電車（でんしゃ）.',
    ['雪で電車が遅れました']), null);
  assert.equal(assembledAnswer('Даны 茶 （ちゃ）, が好きです.', ['ちゃが好きです']), null);
  assert.equal(assembledAnswer('Слово 左右（さゆう, левая и правая стороны）.', ['さゆう']), null);
  assert.equal(assembledAnswer('Даны 赤い布, と, を使います.', ['赤い布と赤い布を使います']), null);
  assert.equal(assembledAnswer('Даны 赤い布と青い布, を使います.', ['青い布を使います']), null);
  assert.equal(assembledAnswer('Даны メール・アドレス, を変えます.', ['アドレスを変えます']), null);
});

test('Итоговые и отложенные письменные ответы требуют самостоятельной сборки', () => {
  const violations = [];
  for (const { page } of practiceTopics) {
    const filename = page + '-assessment.json';
    const { items } = JSON.parse(readFileSync(new URL(filename, knowledge), 'utf8'));
    for (const item of items) {
      if (item.kind !== 'input' || !['final', 'delayed'].includes(item.section)) continue;
      const assembled = assembledAnswer(item.prompt, item.answers);
      if (assembled) {
        violations.push(item.id + ' · ' + assembled.parts.join(' + ') + ' = ' + assembled.answer);
      }
    }
  }
  assert.equal(violations.length, 0, 'Из условия собираются готовые ответы:\n' + violations.join('\n'));
});

// Ограничиваем поиск явными указаниями формы. Словарь и исходные японские реплики нужны для понимания.
const formHint = /(?:используй(?:те)?|употреби(?:те)?|с помощью|форм(?:у|ой|ы) на|через|модел(?:ь|и) с|связк[уи])\s+[ぁ-ん]+(?=[\s.。！!？?,]|$)|[ぁ-ん]-форм[а-я]+/iu;

test('Явное указание конструкции отличается от словаря и исходной реплики', () => {
  for (const text of ['Используй てみてもいいですか.', 'Выдели день с помощью のは.', 'Используй форму на ば.']) {
    assert.match(text, formHint);
  }
  for (const text of ['Слово «клей» — のり.', 'В объявлении сказано 「雨が降るそうです」。', 'Используй 午前（ごぜん）.']) {
    assert.doesNotMatch(text, formHint);
  }
});

test('Самостоятельный перенос по темам курса оставляет выбор формы ученику', () => {
  const topics = new Set(practiceTopics.map(topic => topic.topicId));
  for (const file of recoveryTransferFiles) {
    const { units } = JSON.parse(readFileSync(new URL(file, knowledge), 'utf8'));
    for (const { topicId, title, intro, exercise } of units) {
      if (!topics.has(topicId)) continue;
      const visible = [title, intro, exercise.prompt, exercise.ja].join('\n');
      assert.doesNotMatch(visible, formHint, exercise.id);
      const replies = new Set(exercise.answers.flatMap(answer => answer.split(/[。！？!?\n]+/u))
        .map(reply => reply.trim()).filter(reply => japanese.test(reply)));
      assert.ok(replies.size, exercise.id);
      assert.equal(assembledAnswer(visible, [...replies]), null, exercise.id);
      topics.delete(topicId);
    }
  }
  assert.deepEqual([...topics], []);
});

const writtenOrSpoken = new Set(['writing', 'speaking']);
const writtenFormName = /[ぁ-ん]+[-‐‑–—]форм\p{L}*/iu;
const instruction = /(?<!\p{L})(?:использу(?:й(?:те)?|я)|употреби(?:те)?|поставь(?:те)?|добавь(?:те)?|с\s+помощью|через|начни(?:те)?\s+с|закончи(?:те)?\s+на|(?:частиц|форм|конструкци|модел|связк|окончани)\p{L}*|с(?=\s+["«「『]?[ぁ-ん一-龯〜~]))/giu;
const lexicalInstruction = /^\s+(?:(?:счётное\s+)?слов[оа]|глагол|существительное|прилагательное|числительное|наречие)(?!\p{L})/iu;
const markedForm = /([〜~]|(?<!\p{L})[VNA])([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+)/gu;
const grammarForms = [
  /^(?:[はがをでにへとてばしか]|くて|なくて|しか|ながら|とき|のに|のは|ので|から|たら|なら|までに|前に|(?:の)?ために|(?:の|な)?場合(?:は)?)$/u,
  /^(?:ないで(?:ください)?|なくてもいい(?:ですか?)?|なければ(?:なりません)?)$/u,
  /^(?:こと(?:ができます)?|て(?:から|ある|おく|しまう|みる|みてもいいですか|い(?:ます|ません)))$/u,
  /^(?:て)?(?:あげる|くれる|もらう|いただく|いただきました|くださいました|くださいませんか|やりました)$/u,
  /^(?:(?:と)?思っています|かどうか|でしょう|かもしれません|(?:ん|そう)です(?:が|か)?)$/u,
  /^(?:だ|だった|じゃない|ではない|(?:じゃ|では)ありません(?:でした)?|(?:です|ます|ません|ましょう)か?)$/u,
  /^(?:ように|ほうがいい|ばいい)(?:なりました|しています|してください|ですか?)?$/u,
  /^(?:た|ている|る)?(?:ところ|ばかり|つもり|はず)(?:です)?$/u,
  /^(?:すぎる|すぎます|やすい|にくい)(?:です)?$/u,
  /^(?:と|の[をがは])\p{L}+(?:ます|ました|ません(?:でした)?|です)か?$/u,
];

function probeFormHint(visible) {
  const prompt = visible.normalize('NFKC');
  const explicitName = prompt.match(writtenFormName);
  if (explicitName) return explicitName[0];
  const isGrammar = fragment => grammarForms.some(pattern => pattern.test(fragment));
  for (const sentence of prompt.split(/[.!?。！？\n]+/u)) {
    const directives = [...sentence.matchAll(instruction)];
    for (const [index, directive] of directives.entries()) {
      const text = sentence.slice(directive.index + directive[0].length, directives[index + 1]?.index);
      if (lexicalInstruction.test(text)) continue;
      for (const [notation, prefix, form] of text.matchAll(markedForm)) {
        if (prefix === '~' || prefix === '〜' || isGrammar(form)) return notation;
      }
      const form = availableFragments(text).find(isGrammar);
      if (form) return form;
    }
  }
  return null;
}

function independentProductionQuestions(catalog, topics) {
  return (catalog.questions ?? []).filter(({ topicId, skillId, kind }) =>
    topics.has(topicId) && writtenOrSpoken.has(skillId) && kind === 'input');
}

test('Прямая опора на грамматику отличается от словарной и ситуативной подсказки', () => {
  for (const [text, expected] of [
    ['Свяжи действия обычной соединительной て-формой.', 'て-формой'],
    ['Используй と伝えていただけませんか.', 'と伝えていただけませんか'],
    ['Вежливо попроси уточнить, используя «てみてもいいですか».', 'てみてもいいですか'],
    ['Используй まだ и ていません.', 'ていません'],
    ['Сформулируй памятку с 場合は.', '場合は'],
    ['Вырази сожаление через ～てしまう.', '~てしまう'],
    ['Свяжи действия, используя Ｖたら.', 'Vたら'],
    ['Попроси передать сообщение с と言っていました.', 'と言っていました'],
    ['В утвердительном предложении поставь だ.', 'だ'],
    ['Укажи результат через たら.', 'たら'],
    ['Используй そうです для сообщения.', 'そうです'],
    ['Поясни обстоятельство с помощью んです.', 'んです'],
    ['Поставь после глагола なくてもいいです.', 'なくてもいいです'],
  ]) assert.equal(probeFormHint(text), expected, text);
  for (const text of [
    'Используй ふた и 見える. Сформулируй наблюдение.',
    'Опоры: 乗り換える（のりかえる） и 階段（かいだん）.',
    'Турист не понял надпись 「柵を越えるな」. Вежливо объясни её смысл.',
    'Скажи, что начал это делать недавно. Слово «получать» — もらう.',
    'Используй слово «получать» — もらう.',
    'Используй вежливый стиль и добавь глагол もらう.',
    'Используй слово 場合 в значении «случай».',
    'Используй A店 («магазин A»).',
    'Используй прошедшее время и название «три дня назад» — 三日前.',
    'Используй слово со значением «кажется» — 思われる（おもわれる）.',
  ]) assert.equal(probeFormHint(text), null, text);
});

test('Область проверки включает только самостоятельные устные и письменные вопросы курса', () => {
  const topicId = 'minna-topic';
  const writing = { id: 'writing', topicId, kind: 'input', skillId: 'writing' };
  const speaking = { ...writing, id: 'speaking', skillId: 'speaking' };
  const catalog = {
    questions: [writing, speaking, { ...writing, kind: 'choice' }, { ...writing, skillId: 'grammar' },
      { ...writing, topicId: 'other-topic' }],
    blocks: [{ exercise: { ...writing, id: 'guided' } }],
  };
  assert.deepEqual(independentProductionQuestions(catalog, new Set([topicId])), [writing, speaking]);
});

test('Самостоятельные устные и письменные пробы Minna оставляют выбор формы ученику', () => {
  const topics = new Set(minnaCoursePositions().flatMap(({ topicIds }) => topicIds));
  const files = new Set([...recoveryTextFiles, ...recoveryVoiceFiles]);
  const missing = new Set([...topics].flatMap(topicId => [...writtenOrSpoken].map(skill => topicId + ' · ' + skill)));
  const violations = [];
  for (const file of files) {
    const catalog = JSON.parse(readFileSync(new URL(file, knowledge), 'utf8').replace(/^\uFEFF/u, ''));
    for (const { id, topicId, skillId, prompt, ja, answers } of independentProductionQuestions(catalog, topics)) {
      missing.delete(topicId + ' · ' + skillId);
      const visible = [prompt, ja].join('\n');
      const form = probeFormHint(visible);
      if (form) violations.push(id + ' · форма «' + form + '»');
      const assembled = assembledAnswer(visible, answers);
      if (assembled) violations.push(id + ' · ' + assembled.parts.join(' + ') + ' = ' + assembled.answer);
    }
  }
  assert.deepEqual([...missing], [], 'Нет самостоятельных проб по зарегистрированным темам и навыкам');
  assert.equal(violations.length, 0, 'Готовые формы или ответы в условиях самостоятельных проб:\n' + violations.join('\n'));
});
