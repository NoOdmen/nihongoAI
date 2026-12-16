import { lessonText, lessonVocabulary } from './lesson-sound.js';
import { assessmentDetails } from './answer-assessment.js';
import { createAnswerDraft, previousPracticeDraft } from './answer-draft.js';
import { practiceTopicById, practiceTopics } from './practice-topics.js';
import { coursePracticeLink, lowerSenseiBudget, nextStudyDate, practiceFromCourseHref, practiceResumeHref, projectedSenseiBalance, readSenseiBudget, savedFinalBudget, senseiBalance, senseiSessionHref,
  withSenseiBudget } from './sensei-session.js';

const steps = ['intro', 'question', 'feedback', 'summary'];
const labels = {
  start: 'Начать', answer: 'Проверить', reveal: 'Сравнить с образцом', next: 'Дальше',
  more: 'Хочу ещё практики', easy: 'Мне слишком легко', help: 'Я не понял',
  test: 'Итоговая проверка', delayed: 'Проверить через время', skip: 'Пропустить', review: 'Повторить',
};
const planLabels = {
  start: 'Открыть углублённую практику', resume: 'Продолжить практику по теме',
  delayed: 'Открыть повторную проверку', more: 'Ещё задания по теме', review: 'Повторить знакомые ситуации',
};
const sections = {
  intro: 'Введение', grammar: 'Грамматика', vocabulary: 'Лексика', translation: 'Перевод',
  composition: 'Составление фраз', reading: 'Чтение', listening: 'Аудирование', speaking: 'Говорение',
  final: 'Итоговая проверка', delayed: 'Повторная проверка',
};
const feedbackLabels = {
  correct: 'Верно', incorrect: 'Разберём ответ', review: 'Нужно сверить ответ',
  self: 'Образец для самопроверки', skipped: 'Задание пропущено',
};
const listeningPath = /^\/audio\/[a-z]+-listening-[a-z0-9-]+\.mp3$/u;
const inAssessment = question => ['final', 'delayed'].includes(question?.section);
const allowedAction = (action, question) => Object.hasOwn(labels, action) &&
  (!inAssessment(question) || ['answer', 'skip'].includes(action));
const changed = 'Занятие обновилось. Проверьте текущий шаг перед ответом.';
const japaneseLang = value => /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(value) &&
  !/\p{Script=Cyrillic}/u.test(value) ? ' lang="ja"' : '';
const quotedLine = /^([ \t]*(?:«[^»]+»|「[^」]+」)[ \t]*)(?=\r?$)/mu;

function assessmentPrompt(prompt, escape) {
  if (typeof prompt !== 'string') return escape(prompt);
  const parts = prompt.split(quotedLine);
  const isSource = (part, index) => index % 2 === 1 && japaneseLang(part);
  if (!parts.some(isSource)) return escape(prompt);
  return parts.map((part, index) => {
    const text = escape(part);
    if (isSource(part, index)) return `<span class="prompt-ja wishes-ja" lang="ja">${text}</span>`;
    return text.replace(/\r?\n/gu, '$&<br>');
  }).join('');
}

export function deepLessonHref(topicId, sessionReturn, courseOrigin) {
  const topic = practiceTopicById(topicId);
  if (!topic) return undefined;
  const budget = sessionReturn && readSenseiBudget(new URLSearchParams(sessionReturn().split('?')[1]));
  return practiceFromCourseHref(topic.page, courseOrigin, budget);
}

export function wishesLink(style, topicId, sessionReturn, courseOrigin) {
  const href = deepLessonHref(topicId, sessionReturn, courseOrigin);
  return href ? `<a class="button ${style}" href="${href.replaceAll('&', '&amp;')}">Углублённая практика по теме</a>` : '';
}

export function practicePanels(data, escape, pendingOnly = false, budget, hiddenPage) {
  return practiceTopics.map(({ page }) => {
    const plan = data?.[page];
    if (page === hiddenPage && plan?.action !== 'delayed') return '';
    if (pendingOnly && !['resume', 'delayed'].includes(plan?.action)) return '';
    return practicePanel(page, plan, escape, budget);
  }).join('');
}

function practicePanel(page, plan, escape, budget) {
  if (!Object.hasOwn(planLabels, plan?.action) || typeof plan.title !== 'string' || typeof plan.description !== 'string') return '';
  const saved = plan.action === 'resume' ? plan.returnHref : undefined;
  const href = practiceResumeHref(page, saved, () => true, budget);
  const style = ['resume', 'delayed'].includes(plan.action) ? 'primary' : 'outline';
  return `<section class="wishes-plan" aria-labelledby="${page}-plan-title">
    <h2 id="${page}-plan-title">${escape(plan.title)}</h2>
    <p>${escape(plan.description)}</p>
    <a class="button ${style}" href="${escape(href)}">${planLabels[plan.action]}</a>
  </section>`;
}

function validView(data, version) {
  const { question, stats } = data ?? {};
  return data?.version === version && Number.isSafeInteger(data.revision) && data.revision >= 0 &&
    typeof data.title === 'string' && typeof data.description === 'string' &&
    steps.includes(data.step) && Array.isArray(data.actions) &&
    ['unique', 'answered', 'independent', 'correct', 'total'].every(key => Number.isSafeInteger(stats?.[key]) && stats[key] >= 0) &&
    typeof stats.passed === 'boolean' && typeof stats.mastered === 'boolean' &&
    (data.step !== 'question' || question) &&
    (!inAssessment(question) || data.step === 'question') &&
    (!question || typeof question.id === 'string' && typeof question.prompt === 'string' &&
      ['choice', 'input', 'speak'].includes(question.kind) &&
      (question.kind !== 'choice' || Array.isArray(question.options) && question.options.every(option => typeof option === 'string'))) &&
    (data.step !== 'feedback' || Object.hasOwn(feedbackLabels, data.feedback?.status));
}

export function mountWishes(root, { profileId, sessionContext, refreshSession, request, escape, budget, preparationReturn, returnHref,
  topicId, courseFinal, courseHref, onAnswer, onRemaining }) {
  const { page, version, level } = practiceTopicById(topicId);
  const related = href => budget ? withSenseiBudget(href, { ...budget, step: undefined }) : href;
  const reading = related('#/recovery/reading?level=' + level + '&topic=' + topicId);
  const back = () => budget ? senseiSessionHref(courseFinal ? senseiBalance(profileId, budget) : budget) : '#/today';
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const current = () => !signal.aborted && root.isConnected;
  const requestSignal = () => AbortSignal.any([signal, AbortSignal.timeout(10000)]);
  let view, pending, loadedSessionContext;
  let choice = '';
  let sharedDraft;
  let previousDraft = '';
  let error = '';
  let editionChanged = false;
  let notice = '';
  let busy = false;
  let checking = false;
  let recheck = false;
  let reopenDraft = false;
  let checkAfterComposition = false;
  let heard = false;
  let audioPlayback;

  const readyToContinueCourse = () => !courseFinal && courseHref && view?.step === 'summary' && view.actions.includes('test');

  function actionButtons(actions, listening, primary) {
    return `<div class="actions wishes-actions">${actions.map((action, index) => {
      const submit = action === 'answer';
      const gated = submit && listening && !heard;
      return `<button type="${submit ? 'submit' : 'button'}" class="button ${primary && index === 0 ? 'primary' : 'outline'}"
        data-wishes-action="${action}"${busy || pending || gated || sharedDraft?.unavailable() ? ' disabled' : ''}>${labels[action]}</button>`;
    }).join('')}</div>`;
  }

  function questionContent(question) {
    const { ja, prompt, audio, skillId, kind } = question;
    const availableAudio = listeningPath.test(audio?.url ?? '') && audio.url.startsWith('/audio/' + page + '-listening-');
    const listening = skillId === 'listening' || question.section === 'listening' || Boolean(audio);
    const hideJa = listening && (view.step === 'question' || view.feedback?.status === 'skipped');
    const promptHtml = inAssessment(question) && kind === 'input' && !listening && !ja
      ? assessmentPrompt(prompt, escape) : escape(prompt);
    return `<div class="wishes-question">
      <p id="wishes-prompt" tabindex="-1">${promptHtml}</p>
      ${!hideJa && ja && (view.step !== 'feedback' || ja !== view.feedback.transcript)
        ? `<p class="prompt-ja wishes-ja" lang="ja">${escape(ja)}</p>` : ''}
      ${availableAudio ? `<figure class="wishes-audio">
        <figcaption>${escape(audio.label || 'Японская речь')}</figcaption>
        <audio controls preload="none" src="${escape(audio.url)}" aria-label="Запись на японском"></audio>
        <div data-wishes-audio-status role="status">${view.step === 'question'
          ? heard ? 'Запись прослушана.' : 'Прослушайте запись до конца.' : ''}</div>
      </figure>` : listening ? audioError() : ''}
      ${kind === 'speak' && view.step === 'question' && !view.notice
        ? '<p class="meta">Произнесите ответ вслух и сравните с образцом. Это самостоятельная сверка без записи голоса.</p>' : ''}
    </div>`;
  }

  function audioError() {
    return `<p>Запись недоступна.${view.actions.includes('skip') ? ' Этот вопрос можно пропустить.' : ''}
      ${inAssessment(view.question) ? '' : `<a class="text-link" href="${escape(reading)}">Перейти к чтению по теме</a>`}</p>`;
  }

  function answerFields({ kind, options }) {
    if (kind === 'choice') return `<fieldset class="lesson-route-fields wishes-choices"${busy || pending ? ' disabled' : ''}>
      <legend>Выберите ответ</legend>
      ${options.map(option => `<label><input type="radio" name="answer" required value="${escape(option)}"${option === choice ? ' checked' : ''}>
        <span${japaneseLang(option)}>${escape(option)}</span></label>`).join('')}
    </fieldset>`;
    return `<label class="wishes-answer">Ответ по-японски
      <textarea name="answer" rows="3" maxlength="240" required lang="ja" spellcheck="false"${busy || pending ? ' disabled' : ''}></textarea>
    </label><div data-wishes-draft></div>`;
  }


  function helpContent(help) {
    return `<aside data-lesson-sound-zone class="lesson-route-hint wishes-help" tabindex="-1" aria-labelledby="wishes-help-title">
      <h3 id="wishes-help-title">${view.step === 'feedback' ? 'Разбор формы' : 'Подсказка'}</h3>
      <p>${lessonText(help.text, { sentence: false })}</p>
      ${help.example ? `<p class="prompt-ja wishes-ja" lang="ja">${lessonText(help.example)}</p>` : ''}
      ${help.translation ? `<p>${escape(help.translation)}</p>` : ''}
    </aside>`;
  }

  function feedbackContent(feedback) {
    const showAnswer = feedback.status !== 'skipped';
    return `<div class="feedback${feedback.status === 'incorrect' ? ' incorrect' : ''}">
      <h3 tabindex="-1">${feedbackLabels[feedback.status]}</h3>
      ${showAnswer ? assessmentDetails({ entered: feedback.entered }, escape) : ''}
      ${showAnswer && feedback.expected
        ? `${typeof feedback.entered === 'string' ? '<p>Образец ответа</p>' : ''}
          <p class="prompt-ja wishes-ja"${japaneseLang(feedback.expected)}>${escape(feedback.expected)}</p>` : ''}
      ${feedback.writingNote ? `<p>${escape(feedback.writingNote)}</p>` : ''}
      ${feedback.explanation ? `<p>${escape(feedback.explanation)}</p>` : ''}
      ${showAnswer && feedback.transcript
        ? `<p>Расшифровка</p><p class="prompt-ja wishes-ja" lang="ja">${escape(feedback.transcript)}</p>` : ''}
    </div>`;
  }

  function summary({ stats, dueAt }) {
    const due = nextStudyDate(dueAt);
    return `<dl class="wishes-summary">
      <div><dt>Разных заданий за всё время</dt><dd>${stats.unique}</dd></div>
      <div><dt>Верно без подсказки</dt><dd>${stats.correct} из ${stats.independent} оценённых ответов</dd></div>
      <div><dt>Практика по теме</dt><dd>${stats.passed ? 'Пройдена' : 'Пока не пройдена'}</dd></div>
      ${typeof stats.finalPassed === 'boolean' ? `<div><dt>Итоговая проверка</dt>
        <dd>${stats.finalPassed ? 'Пройдена' : 'Пока не пройдена'}</dd></div>` : ''}
      <div><dt>Письменные ответы по трём целям урока</dt><dd>${stats.mastered ? 'Подтверждены в итоговой и отложенной проверках'
        : 'Пока не подтверждены'}</dd></div>
    </dl>
    <p class="meta">Аудирование проверяется отдельно. Устные задания здесь служат для самопроверки.</p>
    ${due ? `<p>Повторная проверка доступна с <time datetime="${escape(dueAt)}">${escape(due)}</time>.</p>` : ''}`;
  }

  function corrections(rows) {
    const reviewed = Array.isArray(rows) ? rows.filter(row => ['incorrect', 'review'].includes(row?.status)) : [];
    if (!reviewed.length) return '';
    return `<details class="wishes-corrections">
      <summary>Разобрать ответы (${reviewed.length})</summary>
      <ol>${reviewed.map(row => `<li>
        <p><strong>${feedbackLabels[row.status]}</strong></p>
        <p>${row.ja ? escape(row.prompt) : assessmentPrompt(row.prompt, escape)}</p>
        ${row.ja ? `<p class="wishes-ja" lang="ja">${escape(row.ja)}</p>` : ''}
        ${assessmentDetails({ entered: row.entered }, escape)}
        ${row.expected ? `<p>Образец ответа</p>
          <p class="wishes-ja"${japaneseLang(row.expected)}>${escape(row.expected)}</p>` : ''}
        ${row.writingNote ? `<p>${escape(row.writingNote)}</p>` : ''}
        ${row.explanation ? `<p>${escape(row.explanation)}</p>` : ''}
      </li>`).join('')}</ol>
    </details>`;
  }

  function render(focus, preserveFocus = false) {
    const active = preserveFocus && root.ownerDocument?.activeElement;
    const selection = active?.matches?.('[data-wishes-answer] textarea[name="answer"]')
      ? [active.selectionStart, active.selectionEnd, active.selectionDirection] : null;
    audioPlayback?.();
    const { question, feedback, notice: serverNotice, help, description, step, actions = [] } = view ?? {};
    const section = Object.hasOwn(sections, question?.section) ? sections[question.section] : 'Задание';
    const heading = { intro: 'Перед началом', question: section, feedback: 'Разбор ответа', summary: 'Итоги практики' };
    const continueCourse = readyToContinueCourse();
    const descriptionText = continueCourse
      ? 'После чтения и письма курс предложит доступные задания по аудированию и говорению. Затем откроется итоговая проверка.'
      : description;
    const header = view ? `<h2 tabindex="-1">${heading[step]}</h2><p>${escape(descriptionText)}</p>` : '';
    const courseLink = courseHref
      ? `<div class="actions">${coursePracticeLink(courseHref, escape, continueCourse ? 'primary' : 'outline')}</div>` : '';
    const vocabulary = step === 'intro' || step === 'summary'
      ? lessonVocabulary(topicId, escape, preparationReturn ?? (budget && related('#/' + page))) : '';
    const assessment = inAssessment(question);
    const copyableDraft = loadedSessionContext === sessionContext() ? previousDraft || (step === 'question' && !assessment
      ? previousPracticeDraft({ profileId, lessonId: topicId, exerciseId: question?.id }) : '') : '';
    const actionList = actions.filter(action => allowedAction(action, question) && !(continueCourse && action === 'test'));
    const hasAnswer = step === 'question' && question.kind !== 'speak' && actionList.includes('answer');
    const buttons = actionButtons(hasAnswer ? actionList : actionList.filter(action => action !== 'answer'),
      question?.skillId === 'listening' || question?.section === 'listening' || Boolean(question?.audio), !continueCourse);
    root.setAttribute('aria-busy', String(busy));
    root.innerHTML = `${continueCourse ? header + courseLink : courseLink + header}
      ${courseFinal === 'final-text' && step === 'intro' ? '<p class="meta">Задания со звуком в углублённой практике можно пропустить отдельно.</p>' : ''}
      ${!continueCourse ? vocabulary : ''}
      ${question && ['question', 'feedback'].includes(step) ? questionContent(question) : ''}
      ${step === 'feedback' ? feedbackContent(feedback) : ''}
      ${step === 'summary' ? summary(view) : ''}
      ${help && !assessment && ['question', 'feedback'].includes(step) ? helpContent(help) : ''}
      ${serverNotice ? `<p class="meta">${escape(serverNotice)}</p>` : ''}
      ${hasAnswer ? `<form data-wishes-answer aria-describedby="wishes-prompt">${answerFields(question)}${buttons}</form>` : buttons}
      ${continueCourse ? vocabulary : ''}
      ${copyableDraft ? `<details class="feedback-source" data-wishes-previous-draft open>
        <summary>Текст из прежнего задания</summary>
        <textarea readonly rows="2" lang="ja" aria-label="Текст из прежнего задания">\n${escape(copyableDraft)}</textarea>
        <button type="button" class="button outline" data-wishes-copy-draft>Скопировать текст</button>
        <p class="meta" role="status" data-wishes-copy-status></p>
      </details>` : ''}
      ${step === 'summary' ? corrections(view.corrections) : ''}
      ${busy ? `<p role="status">${view ? 'Сохраняем действие…' : 'Загружаем занятие…'}</p>` : ''}
      ${notice ? `<p role="status" tabindex="-1">${escape(notice)}</p>` : ''}
      ${error ? `<p class="form-error" role="alert" tabindex="-1">${escape(error)}</p>` : ''}
      ${!profileId ? '<p>Подключитесь к локальному серверу, чтобы открыть занятие.</p>' : ''}
      <div class="actions wishes-exit">
        ${!busy && pending ? '<button class="button primary" type="button" data-wishes-action="retry">Повторить отправку</button>' : ''}
        ${!busy && !pending && profileId && !view
          ? editionChanged ? '<button class="button primary" type="button" data-wishes-action="reload-page">Обновить страницу</button>'
            : '<button class="button primary" type="button" data-wishes-action="reload">Загрузить ещё раз</button>' : ''}
        ${view?.canDeclineCourseFinal === true && courseFinal ? `<button type="button" class="button outline"
          data-wishes-action="decline-course-final"${busy || pending ? ' disabled' : ''}>Продолжить курс без итоговой проверки</button>` : ''}
        <a class="button outline" href="${escape(back())}">${budget ? 'К занятию Sensei' : step === 'summary' ? 'Вернуться к курсу' : 'К дневному плану'}</a>
      </div>`;
    const field = root.querySelector('[data-wishes-answer] textarea[name="answer"]');
    if (field) {
      sharedDraft ??= createAnswerDraft({
        profileId, mode: 'practice', lessonId: topicId, exerciseId: question.id,
        version: view.version, attemptContext: view.attemptContext, questionRound: view.questionRound,
      }, request, '', { onStale: checkDraftStep });
      sharedDraft.attach(field, root.querySelector('[data-wishes-draft]'));
      if (selection) {
        field.focus({ preventScroll: true });
        field.setSelectionRange(...selection);
      }
    }
    const media = root.querySelector('audio');
    if (media) {
      const events = new AbortController();
      audioPlayback = () => {
        events.abort();
        media.pause();
        audioPlayback = undefined;
      };
      const status = root.querySelector('[data-wishes-audio-status]');
      media.addEventListener('ended', () => {
        if (!current() || !root.contains(media) || step !== 'question') return;
        heard = true;
        status.textContent = 'Запись прослушана.';
        const submit = root.querySelector('[data-wishes-action="answer"]');
        if (submit && !busy && !pending && !sharedDraft?.unavailable()) submit.disabled = false;
      }, { signal: events.signal });
      media.addEventListener('error', () => {
        if (current() && root.contains(media)) status.innerHTML = audioError();
      }, { signal: events.signal });
    }
    if (focus) {
      const stepTarget = { question: '#wishes-prompt', feedback: '.feedback h3' };
      const target = focus === 'h2' ? stepTarget[step] ?? focus : focus;
      root.querySelector(error ? '[role="alert"]' : notice ? '[role="status"][tabindex]' : target)?.focus();
    }
  }

  function keepDraft() {
    previousDraft = sharedDraft?.textForCopy() || previousDraft;
  }

  function useView(data, { keepPrevious = false, submission } = {}) {
    if (!validView(data, version) || data.profileId !== profileId ||
        typeof data.attemptContext !== 'string' || !data.attemptContext ||
        pending && data.attemptContext !== pending.attemptContext ||
        data.attemptContext === view?.attemptContext && data.revision < view.revision) throw new Error();
    if (courseFinal && budget?.run) {
      const saved = savedFinalBudget(page, data.returnHref);
      if (saved?.run === budget.run && saved.start === budget.start && saved.duration === budget.duration) {
        const merged = lowerSenseiBudget(budget, saved);
        if (merged.remaining !== budget.remaining || merged.spent !== budget.spent || merged.cap !== budget.cap) {
          budget = merged;
          onRemaining?.(budget.remaining, budget.spent, budget.cap);
        }
      }
    }
    const sameQuestion = data.attemptContext === view?.attemptContext &&
      data.step === 'question' && view.step === 'question' && data.question.id === view.question.id &&
      data.questionRound === view.questionRound;
    if (submission?.action === 'answer') sharedDraft?.accepted(submission.answer);
    if (!sameQuestion || reopenDraft) {
      if (keepPrevious) keepDraft();
      sharedDraft?.close();
      sharedDraft = undefined;
      reopenDraft = false;
      choice = '';
      heard = false;
    }
    view = data;
    return sameQuestion;
  }

  async function load({ refresh = false, focus, message = '', background = false } = {}) {
    if (!profileId || !current() || busy || pending || (background && checking)) return;
    const waitForComposition = () => {
      if (!sharedDraft?.isComposing()) return false;
      checkAfterComposition = true;
      return true;
    };
    if (waitForComposition()) return;
    const before = view;
    const canApply = () => current() && (!background || (!busy && !pending && view === before));
    let update = !background;
    let preserveFocus = false;
    if (background) checking = true;
    else {
      busy = true;
      error = notice = '';
      render();
    }
    try {
      if (refresh) await refreshSession();
      if (!canApply()) return;
      const read = () => request(page + (courseFinal ? '?' + new URLSearchParams({ course: courseFinal }) : ''),
        { cache: 'no-store', signal: requestSignal() });
      let context = sessionContext();
      let data = await read();
      if (!canApply() || waitForComposition()) return;
      if (!refresh && (data?.profileId !== profileId || context !== sessionContext() ||
          before && data?.attemptContext !== before.attemptContext && loadedSessionContext === context)) {
        await refreshSession();
        if (!canApply()) return;
        context = sessionContext();
        data = await read();
        if (!canApply() || waitForComposition()) return;
        message = changed;
      }
      if (data?.profileId !== profileId || context !== sessionContext()) {
        throw Object.assign(new Error(), { status: 409, code: 'profile_changed' });
      }
      if (typeof data.version === 'string' && data.version !== version) {
        throw Object.assign(new Error(), { status: 409, code: 'practice_edition_changed' });
      }
      if (background && !reopenDraft && JSON.stringify(data) === JSON.stringify(view) && !error) {
        loadedSessionContext = context;
        void sharedDraft?.refresh();
        return;
      }
      const hadFocus = root.contains?.(root.ownerDocument?.activeElement);
      preserveFocus = useView(data, { keepPrevious: Boolean(before) }) && background;
      loadedSessionContext = context;
      error = '';
      editionChanged = false;
      notice = message || (background && before && !preserveFocus ? changed : '');
      if (background && hadFocus && !preserveFocus) focus = 'h2';
      update = true;
    } catch (failure) {
      if (!canApply() || waitForComposition() || (background && view && failure.status !== 409)) return;
      if (failure.code === 'profile_changed') previousDraft = '';
      else keepDraft();
      sharedDraft?.close();
      sharedDraft = undefined;
      view = undefined;
      editionChanged = failure.code === 'practice_edition_changed';
      error = editionChanged ? 'Не удалось загрузить занятие. Редакция практики изменилась. Обновите страницу.'
        : 'Не удалось загрузить занятие. Попробуйте ещё раз.';
      update = true;
    } finally {
      if (background) checking = false;
      else busy = false;
      if (current() && update) {
        render(focus, preserveFocus);
        if (background) void sharedDraft?.refresh();
      }
      if (background && recheck) {
        recheck = false;
        checkCurrentStep();
      }
    }
  }

  async function send(action, answer) {
    const decline = action === 'decline-course-final';
    const allowed = decline ? courseFinal && view?.canDeclineCourseFinal === true :
      view?.actions.includes(action) && allowedAction(action, view.question) && !(action === 'test' && readyToContinueCourse());
    if (!current() || busy || sharedDraft?.isComposing() || (!pending && !decline && sharedDraft?.unavailable()) || !view ||
        !pending && !allowed) return;
    if (loadedSessionContext !== sessionContext()) {
      keepDraft();
      pending = undefined;
      await load({ focus: 'h2', message: changed });
      return;
    }
    if (!pending) {
      const { attemptContext, revision, question } = view;
      const receipt = action === 'answer' ? sharedDraft?.receipt() : undefined;
      const resume = action === 'answer' && courseFinal && returnHref && budget?.step
        ? practiceResumeHref(page, returnHref, () => false, projectedSenseiBalance(profileId, budget, question.id))
        : returnHref;
      pending = { profileId, attemptContext, version, revision, requestId: crypto.randomUUID(), action,
        ...(courseFinal ? { courseFinal } : {}),
        ...(resume ? { returnHref: resume } : {}),
        ...(action === 'answer' ? { questionId: question.id, answer, ...(receipt ? { draft: receipt } : {}) } : {}) };
    }
    busy = true;
    error = notice = '';
    render();
    let refresh = false;
    let focus = 'h2';
    try {
      const data = await request(page, { method: 'POST', cache: 'no-store', signal: requestSignal(),
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(pending) });
      if (!current()) return;
      if (loadedSessionContext !== sessionContext()) throw Object.assign(new Error(), { status: 409 });
      useView(data, { submission: pending, keepPrevious: pending.action === 'skip' });
      if (pending.action === 'help' && view.help) focus = '.wishes-help';
      if (pending.action === 'answer') {
        const accepted = savedFinalBudget(page, data.returnHref);
        const sent = savedFinalBudget(page, pending.returnHref);
        const confirmed = [accepted, sent].find(value => value && value.run === budget?.run &&
          value.duration === budget.duration && value.start === budget.start);
        onAnswer?.(pending.questionId, confirmed?.remaining);
      }
      if (pending.action === 'decline-course-final' && window) window.location.hash = back();
      pending = undefined;
    } catch (failure) {
      if (!current()) return;
      refresh = loadedSessionContext !== sessionContext() || [401, 403, 409].includes(failure.status);
      if (refresh) {
        keepDraft();
        pending = undefined;
      } else if (failure.status >= 400 && failure.status < 500) {
        pending = undefined;
        error = 'Действие отклонено. Проверьте введённые данные и попробуйте ещё раз.';
      } else {
        error = 'Сервер не подтвердил действие. Можно повторить отправку.';
      }
    } finally {
      busy = false;
      if (current() && !refresh) render(focus);
    }
    if (refresh) {
      await load({ refresh: true, focus, message: changed });
      void sharedDraft?.refresh();
    }
  }

  function checkCurrentStep() { void load({ background: true }); }

  function checkDraftStep({ reopen = false } = {}) {
    if (!current()) return;
    reopenDraft ||= reopen;
    for (const button of root.querySelectorAll('[data-wishes-action]')) {
      if (Object.hasOwn(labels, button.dataset.wishesAction)) button.disabled = true;
    }
    if (checking) recheck = true;
    else checkCurrentStep();
  }

  const window = root.ownerDocument?.defaultView;
  window?.addEventListener('focus', checkCurrentStep, { signal });
  window?.addEventListener('pageshow', checkCurrentStep, { signal });
  root.addEventListener('compositionend', () => {
    if (!checkAfterComposition) return;
    checkAfterComposition = false;
    checkCurrentStep();
  }, { signal });
  root.addEventListener('click', event => {
    const button = event.target.closest('[data-wishes-action], [data-wishes-copy-draft]');
    if (!button || button.disabled) return;
    if (button.dataset.wishesCopyDraft !== undefined) {
      const text = root.querySelector('[data-wishes-previous-draft] textarea');
      if (!text || loadedSessionContext !== sessionContext()) return;
      text.focus();
      text.select();
      const status = root.querySelector('[data-wishes-copy-status]');
      if (status) status.textContent = 'Текст выделен. Его можно скопировать вручную.';
      void window?.navigator?.clipboard?.writeText(text.value).then(() => {
        if (status && current() && root.querySelector('[data-wishes-copy-status]') === status) status.textContent = 'Текст скопирован.';
      }).catch(() => {});
      return;
    }
    const action = button.dataset.wishesAction;
    if (action === 'reload-page') window?.location.reload();
    else if (action === 'reload') void load({ focus: 'h2' });
    else if (action === 'retry' ? pending :
      (action === 'decline-course-final' || Object.hasOwn(labels, action) && action !== 'answer') && !pending) void send(action);
  }, { signal });
  root.addEventListener('input', event => {
    if (event.target.name === 'answer' && event.target.type === 'radio') choice = event.target.value;
  }, { signal });
  root.addEventListener('submit', event => {
    if (!event.target.matches('[data-wishes-answer]')) return;
    event.preventDefault();
    const submit = event.target.querySelector('[data-wishes-action="answer"]');
    if (submit?.disabled || busy || pending || sharedDraft?.blocksSubmit()) return;
    const answer = new FormData(event.target).get('answer');
    if (typeof answer === 'string' && answer.trim()) void send('answer', answer);
  }, { signal });
  if (profileId) void load();
  else render();
  const close = () => {
    lifetime.abort();
    sharedDraft?.close();
    audioPlayback?.();
  };
  return Object.assign(close, { refresh: checkCurrentStep });
}
