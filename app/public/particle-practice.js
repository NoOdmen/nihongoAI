import { nextStudyDate } from './sensei-session.js';

const endpoint = 'particle-practice';
const version = 'particle-practice-v1';
const questionStages = new Set(['contrast', 'faded', 'independent', 'transfer']);
const stages = new Set([...questionStages, 'unavailable', 'intro', 'explanation', 'feedback', 'waiting', 'paused', 'complete']);
const actionLabels = {
  start: 'Начать практику', continue: 'Продолжить', exit: 'Выйти из практики', resume: 'Продолжить практику',
  'start-transfer': 'Начать отложенную проверку',
};
const questionTitles = {
  contrast: 'Сравни две фразы', faded: 'Выбери частицы самостоятельно',
  independent: 'Самостоятельный ответ', transfer: 'Отложенная проверка',
};
const feedbackMessages = {
  correct: 'Ответ принят.', incorrect: 'В ответе перепутаны частицы.',
  review: 'Этот вариант требует разбора. Результат проверки пока не подтверждён.',
};
const outcomes = {
  confirmed: 'Отложенная проверка пройдена. Употребление частиц подтверждено в новой ситуации.',
  'not-confirmed': 'Употребление частиц пока не подтверждено.',
  'needs-review': 'Ответ требует разбора. Употребление частиц пока не подтверждено.',
};
const changed = 'Практика обновилась. Проверьте текущий шаг перед ответом.';

function validView(data) {
  return data?.version === version && Number.isSafeInteger(data.revision) && data.revision >= 0 &&
    stages.has(data.step) && Array.isArray(data.actions) &&
    (!questionStages.has(data.step) || typeof data.question?.id === 'string' &&
      ['choice', 'input', 'writing'].includes(data.question.kind) && typeof data.question.prompt === 'string' &&
      (data.question.kind !== 'choice' || Array.isArray(data.question.options))) &&
    (data.step !== 'explanation' || typeof data.explanation?.title === 'string' && Array.isArray(data.explanation.examples)) &&
    (data.step !== 'feedback' || Object.hasOwn(feedbackMessages, data.feedback?.result)) &&
    (data.step !== 'complete' || Object.hasOwn(outcomes, data.outcome));
}

export function mountParticlePractice(root, { profileId, sessionContext, refreshSession, request, escape, sessionReturn }) {
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const current = () => !signal.aborted && root.isConnected;
  const requestSignal = () => AbortSignal.any([signal, AbortSignal.timeout(10000)]);
  let view, pending;
  let loadedSessionContext;
  let draft = '';
  let error = '';
  let busy = false;

  function actionButton(action, style = 'primary') {
    return `<button type="button" class="button ${style}" data-particle-action="${action}"${busy || pending ? ' disabled' : ''}>
      ${actionLabels[action]}</button>`;
  }

  function renderQuestion() {
    const { kind, prompt, ja, options, support } = view.question;
    const input = kind === 'choice' ? `<div class="particle-practice-choices">${options.map(option => `
      <label><input type="radio" name="answer" required value="${escape(option)}"${option === draft ? ' checked' : ''}>
      <span lang="ja">${escape(option)}</span></label>`).join('')}</div>` :
      `<label class="particle-practice-answer">Ответ${kind === 'writing'
        ? `<textarea name="answer" rows="3" maxlength="240" lang="ja" required>${escape(draft)}</textarea>`
        : `<input name="answer" maxlength="240" lang="ja" autocomplete="off" required value="${escape(draft)}">`}</label>`;
    return `<h2 tabindex="-1">${questionTitles[view.step]}</h2>
      <p id="particle-practice-prompt">${escape(prompt)}</p>
      ${ja ? `<p class="particle-practice-ja" lang="ja">${escape(ja)}</p>` : ''}
      ${view.step === 'contrast' && support ? `<details><summary>Подсказка</summary><p>${escape(support)}</p></details>` : ''}
      ${view.actions.includes('answer') ? `<form data-particle-answer aria-describedby="particle-practice-prompt">
        <fieldset class="lesson-route-fields"${busy || pending ? ' disabled' : ''}>
          ${input}<div class="actions"><button class="button primary" type="submit">Ответить</button></div>
        </fieldset></form>` : ''}`;
  }

  function renderStep() {
    if (!profileId) return '<p>Подключитесь к локальному серверу, чтобы открыть практику.</p>';
    if (!view) return busy ? '<p role="status">Загружаем практику…</p>' : '';
    if (questionStages.has(view.step)) return renderQuestion();
    if (view.step === 'unavailable') return '<p>Практика откроется, если в двух разных заданиях повторится путаница между に и で.</p>';
    if (view.step === 'intro') return '<h2 tabindex="-1">Место действия и место присутствия</h2>' +
      '<p>В двух разных заданиях перепутались частицы に и で. Сравни их в примерах, затем попробуй ответить без подсказки.</p>';
    if (view.step === 'explanation') {
      const { title, text, examples } = view.explanation;
      return `<h2 tabindex="-1">${escape(title)}</h2><p>${escape(text)}</p>
        <ul class="particle-practice-examples">${examples.map(example =>
          `<li><span lang="ja">${escape(example.ja)}</span><br>${escape(example.ru)}</li>`).join('')}</ul>`;
    }
    if (view.step === 'feedback') {
      const { result, expected, explanation } = view.feedback;
      return `<h2 tabindex="-1">Разбор ответа</h2><p>${feedbackMessages[result]}</p>
        ${expected ? `<p>Один подходящий ответ</p><p class="particle-practice-ja" lang="ja">${escape(expected)}</p>` : ''}
        ${explanation ? `<p>${escape(explanation)}</p>` : ''}`;
    }
    if (view.step === 'paused') return '<h2 tabindex="-1">Практика приостановлена</h2><p>Продолжи с сохранённого шага.</p>';
    if (view.step === 'waiting') {
      const ready = view.actions.includes('start-transfer');
      const due = nextStudyDate(view.dueAt);
      return `<h2 tabindex="-1">${ready ? 'Пора проверить навык' : 'Ждём отложенную проверку'}</h2>
        ${ready ? '<p>Примени частицы в новой ситуации без подсказки.</p>' :
          `<p>${due ? `Проверка откроется ${escape(due)}.` : 'Проверка откроется позже.'} Пока можно вернуться к занятию.</p>`}`;
    }
    return `<h2 tabindex="-1">Итог практики</h2><p>${outcomes[view.outcome]}</p>`;
  }

  function render(focus) {
    const actions = (view?.actions ?? []).filter(action => Object.hasOwn(actionLabels, action));
    const check = !busy && !pending && profileId && (!view || view.step === 'waiting' && !actions.includes('start-transfer'));
    const hasControls = actions.length || check || pending || !view || view.step === 'unavailable' || view.step === 'complete';
    root.innerHTML = `${renderStep()}
      ${busy && view ? '<p role="status">Связываемся с сервером…</p>' : ''}
      ${error ? `<p class="form-error" role="alert" tabindex="-1">${escape(error)}</p>` : ''}
      ${hasControls ? `<div class="actions">
        ${actions.map(action => actionButton(action, action === 'exit' ? 'outline' : 'primary')).join('')}
        ${check ? `<button type="button" class="button outline" data-particle-action="load">${view ? 'Проверить доступность' : 'Загрузить ещё раз'}</button>` : ''}
        ${pending && !busy ? '<button type="button" class="button primary" data-particle-action="retry">Повторить отправку</button>' : ''}
        ${!view || view.step === 'unavailable' || view.step === 'complete' || view.step === 'paused' || pending && !busy
          ? `<a class="button outline" href="${escape(sessionReturn?.() ?? '#/today')}">${sessionReturn ? 'К занятию Sensei' : 'К экрану «Сегодня»'}</a>` : ''}
      </div>` : ''}`;
    if (focus) root.querySelector(error ? '[role="alert"]' : 'h2')?.focus();
  }

  function useView(data) {
    if (!validView(data) || data.profileId !== profileId || !/^[a-f0-9]{64}$/u.test(data.attemptContext) ||
        pending && data.attemptContext !== pending.attemptContext ||
        view?.attemptContext === data.attemptContext && data.revision < view.revision) {
      throw Object.assign(new Error(), { status: 502 });
    }
    view = data;
  }

  async function load(notice = '', focus = true, refresh = false) {
    if (!current() || !profileId || busy || pending) return;
    busy = true;
    error = '';
    render();
    try {
      if (refresh) await refreshSession();
      if (!current()) return;
      let context = sessionContext();
      const read = () => request(endpoint, { cache: 'no-store', signal: requestSignal() });
      let data = await read();
      if (!current()) return;
      if (data?.profileId !== profileId || context !== sessionContext()) {
        await refreshSession();
        if (!current()) return;
        context = sessionContext();
        data = await read();
        if (!current()) return;
        notice = changed;
      }
      if (context !== sessionContext()) throw new Error();
      useView(data);
      loadedSessionContext = context;
      error = notice;
    } catch {
      if (!current()) return;
      view = undefined;
      error = 'Не удалось загрузить практику. Попробуйте ещё раз.';
    } finally {
      busy = false;
      if (current()) render(focus);
    }
  }

  async function send(action, answer) {
    if (!current() || busy || !view || !pending && !view.actions.includes(action)) return;
    if (loadedSessionContext !== sessionContext()) {
      pending = view = undefined;
      draft = '';
      await load(changed);
      return;
    }
    if (!pending) {
      const { attemptContext, revision, question } = view;
      pending = { profileId, attemptContext, version, revision, requestId: crypto.randomUUID(), action,
        ...(action === 'answer' ? { questionId: question.id, answer } : {}) };
    }
    busy = true;
    error = '';
    render();
    try {
      const data = await request(endpoint, { method: 'POST', cache: 'no-store', signal: requestSignal(),
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(pending) });
      if (!current()) return;
      if (loadedSessionContext !== sessionContext()) throw Object.assign(new Error(), { status: 409 });
      useView(data);
      const left = pending.action === 'exit';
      pending = undefined;
      draft = '';
      if (left) {
        location.hash = sessionReturn?.() ?? '#/today';
        return;
      }
    } catch (failure) {
      if (!current()) return;
      if (loadedSessionContext !== sessionContext() || [401, 403, 409].includes(failure.status)) {
        pending = view = undefined;
        draft = '';
        busy = false;
        await load(changed, true, true);
        return;
      }
      if (failure.status >= 400 && failure.status < 500) {
        pending = undefined;
        error = failure.code === 'particle_practice_invalid_answer' ? 'Проверьте формат ответа и попробуйте ещё раз.'
          : 'Сервер отклонил действие. Попробуйте ещё раз.';
      } else {
        error = 'Сервер не подтвердил отправку. Можно повторить её с тем же ответом.';
      }
    } finally {
      busy = false;
      if (current()) render(true);
    }
  }

  root.addEventListener('click', event => {
    const action = event.target.closest('[data-particle-action]')?.dataset.particleAction;
    if (action === 'load') void load();
    else if (action === 'retry' ? pending : Object.hasOwn(actionLabels, action) && !pending) void send(action);
  }, { signal });
  root.addEventListener('input', event => {
    if (event.target.name === 'answer') draft = event.target.value;
  }, { signal });
  root.addEventListener('submit', event => {
    if (!event.target.matches('[data-particle-answer]')) return;
    event.preventDefault();
    if (busy || pending) return;
    draft = new FormData(event.target).get('answer');
    if (typeof draft === 'string' && draft.trim()) void send('answer', draft);
  }, { signal });
  if (profileId) void load('', false);
  else render();
  return () => lifetime.abort();
}
