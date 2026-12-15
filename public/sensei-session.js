import { practiceTopicByPage, practiceTopics } from './practice-topics.js';

const endpoint = 'sensei-session';
const availableDurations = [5, 10, 20, 30, 60, 90, 120];
const idPattern = /^[a-z0-9][a-z0-9-]*$/u;
const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const runPattern = /^(\d{13})-([a-f0-9-]{36})$/u;
const receiptRoot = 'nihongo:sensei:receipt:';
const receiptLifetime = 30 * 24 * 60 * 60 * 1000;
const receiptFallback = new Map();
const preparationLabels = {
  words: { start: 'Изучить слова', resume: 'Продолжить изучение слов' },
  kanji: { start: 'Изучить кандзи', resume: 'Продолжить изучение кандзи' },
};
const deepPracticeLabels = {
  start: 'Открыть углублённую практику', resume: 'Продолжить практику по теме', test: 'К итоговой проверке',
  more: 'Ещё задания по теме', review: 'Повторить знакомые ситуации',
};
const deepPracticeActions = {
  intro: ['start'], question: ['resume'], feedback: ['resume'], summary: ['test', 'more', 'review'],
};
const courseTextSkills = ['reading', 'writing'];
const count = value => Number.isSafeInteger(value) && value >= 0;
const hasText = value => typeof value === 'string' && Boolean(value.trim());

function validRun(id) {
  const match = id?.match(runPattern);
  return Boolean(match && uuidPattern.test(match[2]));
}

export function readSenseiBudget(params, key = 'minutes') {
  const rawDuration = params.get(key);
  const duration = availableDurations.find(value => String(value) === rawDuration) ?? null;
  const rawRemaining = params.get('remaining');
  const amount = /^(0|[1-9]\d*)$/u.test(rawRemaining ?? '') ? Number(rawRemaining) : null;
  const remaining = duration !== null && amount !== null && count(amount) && amount <= duration ? amount : null;
  const run = params.get('run');
  const view = { duration, remaining, reviewOnly: params.get('review') === '1', finished: params.get('finish') === '1' };
  if (!validRun(run) || duration === null) return view;
  const rawStart = params.get('start');
  const start = rawStart === null ? duration : Number(rawStart);
  if (!count(start) || start > duration || (rawStart !== null && rawStart !== String(start))) return view;
  const step = params.get('step');
  const cost = Number(params.get('cost'));
  const item = Number(params.get('item'));
  return { ...view, run, start,
    ...(uuidPattern.test(step ?? '') && Number.isInteger(cost) && cost > 0 && cost <= duration &&
      [0, 1, 2].includes(item) && item <= cost ? { step, cost, item } : {}) };
}

function writeRun(params, { run, start, duration, reviewOnly }) {
  if (reviewOnly) params.set('review', '1');
  if (!run) return;
  params.set('run', run);
  if (start !== duration) params.set('start', start);
}

export function senseiSessionHref(budget) {
  const { duration, remaining } = budget;
  const params = new URLSearchParams();
  if (duration !== null) params.set('minutes', duration);
  if (remaining !== null) params.set('remaining', remaining);
  writeRun(params, budget);
  if (budget.finished) params.set('finish', '1');
  const query = params.toString();
  return '#/sensei/session' + (query ? '?' + query : '');
}

// Return only to a known block or the matching practice page of the same lesson.
export function preparationOrigin(value, acceptsBlock, budget, practicePage) {
  if (typeof value !== 'string' || value.length > 550) return null;
  const [path, query] = value.split('?');
  if (practiceTopicByPage(practicePage) && path === '#/' + practicePage) {
    const params = new URLSearchParams(query);
    const source = { ...(budget ?? readSenseiBudget(params, 'session')), step: undefined };
    const mode = params.get('course');
    if (!params.has('origin') && ['final', 'final-text'].includes(mode)) return courseFinalHref(practicePage, mode, source);
    const courseHref = deepPracticeCourseOrigin(practicePage, params.get('origin'), acceptsBlock, source);
    return deepPracticeHref(practicePage, courseHref, source);
  }
  const block = /^#\/recovery-practice\/([a-z][a-z0-9-]+)$/u.exec(path)?.[1];
  if (!block || !acceptsBlock(block)) return null;
  const input = new URLSearchParams(query);
  const allowed = new URLSearchParams();
  if (input.get('from') === 'course') allowed.set('from', 'course');
  if (input.get('purpose') === 'n4-entry') allowed.set('purpose', 'n4-entry');
  if (input.get('view') === 'example') allowed.set('view', 'example');
  return withSenseiBudget(path + (allowed.size ? '?' + allowed : ''), budget ?? readSenseiBudget(input, 'session'));
}

export function deepPracticeCourseOrigin(page, value, acceptsBlock, budget) {
  const practice = practiceTopicByPage(page);
  if (!practice) return null;
  const origin = preparationOrigin(value, id =>
    courseTextSkills.some(skill => id === practice.blockPrefix + '-' + skill) && acceptsBlock(id), budget);
  if (!origin) return null;
  const params = new URLSearchParams(origin.split('?')[1]);
  return params.get('from') === 'course' && !params.has('purpose') && !params.has('view') ? origin : null;
}

function deepPracticeHref(page, courseHref, budget) {
  const href = '#/' + page + (courseHref ? '?' + new URLSearchParams({ origin: courseHref }) : '');
  return budget ? withSenseiBudget(href, { ...budget, step: undefined }) : href;
}

function courseFinalHref(page, mode, budget) {
  const href = '#/' + page + '?' + new URLSearchParams({ course: mode });
  return budget ? withSenseiBudget(href, budget) : href;
}

export function practiceFromCourseHref(page, source, budget) {
  const origin = deepPracticeCourseOrigin(page, source, () => true);
  if (!origin) return deepPracticeHref(page, null, budget);
  const [path, query] = origin.split('?');
  const assigned = readSenseiBudget(new URLSearchParams(query), 'session');
  const sameRun = budget?.run && assigned.run === budget.run && assigned.duration === budget.duration &&
    assigned.start === budget.start && assigned.remaining !== null && budget.remaining !== null;
  const balance = budget && { ...budget,
    remaining: sameRun ? Math.min(budget.remaining, assigned.remaining) : budget.remaining,
    step: sameRun ? assigned.step : undefined, cost: assigned.cost, item: assigned.item };
  const courseHref = path + '?from=course';
  return deepPracticeHref(page, balance ? withSenseiBudget(courseHref, balance) : courseHref, balance);
}

export function practiceResumeHref(page, saved, acceptsBlock, budget) {
  if (!practiceTopicByPage(page)) return null;
  const path = '#/' + page;
  const [savedPath, query] = typeof saved === 'string' && saved.length <= 550 ? saved.split('?') : [];
  const params = new URLSearchParams(savedPath === path ? query : undefined);
  const stored = readSenseiBudget(params, 'session');
  const portable = value => availableDurations.includes(value?.duration) && count(value.remaining) && value.remaining <= value.duration
    ? { ...value, step: undefined, cost: undefined, item: undefined } : undefined;
  const selected = portable(budget) ?? portable(stored);
  if (selected?.run && selected.run === stored.run && stored.remaining !== null) {
    selected.remaining = Math.min(selected.remaining, stored.remaining);
  }
  if (selected?.run) selected.remaining = Math.min(selected.remaining, selected.start);
  const mode = params.get('course');
  if (!params.has('origin') && ['final', 'final-text'].includes(mode)) return courseFinalHref(page, mode, selected);
  const origin = deepPracticeCourseOrigin(page, params.get('origin'), acceptsBlock, selected ?? { duration: null, remaining: null });
  return deepPracticeHref(page, origin, selected);
}

export function savedFinalBudget(page, href) {
  if (typeof href !== 'string' || !href.startsWith('#/' + page + '?course=') ||
      practiceResumeHref(page, href, () => false) !== href) return;
  const budget = readSenseiBudget(new URLSearchParams(href.split('?')[1]), 'session');
  if (budget.run && budget.remaining !== null) return budget;
}

export function coursePracticeLink(href, escape, style = 'outline') {
  return href ? `<a class="button ${style}" data-course-practice-continue href="${escape(href)}">Продолжить курс</a>` : '';
}

export function withSenseiBudget(href, budget) {
  const { duration, remaining, step, cost, item } = budget;
  if (duration === null || remaining === null) return href;
  const [path, query] = href.split('?');
  const params = new URLSearchParams(query);
  params.set('session', duration);
  params.set('remaining', remaining);
  writeRun(params, budget);
  if (step) {
    params.set('step', step);
    params.set('cost', cost);
    params.set('item', item);
  }
  return path + '?' + params;
}

function receiptKeys() {
  const keys = new Map(receiptFallback);
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(receiptRoot)) keys.set(key, localStorage.getItem(key));
    }
  } catch { /* Continue with the in-memory receipts if storage is unavailable. */ }
  return keys;
}

function receiptPrefix(profileId, run) {
  return receiptRoot + run + ':' + profileId + ':';
}

function senseiLedger(profileId, budget) {
  const prefix = receiptPrefix(profileId, budget.run);
  const receipts = receiptKeys();
  const steps = new Map();
  let limit = budget.remaining ?? budget.start;
  for (const [key, receipt] of receipts) {
    if (!key.startsWith(prefix)) continue;
    const [step] = key.slice(prefix.length).split(':');
    const [cost, amount, after] = (receipt ?? '').split(':').map(Number);
    if (!uuidPattern.test(step) || !Number.isInteger(cost) || cost < 1 || cost > budget.start ||
        !Number.isInteger(amount) || amount < 1 || amount > cost) continue;
    if (count(after)) limit = Math.min(limit, after);
    steps.set(step, Math.min(cost, (steps.get(step) ?? 0) + amount));
  }
  const spent = [...steps.values()].reduce((sum, amount) => sum + amount, 0);
  // Legacy receipts contain only cost and amount. New receipts also cap the
  // balance at the confirmed value, which can include work from another device.
  const remaining = Math.min(limit, Math.max(0, budget.start - spent));
  return { prefix, receipts, steps, remaining };
}

export function senseiBalance(profileId, budget) {
  return budget.run ? { ...budget, remaining: senseiLedger(profileId, budget).remaining } : budget;
}

function pendingWork(profileId, budget, exerciseId) {
  if (!budget?.run || !budget.step || (budget.item && !hasText(exerciseId))) return;
  const { prefix, receipts, steps, remaining } = senseiLedger(profileId, budget);
  const key = prefix + budget.step + ':' + (budget.item ? exerciseId : 'lesson');
  const amount = budget.item || budget.cost;
  const available = Math.max(0, budget.cost - (steps.get(budget.step) ?? 0));
  const debit = receipts.has(key) ? 0 : Math.min(available, amount);
  return { key, debit, receipt: budget.cost + ':' + amount,
    remaining: Math.max(0, remaining - debit) };
}

// Include the post-answer balance in the same request as the answer. The
// browser commits its own receipt only after the server acknowledges it.
export function projectedSenseiBalance(profileId, budget, exerciseId) {
  const work = pendingWork(profileId, budget, exerciseId);
  return work ? { ...budget, remaining: work.remaining } : budget;
}

function newSenseiRun(plan) {
  const now = Date.now();
  for (const key of receiptKeys().keys()) {
    const run = key.slice(receiptRoot.length).split(':')[0];
    if (!validRun(run) || now - Number(run.slice(0, 13)) < receiptLifetime) continue;
    receiptFallback.delete(key);
    try { localStorage.removeItem(key); } catch { /* An unavailable store does not block a new session. */ }
  }
  return { duration: plan.duration, remaining: plan.minutes, start: plan.minutes, run: now + '-' + crypto.randomUUID() };
}

export function recordSenseiWork(profileId, budget, exerciseId, confirmedRemaining) {
  const work = pendingWork(profileId, budget, exerciseId);
  if (!work?.debit) return;
  const { key } = work;
  // A late acknowledgement may already be included in a newer balance from
  // another tab. Never subtract it a second time from that newer balance.
  const after = count(confirmedRemaining) && confirmedRemaining <= budget.start
    ? confirmedRemaining : work.remaining;
  const receipt = work.receipt + ':' + after;
  try { localStorage.setItem(key, receipt); }
  catch { receiptFallback.set(key, receipt); }
}

export function studyStep(step, course, budget) {
  const { kind, limit, lessonId, exerciseId, skillId, blockId, topicId, level, action, purpose, preparation, practice } = step;
  const link = (href, label) => ({ href: budget ? withSenseiBudget(href, budget) : href, label });
  const limited = Number.isSafeInteger(limit) && limit > 0;
  const batches = {
    diagnostic: ['#/diagnostic', 'limit', 'Пройти диагностику'],
    foundations: ['#/foundations', 'limit', 'Кана и первые фразы'],
    errors: ['#/review', 'errors', 'Повторить ошибки'],
    cards: ['#/review', 'cards', 'Повторить карточки'],
    'new-cards': ['#/review', 'new', 'Изучить новые карточки'],
    transfers: ['#/transfers', 'limit', 'Пройти отложенные проверки'],
  };
  if (Object.hasOwn(batches, kind)) {
    if (!limited && kind !== 'diagnostic') return null;
    const [path, key, label] = batches[kind];
    const params = new URLSearchParams();
    if (limited) params.set(key, limit);
    if (kind === 'cards' && step.dueOnly) params.set('due', '1');
    return link(path + (params.size ? '?' + params : ''), label);
  }
  if (kind === 'course-final' && action === 'course' && !step.selected) {
    const topic = practiceTopicByPage(practice?.page);
    if (!topic || topic.topicId !== topicId || topic.level !== level ||
        !Object.hasOwn(deepPracticeActions, practice.phase) || !deepPracticeActions[practice.phase].includes(practice.action) ||
        practice.testing && practice.action !== 'resume') return null;
    const mode = step.textOnly === true ? 'final-text' : 'final';
    const saved = !budget && practice.action === 'resume' && savedFinalBudget(topic.page, practice.returnHref);
    const href = courseFinalHref(topic.page, mode, budget ?? saved);
    const label = practice.testing ? 'Продолжить итоговую проверку' : deepPracticeLabels[practice.action];
    return { href, label, practicePage: topic.page, courseFinal: true };
  }
  if (kind === 'recovery-practice' && idPattern.test(blockId ?? '')) {
    const path = '#/recovery-practice/' + blockId;
    if (purpose === 'n4-entry' && level !== 'N4') {
      return link(path + '?from=course&purpose=n4-entry', 'Отработать навык N5');
    }
    const inCourse = action === 'course' || action === 'resume' || purpose === 'n4-entry';
    const origin = link(path + (inCourse ? '?from=course' : ''), purpose === 'n4-entry' ? 'Начать N4'
      : inCourse ? 'Продолжить курс' : action === 'variation' ? 'Дополнительное упражнение' : 'Открыть практику');
    const page = practice?.page;
    const topic = practiceTopicByPage(page);
    const validPhase = Object.hasOwn(deepPracticeActions, practice?.phase) && deepPracticeActions[practice.phase].includes(practice.action);
    if (action === 'course' && !step.selected && !purpose && !preparation && topic && topic.topicId === topicId &&
        level === topic.level && courseTextSkills.includes(skillId) && blockId === topic.blockPrefix + '-' + skillId && validPhase) {
      return { href: deepPracticeHref(page, origin.href, budget), label: deepPracticeLabels[practice.action],
        practicePage: page, courseHref: origin.href };
    }
    const phaseLabels = Object.hasOwn(preparationLabels, preparation?.phase) ? preparationLabels[preparation.phase] : null;
    if (action !== 'course' || skillId !== 'grammar' || !['N5', 'N4'].includes(level) ||
        !idPattern.test(topicId ?? '') || !phaseLabels || !Object.hasOwn(phaseLabels, preparation.action)) return origin;
    const label = phaseLabels[preparation.action];
    return { href: '#/lesson-preparation/' + topicId + '?' + new URLSearchParams({ origin: origin.href }),
      label, preparationTopicId: topicId };
  }
  if (kind === 'recovery-check' && idPattern.test(skillId ?? '')) {
    const scope = idPattern.test(topicId ?? '') && /^N[1-5]$/u.test(level ?? '')
      ? '?' + new URLSearchParams({ level, topic: topicId, ...(purpose === 'n4-entry' ? { purpose } : {}) }) : '';
    const label = action === 'resume' ? 'Продолжить проверку' :
      purpose === 'n4-entry' ? 'Пройти входную пробу' :
        action === 'recheck' ? 'Проверить тему' : 'Открыть проверку навыка';
    return link('#/recovery/' + skillId + scope, label);
  }
  if (kind === 'particle-practice') return link('#/particle-practice', 'Открыть практику に и で');
  const lesson = idPattern.test(lessonId ?? '') && course.lessons.find(item => item.id === lessonId);
  if (!lesson || (kind !== 'lesson' && kind !== 'exercise')) return null;
  const path = '#/lesson/' + lesson.id;
  if (kind === 'lesson') return step.resume
    ? link(path + '?resume=1', 'Продолжить урок')
    : link(path, 'Открыть урок');
  return idPattern.test(exerciseId ?? '') && lesson.exercises.some(item => item.id === exerciseId)
    ? link(path + '?exercise=' + exerciseId, 'Открыть упражнение') : null;
}

export function isStudyRouteNotice(ending) {
  return ending?.status === 'entry-check-exhausted' || ending?.status === 'course-gap';
}

export function studyEnding(ending, course) {
  if (ending?.status === 'course-gap') return {
    text: ending.reason, href: '#/coverage', label: 'Выбрать тему',
  };
  if (ending?.status === 'entry-check-exhausted' && /^N[1-5]$/u.test(ending.selectedLevel)) return {
    text: ending.reason, href: '#/coverage?level=' + ending.selectedLevel, label: 'Посмотреть другие темы',
  };
  if (ending?.status === 'entry-check-exhausted') return {
    text: ending.reason, href: '#/coverage?level=N4', label: 'Выбрать тему N4 самостоятельно',
  };
  if (ending?.status === 'practice') {
    const action = studyStep(ending.step, course);
    if (ending.step.action === 'variation') return { ...action,
      text: `Обязательные задания выполнены. Можно закрепить тему · ${ending.step.minutes} мин.` };
    return { ...action, text: `Обязательные задания выполнены. Можно изучить новые карточки · ${ending.step.minutes} мин.` };
  }
  if (ending?.status === 'time') return { text: 'В оставшееся время шагов нет.' };
  if (ending?.status === 'limit') return { text: 'Обязательные задания выполнены. Дневной лимит новых карточек исчерпан.',
    href: '#/progress', label: 'Посмотреть прогресс' };
  if (ending?.status === 'waiting') return { text: 'На сейчас обязательные повторения выполнены.',
    href: '#/progress', label: 'Посмотреть прогресс' };
  return { text: 'Доступные задания пройдены. Следующую тему можно выбрать в программе курса.',
    href: '#/coverage', label: 'Выбрать тему' };
}

export function nextStudyDate(value) {
  return value && Number.isFinite(Date.parse(value))
    ? new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : '';
}

function validatePlan(data, budget, course) {
  const { duration, minutes, steps, durations, nextLesson, nextRecovery, ending, nextAt, review, heavyQueue } = data ?? {};
  if (!availableDurations.includes(duration) || (budget.duration !== null && budget.duration !== duration) ||
      !count(minutes) || minutes > duration || (budget.remaining !== null && minutes !== budget.remaining) ||
      !Array.isArray(durations) || !durations.includes(duration) || !Array.isArray(steps) ||
      steps.some(step => !step || !hasText(step.title) || !hasText(step.reason) ||
        !count(step.minutes) || step.minutes < 1 || !studyStep(step, course)) ||
      steps.reduce((total, step) => total + step.minutes, 0) > minutes ||
      ![review?.errors, review?.cards, review?.transfers].every(count) ||
      ending?.status === 'practice' && (!ending.step || !(ending.step.kind === 'new-cards' ||
        ending.step.kind === 'recovery-practice' && ending.step.action === 'variation') ||
        !studyStep(ending.step, course) || !count(ending.step.minutes) || ending.step.minutes > minutes)) {
    throw new Error('Сервер вернул неполный план занятия.');
  }
  const nextTitle = course.lessons.find(lesson => lesson.id === nextLesson?.id)?.title;
  const suggested = nextRecovery && hasText(nextRecovery.title) ? studyStep(nextRecovery, course) : null;
  return { duration, minutes, steps, ending, nextAt, review, heavyQueue, nextTitle,
    ...((suggested?.preparationTopicId || suggested?.practicePage) && { nextRecovery }),
    preparations: data.preparations,
    ...Object.fromEntries(practiceTopics.map(({ page }) => [page, data[page]])),
    ...(data.optionalContrast?.kind === 'particle-practice' && {
      optionalContrast: { waiting: data.optionalContrast.waiting === true },
    }),
    durations: availableDurations.filter(value => durations.includes(value)) };
}

export function mountSenseiSession(root, { profileId, budget, request, escape, course, refreshProfile, preparationLinks, practicePanels }) {
  const lifetime = new AbortController();
  const current = () => !lifetime.signal.aborted && root.isConnected;
  let busy = false;
  let error = '';
  let changedProfile = false;
  let plan;

  function render(focus) {
    if (!profileId) root.innerHTML = '<p>Подключитесь к локальному серверу, чтобы собрать занятие Sensei.</p>';
    else if (busy) root.innerHTML = '<p role="status">Собираем занятие…</p>';
    else if (!plan) root.innerHTML = `<p role="alert" class="form-error" data-sensei-session-error tabindex="-1">${escape(error)}</p>
      <div class="actions"><button type="button" class="button outline" data-sensei-session-reload>Загрузить ещё раз</button></div>`;
    else {
      const { duration, minutes, steps, ending, nextAt, review, heavyQueue, durations, nextTitle, nextRecovery } = plan;
      const finish = senseiSessionHref({ ...budget, finished: true });
      const date = nextStudyDate(nextAt);
      if (budget.finished) {
        root.innerHTML = `<section class="plan-agenda" aria-labelledby="sensei-session-result">
          <h2 id="sensei-session-result" tabindex="-1">Итог занятия</h2>
          <p>Учтено ${duration - minutes} из ${duration} расчётных минут.</p>
          <p>К следующему занятию осталось ${review.cards} карточек, ${review.errors} ошибок и ${review.transfers} отложенных проверок.</p>
          ${date ? `<p>Ближайший новый срок повторения — ${escape(date)}.</p>` : ''}
          <div class="actions"><a class="button primary" href="#/today">Открыть дневной план</a>
            <a class="button outline" href="${escape(senseiSessionHref({ ...budget, finished: false }))}">Продолжить занятие</a></div>
        </section>`;
        root.querySelector('#sensei-session-result').focus();
        return;
      }
      const endingView = studyEnding(ending, course);
      const first = steps[0] ?? ending?.step;
      const item = first?.limit ? first.minutes / first.limit : 0;
      const action = first ? studyStep(first, course, { ...budget, duration, remaining: minutes,
        step: crypto.randomUUID(), cost: first.minutes, item }) : null;
      const nextHref = action?.href;
      const returnBudget = { ...budget, duration, remaining: minutes, step: undefined };
      const repeated = action?.courseFinal ? nextRecovery?.kind === 'course-final' && nextRecovery.topicId === first.topicId :
        action?.practicePage && nextRecovery?.blockId === first.blockId;
      const deferredCourseAction = nextRecovery && nextRecovery.topicId !== action?.preparationTopicId && !repeated
        ? studyStep(nextRecovery, course, returnBudget) : null;
      const primaryDeferred = deferredCourseAction && !first && !endingView.href;
      const contrastHref = plan.optionalContrast && withSenseiBudget('#/particle-practice', {
        ...budget, duration, remaining: minutes, step: crypto.randomUUID(), cost: 2, item: 0 });
      root.innerHTML = `<section class="sensei-workspace-panel" aria-labelledby="sensei-session-duration-title">
        <h2 id="sensei-session-duration-title">Время на занятие</h2>
        ${preparationLinks?.(plan.preparations, [action?.preparationTopicId, deferredCourseAction?.preparationTopicId], returnBudget) ?? ''}
        ${practicePanels?.(plan, escape, true, returnBudget, action?.practicePage ?? deferredCourseAction?.practicePage) ?? ''}
        ${contrastHref ? `<p><a class="text-link" href="${escape(contrastHref)}">${plan.optionalContrast.waiting
          ? 'Когда откроется проверка に и で' : 'Вернуться к практике に и で'}</a></p>` : ''}
        <div class="plan-durations" role="group" aria-labelledby="sensei-session-duration-title">
          ${durations.map(value => `<a class="button ${value === duration ? 'primary' : 'outline'}"
            data-sensei-duration="${value}" href="${escape(senseiSessionHref({ duration: value, remaining: null, reviewOnly: budget.reviewOnly }))}"
            ${value === duration ? ' aria-current="true"' : ''}>${value} мин</a>`).join('')}
        </div>
        <p data-sensei-budget>Выбрано <strong>${duration} мин</strong> · Осталось <strong>${minutes} мин</strong></p>
        <p class="meta">Время указано ориентировочно. План учитывает подтверждённые ответы и оценки карточек.</p>
        ${heavyQueue || budget.reviewOnly ? `<div class="actions">
          <a class="button ${budget.reviewOnly ? 'outline' : 'primary'}" href="${escape(senseiSessionHref({ ...budget, reviewOnly: false }))}"
            ${budget.reviewOnly ? '' : 'aria-current="true"'}>Смешанное занятие</a>
          <a class="button ${budget.reviewOnly ? 'primary' : 'outline'}" href="${escape(senseiSessionHref({ ...budget, reviewOnly: true }))}"
            ${budget.reviewOnly ? 'aria-current="true"' : ''}>Только повторение</a>
        </div><p class="meta">${budget.reviewOnly ? 'В план входят карточки, ошибки и отложенные проверки.'
          : 'При большой очереди оставляем время на другой учебный шаг.'}</p>` : ''}
      </section>
      <section class="plan-agenda" aria-labelledby="sensei-session-agenda-title">
        <h2 id="sensei-session-agenda-title">Шаги занятия</h2>
        ${steps.length ? `<ol class="plan-steps">${steps.map((step, index) => `<li data-kind="${escape(step.kind)}">
          <div class="plan-step-top"><h3>${escape(step.title)}</h3><span>${index === 0 && (action.preparationTopicId || action.practicePage)
            ? (action.preparationTopicId ? 'Грамматика · ' : 'Блок курса · ') : ''}${step.minutes} мин</span></div>
          <p>${escape(step.reason)}</p>
          ${index === 0 ? `<a class="button primary" href="${escape(nextHref)}" data-sensei-session-next>${escape(action.label)}</a>
            ${coursePracticeLink(action.courseHref, escape)}` : ''}
        </li>`).join('')}</ol>` : `<p data-sensei-session-empty>${escape(endingView.text)}</p>
          ${date ? `<p>Ближайший срок повторения — ${escape(date)}.</p>` : ''}
          ${endingView.href ? `<div class="actions"><a class="button primary" href="${escape(nextHref ?? endingView.href)}"
            ${nextHref ? 'data-sensei-session-next' : ''}>${escape(endingView.label)}</a></div>` : ''}`}
        ${steps.length && isStudyRouteNotice(ending) ? `<p>${escape(endingView.text)}
          <a class="text-link" href="${escape(endingView.href)}">${escape(endingView.label)}</a></p>` : ''}
        ${deferredCourseAction ? `<p>${escape(nextRecovery.title)}</p>
          <a class="button ${primaryDeferred ? 'primary' : 'outline'}" href="${escape(deferredCourseAction.href)}"
            ${primaryDeferred ? 'data-sensei-session-next' : ''}>${escape(deferredCourseAction.label)}</a>
          ${coursePracticeLink(deferredCourseAction.courseHref, escape)}` : ''}
        ${nextTitle ? `<p class="meta">Следующая тема курса — «${escape(nextTitle)}».</p>` : ''}
        <div class="actions"><a class="button ${first || endingView.href || primaryDeferred ? 'outline' : 'primary'}"
          href="${escape(finish)}">Завершить занятие</a>
          <a class="text-link" href="#/">Выбрать урок</a></div>
      </section>`;
    }
    if (focus) root.querySelector(focus)?.focus();
  }

  async function load(refresh = false, background = false) {
    if (!current() || !profileId || busy) return;
    busy = true;
    if (!background) render();
    budget = senseiBalance(profileId, budget);
    const query = senseiSessionHref(budget).split('?')[1];
    try {
      if (refresh && changedProfile) {
        await refreshProfile();
        if (!current()) return;
      }
      const data = await request(endpoint + (query ? '?' + query : ''), {
        cache: 'no-store', signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(10000)]),
      });
      if (!current()) return;
      if (data?.profileId !== profileId) throw Object.assign(new Error(), { status: 409 });
      const updated = validatePlan(data, budget, course);
      if (background && JSON.stringify(updated) === JSON.stringify(plan)) return;
      plan = updated;
      background = false;
      if (!budget.run) budget = { ...budget, ...newSenseiRun(plan) };
      const href = senseiSessionHref(budget);
      if (location.hash !== href) history.replaceState(history.state, '', href);
      changedProfile = false;
    } catch (failure) {
      if (!current()) return;
      changedProfile = [401, 403, 409].includes(failure.status);
      if (background && !changedProfile) return;
      background = false;
      plan = null;
      error = changedProfile ? 'Локальный профиль изменился. Загрузите занятие ещё раз.'
        : 'Не удалось собрать занятие. Попробуйте ещё раз.';
    } finally {
      busy = false;
      if (current() && !background) {
        const focused = root.contains(document.activeElement) ? document.activeElement : null;
        const duration = focused?.dataset.senseiDuration;
        const next = focused?.hasAttribute('data-sensei-session-next');
        render(!plan ? '[data-sensei-session-error]' : refresh || next ? '[data-sensei-session-next]' : undefined);
        if (duration) root.querySelector(`[data-sensei-duration="${duration}"]`)?.focus({ preventScroll: true });
      }
    }
  }

  root.addEventListener('click', event => {
    if (event.target.closest('[data-sensei-session-reload]')) void load(true);
  }, { signal: lifetime.signal });
  window.addEventListener('focus', () => {
    if (plan && !budget.finished) void load(false, true);
  }, { signal: lifetime.signal });
  if (profileId) void load();
  else render();
  return () => lifetime.abort();
}
