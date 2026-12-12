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
const changed = 'Подготовка обновилась. Проверьте текущий шаг.';
const integer = value => Number.isSafeInteger(value) && value >= 0;
const text = value => typeof value === 'string';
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

export function mountLessonPreparation(root, { topicId, title, continueHref, continueLabel = 'Перейти к уроку',
  origin, profileId, request, escape, sessionContext, refreshSession }) {
  const life = new AbortController();
  const { signal } = life;
  const current = () => !signal.aborted && root.isConnected;
  const requestSignal = () => AbortSignal.any([signal, AbortSignal.timeout(10000)]);
  const path = endpoint + '?' + new URLSearchParams({ topic: topicId });
  const destination = text(continueHref) && continueHref.startsWith('#/') ? continueHref : '#/today';
  let view, accepted, pending, stopAudio, loadedSessionContext;
  let busy = false;
  let confirmSkip = false;
  let heard = false;
  let draft = '';
  let error = '';
  let notice = '';

  function actions() {
    return view?.actions.filter(action => stepActions[view.step].includes(action)) ?? [];
  }

  function button(action, label, style = 'outline', disabled = false, type = 'button') {
    return `<button class="button ${style}" type="${type}" data-preparation-action="${action}"${disabled ? ' disabled' : ''}>
      ${label}</button>`;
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

  function useView(data) {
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
    if (!sameQuestion) {
      heard = false;
      draft = '';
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
        return { data, context };
      };
      let snapshot = await read(refresh).catch(failure => {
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
      useView(data);
      loadedSessionContext = context;
      notice = message;
    } catch {
      if (!current()) return;
      view = undefined;
      error = 'Не удалось загрузить подготовку. Попробуйте ещё раз.';
    } finally {
      busy = false;
      if (current()) render(focus);
    }
  }

  async function send(action, answer) {
    if (!current() || busy || !view || !pending && !actions().includes(action)) return;
    if (loadedSessionContext !== sessionContext?.()) {
      view = pending = undefined;
      confirmSkip = false;
      heard = false;
      draft = '';
      await load(true, changed);
      return;
    }
    if (!pending) {
      const { attemptContext, version, revision, itemId } = view;
      pending = JSON.stringify({ topicId, profileId, attemptContext, version, revision, itemId,
        requestId: crypto.randomUUID(), action, ...(origin ? { origin } : {}),
        ...(action === 'answer' ? { answer, ...(view.question.audio && heard ? { heard: true } : {}) } : {}) });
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
      useView(data);
      pending = undefined;
    } catch (failure) {
      if (!current()) return;
      refreshProfile = loadedSessionContext !== sessionContext?.() || ['profile_changed', 'stale_session'].includes(failure.code) ||
        [401, 403].includes(failure.status);
      reload = refreshProfile || failure.status === 409;
      if (reload) {
        view = pending = undefined;
        heard = false;
        draft = '';
      } else if (failure.status >= 400 && failure.status < 500) {
        pending = undefined;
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

  root.addEventListener('click', event => {
    const control = event.target.closest('[data-preparation-action]');
    if (!control || control.disabled || busy) return;
    const action = control.dataset.preparationAction;
    if (action === 'reload') void load();
    else if (action === 'retry' && pending) void send();
    else if (action === 'skip-phase' && actions().includes(action) && !pending) {
      confirmSkip = true;
      render(true);
    } else if (action === 'cancel-skip' && confirmSkip) cancelSkip();
    else if (action === 'confirm-skip' && confirmSkip) void send('skip-phase');
    else if (['next', 'skip', 'repeat'].includes(action) && !pending && !confirmSkip) void send(action);
  }, { signal });
  root.addEventListener('input', event => {
    if (event.target.name === 'answer') draft = event.target.value;
  }, { signal });
  root.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !confirmSkip) return;
    event.preventDefault();
    cancelSkip();
  }, { signal });
  root.addEventListener('submit', event => {
    if (!event.target.matches('[data-preparation-answer]')) return;
    event.preventDefault();
    if (busy || pending || confirmSkip || view?.step !== 'question' || view.question.audio != null && !heard) return;
    draft = new FormData(event.target).get('answer');
    if (text(draft) && draft.trim()) void send('answer', draft);
  }, { signal });
  if (profileId) void load(false);
  else render();
  return () => {
    life.abort();
    stopAudio?.();
  };
}
