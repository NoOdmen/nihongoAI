import { assessmentDetails } from './answer-assessment.js';

const path = 'sensei-cafe/listening';
const preferencesPath = path + '/preferences';
const timeoutMs = 8000;
const answerLimit = 240;
const storageKey = 'nihongo-sensei-listening:';
const profileKey = 'nihongo-sensei-listening-profile';
const isText = value => typeof value === 'string' && Boolean(value.trim());
const audioPath = /^\/audio\/[a-z0-9-]+\.mp3$/u;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu;
const modeSettings = {
  choice: { title: 'Понимание', submit: 'Отправить вариант', rate: 'Темп прослушивания' },
  dictation: { title: 'Диктант', label: 'Запишите услышанное по-японски', lang: 'ja',
    submit: 'Отправить диктант', rate: 'Темп диктанта' },
  comprehension: { title: 'Своими словами', label: 'Ответьте своими словами по-русски', lang: 'ru',
    submit: 'Отправить ответ', rate: 'Темп прослушивания' },
  retell: { title: 'Пересказ', label: 'Перескажите услышанное двумя короткими предложениями по-русски', lang: 'ru',
    submit: 'Отправить пересказ', rate: 'Темп прослушивания' },
};
const choiceSets = { choice: 'Базовые задания', colloquial: 'Разговорные сокращения', noise: 'С фоновым шумом' };
const catalogKeys = [...new Set([...Object.keys(modeSettings), ...Object.keys(choiceSets)])];
const comparisonLabels = {
  form: { play: 'Прослушать полную форму', stop: 'Остановить полную форму' },
  clean: { play: 'Прослушать без шума', stop: 'Остановить запись без шума' },
};
const isChoice = key => Object.hasOwn(choiceSets, key);
const preferenceMode = key => isChoice(key) ? 'choice' : key;
const preferenceFlags = { showJapanese: 'Показывать японскую расшифровку', showRussian: 'Показывать русский перевод' };
const validRate = value => value === 0.8 || value === 1;
const validPreferences = value => Number.isSafeInteger(value?.revision) && value.revision >= 0 &&
  Object.keys(preferenceFlags).every(key => typeof value[key] === 'boolean') &&
  Object.keys(modeSettings).every(key => validRate(value.rates?.[key]));
const samePreferences = (left, right) => Object.keys(preferenceFlags).every(key => left[key] === right[key]) &&
  Object.keys(modeSettings).every(key => left.rates[key] === right.rates[key]);
const criterionLabels = { matched: 'Деталь передана верно', different: 'Деталь отличается', review: 'Сверьте эту деталь' };
const validAudio = audio => audioPath.test(audio?.url ?? '') && Number.isFinite(audio.durationMs) &&
  audio.durationMs > 0 && isText(audio.label);
const hasExplanation = key => key === 'comprehension' || key === 'retell';
const expectedLabel = value => typeof value.expected === 'string' ? value.expected : value.expected?.label;
const validCriteria = criteria => Array.isArray(criteria) && criteria.length > 0 &&
  criteria.every(criterion => isText(criterion?.id) && isText(criterion.label) && isText(criterion.expected) &&
    Object.hasOwn(criterionLabels, criterion.status) && validAudio(criterion.audio)) &&
  new Set(criteria.map(criterion => criterion.id)).size === criteria.length;
const validFeedback = (value, key) => Boolean(value) &&
  (typeof value.correct === 'boolean' || (hasExplanation(key) && value.correct === null)) &&
  isText(value.transcript) && isText(value.explanation) &&
  (!hasExplanation(key) || isText(expectedLabel(value)) && isText(value.translation)) &&
  (key !== 'retell' || validCriteria(value.criteria)) &&
  (key !== 'colloquial' || isText(value.form?.short) && isText(value.form.full) && validAudio(value.form.audio)) &&
  (key !== 'noise' || validAudio(value.cleanAudio));
const validChoice = options => Array.isArray(options) && options.length >= 2 &&
  options.every(option => isText(option?.id) && isText(option.label)) &&
  new Set(options.map(option => option.id)).size === options.length;

function validCatalog(data, key) {
  return isText(data?.version) && Array.isArray(data.items) && data.items.every(item =>
    isText(item?.id) && Number.isSafeInteger(item.attemptRevision) && item.attemptRevision >= 0 &&
    isText(item.prompt) && validAudio(item.audio) &&
    (!isChoice(key) || validChoice(item.options)) && (item.feedback === null || validFeedback(item.feedback, key))) &&
    new Set(data.items.map(item => item.id)).size === data.items.length;
}

export function mountSenseiListening(root, { profileId, request, escape, feedbackSource, profileChanged, beforePlayback, initialMode }) {
  try {
    const previous = sessionStorage.getItem(profileKey);
    if (previous && previous !== profileId) sessionStorage.removeItem(storageKey + previous);
    if (profileId) sessionStorage.setItem(profileKey, profileId);
    else sessionStorage.removeItem(profileKey);
  } catch { /* Storage is optional. */ }
  const controller = new AbortController();
  const events = { signal: controller.signal };
  const current = () => !controller.signal.aborted && root.isConnected;
  const network = () => ({ signal: AbortSignal.any([controller.signal, AbortSignal.timeout(timeoutMs)]) });
  const modes = new Map();
  const directMode = initialMode !== 'choice' && catalogKeys.includes(initialMode) ? initialMode : null;
  let mode = directMode ?? 'choice';
  let choiceMode = isChoice(mode) ? mode : 'choice';
  const legacyPreferences = { showJapanese: false, showRussian: false, rates: { choice: 1, dictation: 1, comprehension: 1, retell: 1 } };
  const preferenceEdits = new Map();
  let savedPreferences = null;
  let savingPreferences = false;
  let preferencesNeedRetry = false;
  let preferenceProfileMismatch = false;
  let preferenceStatus = '';
  let lastChangedSetting;
  let playback;
  let recommendation = null;
  let busy = false;
  let error = '';
  let mediaError = '';
  let composing = false;

  root.innerHTML = `<details class="sensei-listening">
    <summary>Аудирование</summary>
    <div class="sensei-listening-body"></div>
  </details>`;
  const panel = root.querySelector('details');
  const outlet = root.querySelector('.sensei-listening-body');
  const activeMode = () => modes.get(mode);
  const currentItem = (catalog = activeMode()) => catalog?.items[catalog.index];
  const button = (action, label, style = 'outline') =>
    `<button class="button ${style}" type="button" data-listening-action="${action}">${label}</button>`;

  function verifyProfile(data) {
    if (data?.profileId !== profileId) {
      clearSaved();
      void profileChanged?.();
      throw Object.assign(new Error('Открыт другой профиль.'), { status: 409, profileMismatch: true });
    }
  }

  function clearSaved() {
    if (!profileId) return;
    try { sessionStorage.removeItem(storageKey + profileId); } catch { /* Storage is optional. */ }
  }

  function remember() {
    if (!profileId) return;
    const catalogs = Object.fromEntries([...modes].map(([key, { version, items, index, heard, drafts, pending }]) => [key, {
      version, itemId: items[index]?.id, heard: [...heard], drafts: [...drafts], pending,
    }]));
    const { rates, showJapanese, showRussian } = savedPreferences?.revision ? savedPreferences : legacyPreferences;
    try {
      sessionStorage.setItem(storageKey + profileId, JSON.stringify({ mode, choiceMode, directMode, rates, showJapanese, showRussian, catalogs }));
    } catch { /* Keep the same state in memory if storage is unavailable. */ }
  }

  function validAnswer(item, value, key = mode) {
    return isChoice(key) ? item.options.some(option => option.id === value) : isText(value) && value.length <= answerLimit;
  }

  function restore() {
    let saved;
    try { saved = JSON.parse(sessionStorage.getItem(storageKey + profileId)); } catch { return; }
    if (!saved) return;
    restorePreferences(saved);
    if (!directMode && !saved.directMode && !saved.directDictation && modes.has(saved.mode)) mode = saved.mode;
    if (isChoice(mode)) choiceMode = mode;
    else if (isChoice(saved.choiceMode) && modes.has(saved.choiceMode)) choiceMode = saved.choiceMode;
    for (const [key, catalog] of modes) {
      const previous = saved.catalogs?.[key];
      if (previous?.version !== catalog.version) continue;
      const position = catalog.items.findIndex(item => item.id === previous.itemId);
      if (position >= 0) catalog.index = position;
      for (const item of catalog.items) {
        if (item.feedback) continue;
        if (Array.isArray(previous.heard) && previous.heard.includes(item.id)) catalog.heard.add(item.id);
        const answer = Array.isArray(previous.drafts) && previous.drafts.find(entry =>
          Array.isArray(entry) && entry[0] === item.id)?.[1];
        if (isChoice(key) ? validAnswer(item, answer, key) : typeof answer === 'string' && answer.length <= answerLimit) {
          catalog.drafts.set(item.id, answer);
        }
      }
      restorePending(key, catalog, previous.pending);
    }
  }

  function selectedPreferences() {
    const base = savedPreferences ?? legacyPreferences;
    const result = { showJapanese: base.showJapanese, showRussian: base.showRussian, rates: { ...base.rates } };
    for (const [key, value] of preferenceEdits) {
      if (Object.hasOwn(preferenceFlags, key)) result[key] = value;
      else result.rates[key] = value;
    }
    return result;
  }

  function restorePreferences(saved) {
    if (savedPreferences && savedPreferences.revision !== 0) return;
    for (const key of Object.keys(modeSettings)) {
      const previousRate = saved.rates?.[key] ?? (key === 'dictation' ? saved.rate : undefined);
      if (!validRate(previousRate)) continue;
      legacyPreferences.rates[key] = previousRate;
      if (savedPreferences && previousRate !== savedPreferences.rates[key]) preferenceEdits.set(key, previousRate);
    }
    if (!savedPreferences) for (const key of Object.keys(preferenceFlags)) {
      if (typeof saved[key] === 'boolean') legacyPreferences[key] = saved[key];
    }
  }

  function removeConfirmedPreferences() {
    for (const [key, value] of preferenceEdits) {
      const confirmed = Object.hasOwn(preferenceFlags, key) ? savedPreferences[key] : savedPreferences.rates[key];
      if (confirmed === value) preferenceEdits.delete(key);
    }
  }

  function playbackRate() {
    return selectedPreferences().rates[preferenceMode(mode)];
  }

  function syncPreferenceControls() {
    const settings = selectedPreferences();
    const rate = outlet.querySelector('#sensei-listening-rate');
    if (rate) rate.value = String(settings.rates[preferenceMode(mode)]);
    for (const control of outlet.querySelectorAll('[data-listening-preference]')) {
      control.checked = settings[control.dataset.listeningPreference];
    }
    for (const japanese of outlet.querySelectorAll('[data-listening-japanese]')) japanese.hidden = !settings.showJapanese;
    const russian = outlet.querySelector('[data-listening-translation]');
    if (russian) russian.hidden = !settings.showRussian;
    const notice = outlet.querySelector('[data-listening-preference-status]');
    if (notice && notice.textContent !== preferenceStatus) notice.textContent = preferenceStatus;
    const retry = outlet.querySelector('[data-listening-action="retry-preferences"]');
    if (retry) {
      const hide = !preferencesNeedRetry;
      const focused = hide && document.activeElement === retry;
      retry.hidden = hide;
      retry.setAttribute('aria-disabled', String(savingPreferences));
      if (focused && panel.open) {
        const setting = outlet.querySelector(`[data-listening-preference="${lastChangedSetting}"]`);
        (setting ?? rate)?.focus();
      }
    }
  }

  async function savePreferences() {
    const attemptContext = activeMode()?.attemptContext;
    if (!current() || !attemptContext || !savedPreferences || savingPreferences ||
        !preferenceEdits.size || preferenceProfileMismatch) return;
    const revision = savedPreferences.revision;
    const submitted = { profileId, attemptContext, revision, ...selectedPreferences() };
    savingPreferences = true;
    preferenceStatus = 'Сохраняем настройки аудирования…';
    syncPreferenceControls();
    try {
      const data = await request(preferencesPath, { ...network(), method: 'PUT',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(submitted) });
      if (!current()) return;
      if (data?.profileId !== profileId) throw Object.assign(new Error('Открыт другой профиль.'), { status: 409 });
      if (!validPreferences(data.preferences) || data.preferences.revision < revision || !samePreferences(data.preferences, submitted)) {
        throw new Error('Сервер не подтвердил сохранение настроек.');
      }
      savedPreferences = data.preferences;
      removeConfirmedPreferences();
      preferencesNeedRetry = false;
      preferenceStatus = 'Настройки аудирования сохранены.';
    } catch (exception) {
      if (!current()) return;
      if (exception.status === 409 && validPreferences(exception.preferences) && exception.preferences.revision >= revision) {
        const previousRate = playbackRate();
        savedPreferences = exception.preferences;
        removeConfirmedPreferences();
        if (previousRate !== playbackRate()) stopPlayback();
        preferencesNeedRetry = preferenceEdits.size > 0;
        preferenceStatus = preferencesNeedRetry
          ? 'Настройки аудирования изменились в другой вкладке. Можно сохранить ваш выбор ещё раз.'
          : 'Настройки аудирования обновлены.';
      } else if (exception.status === 409 && !exception.preferences) {
        preferencesNeedRetry = false;
        preferenceProfileMismatch = true;
        preferenceStatus = exception.code === 'stale_session' ? 'Сессия аудирования обновилась. Откройте настройки ещё раз.' :
          'Открыт другой профиль. Обновите страницу для сохранения настроек.';
      } else {
        preferencesNeedRetry = true;
        preferenceStatus = 'Настройки аудирования не сохранились. Можно повторить сохранение.';
      }
    } finally {
      savingPreferences = false;
      if (current()) {
        remember();
        syncPreferenceControls();
        if (!preferencesNeedRetry && !preferenceProfileMismatch && preferenceEdits.size) void savePreferences();
      }
    }
  }

  function changePreference(key, value) {
    if (preferenceProfileMismatch) {
      syncPreferenceControls();
      return;
    }
    lastChangedSetting = key;
    if (savedPreferences) {
      preferenceEdits.set(key, value);
      if (!savingPreferences) {
        removeConfirmedPreferences();
        if (!preferenceEdits.size) {
          preferencesNeedRetry = false;
          preferenceStatus = '';
        }
      }
    } else if (Object.hasOwn(preferenceFlags, key)) legacyPreferences[key] = value;
    else legacyPreferences.rates[key] = value;
    remember();
    syncPreferenceControls();
    if (!preferencesNeedRetry) void savePreferences();
  }

  function restorePending(key, catalog, stored) {
    const item = currentItem(catalog);
    if (!stored || !item || item.feedback || !catalog.heard.has(item.id) ||
        stored.attemptContext !== catalog.attemptContext || stored.attemptRevision !== item.attemptRevision ||
        stored.profileId !== profileId || stored.version !== catalog.version ||
        stored.itemId !== item.id || !uuid.test(stored.requestId ?? '')) return;
    const value = isChoice(key) ? stored.optionId : stored.answer;
    if (!validAnswer(item, value, key)) return;
    catalog.pending = { profileId, attemptContext: stored.attemptContext, attemptRevision: stored.attemptRevision,
      version: catalog.version, itemId: item.id, requestId: stored.requestId,
      ...(isChoice(key) ? { optionId: value } : { answer: value }) };
    catalog.drafts.set(item.id, value);
  }

  function feedbackContent(value) {
    const expected = expectedLabel(value);
    const style = value.correct === null ? ' sensei-listening-neutral' : value.correct ? '' : ' incorrect';
    const heading = value.correct === null ? 'Сверьте с разбором' : value.correct ? 'Верно' : 'Разберём ответ';
    const comparisonAction = mode === 'colloquial' ? 'form' : mode === 'noise' ? 'clean' : null;
    return `<div id="sensei-listening-result" class="feedback${style}" tabindex="-1">
      <p class="feedback-title">${heading}</p>
      ${assessmentDetails(value.assessment, escape)}
      ${isChoice(mode) && expected ? `<p>${escape(expected)}</p>` : ''}
      ${hasExplanation(mode) ? `<p data-listening-expected><strong>Ожидаемый смысл</strong> ${escape(expected)}</p>` : ''}
      <p>${escape(value.explanation)}</p>
      <fieldset class="sensei-listening-preferences">
        <legend class="sr-only">Расшифровка и перевод</legend>
        ${Object.entries(preferenceFlags).filter(([key]) => key !== 'showRussian' || isText(value.translation)).map(([key, label]) =>
          `<label><input type="checkbox" data-listening-preference="${key}">${escape(label)}</label>`).join('')}
      </fieldset>
      <p class="sensei-listening-transcript" data-listening-japanese lang="ja" hidden>${escape(value.transcript)}</p>
      ${mode === 'colloquial' ? `<p data-listening-japanese hidden>Сокращённая форма <span lang="ja">${escape(value.form.short)}</span><br>
        Полная форма <span lang="ja">${escape(value.form.full)}</span></p>` : ''}
      ${isText(value.translation) ? `<p data-listening-translation lang="ru" hidden><strong>Перевод</strong> ${escape(value.translation)}</p>` : ''}
      ${comparisonAction ? `<div class="sensei-listening-actions">
        ${button(comparisonAction, comparisonLabels[comparisonAction].play)}</div>` : ''}
      ${mode === 'retell' ? `<h4 id="sensei-listening-criteria-title">Детали пересказа</h4>
        <ul class="sensei-listening-criteria" data-listening-criteria aria-labelledby="sensei-listening-criteria-title">
          ${value.criteria.map((criterion, index) => `<li data-listening-criterion-status="${criterion.status}">
            <p><strong>${escape(criterion.label)}</strong></p>
            <p>${criterionLabels[criterion.status]}</p>
            <p>${escape(criterion.expected)}</p>
            <button type="button" class="button outline" data-listening-action="segment" data-listening-criterion="${index}">
              Прослушать фрагмент
            </button>
          </li>`).join('')}
        </ul>` : ''}
      ${feedbackSource ? feedbackSource(value.source) : value.source?.title ? `<details class="feedback-source">
        <summary>Источник задания</summary>
        <p>${escape(value.source.title)}</p>
      </details>` : ''}
    </div>`;
  }

  function buttonsState() {
    const catalog = activeMode();
    const item = currentItem();
    if (!item) return;
    const playing = Boolean(playback);
    const samplePlaying = playback?.kind === 'sample';
    const play = outlet.querySelector('[data-listening-action="play"]');
    const stop = outlet.querySelector('[data-listening-action="stop"]');
    play.hidden = samplePlaying;
    play.disabled = busy;
    stop.hidden = !samplePlaying;
    play.textContent = catalog.heard.has(item.id) || item.feedback ? 'Прослушать ещё раз' : 'Прослушать';
    for (const control of outlet.querySelectorAll('[data-listening-criterion]')) {
      const criterion = item.feedback.criteria[Number(control.dataset.listeningCriterion)];
      const label = playback?.trigger === control ? 'Остановить фрагмент' : 'Прослушать фрагмент';
      control.textContent = label;
      control.setAttribute('aria-label', `${label} «${criterion.label}»`);
    }
    for (const [action, labels] of Object.entries(comparisonLabels)) {
      const comparison = outlet.querySelector(`[data-listening-action="${action}"]`);
      if (comparison) comparison.textContent = playback?.trigger === comparison ? labels.stop : labels.play;
    }
    const status = outlet.querySelector('.sensei-listening-status');
    status.textContent = playing ? playback.kind === 'segment' ? 'Воспроизводится фрагмент.' : 'Воспроизводится аудио.' :
      item.feedback || catalog.heard.has(item.id) ? '' : 'Прослушайте запись до конца, чтобы отправить ответ.';
    outlet.querySelector('.sensei-listening-media-error').textContent = mediaError;
    const submit = outlet.querySelector('button[type="submit"]');
    if (submit) submit.disabled = composing || Boolean(catalog.pending) || !catalog.heard.has(item.id) ||
      !validAnswer(item, catalog.drafts.get(item.id));
  }

  function answerForm(item, catalog) {
    const draft = catalog.drafts.get(item.id) ?? '';
    const disabled = catalog.pending ? ' disabled' : '';
    const settings = modeSettings[preferenceMode(mode)];
    const answer = !isChoice(mode) ? `<label for="sensei-listening-${mode}">${settings.label}</label>
      <textarea id="sensei-listening-${mode}" name="${mode}" rows="3" lang="${settings.lang}" maxlength="${answerLimit}"
        data-listening-written autocomplete="off" autocapitalize="off" spellcheck="false" required${disabled}></textarea>`
      : `<fieldset class="choices"${disabled}>
        <legend class="sr-only">Вариант ответа</legend>
        ${item.options.map(option => `<label class="choice">
          <input type="radio" name="option" value="${escape(option.id)}"${draft === option.id ? ' checked' : ''}>
          <span>${escape(option.label)}</span>
        </label>`).join('')}
      </fieldset>`;
    return `<form aria-labelledby="sensei-listening-prompt">
      ${answer}
      <div class="sensei-listening-actions">
        <button type="submit" class="button primary">${settings.submit}</button>
      </div>
    </form>`;
  }

  function recommendedExercise() {
    if (!isText(recommendation?.reason) || !catalogKeys.includes(recommendation.mode)) return null;
    const catalog = modes.get(recommendation.mode);
    if (!catalog || catalog.version !== recommendation.version) return null;
    const index = catalog.items.findIndex(item => item.id === recommendation.itemId && !item.feedback);
    if (index < 0) return null;
    return { catalog, index, mode: recommendation.mode, reason: recommendation.reason };
  }

  function canOpenRecommended(target) {
    if (!target || busy || activeMode()?.pending) return false;
    return !target.catalog.pending || target.catalog.pending.itemId === target.catalog.items[target.index].id;
  }

  function recommendationContent() {
    const target = recommendedExercise();
    if (!target) return '';
    return `<div class="sensei-listening-recommendation" data-listening-recommendation>
      <p>${escape(target.reason)}</p>
      <button type="button" class="button outline" data-listening-action="recommendation"${canOpenRecommended(target) ? '' : ' disabled'}>
        Открыть упражнение
      </button>
    </div>`;
  }

  function render(focus) {
    if (!current()) return;
    const catalog = activeMode();
    const item = currentItem();
    const message = error || (!busy && catalog?.pending ? 'Можно повторить отправку сохранённого ответа.' : '');
    const errorContent = message ? `<p class="form-error" id="sensei-listening-error" role="alert" tabindex="-1">${escape(message)}</p>` : '';
    if (item) {
      const { items, index, pending } = catalog;
      const afterFeedback = index + 1 < items.length ? 'Следующее задание' : 'Закрыть';
      const currentMode = preferenceMode(mode);
      const availableSets = Object.entries(choiceSets).filter(([key]) => modes.has(key));
      const availableModes = Object.entries(modeSettings).filter(([key]) => key === 'choice' ? availableSets.length : modes.has(key));
      const modeChoice = availableModes.length > 1 ? `<div class="sensei-listening-actions" role="group" aria-label="Режим аудирования">
        ${availableModes.map(([key, settings]) =>
          `<button type="button" class="button ${key === currentMode ? 'primary' : 'outline'}" aria-pressed="${key === currentMode}"
            data-listening-mode="${key}"${busy ? ' disabled' : ''}>${settings.title}</button>`).join('')}
      </div>` : '';
      const setControl = isChoice(mode) && availableSets.length > 1 ? `<div class="sensei-listening-select">
        <label for="sensei-listening-set">Набор заданий</label>
        <select id="sensei-listening-set"${busy ? ' disabled' : ''}>
          ${availableSets.map(([key, label]) => `<option value="${key}"${key === mode ? ' selected' : ''}>${label}</option>`).join('')}
        </select>
      </div>` : '';
      const rate = playbackRate();
      const rateControl = `<div class="sensei-listening-select">
        <label for="sensei-listening-rate">${modeSettings[currentMode].rate}</label>
        <select id="sensei-listening-rate">
          <option value="1"${rate === 1 ? ' selected' : ''}>1×</option>
          <option value="0.8"${rate === 0.8 ? ' selected' : ''}>0,8×</option>
        </select>
      </div>`;
      outlet.innerHTML = `${modeChoice}${setControl}${items.length > 1 ? `<div class="sensei-listening-select">
        <label for="sensei-listening-item">Задание</label>
        <select id="sensei-listening-item"${pending ? ' disabled' : ''}>
          ${items.map((choice, position) => `<option value="${position}"${position === index ? ' selected' : ''}>Задание ${position + 1}${choice.feedback ? ' · отвечено' : ''}</option>`).join('')}
        </select>
      </div>` : ''}${rateControl}
      <p id="sensei-listening-prompt" tabindex="-1">${escape(item.prompt)}</p>
      <div class="sensei-listening-actions">
        ${button('play', 'Прослушать')}${button('stop', 'Остановить')}
        ${!pending ? button('skip', item.feedback ? afterFeedback : 'Пропустить') : ''}
      </div>
      <p class="meta">${escape(item.audio.label)}</p>
      <p class="sensei-listening-status" role="status"></p>
      <p class="sensei-listening-media-error form-error" role="alert" tabindex="-1"></p>
      ${item.feedback ? feedbackContent(item.feedback) : answerForm(item, catalog)}
        ${busy && pending ? '<p role="status">Проверяем ответ…</p>' : ''}
        ${errorContent}
        ${pending && !busy ? button('retry', 'Повторить отправку') : ''}
        <p data-listening-preference-status role="status" class="meta"></p>
        <button type="button" class="button outline" data-listening-action="retry-preferences" hidden>Повторить сохранение настроек</button>
        ${recommendationContent()}`;
      const textarea = outlet.querySelector('[data-listening-written]');
      if (textarea) textarea.value = catalog.drafts.get(item.id) ?? '';
      buttonsState();
      syncPreferenceControls();
    } else {
      outlet.innerHTML = busy ? '<p role="status">Загружаем задания…</p>' :
        errorContent + (error && profileId ? button('reload', 'Загрузить ещё раз') : '');
    }
    if (focus && panel.open) outlet.querySelector(focus)?.focus();
  }

  async function load() {
    if (!current() || busy || modes.size) return;
    if (!profileId) {
      error = 'Аудирование доступно в локальном профиле.';
      render();
      return;
    }
    busy = true;
    error = '';
    render();
    try {
      const data = await request(path, network());
      if (!current()) return;
      verifyProfile(data);
      if (!isText(data.attemptContext) || !validCatalog(data, 'choice')) throw new Error('Сервер вернул неполные задания.');
      recommendation = data.recommendation ?? null;
      if (validPreferences(data.preferences)) savedPreferences = data.preferences;
      for (const key of catalogKeys) {
        const catalog = key === 'choice' ? data : data[key];
        if (catalog?.items?.length && (key === 'choice' || validCatalog(catalog, key))) {
          const { version, items } = catalog;
          modes.set(key, { version, items, attemptContext: data.attemptContext, index: 0, heard: new Set(), drafts: new Map() });
        }
      }
      if (modes.size) {
        if (!modes.has(mode)) mode = modes.has('choice') ? 'choice' : modes.keys().next().value;
        if (!modes.has(choiceMode)) choiceMode = [...modes.keys()].find(isChoice) ?? 'choice';
        restore();
        remember();
      } else {
        error = 'Пока нет доступных заданий.';
      }
    } catch (exception) {
      if (current()) error = exception.status ? exception.message : 'Не удалось загрузить задания аудирования.';
    } finally {
      busy = false;
      if (current()) {
        render();
        if (modes.size) void savePreferences();
      }
    }
  }

  function stopPlayback() {
    if (!playback) return;
    const job = playback;
    playback = null;
    job.controller.abort();
    job.audio.pause();
    job.audio.removeAttribute('src');
    job.audio.load();
    job.audio.remove();
    if (current()) buttonsState();
  }

  function playbackFailed(job) {
    if (playback !== job || !current()) return;
    const focus = job.trigger === document.activeElement || outlet.querySelector('[data-listening-action="stop"]') === document.activeElement;
    const failureMessages = {
      segment: 'Не удалось воспроизвести фрагмент. Попробуйте ещё раз.',
      form: 'Не удалось воспроизвести полную форму. Попробуйте ещё раз.',
      clean: 'Не удалось воспроизвести запись без шума. Попробуйте ещё раз.',
      sample: 'Не удалось воспроизвести запись. Попробуйте ещё раз или пропустите задание.',
    };
    mediaError = failureMessages[job.kind];
    stopPlayback();
    if (focus) outlet.querySelector('.sensei-listening-media-error').focus();
  }

  async function play(trigger) {
    const catalog = activeMode();
    const item = currentItem();
    if (!current() || !item || !panel.open || busy) return;
    const action = trigger.dataset.listeningAction;
    const kind = action === 'play' ? 'sample' : action;
    const clips = {
      sample: item.audio,
      form: item.feedback?.form?.audio,
      clean: item.feedback?.cleanAudio,
      segment: item.feedback?.criteria?.[Number(trigger.dataset.listeningCriterion)]?.audio,
    };
    const clip = clips[kind];
    if (!clip) return;
    if (playback?.trigger === trigger) {
      stopPlayback();
      return;
    }
    if (beforePlayback?.() === false) {
      mediaError = 'Остановите запись, чтобы прослушать задание.';
      buttonsState();
      return;
    }
    stopPlayback();
    mediaError = '';
    const active = kind === 'sample' && trigger === document.activeElement;
    const audio = document.createElement('audio');
    audio.preload = 'none';
    audio.hidden = true;
    audio.setAttribute('aria-label', clip.label);
    audio.defaultPlaybackRate = playbackRate();
    audio.playbackRate = audio.defaultPlaybackRate;
    audio.preservesPitch = true;
    const job = { audio, controller: new AbortController(), trigger, kind };
    const options = { signal: job.controller.signal };
    playback = job;
    audio.addEventListener('ended', () => {
      if (!current() || playback !== job || activeMode() !== catalog || currentItem() !== item) return;
      const focus = outlet.querySelector('[data-listening-action="stop"]') === document.activeElement;
      if (kind === 'sample' && !item.feedback) {
        catalog.heard.add(item.id);
        remember();
      }
      stopPlayback();
      if (focus) outlet.querySelector('[data-listening-action="play"]').focus();
    }, options);
    audio.addEventListener('error', () => playbackFailed(job), options);
    audio.src = clip.url;
    panel.append(audio);
    buttonsState();
    if (active) outlet.querySelector('[data-listening-action="stop"]').focus();
    try {
      await audio.play();
    } catch {
      playbackFailed(job);
    }
  }

  function choose(position) {
    const catalog = activeMode();
    if (catalog?.pending || !catalog?.items[position]) return;
    openExercise(mode, position, '#sensei-listening-prompt');
  }

  function skip() {
    if (!activeMode() || activeMode().pending) return;
    const { index, items } = activeMode();
    if (index + 1 < items.length) choose(index + 1);
    else {
      stopPlayback();
      panel.open = false;
      panel.querySelector('summary').focus();
    }
  }

  function chooseMode(next, focus) {
    if (busy || next === mode || !modes.has(next)) return;
    openExercise(next, modes.get(next).index, focus);
  }

  function openExercise(next, position, focus) {
    stopPlayback();
    mode = next;
    activeMode().index = position;
    if (isChoice(next)) choiceMode = next;
    composing = false;
    error = '';
    mediaError = '';
    remember();
    render(focus);
  }

  function openRecommendation() {
    const target = recommendedExercise();
    if (!canOpenRecommended(target)) return;
    if (mode === target.mode && activeMode().index === target.index) {
      outlet.querySelector('#sensei-listening-prompt').focus();
    } else openExercise(target.mode, target.index, '#sensei-listening-prompt');
  }

  function rememberAnswer(value) {
    const catalog = activeMode();
    const item = currentItem();
    if (!item || item.feedback || catalog.pending) return;
    catalog.drafts.set(item.id, value);
    remember();
    buttonsState();
  }

  async function send() {
    const catalog = activeMode();
    const item = currentItem();
    if (!current() || busy || composing || !item || item.feedback || !catalog.heard.has(item.id)) return;
    const value = catalog.drafts.get(item.id);
    if (!validAnswer(item, value)) return;
    const { version } = catalog;
    catalog.pending ??= { profileId, version, attemptContext: catalog.attemptContext, attemptRevision: item.attemptRevision,
      itemId: item.id, requestId: crypto.randomUUID(),
      ...(isChoice(mode) ? { optionId: value } : { answer: value }) };
    const submitted = catalog.pending;
    busy = true;
    error = '';
    remember();
    stopPlayback();
    render();
    let focus = '#sensei-listening-result';
    try {
      const data = await request(path, { ...network(), method: 'POST',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(submitted) });
      if (!current()) return;
      verifyProfile(data);
      if (data.version !== version || data.itemId !== item.id || !validFeedback(data.feedback, mode)) {
        throw new Error('Сервер не подтвердил результат.');
      }
      catalog.pending = null;
      catalog.heard.delete(item.id);
      catalog.drafts.delete(item.id);
      item.feedback = data.feedback;
      recommendation = data.recommendation ?? null;
      remember();
    } catch (exception) {
      if (!current()) return;
      if (exception.status && exception.status < 500) {
        catalog.pending = null;
        if (exception.status !== 400) {
          const conflict = exception.status === 409;
          const otherProfile = exception.profileMismatch || exception.code === 'profile_changed';
          if (conflict && !otherProfile) remember();
          else clearSaved();
          modes.clear();
          if (conflict && !exception.profileMismatch) void profileChanged?.();
        } else remember();
        error = exception.message;
        focus = '#sensei-listening-error';
      } else {
        error = 'Подтверждение потеряно. Можно повторить отправку.';
        focus = '[data-listening-action="retry"]';
      }
    } finally {
      busy = false;
      if (current()) render(focus);
    }
  }

  panel.addEventListener('toggle', () => {
    if (panel.open) void load();
    else stopPlayback();
  }, events);
  panel.addEventListener('change', event => {
    const control = event.target;
    const preference = control.dataset.listeningPreference;
    if (control.id === 'sensei-listening-item') choose(Number(control.value));
    else if (control.id === 'sensei-listening-set' && isChoice(control.value)) chooseMode(control.value, '#sensei-listening-set');
    else if (control.id === 'sensei-listening-rate' && validRate(Number(control.value))) {
      stopPlayback();
      mediaError = '';
      buttonsState();
      changePreference(preferenceMode(mode), Number(control.value));
    } else if (Object.hasOwn(preferenceFlags, preference)) changePreference(preference, control.checked);
    else if (control.name === 'option' && control.checked) rememberAnswer(control.value);
  }, events);
  panel.addEventListener('compositionstart', event => {
    if (!event.target.matches('[data-listening-written]')) return;
    composing = true;
    buttonsState();
  }, events);
  panel.addEventListener('compositionend', event => {
    if (!event.target.matches('[data-listening-written]')) return;
    composing = false;
    rememberAnswer(event.target.value);
  }, events);
  panel.addEventListener('input', event => {
    if (!event.target.matches('[data-listening-written]')) return;
    if (event.isComposing || composing) {
      composing = true;
      buttonsState();
    } else rememberAnswer(event.target.value);
  }, events);
  panel.addEventListener('click', event => {
    const requestedMode = event.target.closest('[data-listening-mode]')?.dataset.listeningMode;
    if (requestedMode) {
      chooseMode(requestedMode === 'choice' ? choiceMode : requestedMode, `[data-listening-mode="${requestedMode}"]`);
      return;
    }
    const control = event.target.closest('[data-listening-action]');
    const action = control?.dataset.listeningAction;
    if (action === 'play' || action === 'segment' || Object.hasOwn(comparisonLabels, action)) void play(control);
    else if (action === 'stop') {
      stopPlayback();
      outlet.querySelector('[data-listening-action="play"]').focus();
    } else if (action === 'skip') skip();
    else if (action === 'recommendation') openRecommendation();
    else if (action === 'reload') void load();
    else if (action === 'retry') void send();
    else if (action === 'retry-preferences') void savePreferences();
  }, events);
  panel.addEventListener('submit', event => {
    if (event.target.closest('.sensei-listening') !== panel) return;
    event.preventDefault();
    if (composing || activeMode()?.pending) return;
    if (!isChoice(mode)) rememberAnswer(new FormData(event.target).get(mode));
    void send();
  }, events);
  if (directMode) {
    panel.open = true;
    void load();
  }
  return {
    stopPlayback,
    close() {
      controller.abort();
      stopPlayback();
      panel.remove();
    },
  };
}
