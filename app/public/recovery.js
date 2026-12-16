import { createRecoveryPlaybackMeasure, mountRecoveryAudio, recoveryAudioTranscript, recoveryTextPractice } from './recovery-audio.js';
import { assessmentDetails } from './answer-assessment.js';
import { mountRecoverySpeaking } from './sensei-voice.js';
import { mountAnswerTimer } from './answer-timer.js';
import { readSenseiBudget, withSenseiBudget } from './sensei-session.js';
import { practiceTopics } from './practice-topics.js';
import { deepLessonHref, wishesLink } from './wishes.js';

const levels = ['N5', 'N4', 'N3', 'N2', 'N1'];
const timestamp = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short' });
const speakingNote = '<p class="meta">Оценка содержания устного ответа. Произношение не оценивается.</p>';
const voiceDelayedTopics = new Map([
  ['n5-wishes-and-purpose', 'N5'],
  ['n4-requests-help-and-actions', 'N4'],
]);
const voiceDelayedMessages = {
  locked: 'Отложенная проверка откроется через 72 часа после первого верного ответа в учебном блоке.',
  waiting: 'Отложенная проверка откроется',
  due: 'Доступны два свежих задания для отложенной проверки.',
  active: 'Отложенная проверка уже начата.',
  complete: 'Отложенная проверка пройдена.',
  exhausted: 'Свежие задания для отложенной проверки закончились.',
};

const grammarLabels = new Map([
  ['item-action', 'Желание получить вещь и сделать что-то'],
  ['purpose', 'Цель движения'],
  ['question-negative', 'Вопрос о желании и отрицательный ответ'],
  ['request', 'Просьба к собеседнику'],
  ['offer', 'Предложение своей помощи'],
  ['ongoing', 'Действие прямо сейчас'],
  ['permission', 'Разрешение'],
  ['prohibition', 'Запрет'],
  ['state', 'Состояние и владение'],
  ['sequence', 'Последовательность действий'],
  ['after', 'Действие после другого действия'],
  ['part', 'Предмет и его часть'],
  ['attributes', 'Соединение признаков'],
  ['refrain', 'Просьба воздержаться от действия'],
  ['obligation', 'Обязанность'],
  ['optional', 'Необязательное действие'],
  ['deadline', 'Крайний срок'],
]);

export function grammarResultsMarkup(rows) {
  if (!Array.isArray(rows) || !rows.length || !rows.every(row =>
    grammarLabels.has(row?.id) && Number.isSafeInteger(row.answered) && row.answered >= 0 &&
    Number.isSafeInteger(row.correct) && row.correct >= 0 && row.correct <= row.answered)) return '';
  const items = rows.map(({ id, answered, correct }) => {
    const score = answered ? 'верно ' + correct + ' из ' + answered : 'пока нет ответа';
    return '<li>' + grammarLabels.get(id) + ' · <strong>' + score + '</strong></li>';
  });
  return '<div class="grammar-results"><p><strong>Самостоятельные ответы по теме</strong></p>' +
    '<ul class="recovery-bands">' + items.join('') + '</ul>' +
    '<p class="meta">По каждому заданию учтён последний самостоятельный ответ. Тренировка и пропуски в счёт не входят.</p></div>';
}

export function voiceDelayedHref({ skillId, level, topicId }) {
  if (!['listening', 'speaking'].includes(skillId) || !voiceDelayedTopics.has(topicId) ||
      voiceDelayedTopics.get(topicId) !== level) return null;
  return '#/recovery/' + skillId + '?' + new URLSearchParams({ level, topic: topicId, purpose: 'voice-delayed' });
}

export function validVoiceDelayed(check) {
  return Object.hasOwn(voiceDelayedMessages, check?.status) &&
    (check.dueAt === null && check.status !== 'waiting' ||
      typeof check.dueAt === 'string' && Number.isFinite(Date.parse(check.dueAt)));
}

export function voiceDelayedStatus(check, escape, recognitionUnavailable = false) {
  if (!validVoiceDelayed(check)) return '';
  const message = check.status === 'due' && recognitionUnavailable
    ? 'Для устной проверки включите распознавание речи на ПК.' : voiceDelayedMessages[check.status];
  return `<p class="meta" data-voice-delayed-status="${check.status}">${message}${
    check.status === 'waiting' ? ` <time datetime="${escape(check.dueAt)}">${escape(timestamp.format(new Date(check.dueAt)))}</time>.` : ''
  }</p>`;
}

export function mountRecovery(root, { skillId, preferredLevel, preferredTopic, purpose, sessionReturn,
  profileId, request, escape, feedbackSource, profileChanged, onAnswer }) {
  const delayedRequested = purpose === 'voice-delayed' &&
    Boolean(voiceDelayedHref({ skillId, level: preferredLevel, topicId: preferredTopic }));
  const params = new URLSearchParams();
  if (skillId) params.set('skill', skillId);
  if (skillId && preferredTopic && levels.includes(preferredLevel)) {
    params.set('level', preferredLevel);
    params.set('topic', preferredTopic);
    if (purpose === 'n4-entry' || delayedRequested) params.set('purpose', purpose);
  }
  const path = skillId ? 'recovery?' + params : 'recovery';
  const controller = new AbortController();
  const view = { data: null, busy: false, error: '', draft: '', pending: null, heard: false, playbackMeasure: null };
  let closeAudio;
  let speaking;
  let answerTimer;
  let composing = false;
  let nextPreferredLevel = params.has('topic') ? null : preferredLevel;
  const current = () => !controller.signal.aborted && root.isConnected;
  const actButton = (action, label, style = 'primary') =>
    `<button class="button ${style}" type="button" data-recovery-action="${action}"${view.busy || view.pending ? ' disabled' : ''}>${label}</button>`;
  const planLink = (style = 'outline') =>
    `<a class="button ${style}" href="${escape(sessionReturn?.() ?? '#/today')}">${sessionReturn ? 'К занятию Sensei' : 'К дневному плану'}</a>`;
  const isRequestedTopic = topic => topic && topic.id === preferredTopic && topic.level === preferredLevel;
  const delayedReady = target => isRequestedTopic(target) && target.voiceDelayed?.status === 'due' && target.remaining === 2;

  function date(value) {
    return value && Number.isFinite(Date.parse(value))
      ? `<time datetime="${escape(value)}">${escape(timestamp.format(new Date(value)))}</time>` : '';
  }

  function allSkipped(result) {
    return result?.attempts?.length > 0 && result.attempts.every(attempt => attempt.status === 'skipped');
  }

  function status(result) {
    if (result?.targetTopic) return 'Проверка темы «' + result.targetTopic.title + '» · ' + result.targetTopic.level;
    if (allSkipped(result)) {
      return result.highestSupportedLevel ? 'Все задания пропущены · прежний ориентир сложности ' + result.highestSupportedLevel
        : 'Все задания пропущены';
    }
    return result?.highestSupportedLevel ? 'Ориентир для следующих заданий · ' + result.highestSupportedLevel
      : 'Пока мало ответов для выбора сложности';
  }

  function skillOverview(skill) {
    const active = ['question', 'feedback'].includes(skill.step);
    const latestGeneral = Object.hasOwn(skill, 'latestGeneral') ? skill.latestGeneral :
      skill.latest?.targetTopic ? null : skill.latest;
    const latestTopic = Object.hasOwn(skill, 'latestTopic') ? skill.latestTopic :
      skill.latest?.targetTopic ? skill.latest : null;
    const bands = latestTopic?.checkedBands ?? [];
    const total = field => bands.reduce((sum, band) => sum + (band[field] ?? 0), 0);
    const generalLabel = allSkipped(latestGeneral) ? 'Последняя общая проверка' : 'Последняя общая оценка';
    return `${latestGeneral ? `<p class="meta" data-recovery-general>${generalLabel} · ${escape(status(latestGeneral))}</p>` :
      latestTopic ? '<p class="meta" data-recovery-general>Общей оценки навыка пока нет.</p>' :
      skill.levels.length && !active ? '<p class="meta">Проверка ещё не проводилась.</p>' : ''}
      ${latestTopic ? `<p class="meta" data-recovery-topic>${escape(status(latestTopic))}
        ${bands.length ? ` · верно ${total('correct')} · к разбору ${total('incorrect')} · пропущено ${total('skipped')}` : ''}
        ${total('review') ? ` · нужна сверка ${total('review')}` : ''}
        ${total('recognition') ? ` · расшифровка отклонена ${total('recognition')}` : ''}
      </p>` : ''}
      ${active ? skill.activeTopic
        ? `<p class="meta" data-recovery-active>Не завершена проверка темы «${escape(skill.activeTopic.title)}» · ${escape(skill.activeTopic.level)}</p>`
        : '<p class="meta" data-recovery-active>Не завершена общая проверка навыка.</p>' : ''}`;
  }

  function listSkills({ skills, voice }) {
    return `<section class="lesson-route-panel wishes-recovery-entry" aria-labelledby="practice-entry-title">
        <h2 id="practice-entry-title">Углублённая практика по теме</h2>
        <ul>${practiceTopics.map(({ topicId, title }) =>
          `<li><a class="text-link" href="${escape(deepLessonHref(topicId, sessionReturn))}">${escape(title)}</a></li>`).join('')}</ul>
      </section>
      <p class="subheading">Выберите навык для короткой проверки. Сложность подбирается для каждого навыка отдельно.</p>
      <ul class="recovery-skills">${skills.map(skill => `<li class="memory-card">
        <h2>${skill.levels.length
          ? `<a class="text-link" href="#/recovery/${encodeURIComponent(skill.id)}">${escape(skill.title)}</a>`
          : escape(skill.title)}</h2>
        <p>${skill.levels.length ? 'Задания ' + escape(skill.levels.join(', ')) : 'Проверяемые задания ещё готовятся.'}</p>
        ${skill.id === 'speaking' && skill.levels.length && !voice?.transcription
          ? '<p class="meta">Локальное распознавание речи недоступно.</p>' : ''}
        ${skillOverview(skill)}
      </li>`).join('')}</ul>`;
  }

  function startForm(data, label) {
    if (delayedRequested) return delayedEntry(data, label);
    if (!data.coveredLevels?.length) return '';
    if (purpose === 'n4-entry' && data.target) {
      if (data.target.entryStatus === 'entry-check-changed') return '<p>Эта проба сейчас не назначена. Продолжите с текущего шага плана.</p>' + planLink('primary');
      if (data.target.entryStatus === 'entry-check-confirmed') return '<p>Этот навык подтверждён.</p>' + planLink('primary');
      if (data.target.entryStatus === 'recovery-practice') return '<p>После ошибки план предложил практику по этому навыку.</p>' + planLink('primary');
      return targetForm(data.target, data.textAlternative) + planLink();
    }
    const choices = levels.slice(levels.indexOf(data.coveredLevels[0]));
    const suggested = data.step === 'complete' ? data.nextStartLevel : null;
    const selected = [nextPreferredLevel, suggested, data.requestedLevel].find(level => choices.includes(level)) ?? choices[0];
    return `${data.target ? targetForm(data.target, data.textAlternative) : ''}<form class="recovery-start" data-recovery-form="start">
      <label for="recovery-start-level">Уровень для первого задания</label>
      <select id="recovery-start-level" name="level"${view.pending ? ' disabled' : ''}>
        ${choices.map(level => `<option value="${level}"${level === selected ? ' selected' : ''}>${level}</option>`).join('')}
      </select>
      <button class="button ${data.target ? 'outline' : 'primary'}" type="submit"${view.pending ? ' disabled' : ''}>${data.target ? 'Начать общую проверку навыка' : label}</button>
    </form>`;
  }

  function delayedEntry({ target, voice }, label = 'Начать отложенную проверку') {
    const check = target?.voiceDelayed;
    const recognitionUnavailable = skillId === 'speaking' && voice?.transcription === false &&
      check?.status === 'due' && !delayedReady(target);
    return `${target ? `<p><strong>Тема «${escape(target.title)}» · ${escape(target.level)}</strong></p>` : ''}
      ${voiceDelayedStatus(check, escape, recognitionUnavailable) || '<p>Отложенная проверка пока недоступна.</p>'}
      ${delayedReady(target) ? `<form class="recovery-start" data-recovery-form="target">
        <button class="button primary" type="submit"${view.pending ? ' disabled' : ''}>${label}</button>
      </form>` : recognitionUnavailable ? actButton('reload', 'Обновить доступность', 'outline') : ''}
      ${planLink()}`;
  }

  function targetForm(target, textAlternative) {
    const textPractice = recoveryTextPractice(textAlternative);
    const availableAt = date(target.availableAt);
    return `<p><strong>Тема «${escape(target.title)}» · ${escape(target.level)}</strong></p>
      ${target.remaining ? `<p class="meta">Новых заданий по теме — ${target.remaining}.</p>
        <form class="recovery-start" data-recovery-form="target">
          <button class="button primary" type="submit"${view.pending ? ' disabled' : ''}>${purpose === 'n4-entry' ? 'Начать самостоятельную пробу' : 'Проверить эту тему'}</button>
        </form>` : availableAt ? `<p class="meta">Следующая проба станет доступна ${availableAt}.</p>`
          : purpose === 'n4-entry' ? '<p class="meta">Для проверки нужны новые задания. Дневной план покажет доступное продолжение.</p>'
          : '<p class="meta">Для проверки этой темы нужны новые независимые задания. Можно открыть общую проверку навыка.</p>'}
      ${textPractice ? `<p>${textPractice}</p>` : ''}`;
  }

  function questionScreen(data) {
    const { question, progress } = data;
    const delayed = data.purpose === 'voice-delayed';
    const textPractice = delayed ? '' : recoveryTextPractice(data.textAlternative);
    const position = delayed ? `${progress.answered + 1} из 2` : `${progress.answered + 1} из не более чем ${progress.limit}`;
    const prompt = `<p class="meta">${escape(question.level)} · Задание ${position}</p>
      ${!delayed && progress.answered === 0 && data.startLevel !== data.requestedLevel
        ? `<p class="meta">По вашему выбору ${escape(data.requestedLevel)} первая доступная проба — ${escape(data.startLevel)}.</p>` : ''}
      ${!delayed && question.practice ? '<p class="meta">Повторная практика</p>' : ''}
      <p class="question-prompt" id="recovery-prompt">${escape(question.prompt)}</p>`;
    if (skillId === 'speaking' || question.spoken) return `${prompt}${speakingNote}
      ${view.pending ? '' : '<div class="recovery-speaking"></div>'}
      <div class="actions">${actButton('skip', 'Пропустить', 'outline')}${view.pending ? '' : textPractice}</div>`;
    const requiresAudio = skillId === 'listening' || Boolean(question.audio);
    const options = question.kind === 'choice'
      ? `<fieldset class="choices"><legend class="sr-only">Вариант ответа</legend>${question.options.map(option =>
        `<label class="choice"><input type="radio" name="answer" value="${escape(option)}" required
          ${option === view.draft ? ' checked' : ''}><span>${escape(option)}</span></label>`
      ).join('')}</fieldset>`
      : `<label class="answer-label" for="recovery-answer">Ваш ответ</label>
        <input id="recovery-answer" name="answer" autocomplete="off" maxlength="240" required value="${escape(view.draft)}">`;
    return `${prompt}
      ${!delayed && question.ja ? `<p class="prompt-ja" lang="ja">${escape(question.ja)}</p>` : ''}
      ${requiresAudio && !view.pending ? '<div class="recovery-audio"></div>' : ''}
      <form data-recovery-form="answer" aria-labelledby="recovery-prompt">
        <fieldset class="lesson-route-fields"${view.pending ? ' disabled' : ''}>
          ${options}
          <div class="actions">
            <button type="submit" class="button primary"${requiresAudio && !view.heard ? ' disabled' : ''}>Проверить ответ</button>
            ${actButton('skip', 'Пропустить', 'outline')}
            ${view.pending ? '' : textPractice}
          </div>
        </fieldset>
      </form>`;
  }

  function feedbackScreen({ feedback, question, textAlternative, purpose: feedbackPurpose, progress, grammarRecheck }) {
    if (grammarRecheck) {
      const message = feedback.status === 'skipped' ? 'Задание пропущено.' : 'Ответ сохранён.';
      return `<p class="meta">Задание ${progress.answered} из 2</p><p>${message}</p>
        <div class="actions">${actButton('advance', 'Продолжить')}</div>`;
    }
    if (feedbackPurpose === 'voice-delayed') {
      const message = feedback.skipReason === 'recognition' ? 'Расшифровка отклонена.' :
        feedback.status === 'skipped' ? 'Задание пропущено.' :
          feedback.status === 'review' ? 'Отметка сохранена для сверки без зачёта.' : 'Ответ сохранён.';
      return `<p class="meta">Задание ${progress.answered} из 2</p><p>${message}</p>
        <div class="actions">${actButton('advance', progress.answered === 2 ? 'Показать итог' : 'Следующее задание')}</div>`;
    }
    const spoken = skillId === 'speaking' || question?.spoken;
    const speechReview = spoken && feedback.status === 'review';
    const label = feedback.skipReason === 'recognition' ? 'Расшифровка отклонена' :
      speechReview ? 'Устный ответ на сверке' :
        { correct: 'Верно', incorrect: 'Разберём ответ', skipped: 'Задание пропущено', review: 'Нужно сверить' }[feedback.status];
    const feedbackClass = speechReview ? 'lesson-route-example' : feedback.status === 'incorrect' ? 'feedback incorrect' : 'feedback';
    return `<div class="${feedbackClass}">
        <p class="feedback-title">${label}</p>
        ${feedback.skipReason === 'recognition' ? '<p>Задание можно снова пройти в следующей проверке.</p>' : ''}
        ${feedback.status !== 'review' ? assessmentDetails(feedback.assessment, escape) : ''}
        ${spoken && feedback.status !== 'skipped' && !speechReview ? speakingNote : ''}
        ${feedback.practice ? '<p>Повторная практика.</p>' : ''}
        ${speechReview ? '<p>Отметка сохранена без зачёта. Произношение не оценивалось.</p>' :
          feedback.status === 'review' ? `<p>Ответ сохранён для сверки. Оценка навыка учитывает проверенные ответы.</p>
          ${feedback.reviewAnswer ? `<p>Ваш ответ</p><p class="prompt-ja" lang="ja">${escape(feedback.reviewAnswer)}</p>` : ''}
          ${feedback.expected ? '<p>Пример ответа</p>' : ''}` : ''}
        ${!speechReview && feedback.status !== 'skipped' && feedback.expected
          ? `<p class="prompt-ja" lang="${question?.audio ? 'ru' : 'ja'}">${escape(feedback.expected)}</p>` : ''}
        ${!speechReview ? recoveryAudioTranscript(feedback, question?.audio, escape) : ''}
        ${!speechReview && feedback.status !== 'skipped' && feedback.explanation ? `<p>${escape(feedback.explanation)}</p>` : ''}
        ${feedbackSource(feedback.source)}
      </div>
      <div class="actions">${actButton('advance', 'Продолжить')}${feedback.status === 'skipped' && !view.pending
        ? recoveryTextPractice(textAlternative) : ''}</div>`;
  }

  function topics(title, blocks, link = false) {
    if (!blocks?.length) return '';
    return `<details class="recovery-topics"${link ? ' open' : ''}>
      <summary>${title}</summary>
      <ul>${blocks.map(block => {
        const label = escape(block.level + ' · ' + block.title);
        const check = block.reason === 'further-check' ? block.check : null;
        const fallbackHref = block.practiceBlockId ? '#/recovery-practice/' + encodeURIComponent(block.practiceBlockId)
          : block.lessonId ? '#/lesson/' + encodeURIComponent(block.lessonId)
            : '#/coverage?' + new URLSearchParams({ level: block.level, topic: block.topicId });
        const href = check?.remaining > 0 || check?.availableAt
          ? '#/recovery/' + encodeURIComponent(skillId) + '?' + new URLSearchParams({ level: check.level, topic: check.id })
          : fallbackHref;
        const reason = { gap: 'к разбору', prerequisite: 'предпосылка',
          'further-check': check?.remaining === 0
            ? check.availableAt ? 'следующая проба доступна позже' : 'свежих заданий для проверки пока нет'
            : 'следующая проверка',
          continue: 'предварительный ориентир сложности', 'uncovered-prerequisite': 'для этого навыка нет отдельной пробы' }[block.reason];
        return `<li>${link ? `<a class="text-link" href="${escape(href)}">${label}</a>` : label}
          ${reason && (link || block.reason === 'uncovered-prerequisite') ? `<span class="meta"> · ${reason}</span>` : ''}</li>`;
      }).join('')}</ul>
    </details>`;
  }

  function supportingPractice(blocks) {
    if (!blocks?.length) return '';
    return `<details class="recovery-topics recovery-supporting-practice" open>
      <summary>Практика по смежным навыкам</summary>
      <ul>${blocks.map(block => `<li>
        <a class="text-link" href="#/recovery-practice/${encodeURIComponent(block.practiceBlockId)}">
          ${escape(block.level + ' · ' + block.title)}
        </a>
        <p class="meta">${escape(block.skillTitle)}</p>
        <p>${escape(block.explanation)}</p>
      </li>`).join('')}</ul>
    </details>`;
  }

  function resultScreen(data) {
    const result = data.result;
    if (result.purpose === 'voice-delayed') {
      const passed = result.voiceDelayedOutcome === 'passed';
      const actions = !delayedRequested ? startForm(data, 'Начать обычную проверку') :
        passed ? planLink() : delayedEntry(data, 'Начать повторную проверку');
      return `<p><strong>${passed ? 'Отложенная проверка пройдена' : 'Отложенная проверка пока не пройдена'}</strong></p>
        <p>Для зачёта нужны два верных ответа в одной проверке.${skillId === 'speaking' ? ' Произношение не оценивалось.' : ''}</p>
        ${actions}`;
    }
    if (view.finishedEntry) return `<p><strong>${escape(status(result))}</strong></p>
      <p>План предложит следующий шаг по результату этой пробы.</p>${planLink('primary')}`;
    const hasContinuation = result.recommendedBlocks?.some(block => block.reason === 'continue');
    const note = result.targetTopic ? 'Результат относится к этой теме. Общий диапазон навыка оценивается отдельно.'
      : allSkipped(result) ? 'Пропуски сохранены. Можно начать проверку снова.'
        : 'Эти ответы помогают выбрать сложность. Самостоятельное применение проверяется на новой задаче без подсказки, удержание — после перерыва.';
    return `<p><strong>${escape(status(result))}</strong></p>
      <p class="meta">${note}</p>
      ${skillId === 'speaking' && result.checkedBands?.some(band => band.review > 0)
        ? '<p class="meta">Реплики на сверке не входят в оценку навыка.</p>' : ''}
      ${result.checkedBands?.length ? `<ul class="recovery-bands">${result.checkedBands.map(band => `<li>
        <strong>${escape(band.level)}</strong>
        · верно ${band.correct} · к разбору ${band.incorrect} · пропущено ${band.skipped}
        ${band.review ? `· нужна сверка ${band.review}` : ''}
        ${band.recognition ? `· из них расшифровка отклонена ${band.recognition}` : ''}
        ${band.practiceCorrect || band.practiceIncorrect ? `· повторная практика ${band.practiceCorrect + band.practiceIncorrect}` : ''}
      </li>`).join('')}</ul>` : ''}
      ${grammarResultsMarkup(result.grammarResults)}
      ${reviewAnswers(result)}
      ${topics(hasContinuation ? 'Продолжить практику' : 'Темы для восстановления', result.recommendedBlocks, true)}
      ${supportingPractice(result.supportingPractice)}
      ${topics('Предпосылки, которые стоит проверить', result.prerequisiteTopics)}
      ${topics('Темы без результата', result.uncheckedTopics)}
      ${topics('Темы без диагностических заданий', data.uncoveredTopics)}
      ${startForm(data, delayedRequested ? 'Начать отложенную проверку' : 'Проверить ещё раз')}`;
  }

  function reviewAnswers(result) {
    if (skillId === 'speaking') return '';
    const answers = result.attempts?.filter(attempt => attempt.status === 'review' && attempt.reviewAnswer);
    return answers?.length ? `<details class="recovery-topics">
      <summary>Ответы для сверки</summary>
      <ul>${answers.map(({ reviewAnswer }) => `<li lang="ja">${escape(reviewAnswer)}</li>`).join('')}</ul>
    </details>` : '';
  }

  function historyEntry(result) {
    const bands = result.checkedBands;
    const recognition = bands?.reduce((total, band) => total + (band.recognition ?? 0), 0);
    const review = bands?.reduce((total, band) => total + (band.review ?? 0), 0);
    const details = bands?.length ? ' · Диапазоны ' + bands.map(({ level }) => level).join(', ') +
      ' · Пропущено ' + bands.reduce((total, { skipped }) => total + (skipped ?? 0), 0) : '';
    const delayedLabel = result.voiceDelayedOutcome === 'passed' ? 'Отложенная проверка пройдена' : 'Отложенная проверка не пройдена';
    const label = result.purpose === 'voice-delayed' ? delayedLabel +
      (result.targetTopic ? ' · Тема «' + result.targetTopic.title + '»' : '') : status(result);
    return `<li>${date(result.completedAt)} · ${escape(label + details)}
      ${review ? ` · Нужна сверка ${escape(String(review))}` : ''}
      ${recognition ? ` · Расшифровка отклонена ${recognition}` : ''}${reviewAnswers(result)}</li>`;
  }

  function skillScreen(data) {
    if (data.step === 'resume') {
      const topic = data.voiceDelayedResume;
      const link = voiceDelayedHref({ skillId, level: topic.level, topicId: topic.id });
      const session = sessionReturn?.();
      const budget = session && readSenseiBudget(new URLSearchParams(session.split('?')[1]));
      const href = budget ? withSenseiBudget(link, { ...budget, step: undefined }) : link;
      return `<section class="panel narrow">
        <h2 id="recovery-step" tabindex="-1">Отложенная проверка</h2>
        <p>Сначала завершите начатую проверку по теме «${escape(topic.title)}».</p>
        <a class="button primary" href="${escape(href)}">Продолжить отложенную проверку</a>
      </section>`;
    }
    const active = ['question', 'feedback'].includes(data.step);
    const targetStatus = data.target?.voiceDelayed?.status;
    const sameDelayedResult = data.result?.purpose === 'voice-delayed' && isRequestedTopic(data.result.targetTopic) &&
      (data.result.voiceDelayedOutcome === 'passed' ? targetStatus === 'complete' : ['due', 'exhausted'].includes(targetStatus));
    const showDelayedPreview = delayedRequested && !active && !sameDelayedResult;
    const delayed = active ? data.purpose === 'voice-delayed' : data.result?.purpose === 'voice-delayed';
    const title = delayed || showDelayedPreview ? 'Отложенная проверка' : data.availableAt ? 'Пауза перед проверкой' : {
      intro: 'Начать проверку', unavailable: 'Доступность заданий', question: 'Проверочное задание',
      feedback: 'Результат задания', complete: 'Результаты проверки',
    }[data.step];
    let panel;
    if (data.step === 'question') panel = data.availableAt
      ? `<p>Проверка продолжится после паузы. Задание станет доступно ${date(data.availableAt)}.</p>
        <div class="actions">${actButton('reload', 'Проверить доступность', 'outline')}</div>`
      : questionScreen(data);
    else if (data.step === 'feedback') panel = feedbackScreen(data);
    else if (showDelayedPreview) panel = delayedEntry(data);
    else if (data.step === 'complete') panel = resultScreen(data);
    else if (data.grammarRecheckResume) {
      const { id, level } = data.grammarRecheckResume;
      const href = '#/recovery/grammar?' + new URLSearchParams({ level, topic: id });
      panel = `<p>Завершите начатую проверку грамматики.</p>
        <a class="button primary" href="${escape(href)}">Продолжить проверку</a>`;
    }
    else panel = `${data.coveredLevels.length
      ? `<p>Для этого навыка есть задания ${escape(data.coveredLevels.join(', '))}.</p>`
      : '<p>Проверяемые задания для этого навыка ещё готовятся.</p>'}
      ${data.step === 'unavailable' && data.coveredLevels.length ? '<p>Выберите уровень с доступными заданиями.</p>' : ''}
      ${topics('Темы без диагностических заданий', data.uncoveredTopics)}
      ${startForm(data, 'Начать проверку')}`;
    return `<a class="text-link back" href="#/recovery">Все навыки</a>
      <section class="recovery-panel narrow" aria-labelledby="recovery-step">
        <h2 id="recovery-step" tabindex="-1">${escape(title)} · ${escape(data.title)}</h2>
        ${delayedRequested && active && !(delayed && isRequestedTopic(data.targetTopic))
          ? '<p class="meta">Закончите текущую проверку, чтобы открыть отложенную.</p>' : ''}
        ${['question', 'feedback'].includes(data.step) && data.targetTopic
          ? `<p class="meta">Тема «${escape(data.targetTopic.title)}» · ${escape(data.targetTopic.level)}</p>` : ''}
        ${['question', 'feedback'].includes(data.step) && data.target && data.target.id !== data.targetTopic?.id
          ? `<p class="meta">После текущей проверки можно выбрать тему «${escape(data.target.title)}».</p>` : ''}
        ${panel}
        ${!delayed && !delayedRequested && !data.grammarRecheck && !data.grammarRecheckResume &&
          ['intro', 'complete', 'feedback'].includes(data.step)
          ? [data.targetTopic?.id, data.target?.id, data.result?.targetTopic?.id].filter(id => deepLessonHref(id)).slice(0, 1)
            .map(id => `<div class="actions">${wishesLink('outline', id, sessionReturn)}</div>`).join('') : ''}
        ${data.uncoveredLevels?.length && ['intro', 'complete'].includes(data.step)
          ? `<p class="meta">Задания ещё готовятся для ${escape(data.uncoveredLevels.join(', '))}.</p>` : ''}
      </section>
      ${!(delayed && active) && data.history?.length ? `<details class="recovery-history narrow">
        <summary>История проверок</summary>
        <ol>${data.history.map(historyEntry).join('')}</ol>
      </details>` : ''}`;
  }

  function render(focus) {
    if (!current()) return;
    answerTimer?.close();
    answerTimer = null;
    closeAudio?.();
    closeAudio = null;
    speaking?.close();
    speaking = null;
    root.setAttribute('aria-busy', String(view.busy));
    const main = view.data ? skillId ? skillScreen(view.data) : listSkills(view.data) :
      view.busy ? '<p role="status">Загружаем диагностику…</p>' : '';
    const error = view.error ? `<p class="form-error" id="recovery-error" role="alert" tabindex="-1">${escape(view.error)}</p>
      ${view.pending ? '<button class="button outline" type="button" data-recovery-action="retry">Повторить отправку</button>'
        : '<button class="button outline" type="button" data-recovery-action="reload">Загрузить ещё раз</button>'}` : '';
    root.innerHTML = main + error;
    const question = view.data?.step === 'question' ? view.data.question : null;
    const form = root.querySelector('[data-recovery-form="answer"]');
    const canMeasure = form && question && !question.practice && !question.spoken &&
      skillId !== 'speaking' && !view.busy && !view.pending;
    const measureListening = canMeasure && skillId === 'listening' && question.kind === 'choice' && question.audio;
    const measureText = canMeasure && ['choice', 'input'].includes(question.kind) && !question.audio && skillId !== 'listening';
    if (measureText || measureListening && view.heard) answerTimer = mountAnswerTimer(root, form);
    const audio = root.querySelector('.recovery-audio');
    if (audio) {
      closeAudio = mountRecoveryAudio(audio, view.data.question.audio, {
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
      const { version, revision, question, voice: limits } = view.data;
      speaking = mountRecoverySpeaking(voice, {
        profileId, request, limits, version, revision, exerciseId: question.id,
        onConfirm: ticket => void send('speak', { exerciseId: question.id, ticket }),
        onSkipRejected: () => void send('skip', { exerciseId: question.id, skipReason: 'recognition' }),
        onStale(message) {
          Object.assign(view, { data: null, error: message, heard: false, playbackMeasure: null, draft: '' });
          render('#recovery-error');
        },
      });
    }
    if (focus) root.querySelector(focus)?.focus();
  }

  function validate(data) {
    if (data?.profileId !== profileId) {
      void profileChanged();
      throw Object.assign(new Error('Открыт другой профиль.'), { status: 409 });
    }
    const validTopic = topic => typeof topic?.id === 'string' && typeof topic.title === 'string' && levels.includes(topic.level);
    if (typeof data.version !== 'string' || (skillId
      ? data.skillId !== skillId || !Array.isArray(data.coveredLevels) || !Number.isSafeInteger(data.revision) ||
        typeof data.attemptContext !== 'string'
      : !Array.isArray(data.skills))) {
      throw new Error('Сервер вернул неполные данные диагностики.');
    }
    if ((data.target != null && (!validTopic(data.target) ||
        !Number.isSafeInteger(data.target.remaining) || data.target.remaining < 0 ||
        data.target.availableAt !== undefined && !Number.isFinite(Date.parse(data.target.availableAt)))) ||
        (data.targetTopic != null && !validTopic(data.targetTopic)) ||
        (data.grammarRecheckResume != null && (skillId !== 'grammar' || !validTopic(data.grammarRecheckResume))) ||
        (data.availableAt !== undefined && (data.step !== 'question' || !Number.isFinite(Date.parse(data.availableAt)))) ||
        (data.result?.targetTopic != null && !validTopic(data.result.targetTopic))) {
      throw new Error('Сервер вернул неполные данные о теме диагностики.');
    }
    if (data.step === 'resume' && (!validTopic(data.voiceDelayedResume) ||
        !voiceDelayedHref({ skillId, level: data.voiceDelayedResume.level, topicId: data.voiceDelayedResume.id }))) {
      throw new Error('Не удалось определить тему начатой проверки.');
    }
    if (data.target?.voiceDelayed != null && (!validVoiceDelayed(data.target.voiceDelayed) ||
        !voiceDelayedHref({ skillId, level: data.target.level, topicId: data.target.id }) ||
        ![0, 2].includes(data.target.remaining) || data.target.remaining === 2 && data.target.voiceDelayed.status !== 'due')) {
      throw new Error('Сервер вернул неполные данные отложенной проверки.');
    }
    if (data.purpose === 'voice-delayed' && ['question', 'feedback'].includes(data.step) &&
        (!voiceDelayedHref({ skillId, level: data.targetTopic?.level, topicId: data.targetTopic?.id }) ||
          data.progress?.limit !== 2 || !Number.isSafeInteger(data.progress.answered) ||
          data.progress.answered < (data.step === 'question' ? 0 : 1) ||
          data.progress.answered > (data.step === 'question' ? 1 : 2))) {
      throw new Error('Сервер вернул неполные данные текущего шага отложенной проверки.');
    }
    if (data.result?.purpose === 'voice-delayed' && !['passed', 'failed'].includes(data.result.voiceDelayedOutcome)) {
      throw new Error('Сервер вернул неполный итог отложенной проверки.');
    }
    return data;
  }

  async function load(focus = false) {
    if (!current() || view.busy) return;
    Object.assign(view, { data: null, busy: true, error: '', pending: null, draft: '', heard: false, playbackMeasure: null });
    render();
    try {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]);
      const data = await request(path, { signal });
      if (current()) view.data = validate(data);
    } catch (error) {
      view.error = error.status ? error.message : 'Не удалось загрузить диагностику. Проверьте подключение.';
    } finally {
      view.busy = false;
      render(focus && (view.error ? '#recovery-error' : '#recovery-step'));
    }
  }

  async function send(action, fields = {}) {
    if (!current() || view.busy || !view.data) return;
    if (action === 'answer' && (skillId === 'speaking' || view.data.question?.spoken)) return;
    if (action === 'answer' && (skillId === 'listening' || view.data.question?.audio) && !view.heard) return;
    if (!view.pending) {
      const activeAnswerMs = action === 'answer' ? answerTimer?.take() : undefined;
      let playbackMs;
      if (activeAnswerMs !== undefined && view.heard && view.playbackMeasure) {
        closeAudio?.();
        closeAudio = null;
        playbackMs = view.playbackMeasure.read();
      }
      view.pending = {
        profileId, skillId, attemptContext: view.data.attemptContext,
        version: action === 'start' ? (view.data.startVersion ?? view.data.version) : view.data.version,
        revision: action === 'start' ? (view.data.startRevision ?? view.data.revision) : view.data.revision,
        action, requestId: crypto.randomUUID(), ...fields,
        ...(activeAnswerMs === undefined ? {} : { activeAnswerMs }),
        ...(playbackMs === undefined ? {} : { playbackMs }),
      };
    }
    view.busy = true;
    view.error = '';
    render();
    let focus = '#recovery-step';
    try {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]);
      const data = await request(path, {
        signal, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(view.pending),
      });
      if (!current()) return;
      view.data = validate(data);
      if (['answer', 'speak'].includes(view.pending.action)) onAnswer?.(view.pending.exerciseId);
      if (view.pending.action === 'start') nextPreferredLevel = null;
      view.finishedEntry = view.pending.action === 'advance' && data.step === 'complete' && data.purpose === 'n4-entry' &&
        data.target?.entryStatus !== 'entry-check-changed';
      view.pending = null;
      view.draft = '';
      view.heard = false;
      view.playbackMeasure = null;
    } catch (error) {
      focus = '#recovery-error';
      if (error.status && error.status < 500) {
        if (error.code === 'profile_changed') void profileChanged();
        if (error.status !== 400) {
          view.data = null;
          view.draft = '';
          view.heard = false;
          view.playbackMeasure = null;
        }
        view.pending = null;
        view.error = error.message;
      } else {
        view.error = 'Подтверждение потеряно. Можно повторить отправку.';
        focus = '[data-recovery-action="retry"]';
      }
    } finally {
      view.busy = false;
      render(focus);
    }
  }

  const eventOptions = { signal: controller.signal };
  root.addEventListener('click', event => {
    const action = event.target.closest('[data-recovery-action]')?.dataset.recoveryAction;
    if (!action) return;
    if (action === 'reload') void load(true);
    else if (action === 'retry') void send();
    else if (action === 'skip') void send('skip', { exerciseId: view.data.question.id });
    else if (action === 'advance') void send('advance');
  }, eventOptions);
  root.addEventListener('input', event => {
    if (event.target.name === 'answer') view.draft = event.target.value;
  }, eventOptions);
  root.addEventListener('compositionstart', event => {
    if (event.target.name === 'answer') composing = true;
  }, eventOptions);
  root.addEventListener('compositionend', event => {
    if (event.target.name === 'answer') composing = false;
  }, eventOptions);
  root.addEventListener('submit', event => {
    const form = event.target.dataset.recoveryForm;
    if (!form) return;
    event.preventDefault();
    if (form === 'answer' && composing) return;
    const values = new FormData(event.target);
    if (form === 'start') {
      if (!delayedRequested) void send('start', { level: values.get('level') });
    }
    else if (form === 'target') {
      const { target, step } = view.data;
      if (delayedRequested) {
        if (!['question', 'feedback'].includes(step) && delayedReady(target)) {
          void send('start', { level: target.level, topicId: target.id, purpose });
        }
      } else if (target?.remaining) void send('start', { level: target.level, topicId: target.id,
        ...(purpose === 'n4-entry' ? { purpose } : {}) });
    }
    else {
      view.draft = String(values.get('answer') ?? '');
      void send('answer', { exerciseId: view.data.question.id, answer: view.draft });
    }
  }, eventOptions);
  if (profileId) void load();
  else {
    view.error = 'Оценка навыков доступна в локальном профиле.';
    render();
  }
  return () => {
    controller.abort();
    answerTimer?.close();
    closeAudio?.();
    speaking?.close();
  };
}
