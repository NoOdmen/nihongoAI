import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import test from 'node:test';
import { advanceWishes, initialWishes, wishesTopic, wishesView } from '../lib/wishes.mjs';
import { mountWishes } from '../public/wishes.js';

const now = new Date('2026-01-02T10:00:00Z');
const prefix = 'wishes-';
const sample = '今日は休みです。';
const question = '今日、ひま？';
const untrusted = '庭にいます。\n<img src=x onerror="alert(1)">&';
const escape = text => String(text).replace(/[&<>"']/gu, character =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);

const items = [
  ['grammar', '01', sample], ['grammar', '02', question],
  ['final', '01', sample], ['final', '02', question],
].map(([section, number, expected]) => ({ id: prefix + section + '-' + number, section, focus: 'thing', skillId: 'grammar',
  kind: 'input', prompt: 'Составьте полную фразу.', ja: '', answers: [expected], explanation: 'Сверьте форму глагола.' }));
const bank = new Map(items.map(item => [item.id, item]));

function at(id, queue = []) {
  return { ...initialWishes(), id, seen: [id], queue, round: 1, run: [], roundCorrect: 0, roundSize: 1 + queue.length,
    step: 'question', mode: bank.get(id).section === 'final' ? 'test' : 'start' };
}

function answer(state, entered) {
  const saved = advanceWishes(bank, state, { action: 'answer', questionId: state.id, answer: entered }, now);
  assert.ok(saved);
  return saved;
}

async function windowMarkup(view) {
  const root = Object.assign(new EventTarget(), { isConnected: true, setAttribute() {}, querySelector() { return null; } });
  const close = mountWishes(root, { topicId: wishesTopic, profileId: 'synthetic', sessionContext: () => 'session', escape,
    request: async () => ({ ...view, profileId: 'synthetic', attemptContext: 'attempt', revision: 1 }) });
  try {
    await setImmediate();
    return root.innerHTML;
  } finally { close(); }
}

test('Принятый письменный вариант сохраняется точно, а вопрос и утверждение получают конкретный разбор', () => {
  const [statement, interrogative] = items;
  const entered = '　今日は 休みです。\n';
  const correct = answer(at(statement.id, [interrogative.id]), entered);
  const feedback = wishesView(bank, JSON.parse(JSON.stringify(correct)), now).feedback;
  assert.equal(feedback.status, 'correct');
  assert.equal(feedback.entered, entered);
  assert.equal(feedback.writingNote, undefined);
  assert.equal(correct.run[0].entered, undefined);
  assert.ok(!JSON.stringify(advanceWishes(bank, correct, { action: 'next' }, now)).includes(JSON.stringify(entered)));

  const questionMark = wishesView(bank, answer(at(statement.id), '今日は休みです？'), now).feedback;
  assert.equal(questionMark.status, 'review');
  assert.match(questionMark.writingNote, /Уберите вопросительный знак/u);
  const missingMark = wishesView(bank, answer(at(interrogative.id), '今日、ひま'), now).feedback;
  assert.equal(missingMark.status, 'review');
  assert.match(missingMark.writingNote, /Добавьте вопросительный знак/u);
  const legacy = { ...correct, feedback: { status: 'correct' } };
  assert.equal(wishesView(bank, legacy, now).feedback.entered, undefined);
});

test('Разбор в новом окне экранирует собственный ввод, а незакрытая форма его не выдаёт', async () => {
  const [ordinary, , final, next] = items;
  const review = wishesView(bank, answer(at(ordinary.id), untrusted), now);
  const training = await windowMarkup(review);
  assert.ok(training.includes(escape(untrusted)));
  assert.doesNotMatch(training, /<img\b/u);
  assert.match(training, /Вы ввели.*assessment-entered/us);
  assert.match(training, /Образец ответа/u);

  const saved = answer(at(final.id, [next.id]), untrusted);
  const ongoing = wishesView(bank, saved, now);
  assert.equal(ongoing.step, 'question');
  assert.ok(!JSON.stringify(ongoing).includes('onerror'));
  assert.equal(ongoing.corrections, undefined);
  assert.equal(ongoing.feedback, undefined);
  assert.equal(ongoing.help, undefined);
  assert.equal(ongoing.question.answers, undefined);
  const checked = answer(saved, question);
  const completed = wishesView(bank, JSON.parse(JSON.stringify(checked)), now);
  assert.equal(completed.step, 'summary');
  assert.equal(completed.corrections[0].entered, untrusted);
  assert.equal(completed.corrections.length, 1);
  assert.ok(!JSON.stringify(checked.runs).includes('onerror'));
  const reviewMarkup = await windowMarkup(completed);
  assert.match(reviewMarkup, /Письменные ответы по трём целям урока<\/dt><dd>Пока не подтверждены/u);
  const mastery = await windowMarkup({ ...completed, stats: { ...completed.stats, mastered: true, finalPassed: true } });
  assert.match(mastery, /Подтверждены в итоговой и отложенной проверках/u);
  assert.match(mastery, /Аудирование проверяется отдельно/u);
  assert.ok(reviewMarkup.includes(escape(untrusted)));
  assert.doesNotMatch(reviewMarkup, /<img\b/u);
  const resumed = advanceWishes(bank, checked, { action: 'more' }, now);
  assert.ok(resumed);
  assert.ok(!JSON.stringify(resumed).includes('onerror'));
});

test('Письменная проверка размечает отдельную японскую цитату и сохраняет порядок текста', async () => {
  const [, , final] = items;
  const base = wishesView(bank, at(final.id), now);
  const key = 'Проверочный ключ';
  const instruction = 'Назовите исполнителя <button>в простой форме</button>.';
  const original = '主任はフミさんに竹の札を外させます。';
  const longOriginal = '先に校長が注意書きをお読みになりました。\n'
    + 'そのあと、案内役が廊下で地図をお広げになりました。'.repeat(4) + '<img src=x onerror="alert(1)">';
  for (const [section, source, prompt] of [
    ['final', `«${original}»`, `«${original}»\n\n${instruction}`],
    ['delayed', `「${longOriginal}」`, `${instruction}\r\n「${longOriginal}」`],
  ]) {
    const markup = await windowMarkup({
      ...base, actions: ['answer', 'skip', 'help'],
      question: { ...base.question, section, prompt, expected: key, answers: [key] },
      help: { text: key, example: key }, feedback: { status: 'incorrect', expected: key },
    });
    const rendered = markup.match(/<p id="wishes-prompt" tabindex="-1">([\s\S]*?)<\/p>/u)?.[1];
    assert.ok(rendered);
    const tag = '<span class="prompt-ja wishes-ja" lang="ja">';
    assert.ok(rendered.includes(tag + escape(source) + '</span>'));
    assert.equal((rendered.match(/<br>/gu) ?? []).length, (prompt.replace(source, '').match(/\n/gu) ?? []).length);
    assert.equal(rendered.replace(tag, '').replace('</span>', '').replaceAll('<br>', ''), escape(prompt));
    assert.match(markup, /<form data-wishes-answer aria-describedby="wishes-prompt">/u);
    assert.doesNotMatch(markup, /<img\b|<audio\b|data-lesson-audio|data-lesson-reading-trigger|data-wishes-action="help"/u);
    assert.ok(!markup.includes(key));
  }
});

test('Разметка цитаты не меняет привычные условия и повторяется в разборе ответа', async () => {
  const [ordinary, , final] = items;
  const source = '「先生が説明されました。」';
  const prompt = `Назовите действие.\n${source}`;
  const practice = wishesView(bank, at(ordinary.id), now);
  const finalView = wishesView(bank, at(final.id), now);
  const tag = '<span class="prompt-ja wishes-ja" lang="ja">';
  const exercise = await windowMarkup({ ...practice, question: { ...practice.question, prompt } });
  assert.ok(exercise.includes('tabindex="-1">' + escape(prompt) + '</p>'));
  assert.ok(!exercise.includes(tag));
  const inline = `Назовите действие в реплике ${source}`;
  const uncheckedQuote = await windowMarkup({ ...finalView, question: { ...finalView.question, prompt: inline } });
  assert.ok(uncheckedQuote.includes('tabindex="-1">' + escape(inline) + '</p>'));
  assert.ok(!uncheckedQuote.includes(tag));

  const summary = wishesView(bank, answer(at(final.id), '違います'), now);
  const reviewed = await windowMarkup({ ...summary, corrections: [{ ...summary.corrections[0], prompt }] });
  assert.ok(reviewed.includes(tag + source + '</span>'));
  assert.match(reviewed, /Образец ответа/u);
});
