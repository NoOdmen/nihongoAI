import { createHash } from 'node:crypto';
import { grade } from './course.mjs';
import { practiceTopicById, practiceTopicByPage, practiceTopics } from '../public/practice-topics.js';

export const { version: wishesVersion, topicId: wishesTopic } = practiceTopicByPage('wishes');
export const { version: requestsVersion, topicId: requestsTopic } = practiceTopicByPage('requests');
const sections = ['intro', 'grammar', 'vocabulary', 'translation', 'composition', 'reading', 'listening', 'speaking'];
const wait = 72 * 60 * 60 * 1000;
export const wishesExplanations = {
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
export const requestsExplanations = {
  request: {
    text: 'Действие выполняет собеседник. Возьми форму на て или で и добавь ください. Например, 渡します превращается в 渡して. Особый случай: 行きます превращается в 行って.',
    example: 'この地図を先生に渡してください。', translation: 'Передайте, пожалуйста, эту карту преподавателю.',
  },
  offer: {
    text: 'Чтобы предложить сделать что-то самому, убери ます и добавь ましょうか. Например, 切ります превращается в 切りましょうか.',
    example: 'このひもを短く切りましょうか。', translation: 'Мне укоротить этот шнурок?',
  },
  ongoing: {
    text: 'Чтобы сообщить о действии прямо сейчас, возьми форму на て или で и добавь います. Например, 焼きます превращается в 焼いています.',
    example: '今、祖母は台所でパンを焼いています。', translation: 'Сейчас моя бабушка печёт хлеб на кухне.',
  },
};
const checked = item => ['final', 'delayed'].includes(item.section);
const practice = bank => [...bank.values()].filter(item => !checked(item));
const unused = (state, items) => items.filter(item => !state.seen.includes(item.id));
const freshPractice = (bank, state) => unused(state, practice(bank));

// The first released lesson stores unversioned snapshots in its existing scope.
const stateVersionFor = topic => topic.topicId === wishesTopic ? undefined : topic.version;

export function createPracticeEngine(topicId, explanations) {
  const topic = practiceTopicById(topicId);
  if (!topic) throw new Error('Неизвестная тема углублённой практики ' + topicId);
  return {
    initial: () => initial(stateVersionFor(topic)),
    advance: (bank, previous, input, now) => advance(bank, previous, input, now, topic),
    view: (bank, saved, now = new Date()) => viewPractice(bank, saved, now, topic, explanations),
  };
}

export const { initial: initialWishes, advance: advanceWishes, view: wishesView } = createPracticeEngine(wishesTopic, wishesExplanations);
export const { initial: initialRequests, advance: advanceRequests, view: requestsView } = createPracticeEngine(requestsTopic, requestsExplanations);

function initial(lessonVersion) {
  return { step: 'intro', seen: [], queue: [], answered: 0, correct: 0, independent: 0, passed: false,
    mastered: false, finalPassed: false, runs: [], weak: [], practiced: [], round: 0, assisted: false,
    ...(lessonVersion ? { lessonVersion } : {}) };
}

const preparationFields = ['preparation', 'preparationOrigin', 'preparationArchive'];

function stateFor(bank, saved, topic) {
  if (!(bank instanceof Map) || !bank.size) return null;
  for (const [id, item] of bank) {
    if (typeof id !== 'string' || id !== item?.id || !id.startsWith(topic.page + '-' + item.section + '-') ||
        !topic.focuses.includes(item.focus)) return null;
  }
  const stateVersion = stateVersionFor(topic);
  if (saved == null) return initial(stateVersion);
  if (typeof saved !== 'object' || Array.isArray(saved)) return null;
  // Preparation can save a new topic before its in-depth practice starts.
  if (stateVersion && Object.keys(saved).every(key => preparationFields.includes(key))) {
    return { ...saved, ...initial(stateVersion) };
  }
  if (saved.lessonVersion !== stateVersion || !['intro', 'question', 'feedback', 'summary'].includes(saved.step)) return null;
  if (['question', 'feedback'].includes(saved.step) && !bank.has(saved.id)) return null;
  if (saved.id !== undefined && !bank.has(saved.id)) return null;
  const knownIds = ids => Array.isArray(ids) && ids.every(id => bank.has(id));
  const knownRows = rows => Array.isArray(rows) && rows.every(row => bank.has(row?.id));
  if (!knownIds(saved.seen) || !knownIds(saved.queue) || !knownIds(saved.remedy ?? []) ||
      !knownRows(saved.run ?? []) || !Array.isArray(saved.runs ?? []) ||
      !(saved.runs ?? []).every(run => knownRows(run?.items))) return null;
  return saved;
}

// The two forms of each check have separate IDs, balanced across all three goals.
// A second form is offered only after new practice. Issued items never return to the pool.
function form(bank, state, section, themes) {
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

const hasFreshForm = (bank, state, section, themes) => form(bank, state, section, themes).length > 0;

export function hasFreshFinal(bank, saved) {
  if (!saved) return false;
  const topic = practiceTopics.find(candidate => stateVersionFor(candidate) === saved.lessonVersion);
  if (!topic) return false;
  const state = stateFor(bank, saved, topic);
  return Boolean(state && hasFreshForm(bank, state, 'final', topic.focuses));
}

function lesson(bank, themes) {
  const pool = practice(bank);
  const ids = [];
  for (const section of sections) {
    for (const focus of themes) {
      const group = pool.filter(candidate => candidate.section === section && candidate.focus === focus);
      // Start with recognition, then recall the form, supply words and write full phrases.
      // Keep one Japanese-to-Russian translation alongside two translations into Japanese.
      const produce = ['grammar', 'vocabulary', 'composition'].includes(section) ||
        section === 'translation' && focus !== themes[0];
      const item = (produce && group.find(row => row.kind === 'input')) || group[0];
      if (item) ids.push(item.id);
    }
  }
  return ids;
}

function extra(bank, state, themes) {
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
  // Alternate comprehension and production when the learner asks for another set.
  for (const focus of themes) take(row => row.focus === focus && row.section === 'translation' &&
    row.kind === (focus === themes[0] ? 'input' : 'choice'));
  for (const focus of themes) take(row => row.focus === focus && row.kind === 'input');
  for (const focus of themes) take(row => row.focus === focus);
  for (const section of sections.slice(1)) take(row => row.section === section);
  for (const item of items) take(row => row === item);
  return ids;
}

function actions(bank, state, now, themes) {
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
    if (!state.finalPassed && hasFreshForm(bank, state, 'final', themes)) available.push('test');
    if (state.finalPassed && Date.parse(state.dueAt) <= now.getTime() && hasFreshForm(bank, state, 'delayed', themes)) {
      available.push('delayed');
    }
  }
  if (freshPractice(bank, state).length) available.push('more');
  if (state.seen.some(id => !checked(bank.get(id)))) available.push('review');
  return available;
}

function issue(bank, state, themes) {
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
    // Keep the entered text only in the current review, not in the archived result.
    state.runs.push({ mode: state.mode, items: state.run.map(({ entered, ...result }) => result), passed });
    state.needsPractice = !passed;
    if (state.mode === 'test' && passed) {
      state.finalPassed = true;
      state.dueAt = new Date(Date.parse(state.lastAt) + wait).toISOString();
    } else if (state.mode === 'delayed') {
      state.mastered = passed;
      if (!passed && hasFreshForm(bank, state, 'delayed', themes)) {
        state.dueAt = new Date(Date.parse(state.lastAt) + wait).toISOString();
      } else if (!passed) delete state.dueAt;
    }
  }
  return state;
}

function begin(bank, state, action, themes) {
  state.mode = action;
  state.round++;
  state.roundCorrect = 0;
  state.run = [];
  state.repairs = 0;
  state.remedy = null;
  switch (action) {
    case 'start': state.queue = lesson(bank, themes); break;
    case 'test': state.queue = form(bank, state, 'final', themes); break;
    case 'delayed': state.queue = form(bank, state, 'delayed', themes); break;
    case 'more': state.queue = extra(bank, state, themes); break;
    case 'review': {
      const rows = state.seen.filter(id => !checked(bank.get(id)));
      const index = (state.reviewIndex ?? 0) % rows.length;
      state.queue = [...rows.slice(index), ...rows.slice(0, index)].slice(0, 6);
      state.reviewIndex = index + state.queue.length;
      break;
    }
  }
  state.roundSize = state.queue.length;
  return issue(bank, state, themes);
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

function writtenAnswer(value) {
  const text = value.normalize('NFKC').replace(/\s+/gu, '');
  const body = text.replace(/[。?!.]+$/u, '');
  // A question without か relies on its punctuation to carry the meaning.
  return text.slice(body.length).includes('?') && !body.endsWith('か') ? body + '?' : body;
}

function enteredDetails(item, entered, status) {
  if (item.kind !== 'input' || typeof entered !== 'string' || entered.length > 240 || !entered.isWellFormed() ||
      !entered.trim() || !['correct', 'incorrect', 'review'].includes(status)) return {};
  if (status !== 'review') return { entered };

  const response = writtenAnswer(entered);
  const accepted = item.answers.map(writtenAnswer);
  if (!response.endsWith('?') && accepted.includes(response + '?')) {
    return { entered, writingNote: 'Это вопрос. Добавьте вопросительный знак в конце фразы.' };
  }
  if (response.endsWith('?') && accepted.includes(response.slice(0, -1))) {
    return { entered, writingNote: 'Здесь нужно утверждение. Уберите вопросительный знак в конце фразы.' };
  }
  return { entered };
}

function evaluate(item, input) {
  if (input.action === 'skip') return 'skipped';
  if (input.action === 'reveal') return 'self';
  const { questionId, answer } = input;
  if (questionId !== item.id || typeof answer !== 'string' || answer.length > 240 || !answer.isWellFormed() || !answer.trim()) return null;
  if (item.kind === 'choice') {
    const ok = grade(item, answer);
    return ok === null ? null : ok ? 'correct' : 'incorrect';
  }
  // Evaluate written answers with their question boundary, even for an otherwise exact match.
  const response = writtenAnswer(answer);
  if (/^今晩/u.test(response) && item.id === 'wishes-delayed-06') return 'review';
  return item.answers.some(accepted => writtenAnswer(accepted) === response) ? 'correct' : 'review';
}

function advance(bank, previous, input, now, topic) {
  const current = stateFor(bank, previous, topic);
  if (!current) return null;
  const state = structuredClone(current);
  const { action } = input;
  const { focuses: themes } = topic;
  if (!actions(bank, state, now, themes).includes(action)) return null;
  if (state.step === 'intro' || state.step === 'summary') return begin(bank, state, action, themes);
  if (action === 'next') return issue(bank, state, themes);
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
  const assessment = checked(item);
  const entered = item.kind === 'input' && input.action === 'answer' ? input.answer : undefined;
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
  state.run.push({ id: item.id, correct, status, assisted: state.assisted,
    ...(assessment && status === 'review' && entered !== undefined && { entered }) });
  if (state.assisted || status === 'incorrect' || status === 'review') reinforce(bank, state, item);
  if (state.remedy?.at(-1) === item.id) state.remedy = null;
  if (assessment) return issue(bank, state, themes);
  state.feedback = { status, ...(entered !== undefined && { entered }) };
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

function describe(state, allowed, intro, exhausted) {
  if (state.step === 'intro') return intro;
  if (state.step === 'summary') {
    if (state.mastered) return 'Вы справились с письменными заданиями по всем трём целям урока и повторили результат спустя 72 часа. Понимание на слух и речь проверяются отдельно.';
    if (!state.passed) return 'Для завершения практики выполните верно без подсказок хотя бы одно задание по каждой из трёх целей урока.';
    if (exhausted) {
      const continuation = allowed.includes('more') ? 'Можно взять новые задания для тренировки или повторить знакомые.' :
        'Можно повторить знакомые тренировочные примеры.';
      return 'Свежие задания проверки закончились. Результат сохранён. ' + continuation;
    }
    if (state.needsPractice) return 'Для подтверждения пока не хватает верных ответов. Разберите трудные примеры и потренируйтесь ещё.';
    if (allowed.includes('delayed')) return 'Пора проверить, что вы запомнили. Задания новые, без подсказок.';
    if (allowed.includes('test')) return 'Практика пройдена. Проверьте себя на новых ситуациях без подсказок или возьмите ещё несколько заданий.';
    if (state.finalPassed && !state.runs.some(run => run.mode === 'delayed')) return 'Итоговая проверка пройдена. Через 72 часа вернитесь к новым ситуациям без подсказок.';
    return 'До новой отложенной проверки можно потренироваться ещё.';
  }
  const heading = state.mode === 'test' ? 'Итоговая проверка' : state.mode === 'delayed' ? 'Отложенная проверка' :
    state.mode === 'review' ? 'Повторение знакомых ситуаций' : state.remedy ? 'Разбор трудного задания' :
    state.fast ? 'Ускоренная практика' : 'Практика';
  const position = state.run.length + Number(state.step === 'question');
  return heading + ' · ' + position + ' из ' + state.roundSize;
}

function viewPractice(bank, saved, now, topic, explanations) {
  const state = stateFor(bank, saved, topic);
  if (!state) return null;
  const { version, title, intro, focuses: themes } = topic;
  const allowed = actions(bank, state, now, themes);
  const { step, answered, correct, independent, passed, mastered, dueAt } = state;
  const exhausted = !mastered && !hasFreshForm(bank, state, state.finalPassed ? 'delayed' : 'final', themes);
  const view = { version, step, title, description: describe(state, allowed, intro, exhausted), actions: allowed,
    stats: { unique: state.seen.length, total: bank.size, answered, correct, independent, passed,
      finalPassed: state.finalPassed, mastered } };
  if (dueAt && !mastered && !exhausted) view.dueAt = dueAt;
  if (['test', 'delayed'].includes(state.mode)) {
    if (step === 'summary') {
      view.corrections = state.run.filter(row => !row.correct && row.status !== 'skipped').map(row => {
        const item = bank.get(row.id);
        const { prompt, ja, answers, explanation } = item;
        return { prompt, ja, status: row.status, expected: answers[0], explanation, ...enteredDetails(item, row.entered, row.status) };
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
    if (step === 'question' && item.kind === 'input') view.questionRound = state.round;
    const status = state.feedback?.status;
    const assessment = checked(item);
    if (!assessment && (state.assisted || status === 'incorrect' || status === 'review')) view.help = explanations[item.focus];
    if (!assessment && step === 'feedback') {
      view.feedback = status === 'skipped' ? { status, explanation: 'Пропуск сохранён без зачёта.' } :
        { status, expected: item.answers[0], explanation: item.explanation,
          ...enteredDetails(item, state.feedback?.entered, status),
          ...(item.transcript ? { transcript: item.transcript } : {}) };
    }
    if (!assessment && state.assisted) view.notice = 'С подсказкой это тренировка. Дальше будет самостоятельный пример.';
    else if (item.kind === 'speak') view.notice = 'Скажите фразу вслух и сравните с образцом. Микрофон не нужен. Самопроверка без зачёта.';
    else if (assessment) view.notice = 'Для зачёта нужно не меньше 80% верных ответов. По каждой из трёх целей урока дайте верный письменный ответ без подсказок.';
    else if (state.mode === 'review') view.notice = 'Знакомая ситуация не даёт нового зачёта.';
  }
  return view;
}
