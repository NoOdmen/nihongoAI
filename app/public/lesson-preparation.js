import { createAnswerDraft } from './answer-draft.js';
import { lessonAudioButton, lessonText } from './lesson-sound.js';

const endpoint = 'lesson-preparation';
const phases = { words: 'Слова', kanji: 'Кандзи', complete: 'Итоги подготовки' };
const feedbackLabels = { correct: 'Верно', review: 'Сверьте ответ', skipped: 'Задание пропущено' };
const stepActions = {
  study: ['next', 'skip-phase'], question: ['answer', 'skip', 'skip-phase'],
  feedback: ['next', 'skip-phase'], summary: ['repeat'],
};
const labels = { next: 'Дальше', answer: 'Проверить', skip: 'Пропустить задание', repeat: 'Повторить подготовку' };
const statLabels = { answered: 'Ответов', correct: 'Верных', review: 'Для сверки', skipped: 'Пропусков' };
const audioPath = /^\/audio\/[a-z0-9][a-z0-9-]*\.mp3$/u;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const changed = 'Подготовка обновилась. Проверьте текущий шаг.';
const integer = value => Number.isSafeInteger(value) && value >= 0;
const text = value => typeof value === 'string';
const writtenQuestion = data => data?.step === 'question' && data.question?.kind === 'input' && !data.question.audio;
const japanese = value => /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(value) && !/\p{Script=Cyrillic}/u.test(value)
  ? ' lang="ja"' : '';

function validCard(card) {
  return ['term', 'reading', 'meaning', 'example', 'translation'].every(key => text(card?.[key])) &&
    Array.isArray(card.kanji) && card.kanji.every(item =>
      ['character', 'reading', 'meaning'].every(key => text(item?.[key])));
}

function validQuestion(question) {
  return text(question?.prompt) && (question.kind === 'input' || question.kind === 'choice' &&
    Array.isArray(question.options) && question.options.length > 1 && question.options.every(text));
}

function validView(data) {
  return Object.hasOwn(phases, data?.phase) && Object.hasOwn(stepActions, data.step) &&
    (data.phase === 'complete') === (data.step === 'summary') &&
    text(data.version) && Boolean(data.version) && text(data.attemptContext) && Boolean(data.attemptContext) &&
    text(data.itemId) && Boolean(data.itemId) && integer(data.revision) && integer(data.position) && integer(data.total) &&
    data.position <= data.total && Array.isArray(data.actions) &&
    (data.step !== 'summary' || Object.keys(statLabels).every(key => integer(data.stats?.[key]))) &&
    (data.step !== 'study' || validCard(data.card)) &&
    (data.step !== 'question' || validQuestion(data.question)) &&
    (data.step !== 'feedback' || Object.hasOwn(feedbackLabels, data.feedback?.status));
}

function draftScope({ version, attemptContext, itemId, revision }) {
  return JSON.stringify([version, attemptContext, itemId, revision]);
}

function preparationDrafts(profileId, topicId) {
  const prefix = 'nihongo-preparation-draft:' + JSON.stringify([profileId, topicId]) + ':';
  function list() {
    try {
      const entries = [];
      for (let index = 0; index < localStorage.length; index++) {
        const key = localStorage.key(index);
        if (!key?.startsWith(prefix)) continue;
        try {
          const value = JSON.parse(localStorage.getItem(key));
          if (text(value?.scope) && text(value.answer) && value.answer.length <= 240 && integer(value.order)) {
            entries.push({ ...value, key });
          }
        } catch { /* Ignore malformed local data. */ }
      }
      return entries.sort((a, b) => b.order - a.order || b.key.localeCompare(a.key));
    } catch { return []; }
  }
  function remove(entry) {
    try { if (entry?.key.startsWith(prefix)) localStorage.removeItem(entry.key); } catch { /* Storage is optional. */ }
  }
  function unlock(entry) {
    if (!entry?.retry) return entry;
    try {
      const { key, retry, ...value } = entry;
      if (!localStorage.getItem(key)) return undefined;
      localStorage.setItem(key, JSON.stringify(value));
      return { ...value, key };
    } catch { return undefined; }
  }
  function save(scope, answer, { archived = false, retry, sync, kind = 'written', order = (list()[0]?.order ?? 0) + 1 } = {}) {
    try {
      const value = { scope, answer, archived, kind, retry, sync, order };
      // Each write owns its key. A late acknowledgement can only remove its exact record.
      const key = prefix + crypto.randomUUID();
      localStorage.setItem(key, JSON.stringify(value));
      // Keep two recent steps for continuation and one independent copy-only slot.
      // A late conflict only changes the copy-only slot.
      const kept = new Set();
      const limit = archived ? 1 : 2;
      for (const entry of list()) {
        if (Boolean(entry.archived) !== archived) continue;
        if (kept.size === limit || kept.has(entry.scope)) remove(entry);
        else kept.add(entry.scope);
      }
      return localStorage.getItem(key) ? { ...value, key } : undefined;
    } catch { return undefined; }
  }
  return { list, remove, unlock, save };
}

async function originFingerprint(origin) {
  if (!origin) return '';
  try {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(origin));
    return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
  } catch { return null; }
}

export function mountLessonPreparation(root, { topicId, title, continueHref, continueLabel = 'Перейти к уроку',
  origin, profileId, request, escape, sessionContext, refreshSession }) {
  const life = new AbortController();
  const { signal } = life;
  const current = () => !signal.aborted && root.isConnected;
  const requestSignal = () => AbortSignal.any([signal, AbortSignal.timeout(10000)]);
  const path = endpoint + '?' + new URLSearchParams({ topic: topicId });
  const destination = text(continueHref) && continueHref.startsWith('#/') ? continueHref : '#/today';
  const drafts = preparationDrafts(profileId, topicId);
  const originHash = originFingerprint(origin);
  let view, accepted, pending, stopAudio, loadedSessionContext, sharedDraft, hiddenDraftKey;
  let copyOnlyRemote = '';
  let busy = false;
  let confirmSkip = false;
  let heard = false;
  let composing = false;
  let imeEnter = false;
  let imeEnterTimer;
  let refreshAfterComposition = false;
  let draft = '';
  let draftEntry;
  let previousDraft = '';
  let previousAlternative = '';
  let canCopyWithoutView = false;
  let fingerprint;
  let error = '';
  let notice = '';

  function actions() {
    return view?.actions.filter(action => stepActions[view.step].includes(action)) ?? [];
  }

  function button(action, label, style = 'outline', disabled = false, type = 'button') {
    return `<button class="button ${style}" type="${type}" data-preparation-action="${action}"${disabled ? ' disabled' : ''}>
      ${label}</button>`;
  }

  function draftStatus() {
    if (!draft) return '';
    return draftEntry ? 'Черновик сохранён в этом браузере.' : 'Черновик доступен в этой вкладке.';
  }

  function currentDraftText() {
    return (pending && JSON.parse(pending).answer) ?? sharedDraft?.textForCopy() ?? draft;
  }

  function previousDraftContent() {
    return `<details class="feedback-source" data-preparation-previous-draft open>
      <summary>Прежний текст ответа</summary>
      <textarea readonly rows="2" lang="ja" aria-label="Прежний текст ответа">\n${escape(previousDraft)}</textarea>
      ${button('copy-draft', 'Скопировать текст')}
      ${previousAlternative ? `<textarea readonly rows="2" lang="ja" aria-label="Другой прежний ответ"
        data-preparation-other-answer>\n${escape(previousAlternative)}</textarea>
        ${button('copy-other-draft', 'Скопировать другой текст')}` : ''}
      <p class="meta" role="status" data-preparation-copy-status></p>
    </details>`;
  }

  function cardContent(card, phase) {
    const { term, reading, meaning, example, translation, kanji } = card;
    const readings = kanji.length ? `<ul class="lesson-preparation-kanji" aria-label="Кандзи и чтения в слове">
      ${kanji.map(item => `<li><div class="lesson-preparation-item">
        <strong class="lesson-preparation-character" lang="ja">${lessonText(item.character, { sentence: false, reading: item.reading })}</strong>
        ${lessonAudioButton(item.character, item.reading, 'kanji')}</div>
        <p><span lang="ja">${escape(item.reading)}</span> · ${escape(item.meaning)}</p></li>`).join('')}
    </ul>` : '';
    const word = `<div class="lesson-preparation-word">
      <div class="lesson-preparation-item"><h3 lang="ja">${lessonText(term, { sentence: false, reading })}</h3>
        ${lessonAudioButton(term, reading)}</div>
      ${reading && reading !== term ? `<p lang="ja">${escape(reading)}</p>` : ''}
      <p>${escape(meaning)}</p>
    </div>`;
    return `<article class="lesson-preparation-card" data-lesson-sound-zone>
      ${phase === 'kanji' ? readings + word : word}
      <div class="lesson-route-example">
        <p class="utterance-ja" lang="ja" data-glossary-text>${lessonText(example)}</p>
        <p class="translation">${escape(translation)}</p>
      </div>
      ${phase === 'words' ? readings : ''}
    </article>`;
  }

  function audioContent(audio, disabled) {
    if (!audioPath.test(audio)) return '<p class="form-error" role="status">Запись недоступна. Задание можно пропустить.</p>';
    return `<div class="lesson-preparation-audio">
      <audio preload="none" src="${escape(audio)}" hidden></audio>
      ${button('play', heard ? 'Прослушать ещё раз' : 'Прослушать запись', 'outline', disabled)}
      <p class="meta">Озвучка VOICEVOX Nemo</p>
      <p class="meta" data-preparation-audio-status role="status">${heard ? 'Запись прослушана.' : 'Прослушайте запись до конца.'}</p>
    </div>`;
  }

  function questionContent(question) {
    const { kind, prompt, ja, options, audio } = question;
    const available = actions();
    const disabled = busy || Boolean(pending);
    const needsAudio = audio != null;
    const answerDisabled = disabled || needsAudio && !heard;
    const input = kind === 'choice' ? `<fieldset class="lesson-route-fields lesson-preparation-choices"${disabled ? ' disabled' : ''}>
      <legend>Выберите ответ</legend>
      ${options.map(option => `<label><input type="radio" name="answer" required value="${escape(option)}"${option === draft ? ' checked' : ''}>
        <span${japanese(option)}>${escape(option)}</span></label>`).join('')}
    </fieldset>` : `<label class="lesson-preparation-answer">Ваш ответ
      <input type="text" name="answer" lang="ja" autocomplete="off" spellcheck="false" maxlength="240" required
        value="${escape(draft)}"${disabled ? ' disabled' : ''}></label>`;
    return `<p id="lesson-preparation-prompt" tabindex="-1">${escape(prompt)}</p>
      ${!needsAudio && ja ? `<p class="prompt-ja" lang="ja">${escape(ja)}</p>` : ''}
      ${needsAudio ? audioContent(audio, disabled) : ''}
      <form data-preparation-answer aria-describedby="lesson-preparation-prompt">
        ${available.includes('answer') ? input : ''}
        ${writtenQuestion(view) && !pending ? '<div data-preparation-shared-draft></div>' :
          `<p class="meta" role="status" data-preparation-draft-status>${draftStatus()}</p>`}
        <div class="actions">
          ${available.includes('answer') ? button('answer', labels.answer, 'primary', answerDisabled, 'submit') : ''}
          ${available.includes('skip') ? button('skip', labels.skip, 'outline', disabled) : ''}
        </div>
      </form>`;
  }

  function stepContent() {
    if (!view) return '';
    const { card, feedback, phase, question, stats, step } = view;
    if (step === 'study') return cardContent(card, phase);
    if (step === 'question') return questionContent(question);
    if (step === 'feedback') {
      return `<div class="feedback"><h3 tabindex="-1">${feedbackLabels[feedback.status]}</h3>
        ${feedback.status !== 'skipped' && feedback.expected
          ? `<p>Образец ответа</p><p class="prompt-ja"${japanese(feedback.expected)}>${escape(feedback.expected)}</p>` : ''}
        ${feedback.status !== 'skipped' && feedback.explanation ? `<p>${escape(feedback.explanation)}</p>` : ''}
      </div>`;
    }
    return `<p>Результаты учебного закрепления. Проверка навыка проходит дальше по маршруту.</p>
      <dl class="lesson-preparation-stats">${Object.entries(statLabels).map(([key, label]) =>
        `<div><dt>${label}</dt><dd>${stats[key]}</dd></div>`).join('')}</dl>`;
  }

  function confirmation() {
    return `<section class="lesson-preparation-confirm" aria-labelledby="preparation-confirm-title">
      <h3 id="preparation-confirm-title" tabindex="-1">Пропустить раздел «${phases[view.phase]}»?</h3>
      <p>Пропуск сохранится в подготовке без зачёта раздела.</p>
      <div class="actions">
        ${button('cancel-skip', 'Вернуться к разделу', 'primary')}
        ${button('confirm-skip', 'Пропустить раздел')}
      </div>
    </section>`;
  }

  function render(focus = false, target) {
    stopAudio?.();
    stopAudio = undefined;
    const available = actions();
    const disabled = busy || Boolean(pending);
    const phase = view?.phase;
    const step = view?.step;
    const showPrevious = previousDraft && (view || !busy && canCopyWithoutView && loadedSessionContext === sessionContext?.());
    const heading = phase ? phases[phase] : 'Подготовка';
    const progressTitle = step === 'study' ? 'Карточка' : 'Задание';
    root.setAttribute('aria-busy', String(busy));
    root.innerHTML = `<section class="lesson-route-panel lesson-preparation" aria-label="${escape(title || 'Подготовка к уроку')}"
      ${['question', 'feedback'].includes(step) ? 'data-lesson-assessment' : ''}>
      <h2 tabindex="-1">${heading}</h2>
      ${view?.total ? `<p class="meta">${progressTitle} ${view.position} из ${view.total}</p>` : ''}
      ${text(view?.editionNotice) && view.editionNotice.trim()
        ? `<p class="lesson-preparation-edition" role="status">${escape(view.editionNotice)}</p>` : ''}
      ${confirmSkip ? confirmation() : stepContent()}
      ${showPrevious ? previousDraftContent() : ''}
      ${!profileId ? '<p>Подключитесь к локальному профилю, чтобы открыть подготовку.</p>' : ''}
      ${busy ? `<p role="status">${pending ? 'Сохраняем действие…' : 'Загружаем подготовку…'}</p>` : ''}
      ${notice ? `<p role="status" tabindex="-1">${escape(notice)}</p>` : ''}
      ${error ? `<p class="form-error" role="alert" tabindex="-1">${escape(error)}</p>` : ''}
      ${!confirmSkip ? `<div class="actions lesson-preparation-actions">
        ${step === 'summary' ? `<a class="button primary" href="${escape(destination)}">${escape(continueLabel)}</a>` : ''}
        ${available.includes('next') ? button('next', labels.next, 'primary', disabled) : ''}
        ${available.includes('repeat') ? button('repeat', labels.repeat, 'outline', disabled) : ''}
        ${available.includes('skip-phase') ? button('skip-phase', 'Пропустить раздел', 'outline', disabled) : ''}
        ${!busy && pending ? button('retry', 'Повторить отправку', 'primary') : ''}
        ${!busy && !pending && !view && profileId ? button('reload', 'Загрузить ещё раз', 'primary') : ''}
      </div>` : ''}
    </section>`;
    if (writtenQuestion(view) && !pending) {
      const field = root.querySelector('[data-preparation-answer] input[type="text"]');
      const panel = root.querySelector('[data-preparation-shared-draft]');
      if (field && panel) {
        sharedDraft ??= openSharedDraft(view);
        sharedDraft.attach(field, panel);
      }
    }
    if (step === 'question' && !confirmSkip) bindAudio();
    if (focus) {
      const byStep = { question: '#lesson-preparation-prompt', feedback: '.feedback h3' };
      const selector = error ? '[role="alert"]' : notice ? '[role="status"][tabindex]' :
        target ?? (confirmSkip ? '#preparation-confirm-title' : byStep[step] ?? 'h2');
      root.querySelector(selector)?.focus();
    }
  }

  function bindAudio() {
    const media = root.querySelector('audio');
    if (!media) return;
    const player = root.querySelector('[data-preparation-action="play"]');
    const status = root.querySelector('[data-preparation-audio-status]');
    const playLife = new AbortController();
    const events = { signal: playLife.signal };
    const audioCurrent = () => current() && !playLife.signal.aborted;
    let playSequence = 0;
    let started = false;
    const onError = () => {
      if (!audioCurrent()) return;
      status.textContent = 'Не удалось воспроизвести запись. Можно попробовать ещё раз или пропустить задание.';
      player.textContent = 'Прослушать ещё раз';
    };
    const pause = () => {
      if (media.paused) return;
      playSequence++;
      media.pause();
      player.textContent = 'Продолжить запись';
      status.textContent = 'Воспроизведение приостановлено.';
    };
    media.addEventListener('ended', event => {
      if (!event.isTrusted || !started || !media.ended || !audioCurrent()) return;
      heard = true;
      player.textContent = 'Прослушать ещё раз';
      status.textContent = 'Запись прослушана.';
      const submit = root.querySelector('[data-preparation-action="answer"]');
      if (submit && !busy && !pending) submit.disabled = false;
    }, events);
    media.addEventListener('error', onError, events);
    const doc = media.ownerDocument;
    doc?.addEventListener('visibilitychange', () => { if (doc.hidden) pause(); }, events);
    doc?.defaultView?.addEventListener('pagehide', pause, events);
    player.addEventListener('click', async event => {
      if (!event.isTrusted || busy || pending || !audioCurrent()) return;
      if (!media.paused) {
        pause();
        return;
      }
      const sequence = ++playSequence;
      try {
        player.textContent = 'Приостановить запись';
        status.textContent = 'Воспроизводится запись.';
        started = true;
        await media.play();
      } catch {
        if (sequence === playSequence) {
          started = false;
          onError();
        }
      }
    }, events);
    stopAudio = () => {
      playLife.abort();
      media.pause();
      media.removeAttribute('src');
      media.load();
    };
  }

  function requestBody(data, action, requestId, answer, listened, receipt) {
    const { attemptContext, version, revision, itemId } = data;
    return JSON.stringify({ topicId, profileId, attemptContext, version, revision, itemId,
      requestId, action, ...(origin ? { origin } : {}),
      ...(action === 'answer' ? { answer, ...(listened ? { heard: true } : {}), ...(receipt ? { draft: receipt } : {}) } : {}) });
  }

  function retryFingerprint(receipt) {
    // Older clients cannot replay a command that carries a shared draft receipt.
    return fingerprint !== null && receipt ? 'shared:' + fingerprint : fingerprint;
  }

  function canRestoreAnswer(data, entry) {
    const { question } = data;
    if (data.step !== 'question' || !question || entry.archived || entry.scope !== draftScope(data)) return false;
    if (question.kind === 'choice' && entry.answer && !question.options.includes(entry.answer)) return false;
    const retry = entry.retry;
    if (!retry) return writtenQuestion(data);
    const receipt = retry.receipt;
    const validReceipt = !receipt || writtenQuestion(data) && receipt.profileId === profileId &&
      receipt.itemId === data.itemId && receipt.attemptContext === data.attemptContext && uuid.test(receipt.writer) &&
      integer(receipt.revision) && integer(receipt.generation);
    return fingerprint !== null && retry.fingerprint === retryFingerprint(receipt) && uuid.test(retry.requestId) &&
      retry.heard === Boolean(question.audio) && validReceipt;
  }

  function restoreDraft(data, copyOnly) {
    const entries = drafts.list();
    const sameScope = entries.find(item => !item.archived && item.scope === draftScope(data));
    const entry = !copyOnly && canRestoreAnswer(data, sameScope ?? {}) ? sameScope : undefined;
    hiddenDraftKey = !entry ? sameScope?.key : undefined;
    if (!previousDraft) {
      const copy = entries.find(item => item !== entry && (item.answer || item.sync?.archivedLocal && item.sync.archived) &&
        (item.kind === 'written' || !item.kind && writtenQuestion(data) && item.scope === draftScope(data)));
      previousDraft = copy?.answer || copy?.sync?.archived || '';
      previousAlternative = copy?.sync?.archivedLocal && copy.sync.archived !== previousDraft ? copy.sync.archived : '';
    }
    const sameArchive = entries.find(item => item.archived && item.scope === draftScope(data));
    copyOnlyRemote = !entry && (copyOnly || hiddenDraftKey || sameArchive)
      ? sameScope?.answer || sameArchive?.answer || previousDraft : '';
    draft = entry?.answer ?? '';
    draftEntry = entry;
    const { retry } = entry ?? {};
    if (retry) pending = requestBody(data, 'answer', retry.requestId, draft, retry.heard, retry.receipt);
  }

  function localAlternative(answer) {
    const stored = draftEntry?.sync;
    const alternatives = [stored?.archivedLocal && stored.archived, sharedDraft?.localArchive()];
    return alternatives.find(text => text && text !== answer) ?? '';
  }

  function keepCopy(answer, alternative = '') {
    previousDraft = answer;
    previousAlternative = alternative;
    drafts.save(draftScope(view), answer, {
      archived: true, order: draftEntry?.order ?? 0,
      ...(alternative && { sync: { archived: alternative, archivedLocal: true } }),
    });
  }

  function archiveDraft() {
    const answer = currentDraftText();
    if (answer && writtenQuestion(view)) keepCopy(answer, localAlternative(answer));
    drafts.remove(draftEntry);
    draft = '';
    draftEntry = undefined;
  }

  function closeSharedDraft(flush) {
    sharedDraft?.close({ flush });
    sharedDraft = undefined;
  }

  function sharedDraftStore(data) {
    const scope = draftScope(data);
    const latest = () => drafts.list().find(entry => !entry.archived && entry.scope === scope);
    return {
      read() {
        const entry = latest();
        if (!entry || entry.retry || entry.key === hiddenDraftKey) return null;
        return { version: data.version, attemptContext: data.attemptContext, text: entry.answer,
          ...(entry.sync ?? { dirty: Boolean(entry.answer), revision: null, generation: null }) };
      },
      write(state, edit) {
        const entry = latest();
        if (!edit && entry && (entry.retry || entry.key === hiddenDraftKey)) return false;
        if (!state) {
          drafts.remove(entry);
          if (view === data) draftEntry = undefined;
          return true;
        }
        const { text: answer, version, attemptContext, ...sync } = state;
        if (sync.archived === answer) {
          delete sync.archived;
          delete sync.archivedLocal;
        }
        const saved = drafts.save(scope, answer, { sync });
        if (view === data && saved) draftEntry = saved;
        return Boolean(saved);
      },
    };
  }

  function openSharedDraft(data) {
    const appContext = loadedSessionContext;
    const draftRequest = async (path, options) => {
      try {
        if (appContext !== sessionContext?.()) throw Object.assign(new Error(), { status: 409, code: 'stale_session' });
        const result = await request(path, options);
        if (!current() || appContext !== sessionContext?.()) {
          throw Object.assign(new Error(), { status: 409, code: 'stale_session' });
        }
        return result;
      } catch (failure) {
        if ([401, 403].includes(failure.status)) {
          throw Object.assign(new Error(), { status: failure.status, code: 'profile_changed' });
        }
        throw failure;
      }
    };
    return createAnswerDraft({
      mode: 'preparation', profileId, lessonId: topicId, exerciseId: data.itemId,
      version: data.version, attemptContext: data.attemptContext,
    }, draftRequest, draft, {
      localStore: sharedDraftStore(data),
      copyOnlyRemote,
      onStale({ code }) {
        queueMicrotask(() => {
          if (!current() || view !== data || busy || pending || !sharedDraft?.unavailable()) return;
          archiveDraft();
          closeSharedDraft(false);
          canCopyWithoutView = code === 'stale_question' || !code;
          confirmSkip = false;
          view = undefined;
          void load(true, changed, ['stale_session', 'profile_changed'].includes(code));
        });
      },
    });
  }

  function useView(data, { sent = false, submittedAnswer = false, copyOnly = false } = {}) {
    if (!validView(data)) throw new Error();
    if (data.profileId !== profileId) throw Object.assign(new Error(), { status: 409, code: 'profile_changed' });
    if (data.topicId !== topicId) throw Object.assign(new Error(), { status: 409 });
    const sameContext = accepted?.attemptContext === data.attemptContext && accepted?.version === data.version;
    if (sameContext && data.revision < accepted.revision || pending && !sameContext) {
      throw Object.assign(new Error(), { status: 409 });
    }
    const sameQuestion = sameContext && view?.step === 'question' && data.step === 'question' &&
      view.itemId === data.itemId && view.revision === data.revision && view.phase === data.phase &&
      view.question.prompt === data.question.prompt && view.question.audio === data.question.audio;
    if (sent) pending = undefined;
    if (submittedAnswer) {
      const alternative = localAlternative(draft);
      if (alternative && writtenQuestion(view)) keepCopy(alternative);
      drafts.remove(draftEntry);
      draft = '';
      draftEntry = undefined;
    }
    if (!sameQuestion) {
      const unsubmitted = !submittedAnswer && writtenQuestion(view) && currentDraftText();
      if (unsubmitted) {
        previousDraft = unsubmitted;
        previousAlternative = localAlternative(unsubmitted);
      }
      closeSharedDraft(false);
      heard = false;
      restoreDraft(data, copyOnly);
    }
    accepted = view = data;
  }

  async function load(focus = true, message = '', refresh = false) {
    if (!profileId || !current() || busy || pending) return;
    busy = true;
    error = notice = '';
    render();
    try {
      let refreshed = false;
      const read = async (sync = false) => {
        if (sync && refreshSession) {
          refreshed = true;
          await refreshSession();
        }
        if (!current()) return {};
        const context = sessionContext?.();
        const data = await request(path, { cache: 'no-store', signal: requestSignal() });
        if (data?.profileId !== profileId || context !== sessionContext?.()) canCopyWithoutView = false;
        return { data, context };
      };
      let snapshot = await read(refresh).catch(failure => {
        if ([401, 403].includes(failure.status)) canCopyWithoutView = false;
        if (refreshed || !refreshSession || ![401, 403].includes(failure.status)) throw failure;
        return read(true);
      });
      if (!current()) return;
      const matchesSession = ({ data, context }) => data?.profileId === profileId && context === sessionContext?.();
      if (!matchesSession(snapshot) && !refreshed && refreshSession) {
        snapshot = await read(true);
        if (!current()) return;
        message = changed;
      }
      if (!matchesSession(snapshot)) throw new Error();
      const { data, context } = snapshot;
      fingerprint = await originHash;
      if (!current()) return;
      if (!matchesSession(snapshot)) throw new Error();
      useView(data, { copyOnly: Boolean(message) });
      loadedSessionContext = context;
      notice = message;
    } catch (failure) {
      if (!current()) return;
      if ([401, 403, 409].includes(failure.status)) canCopyWithoutView = false;
      view = undefined;
      error = 'Не удалось загрузить подготовку. Попробуйте ещё раз.';
    } finally {
      busy = false;
      if (current()) render(focus);
    }
  }

  async function send(action, answer) {
    if (!current() || busy || composing || imeEnter || !view || !pending && !actions().includes(action)) return;
    if (loadedSessionContext !== sessionContext?.()) {
      canCopyWithoutView = false;
      archiveDraft();
      closeSharedDraft(false);
      view = pending = undefined;
      confirmSkip = false;
      heard = false;
      await load(true, changed);
      return;
    }
    const submittedAnswer = pending ? JSON.parse(pending).action === 'answer' : action === 'answer';
    if (!pending) {
      const requestId = crypto.randomUUID();
      const listened = submittedAnswer && Boolean(view.question.audio) && heard;
      const rawReceipt = submittedAnswer && sharedDraft?.receipt();
      const receipt = rawReceipt ? { ...rawReceipt, itemId: view.itemId, attemptContext: view.attemptContext } : undefined;
      sharedDraft?.pause();
      pending = requestBody(view, action, requestId, answer, listened, receipt);
      if (submittedAnswer) {
        draft = answer;
        const sync = draftEntry?.answer === answer ? draftEntry.sync : undefined;
        draftEntry = drafts.save(draftScope(view), draft, { sync, kind: writtenQuestion(view) ? 'written' : 'submitted',
          retry: { requestId, fingerprint: retryFingerprint(receipt), heard: listened, receipt } });
      }
    }
    confirmSkip = false;
    busy = true;
    error = notice = '';
    render();
    let reload = false;
    let refreshProfile = false;
    try {
      const data = await request(endpoint, { method: 'POST', cache: 'no-store', signal: requestSignal(),
        headers: { 'Content-Type': 'application/json' }, body: pending });
      if (!current()) return;
      if (loadedSessionContext !== sessionContext?.()) throw Object.assign(new Error(), { status: 409, code: 'stale_session' });
      useView(data, { sent: true, submittedAnswer });
    } catch (failure) {
      if (!current()) return;
      refreshProfile = loadedSessionContext !== sessionContext?.() || ['profile_changed', 'stale_session'].includes(failure.code) ||
        [401, 403].includes(failure.status);
      reload = refreshProfile || failure.status === 409;
      if (reload) {
        archiveDraft();
        closeSharedDraft(false);
        canCopyWithoutView = !refreshProfile && ['preparation_changed', 'stale_draft'].includes(failure.code);
        view = pending = undefined;
        heard = false;
      } else if (failure.status >= 400 && failure.status < 500) {
        pending = undefined;
        if (submittedAnswer) {
          if (writtenQuestion(view)) draftEntry = drafts.unlock(draftEntry);
          else {
            drafts.remove(draftEntry);
            draftEntry = undefined;
          }
          closeSharedDraft(false);
        } else sharedDraft?.resume();
        error = 'Действие отклонено. Проверьте ответ и попробуйте ещё раз.';
      } else {
        error = 'Сервер не подтвердил действие. Можно повторить отправку.';
      }
    } finally {
      busy = false;
      if (current() && !reload) render(true);
    }
    if (reload) await load(true, changed, refreshProfile);
  }

  function cancelSkip() {
    confirmSkip = false;
    render(true, '[data-preparation-action="skip-phase"]');
  }

  function updateDraft(answer) {
    if (!view || view.step !== 'question' || busy || pending || confirmSkip || answer === draft) return;
    draft = answer.slice(0, 240);
    if (writtenQuestion(view)) draftEntry = drafts.save(draftScope(view), draft);
    const status = root.querySelector('[data-preparation-draft-status]');
    if (status && status.textContent !== draftStatus()) status.textContent = draftStatus();
  }

  function copyPrevious(alternative) {
    const field = root.querySelector(alternative ? '[data-preparation-other-answer]' : '[data-preparation-previous-draft] textarea');
    if (!field) return;
    field.focus();
    field.select();
    void root.ownerDocument?.defaultView?.navigator?.clipboard?.writeText(field.value).then(() => {
      const status = root.querySelector('[data-preparation-copy-status]');
      if (status && current()) status.textContent = 'Текст скопирован.';
    }).catch(() => {});
  }

  function refreshDraft() {
    if (composing || sharedDraft?.isComposing()) refreshAfterComposition = true;
    else if (!busy && !pending) void sharedDraft?.refresh();
  }

  const window = root.ownerDocument?.defaultView;
  window?.addEventListener('focus', refreshDraft, { signal });
  window?.addEventListener('pageshow', refreshDraft, { signal });

  root.addEventListener('click', event => {
    const control = event.target.closest('[data-preparation-action]');
    if (!control || control.disabled || busy) return;
    const action = control.dataset.preparationAction;
    if (action === 'copy-draft' || action === 'copy-other-draft') {
      copyPrevious(action === 'copy-other-draft');
      return;
    }
    if (composing || imeEnter) return;
    if (action === 'reload') void load();
    else if (action === 'retry' && pending) void send();
    else if (action === 'skip-phase' && actions().includes(action) && !pending) {
      confirmSkip = true;
      render(true);
    } else if (action === 'cancel-skip' && confirmSkip) cancelSkip();
    else if (action === 'confirm-skip' && confirmSkip) void send('skip-phase');
    else if (['next', 'skip', 'repeat'].includes(action) && !pending && !confirmSkip) void send(action);
  }, { signal });
  root.addEventListener('compositionstart', event => {
    if (event.target.name === 'answer') composing = true;
  }, { signal });
  root.addEventListener('compositionend', event => {
    if (event.target.name !== 'answer') return;
    composing = false;
    if (!sharedDraft) updateDraft(event.target.value);
    if (refreshAfterComposition) {
      refreshAfterComposition = false;
      refreshDraft();
    }
  }, { signal });
  root.addEventListener('input', event => {
    if (event.target.name === 'answer' && !sharedDraft && !composing && !event.isComposing) updateDraft(event.target.value);
  }, { signal });
  root.addEventListener('keydown', event => {
    const imeKey = event.keyCode === 229 || event.key === 'Enter' && (composing || event.isComposing);
    if (event.target.name === 'answer' && imeKey) {
      imeEnter = true;
      clearTimeout(imeEnterTimer);
      imeEnterTimer = setTimeout(() => { imeEnter = false; }, 0);
    }
    if (event.key !== 'Escape' || !confirmSkip) return;
    event.preventDefault();
    cancelSkip();
  }, { signal });
  root.addEventListener('submit', event => {
    if (!event.target.matches('[data-preparation-answer]')) return;
    event.preventDefault();
    if (busy || pending || composing || imeEnter || sharedDraft?.blocksSubmit() ||
        confirmSkip || view?.step !== 'question' || view.question.audio != null && !heard) return;
    const answer = new FormData(event.target).get('answer');
    if (text(answer) && answer.trim()) void send('answer', answer);
  }, { signal });
  if (profileId) void load(false);
  else render();
  return () => {
    life.abort();
    closeSharedDraft(!pending);
    clearTimeout(imeEnterTimer);
    stopAudio?.();
  };
}
