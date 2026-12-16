import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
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
