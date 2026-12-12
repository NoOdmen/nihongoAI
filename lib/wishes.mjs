import { createHash } from 'node:crypto';
import { grade } from './course.mjs';

export const wishesVersion = 'wishes-v1';
export const wishesTopic = 'n5-wishes-and-purpose';
const themes = ['thing', 'action', 'purpose'];
const sections = ['intro', 'grammar', 'vocabulary', 'translation', 'composition', 'reading', 'listening', 'speaking'];
const title = 'Желания и цель движения';
const wait = 72 * 60 * 60 * 1000;
export { explanations as wishesExplanations, initial as initialWishes };
const explanations = {
  thing: {
    text: 'Что хотелось бы иметь? Назови саму вещь с が и добавь ほしいです. Для отрицания замени い на くないです. С вопросом о желании собеседника добавь か.',
    example: '小さい机がほしいです。', translation: 'Мне хочется небольшой стол.',
  },
  action: {
    text: 'Что хочется сделать? Возьми глагол без ます и добавь たいです. Отрицание заканчивается на たくないです. Вопрос заверши частицей か.',
    example: '今日は早く帰りたいです。', translation: 'Сегодня я хочу вернуться домой пораньше.',
  },
  purpose: {
    text: 'Зачем человек куда-то направляется? Перед に ставят основу глагола без ます или название занятия. Место назначения отмечают へ или に. В конце выбери 行く, 来る или 帰る.',
    example: '図書館へ地図を見に行きます。', translation: 'Иду в библиотеку посмотреть карту.',
  },
};
const checked = item => ['final', 'delayed'].includes(item.section);
const practice = bank => [...bank.values()].filter(item => !checked(item));
const unused = (state, items) => items.filter(item => !state.seen.includes(item.id));
const freshPractice = (bank, state) => unused(state, practice(bank));

function initial() {
  return { step: 'intro', seen: [], queue: [], answered: 0, correct: 0, independent: 0, passed: false,
    mastered: false, finalPassed: false, runs: [], weak: [], practiced: [], round: 0, assisted: false };
}

// The two forms of each check have separate IDs, balanced across all three goals.
// A second form is offered only after new practice. Issued items never return to the pool.
function form(bank, state, section) {
  const size = section === 'final' ? 3 : 2;
  const pool = unused(state, [...bank.values()].filter(item => item.section === section));
  const rows = themes.map(focus => {
    const group = pool.filter(item => item.focus === focus);
    const input = group.find(item => item.kind === 'input');
    const rest = group.filter(item => item !== input)
      .sort((a, b) => Number(a.kind === 'input') - Number(b.kind === 'input'));
    if (!input || rest.length < size - 1) return [];
    return [input, ...rest.slice(0, size - 1)];
  });
  if (rows.some(row => !row.length)) return [];
  return Array.from({ length: size }, (_, i) => rows.map((row, j) => row[(i + j) % size].id)).flat();
}

function lesson(bank) {
  const pool = practice(bank);
  const ids = [];
  for (const section of sections) {
    for (const focus of themes) {
      const item = pool.find(candidate => candidate.section === section && candidate.focus === focus);
      if (item) ids.push(item.id);
    }
  }
  return ids;
}

function extra(bank, state) {
  const items = freshPractice(bank, state);
  const weak = state.weak;
  const ids = [];
  const take = predicate => {
    const item = items.find(row => !ids.includes(row.id) && predicate(row));
    if (item && ids.length < 6) ids.push(item.id);
  };
  for (const { focus, skillId } of weak) {
    take(row => row.focus === focus && row.skillId === skillId);
    take(row => row.focus === focus && row.kind === 'input');
  }
  for (const focus of themes) take(row => row.focus === focus);
  for (const section of sections.slice(1)) take(row => row.section === section);
  for (const item of items) take(row => row === item);
  return ids;
}

function actions(bank, state, now) {
  if (state.step === 'intro') return ['start'];
  if (state.step === 'feedback') return ['next'];
  if (state.step === 'question') {
    const item = bank.get(state.id);
    const options = [item.kind === 'speak' ? 'reveal' : 'answer'];
    if (!checked(item)) {
      if (!state.assisted) options.push('help');
      if (state.mode === 'start' && !state.fast && !state.assisted && !state.remedy) options.push('easy');
    }
    return [...options, 'skip'];
  }
  const available = [];
  if (state.passed && !state.mastered && !state.needsPractice) {
    if (!state.finalPassed && form(bank, state, 'final').length) available.push('test');
    if (state.finalPassed && Date.parse(state.dueAt) <= now.getTime() && form(bank, state, 'delayed').length) {
      available.push('delayed');
    }
  }
  if (freshPractice(bank, state).length) available.push('more');
  if (state.seen.some(id => !checked(bank.get(id)))) available.push('review');
  return available;
}

function issue(bank, state) {
  state.assisted = false;
  delete state.feedback;
  delete state.id;
  const id = state.queue.shift();
  if (id) {
    state.id = id;
    state.step = 'question';
    if (!state.seen.includes(id)) state.seen.push(id);
    return state;
  }
  state.step = 'summary';
  state.passed = themes.every(focus => state.practiced.includes(focus));
  // Rehearsal can reopen a fresh test, but never counts as independent evidence.
  if (['more', 'review'].includes(state.mode) && state.roundCorrect > 0) state.needsPractice = false;
  if (['test', 'delayed'].includes(state.mode)) {
    const passed = state.run.filter(row => row.correct).length >= Math.ceil(state.run.length * 0.8) &&
      themes.every(focus => state.run.some(row => {
        const item = bank.get(row.id);
        return item.focus === focus && item.kind === 'input' && row.correct;
      }));
    state.runs.push({ mode: state.mode, items: state.run, passed });
    state.needsPractice = !passed;
    if (state.mode === 'test' && passed) {
      state.finalPassed = true;
      state.dueAt = new Date(Date.parse(state.lastAt) + wait).toISOString();
    } else if (state.mode === 'delayed') {
      state.mastered = passed;
      if (!passed) state.dueAt = new Date(Date.parse(state.lastAt) + wait).toISOString();
    }
  }
  return state;
}

function begin(bank, state, action) {
  state.mode = action;
  state.round++;
  state.roundCorrect = 0;
  state.run = [];
  state.repairs = 0;
  state.remedy = null;
  switch (action) {
    case 'start': state.queue = lesson(bank); break;
    case 'test': state.queue = form(bank, state, 'final'); break;
    case 'delayed': state.queue = form(bank, state, 'delayed'); break;
    case 'more': state.queue = extra(bank, state); break;
    case 'review': {
      const rows = state.seen.filter(id => !checked(bank.get(id)));
      const index = (state.reviewIndex ?? 0) % rows.length;
      state.queue = [...rows.slice(index), ...rows.slice(0, index)].slice(0, 6);
      state.reviewIndex = index + state.queue.length;
      break;
    }
  }
  state.roundSize = state.queue.length;
  return issue(bank, state);
}

function reinforce(bank, state, item) {
  const { focus, skillId } = item;
  state.weak = [{ focus, skillId }, ...state.weak.filter(row => row.focus !== focus || row.skillId !== skillId)];
  if (checked(item) || state.mode === 'review' || state.repairs >= 3 || state.remedy) return;
  const candidates = freshPractice(bank, state).filter(row => row.focus === focus && !state.queue.includes(row.id));
  const first = candidates.find(row => row.skillId === skillId) ?? candidates.find(row => row.kind === 'choice');
  const second = candidates.find(row => row !== first && row.kind === 'input');
  const repair = [first, second].filter(Boolean).map(row => row.id);
  if (!repair.length) return;
  state.repairs++;
  state.remedy = repair;
  state.queue.unshift(...repair);
  state.roundSize += repair.length;
}

function evaluate(item, input) {
  if (input.action === 'skip') return 'skipped';
  if (input.action === 'reveal') return 'self';
  if (input.questionId !== item.id) return null;
  const ok = grade(item, input.answer);
  if (ok === null) return null;
  if (ok) return 'correct';
  if (item.kind === 'choice') return 'incorrect';
  // A free answer outside the reviewed set may still be natural Japanese.
  const normalize = value => value.normalize('NFKC').trim().replace(/[。?!.]+$/u, '').replace(/\s+/gu, '');
  if (/^今晩/u.test(normalize(input.answer)) && item.id === 'wishes-delayed-06') return 'review';
  return item.answers.some(answer => normalize(answer) === normalize(input.answer)) ? 'correct' : 'review';
}

export function advanceWishes(bank, previous, input, now) {
  const state = previous ? structuredClone(previous) : initial();
  const { action } = input;
  if (!actions(bank, state, now).includes(action)) return null;
  if (state.step === 'intro' || state.step === 'summary') return begin(bank, state, action);
  if (action === 'next') return issue(bank, state);
  if (action === 'help') {
    state.assisted = true;
    return state;
  }
  if (action === 'easy') {
    // Keep an application in every remaining skill. Never grant a result for a bypassed item.
    state.fast = true;
    const kept = new Set();
    state.queue = state.queue.filter(id => {
      const { section, focus } = bank.get(id);
      if (['intro', 'grammar', 'vocabulary'].includes(section) || kept.has(section) ||
          focus !== themes[(kept.size + 1) % themes.length]) return false;
      kept.add(section);
      return true;
    });
    state.roundSize = state.run.length + 1 + state.queue.length;
    return state;
  }
  const item = bank.get(state.id);
  const status = evaluate(item, input);
  if (!status) return null;
  const scored = status === 'correct' || status === 'incorrect';
  const independent = !state.assisted && scored && state.mode !== 'review';
  const correct = independent && status === 'correct';
  state.lastAt = now.toISOString();
  if (!['skipped', 'self'].includes(status)) state.answered++;
  if (independent) state.independent++;
  if (status === 'correct' && !state.assisted) {
    state.roundCorrect++;
    if (!checked(item) && !state.practiced.includes(item.focus)) state.practiced.push(item.focus);
  }
  if (correct) {
    state.correct++;
    state.weak = state.weak.filter(row => row.focus !== item.focus || row.skillId !== item.skillId);
  }
  state.run.push({ id: item.id, correct, status, assisted: state.assisted });
  if (state.assisted || status === 'incorrect' || status === 'review') reinforce(bank, state, item);
  if (state.remedy?.at(-1) === item.id) state.remedy = null;
  if (checked(item)) return issue(bank, state);
  state.feedback = { status };
  state.step = 'feedback';
  return state;
}

function publicQuestion(item) {
  const { id, section, skillId, kind, prompt, ja, options, audio } = item;
  const question = { id, section, skillId, kind, prompt, ja };
  if (options) {
    // Stable ordering on resume, without always showing the author's first option first.
    const rank = text => createHash('sha256').update(id + '\0' + text).digest('hex');
    question.options = [...options].sort((a, b) => rank(a).localeCompare(rank(b)));
  }
  if (audio) question.audio = { url: '/audio/' + audio.file, label: audio.label };
  return question;
}

function describe(state, allowed) {
  if (state.step === 'intro') return 'Различайте желание получить вещь, желание что-то сделать и цель поездки. Начните с примеров. Можно ускориться или разобрать трудную форму.';
  if (state.step === 'summary') {
    if (state.mastered) return 'Вы самостоятельно применили все три конструкции сразу и спустя 72 часа. Понимание на слух и речь проверяются отдельно.';
    if (!state.passed) return 'Для завершения практики попробуйте каждую из трёх конструкций без подсказки.';
    if (state.needsPractice) return 'Для подтверждения пока не хватает верных ответов. Разберите трудные примеры и потренируйтесь ещё.';
    if (allowed.includes('delayed')) return 'Пора проверить, как запомнились конструкции. Задания новые, без подсказок.';
    if (allowed.includes('test')) return 'Практика пройдена. Проверьте себя на новых ситуациях без подсказок или возьмите ещё несколько заданий.';
    if (state.finalPassed && !state.runs.some(run => run.mode === 'delayed')) return 'Итоговая проверка пройдена. Через 72 часа вернитесь к новым ситуациям без подсказок.';
    if (state.finalPassed && state.runs.filter(run => run.mode === 'delayed').length < 2) return 'До новой отложенной проверки можно потренироваться ещё.';
    return 'Свежие задания проверки закончились. Результат сохранён. Можно повторять тренировочные примеры.';
  }
  const heading = state.mode === 'test' ? 'Итоговая проверка' : state.mode === 'delayed' ? 'Отложенная проверка' :
    state.mode === 'review' ? 'Повторение знакомых ситуаций' : state.remedy ? 'Разбор трудной формы' :
    state.fast ? 'Ускоренная практика' : 'Практика';
  const position = state.run.length + Number(state.step === 'question');
  return heading + ' · ' + position + ' из ' + state.roundSize;
}

export function wishesView(bank, saved, now = new Date()) {
  const state = saved ?? initial();
  const allowed = actions(bank, state, now);
  const { step, answered, correct, independent, passed, mastered, dueAt } = state;
  const view = { version: wishesVersion, step, title, description: describe(state, allowed), actions: allowed,
    stats: { unique: state.seen.length, total: bank.size, answered, correct, independent, passed,
      finalPassed: state.finalPassed, mastered } };
  if (dueAt && !mastered) view.dueAt = dueAt;
  if (['test', 'delayed'].includes(state.mode)) {
    if (step === 'summary') {
      view.corrections = state.run.filter(row => !row.correct && row.status !== 'skipped').map(row => {
        const { prompt, ja, answers, explanation } = bank.get(row.id);
        return { prompt, ja, status: row.status, expected: answers[0], explanation };
      });
    } else {
      // Score deltas can reveal the key as surely as per-question feedback.
      view.stats.correct -= state.roundCorrect;
      view.stats.independent -= state.run.filter(row => ['correct', 'incorrect'].includes(row.status)).length;
    }
  }
  if (state.id) {
    const item = bank.get(state.id);
    view.question = publicQuestion(item);
    const status = state.feedback?.status;
    if (state.assisted || status === 'incorrect' || status === 'review') view.help = explanations[item.focus];
    if (step === 'feedback') {
      view.feedback = status === 'skipped' ? { status, explanation: 'Пропуск сохранён без зачёта.' } :
        { status, expected: item.answers[0], explanation: item.explanation,
          ...(item.transcript ? { transcript: item.transcript } : {}) };
    }
    if (state.assisted) view.notice = 'С подсказкой это тренировка. Дальше будет самостоятельный пример.';
    else if (item.kind === 'speak') view.notice = 'Скажите фразу вслух и сравните с образцом. Микрофон не нужен. Самопроверка без зачёта.';
    else if (checked(item)) view.notice = 'Для подтверждения нужны 80% верных ответов и самостоятельная фраза по каждой из трёх конструкций.';
    else if (state.mode === 'review') view.notice = 'Знакомая ситуация не даёт нового зачёта.';
  }
  return view;
}
