import { createRecoveryPlaybackMeasure, mountRecoveryAudio, recoveryAudioTranscript, recoveryTextPractice } from './recovery-audio.js';
import { mountRecoverySpeaking } from './sensei-voice.js';
import { mountAnswerTimer } from './answer-timer.js';
import { preparationOrigin, readSenseiBudget, senseiSessionHref, studyStep, withSenseiBudget } from './sensei-session.js';
import { deepLessonHref, wishesLink } from './wishes.js';
import { lessonText, lessonVocabulary } from './lesson-sound.js';
import { validVoiceDelayed, voiceDelayedHref, voiceDelayedStatus } from './recovery.js';

const feedbackLabels = {
  correct: 'Верно',
  incorrect: 'Разберём ответ',
  review: 'Ответ сохранён для разбора',
};
const dateFormat = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short' });
const speakingNote = '<p class="meta">Оценка содержания устного ответа. Произношение не оценивается.</p>';

export function mountRecoveryPractice(root, { blockId, showExample, fromCourse, purpose, sessionReturn, sourceHash,
  profileId, request, escape, glossaryButton, feedbackSource, profileChanged, onAnswer, sensei }) {
  const controller = new AbortController();
  const path = 'recovery-practice?' + new URLSearchParams({ block: blockId });
  const view = { data: null, stage: 'learn', busy: false, error: '', draft: '', pending: null, heard: false, playbackMeasure: null };
  let guidedInput;
  let guidedRequest;
  let guidedReturnStage;
  let guidedTimer;
  let guidedOpenedAt;
  let guidedRecoveryActive = false;
  let closeAudio;
  let speaking;
  let answerTimer;
  let textFinalRequest;
  let senseiStepChanged = false;
  const current = () => !controller.signal.aborted && root.isConnected;
  const practiceHref = id => '#/recovery-practice/' + encodeURIComponent(id) + (fromCourse ? '?from=course' : '');
  const entryPractice = fromCourse && purpose === 'n4-entry';

  function finalLink(data) {
    const final = data.route?.final;
    if (!fromCourse || entryPractice || final?.kind !== 'course-final' ||
        final.textOnly && final.topicId !== data.block.topicId) return null;
    const href = sessionReturn?.();
    const budget = href && readSenseiBudget(new URLSearchParams(href.split('?')[1]));
    const action = studyStep(final, null, budget);
    return action && final.textOnly ? { ...action, textOnly: true,
      label: 'Пропустить оставшиеся задания со звуком в уроке · ' + action.label } : action;
  }

  function courseActionLink(action, style = 'outline') {
    if (action.textOnly) return `<button class="button ${style}" type="button" data-practice-action="final-text"
      ${view.busy || view.pending || textFinalRequest ? ' disabled' : ''}>${escape(action.label)}</button>`;
    return `<a class="button ${style}" href="${escape(action.href)}">${escape(action.label)}</a>`;
  }

  async function openTextFinal() {
    if (!current() || view.busy || view.pending) return;
    const action = view.data && finalLink(view.data);
    if (!textFinalRequest && !action?.textOnly) return;
    view.busy = true;
    view.error = '';
    render();
    try {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]);
      if (!textFinalRequest) {
        const page = action.practicePage;
        const snapshot = await request(page + '?course=final-text', { signal, cache: 'no-store' });
        if (!current()) return;
        if (snapshot.profileId !== profileId || snapshot.canDeclineCourseFinal !== true) {
          throw Object.assign(new Error('Шаг курса изменился.'), { status: 409 });
        }
        if (snapshot.courseFinalTextAvailable !== true) {
          location.hash = action.href;
          return;
        }
        const { version, revision, attemptContext } = snapshot;
        textFinalRequest = { page, href: action.href, input: { profileId, version, revision, attemptContext,
          requestId: crypto.randomUUID(), action: 'continue-course-final-text', courseFinal: 'final-text' } };
      }
      const { page, href, input } = textFinalRequest;
      await request(page, {
        signal, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
      });
      if (!current()) return;
      textFinalRequest = undefined;
      location.hash = href;
    } catch (failure) {
      if (!current()) return;
      if (failure.status >= 400 && failure.status < 500) {
        textFinalRequest = undefined;
        if (failure.code === 'profile_changed') void profileChanged();
      }
      view.error = failure.status ? failure.message : 'Не удалось сохранить пропуск. Попробуйте ещё раз.';
    } finally {
      view.busy = false;
      if (view.error) render('#recovery-practice-error');
    }
  }

  function mediaSkip(data) {
    if (!fromCourse || !['listening', 'speaking'].includes(data.block.skillId)) return null;
    if (entryPractice) return { href: sessionReturn?.() ?? '#/today', label: 'Пропустить и вернуться к плану' };
    const final = finalLink(data);
    if (final?.courseFinal) {
      return final.textOnly ? final : { href: final.href, label: 'Пропустить · ' + final.label };
    }
    if (data.route?.skip) {
      const { id, title, step } = data.route.skip;
      const budget = readSenseiBudget(new URLSearchParams(sourceHash?.split('?')[1]), 'session');
      const preparation = step?.blockId === id && step.kind === 'recovery-practice' && studyStep(step, null, budget);
      if (preparation?.preparationTopicId) return { href: preparation.href, label: 'Пропустить · ' + preparation.label };
      return { href: withSenseiBudget(practiceHref(id), budget), label: 'Пропустить · ' + title };
    }
    if (sessionReturn) {
      const params = new URLSearchParams(sessionReturn().split('?')[1]);
      return { href: senseiSessionHref({ ...readSenseiBudget(params), reviewOnly: true }), label: 'Пропустить и открыть повторение' };
    }
    return { href: '#/coverage?' + new URLSearchParams({ level: data.block.level }), label: 'Пропустить и выбрать тему' };
  }

  function question(exercise) {
    const prompt = `<h3 id="recovery-practice-focus" tabindex="-1">Новое задание</h3>
      <p class="question-prompt" id="recovery-practice-prompt">${escape(exercise.prompt)}</p>`;
    const skillHref = '#/recovery/' + encodeURIComponent(view.data.block.skillId);
    const alternate = mediaSkip(view.data);
    const skipHref = alternate?.href ?? (view.data.variants?.baseId ? sessionReturn?.() ?? (fromCourse ? '#/today' : skillHref) : skillHref);
    const skip = courseActionLink(alternate ?? { href: skipHref, label: 'Пропустить' });
    const textPractice = recoveryTextPractice(view.data.textAlternative);
    if (view.data.block.skillId === 'speaking' || exercise.spoken) return `${prompt}${speakingNote}
      ${view.pending ? '' : `<div class="recovery-speaking"></div><div class="actions">${skip}${textPractice}</div>`}`;
    const requiresAudio = view.data.block.skillId === 'listening' || Boolean(exercise.audio);
    let field;
    if (exercise.kind === 'choice') {
      field = `<fieldset class="choices"><legend class="sr-only">Вариант ответа</legend>${exercise.options.map(option =>
        `<label class="choice"><input type="radio" name="answer" value="${escape(option)}" required
          ${option === view.draft ? ' checked' : ''}><span>${escape(option)}</span></label>`
      ).join('')}</fieldset>`;
    } else {
      field = `<label class="answer-label" for="recovery-practice-answer">Ваш ответ</label>
        ${exercise.reviewUnlisted
          ? `<textarea id="recovery-practice-answer" name="answer" lang="ja" maxlength="240" rows="3" required>${escape(view.draft)}</textarea>`
          : `<input id="recovery-practice-answer" name="answer" lang="ja" autocomplete="off" maxlength="240" required value="${escape(view.draft)}">`}`;
    }
    return `${prompt}
      ${exercise.ja ? `<p class="prompt-ja" lang="ja">${escape(exercise.ja)}</p>` : ''}
      ${requiresAudio && !view.pending ? '<div class="recovery-audio"></div>' : ''}
      <form data-recovery-practice-answer aria-labelledby="recovery-practice-prompt">
        <fieldset class="lesson-route-fields"${view.pending ? ' disabled' : ''}>
          ${field}
          <div class="actions">
            <button type="submit" class="button primary"${requiresAudio && !view.heard ? ' disabled' : ''}>Проверить ответ</button>
            ${requiresAudio ? skip + textPractice : ''}
          </div>
        </fieldset>
      </form>`;
  }

  function exampleGlossary(block) {
    const japanese = block.example.ja;
    let tail = 0;
    let html = '';
    const spans = Array.isArray(block.glossary) ? block.glossary : [];
    for (const { start, end, text } of spans) {
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < tail || end <= start ||
          end > japanese.length || japanese.slice(start, end) !== text) continue;
      html += `<span class="recovery-glossary-token"><button class="recovery-glossary-word" type="button"
        data-action="glossary-open" data-glossary-query="${escape(text)}" aria-haspopup="dialog"
        lang="ru" aria-label="Словарь · ${escape(text)}"><span lang="ja">${escape(text)}</span></button></span>`;
      tail = end;
    }
    return html ? `<div class="actions">В словаре ${html}</div>` : '';
  }

  function guidedInputButton(block) {
    return block.guidedInput ? `<button class="button outline" type="button" data-practice-action="guided">Потренировать похожие знаки</button>
      <p class="meta">Здесь есть образцы. После их открытия самостоятельная проверка этих знаков будет доступна через сутки.</p>` : '';
  }

  function guidedInputScreen() {
    return `<h3 id="recovery-guided-title" tabindex="-1">${escape(guidedInput.title)}</h3>
      <p>${escape(guidedInput.ime)}</p>
      ${guidedInput.pairs.map(({ id, title, script, distinction, signs }) => {
        const alphabet = script === 'hiragana' ? 'хираганой' : 'катаканой';
        return `<section aria-labelledby="guided-${escape(id)}">
          <h4 id="guided-${escape(id)}" lang="ja">${escape(title)}</h4><p>${escape(distinction)}</p>
          ${signs.map(({ reading, example }, index) => {
            const fieldId = `guided-${id}-${index}`;
            return `<div class="lesson-route-example" data-guided-sign="${escape(id)}:${index}">
              <p class="prompt-ja" lang="ja">${escape(example.ja)}</p><p class="translation">${escape(example.ru)}</p>
              <label class="answer-label" for="${escape(fieldId)}">Введите ${alphabet} один знак с чтением <span lang="ja-Latn">${escape(reading)}</span></label>
              <input id="${escape(fieldId)}" lang="ja" autocomplete="off" autocapitalize="off" spellcheck="false"
                aria-describedby="${escape(fieldId)}-status" maxlength="8">
              <div class="actions"><button class="button outline" type="button" data-guided-check>Проверить знак <span lang="ja-Latn">${escape(reading)}</span></button></div>
              <p id="${escape(fieldId)}-status" data-guided-status role="status"></p>
            </div>`;
          }).join('')}
        </section>`;
      }).join('')}
      <div class="actions"><button class="button outline" type="button" data-practice-action="leave-guided">Вернуться к блоку</button></div>`;
  }

  function checkGuidedSign(cell) {
    const [pairId, index] = cell.dataset.guidedSign.split(':');
    const { answer } = guidedInput.pairs.find(pair => pair.id === pairId).signs[Number(index)];
    const field = cell.querySelector('input');
    const raw = field.value.trim();
    const value = /^[\uFF66-\uFF9D]$/u.test(raw) ? raw.normalize('NFKC') : raw.normalize('NFC');
    const status = cell.querySelector('[data-guided-status]');
    status.textContent = !value ? 'Введите один японский знак.' : value === answer ? 'Верно.' : 'Сверьтесь с примером и попробуйте ещё раз.';
    if (value !== answer) field.focus();
  }

  function learning(block) {
    const origin = preparationOrigin(sourceHash, id => id === block.id);
    return `${lessonVocabulary(block.topicId, escape, origin)}
      <p data-lesson-sound-zone>${lessonText(block.explanation, { sentence: false })}</p>
      <div class="lesson-route-example" data-recovery-glossary data-lesson-sound-zone>
        <p class="utterance-ja" id="recovery-practice-example" tabindex="-1" lang="ja" data-glossary-text>${lessonText(block.example.ja)}</p>
        <p class="translation">${escape(block.example.ru)}</p>
        ${exampleGlossary(block)}
        ${glossaryButton()}
      </div>
      <div class="actions">
        <button class="button ${view.data.repairPractice ? 'outline' : 'primary'}" type="button" data-practice-action="start">Попробовать</button>
        ${wishesLink('outline', block.topicId, sessionReturn, fromCourse ? sourceHash : undefined)}
        ${guidedInputButton(block)}
      </div>`;
  }

  function delayedCheckNotice(check, feedback) {
    if (!check) return '';
    if (check.status === 'locked' && feedback.status === 'correct') {
      const skills = check.requiredSkills && !check.requiredSkills.includes('grammar') ? 'чтения и письма' : 'грамматики, чтения и письма';
      return `<p class="meta" data-recovery-delayed-check>Письменная проверка откроется через три дня после успешной практики ${skills} по теме.</p>`;
    }
    if (check.status === 'waiting' && Number.isFinite(Date.parse(check.dueAt))) {
      return `<p class="meta" data-recovery-delayed-check>Проверка откроется
        <time datetime="${escape(check.dueAt)}">${escape(dateFormat.format(new Date(check.dueAt)))}</time>.
        <a class="text-link" href="#/transfers">Отложенные проверки</a></p>`;
    }
    if (check.status === 'due') {
      const notice = check.result?.status === 'review' ? 'Ответ сохранён для разбора. Можно попробовать ещё раз.' : 'Отложенная проверка темы доступна.';
      return `<p class="meta" data-recovery-delayed-check>${notice}
        <a class="text-link" href="#/transfers/${encodeURIComponent(check.topicId)}">Открыть отложенную проверку</a></p>`;
    }
    return check.status === 'complete' ?
      '<p class="meta" data-recovery-delayed-check>Самостоятельная проверка пройдена.</p>' : '';
  }

  function result(data) {
    const { feedback, reviews, variants } = data;
    const { audio } = data.block.exercise;
    const spoken = data.block.skillId === 'speaking' || data.block.exercise.spoken;
    const speechReview = spoken && feedback.status === 'review';
    const hasCorrect = feedback.status === 'correct' || speechReview && feedback.previousCorrect === true;
    const recheck = hasCorrect || variants?.baseId ? data.recheck : null;
    const canCheck = recheck && (recheck.active || recheck.remaining > 0);
    const skillHref = '#/recovery/' + encodeURIComponent(data.block.skillId);
    const topicHref = canCheck && !entryPractice ? skillHref + '?' + new URLSearchParams({ level: recheck.level, topic: recheck.id }) : null;
    const topicLabel = recheck?.active ? 'Продолжить проверку темы' : 'Проверить тему самостоятельно';
    const nextBlock = data.route?.next;
    const nextHref = nextBlock ? practiceHref(nextBlock.id) : null;
    const extraLink = variants?.nextId ? `<a class="button outline" href="${practiceHref(variants.nextId)}">Дай ещё упражнение</a>` : '';
    const baseLink = variants?.baseId ? `<a class="button outline" href="${practiceHref(variants.baseId)}">К основному упражнению</a>` : '';
    function courseActions() {
      const completed = variants?.basePassed ?? hasCorrect;
      const suggested = completed && nextBlock?.step?.practice && nextBlock.step.blockId === nextBlock.id &&
        !sessionReturn && !entryPractice && studyStep(nextBlock.step, null);
      const deep = suggested?.practicePage ? suggested : null;
      const final = completed ? finalLink(data) : null;
      const continuation = final ?? deep ?? (sessionReturn ? { href: sessionReturn(), label: 'К занятию Sensei' }
        : completed && nextHref && !entryPractice ? { href: nextHref, label: 'Дальше · ' + nextBlock.title }
        : { href: '#/today', label: 'К дневному плану' });
      const checkPrimary = completed && !final && topicHref && !sessionReturn && (!nextHref || data.route?.lastWritten);
      const alternate = completed ? null : mediaSkip(data);
      return `<div class="actions">
          ${!completed && !variants?.baseId ? `<button class="button ${data.repairPractice ? 'outline' : 'primary'}" type="button" data-practice-action="start">Попробовать ещё раз</button>` : ''}
          ${checkPrimary ? `<a class="button primary" href="${escape(topicHref)}">${topicLabel}</a>` : ''}
          ${courseActionLink(continuation, completed && !checkPrimary && !data.repairPractice ? 'primary' : 'outline')}
          ${deep ? `<a class="button outline" href="${escape(nextHref)}">Дальше · ${escape(nextBlock.title)}</a>` : ''}
          ${topicHref && !checkPrimary ? `<a class="button outline" href="${escape(topicHref)}">${topicLabel}</a>` : ''}
          ${alternate ? `${courseActionLink(alternate)}
            ${recoveryTextPractice(data.textAlternative)}` : ''}
          ${baseLink}${extraLink}
          ${guidedInputButton(data.block)}
          <button class="button outline" type="button" data-practice-action="learn">К объяснению</button>
        </div>`;
    }
    const nextPrimary = nextHref && !data.repairPractice && (variants?.basePassed ?? hasCorrect);
    const feedbackClass = speechReview ? 'lesson-route-example' : feedback.status === 'incorrect' ? 'feedback incorrect' : 'feedback';
    return `<div class="${feedbackClass}" id="recovery-practice-focus" tabindex="-1">
        <p class="feedback-title">${speechReview ? 'Устный ответ на сверке' : feedbackLabels[feedback.status]}</p>
        ${spoken && !speechReview ? speakingNote : ''}
        ${!speechReview && feedback.expected ? `<p class="prompt-ja" lang="${audio ? 'ru' : 'ja'}">${escape(feedback.expected)}</p>` : ''}
        ${!speechReview ? recoveryAudioTranscript(feedback, audio, escape) : ''}
        ${!speechReview && feedback.explanation ? `<p>${escape(feedback.explanation)}</p>` : ''}
        ${speechReview ? '<p>Отметка сохранена без зачёта. Произношение не оценивалось.</p>' :
          feedback.status === 'review' ? '<p>Этот вариант пока не оценён. Ответ сохранён без штрафа.</p>' : ''}
        ${feedbackSource(feedback.source)}
        ${variants?.baseId ? `<p class="meta">Авторский шаблон NihongoAI · ${escape(data.block.version)}</p>` : ''}
      </div>
      ${reviews.length && !spoken ? `<details class="recovery-topics">
        <summary>Ответы на разбор</summary>
        <ul>${reviews.map(review => `<li><span lang="ja">${escape(review.answer)}</span>
          <time class="meta" datetime="${escape(review.createdAt)}">${escape(dateFormat.format(new Date(review.createdAt)))}</time></li>`).join('')}</ul>
      </details>` : ''}
      ${delayedCheckNotice(data.delayedCheck, feedback)}
      ${recheck && !canCheck ? (recheck.availableAt
        ? `<p class="meta">Следующая проба станет доступна <time datetime="${escape(recheck.availableAt)}">${escape(dateFormat.format(new Date(recheck.availableAt)))}</time>.</p>`
        : '<p class="meta">Свежие задания по этой теме закончились.</p>') : ''}
      ${variants?.exhausted ? '<p class="meta">Все дополнительные упражнения этого блока уже открыты.</p>' : ''}
      ${fromCourse ? courseActions() : `<div class="actions">
        ${variants?.baseId && sessionReturn ? `<a class="button outline" href="${escape(sessionReturn())}">К занятию Sensei</a>` : ''}
        ${nextHref ? `<a class="button ${nextPrimary ? 'primary' : 'outline'}" href="${nextHref}">Дальше · ${escape(nextBlock.title)}</a>` : ''}
        ${topicHref ? `<a class="button ${nextPrimary ? 'outline' : 'primary'}" href="${escape(topicHref)}">${topicLabel}</a>` : ''}
        <a class="button ${topicHref || nextHref || data.repairPractice ? 'outline' : 'primary'}" href="${skillHref}">К оценке навыка</a>
        ${baseLink}${extraLink}
        ${guidedInputButton(data.block)}
        <button class="button outline" type="button" data-practice-action="start">Попробовать ещё раз</button>
        <button class="button outline" type="button" data-practice-action="learn">К объяснению</button>
      </div>`}`;
  }

  function repairPracticeLink(repair) {
    if (!repair || view.busy || view.pending || !['learn', 'result'].includes(view.stage)) return '';
    const path = '#/recovery-practice/' + encodeURIComponent(repair.id);
    const session = sessionReturn?.();
    const budget = session && readSenseiBudget(new URLSearchParams(session.split('?')[1]));
    const href = budget ? withSenseiBudget(path, budget) : path;
    return `<div class="actions"><a class="button primary" href="${escape(href)}">Отработать ошибку · ${escape(repair.title)}</a></div>`;
  }

  function voiceDelayedNotice(data) {
    const check = data.voiceDelayed;
    if (!check) return '';
    const recognitionUnavailable = check.status === 'due' && data.block.skillId === 'speaking' && data.voice?.transcription === false;
    const status = voiceDelayedStatus(check, escape, recognitionUnavailable);
    if (!['due', 'active'].includes(check.status) || view.busy || view.pending) return status;
    const link = voiceDelayedHref(data.block);
    const session = sessionReturn?.();
    const budget = session && readSenseiBudget(new URLSearchParams(session.split('?')[1]));
    const href = budget ? withSenseiBudget(link, { ...budget, step: undefined }) : link;
    return `${status}<div class="actions"><a class="button outline" data-open-voice-delayed href="${escape(href)}">${check.status === 'active'
      ? 'Продолжить отложенную проверку' : recognitionUnavailable ? 'Условия отложенной проверки' : 'Открыть отложенную проверку'}</a></div>`;
  }

  function render(focus) {
    if (!current()) return;
    answerTimer?.close();
    answerTimer = undefined;
    closeAudio?.();
    closeAudio = null;
    speaking?.close();
    speaking = null;
    root.setAttribute('aria-busy', String(view.busy));
    const { data } = view;
    const updatedSession = senseiStepChanged && sessionReturn?.();
    const error = view.error ? `<p class="form-error" id="recovery-practice-error" role="alert" tabindex="-1">${escape(view.error)}</p>
      ${guidedRecoveryActive ? '<p><a class="text-link" href="#/recovery/kana">Продолжить проверку каны</a></p>' : ''}
      ${view.pending ? '<button class="button outline" type="button" data-practice-action="retry">Повторить отправку</button>'
        : textFinalRequest ? '<button class="button outline" type="button" data-practice-action="final-text">Повторить отправку</button>'
          : updatedSession ? `<a class="button primary" href="${escape(updatedSession)}">Обновить занятие Sensei</a>`
            : !data && profileId ? '<button class="button outline" type="button" data-practice-action="reload">Загрузить ещё раз</button>' : ''}` : '';
    if (data) {
      const { block } = data;
      const label = text => view.stage === 'learn'
        ? `<span data-lesson-sound-zone>${lessonText(text, { sentence: false })}</span>` : escape(text);
      const screen = view.stage === 'learn' ? learning(block) :
        view.stage === 'question' ? question(block.exercise) : view.stage === 'guided' ? guidedInputScreen() : result(data);
      root.innerHTML = `<section class="recovery-panel narrow" aria-labelledby="recovery-practice-title">
        <p class="meta">${escape(block.level)} · ${label(block.topicTitle)}${data.route ? ` · Блок ${data.route.position} из ${data.route.total}` : ''}</p>
        <h2 tabindex="-1" id="recovery-practice-title">${label(block.title)}</h2>
        ${data.route?.speakingPending ? '<p class="meta">Распознавание речи недоступно. Говорение по этой теме ещё предстоит проверить.</p>' : ''}
        ${repairPracticeLink(data.repairPractice)}${screen}${error}${voiceDelayedNotice(data)}
        ${deepLessonHref(block.topicId) && view.stage === 'result' &&
          !finalLink(data) && !(fromCourse && !sessionReturn && !entryPractice && data.route?.next?.step?.practice)
          ? `<div class="actions">${wishesLink('outline', block.topicId, sessionReturn, fromCourse ? sourceHash : undefined)}</div>` : ''}
      </section>`;
    } else {
      root.innerHTML = view.busy ? '<p role="status">Загружаем учебный блок…</p>' : error;
    }
    const form = root.querySelector('[data-recovery-practice-answer]');
    const canMeasure = form && !view.busy && !view.pending && data.block.skillId !== 'speaking' && !data.block.exercise.spoken;
    const measureListening = canMeasure && data.block.skillId === 'listening' &&
      data.block.exercise.kind === 'choice' && data.block.exercise.audio;
    const measureText = canMeasure && data.block.skillId !== 'listening' && !data.block.exercise.audio;
    if (measureText || measureListening && view.heard) answerTimer = mountAnswerTimer(root, form);
    const audio = root.querySelector('.recovery-audio');
    if (audio) {
      closeAudio = mountRecoveryAudio(audio, data.block.exercise.audio, {
        heard: view.heard,
        playbackMeasure: measureListening ? (view.playbackMeasure ??= createRecoveryPlaybackMeasure()) : null,
        onHeard() {
          view.heard = true;
          if (measureListening) answerTimer ??= mountAnswerTimer(root, form);
          form.querySelector('button[type="submit"]').disabled = false;
        },
        onPlaybackChange(playing) {
          if (playing) answerTimer?.pause();
          else answerTimer?.resume();
        },
      });
    }
    const voice = root.querySelector('.recovery-speaking');
    if (voice) {
      const { block, voice: limits } = view.data;
      speaking = mountRecoverySpeaking(voice, {
        profileId, request, limits, version: block.version, blockId, exerciseId: block.exercise.id,
        onConfirm: ticket => void send({ ticket }),
        onStale(message) {
          Object.assign(view, { data: null, error: message, heard: false, playbackMeasure: null, draft: '' });
          render('#recovery-practice-error');
        },
      });
    }
    if (focus) root.querySelector(focus)?.focus();
  }

  function checked(data) {
    if (data?.profileId !== profileId) {
      void profileChanged();
      throw Object.assign(new Error('Открыт другой профиль.'), { status: 409 });
    }
    if (typeof data.attemptContext !== 'string' || !Number.isSafeInteger(data.attemptRevision) || data.attemptRevision < 0 ||
        data.block?.id !== blockId || typeof data.block.version !== 'string' || !data.block.exercise ||
        (data.block.guidedInput !== undefined && data.block.guidedInput !== true) ||
        !Array.isArray(data.reviews) || (data.feedback && !Object.hasOwn(feedbackLabels, data.feedback.status))) {
      throw new Error('Сервер вернул неполные данные блока.');
    }
    const { recheck } = data;
    if (recheck != null && (recheck.id !== data.block.topicId || recheck.level !== data.block.level ||
        typeof recheck.title !== 'string' || !Number.isSafeInteger(recheck.remaining) ||
        recheck.remaining < 0 || typeof recheck.active !== 'boolean' ||
        recheck.availableAt !== undefined && !Number.isFinite(Date.parse(recheck.availableAt)))) {
      throw new Error('Сервер вернул неполные данные проверки темы.');
    }
    const { delayedCheck } = data;
    if (delayedCheck != null && (delayedCheck.topicId !== data.block.topicId ||
        !['locked', 'waiting', 'due', 'complete'].includes(delayedCheck.status) ||
        delayedCheck.status === 'waiting' && !Number.isFinite(Date.parse(delayedCheck.dueAt)))) {
      throw new Error('Сервер вернул неполные данные отложенной проверки.');
    }
    if (data.voiceDelayed != null && (!voiceDelayedHref(data.block) || !validVoiceDelayed(data.voiceDelayed))) {
      throw new Error('Сервер вернул неполные данные отложенной проверки слуха или речи.');
    }
    const { route } = data;
    const invalidLink = item => item && (typeof item.id !== 'string' || typeof item.title !== 'string');
    if (route != null && (!Number.isSafeInteger(route.position) || !Number.isSafeInteger(route.total) ||
        route.position < 1 || route.position > route.total ||
        invalidLink(route.next) || invalidLink(route.skip) ||
        route.lastWritten !== undefined && typeof route.lastWritten !== 'boolean' ||
        route.speakingPending !== undefined && typeof route.speakingPending !== 'boolean')) {
      throw new Error('Сервер вернул неполные данные последовательности блоков.');
    }
    const { variants, repairPractice } = data;
    const validBlockId = id => typeof id === 'string' && /^[a-z][a-z0-9-]+$/u.test(id);
    if (repairPractice != null && (!validBlockId(repairPractice.id) || repairPractice.id === blockId ||
        typeof repairPractice.title !== 'string' || !repairPractice.title.trim())) {
      throw new Error('Сервер вернул неполные данные целевой практики.');
    }
    if (variants != null && (typeof variants.exhausted !== 'boolean' ||
        variants.nextId !== undefined && !validBlockId(variants.nextId) ||
        variants.baseId !== undefined && (!validBlockId(variants.baseId) || typeof variants.basePassed !== 'boolean' ||
          typeof variants.seed !== 'string' || !/^[a-f0-9]{12}$/u.test(variants.seed)))) {
      throw new Error('Сервер вернул неполные данные дополнительных упражнений.');
    }
    return data;
  }

  async function load(focus = false) {
    if (!current() || view.busy) return;
    guidedRequest = undefined;
    guidedRecoveryActive = false;
    Object.assign(view, { data: null, stage: 'learn', busy: true, error: '', draft: '', pending: null, heard: false, playbackMeasure: null });
    render();
    try {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]);
      const result = await request(path, { signal });
      if (!current()) return;
      view.data = checked(result);
      if (view.data.feedback && !showExample) view.stage = 'result';
    } catch (error) {
      view.error = error.status ? error.message : 'Не удалось загрузить учебный блок.';
    } finally {
      view.busy = false;
      render(focus && (view.error ? '#recovery-practice-error' :
        showExample ? '#recovery-practice-example' : '#recovery-practice-title'));
    }
  }

  async function openGuidedInput() {
    if (!current() || view.busy || !view.data?.block.guidedInput) return;
    const { attemptContext, attemptRevision } = view.data;
    guidedRequest ??= { blockId, profileId, attemptContext, attemptRevision, requestId: crypto.randomUUID() };
    view.busy = true;
    view.error = '';
    guidedRecoveryActive = false;
    render();
    let focus = '#recovery-guided-title';
    try {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]);
      const data = await request('recovery-practice/guided-input', {
        signal, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(guidedRequest),
      });
      if (!current()) return;
      const input = data?.guidedInput;
      if (input?.blockId !== blockId || typeof input.title !== 'string' || typeof input.ime !== 'string' ||
          !Array.isArray(input.pairs) || input.pairs.length !== 4 || input.pairs.some(pair =>
            !pair || typeof pair.id !== 'string' || typeof pair.title !== 'string' || typeof pair.distinction !== 'string' ||
            !['hiragana', 'katakana'].includes(pair.script) || !Array.isArray(pair.signs) || pair.signs.length !== 2 ||
            pair.signs.some(sign => typeof sign?.answer !== 'string' || typeof sign?.reading !== 'string' ||
              typeof sign.example?.ja !== 'string' || typeof sign.example?.ru !== 'string'))) {
        throw new Error('Сервер вернул неполные данные учебного ввода.');
      }
      guidedInput = input;
      guidedRequest = undefined;
      guidedReturnStage = view.stage;
      view.stage = 'guided';
      guidedOpenedAt = Date.now();
      guidedTimer = setTimeout(leaveGuidedInput, 30 * 60_000);
    } catch (error) {
      focus = '#recovery-practice-error';
      guidedRecoveryActive = error.code === 'recovery_active';
      if (error.status && error.status < 500) guidedRequest = undefined;
      if (error.code === 'stale_session' || error.code === 'practice_changed') view.data = null;
      if (error.code === 'profile_changed') void profileChanged();
      view.error = error.status ? error.message : 'Не удалось открыть учебный ввод. Попробуйте ещё раз.';
    } finally {
      view.busy = false;
      render(focus);
    }
  }

  async function send(response = {}) {
    if (!current() || view.busy || view.stage !== 'question') return;
    const { version, exercise, skillId } = view.data.block;
    if ((skillId === 'listening' || exercise.audio) && !view.heard) return;
    if ((skillId === 'speaking' || exercise.spoken) && !view.pending && typeof response.ticket !== 'string') return;
    if (!view.pending) {
      const activeAnswerMs = answerTimer?.take();
      let playbackMs;
      if (activeAnswerMs !== undefined && view.heard && view.playbackMeasure) {
        closeAudio?.();
        closeAudio = null;
        playbackMs = view.playbackMeasure.read();
      }
      view.pending = { profileId, blockId, version, exerciseId: exercise.id, ...response,
        attemptContext: view.data.attemptContext, attemptRevision: view.data.attemptRevision,
        ...(sensei && { sensei }),
        ...(activeAnswerMs === undefined ? {} : { activeAnswerMs }),
        ...(playbackMs === undefined ? {} : { playbackMs }),
        requestId: crypto.randomUUID() };
    }
    view.busy = true;
    view.error = '';
    render();
    let focus = '#recovery-practice-focus';
    try {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]);
      const data = await request(path, {
        signal, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(view.pending),
      });
      if (!current()) return;
      view.data = checked(data);
      if (sensei && (data.sensei?.run !== sensei.run || !Number.isSafeInteger(data.sensei.spent) ||
          data.sensei.spent < 0 || data.sensei.spent > sensei.start)) {
        throw new Error('Проверьте подтверждение занятия Sensei.');
      }
      onAnswer?.(view.pending.exerciseId, data.sensei);
      view.pending = null;
      view.draft = '';
      view.heard = false;
      view.playbackMeasure = null;
      view.stage = 'result';
    } catch (error) {
      focus = '#recovery-practice-error';
      if (error.status && error.status < 500) {
        view.pending = null;
        if (sensei && sessionReturn && ['sensei_step_changed', 'stale_session'].includes(error.code)) senseiStepChanged = true;
        if (error.status !== 400) {
          view.data = null;
          view.heard = false;
          view.playbackMeasure = null;
        }
        view.error = error.message;
      } else {
        view.error = 'Подтверждение потеряно. Можно повторить отправку.';
        focus = '[data-practice-action="retry"]';
      }
    } finally {
      view.busy = false;
      render(focus);
    }
  }

  function leaveGuidedInput() {
    if (view.stage !== 'guided') return;
    clearTimeout(guidedTimer);
    guidedInput = undefined;
    view.stage = guidedReturnStage;
    if (view.stage === 'result') {
      // Re-read the check link after the reveal changed its availability.
      view.data = null;
      void load(true);
    } else render('[data-practice-action="guided"]');
  }

  const events = { signal: controller.signal };
  root.ownerDocument?.addEventListener('visibilitychange', () => {
    if (Date.now() - guidedOpenedAt >= 30 * 60_000) leaveGuidedInput();
  }, events);
  root.addEventListener('click', event => {
    const action = event.target.closest('[data-practice-action]')?.dataset.practiceAction;
    if (view.busy) return;
    const guidedCheck = event.target.closest('[data-guided-check]');
    if (guidedCheck && view.stage === 'guided') checkGuidedSign(guidedCheck.closest('[data-guided-sign]'));
    if (!action) return;
    if (action === 'reload') void load(true);
    else if (action === 'retry') void send();
    else if (action === 'final-text') void openTextFinal();
    else if (action === 'guided') void openGuidedInput();
    else if (action === 'leave-guided') leaveGuidedInput();
    else if (view.data && !view.pending) {
      view.stage = action === 'start' ? 'question' : 'learn';
      view.error = '';
      guidedRecoveryActive = false;
      view.draft = '';
      view.heard = false;
      view.playbackMeasure = null;
      render(action === 'start' ? '#recovery-practice-focus' : '#recovery-practice-title');
    }
  }, events);
  root.addEventListener('keydown', event => {
    if (view.stage !== 'guided' || event.key !== 'Enter' || event.isComposing || event.keyCode === 229 ||
        !event.target.matches('[data-guided-sign] input')) return;
    event.preventDefault();
    checkGuidedSign(event.target.closest('[data-guided-sign]'));
  }, events);
  root.addEventListener('input', event => {
    if (event.target.name === 'answer') view.draft = event.target.value;
  }, events);
  root.addEventListener('submit', event => {
    if (!event.target.hasAttribute('data-recovery-practice-answer')) return;
    event.preventDefault();
    view.draft = String(new FormData(event.target).get('answer') ?? '');
    void send({ answer: view.draft });
  }, events);
  if (profileId) void load(showExample);
  else {
    view.error = 'Практика восстановления доступна в локальном профиле.';
    render();
  }
  return () => {
    clearTimeout(guidedTimer);
    controller.abort();
    answerTimer?.close();
    closeAudio?.();
    speaking?.close();
  };
}
