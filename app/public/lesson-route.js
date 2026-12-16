import { mountAnswerTimer } from './answer-timer.js';
import { createAnswerDraft } from './answer-draft.js';
import { assessmentDetails } from './answer-assessment.js';
import { lessonAudioButton, lessonText } from './lesson-sound.js';

const stages = [
  { title: 'Слова', steps: ['words', 'words-check'] },
  { title: 'Кандзи', steps: ['kanji', 'kanji-check'] },
  { title: 'Грамматика', steps: ['grammar', 'grammar-check'] },
  { title: 'Закрепление', steps: ['reinforcement'] },
];

const modes = {
  always: 'Всегда',
  unfamiliar: 'Только для незнакомых слов',
  'on-demand': 'По нажатию',
};

const feedbackLabels = {
  correct: 'Верно',
  incorrect: 'Разберём ответ',
  independent: 'Выполнено самостоятельно',
  assisted: 'Выполнено с помощью',
  review: 'Ответ сохранён для разбора',
};

const dateFormat = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short' });

export function lessonRouteStatus(progress, part) {
  const result = part === 'delayed' ? progress?.delayed : progress?.reinforcement;
  if (part === 'delayed' && result === 'independent') return 'Справился самостоятельно позже';
  return feedbackLabels[result] ?? '';
}

function termTokens(term, reading, wordId) {
  const kanji = /^(\p{Script=Han}+)([\p{Script=Hiragana}\p{Script=Katakana}ー]*)$/u.exec(term);
  if (!kanji || !reading?.endsWith(kanji[2])) return [{ text: term }];
  const yomigana = reading.slice(0, reading.length - kanji[2].length);
  return [{ text: kanji[1], reading: yomigana, wordId }, { text: kanji[2] }];
}

function showRuby(token, mode, known, revealed) {
  return token.reading && token.reading !== token.text && /\p{Script=Han}/u.test(token.text) &&
    (mode === 'always' ||
      (mode === 'unfamiliar' && !token.known && !known.has(token.wordId)) ||
      (mode === 'on-demand' && revealed));
}

function stepTitle(step) {
  return {
    intro: 'Маршрут урока',
    words: 'Новые слова',
    'words-check': 'Проверка слов',
    kanji: 'Кандзи из этих слов',
    'kanji-check': 'Проверка чтения',
    grammar: 'Грамматика',
    'grammar-check': 'Попробуйте применить правило',
    reinforcement: 'Самостоятельное закрепление',
    complete: 'Урок пройден',
    delayed: 'Отложенная проверка',
    'delayed-complete': 'Отложенная проверка завершена',
    'delayed-locked': 'Отложенная проверка',
  }[step];
}

function lessonStepList(step) {
  const activeStage = stages.findIndex(stage => stage.steps.includes(step));
  const current = step === 'complete' ? stages.length : activeStage;
  return `<ol class="lesson-route-stages" aria-label="Шаги урока">${stages.map(({ title }, index) =>
    `<li${index === current ? ' aria-current="step"' : ''}${index < current ? ' class="done"' : ''}>${title}</li>`
  ).join('')}</ol>`;
}

export function mountLessonRoute(root, { lesson, part, resume, profileId, attemptContext, request, escape, glossaryButton, feedbackSource,
  profileChanged, updateState, onAnswer, rememberFuriganaSnapshot, isCurrentScope, latestFuriganaMode }) {
  const params = new URLSearchParams({ lesson: lesson.id, part });
  const path = 'lesson-route?' + params;
  const controller = new AbortController();
  const view = { data: null, busy: false, error: '', draft: '', pending: null, revealed: new Set() };
  let sharedDraft;
  let sharedQuestion;
  const draftKey = JSON.stringify(['nihongo-lesson-draft', profileId, lesson.id, part]);
  function draftQuestion() {
    const { version, step, content } = view.data ?? {};
    return content?.question ? [version, step, content.question.id].join(':') : null;
  }
  function restoreDraft() {
    try {
      const saved = JSON.parse(sessionStorage.getItem(draftKey));
      if (saved?.question === draftQuestion() && !view.data.feedback && typeof saved.answer === 'string') {
        view.draft = saved.answer.slice(0, 240);
      }
    } catch { /* Tab storage can be unavailable. */ }
  }
  function saveDraft(clear = false) {
    try {
      const question = draftQuestion();
      if (!clear && question && view.draft) {
        sessionStorage.setItem(draftKey, JSON.stringify({ question, answer: view.draft.slice(0, 240) }));
      } else sessionStorage.removeItem(draftKey);
    } catch { /* Keep the answer in memory if tab storage is unavailable. */ }
  }
  let answerTiming;
  const current = () => !controller.signal.aborted && root.isConnected;
  const action = (name, label, style = 'primary') =>
    `<button class="button ${style}" type="button" data-route-action="${name}"${view.busy ||
      (view.pending && name !== 'retry') ? ' disabled' : ''}>${label}</button>`;
  const link = (href, label, style = 'outline') =>
    `<a class="button ${style}" href="${href}">${label}</a>`;
  const advance = label => `<div class="actions">${action('advance', label)}</div>`;
  const lessonHref = '#/lesson/' + encodeURIComponent(lesson.id);
  const date = value => value && Number.isFinite(Date.parse(value))
    ? `<time datetime="${escape(value)}">${escape(dateFormat.format(new Date(value)))}</time>` : '';

  function preferences() {
    return `<div class="lesson-route-preference">
      <label for="lesson-route-furigana">Фуригана</label>
      <select id="lesson-route-furigana" data-route-preference${view.pending ? ' disabled' : ''}>
        ${Object.entries(modes).map(([value, title]) =>
          `<option value="${value}"${value === view.data.mode ? ' selected' : ''}>${title}</option>`).join('')}
      </select>
    </div>`;
  }

  function phrase(tokens, revealed, knownIds) {
    return tokens.map(token => showRuby(token, view.data.mode, knownIds, revealed)
      ? `<ruby>${escape(token.text)}<rt>${escape(token.reading)}</rt></ruby>` : escape(token.text)).join('');
  }

  function studyPhrase(tokens, revealed, knownIds, sentence, reading) {
    const text = tokens.map(token => token.text).join('');
    return lessonText(text, { html: phrase(tokens, revealed, knownIds), sentence, reading });
  }

  function example(key, tokens, translation, knownIds, contextLabel = '', wordReading) {
    const demand = view.data.mode === 'on-demand';
    const revealed = view.revealed.has(key);
    return `<div class="lesson-route-example" data-lesson-sound-zone>
      <p class="utterance-ja" lang="ja" data-glossary-text>${studyPhrase(tokens, revealed, knownIds, !wordReading, wordReading)}${wordReading ? lessonAudioButton(contextLabel, wordReading) : ''}</p>
      <p class="translation" id="lesson-route-translation-${escape(key)}" data-glossary-text${demand && !revealed ? ' hidden' : ''}>${escape(translation)}</p>
      ${demand ? `<button class="lesson-route-reveal" type="button" data-route-reading="${escape(key)}"
        aria-expanded="${revealed}" aria-controls="lesson-route-translation-${escape(key)}"${contextLabel ?
          ` aria-label="${revealed ? 'Скрыть' : 'Показать'} чтение и перевод: ${escape(contextLabel)}"` : ''}>
        ${revealed ? 'Скрыть' : 'Показать'} чтение и перевод
      </button>` : ''}
    </div>`;
  }

  function words(content, known) {
    const cards = content.cards.map(card => {
      const localKnown = new Set(known);
      if (card.known) localKnown.add(card.id);
      const demand = view.data.mode === 'on-demand';
      const revealed = view.revealed.has(card.id);
      const tokens = card.tokens ?? termTokens(card.term, card.reading, card.id);
      return `<li class="lesson-route-card" data-lesson-sound-zone>
        <h3 lang="ja" data-glossary-text>${studyPhrase(tokens, revealed, localKnown, false, card.reading)}
          ${lessonAudioButton(card.term, card.reading)}</h3>
        <p data-glossary-text>${escape(card.meaning)}</p>
        ${(demand ? revealed : !localKnown.has(card.id) || view.data.mode === 'always') && card.term !== card.reading ?
          `<p class="meta" lang="ja" data-glossary-text>${escape(card.reading)}</p>` : ''}
        ${example(card.id, card.example, card.translation, localKnown, card.term)}
      </li>`;
    });
    return `<ul class="lesson-route-cards">${cards.join('')}</ul>
      <div class="actions">${action('advance', 'Проверить слова')}${glossaryButton()}</div>`;
  }

  function kanji(content, known) {
    const cards = content.cards.map(card => {
      const tokens = card.tokens ?? termTokens(card.term, card.wordReading, card.wordId);
      const revealed = view.revealed.has(card.id);
      const demand = view.data.mode === 'on-demand';
      const character = { text: card.character, reading: card.reading, wordId: card.wordId, known: card.known };
      const localKnown = new Set(known);
      if (card.known) localKnown.add(card.wordId);
      return `<li class="lesson-route-card" data-lesson-sound-zone>
        <h3 lang="ja" data-glossary-text>${studyPhrase([character], revealed, localKnown, false, card.reading)}
          ${lessonAudioButton(card.character, card.reading, 'kanji')}</h3>
        <p>${escape(card.meaning)}</p>
        ${!demand || revealed ? `<p class="meta">Чтение здесь <span lang="ja">${escape(card.reading)}</span></p>` : ''}
        ${example(card.id, tokens, card.wordMeaning ?? card.meaning, localKnown, card.term, card.wordReading)}
      </li>`;
    });
    return `<ul class="lesson-route-cards">${cards.join('')}</ul>
      <div class="actions">${action('advance', 'Проверить чтение')}${glossaryButton()}</div>`;
  }

  function readingQuestion(content) {
    const { question, index, total, canHint, hint } = content;
    const free = ['reinforcement', 'delayed'].includes(view.data.step);
    const showContinue = view.data.feedback && !(free && view.data.feedback.status === 'incorrect');
    const progress = Number.isInteger(index) && total > 1
      ? `<p class="meta">Задание ${index + 1} из ${total}</p>` : '';
    const options = question.kind === 'choice' ?
      `<fieldset class="choices"><legend class="sr-only">Вариант ответа</legend>${question.options.map(option =>
        `<label class="choice"><input type="radio" name="answer" value="${escape(option)}" required
          ${option === view.draft ? ' checked' : ''}><span>${escape(option)}</span></label>`
      ).join('')}</fieldset>` :
      `<label class="answer-label" for="lesson-route-answer">${free ? 'Ваш ответ на японском' : 'Ваш ответ'}</label>
      ${free ? `<textarea id="lesson-route-answer" name="answer" lang="ja" maxlength="240" rows="3" required>${escape(view.draft)}</textarea>` :
        `<input id="lesson-route-answer" name="answer" lang="ja" maxlength="240" autocomplete="off" value="${escape(view.draft)}" required>`}`;
    return `${progress}<p id="lesson-route-question">${escape(question.prompt)}</p>
      ${question.ja ? `<p class="prompt-ja" lang="ja">${escape(question.ja)}</p>` : ''}
      ${hint ? `<div class="lesson-route-hint" id="lesson-route-hint" tabindex="-1">
        ${hint.reading ? `<p class="utterance-ja" lang="ja">${escape(hint.reading)}</p>` : ''}
        ${hint.translation ? `<p>${escape(hint.translation)}</p>` : ''}
        ${hint.text ? `<p>${escape(hint.text)}</p>` : ''}
      </div>` : ''}
      ${showContinue ? advance('Продолжить') : `
        <form data-route-answer aria-labelledby="lesson-route-question">
          <fieldset class="lesson-route-fields"${view.pending ? ' disabled' : ''}>
            ${options}
            <div class="actions">
              <button class="button primary" type="submit">Проверить ответ</button>
              ${canHint && !hint ? action('hint', 'Подсказка', 'outline') : ''}
            </div>
          </fieldset>
        </form>`}`;
  }

  function feedback() {
    const result = view.data.feedback;
    if (!result) return '';
    const label = feedbackLabels[result.status];
    return `<div class="feedback${result.status === 'incorrect' ? ' incorrect' : ''}" id="lesson-route-feedback" tabindex="-1">
      <p class="feedback-title">${label}</p>
      ${assessmentDetails(result.assessment, escape)}
      ${result.explanation ? `<p>${escape(result.explanation)}</p>` : ''}
      ${feedbackSource(result.source)}
    </div>`;
  }

  function completed(progress) {
    const status = lessonRouteStatus(progress, part);
    const schedule = progress.dueAt && !progress.delayed
      ? `<p>Следующая проверка откроется ${date(progress.dueAt)}.</p>` : '';
    return `${!view.data.feedback && status ? `<p>${status}.</p>` : ''}${schedule}
      ${Array.isArray(progress.reviews) && progress.reviews.length ? `<details class="lesson-route-reviews">
        <summary>Ответы на разбор</summary>
        <ul>${progress.reviews.map(item => `<li><span lang="ja">${escape(item.answer)}</span> <small>${date(item.createdAt)}</small></li>`).join('')}</ul>
      </details>` : ''}
      <div class="actions">
        ${link(part === 'main' ? '#/today' : '#/transfers', part === 'main' ? 'К экрану «Сегодня»' : 'К отложенным проверкам', 'primary')}
        ${part === 'main' ? link('#/progress', 'К прогрессу') : link(lessonHref, 'К уроку')}
      </div>`;
  }

  function screen() {
    const { step, content, progress } = view.data;
    const known = new Set(content?.knownWordIds ?? progress?.knownWordIds ?? []);
    if (step === 'intro') return `<p>${escape(content.context)}</p>${advance('Начать урок')}`;
    if (step === 'words') return words(content, known);
    if (step === 'kanji') return kanji(content, known);
    if (step === 'grammar') return `<p class="lesson-route-explanation" data-lesson-sound-zone>${lessonText(content.explanation, { sentence: false })}</p>
      ${example('grammar', content.example, content.translation, known)}
      <div class="actions">${action('advance', 'Попробовать')}${glossaryButton()}</div>`;
    if (step === 'complete' || step === 'delayed-complete') return completed(progress);
    if (step === 'delayed-locked') return `<p>${progress.dueAt ? `Проверка откроется ${date(progress.dueAt)}.` :
      'Проверка появится в дневном плане после завершения урока.'}</p>
      <div class="actions">${link(lessonHref, 'К уроку', 'primary')}${link('#/today', 'К экрану «Сегодня»')}</div>`;
    return readingQuestion(content);
  }

  function closeAnswerTiming() {
    answerTiming?.timer.close();
    answerTiming = undefined;
  }

  function syncAnswerTiming() {
    if (!root.querySelector('[data-route-answer]')) {
      closeAnswerTiming();
      return;
    }
    if (view.pending?.action === 'answer') return;
    const { step, content, feedback } = view.data;
    const key = step + ':' + content.question.id;
    if (answerTiming?.key !== key) {
      closeAnswerTiming();
      // The form is replaced by local renders. The route root outlives those renders.
      answerTiming = { key, timer: mountAnswerTimer(root, root), awaitingInput: Boolean(feedback || content.hint) };
    }
    if (view.busy || view.pending || answerTiming.awaitingInput) answerTiming.timer.pause();
    else answerTiming.timer.resume();
  }

  function render(focus) {
    if (!current()) return;
    root.setAttribute('aria-busy', String(view.busy));
    const goal = root.previousElementSibling?.querySelector('.subheading');
    if (goal) {
      const learn = ['intro', 'words', 'kanji', 'grammar'].includes(view.data?.step);
      if (goal.hasAttribute('data-lesson-sound-zone') !== learn) {
        goal.toggleAttribute('data-lesson-sound-zone', learn);
        goal.innerHTML = learn ? lessonText(lesson.goal, { sentence: false }) : escape(lesson.goal);
      }
    }
    const error = `<p class="form-error" id="lesson-route-error" role="alert" tabindex="-1"${view.error ? '' : ' hidden'}>${escape(view.error)}</p>`;
    const format = view.format ? `<div id="lesson-route-format" class="rule" role="status" tabindex="-1">
      <strong>Проверьте запись</strong>${assessmentDetails(view.format, escape)}</div>` : '';
    const recovery = view.error ? `<div class="actions">${view.pending ? action('retry', 'Повторить отправку', 'outline') :
      action('reload', 'Загрузить ещё раз', 'outline')}</div>` : '';
    const draftConflict = view.conflictDraft ? `<details class="feedback-source" open>
      <summary>Текст из прежнего шага</summary>
      <textarea readonly rows="2" lang="ja" aria-label="Текст из прежнего шага">${escape(view.conflictDraft)}</textarea>
    </details>` : '';
    if (!view.data) {
      root.innerHTML = view.busy ? '<p role="status">Загружаем урок…</p>' : error + recovery + draftConflict;
    } else {
      const { step } = view.data;
      const teaching = ['words', 'kanji', 'grammar'].includes(step);
      root.innerHTML = `${part === 'main' ? lessonStepList(step) : ''}
        <section class="lesson-route-panel${teaching ? ' reading' : ''}" aria-labelledby="lesson-route-step">
          <div class="lesson-route-header">
            <h2 id="lesson-route-step" tabindex="-1">${stepTitle(step)}</h2>
            ${teaching ? preferences() : ''}
          </div>
          ${feedback()}${format}${screen()}${error}${recovery}${draftConflict}
          ${['intro', 'complete'].includes(step) ? `<a class="text-link lesson-route-classic" href="${lessonHref}?classic=1">Прежние упражнения урока</a>` : ''}
        </section>`;
    }
    const field = root.querySelector('#lesson-route-answer');
    const questionKey = field ? draftQuestion() : null;
    if (questionKey !== sharedQuestion) {
      sharedDraft?.close();
      sharedQuestion = questionKey;
      sharedDraft = questionKey ? createAnswerDraft({ profileId, attemptContext, mode: part === 'main' ? 'guided' : 'guided-delayed',
        lessonId: lesson.id, exerciseId: view.data.content.question.id, version: view.data.version }, request, view.draft) : null;
    }
    if (field && sharedDraft) {
      const panel = document.createElement('div');
      field.after(panel);
      sharedDraft.attach(field, panel);
    }
    syncAnswerTiming();
    if (focus) root.querySelector(focus)?.focus();
  }

  function validated(data) {
    if (data?.profileId !== profileId) {
      void profileChanged();
      throw Object.assign(new Error('Открыт другой профиль. Обновите урок.'), { status: 409, profileChanged: true });
    }
    if (!data.attemptContext || !Number.isSafeInteger(data.stateRevision) || data.lessonId !== lesson.id || data.part !== part || typeof data.version !== 'string' ||
        !stepTitle(data.step) || !Number.isInteger(data.revision) || !Object.hasOwn(modes, data.mode) ||
        !data.progress || (data.feedback && !Object.hasOwn(feedbackLabels, data.feedback.status))) {
      throw new Error('Сервер вернул неполные данные урока.');
    }
    return data;
  }

  async function load(focus = false) {
    if (!current() || view.busy) return;
    Object.assign(view, { data: null, error: '', busy: true, draft: '', pending: null, format: null });
    view.revealed.clear();
    render();
    let target = '#lesson-route-step';
    try {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]);
      const data = await request(path, { signal });
      if (!current()) return;
      validated(data);
      if (!isCurrentScope(data)) await profileChanged();
      if (!current()) return;
      if (!rememberFuriganaSnapshot(data)) throw new Error('Настройка фуриганы или шаг изменились. Откройте текущий шаг.');
      view.data = data;
      attemptContext = data.attemptContext;
      restoreDraft();
    } catch (error) {
      if (!current()) return;
      view.error = error instanceof TypeError || error.name === 'TimeoutError'
        ? 'Не удалось загрузить урок. Проверьте подключение к серверу.' : error.message;
      target = '#lesson-route-error';
    } finally {
      view.busy = false;
      if (current()) render(focus && target);
    }
  }

  async function act(name, supplied) {
    if (!current() || view.busy || !view.data) return;
    const { step, revision, stateRevision, version, mode, content } = view.data;
    if (!view.pending && name === 'answer' && (typeof supplied.answer !== 'string' || !supplied.answer.trim() ||
        supplied.answer.length > 240)) {
      view.error = 'Введите или выберите ответ.';
      render('#lesson-route-error');
      return;
    }
    if (!view.pending) {
      view.pending = { profileId, attemptContext, lessonId: lesson.id, version, part, step, revision, action: name,
        requestId: crypto.randomUUID(), ...supplied };
      if (name === 'preference') view.pending.stateRevision = stateRevision;
      if (name === 'answer') {
        const draft = sharedDraft?.receipt();
        if (draft) view.pending.draft = draft;
        const activeAnswerMs = answerTiming?.timer.take();
        if (activeAnswerMs !== undefined) view.pending.activeAnswerMs = activeAnswerMs;
        closeAnswerTiming();
      }
    }
    view.busy = true;
    view.error = '';
    view.format = null;
    render();
    let focus = '#lesson-route-error';
    try {
      const data = await request(path, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]), body: JSON.stringify(view.pending) });
      if (!current()) return;
      validated(data);
      const currentPreference = rememberFuriganaSnapshot(data);
      if (!isCurrentScope(data) || (!currentPreference && name === 'preference')) {
        throw Object.assign(new Error('Настройка фуриганы уже изменилась. Откройте текущий шаг.'), { status: 409 });
      }
      view.data = currentPreference ? data : { ...data, mode: latestFuriganaMode() ?? mode };
      if (data.format) {
        view.format = data.format;
        view.pending = null;
        focus = '#lesson-route-format';
        return;
      }
      if (name === 'answer') {
        sharedDraft?.accepted(view.pending.answer);
        sharedDraft?.close();
        sharedQuestion = null;
        sharedDraft = null;
        onAnswer?.(content.question.id);
      }
      view.pending = null;
      if (name === 'hint' && answerTiming) answerTiming.awaitingInput = true;
      const changed = step !== data.step || content?.question?.id !== data.content?.question?.id;
      if (changed || name === 'answer') {
        view.draft = '';
        saveDraft(true);
      }
      if (changed || mode !== view.data.mode) view.revealed.clear();
      focus = name === 'hint' ? '#lesson-route-hint' : data.feedback ? '#lesson-route-feedback' :
        name === 'preference' ? '#lesson-route-furigana' : '#lesson-route-step';
      if (data.state) updateState(data);
    } catch (error) {
      if (!current()) return;
      if ([401, 403, 404, 409].includes(error.status)) {
        if (view.draft && !error.profileChanged) view.conflictDraft = view.draft;
        Object.assign(view, { data: null, draft: '', pending: null });
        view.revealed.clear();
        view.error = error.message;
        if (error.status === 409 && !error.profileChanged) void profileChanged();
      } else if (error.status === 400) {
        view.pending = null;
        view.error = error.message;
      } else {
        view.error = 'Подтверждение потеряно. Можно повторить отправку.';
        focus = '[data-route-action="retry"]';
      }
    } finally {
      view.busy = false;
      if (current()) render(focus);
    }
  }

  function click(event) {
    const control = event.target.closest('[data-route-action], [data-route-reading]');
    if (!control || view.busy) return;
    const reading = control.dataset.routeReading;
    if (reading) {
      if (view.revealed.has(reading)) view.revealed.delete(reading);
      else view.revealed.add(reading);
      render(`[data-route-reading="${CSS.escape(reading)}"]`);
    } else if (control.dataset.routeAction === 'reload') {
      void load(true);
    } else if (control.dataset.routeAction === 'retry') {
      void act(view.pending.action);
    } else if (!view.pending) {
      void act(control.dataset.routeAction);
    }
  }

  function change(event) {
    const control = event.target;
    if (control.hasAttribute('data-route-preference') && !view.pending && view.data?.mode !== control.value) {
      void act('preference', { value: control.value });
    } else if (control.name === 'answer' && control.form?.hasAttribute('data-route-answer') && !view.pending &&
        !event.isComposing && !sharedDraft?.blocksSubmit()) {
      view.draft = control.value;
      if (!sharedDraft) saveDraft();
    }
  }

  function resumeAfterHelp(event) {
    if (view.busy || view.pending || !answerTiming?.awaitingInput || event.target.name !== 'answer' ||
        !event.target.form?.hasAttribute('data-route-answer')) return;
    answerTiming.awaitingInput = false;
    answerTiming.timer.resume();
  }

  root.addEventListener('click', click, { signal: controller.signal });
  root.addEventListener('change', change, { signal: controller.signal });
  root.addEventListener('input', change, { signal: controller.signal });
  root.addEventListener('focusin', resumeAfterHelp, { signal: controller.signal });
  root.addEventListener('input', resumeAfterHelp, { signal: controller.signal });
  root.addEventListener('submit', event => {
    if (!event.target.hasAttribute('data-route-answer')) return;
    event.preventDefault();
    if (sharedDraft?.blocksSubmit()) return;
    if (!view.pending) {
      const answer = new FormData(event.target).get('answer');
      view.draft = answer ?? '';
      if (!sharedDraft) saveDraft();
      void act('answer', { answer });
    }
  }, { signal: controller.signal });
  void load(resume);
  return () => {
    sharedDraft?.close();
    closeAnswerTiming();
    controller.abort();
  };
}
