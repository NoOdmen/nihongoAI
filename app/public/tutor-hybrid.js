const endpoint = 'tutor/hybrid';
const roles = {
  dialogue: 'Письменный диалог',
  explain: 'Объяснение',
  feedback: 'Разбор текста',
  exercise: 'Упражнение',
  deep: 'Углублённый разбор',
};
const exerciseTopics = {
  N5: { id: 'presence', title: 'あります и います' },
  N4: { id: 'simultaneous-actions', title: 'Два действия с ながら' },
};
const sources = {
  local: 'Локальный Sensei',
  cache: 'Готовый ответ',
  'deepseek-flash': 'DeepSeek Flash',
  'deepseek-v4-pro': 'DeepSeek V4 Pro',
};
const maxLength = 500;
const usd = new Intl.NumberFormat('ru-RU', {
  style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol', maximumFractionDigits: 9,
});
const amount = nano => usd.format(nano / 1e9);
const validAmount = nano => Number.isSafeInteger(nano) && nano >= 0;
const exhausted = budget => budget.spentNano + budget.reservedNano >= budget.limitNano;

function readBudget(budget) {
  if (!budget || ![budget.limitNano, budget.spentNano, budget.reservedNano].every(validAmount) ||
      typeof budget.warning !== 'boolean' || !Array.isArray(budget.byRole) ||
      !budget.byRole.every(entry => entry && Object.hasOwn(roles, entry.role) &&
        [entry.spentNano, entry.reservedNano].every(validAmount))) throw new Error();
  return budget;
}

function newRequestId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

export function mountTutorHybrid(root, { profileId, request, refreshSession }) {
  const lifetime = new AbortController();
  const current = () => !lifetime.signal.aborted && root.isConnected;
  let settings;
  let operation;
  let quote;
  let retry;
  let restoring = false;
  let error = '';
  let notice = '';
  let answer;

  root.innerHTML = `<h2 id="tutor-hybrid-title">Помощь с текстом</h2>
    <form class="tutor-hybrid-form" autocomplete="off">
      <div class="sensei-workspace-fields tutor-hybrid-fields">
        <div>
          <label for="tutor-hybrid-role">Вид помощи</label>
          <select id="tutor-hybrid-role" name="role">
            ${Object.entries(roles).filter(([role]) => role !== 'deep').map(([role, label]) =>
              `<option value="${role}">${label}</option>`).join('')}
          </select>
        </div>
        <div>
          <label for="tutor-hybrid-level">Уровень</label>
          <select id="tutor-hybrid-level" name="level"><option>N5</option><option>N4</option></select>
        </div>
      </div>
      <div class="tutor-hybrid-text" data-hybrid-text-field>
        <label for="tutor-hybrid-text">Текст примера</label>
        <p id="tutor-hybrid-privacy" class="meta">Перед отправкой удалите реальные имена, адреса, контакты, сведения о себе и своей истории, приватные материалы и ключи доступа.</p>
        <textarea id="tutor-hybrid-text" rows="4" maxlength="${maxLength}" autocomplete="off" spellcheck="false"
          aria-describedby="tutor-hybrid-privacy" name="text"></textarea>
      </div>
      <p data-hybrid-topic aria-live="polite" hidden></p>
      <fieldset class="tutor-hybrid-mode">
        <legend>Режим помощи</legend>
        <label><input type="radio" name="mode" value="local" checked> Локальная помощь</label>
        <label data-hybrid-external hidden><input type="radio" name="mode" value="remote"> Внешняя помощь через DeepSeek</label>
      </fieldset>
      <p class="meta" data-hybrid-availability></p>
      <p class="form-error" role="status" data-hybrid-warning></p>
      <p class="meta" data-hybrid-exercise hidden>Внешнее упражнение доступно после исчерпания локальных вариантов выбранного уровня.</p>
      <div class="tutor-hybrid-permission" data-hybrid-permission hidden>
        <p id="tutor-hybrid-estimate" data-hybrid-estimate hidden></p>
        <div data-hybrid-preview-panel>
          <p>Точный текст для отправки в DeepSeek</p>
          <p class="tutor-hybrid-preview" id="tutor-hybrid-preview" data-hybrid-preview></p>
        </div>
        <label><input type="checkbox" name="consent" aria-describedby="tutor-hybrid-estimate tutor-hybrid-preview">
          <span data-hybrid-consent-label></span></label>
      </div>
      <div class="actions">
        <button type="submit" class="button primary" data-hybrid-submit>Спросить локально</button>
        <button type="button" class="button outline" data-hybrid-quote hidden>Оценить углублённый разбор</button>
        <button type="button" class="button outline" data-hybrid-confirm hidden>Подтвердить углублённый разбор</button>
        <button type="button" class="button outline" data-hybrid-cancel hidden>Отменить</button>
        <button type="button" class="button outline" data-hybrid-reload hidden>Повторить загрузку</button>
      </div>
    </form>
    <p class="meta" role="status" data-hybrid-status></p>
    <p class="form-error" role="alert" data-hybrid-error></p>
    <section class="tutor-hybrid-answer" data-hybrid-answer aria-labelledby="tutor-hybrid-answer-title" hidden>
      <h3 id="tutor-hybrid-answer-title" data-hybrid-answer-title>Ответ</h3>
      <p class="meta" data-hybrid-source></p>
      <p data-hybrid-result></p>
    </section>
    <details class="tutor-hybrid-budget" data-hybrid-budget hidden>
      <summary>Бюджет DeepSeek</summary>
      <p class="meta">Предлагаемый лимит для владельца — 5 USD в месяц.</p>
      <p class="meta">Для лимита расходы оцениваются с запасом по пиковым тарифам. Если точная стоимость неизвестна, резерв запроса удерживается полностью.</p>
      <p data-hybrid-total></p>
      <dl>${Object.entries(roles).map(([role, label]) =>
        `<div><dt>${label}</dt><dd data-hybrid-spending="${role}"></dd></div>`).join('')}</dl>
    </details>`;

  const node = name => root.querySelector('[data-hybrid-' + name + ']');
  const form = root.querySelector('form');
  const { role, level, text, consent } = form.elements;
  const local = root.querySelector('[value="local"]');
  const remote = root.querySelector('[value="remote"]');
  const isExercise = () => role.value === 'exercise';
  const exerciseTopic = () => Object.hasOwn(exerciseTopics, level.value) ? exerciseTopics[level.value] : undefined;
  const requestText = () => isExercise() ? exerciseTopic()?.id ?? '' : text.value;
  const hasInput = value => Boolean(value.trim()) && value.length <= maxLength;
  const remoteAvailable = () => Boolean(settings?.enabled && !exhausted(settings.budget));
  const exerciseAvailable = () => Boolean(settings?.exerciseLevels.includes(level.value));
  const canSendRemote = () => remoteAvailable() && remote.checked && (!isExercise() || exerciseAvailable());

  function render() {
    const external = remoteAvailable();
    const regular = canSendRemote();
    const exercise = isExercise();
    const topic = exercise ? exerciseTopic() : undefined;
    const usable = Boolean(settings && !operation && hasInput(requestText()));
    const budget = settings?.budget;
    node('text-field').hidden = exercise;
    text.disabled = exercise;
    node('topic').hidden = !exercise;
    node('topic').textContent = topic ? 'Тема упражнения · ' + topic.title : '';
    node('external').hidden = !settings?.enabled;
    remote.disabled = !external;
    node('exercise').hidden = !(external && remote.checked && exercise && !exerciseAvailable());
    node('permission').hidden = !(regular || quote);
    node('preview-panel').hidden = exercise;
    node('preview').textContent = !exercise && (regular || quote) ? text.value : '';
    node('consent-label').textContent = topic
      ? 'Разрешаю отправить в DeepSeek только тему «' + topic.title + '» для этого запроса.'
      : 'Текст проверен и обезличен. Разрешаю отправить его в DeepSeek для этого запроса.';
    consent.disabled = Boolean(operation);
    node('estimate').hidden = !quote;
    node('estimate').textContent = quote ? 'Верхняя оценка стоимости — ' + amount(quote.estimateNano) +
      ' по пиковым тарифам. Оценка может учитывать зарезервированную сумму.' : '';
    node('submit').hidden = Boolean(quote);
    node('submit').textContent = exercise
      ? regular ? 'Запросить упражнение в DeepSeek' : 'Запросить упражнение локально'
      : regular ? 'Отправить в DeepSeek' : 'Спросить локально';
    node('submit').disabled = !usable || (regular && !consent.checked);
    node('quote').hidden = !(external && remote.checked && !quote && !exercise);
    node('quote').disabled = !usable;
    node('confirm').hidden = !quote;
    node('confirm').disabled = !usable || !consent.checked;
    node('cancel').hidden = !(quote || operation?.action === 'ask' || operation?.action === 'quote');
    node('reload').hidden = Boolean(settings || operation);
    node('availability').textContent = settings?.enabled ? 'Внешняя помощь использует месячный бюджет владельца.' :
      settings ? 'Внешняя помощь отключена или ключ не настроен.' : '';
    node('warning').textContent = !budget ? '' : exhausted(budget) ? 'Месячный лимит исчерпан или зарезервирован. Доступна локальная помощь.' :
      budget.warning ? 'Использовано или зарезервировано не менее 80% месячного лимита.' : '';
    node('status').textContent = notice;
    node('error').textContent = error;
    node('answer').hidden = !answer;
    node('answer-title').textContent = answer?.draft ? 'Черновик упражнения · ожидает проверки' : 'Ответ';
    node('source').textContent = answer ? answer.label : '';
    node('result').textContent = answer?.text ?? '';
    node('budget').hidden = !budget;
    if (budget) {
      node('total').textContent = 'Лимит ' + amount(budget.limitNano) + ' · Потрачено ' + amount(budget.spentNano) +
        ' · Зарезервировано ' + amount(budget.reservedNano);
      for (const roleId of Object.keys(roles)) {
        const row = budget.byRole.find(entry => entry.role === roleId);
        root.querySelector('[data-hybrid-spending="' + roleId + '"]').textContent =
          'Потрачено ' + amount(row?.spentNano ?? 0) + ' · Зарезервировано ' + amount(row?.reservedNano ?? 0);
      }
    }
  }

  function resetPermission() {
    consent.checked = false;
    quote = undefined;
  }

  function resetContext() {
    settings = undefined;
    local.checked = true;
    text.value = '';
    role.value = 'dialogue';
    level.value = 'N5';
    answer = undefined;
    retry = undefined;
    resetPermission();
  }

  function abortOperation() {
    operation?.controller.abort();
    operation = undefined;
  }

  function resetInput() {
    if (operation?.action !== 'load') abortOperation();
    resetPermission();
    answer = undefined;
    retry = undefined;
    error = '';
    if (operation?.action !== 'load') notice = '';
    render();
  }

  function begin(action, message) {
    operation = { action, controller: new AbortController() };
    notice = message;
    error = '';
    render();
    return operation;
  }

  const active = pending => current() && operation === pending && !pending.controller.signal.aborted;
  const network = (pending, ms) => ({
    cache: 'no-store', signal: AbortSignal.any([lifetime.signal, pending.controller.signal, AbortSignal.timeout(ms)]),
  });

  async function recoverContext() {
    resetContext();
    error = 'Учебная сессия обновилась. Введите пример заново после обновления.';
    restoring = true;
    render();
    try {
      await refreshSession();
    } catch { /* The retry remains available. */ }
    finally { restoring = false; }
  }

  function exerciseLevels(data) {
    return data.exerciseAvailable === true && Array.isArray(data.exerciseLevels)
      ? data.exerciseLevels.filter(level => level === 'N5' || level === 'N4') : [];
  }

  async function load({ retry = false } = {}) {
    if (!current() || operation || restoring) return;
    const pending = begin('load', 'Загружаем настройки помощи…');
    try {
      if (retry) await refreshSession();
      if (!active(pending)) return;
      const data = await request(endpoint, network(pending, 10000));
      if (!active(pending)) return;
      if (data?.profileId !== profileId) {
        await recoverContext();
      } else {
        if (typeof data.enabled !== 'boolean' || typeof data.attemptContext !== 'string' || !data.attemptContext) throw new Error();
        settings = { enabled: data.enabled, attemptContext: data.attemptContext, budget: data.enabled ? readBudget(data.budget) : null,
          exerciseLevels: exerciseLevels(data) };
      }
    } catch (failure) {
      if (!active(pending)) return;
      if (failure.code === 'stale_session' || [401, 403].includes(failure.status)) await recoverContext();
      else error = 'Не удалось загрузить настройки помощи. Повторите загрузку.';
    } finally {
      if (active(pending)) {
        operation = undefined;
        notice = '';
        render();
      }
    }
  }

  async function send(action, deep = false) {
    const external = action === 'ask' && (deep || canSendRemote());
    const outgoingText = requestText();
    if (!current() || operation || !settings || !hasInput(outgoingText)) return;
    if (!deep && quote) return;
    if (deep && (isExercise() || !remoteAvailable() || !remote.checked || (action === 'ask' ? !quote : quote))) return;
    if (external && !consent.checked) return;
    const savedQuote = quote;
    const activeElement = root.ownerDocument?.activeElement;
    const focusEstimate = action === 'quote' && activeElement === node('quote');
    const payload = {
      profileId, attemptContext: settings.attemptContext, role: deep ? 'deep' : role.value,
      level: level.value, text: outgoingText, consent: external, action, ...(deep && quote && { quoteId: quote.id }),
    };
    const signature = JSON.stringify(payload);
    if (retry?.signature !== signature) retry = { signature, requestId: newRequestId() };
    const body = { requestId: retry.requestId, ...payload };
    resetPermission();
    answer = undefined;
    const pending = begin(action, action === 'quote' ? 'Рассчитываем стоимость…' : 'Готовим ответ…');
    pending.quote = savedQuote;
    try {
      const data = await request(endpoint, { ...network(pending, action === 'quote' ? 10000 : 45000), method: 'POST',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (!active(pending)) return;
      if (!Object.hasOwn(sources, data?.source) || typeof data.text !== 'string') throw new Error();
      const budget = data.budget === null ? null : readBudget(data.budget);
      if (action === 'quote' && data.quoteId != null &&
          (typeof data.quoteId !== 'string' || !data.quoteId || !validAmount(data.estimateNano))) throw new Error();
      settings.budget = budget;
      settings.enabled = budget !== null;
      if (Object.hasOwn(data, 'exerciseAvailable')) settings.exerciseLevels = exerciseLevels(data);
      if (!remoteAvailable()) local.checked = true;
      if (action === 'quote' && remoteAvailable() && data.quoteId != null) {
        quote = { id: data.quoteId, estimateNano: data.estimateNano };
        notice = 'Оценка готова. Для разбора подтвердите отправку.';
      } else {
        const draft = body.role === 'exercise' && data.source !== 'local';
        answer = { draft, text: data.text, label: sources[data.source] + (draft ? ' · Без зачёта' : '') };
        notice = 'Ответ готов.';
      }
      retry = undefined;
    } catch (failure) {
      if (!active(pending)) return;
      notice = '';
      const rejected = failure.status >= 400 && failure.status < 500;
      if (rejected) retry = undefined;
      if (failure.code === 'stale_session' || [401, 403].includes(failure.status)) await recoverContext();
      else if (deep && action === 'ask' && failure.status === 409) error = 'Оценка недействительна. Рассчитайте стоимость снова.';
      else {
        if (!rejected) quote = savedQuote;
        error = action === 'quote' ? 'Не удалось оценить стоимость. Попробуйте ещё раз.' :
          'Не удалось получить ответ. Запрос можно отправить снова.';
      }
    } finally {
      if (active(pending)) {
        operation = undefined;
        consent.checked = false;
        render();
        if (focusEstimate && quote && [activeElement, root.ownerDocument.body].includes(root.ownerDocument.activeElement)) {
          consent.focus();
        }
      }
    }
  }

  form.addEventListener('submit', event => { event.preventDefault(); void send('ask'); }, { signal: lifetime.signal });
  text.addEventListener('input', resetInput, { signal: lifetime.signal });
  for (const control of [role, level, local, remote]) control.addEventListener('change', resetInput, { signal: lifetime.signal });
  consent.addEventListener('change', render, { signal: lifetime.signal });
  node('quote').addEventListener('click', () => void send('quote', true), { signal: lifetime.signal });
  node('confirm').addEventListener('click', () => void send('ask', true), { signal: lifetime.signal });
  node('cancel').addEventListener('click', () => {
    const pending = operation;
    abortOperation();
    resetPermission();
    quote = pending?.quote;
    notice = pending ? 'Ожидание ответа остановлено.' : 'Оценка закрыта.';
    render();
    (isExercise() ? role : text).focus();
  }, { signal: lifetime.signal });
  node('reload').addEventListener('click', () => void load({ retry: true }), { signal: lifetime.signal });
  void load();
  return () => {
    lifetime.abort();
    abortOperation();
    resetContext();
    root.replaceChildren();
  };
}
