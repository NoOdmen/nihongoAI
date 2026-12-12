import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createLessonPreparation } from '../lib/lesson-preparation.mjs';
import { loadLearningContent } from '../lib/learning-content.mjs';

const topic = 'n4-test-topic';
const cards = [
  {
    term: '辞書', reading: 'じしょ', meaning: 'словарь', example: '辞書を見ます。', translation: 'Смотрю в словарь.',
    audio: '/audio/lesson-dictionary.mp3', kanji: [{ character: '書', reading: 'しょ', meaning: 'книга, письменный текст' }],
  },
  {
    term: '書きます', reading: 'かきます', meaning: 'писать', example: '手紙を書きます。', translation: 'Пишу письмо.',
    audio: '/audio/lesson-write.mp3', kanji: [{ character: '書', reading: 'か', meaning: 'писать' }],
  },
  {
    term: '手伝います', reading: 'てつだいます', meaning: 'помогать', example: '友達を手伝います。', translation: 'Помогаю другу.',
    kanji: [{ character: '伝', reading: 'つだ', meaning: 'помогать (в 手伝う)' }],
  },
];

const command = (view, action, answer) => ({ action, itemId: view.itemId, ...(answer !== undefined && { answer }) });
const send = (lesson, saved, action, answer) => {
  const view = lesson.view(saved);
  const next = lesson.advance(saved, command(view, action, answer));
  assert.ok(next, JSON.stringify({ view, action }));
  return next;
};
const startChecks = (lesson, saved) => {
  while (lesson.view(saved).step === 'study') saved = send(lesson, saved, 'next');
  return saved;
};

test('Карточки лексики отделены от слуховой проверки и самостоятельного ответа', () => {
  const lesson = createLessonPreparation(topic, cards);
  const intro = lesson.view(null);
  assert.equal(lesson.version, intro.version);
  assert.equal(intro.topicId, topic);
  assert.deepEqual(intro.card, {
    term: '辞書', reading: 'じしょ', meaning: 'словарь', example: '辞書を見ます。', translation: 'Смотрю в словарь.',
    kanji: [{ character: '書', reading: 'しょ', meaning: 'книга, письменный текст' }],
  });
  assert.equal(intro.phase, 'words');
  assert.equal(intro.step, 'study');
  assert.equal(intro.position, 1);
  assert.equal(intro.total, 3);
  assert.deepEqual(intro.stats, { answered: 0, correct: 0, skipped: 0, review: 0 });
  assert.equal(lesson.advance(null, command(intro, 'answer', '辞書')), null);

  let saved = startChecks(lesson, null);
  const before = lesson.view(saved);
  assert.equal(before.step, 'question');
  assert.deepEqual(Object.keys(before.question).sort(), ['audio', 'kind', 'options', 'prompt']);
  assert.equal(before.question.audio, '/audio/lesson-dictionary.mp3');
  assert.equal(before.position, 1);
  assert.equal(before.total, 5);
  assert.ok(before.question.options.includes('словарь'));
  assert.ok(!JSON.stringify(before).includes('辞書') && !JSON.stringify(before).includes('じしょ'));
  assert.equal(lesson.advance(saved, command(before, 'next')), null);
  assert.equal(lesson.advance(saved, command(before, 'answer', 'посторонний вариант')), null);
  assert.equal(lesson.advance(saved, command(intro, 'skip-phase')), null);

  saved = send(lesson, saved, 'answer', 'словарь');
  const feedback = lesson.view(saved);
  assert.equal(feedback.itemId, before.itemId);
  assert.equal(feedback.step, 'feedback');
  assert.equal(feedback.question, undefined);
  assert.equal(feedback.feedback.status, 'correct');
  assert.equal(feedback.feedback.expected, 'словарь');
  assert.equal(lesson.advance(saved, command(before, 'answer', 'словарь')), null);
  assert.equal(lesson.advance(saved, command(before, 'skip-phase')), null);
  saved = send(lesson, saved, 'next');
  saved = send(lesson, saved, 'answer', 'словарь');
  assert.equal(lesson.view(saved).feedback.status, 'review');
  saved = send(lesson, saved, 'next');
  assert.match(lesson.view(saved).question.prompt, /словарь/u);
  assert.equal(lesson.view(saved).question.audio, undefined);
  saved = send(lesson, saved, 'answer', 'ｼﾞｼｮ');
  assert.deepEqual(lesson.view(saved).stats, { answered: 3, correct: 2, skipped: 0, review: 1 });
  assert.ok(!JSON.stringify(saved).includes('ｼﾞｼｮ'));
});

test('Кандзи проверяются в трёх направлениях, а одинаковый знак сохраняет отдельные чтения', () => {
  const lesson = createLessonPreparation(topic, cards);
  let saved = send(lesson, null, 'skip-phase');
  assert.equal(lesson.view(saved).phase, 'kanji');
  assert.equal(lesson.view(saved).step, 'study');
  assert.deepEqual(lesson.view(saved).stats, { answered: 0, correct: 0, skipped: 5, review: 0 });
  saved = startChecks(lesson, saved);
  const answers = ['книга, письменный текст', 'писать', 'помогать', '書', '書', '伝', 'しょ', 'か', 'つだ'];
  const contextual = ['辞書', '書きます', '手伝います'];
  for (const [index, answer] of answers.entries()) {
    const view = lesson.view(saved);
    assert.equal(view.phase, 'kanji');
    assert.equal(view.step, 'question');
    assert.equal(view.question.audio, undefined);
    assert.equal(view.feedback, undefined);
    if (index >= 3 && index < 6) {
      assert.equal(view.question.ja, undefined);
      assert.ok(!/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(view.question.prompt));
    } else assert.equal(view.question.ja, contextual[index % 3]);
    saved = send(lesson, saved, 'answer', answer);
    assert.equal(lesson.view(saved).feedback.status, 'correct');
    saved = send(lesson, saved, 'next');
  }
  const done = lesson.view(saved);
  assert.equal(done.phase, 'complete');
  assert.equal(done.step, 'summary');
  assert.match(done.itemId, /^prep-[a-f0-9]{32}$/u);
  assert.deepEqual(done.actions, ['repeat']);
  assert.deepEqual(done.stats, { answered: 9, correct: 9, skipped: 5, review: 0 });
  assert.equal(Object.keys(saved.outcomes).filter(id => id.startsWith('kanji-')).length, 3);
  const directions = Object.entries(saved.outcomes).filter(([id]) => id.startsWith('kanji-')).map(([, results]) => results);
  assert.ok(directions.every(result => result.reading.correct === 1 && result['sign-to-meaning'].correct === 1 &&
    result['meaning-to-sign'].correct === 1));
  assert.equal(done.question, undefined);
  assert.equal(done.feedback, undefined);
  assert.equal(done.card, undefined);
});

test('Ревизия колоды защищает снимок, а повтор сохраняет историю и меняет ID показа', () => {
  const lesson = createLessonPreparation(topic, cards);
  const original = lesson.view(null);
  const afterWords = send(lesson, null, 'skip-phase');
  const before = structuredClone(afterWords);
  const summaryState = send(lesson, afterWords, 'skip-phase');
  assert.deepEqual(afterWords, before);
  const summary = lesson.view(summaryState);
  const serialized = JSON.parse(JSON.stringify(summaryState));
  const equivalent = createLessonPreparation(topic, cards.map(({ kanji, ...card }) => ({ ...card, kanji })));
  assert.deepEqual(equivalent.view(serialized), summary);
  const repeated = send(equivalent, serialized, 'repeat');
  const restarted = equivalent.view(repeated);
  assert.equal(restarted.step, 'study');
  assert.notEqual(restarted.itemId, original.itemId);
  assert.equal(equivalent.advance(repeated, command(original, 'next')), null);
  assert.deepEqual(restarted.stats, { answered: 0, correct: 0, skipped: 0, review: 0 });
  assert.deepEqual(repeated.outcomes, serialized.outcomes);
  assert.equal(lesson.advance(serialized, command(summary, 'repeat', 'лишний ответ')), null);

  const revised = createLessonPreparation(topic, cards.map((card, index) => index ? card : { ...card, meaning: 'новое значение' }));
  assert.notEqual(lesson.version, revised.version);
  assert.equal(revised.view(serialized), null);
  assert.equal(revised.advance(serialized, command(summary, 'repeat')), null);
  assert.equal(lesson.view({ ...serialized, index: -1 }), null);
  assert.equal(lesson.view({ ...serialized, index: 0 }), null);
  assert.equal(lesson.view({ ...serialized, outcomes: {} }), null);
  assert.equal(lesson.advance({ ...serialized, outcomes: {} }, command(summary, 'repeat')), null);

  const correctedPresentation = createLessonPreparation(topic, cards.map((card, index) => index ? card : {
    ...card, example: '古い辞書を見ます。', translation: 'Смотрю в старый словарь.', audio: '/audio/lesson-dictionary-new.mp3',
  }));
  assert.equal(correctedPresentation.version, lesson.version);
  assert.deepEqual(correctedPresentation.view(serialized), summary);
  const oldQuestion = lesson.view(startChecks(lesson, null));
  const newQuestion = correctedPresentation.view(startChecks(correctedPresentation, null));
  assert.equal(oldQuestion.itemId, newQuestion.itemId);
  assert.notEqual(oldQuestion.question.audio, newQuestion.question.audio);
  assert.deepEqual(oldQuestion.question.options, newQuestion.question.options);

  const withoutRecording = createLessonPreparation(topic, cards.map((card, index) => ({
    ...card, audio: index ? card.audio : undefined,
  })));
  assert.notEqual(withoutRecording.version, lesson.version);
  assert.equal(withoutRecording.view(serialized), null);
  assert.equal(lesson.view({ ...serialized, outcomes: new Date() }), null);
  assert.throws(() => createLessonPreparation(topic, [{ ...cards[0], audio: 'https://example.test/clip.mp3' }]),
    /Некорректная карточка/u);
});

test('Четыре действующие колоды проходят обе фазы, а 歯 и 葉 не получают слуховой зачёт без контекста', () => {
  const { lessonSound } = loadLearningContent(fileURLToPath(new URL('..', import.meta.url)));
  const binding = lessonSound.binding.trim();
  const catalog = JSON.parse(binding.slice('bindLessonAudio('.length, -2));
  const glossary = new Map(catalog.glossary.map(([term, reading, path]) => [JSON.stringify([term, reading]), path]));
  const files = new Map(catalog.files.map(([reading, path]) => [reading, path]));
  assert.equal(catalog.vocabulary.length, 4);

  for (const [topicId, words] of catalog.vocabulary) {
    const deck = words.map(card => ({
      ...card, audio: '/audio/' + (glossary.get(JSON.stringify([card.term, card.reading])) ?? files.get(card.reading)),
    }));
    const lesson = createLessonPreparation(topicId, deck);
    let saved = null;
    const ids = new Set();
    const homophones = new Set(deck.filter(card => card.term === '歯' || card.term === '葉').map(card => card.audio));
    const seen = { words: 0, listening: 0, kanji: 0 };
    for (let view = lesson.view(saved); view.phase !== 'complete'; view = lesson.view(saved)) {
      if (view.step === 'question') {
        assert.ok(!ids.has(view.itemId));
        ids.add(view.itemId);
        seen[view.phase]++;
        if (view.question.audio) {
          seen.listening++;
          assert.ok(!homophones.has(view.question.audio));
          assert.ok(lessonSound.assets.has(view.question.audio.slice('/audio/'.length)) || catalog.glossary.some(row =>
            '/audio/' + row[2] === view.question.audio));
          assert.equal(view.question.ja, undefined);
        }
        if (/Укажите кандзи/u.test(view.question.prompt)) {
          const word = deck.find(card => view.question.prompt.includes('«' + card.meaning + '»'));
          assert.ok(word?.term === '歯' || word?.term === '葉');
          const attempt = send(lesson, saved, 'answer', 'は');
          assert.equal(lesson.view(attempt).feedback.status, 'review');
        }
        saved = send(lesson, saved, 'skip');
      } else saved = send(lesson, saved, 'next');
    }
    const omitted = topicId === 'n4-sequences-and-descriptions' ? 2 : 0;
    assert.equal(seen.words, deck.length * 2 - omitted);
    assert.equal(seen.listening, deck.length - omitted);
    assert.equal(seen.kanji, deck.flatMap(card => card.kanji).length * 3);
    assert.equal(lesson.view(saved).stats.skipped, seen.words + seen.kanji);
  }
});
