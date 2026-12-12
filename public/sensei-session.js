const endpoint = 'sensei-session';
const availableDurations = [5, 10, 20, 30, 60, 90, 120];
const idPattern = /^[a-z0-9][a-z0-9-]*$/u;
const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const runPattern = /^(\d{13})-([a-f0-9-]{36})$/u;
const receiptRoot = 'nihongo:sensei:receipt:';
const receiptLifetime = 30 * 24 * 60 * 60 * 1000;
const receiptFallback = new Map();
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
  if (!validRun(run) || duration === null) return { duration, remaining };
  const rawStart = params.get('start');
  const start = rawStart === null ? duration : Number(rawStart);
  if (!count(start) || start > duration || (rawStart !== null && rawStart !== String(start))) return { duration, remaining };
  const step = params.get('step');
  const cost = Number(params.get('cost'));
  const item = Number(params.get('item'));
  return { duration, remaining, run, start,
    ...(uuidPattern.test(step ?? '') && Number.isInteger(cost) && cost > 0 && cost <= duration &&
      [0, 1, 2].includes(item) && item <= cost ? { step, cost, item } : {}) };
}

function writeRun(params, { run, start, duration }) {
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
  const query = params.toString();
  return '#/sensei/session' + (query ? '?' + query : '');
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

export function senseiBalance(profileId, budget) {
  if (!budget.run) return budget;
  const prefix = receiptPrefix(profileId, budget.run);
  const steps = new Map();
  for (const [key, receipt] of receiptKeys()) {
    if (!key.startsWith(prefix)) continue;
    const [step] = key.slice(prefix.length).split(':');
    const [cost, amount] = (receipt ?? '').split(':').map(Number);
    if (!uuidPattern.test(step) || !Number.isInteger(cost) || cost < 1 || cost > budget.start ||
        !Number.isInteger(amount) || amount < 1 || amount > cost) continue;
    const total = steps.get(step) ?? 0;
    steps.set(step, Math.min(cost, total + amount));
  }
  const spent = [...steps.values()].reduce((sum, amount) => sum + amount, 0);
  return { ...budget, remaining: Math.min(budget.remaining ?? budget.start, Math.max(0, budget.start - spent)) };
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

export function recordSenseiWork(profileId, budget, exerciseId) {
  if (!budget?.run || !budget.step || (budget.item && !hasText(exerciseId))) return;
  const key = receiptPrefix(profileId, budget.run) + budget.step + ':' + (budget.item ? exerciseId : 'lesson');
  const receipt = budget.cost + ':' + (budget.item || budget.cost);
  try { localStorage.setItem(key, receipt); }
  catch { receiptFallback.set(key, receipt); }
}

export function studyStep(step, course) {
  const { kind, limit, lessonId, exerciseId, skillId, blockId, topicId, level, action } = step;
  const limited = Number.isSafeInteger(limit) && limit > 0;
  const batches = {
    diagnostic: ['#/diagnostic', 'limit', 'Пройти диагностику'],
    foundations: ['#/foundations', 'limit', 'Кана и первые фразы'],
    errors: ['#/review', 'errors', 'Повторить ошибки'],
    cards: ['#/review', 'cards', 'Повторить карточки'],
    transfers: ['#/transfers', 'limit', 'Пройти отложенные проверки'],
  };
  if (Object.hasOwn(batches, kind)) {
    if (!limited && kind !== 'diagnostic') return null;
    const [path, key, label] = batches[kind];
    return { href: path + (limited ? '?' + key + '=' + limit : ''), label };
  }
  if (kind === 'recovery-practice' && idPattern.test(blockId ?? '')) {
    return { href: '#/recovery-practice/' + blockId, label: 'Открыть практику' };
  }
  if (kind === 'recovery-check' && idPattern.test(skillId ?? '')) {
    const scope = idPattern.test(topicId ?? '') && /^N[1-5]$/u.test(level ?? '')
      ? '?' + new URLSearchParams({ level, topic: topicId }) : '';
    const label = action === 'resume' ? 'Продолжить проверку' :
      action === 'recheck' ? 'Проверить тему' : 'Открыть проверку навыка';
    return { href: '#/recovery/' + skillId + scope, label };
  }
  const lesson = idPattern.test(lessonId ?? '') && course.lessons.find(item => item.id === lessonId);
  if (!lesson || (kind !== 'lesson' && kind !== 'exercise')) return null;
  const path = '#/lesson/' + lesson.id;
  if (kind === 'lesson') return step.resume
    ? { href: path + '?resume=1', label: 'Продолжить урок' }
    : { href: path, label: 'Открыть урок' };
  return idPattern.test(exerciseId ?? '') && lesson.exercises.some(item => item.id === exerciseId)
    ? { href: path + '?exercise=' + exerciseId, label: 'Открыть упражнение' } : null;
}

function validatePlan(data, budget, course) {
  const { duration, minutes, steps, durations, nextLesson } = data ?? {};
  if (!availableDurations.includes(duration) || (budget.duration !== null && budget.duration !== duration) ||
      !count(minutes) || minutes > duration || (budget.remaining !== null && minutes !== budget.remaining) ||
      !Array.isArray(durations) || !durations.includes(duration) || !Array.isArray(steps) ||
      steps.some(step => !step || !hasText(step.title) || !hasText(step.reason) ||
        !count(step.minutes) || step.minutes < 1 || !studyStep(step, course)) ||
      steps.reduce((total, step) => total + step.minutes, 0) > minutes) {
    throw new Error('Сервер вернул неполный план занятия.');
  }
  const nextTitle = course.lessons.find(lesson => lesson.id === nextLesson?.id)?.title;
  return { duration, minutes, steps, nextTitle, durations: availableDurations.filter(value => durations.includes(value)) };
}

export function mountSenseiSession(root, { profileId, budget, request, escape, course, refreshProfile }) {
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
      const { duration, minutes, steps, durations, nextTitle } = plan;
      const first = steps[0];
      const action = first ? studyStep(first, course) : null;
      const item = first?.limit ? first.minutes / first.limit : 0;
      const nextHref = action ? withSenseiBudget(action.href, { ...budget, duration, remaining: minutes,
        step: crypto.randomUUID(), cost: first.minutes, item }) : null;
      root.innerHTML = `<section class="sensei-workspace-panel" aria-labelledby="sensei-session-duration-title">
        <h2 id="sensei-session-duration-title">Время на занятие</h2>
        <div class="plan-durations" role="group" aria-labelledby="sensei-session-duration-title">
          ${durations.map(value => `<a class="button ${value === duration ? 'primary' : 'outline'}"
            data-sensei-duration="${value}" href="${senseiSessionHref({ duration: value, remaining: null })}"
            ${value === duration ? ' aria-current="true"' : ''}>${value} мин</a>`).join('')}
        </div>
        <p data-sensei-budget>Выбрано <strong>${duration} мин</strong> · Осталось <strong>${minutes} мин</strong></p>
        <p class="meta">Время указано ориентировочно. План учитывает подтверждённые ответы и оценки карточек.</p>
      </section>
      <section class="plan-agenda" aria-labelledby="sensei-session-agenda-title">
        <h2 id="sensei-session-agenda-title">Шаги занятия</h2>
        ${steps.length ? `<ol class="plan-steps">${steps.map((step, index) => `<li data-kind="${escape(step.kind)}">
          <div class="plan-step-top"><h3>${escape(step.title)}</h3><span>${step.minutes} мин</span></div>
          <p>${escape(step.reason)}</p>
          ${index === 0 ? `<a class="button primary" href="${escape(nextHref)}" data-sensei-session-next>${escape(action.label)}</a>` : ''}
        </li>`).join('')}</ol>` : `<p data-sensei-session-empty>${minutes <= 1 ? 'В оставшееся время шагов нет.'
          : 'Сейчас нет заданий для выбранного времени.'}</p>
          <div class="actions"><a class="button primary" href="#/sensei">Завершить занятие</a></div>`}
        ${nextTitle ? `<p class="meta">Следующая тема курса — «${escape(nextTitle)}».</p>` : ''}
      </section>`;
    }
    if (focus) root.querySelector(focus)?.focus();
  }

  async function load(refresh = false) {
    if (!current() || !profileId || busy) return;
    busy = true;
    render();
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
      plan = validatePlan(data, budget, course);
      if (!budget.run) budget = newSenseiRun(plan);
      const href = senseiSessionHref(budget);
      if (location.hash !== href) history.replaceState(history.state, '', href);
      changedProfile = false;
    } catch (failure) {
      if (!current()) return;
      changedProfile = [401, 403, 409].includes(failure.status);
      error = changedProfile ? 'Локальный профиль изменился. Загрузите занятие ещё раз.'
        : 'Не удалось собрать занятие. Попробуйте ещё раз.';
    } finally {
      busy = false;
      if (current()) render(!plan ? '[data-sensei-session-error]' : refresh ? '[data-sensei-session-next]' : undefined);
    }
  }

  root.addEventListener('click', event => {
    if (event.target.closest('[data-sensei-session-reload]')) void load(true);
  }, { signal: lifetime.signal });
  if (profileId) void load();
  else render();
  return () => lifetime.abort();
}
