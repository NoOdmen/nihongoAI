const endpoint = 'sensei-session';
const availableDurations = [5, 10, 20, 30, 60, 90, 120];
const idPattern = /^[a-z0-9][a-z0-9-]*$/u;
const count = value => Number.isSafeInteger(value) && value >= 0;
const hasText = value => typeof value === 'string' && Boolean(value.trim());

export function readSenseiBudget(params, key = 'minutes') {
  const rawDuration = params.get(key);
  const duration = availableDurations.find(value => String(value) === rawDuration) ?? null;
  const rawRemaining = params.get('remaining');
  const amount = /^(0|[1-9]\d*)$/u.test(rawRemaining ?? '') ? Number(rawRemaining) : null;
  const remaining = duration !== null && amount !== null && count(amount) && amount <= duration ? amount : null;
  return { duration, remaining };
}

export function senseiSessionHref({ duration, remaining }) {
  const params = new URLSearchParams();
  if (duration !== null) params.set('minutes', duration);
  if (remaining !== null) params.set('remaining', remaining);
  const query = params.toString();
  return '#/sensei/session' + (query ? '?' + query : '');
}

export function withSenseiBudget(href, { duration, remaining }) {
  if (duration === null || remaining === null) return href;
  const [path, query] = href.split('?');
  const params = new URLSearchParams(query);
  params.set('session', duration);
  params.set('remaining', remaining);
  return path + '?' + params;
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
      const nextHref = action ? withSenseiBudget(action.href, { duration, remaining: minutes - first.minutes }) : null;
      root.innerHTML = `<section class="sensei-workspace-panel" aria-labelledby="sensei-session-duration-title">
        <h2 id="sensei-session-duration-title">Время на занятие</h2>
        <div class="plan-durations" role="group" aria-labelledby="sensei-session-duration-title">
          ${durations.map(value => `<a class="button ${value === duration ? 'primary' : 'outline'}"
            data-sensei-duration="${value}" href="${senseiSessionHref({ duration: value, remaining: null })}"
            ${value === duration ? ' aria-current="true"' : ''}>${value} мин</a>`).join('')}
        </div>
        <p data-sensei-budget>Выбрано <strong>${duration} мин</strong> · Осталось <strong>${minutes} мин</strong></p>
        <p class="meta">Время указано ориентировочно. При возврате план обновится по сохранённому прогрессу.</p>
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
