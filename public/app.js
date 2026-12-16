import {
  saveOfflinePack, loadOfflinePack, listOfflineEvents, queueOfflineReview,
  finishOfflineReview, markOfflineConflict, discardOfflineConflict,
  rememberOfflineLibraryProfile, loadOfflineLibraryProfile, saveOfflineDocument,
  listOfflineDocuments, loadOfflineDocument, removeOfflineDocument, stripOfflineDocumentExtras,
  loadOfflineReadingPreferences, saveOfflineReadingPreferences,
} from './offline-store.js';
import { lessonRouteStatus, mountLessonRoute } from './lesson-route.js';
import { installLessonSound, lessonText } from './lesson-sound.js';
import { createAnswerDraft } from './answer-draft.js';
import { assessmentDetails, assessmentNotes, mountAnswerHistory } from './answer-assessment.js';
import { describeLibraryReading, libraryReadingSpans, recommendLibraryStudy } from './library-reading-guide.js';
import { mountStudyFocus } from './study-focus.js';
import { mountOfflinePersonalLessons, mountPersonalLessons, openPersonalLessonPicker, personalLessonId } from './personal-lessons.js';
import { mountAnswerTimer } from './answer-timer.js';
import { grammarResultsMarkup, mountRecovery, voiceDelayedHref, voiceDelayedStatus } from './recovery.js';
import { mountRecoveryPractice } from './recovery-practice.js';
import { mountParticlePractice } from './particle-practice.js';
import { lessonTopics } from './lesson-pronunciation.js';
import { mountLessonPreparation } from './lesson-preparation.js';
import { deepLessonHref, mountWishes, practicePanels, wishesLink } from './wishes.js';
import { practiceTopicByPage } from './practice-topics.js';
import { mountSenseiCafe } from './sensei-cafe.js';
import { mountSenseiConversation, syncConversationDraftProfile } from './sensei-conversation.js';
import { mountSenseiVoice } from './sensei-voice.js';
import { mountSenseiWorkspace } from './sensei-workspace.js';
import { mountTutorHybrid } from './tutor-hybrid.js';
import { mountSenseiRepair } from './sensei-repair.js';
import { lowerSenseiBudget, mountSenseiSession, practiceResumeHref, preparationOrigin, readSenseiBudget, recordSenseiWork, senseiBalance, senseiSessionHref,
  coursePracticeLink, deepPracticeCourseOrigin, isStudyRouteNotice, studyEnding, studyStep, withSenseiBudget } from './sensei-session.js';
import { mountPhonetics, validPhoneticsId } from './phonetics.js';
import { cardTypes, cardDirections, cardDetailFields, cardLevels } from './card-format.js';
import { applyCardFilter, cardFilterControls, collectionControls, readCardFilter } from './card-collection-view.js';

const main = document.querySelector('#content');
installLessonSound(main);
const nav = document.querySelector('#nav');
const studyFocus = mountStudyFocus(main);
const escape = value => String(value).replace(/[&<>"']/g, character =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const jp = value => '<span lang="ja">' + escape(value) + '</span>';
const comma = new Intl.NumberFormat('ru-RU');
const format = value => comma.format(value);
const cardDate = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short' });
const candidateDate = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const activityDate = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'long', timeZone: 'UTC' });
const coverageLevels = ['N5', 'N4', 'N3', 'N2', 'N1'];
const coverageOrigins = {
  today: { href: '#/today', label: 'К разделу «Сегодня»' },
  plan: { href: '#/plan', label: 'К плану занятия' },
};
const learningEntryLevels = ['unknown', ...coverageLevels];
const cardRatings = {
  again: 'Не вспомнил',
  hard: 'С трудом',
  good: 'Вспомнил',
  easy: 'Легко',
};
const conversationReviewLinks = {
  standard: '#/lesson/cafe-order?conversation=1&review=1',
  free: '#/lesson/cafe-order?conversation=free&review=1',
  meeting: '#/lesson/meeting-plans?conversation=meeting&review=1',
};

let course;
let serverBuild;
let state;
let questions;
let route = { page: 'home' };
let round;
let answerTimer;
let cardsView;
let cardLibrary;
let candidateView;
let knowledgeLibrary;
let libraryExercisePending;
let libraryExerciseVoice;
let writtenReviewsView;
let readingHistoryView;
let libraryGrammarView;
let librarySearchView;
const librarySearchKinds = { all: 'Все', materials: 'Материалы', notes: 'Заметки', lessons: 'Личные уроки' };
const readingHistoryStatuses = {
  correct: 'Верно',
  incorrect: 'Неверно',
  review: 'На разбор',
};
const readingHistoryStages = {
  initial: 'Исходное задание',
  'follow-up': 'Проверка на новом примере',
  written: 'Письменное задание',
  unknown: 'Вид задания неизвестен',
};
const libraryAnswerModes = {
  typed: 'Введено текстом',
  dictated: 'Продиктовано',
  'dictated-edited': 'Продиктовано и отредактировано',
  unknown: 'Способ ввода не зафиксирован',
};
let pendingCardDraft;
const retainedCardEditors = new Map();
const retainedCardCollections = new Map();
let annotationsView;
let annotationEditor;
let annotationWorkspace;
let glossaryView;
let readingSelection;
let libraryQuestion;
let libraryAudio;
let planView;
let planDurationRequest;
let learningEntryView;
let learningEntryGeneration = 0;
let homePlanRequest;
let foundationsView;
let closeRecovery;
let closeRecoveryPractice;
let closeParticlePractice;
let closeWishes;
let closePreparation;
let closeSenseiCafe;
let closeSenseiConversation;
let closeSenseiWorkspace;
let closeTutorHybrid;
let closeSenseiRepair;
let closeSenseiSession;
let repairExerciseIds = new Set();
let closePhonetics;
let guidedLessonIds = new Set();
let closeLessonRoute;
const practiceWorkspaces = new Map();
const coverageWritingDrafts = new Map();
const coverageWritingLimit = 1200;
let coverageView;
let lastCoverageLevel = coverageLevels[0];
let skillProgressView;
let lastSkillProgressLevel;
let studyActivityView;
let sessionRequest;
let attemptContext;
const attemptContextByProfile = new Map();
const retiredAttemptContexts = new Set();
let attemptRevisions = {};
let stateRevision = 0;
let offlineReading;
let offlineLibraryCheck;
let libraryCopyNotice;
let librarySessionDenied = false;
let libraryMarkerError = false;
const blockedOfflineVersions = new Set();
let closePersonalLessons;
let closePersonalLessonPicker;
let practiceDraft;
let draftCourseVersion;
const offline = { pack: null, events: [], loaded: false, connected: false, busy: false, notice: '', error: '' };
let furiganaSnapshot;

async function apiResponse(response) {
  let data;
  try {
    data = await response.json();
  } catch {
    throw Object.assign(new Error('Некорректный ответ сервера.'), { status: response.status });
  }
  if (!response.ok) throw Object.assign(new Error(data?.error || 'Сервер отклонил запрос.'), {
    status: response.status, code: data?.code, ...(response.status === 409 && data?.preferences ? { preferences: data.preferences } : {}),
  });
  return data;
}

async function request(path, options) {
  return apiResponse(await fetch('/api/' + path, options));
}

function button(href, label, style = 'primary') {
  return `<a class="button ${style}" href="${href}">${label}</a>`;
}

function lessonLink(lesson) {
  return '#/lesson/' + lesson.id;
}

function guidedTransferLink(lessonId) {
  return '#/lesson/' + encodeURIComponent(lessonId) + '?guided=delayed';
}

function studyTransferLink(lessonId) {
  const href = guidedTransferLink(lessonId);
  return route.sessionBudget ? withSenseiBudget(href, route.sessionBudget) : href;
}

function heading(kicker, title, description, teach = false) {
  return `<header class="page-heading">
    <p class="eyebrow">${escape(kicker)}</p>
    <h1 tabindex="-1">${escape(title)}</h1>
      ${teach ? `<p class="subheading" data-lesson-sound-zone>${lessonText(description, { sentence: false })}</p>`
        : `<p class="subheading">${escape(description)}</p>`}
  </header>`;
}

function updateNav() {
  const offlineLink = ['offline', '#/offline', 'Офлайн'];
  const pending = state ? state.pending.length +
    Object.values(state.guide ?? {}).reduce((total, guide) => total + (guide.mistakes?.length ?? 0), 0) : 0;
  nav.innerHTML = (course ? [
    ['home', '#/', 'Уроки'],
    ['today', '#/today', 'Сегодня'],
    ...(offline.profileId ? [['sensei', '#/sensei', 'Sensei']] : []),
    ['plan', '#/plan', 'План занятия'],
    ['review', '#/review', 'Повторение'],
    ['cards', '#/cards', 'Карточки'],
    ['library', '#/library', 'Библиотека'],
    offlineLink,
    ['progress', '#/progress', 'Прогресс'],
  ] : [offlineLink]).map(([page, href, label]) => {
    const active = page === route.page || (page === 'home' && ['lesson', 'diagnostic', 'course'].includes(route.page)) ||
      (page === 'sensei' && ['sensei-repair', 'sensei-session'].includes(route.page)) ||
      (route.page === 'coverage' && page === (route.from ?? 'plan')) ||
      (page === 'progress' && ['recovery', 'recovery-practice', 'phonetics'].includes(route.page)) ||
      (page === 'today' && route.page === 'transfers') ||
      (page === 'cards' && route.page === 'candidates') ||
      (page === 'library' && ['library-notes', 'library-offline', 'library-written-reviews', 'library-reading-history', 'library-grammar', 'library-search',
        'library-course-materials', 'personal-lessons', 'personal-lessons-offline'].includes(route.page));
    const count = page === 'review' && pending
      ? ` <span class="nav-count" aria-label="${pending} заданий">${pending}</span>`
      : '';
    return `<a href="${href}"${active ? ' aria-current="page"' : ''}>${label}${count}</a>`;
  }).join('');
}

function diagnosticChoice() {
  const gap = course.diagnostic.findIndex(question => state.diagnostics[question.id] === false);
  return gap === -1
    ? { lesson: course.lessons.at(-1), gap: false }
    : { lesson: course.lessons[gap], gap: true };
}

function diagnosticStatus() {
  const total = course.diagnostic.length;
  const answered = course.diagnostic.filter(item => Object.hasOwn(state.diagnostics, item.id));
  const correct = answered.filter(item => state.diagnostics[item.id]).length;
  return { total, count: answered.length, correct, complete: total === answered.length };
}

function normalizeLearningEntry(value) {
  if (value?.path === 'beginner' && value.previousLevel === null) return { path: 'beginner', previousLevel: null };
  if (value?.path === 'returning' && learningEntryLevels.includes(value.previousLevel)) {
    const entry = { path: 'returning', previousLevel: value.previousLevel };
    if (value.target === undefined) return entry;
    const { topicId, skillId } = value.target ?? {};
    if (!topicId || typeof topicId !== 'string' || !skillId || typeof skillId !== 'string' ||
        !coverageLevels.includes(value.previousLevel)) return null;
    return { ...entry, target: { topicId, skillId } };
  }
  return null;
}

function sameLearningEntry(left, right) {
  return left?.path === right?.path && left?.previousLevel === right?.previousLevel &&
    left?.target?.topicId === right?.target?.topicId && left?.target?.skillId === right?.target?.skillId;
}

function learningEntryTargetHref(entry) {
  const { topicId, skillId } = entry.target;
  return '#/recovery/' + encodeURIComponent(skillId) + '?' + new URLSearchParams({ level: entry.previousLevel, topic: topicId });
}

function learningEntrySelection(active) {
  const { catalog, topicLevel, topicId, skillId } = active;
  const topics = catalog?.topics.filter(item => item.level === topicLevel) ?? [];
  const topic = topics.find(item => item.id === topicId);
  const skill = topic?.skills.find(item => item.id === skillId);
  return { topics, topic, skill };
}

function learningEntrySelect(name, label, options, selected, placeholder, locked) {
  const id = 'learning-entry-' + name;
  return `<div class="learning-entry-field"><label for="${id}">${label}</label>
    <select id="${id}" name="${name}" required${locked ? ' disabled' : ''}>
      ${placeholder ? `<option value="">${placeholder}</option>` : ''}
      ${options.map(([value, title]) =>
        `<option value="${escape(value)}"${value === selected ? ' selected' : ''}>${escape(title)}</option>`).join('')}
    </select></div>`;
}

function learningEntryForm(active, locked) {
  let fields;
  let status = '';
  let canSave = false;
  if (active.mode === 'diagnostic') {
    fields = learningEntrySelect('level', 'Прошлый уровень', learningEntryLevels.map(level =>
      [level, level === 'unknown' ? 'Не знаю или не помню свой уровень' : level]), active.level, '', locked);
    canSave = true;
  } else {
    if (!active.catalog) {
      return `<div id="learning-entry-form">${active.catalogRequest
        ? '<p role="status">Загружаем темы и навыки…</p>'
        : `<p role="status">${escape(active.catalogError)}</p>
        <button id="learning-entry-catalog-retry" class="button outline" type="button" data-action="learning-entry-catalog-retry">Загрузить каталог ещё раз</button>`}</div>`;
    }
    const { topics, topic, skill } = learningEntrySelection(active);
    fields = learningEntrySelect('topic-level', 'Уровень темы', coverageLevels.map(level => [level, level]), active.topicLevel, '', locked);
    if (topics.length) {
      fields += learningEntrySelect('topic', 'Тема', topics.map(item => [item.id, item.title]), active.topicId, 'Выберите тему', locked);
    } else status = 'Для этого уровня пока нет тем для проверки. Выберите другой уровень или диагностику.';
    if (topic?.skills.length) {
      fields += learningEntrySelect('skill', 'Навык', topic.skills.map(item =>
        [item.id, item.available ? item.title : `${item.title} · пока недоступно`]), active.skillId, 'Выберите навык', locked);
    }
    if (topic && !topic.skills.some(item => item.available)) {
      status = 'Для этой темы проверки пока недоступны. Выберите другую тему или диагностику.';
    } else if (skill && !skill.available) {
      status = 'Этот навык пока недоступен. Выберите другой навык, тему или диагностику.';
    }
    canSave = Boolean(skill?.available);
  }
  return `<form id="learning-entry-form">
    <div class="learning-entry-fields">${fields}</div>
    ${status ? `<p class="meta" role="status">${status}</p>` : ''}
    ${canSave ? `<button class="button primary" type="submit"${locked ? ' aria-disabled="true"' : ''}>Сохранить маршрут</button>` : ''}
  </form>`;
}

function learningEntryProfileContent() {
  const saved = learningEntryView?.saved;
  if (!saved) return '';
  const { count, correct, complete } = diagnosticStatus();
  return `<h2>Учебный маршрут</h2>
    <dl>
      <div><dt>Выбранный маршрут</dt><dd>${saved.path === 'beginner' ? 'Первые шаги с нуля' : 'Возвращение к японскому'}</dd></div>
      ${saved.path === 'returning' ? `<div><dt>${saved.target ? 'Уровень выбранной темы' : 'Прошлый уровень (самооценка)'}</dt><dd>${saved.previousLevel === 'unknown'
        ? 'Не знаю или не помню свой уровень' : escape(saved.previousLevel)}</dd></div>` : ''}
      <div><dt>Входная диагностика</dt><dd>${complete ? 'Завершена' : count ? 'Начата' : 'Не начата'}
        ${count ? `<span>· Верных ответов ${correct} из ${count} проверенных</span>` : ''}</dd></div>
    </dl>`;
}

function learningEntryContent(active) {
  const heading = '<h2 id="learning-entry-title" tabindex="-1">Учебный маршрут</h2>';
  const error = `<p class="form-error" id="learning-entry-error" role="alert" tabindex="-1">${escape(active.error)}</p>`;
  const notice = `<p class="card-notice" id="learning-entry-notice" role="status">${escape(active.notice)}</p>`;
  const disabled = active.busy ? ' aria-disabled="true"' : '';
  if (active.saved && !active.editing) {
    const { count, complete } = diagnosticStatus();
    const diagnostic = complete ? button('#/progress', 'Результаты диагностики', 'outline') :
      button('#/diagnostic', count ? 'Продолжить диагностику' : 'Начать диагностику');
    const beginner = active.saved.path === 'beginner';
    const target = active.saved.target;
    const first = course.lessons[0];
    return `${heading}
      <p>${target ? `Целевая проверка · ${escape(active.saved.previousLevel)}` :
        (beginner ? 'Путь с нуля' : 'Возвращение к японскому') + (!beginner && active.saved.previousLevel !== 'unknown'
        ? ' · самооценка ' + escape(active.saved.previousLevel) : '')}</p>
      ${target ? `<p>Пропущенные темы и навыки остаются без зачёта.</p>
      <div class="actions">${button(escape(learningEntryTargetHref(active.saved)), 'Открыть целевую проверку')}</div>` : ''}
      <button class="button outline" type="button" data-action="learning-entry-change">Сменить маршрут</button>
      <details>
        <summary>Выбрать другой шаг</summary>
        <div class="actions">
          ${beginner ? button('#/foundations', 'Начать с каны', 'outline') + button(lessonLink(first), 'Первые фразы', 'outline') +
            (complete ? diagnostic : button('#/diagnostic', 'К диагностике', 'outline')) : diagnostic}
          ${!beginner && complete ? button(lessonLink(diagnosticChoice().lesson), 'К рекомендованному уроку', 'outline') : ''}
          ${!beginner && offline.profileId ? button('#/recovery', 'Проверить навыки', 'outline') : ''}
        </div>
      </details>${notice}${error}`;
  }

  const retry = active.pending && !active.busy ? '<button class="button outline" type="button" data-action="learning-entry-retry">Повторить сохранение</button>' : '';
  const locked = active.pending || active.busy;
  return `${heading}
    <div class="learning-entry-options" role="group" aria-labelledby="learning-entry-title">
      <button id="learning-entry-beginner" class="button outline" type="button" data-action="learning-entry-beginner"${locked ? ' aria-disabled="true"' : ''}>
        Я не знаю японский вообще</button>
      <button id="learning-entry-returning" class="button outline" type="button" data-action="learning-entry-returning"
        aria-expanded="${Boolean(active.mode)}" aria-controls="learning-entry-fields"${locked ? ' aria-disabled="true"' : ''}>
        Я уже изучал японский</button>
    </div>
    <div id="learning-entry-fields"${active.mode ? '' : ' hidden'}>
      ${active.mode ? `<div class="learning-entry-options" role="group" aria-label="Как продолжить изучение">
        ${[['diagnostic', 'Диагностика по уровню'], ['topic', 'Выбрать тему и навык']].map(([mode, label]) =>
          `<button id="learning-entry-${mode}-option" class="button outline" type="button" data-action="learning-entry-mode" data-mode="${mode}"
            aria-pressed="${active.mode === mode}" aria-controls="learning-entry-form"${locked ? ' aria-disabled="true"' : ''}>${label}</button>`).join('')}
      </div>${learningEntryForm(active, locked)}` : ''}
    </div>
    ${active.busy ? '<p role="status">Сохраняем учебный маршрут…</p>' : ''}
    ${notice}${error}
    ${retry || (active.saved ? `<button class="button outline" type="button" data-action="learning-entry-cancel"${disabled}>Отмена</button>` : '')}`;
}

function learningEntryPanel() {
  return learningEntryView ? `<section class="learning-entry" id="learning-entry" aria-labelledby="learning-entry-title">
    ${learningEntryContent(learningEntryView)}
  </section>` : '';
}

function renderLearningEntry(active, focus) {
  if (learningEntryView !== active) return;
  const panel = main.querySelector('#learning-entry');
  if (panel) {
    const keepFocus = focus && (document.activeElement === document.body || panel.contains(document.activeElement));
    panel.innerHTML = learningEntryContent(active);
    if (keepFocus) panel.querySelector(focus)?.focus();
  }
  const profile = main.querySelector('#learning-entry-progress');
  if (profile) {
    profile.hidden = !active.saved;
    profile.innerHTML = learningEntryProfileContent();
  }
}

function resetLearningEntryForm(active) {
  const { previousLevel, target } = active.saved ?? {};
  Object.assign(active, {
    mode: null, level: previousLevel ?? 'unknown', topicLevel: coverageLevels.includes(previousLevel) ? previousLevel : 'N5',
    topicId: target?.topicId ?? '', skillId: target?.skillId ?? '', error: '', notice: '', pending: null,
  });
}

function readLearningEntry(profileId, value, generation) {
  const saved = normalizeLearningEntry(value);
  if (learningEntryView?.profileId !== profileId) {
    learningEntryView?.controller?.abort();
    learningEntryView?.catalogRequest?.abort();
    learningEntryView = profileId ? { profileId, saved, attemptContext, editing: false, busy: false } : null;
    if (learningEntryView) resetLearningEntryForm(learningEntryView);
    return;
  }
  const active = learningEntryView;
  if (!active || active.busy || active.pending || generation !== learningEntryGeneration) return;
  if (active.editing || active.mode) return;
  if (active.attemptContext !== attemptContext) {
    active.catalogRequest?.abort();
    Object.assign(active, { attemptContext, catalog: null, catalogRequest: null });
  }
  if (sameLearningEntry(active.saved, saved)) return;
  active.saved = saved;
  renderLearningEntry(active);
}

function validLearningEntryCatalog(data) {
  const nonempty = value => typeof value === 'string' && value.length > 0;
  return Array.isArray(data.topics) && data.topics.every(item => nonempty(item?.id) && nonempty(item.title) &&
      coverageLevels.includes(item.level) && Array.isArray(item.skills) && item.skills.every(skill =>
        nonempty(skill?.id) && nonempty(skill.title) && typeof skill.available === 'boolean'));
}

async function loadLearningEntryCatalog(active, focus) {
  if (active.catalog || active.catalogRequest) return;
  const controller = new AbortController();
  active.catalogRequest = controller;
  active.catalogError = '';
  renderLearningEntry(active, focus);
  const current = () => learningEntryView === active && offline.profileId === active.profileId &&
    active.catalogRequest === controller && !controller.signal.aborted;
  try {
    const data = await request('learning-entry?catalog=1', {
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
    });
    if (!current()) return;
    if (data?.profileId !== active.profileId || data.attemptContext !== active.attemptContext ||
        data.attemptContext !== attemptContext) {
      active.catalogError = 'Профиль изменился. Обновите страницу, чтобы загрузить актуальный каталог.';
    } else if (validLearningEntryCatalog(data)) {
      active.catalog = data;
    } else {
      active.catalogError = 'Сервер вернул недоступный каталог.';
    }
  } catch {
    if (current()) active.catalogError = 'Не удалось загрузить каталог. Можно продолжить с диагностики.';
  } finally {
    if (current()) {
      active.catalogRequest = null;
      if (active.mode === 'topic') {
        const focused = document.activeElement?.id;
        const retryFocus = focused === 'learning-entry-topic-option' ||
          focused === 'learning-entry-catalog-retry' || document.activeElement === document.body;
        const field = active.catalog ? 'topic-level' : 'catalog-retry';
        renderLearningEntry(active, retryFocus ? '#learning-entry-' + field : focused ? '#' + CSS.escape(focused) : undefined);
      }
    }
  }
}

async function saveLearningEntry(active, selection, focus) {
  if (active.busy || learningEntryView !== active || offline.profileId !== active.profileId) return;
  const pending = active.pending ?? normalizeLearningEntry(selection);
  if (!pending) return;
  const origin = main.querySelector('#learning-entry');
  const originFocus = origin?.contains(document.activeElement);
  const controller = new AbortController();
  const current = () => learningEntryView === active && offline.profileId === active.profileId && !controller.signal.aborted;
  const panelFocus = selector => originFocus && main.querySelector('#learning-entry') === origin ? selector : undefined;
  let routeSaved = false;
  Object.assign(active, { pending, controller, busy: true, error: '', notice: '' });
  learningEntryGeneration++;
  renderLearningEntry(active, panelFocus(focus));
  try {
    const profileId = await loadAppSession();
    if (!current() || profileId !== active.profileId) return;
    const response = await request('learning-entry', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
      body: JSON.stringify({ profileId, ...pending, previousEntry: active.saved, attemptContext: active.attemptContext }),
    });
    if (!current()) return;
    const saved = normalizeLearningEntry(response?.learningEntry);
    if (response?.profileId !== profileId || active.attemptContext !== attemptContext || !sameLearningEntry(saved, pending)) {
      throw Object.assign(new Error('Сервер вернул данные другого профиля или маршрута. Проверьте сессию.'), { status: 409 });
    }
    active.saved = saved;
    active.editing = false;
    resetLearningEntryForm(active);
    active.notice = 'Учебный маршрут сохранён.';
    focus = '#learning-entry-title';
    routeSaved = true;
  } catch (error) {
    if (!current()) return;
    const retry = !error.status || error.status >= 500 || error.status === 408 || error.status === 200;
    if (!retry) active.pending = null;
    active.error = retry ? 'Не удалось подтвердить сохранение. Попробуйте ещё раз.' : error.message;
    focus = retry ? '[data-action="learning-entry-retry"]' : '#learning-entry-error';
    if (error.status === 409) {
      active.catalogRequest?.abort();
      active.catalogRequest = null;
      active.catalog = null;
      active.editing = false;
      active.mode = null;
      active.reload = true;
    }
  } finally {
    learningEntryGeneration++;
    if (current()) {
      active.busy = false;
      active.controller = null;
      renderLearningEntry(active, panelFocus(focus));
      if (routeSaved) {
        if (route.page === 'home') {
          renderHomeIntro();
          void loadHomeStep(true);
        } else if (planView?.page === 'plan') void loadPlan(planView);
      } else if (active.reload) {
        active.reload = false;
        void loadAppSession().then(() => {
          if (route.page === 'home') return loadHomeStep();
          if (planView) return loadPlan(planView);
        }).catch(() => {});
      }
    }
  }
}

function handleLearningEntry(control) {
  const active = learningEntryView;
  if (!active || active.busy || (active.pending && control.dataset.action !== 'learning-entry-retry')) return;
  switch (control.dataset.action) {
    case 'learning-entry-beginner':
      void saveLearningEntry(active, { path: 'beginner', previousLevel: null }, '#learning-entry-beginner');
      break;
    case 'learning-entry-returning':
    case 'learning-entry-mode': {
      const mode = control.dataset.mode ?? 'diagnostic';
      active.mode = mode;
      active.error = '';
      if (mode === 'diagnostic') renderLearningEntry(active, '#learning-entry-level');
      else if (active.catalog) renderLearningEntry(active, '#learning-entry-topic-level');
      else if (active.catalogRequest) renderLearningEntry(active, '#' + control.id);
      else void loadLearningEntryCatalog(active, '#' + control.id);
      break;
    }
    case 'learning-entry-catalog-retry':
      void loadLearningEntryCatalog(active, '#learning-entry-' + active.mode + '-option');
      break;
    case 'learning-entry-change':
      active.editing = true;
      resetLearningEntryForm(active);
      renderLearningEntry(active, '#learning-entry-beginner');
      break;
    case 'learning-entry-cancel':
      active.editing = false;
      resetLearningEntryForm(active);
      renderLearningEntry(active, '[data-action="learning-entry-change"]');
      break;
    case 'learning-entry-retry':
      void saveLearningEntry(active, undefined, '#learning-entry-title');
      break;
  }
}

function homeIntro() {
  if (learningEntryView?.saved?.path === 'beginner') {
    return ['Японский с нуля', 'Начните со знаков каны и первых фраз.'];
  }
  if (learningEntryView?.saved?.path === 'returning') {
    return ['Возвращаемся к японскому', 'Следующий шаг подбирается по результатам проверки навыков и сохранённому прогрессу.'];
  }
  return ['Возвращаемся к японскому', 'Вспомните знакомые конструкции в трёх сценах: знакомство, заказ в кафе и договорённость о встрече.'];
}

function renderHomeIntro() {
  const [title, description] = homeIntro();
  const header = main.querySelector('#home-title');
  if (header) header.textContent = title;
  const text = main.querySelector('#home-description');
  if (text) text.textContent = description;
}

function homeStep() {
  const initial = !state.lastLesson && Object.keys(state.diagnostics).length < course.diagnostic.length;
  const current = course.lessons.find(lesson => lesson.id === state.lastLesson && !state.completed.includes(lesson.id));
  const recommended = initial ? course.lessons[0] : diagnosticChoice().lesson;
  const next = current ?? (state.lastLesson
    ? course.lessons.find(lesson => !state.completed.includes(lesson.id))
    : recommended);
  const complete = state.completed.length === course.lessons.length;
  if (current) return { href: lessonLink(current) + '?resume=1', label: 'Продолжить маршрут' };
  if (learningEntryView?.saved?.path === 'beginner' && !state.lastLesson && !state.attempted.length) {
    return { href: '#/foundations?limit=3', label: 'Кана и первые фразы' };
  }
  if (learningEntryView?.saved?.path === 'returning') return { href: '#/recovery', label: 'Проверить навыки' };
  if (initial) return { href: '#/diagnostic', label: 'Пройти диагностику' };
  return complete ? { href: '#/progress', label: 'Посмотреть прогресс' }
    : { href: lessonLink(next), label: 'Продолжить маршрут' };
}

function homeStepButton({ href, label, description, followUp, plan, preparationTopicId, practicePage, courseHref }) {
  return button(escape(href), `${escape(label)} <span aria-hidden="true">→</span>`) +
    coursePracticeLink(courseHref, escape, 'light-outline') +
    (description ? `<p class="meta">${escape(description)}
      ${followUp ? `<a class="text-link" href="${escape(followUp.href)}">${escape(followUp.label)}</a>` : ''}</p>` : '') +
    preparationLinks(plan?.preparations, [preparationTopicId]) + practicePanels(plan, escape, false, undefined, practicePage);
}

function applyHomeProgress(data) {
  state = data.state;
  const section = main.querySelector('.route-section');
  if (section) {
    const template = document.createElement('template');
    template.innerHTML = home();
    const refreshed = template.content.querySelector('.route-section');
    if (section.innerHTML !== refreshed.innerHTML) {
      const focus = section.contains(document.activeElement) ? document.activeElement.href : null;
      section.replaceWith(refreshed);
      if (focus) Array.from(refreshed.querySelectorAll('a')).find(link => link.href === focus)?.focus({ preventScroll: true });
    }
  }
  updateNav();
}

async function loadHomeStep(useFallback = false) {
  const panel = main.querySelector('#home-next-step');
  if (!panel) return;
  const profileId = offline.profileId;
  const show = action => {
    const markup = homeStepButton(action);
    if (panel.innerHTML === markup) return;
    const focused = panel.contains(document.activeElement) ? document.activeElement.href : null;
    panel.innerHTML = markup;
    if (focused) {
      const links = [...panel.querySelectorAll('a')];
      (links.find(link => link.href === focused) ?? links[0])?.focus({ preventScroll: true });
    }
  };
  if (useFallback) show(homeStep());
  if (!profileId) return;
  homePlanRequest?.abort();
  const controller = new AbortController();
  homePlanRequest = controller;
  try {
    const generation = learningEntryGeneration;
    const data = await requestCurrentPlan('study-plan?mode=today&home=1', {
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
    });
    if (!panel.isConnected || controller.signal.aborted || offline.profileId !== profileId ||
        !Array.isArray(data?.steps)) return;
    if (data.homeSnapshot) {
      const snapshot = data.homeSnapshot;
      if (snapshot.attemptContext !== attemptContext || snapshot.stateRevision < stateRevision ||
          generation !== learningEntryGeneration) return;
      stateRevision = snapshot.stateRevision;
      attemptRevisions = snapshot.attemptRevisions;
      readLearningEntry(profileId, snapshot.learningEntry, generation);
      applyHomeProgress(snapshot);
      renderHomeIntro();
    }
    const step = data.steps[0] ?? data.nextRecovery ?? (data.nextLesson && {
      kind: 'lesson', lessonId: data.nextLesson.id,
    });
    const ending = studyEnding(data.ending, course);
    const action = step ? studyStep(step, course) ?? homeStep() : ending.href
      ? ending : { href: '#/progress', label: 'Посмотреть прогресс' };
    const routeNotice = isStudyRouteNotice(data.ending);
    const description = routeNotice ? ending.text
      : step?.purpose === 'n4-entry' || step?.level === 'N4' && step.kind === 'recovery-practice' ? step.reason : '';
    show({ ...action, description, followUp: routeNotice && step ? ending : null, plan: data });
  } catch {
    // The local route remains available while the recommendation cannot be loaded.
  } finally {
    if (homePlanRequest === controller) homePlanRequest = null;
  }
}

function courseListPage() {
  const units = course.units ?? [];
  return `<a class="text-link" href="#/">← К маршруту</a>
    <header class="page-heading"><h1 tabindex="-1">Уроки курса</h1>
      <p>Откройте любую тему. Пропущенные уроки останутся без зачёта.</p>
    </header>
    <div class="course-picker">
      <label for="course-search">Номер урока или тема</label>
      <input type="search" id="course-search" placeholder="Например, 3 или цена">
      <p class="meta" role="status" id="course-count">Доступно тем · ${units.length}</p>
    </div>
    <div class="course-units">${units.map(({ lesson, volume, topicId, title, goal, level, grammar }) => {
      const block = '#/recovery-practice/' + encodeURIComponent(grammar) + '?from=course';
      const deck = lessonTopics.get(topicId);
      const preparation = deck?.grammar === grammar
        ? '#/lesson-preparation/' + encodeURIComponent(topicId) + '?' + new URLSearchParams({ origin: block }) : null;
      const practice = deepLessonHref(topicId);
      return `<article data-course-lesson="${lesson}">
        <p class="eyebrow">Урок ${lesson} · Том ${escape(volume)} · ${escape(level)}</p>
        <h2>${escape(title)}</h2>
        <p class="course-goal">${escape(goal)}</p>
        <div class="actions">
          ${preparation ? button(escape(preparation), 'Слова и кандзи') : ''}
          ${button(escape(block), 'Грамматика', preparation ? 'outline' : 'primary')}
          ${practice ? button(escape(practice), 'Практика', 'outline') : ''}
        </div>
      </article>`;
    }).join('')}</div>
    <p class="meta">Здесь показаны доступные темы в порядке Minna no Nihongo. Подготовка и углублённая практика пока есть у части уроков.</p>
    <a class="text-link" href="${coverageHref()}">Карта программы по навыкам</a>`;
}

function filterCourseLessons(value) {
  const normalize = text => text.normalize('NFKC').toLowerCase().replaceAll('ё', 'е').trim();
  const query = normalize(value);
  const number = /^(?:урок\s*)?0*(\d+)$/u.exec(query)?.[1];
  let visible = 0;
  for (const card of main.querySelectorAll('[data-course-lesson]')) {
    card.hidden = number ? card.dataset.courseLesson !== number : !normalize(card.textContent).includes(query);
    if (!card.hidden) visible++;
  }
  main.querySelector('#course-count').textContent = visible ? 'Доступно тем · ' + visible :
    'Подходящих уроков пока нет. Измените запрос или очистите поиск.';
}

function home() {
  const [title, description] = homeIntro();

  return `<section class="hero">
    <div class="hero-copy">
      <p class="eyebrow">Учебный маршрут</p>
      <h1 id="home-title" tabindex="-1">${escape(title)}</h1>
      <p id="home-description">${escape(description)}</p>
      <div class="actions home-course-actions">
        <div id="home-next-step">${homeStepButton(homeStep())}</div>
        ${course.units?.length ? button('#/course', 'Выбрать урок', 'light-outline') : ''}
      </div>
    </div>
    <div class="hero-art" aria-hidden="true">
      <div class="art-frame"></div><div class="sun"></div>
      <div class="hill hill-back"></div><div class="hill hill-front"></div>
      <div class="horizon"></div>
    </div>
  </section>
  ${learningEntryPanel()}
  <section class="route-section" aria-labelledby="route-title">
    <div class="section-top">
      <div><p class="eyebrow">От знакомства до новой встречи</p><h2 id="route-title">Уроки маршрута</h2></div>
      <a class="text-link" href="#/progress">${state.completed.length} из ${course.lessons.length} пройдено <span aria-hidden="true">↗</span></a>
    </div>
    <div class="lesson-grid">
      ${course.lessons.map((lesson, index) => {
        const done = state.completed.includes(lesson.id);
        const step = state.guide?.[lesson.id]?.step;
        const started = (step && step !== 'intro') || lesson.exercises.some(question => state.attempted.includes(question.id));
        const lessonState = done ? 'Пройден' : started ? 'Начат' : `${lesson.minutes} мин`;
        return `<a class="lesson-card" href="${lessonLink(lesson)}">
          <div class="card-top"><span class="lesson-number">${String(index + 1).padStart(2, '0')}</span>
          <span class="${done ? 'done-label' : 'meta'}">${lessonState}</span></div>
          <h3>${escape(lesson.title)}</h3><p>${escape(lesson.goal)}</p>
          <span class="card-link">${done ? 'Открыть урок' : started ? 'Продолжить' : 'Перейти к уроку'} <span aria-hidden="true">→</span></span>
        </a>`;
      }).join('')}
    </div>
  </section>`;
}

function conversationLinks(lesson, current) {
  const base = lessonLink(lesson) + '?conversation=';
  return `<nav class="actions sensei-conversation-link" aria-label="Режим разговора">
    ${[['standard', '1', 'Разговор с Sensei'], ['free', 'free', 'Свободный заказ']].map(([mode, parameter, label]) => {
      const selected = mode === current;
      return `<a class="button ${selected ? 'primary' : 'outline'}" href="${base + parameter}"${selected ? ' aria-current="page"' : ''}>${label}</a>`;
    }).join('')}
  </nav>`;
}

function meetingConversationLink(lesson) {
  return lesson.id === 'meeting-plans' && offline.profileId
    ? button(lessonLink(lesson) + '?conversation=meeting', 'Встреча с Sensei', 'outline') +
      button(lessonLink(lesson) + '?conversation=check-meeting', 'Проверка без подсказок', 'outline') : '';
}

function lessonPage(lesson) {
  if (route.exercise) return targetedPracticePage(lesson.title, 'Упражнение урока');
  if (route.conversation === 'check-cafe' || route.conversation === 'check-meeting') {
    return `<a class="text-link back" href="${lessonLink(lesson)}">К уроку «${escape(lesson.title)}»</a>
      ${senseiBack()}
      <header class="page-heading"><h1 tabindex="-1">Проверка без подсказок</h1></header>
      <div id="sensei-conversation" class="sensei-conversation"><p role="status">Загружаем проверку…</p></div>`;
  }
  if (route.conversation === 'meeting') {
    return `<a class="text-link back" href="${lessonLink(lesson)}">К уроку «Время и место встречи»</a>
      ${senseiBack()}
      <header class="page-heading"><h1 tabindex="-1">Встреча с Sensei</h1></header>
      <div id="sensei-conversation" class="sensei-conversation"><p role="status">Загружаем разговор…</p></div>`;
  }
  if (route.conversation) {
    return `<a class="text-link back" href="${lessonLink(lesson)}?dialogue=1">Диалог с Sensei</a>
      ${senseiBack()}
      <header class="page-heading"><h1 tabindex="-1">${route.conversation === 'free' ? 'Свободный заказ' : 'Разговор с Sensei'}</h1></header>
      ${conversationLinks(lesson, route.conversation)}
      <div id="sensei-conversation" class="sensei-conversation"><p role="status">Загружаем разговор…</p></div>`;
  }
  if (route.dialogue) {
    return `<a class="text-link back" href="${lessonLink(lesson)}">К уроку «Заказ в кафе»</a>
      ${senseiBack()}
      <header class="page-heading"><h1 tabindex="-1">Диалог с Sensei</h1></header>
      ${conversationLinks(lesson)}
      <div id="sensei-cafe" class="sensei-cafe"><p role="status">Загружаем диалог…</p></div>`;
  }
  const index = course.lessons.indexOf(lesson);
  if (route.guided) {
    const delayed = route.guided === 'delayed';
    const back = delayed ? '#/transfers' : '#/';
    const meetingLink = delayed ? '' : meetingConversationLink(lesson);
    return `<a class="back text-link" href="${back}"><span aria-hidden="true">←</span> ${delayed ? 'Отложенные проверки' : 'Все уроки'}</a>
      ${delayed ? '' : senseiBack()}
      ${delayed || route.resume ? `<header class="page-heading"><h1 tabindex="-1">${escape(lesson.title)}</h1></header>` :
        heading(`Урок ${index + 1} из ${course.lessons.length} · ${lesson.minutes} мин`, lesson.title, lesson.goal)}
      <div id="lesson-route" class="lesson-route"></div>
      ${meetingLink ? `<div class="actions">${meetingLink}</div>` : ''}`;
  }
  const guided = guidedLessonIds.has(lesson.id);
  if (route.resume) {
    return `<a class="back text-link" href="${lessonLink(lesson)}${guided ? '?classic=1' : ''}">К материалам урока</a>
      ${targetedPracticePage(lesson.title, 'Упражнения урока')}`;
  }
  return `<a class="back text-link" href="${guided ? lessonLink(lesson) : '#/'}"><span aria-hidden="true">←</span> ${guided ? 'К маршруту урока' : 'Все уроки'}</a>
  ${senseiBack()}
  ${heading(`Урок ${index + 1} из ${course.lessons.length} · ${lesson.minutes} мин`, lesson.title, lesson.goal, true)}
  <div class="lesson-layout">
    <section class="reading" aria-labelledby="scene-title">
      <div class="section-top"><div><p class="eyebrow">Прочитайте диалог</p><h2 id="scene-title">Ситуация</h2></div></div>
      <p class="context">${escape(lesson.context)}</p>
      <div class="dialogue" data-lesson-sound-zone>
        ${lesson.examples.map(example => `<div class="utterance">
          <p class="speaker">${escape(example.speaker)}</p>
          <p class="utterance-ja" lang="ja" data-glossary-text>${lessonText(example.ja)}</p>
          <p class="translation" data-glossary-text>${escape(example.ru)}</p>
        </div>`).join('')}
      </div>
      <div class="actions lesson-reading-actions">
        <button class="button primary" type="button" data-action="practice">К упражнениям <span aria-hidden="true">↓</span></button>
        ${lesson.id === 'cafe-order' && offline.profileId ? button(lessonLink(lesson) + '?dialogue=1', 'Диалог с Sensei', 'outline') : ''}
        ${lesson.id === 'cafe-order' && offline.profileId ? button(lessonLink(lesson) + '?conversation=1', 'Разговор с Sensei', 'outline') : ''}
        ${lesson.id === 'cafe-order' && offline.profileId ? button(lessonLink(lesson) + '?conversation=free', 'Свободный заказ', 'outline') : ''}
        ${lesson.id === 'cafe-order' && offline.profileId ? button(lessonLink(lesson) + '?conversation=check-cafe', 'Проверка без подсказок', 'outline') : ''}
        ${meetingConversationLink(lesson)}
        ${glossaryButton()}
      </div>
    </section>
    <aside class="rules" aria-labelledby="rules-title" data-lesson-sound-zone>
      <h2 id="rules-title">Языковая опора</h2>
      ${lesson.points.map(point => `<div class="rule">
        <p class="pattern" lang="ja">${lessonText(point.pattern, { sentence: false })}</p>
        <p>${lessonText(point.explanation, { sentence: false })}</p>
      </div>`).join('')}
    </aside>
  </div>
  <section class="practice" id="practice" aria-label="Упражнения"></section>`;
}

function guidedReviewPage(lesson) {
  const guide = state.guide?.[lesson.id];
  const mistakes = guide?.mistakes ?? [];
  return `<a class="text-link back" href="#/review">К повторению</a>
    ${heading('Разбор пошагового урока', lesson.title, 'Здесь можно вернуться к объяснениям после ошибки.')}
    <section class="practice narrow" aria-label="Разбор ответов">
      ${mistakes.length ? mistakes.map(({ id, prompt, explanation, delayed }) => `<div class="rule" id="review-${escape(id)}">
        <h2>${escape(prompt)}</h2>
        <p>${escape(explanation)}</p>
        ${delayed || !guide.completedAt ? button(delayed ? guidedTransferLink(lesson.id) : lessonLink(lesson) + '?resume=1',
          delayed ? 'К отложенной проверке' : 'Продолжить урок', 'outline') : ''}
      </div>`).join('') : '<p>Здесь пока нет ответов для разбора.</p>'}
    </section>`;
}

function reviewPage() {
  const { batch, guidedReview } = route;
  if (guidedReview) return guidedReviewPage(guidedReview);
  const guided = course.lessons.filter(lesson => state.guide?.[lesson.id]?.mistakes?.length);
  const cards = `<section class="cards-section narrow" aria-labelledby="cards-title">
    <h2 id="cards-title">Карточки для повторения</h2>
    <div id="cards"></div>
  </section>`;
  const practice = '<section class="practice narrow" id="practice" aria-label="Повторение"></section>';
  if (batch?.collectionId) {
    return `${heading('Карточки', 'Повторение подборки', 'Карточки из подборки, срок повторения которых уже наступил.')}
      <a class="text-link" href="#/cards">К подборкам</a>${cards}`;
  }
  if (batch) {
    const errors = batch.kind === 'errors';
    const fresh = batch.kind === 'new';
    const title = errors ? 'Повторение ошибок' : fresh ? 'Новые карточки' : 'Повторение карточек';
    return `${heading(fresh ? 'Дополнительная практика' : 'Шаг плана', title,
        `${errors ? 'Заданий' : 'Карточек'} в этом шаге по плану: ${format(batch.limit)}.`)}
      ${route.sessionBudget ? '' : `<a class="text-link" href="${fresh || batch.dueOnly ? '#/today' : '#/review'}">
        ${fresh || batch.dueOnly ? 'К дневному плану' : 'Вся очередь повторения'}</a>`}
      ${errors ? practice : cards}`;
  }
  return `${senseiBack()}${heading('Тренировка', 'Повторение ошибок',
    'Здесь собраны задания после неверных ответов.')}
    ${guided.length ? `<section class="practice narrow" aria-labelledby="guided-review-title">
      <h2 id="guided-review-title">Ошибки в пошаговых уроках</h2>
      <ul>${guided.map(lesson => `<li><a class="text-link" href="#/review?guided=${lesson.id}">${escape(lesson.title)}</a>
        · заданий для разбора ${format(state.guide[lesson.id].mistakes.length)}</li>`).join('')}</ul>
    </section>` : ''}
    ${offline.profileId && state.pending.length ? `<div class="actions sensei-repair-entry">${button('#/sensei/review', 'Разобрать ошибки с Sensei', 'outline')}</div>` : ''}
    ${guided.length && !state.pending.length ? '' : practice}${cards}`;
}

function diagnosticPage() {
  if (route.exercise) return targetedPracticePage('Входная диагностика', 'Диагностическое задание');
  return `${heading('Стартовый маршрут · N5', 'Входная диагностика',
    route.limit ? 'Ответьте на вопросы этой части. Ответы сохранятся для следующего занятия.' :
      'Выполните короткую проверку знакомых тем. По первому пробелу подберём, с какого урока начать.')}
    <section class="practice narrow" id="practice" aria-label="Диагностика"></section>`;
}

function targetedPracticePage(title, label) {
  return `<header class="page-heading"><h1 tabindex="-1">${escape(title)}</h1></header>
    <section class="practice narrow" id="practice" aria-label="${escape(label)}"></section>`;
}

function planPage() {
  const workload = planView.workload;
  return `${heading('Учебный маршрут', 'План занятия',
    'Здесь можно изменить длительность и посмотреть, что поместится в занятие.')}
    <p class="plan-coverage-link">${button(coverageHref(null, null, 'plan'), 'Карта программы', 'outline')}</p>
    ${learningEntryPanel()}
    <div class="plan narrow" id="plan"></div>
    ${workload ? `<details class="progress-list narrow study-activity-details" id="n5-workload">
      <summary>Практика по темам ${workload.level}</summary>
      <label for="n5-workload-level">Уровень для оценки нагрузки</label>
      <select id="n5-workload-level">
        ${coverageLevels.map(level => `<option value="${level}"${level === workload.level ? ' selected' : ''}>${level}</option>`).join('')}
      </select>
      <div id="n5-workload-results" aria-live="polite"></div>
    </details>` : ''}`;
}

function todayPage() {
  return `<header class="page-heading"><h1 tabindex="-1">Сегодня</h1></header>
    <div class="plan narrow" id="plan" data-mode="today"></div>
    <p class="plan-coverage-link">${button(coverageHref(null, null, 'today'), 'Карта программы', 'outline')}
      ${button('#/plan', 'Изменить время занятия', 'outline')}</p>`;
}

const n5WorkloadStatus = new Map([
  ['confirmed', 'Подтверждён'], ['check', 'Нужна проверка'], ['practice', 'Нужна практика'],
  ['recheck', 'Нужна повторная проверка'], ['uncovered', 'Пока нет проверенных заданий'],
]);

function validN5Workload(data, profileId, level) {
  const count = value => Number.isSafeInteger(value) && value >= 0;
  const amount = value => value && [value.count, value.samples, value.days].every(count) &&
    (value.estimate === null || [value.estimate?.lowerMs, value.estimate?.medianMs, value.estimate?.upperMs]
      .every(ms => Number.isFinite(ms) && ms > 0) &&
      value.estimate.lowerMs <= value.estimate.medianMs && value.estimate.medianMs <= value.estimate.upperMs);
  const activity = (value, modes) => typeof value?.id === 'string' && typeof value.title === 'string' &&
    modes.includes(value.mode);
  const lesson = value => value == null || activity(value, ['ordinary', 'guided']) &&
    ['new', 'started', 'complete'].includes(value.status) && count(value.remainingAnswers);
  const transfer = (value, modes) => value == null || activity(value, modes) &&
    ['locked', 'waiting', 'due', 'complete'].includes(value.status) &&
    (value.dueAt === null || typeof value.dueAt === 'string' && Number.isFinite(Date.parse(value.dueAt)));
  const lessons = data?.workload?.lessons;
  return data?.formatVersion === 1 && data.profileId === profileId && data.level === level &&
    [...n5WorkloadStatus.keys()].every(status => count(data.summary?.[status])) &&
    amount(data.workload?.text) && amount(data.workload?.cards) &&
    (data.workload.checks === undefined || amount(data.workload.checks)) &&
    (data.workload.audioChecks === undefined || amount(data.workload.audioChecks)) &&
    (data.workload.audioPractice === undefined || amount(data.workload.audioPractice)) &&
    (data.workload.audioChecksTotal === undefined || amount(data.workload.audioChecksTotal)) &&
    (data.workload.audioPracticeTotal === undefined || amount(data.workload.audioPracticeTotal)) &&
    (data.workload.speakingChecks === undefined || amount(data.workload.speakingChecks)) &&
    (data.workload.speakingPractice === undefined || amount(data.workload.speakingPractice)) &&
    (data.workload.unavailableSpeakingChecks === undefined || count(data.workload.unavailableSpeakingChecks)) &&
    (lessons === undefined || lessons && amount(lessons.ordinary) && amount(lessons.guided) &&
      amount(lessons.delayed) && count(lessons.legacyDelayed) &&
      (lessons.topicDelayed === undefined || count(lessons.topicDelayed)) &&
      (lessons.topicDelayedTime === undefined || amount(lessons.topicDelayedTime))) &&
    [data.workload.audio, data.workload.speaking, data.workload.unavailable].every(count) &&
    Array.isArray(data.topics) && data.topics.every(topic => typeof topic?.id === 'string' && typeof topic.title === 'string' &&
      lesson(topic.lesson) && transfer(topic.transfer, ['ordinary', 'guided']) && transfer(topic.topicTransfer, ['recovery']) &&
      Array.isArray(topic.skills) && topic.skills.every(skill => typeof skill?.id === 'string' &&
        typeof skill.title === 'string' && n5WorkloadStatus.has(skill.status) && count(skill.freshProbes) &&
        (skill.availableAt === undefined || typeof skill.availableAt === 'string' && Number.isFinite(Date.parse(skill.availableAt))) &&
        (skill.forms === undefined || count(skill.forms?.correct) && count(skill.forms?.total) && skill.forms.correct <= skill.forms.total) &&
        (skill.transferForms === undefined || count(skill.transferForms) && skill.transferForms <= skill.forms?.total) &&
        (skill.checkAvailable === undefined || typeof skill.checkAvailable === 'boolean') &&
        (skill.practice === null || typeof skill.practice?.id === 'string' &&
          typeof skill.practice.title === 'string' && typeof skill.practice.available === 'boolean')));
}

function n5WorkloadEstimate({ estimate }) {
  return estimate
    ? `Ориентир ${formatStudyDuration(estimate.medianMs)}, от ${formatStudyDuration(estimate.lowerMs)} до ${formatStudyDuration(estimate.upperMs)}`
    : 'Пока мало замеров для оценки времени';
}

function n5WorkloadAmount(title, value) {
  return `<p>${title} — <strong>${format(value.count)}</strong>${value.count
    ? ` · ${n5WorkloadEstimate(value)}` : ''}</p>
    ${value.count ? `<p class="meta">Измеренных заданий или карточек — ${format(value.samples)}, дней с замерами — ${format(value.days)}.</p>` : ''}`;
}

function n5ListeningWorkloadAmount(title, answers, total) {
  const { count } = total ?? answers;
  const complete = Boolean(total?.estimate);
  const estimate = complete ? total : answers ?? total;
  const basis = complete || !answers ? 'прослушивание и ответ' : 'только ответы';
  return `<p>${title} — <strong>${format(count)}</strong>${count && estimate
    ? ` · ${n5WorkloadEstimate(estimate)} (${basis})` : ''}</p>
    ${count && total ? `<p class="meta">Замеров «прослушивание и ответ» — ${format(total.samples)}, дней с замерами — ${format(total.days)}.</p>` : ''}
    ${count && !complete && answers ? `<p class="meta">Замеров ответа — ${format(answers.samples)}, дней с замерами — ${format(answers.days)}.</p>` : ''}`;
}

function n5SpeakingWorkloadAmount(title, value) {
  return `<p>${title} — <strong>${format(value.count)}</strong>${value.count
    ? ` · Длительность реплик · ${n5WorkloadEstimate(value)}` : ''}</p>
    ${value.count ? `<p class="meta">Реплик с замером — ${format(value.samples)}, дней с замерами — ${format(value.days)}.</p>` : ''}`;
}

function n5WorkloadSkill(skill, topicId, level) {
  const checkLink = `#/recovery/${encodeURIComponent(skill.id)}?level=${level}&amp;topic=${encodeURIComponent(topicId)}`;
  const unavailable = 'Локальное распознавание речи сейчас недоступно.';
  const { practice } = skill;
  const practiceHref = practice?.available ? '#/recovery-practice/' + encodeURIComponent(practice.id) : null;
  const delayedHref = skill.voiceDelayed && voiceDelayedHref({ skillId: skill.id, topicId, level });
  const delayed = delayedHref && (skill.voiceDelayed.status === 'due' && skill.voiceDelayed.pendingCheck
    ? '<p class="meta">Чтобы открыть отложенную проверку, сначала завершите текущую проверку этого навыка.</p>'
    : voiceDelayedStatus(skill.voiceDelayed, escape, skill.checkAvailable === false));
  const resumeDelayed = delayed && skill.voiceDelayed.status === 'active';
  const openDelayed = delayed && skill.voiceDelayed.status === 'due' && !skill.voiceDelayed.pendingCheck &&
    skill.checkAvailable !== false && !skill.activeCheck;
  let next = '';
  let action = '';
  if (resumeDelayed) {
    next = `<a class="text-link" href="${escape(delayedHref)}">Продолжить отложенную проверку</a>`;
  } else if (skill.activeCheck === true) {
    next = skill.checkAvailable === false ? unavailable :
      `<a class="text-link" href="${checkLink}">Продолжить проверку</a>`;
  } else if (skill.status === 'practice') {
    if (practice) {
      next = practiceHref
        ? `<a class="text-link" href="${practiceHref}">${escape(practice.title)}</a>`
        : `${escape(practice.title)} · ${practice.mode === 'speaking' ? unavailable : 'сейчас недоступно'}`;
    } else {
      next = 'Для этой темы и навыка пока нет блока практики.';
    }
  } else if (skill.status === 'check' || skill.status === 'recheck') {
    if (!skill.freshProbes && skill.availableAt) {
      next = `Новая проверка откроется ${cardTime(skill.availableAt)}.`;
    } else if (!skill.freshProbes) {
      next = 'Для проверки нужны новые независимые задания.';
      action = practiceHref ? `<a class="text-link" href="${practiceHref}">Открыть практику</a>`
        : `<a class="text-link" href="${escape(coverageHref(level, topicId))}">Открыть тему в программе</a>`;
    } else {
      next = skill.checkAvailable === false ? unavailable :
        `<a class="text-link" href="${checkLink}">Проверка навыка «${escape(skill.title)}» (${level})</a>`;
    }
  }
  const grammar = !skill.activeCheck && skill.id === 'grammar' ? grammarResultsMarkup(skill.grammarResults) : '';
  const status = grammar && skill.status === 'confirmed' ? 'Последний ответ по каждой конструкции верный' : n5WorkloadStatus.get(skill.status);
  return `<li><strong>${escape(skill.title)}</strong> · ${status}
    ${grammar}
    ${delayed || ''}
    ${openDelayed ? `<p><a class="text-link" href="${escape(delayedHref)}">Открыть отложенную проверку</a></p>` : ''}
    ${skill.forms ? `<p>Чтение и ввод похожих знаков · верно ${format(skill.forms.correct)} из ${format(skill.forms.total)}</p>` : ''}
    ${skill.transferForms !== undefined ? `<p>Через 72 часа в новых словах · верно ${format(skill.transferForms)} из ${format(skill.forms.total)}</p>` : ''}
    ${next ? `<p>${next}</p>` : ''}${action ? `<p>${action}</p>` : ''}</li>`;
}

function n5WorkloadLesson({ lesson, transfer }) {
  const lessonState = { new: 'Можно начать', started: 'В процессе', complete: 'Пройден' };
  const transferState = { locked: 'Откроется через три дня после урока', waiting: 'Ожидает срока', due: 'Доступна', complete: 'Ответ сохранён' };
  const transferHref = transfer?.mode === 'guided' && lesson ? guidedTransferLink(lesson.id) : '#/transfers';
  return `${lesson ? `<p data-n5-lesson>
        <a class="text-link" href="#/lesson/${encodeURIComponent(lesson.id)}${lesson.mode === 'ordinary' ? '?classic=1' : ''}">${escape(lesson.title)}</a>
        · ${lesson.mode === 'guided' ? 'Пошаговый урок' : 'Обычный урок'} · ${lessonState[lesson.status]}
        ${lesson.remainingAnswers ? ` · Осталось обязательных ответов — ${format(lesson.remainingAnswers)}` : ''}
      </p>` : ''}
      ${transfer ? `<p data-n5-transfer>
        Отложенная проверка «${escape(transfer.title)}» · ${transferState[transfer.status]}
        ${transfer.dueAt && ['waiting', 'due'].includes(transfer.status) ? ` · ${cardTime(transfer.dueAt)}` : ''}
        ${transfer.status === 'due' ? ` · <a class="text-link" href="${escape(transferHref)}">Открыть проверку</a>` : ''}
      </p>` : ''}`;
}

function n5WorkloadTopicTransfer(topic) {
  const transfer = topic.topicTransfer;
  if (!transfer) return '';
  const state = {
    locked: 'Откроется через три дня после успешной практики по теме',
    waiting: 'Ожидает срока',
    due: 'Доступна',
    complete: 'Самостоятельная проверка пройдена',
  };
  return `<p data-n5-topic-transfer>
    Тематическая проверка «${escape(transfer.title)}» · ${state[transfer.status]}
    ${transfer.dueAt && ['waiting', 'due'].includes(transfer.status) ? ` · ${cardTime(transfer.dueAt)}` : ''}
    ${transfer.status === 'due' ? ` · <a class="text-link" href="${escape(foundationHref(topic.id, 'transfers'))}">Открыть тематическую проверку</a>` : ''}
  </p>`;
}

function n5WorkloadLessonAmounts(lessons) {
  if (!lessons) return '';
  const topicTime = lessons.topicDelayedTime;
  return `${lessons.ordinary.count ? n5WorkloadAmount('Ответы в обычных уроках', lessons.ordinary) : ''}
    ${lessons.guided.count ? n5WorkloadAmount('Ответы в пошаговых уроках', lessons.guided) : ''}
    ${lessons.delayed.count ? n5WorkloadAmount('Ответы в отложенных проверках пошаговых уроков', lessons.delayed) : ''}
    ${lessons.legacyDelayed ? `<p>Назначенные проверки после обычных уроков — <strong>${format(lessons.legacyDelayed)}</strong> · Отдельных замеров времени пока нет</p>` : ''}
    ${lessons.topicDelayed === undefined ? '' : `<p data-n5-topic-delayed>Назначенные тематические проверки — <strong>${format(lessons.topicDelayed)}</strong>${
      topicTime ? (topicTime.count ? ` · ${n5WorkloadEstimate(topicTime)}` : '') : ' · Отдельных замеров времени пока нет'}</p>
       ${topicTime ? `<p class="meta" data-n5-topic-delayed-time>Измеренных проверок — ${format(topicTime.samples)}, дней с замерами — ${format(topicTime.days)}.</p>` : ''}`}`;
}

function renderN5Workload(active) {
  if (planView !== active || offline.profileId !== active.profileId || readRoute().page !== 'plan') return;
  const panel = main.querySelector('#n5-workload-results');
  if (!panel) return;
  const restoreFocus = panel.contains(document.activeElement);
  const { pending, error, data } = active.workload;
  if (pending) panel.innerHTML = '<p role="status" tabindex="-1">Загружаем практику по темам…</p>';
  else if (error) panel.innerHTML = `<p class="form-error" role="alert">${escape(error)}</p>
    <button class="button outline" type="button" data-action="n5-workload-retry">Загрузить ещё раз</button>`;
  else if (data) {
    const { level, summary, workload, topics } = data;
    panel.innerHTML = `<p class="meta" tabindex="-1">Оценка охватывает текущую карту ${level}. Срок подготовки к JLPT требует отдельной оценки.</p>
      <p>Подтверждено — ${format(summary.confirmed)} · Проверить — ${format(summary.check)} ·
        Практиковать — ${format(summary.practice)} · Проверить повторно — ${format(summary.recheck)} ·
        Без проверенных заданий — ${format(summary.uncovered)}</p>
      ${n5WorkloadAmount('Текстовые ответы', workload.text)}
      ${workload.checks ? n5WorkloadAmount('Текстовые задания для проверки навыков', workload.checks) : ''}
      ${workload.audioChecks || workload.audioChecksTotal ? n5ListeningWorkloadAmount('Аудиозадания для проверки навыков', workload.audioChecks, workload.audioChecksTotal) : ''}
      ${workload.audioPractice || workload.audioPracticeTotal ? n5ListeningWorkloadAmount('Слуховые блоки для практики', workload.audioPractice, workload.audioPracticeTotal) : ''}
      ${workload.speakingChecks ? n5SpeakingWorkloadAmount('Устные задания для проверки навыков', workload.speakingChecks) : ''}
      ${workload.speakingPractice ? n5SpeakingWorkloadAmount('Речевые блоки для практики', workload.speakingPractice) : ''}
      ${workload.unavailableSpeakingChecks ? `<p>Устных заданий сейчас недоступно — <strong>${format(workload.unavailableSpeakingChecks)}</strong> · Локальное распознавание речи сейчас недоступно.</p>` : ''}
      ${workload.speakingChecks?.count || workload.speakingPractice?.count ? '<p class="meta">Длительность реплик охватывает запись от начала до конца речи вместе с паузами внутри реплики. Подготовка и ожидание распознавания остаются за пределами оценки.</p>' : ''}
      ${n5WorkloadLessonAmounts(workload.lessons)}
      ${workload.lessons ? '<p class="meta">Показаны уроки, связанные с темами этой карты. Ориентиры по ним охватывают время ответов.</p>' : ''}
      ${n5WorkloadAmount('Общие повторения карточек в вашем профиле', workload.cards)}
      <p class="meta">Ориентир учитывает по одному ответу на доступный текстовый блок, ${workload.checks ?
        'оставшиеся свежие задания для проверки навыков и ' : ''}по одной оценке на карточку к повторению.</p>
      <p class="meta">${workload.audioPractice || workload.audioPracticeTotal ? '' : `Слуховых блоков — ${format(workload.audio)} · `}
        ${workload.speakingPractice ? '' : `Речевых — ${format(workload.speaking)} · `}
        Сейчас недоступно — ${format(workload.unavailable)}</p>
      <ul class="study-activity-days">${topics.map(topic => `<li><h3>${escape(topic.title)}</h3>
        ${n5WorkloadLesson(topic)}
        ${n5WorkloadTopicTransfer(topic)}
        <ul class="coverage-skill-list">${topic.skills.map(skill => n5WorkloadSkill(skill, topic.id, level)).join('')}</ul></li>`).join('')}</ul>`;
  } else panel.innerHTML = '';
  if (restoreFocus) panel.querySelector('button, [tabindex="-1"]')?.focus();
}

function savedWorkloadLevel() {
  const level = learningEntryView?.saved?.previousLevel;
  return coverageLevels.includes(level) ? level : 'N5';
}

function setWorkloadLevel(active, level) {
  const view = active.workload;
  if (view.level === level && view.attemptContext === attemptContext) return;
  view.pending?.abort();
  Object.assign(view, { level, attemptContext, pending: null, data: null, error: '' });
  const details = main.querySelector('#n5-workload');
  if (!details) return;
  details.querySelector('summary').textContent = 'Практика по темам ' + level;
  details.querySelector('select').value = level;
  if (details.open) void loadN5Workload(active);
  else renderN5Workload(active);
}

function syncWorkloadLevel(active) {
  const view = active?.workload;
  if (!view || planView !== active || active.profileId !== offline.profileId) return;
  const level = savedWorkloadLevel();
  const selected = view.savedLevel === level ? view.level : level;
  view.savedLevel = level;
  setWorkloadLevel(active, selected);
}

async function loadN5Workload(active) {
  const view = active?.workload;
  if (!view || view.pending || planView !== active || active.profileId !== offline.profileId) return;
  const { level, attemptContext: context } = view;
  const pending = view.pending = new AbortController();
  const current = () => planView === active && active.profileId === offline.profileId &&
    attemptContext === context && view.pending === pending && view.level === level && !view.controller.signal.aborted;
  view.error = '';
  renderN5Workload(active);
  try {
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    const data = await request('n5-workload?' + new URLSearchParams({ timeZone, level }), {
      signal: AbortSignal.any([view.controller.signal, pending.signal, AbortSignal.timeout(8000)]),
    });
    if (!current()) return;
    if (!validN5Workload(data, active.profileId, level)) throw new Error('Сервер вернул неполные данные практики.');
    view.data = data;
  } catch (error) {
    if (current()) view.error = error.status ? error.message : 'Не удалось загрузить практику по темам ' + level + '.';
  } finally {
    if (current()) {
      view.pending = null;
      renderN5Workload(active);
    }
  }
}

function planStepLink(action, primary = false) {
  const style = primary ? 'primary' : 'outline';
  const primaryAttr = primary ? ' data-today-primary' : '';
  return action ? `<a class="button ${style}" href="${escape(action.href)}"${primaryAttr}>${escape(action.label)}</a>
    ${coursePracticeLink(action.courseHref, escape)}` : '';
}

function voiceCheckLinks(checks, visible = []) {
  if (!Array.isArray(checks)) return '';
  const items = checks.flatMap(check => {
    const href = check && voiceDelayedHref(check);
    if (!href || !['active', 'due'].includes(check.status) || visible.includes(href)) return [];
    const caption = check.skillId === 'listening' ? 'Аудирование' : 'Говорение';
    const label = caption + ' · ' + check.title;
    if (check.unavailable && check.status !== 'active') {
      return ['<li>' + escape(label) + ' · Включите распознавание речи на ПК.</li>'];
    }
    const action = check.status === 'active' ? 'Продолжить' : 'Открыть';
    return [`<li><a class="text-link" href="${escape(href)}">${action} · ${escape(label)}</a></li>`];
  });
  return items.length ? `<section data-voice-checks><h3>Отложенные проверки слуха и речи</h3>
    <ul class="coverage-skill-list">${items.join('')}</ul></section>` : '';
}

function planContent(active) {
  if (!active.data) {
    if (!active.retry) return '<p role="status">Загружаем план занятия…</p>';
    return `<button type="button" class="button outline" data-action="plan-load"
      ${active.busy ? 'aria-disabled="true"' : ''}>Загрузить план ещё раз</button>`;
  }

  const { durations, minutes, usedMinutes, remainingMinutes, steps, deferred, nextDueAt, transfers, nextLesson, nextRecovery, ending } = active.data;
  const today = active.page === 'today';
  const routeNotice = isStudyRouteNotice(ending);
  const endingView = ending && (today || routeNotice)
    ? studyEnding(ending, course) : null;
  const endingHref = /^#\/coverage(?:\?|$)/u.test(endingView?.href ?? '')
    ? coverageHref(new URLSearchParams(endingView.href.split('?')[1]).get('level'), null, active.page)
    : endingView?.href;
  const optionalCards = today && active.data.optionalCards && studyStep(active.data.optionalCards, course);
  const firstAction = steps[0] && studyStep(steps[0], course);
  const duplicateRecovery = (firstAction?.preparationTopicId || firstAction?.practicePage) &&
    (firstAction.courseFinal ? nextRecovery?.kind === 'course-final' && nextRecovery.topicId === steps[0].topicId :
      nextRecovery?.blockId === steps[0].blockId);
  const recoveryLink = today && nextRecovery && !duplicateRecovery ? studyStep(nextRecovery, course) : null;
  const recoveryHasOwnPage = recoveryLink?.preparationTopicId || recoveryLink?.practicePage;
  const primaryRecovery = !steps.length && Boolean(recoveryHasOwnPage);
  const evolving = steps.some(step => ['foundations', 'diagnostic', 'recovery-check', 'recovery-practice',
    'particle-practice', 'course-final'].includes(step.kind));
  return `${today ? '' : `<section class="plan-budget" aria-labelledby="plan-budget-title">
    <h2 id="plan-budget-title">Время на занятие</h2>
    <div class="plan-durations" role="group" aria-labelledby="plan-budget-title">
      ${durations.map(duration => `<button class="button ${duration === minutes ? 'primary' : 'outline'}"
        type="button" data-action="plan-duration" data-minutes="${duration}" aria-pressed="${duration === minutes}"
        ${active.busy ? 'aria-disabled="true"' : ''}>${format(duration)} мин</button>`).join('')}
    </div>
    <p class="plan-timing">В плане <strong>${format(usedMinutes)} мин</strong>
      <span>${evolving ? 'Резерв' : 'Свободно'} <strong>${format(remainingMinutes)} мин</strong></span></p>
    <progress aria-label="Время, занятое шагами плана" value="${usedMinutes}" max="${minutes}"></progress>
  </section>`}
  <section class="plan-agenda" aria-labelledby="plan-steps-title">
    <h2 id="plan-steps-title">Шаги занятия</h2>
    ${steps.length ? `<ol id="plan-steps" class="plan-steps">${steps.map((step, index) => {
      const action = index === 0 ? firstAction : today ? null : studyStep(step, course);
      return `<li data-kind="${escape(step.kind)}">
      <div class="plan-step-top"><h3>${escape(step.title)}</h3><div class="plan-step-meta">
        <span>${action?.preparationTopicId ? 'Грамматика · ' : action?.practicePage ? 'Блок курса · ' : ''}${format(step.minutes)} мин</span>
        ${step.limit ? `<span>${step.kind === 'cards' ? 'Карточек' : 'Заданий'} ${format(step.limit)}</span>` : ''}
      </div></div>
      <p>${escape(step.reason)}</p>
      ${planStepLink(action, today)}
    </li>`;
    }).join('')}</ol>` : `<p id="plan-steps">${escape(endingView?.text ?? 'На сейчас шагов нет.')}</p>
      ${endingHref ? `<a class="button ${primaryRecovery ? 'outline' : 'primary'}" href="${escape(endingHref)}"
        ${primaryRecovery ? '' : 'data-today-primary'}>${escape(endingView.label)}</a>` : ''}`}
    ${steps.length && routeNotice ? `<p>${escape(endingView.text)}
      <a class="text-link" href="${escape(endingHref)}">${escape(endingView.label)}</a></p>` : ''}
    ${evolving ? '<p class="meta">После ответа план дополнится по результату.</p>' : ''}
    ${active.data.optionalContrast ? `<p><a class="text-link" href="#/particle-practice">${active.data.optionalContrast.waiting
      ? 'Когда откроется проверка に и で' : 'Вернуться к практике に и で'}</a></p>` : ''}
    ${optionalCards ? `<p><a class="text-link" href="${escape(optionalCards.href)}">Дополнительно · Новые карточки (${format(active.data.optionalCards.limit)})</a></p>` : ''}
  </section>
  ${today && active.data.voiceChecks ? voiceCheckLinks(active.data.voiceChecks, [firstAction?.href, recoveryLink?.href]) : ''}
  ${today ? preparationLinks(active.data.preparations, [firstAction?.preparationTopicId, recoveryLink?.preparationTopicId]) +
    practicePanels(active.data, escape, false, undefined, firstAction?.practicePage ?? recoveryLink?.practicePage) : ''}
  ${recoveryLink ? recoveryHasOwnPage
    ? `<div id="today-next-recovery"><p>Следующая тема · ${cardText(nextRecovery.title)}</p>${planStepLink(recoveryLink, primaryRecovery)}</div>`
    : `<p id="today-next-recovery">Следующий шаг <a class="text-link" href="${escape(recoveryLink.href)}">${cardText(nextRecovery.title)}</a></p>` : ''}
  ${today && nextLesson ? `<p id="today-next-lesson">Следующая тема <a class="text-link" href="${escape(lessonLink(nextLesson))}">${cardText(nextLesson.title)}</a></p>` : ''}
  <section class="plan-later" aria-labelledby="plan-later-title">
    <h2 id="plan-later-title">На потом</h2>
    <dl class="card-counts">
      <div><dt>Задания с ошибками</dt><dd>${format(deferred.errors)}</dd></div>
      <div><dt>Доступные карточки</dt><dd>${format(deferred.cards)}</dd></div>
      ${today && typeof deferred.transfers === 'number' ? `<div><dt>${active.data.voiceChecks ? 'Другие отложенные проверки' : 'Отложенные проверки'}</dt><dd>${format(deferred.transfers)}</dd></div>` : ''}
    </dl>
    ${nextDueAt ? `<p>Ближайший срок повторения ${cardTime(nextDueAt)}.</p>` : ''}
    ${transfers ? `<p>${active.data.voiceChecks ? 'Других отложенных проверок доступно' : 'Отложенных проверок доступно'} ${format(transfers.due)}.${transfers.nextDueAt ?
      ` Ближайшая откроется ${cardTime(transfers.nextDueAt)}.` : ''}</p>` : ''}
    ${today && active.profileId ? button('#/transfers', 'Все отложенные проверки', 'outline') : ''}
  </section>`;
}

function renderPlan(active) {
  if (planView !== active) return;
  const panel = main.querySelector('#plan');
  const focused = document.activeElement;
  const control = panel.contains(focused) ? focused.dataset.action : null;
  const minutes = focused?.dataset.minutes;
  const href = panel.contains(focused) ? focused.getAttribute('href') : null;
  panel.innerHTML = `${planContent(active)}
    <p class="form-error" id="plan-error" role="alert">${escape(active.error)}</p>`;
  if (control === 'plan-duration') panel.querySelector(`[data-minutes="${minutes}"]`)?.focus();
  if (control === 'plan-load') panel.querySelector('[aria-pressed="true"], [data-action="plan-load"]')?.focus();
  if (href) {
    const step = [...panel.querySelectorAll('a')].find(link => link.getAttribute('href') === href);
    (step ?? panel.querySelector('[aria-pressed="true"]'))?.focus();
  }
}

async function waitWithSignal(pending, signal) {
  if (!signal) return pending;
  let abort;
  const cancelled = new Promise((_, reject) => {
    abort = () => reject(signal.reason);
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
  });
  try { return await Promise.race([pending, cancelled]); }
  finally { signal.removeEventListener('abort', abort); }
}

// A stale GET can be repeated. Never replay a duration change against a newer profile.
async function requestCurrentPlan(path, options = {}) {
  const profileId = offline.profileId;
  const { signal, method } = options;
  const sameProfile = () => profileId === offline.profileId;
  const valid = data => typeof data?.attemptContext === 'string' && data.attemptContext === attemptContext &&
    (data.stateRevision === undefined || Number.isSafeInteger(data.stateRevision) && data.stateRevision >= stateRevision);
  signal?.throwIfAborted();
  let data = await request(path, options);
  signal?.throwIfAborted();
  if (!valid(data) && (method === undefined || method === 'GET') && sameProfile()) {
    const observed = data?.attemptContext;
    const needsSession = () => typeof observed === 'string' && observed !== attemptContext &&
      !retiredAttemptContexts.has(observed);
    if (needsSession()) {
      const reused = Boolean(sessionRequest);
      try {
        await waitWithSignal(loadAppSession(), signal);
      } catch (error) {
        signal?.throwIfAborted();
        if (!reused || !sameProfile()) throw error;
      }
      signal?.throwIfAborted();
      // A joined request may have started before the server generation seen in the plan.
      if (reused && sameProfile() && needsSession()) await waitWithSignal(loadAppSession(), signal);
    }
    signal?.throwIfAborted();
    if (sameProfile()) data = await request(path, options);
  }
  signal?.throwIfAborted();
  if (!sameProfile() || !valid(data)) {
    throw Object.assign(new Error('План изменился. Откройте его ещё раз.'), { status: 409 });
  }
  stateRevision = data.stateRevision ?? 0;
  return data;
}

async function loadPlan(active, minutes) {
  syncWorkloadLevel(active);
  if (active.workload && minutes === undefined) void loadAppSession().catch(() => {});
  const update = Symbol();
  active.update = update;
  const current = () => planView === active && active.update === update &&
    offline.profileId === active.profileId && readRoute().page === active.page;
  active.busy = true;
  active.error = '';
  renderPlan(active);
  try {
    const path = active.page === 'today' ? 'study-plan?mode=today' : 'study-plan';
    if (planDurationRequest) await planDurationRequest.catch(() => {});
    if (!current()) return;
    if (minutes === undefined) {
      const data = await requestCurrentPlan(path);
      if (current()) active.data = data;
    } else {
      const saving = planDurationRequest = requestCurrentPlan(path, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ minutes, previousMinutes: active.data.minutes, attemptContext: active.data.attemptContext }),
      });
      try {
        const data = await saving;
        if (current()) active.data = data;
      } finally {
        if (planDurationRequest === saving) planDurationRequest = null;
      }
    }
  } catch (failure) {
    if (current() && failure.status === 409) {
      active.data = null;
      active.retry = true;
      active.error = 'План изменился. Загрузите его ещё раз.';
      if (minutes !== undefined) {
        try {
          const latest = await requestCurrentPlan('study-plan');
          if (current()) {
            active.data = latest;
            active.retry = false;
            active.error = 'План обновлён на другом устройстве или после перезапуска. Проверьте длительность и при необходимости выберите её снова.';
          }
        } catch { /* Leave the explicit reload action available. */ }
      }
    } else if (current()) {
      active.retry = !active.data;
      active.error = active.retry ? 'Не удалось загрузить план. Попробуйте ещё раз.' :
        'Не удалось сохранить время занятия. Попробуйте ещё раз.';
    }
  } finally {
    if (current()) {
      active.busy = false;
      renderPlan(active);
    }
  }
}

function coverageHref(level = coverageLevels[0], topic, from) {
  const params = new URLSearchParams(level ? { level } : {});
  if (topic) params.set('topic', topic);
  if (Object.hasOwn(coverageOrigins, from)) params.set('from', from);
  return '#/coverage' + (params.size ? '?' + params : '');
}

function readCoverageRoute(params, inLibrary) {
  const level = params.get('level');
  const topic = params.get('topic');
  const origin = params.get('from');
  const from = !inLibrary && Object.hasOwn(coverageOrigins, origin) ? origin : null;
  return { page: inLibrary ? 'library-course-materials' : 'coverage',
    level: coverageLevels.includes(level) ? level : coverageLevels[0],
    topic: /^[a-z][a-z0-9-]*$/u.test(topic ?? '') ? topic : null,
    from, followPlan: Boolean(from && !params.has('level') && !params.has('topic')) };
}

function libraryCourseMaterialsHref(level = coverageLevels[0]) {
  return '#/library/course-materials?' + new URLSearchParams({ level });
}

function coveragePage() {
  const inLibrary = route.page === 'library-course-materials';
  const levelHref = inLibrary ? libraryCourseMaterialsHref : level => coverageHref(level, null, route.from);
  const back = inLibrary ? { href: '#/library', label: 'В библиотеку' } : coverageOrigins[route.from ?? 'plan'];
  return `<a class="back text-link" href="${back.href}"><span aria-hidden="true">←</span> ${back.label}</a>
    <header class="page-heading">
      <h1 tabindex="-1">${inLibrary ? 'Материалы курса' : 'Карта программы'}</h1>
      ${!inLibrary && course.units?.length ? button('#/course', 'Выбрать урок') : ''}
    </header>
    <div id="coverage">
      <nav id="coverage-levels" aria-label="Уровни программы">
        ${coverageLevels.map(level => `<a href="${levelHref(level)}"${level === route.level ? ' aria-current="page"' : ''}>${level}</a>`).join('')}
      </nav>
      <p class="form-error" id="coverage-error" role="alert"></p>
      <div id="coverage-results"></div>
      <div id="coverage-local-controls" hidden></div>
    </div>`;
}

function coverageEvidence(exercise) {
  const { source } = exercise;
  const path = exercise.scope === 'diagnostic' ? '#/diagnostic' : '#/lesson/' + encodeURIComponent(exercise.lessonId);
  const href = path + '?' + new URLSearchParams({ exercise: exercise.id });
  return `<li class="coverage-evidence">
    <a class="text-link" href="${escape(href)}">${cardText(exercise.prompt)}</a>
    <details class="coverage-details">
      <summary>Сведения об источнике</summary>
      <dl class="coverage-source">
        <div><dt>Источник</dt><dd>${cardText(source.title)}</dd></div>
        <div><dt>Версия источника</dt><dd>${escape(source.version)}</dd></div>
        <div class="coverage-source-position"><dt>Позиция в источнике (JSON Pointer)</dt><dd><code>${escape(source.position.pointer)}</code></dd></div>
      </dl>
    </details>
  </li>`;
}

function coverageWritingDraft(id, ...replacement) {
  if (librarySessionDenied || typeof offline.profileId !== 'string') return '';
  const key = 'nihongo-coverage-writing:' + offline.profileId + ':' + id;
  if (replacement.length) {
    const text = replacement[0].slice(0, coverageWritingLimit);
    coverageWritingDrafts.set(key, text);
    try {
      if (text) sessionStorage.setItem(key, text);
      else sessionStorage.removeItem(key);
    } catch { /* The draft remains available in memory. */ }
    return text;
  }
  if (coverageWritingDrafts.has(key)) return coverageWritingDrafts.get(key);
  try { return (sessionStorage.getItem(key) ?? '').slice(0, coverageWritingLimit); }
  catch { return ''; }
}

function coverageExternalPractice(practice, skillId) {
  const { id, title, sources, prompt, selfCheck } = practice;
  const writing = skillId === 'writing';
  return `<details class="coverage-local-material" data-coverage-external-practice="${escape(id)}">
    <summary>Внешняя практика · ${cardText(title)}</summary>
    <p class="meta">Источники открываются в новой вкладке. Задание для самопроверки.</p>
    <ul class="coverage-evidence-list">${sources.map(source => `<li class="coverage-evidence">
      ${/^https:\/\//iu.test(source.url) ?
        `<a class="text-link" href="${escape(source.url)}" target="_blank" rel="noopener noreferrer">${cardText(source.title)}</a>` :
        cardText(source.title)}
      <p class="meta">${cardText(source.locator)}</p>
    </li>`).join('')}</ul>
    <p>${cardText(prompt)}</p>
    ${writing ? `<label class="coverage-writing">
      Черновик ответа
      <textarea lang="ja" rows="5" maxlength="${coverageWritingLimit}" data-coverage-writing="${escape(id)}">\n${escape(coverageWritingDraft(id))}</textarea>
    </label>` : ''}
    <details>
      <summary>${writing ? 'Сверить текст' : 'Сверить вывод'}</summary>
      <ul>${selfCheck.map(item => `<li>${cardText(item)}</li>`).join('')}</ul>
    </details>
  </details>`;
}

function coveragePlanEntry(plan, levels) {
  if (!Array.isArray(plan?.steps)) return null;
  const kinds = ['foundations', 'diagnostic', 'recovery-check', 'recovery-practice', 'particle-practice', 'course-final', 'lesson', 'exercise'];
  const index = plan.steps.findIndex(item => kinds.includes(item.kind));
  const step = plan.steps[index] ?? plan.nextRecovery ??
    (plan.nextLesson && { kind: 'lesson', lessonId: plan.nextLesson.id, title: plan.nextLesson.title,
      reason: 'Это следующая незавершённая тема маршрута.' });
  if (!step) return isStudyRouteNotice(plan.ending) ? { reason: plan.ending.reason } : null;
  const topicId = step.kind === 'foundations' ? 'n5-kana-and-input' : step.topicId;
  const levelId = step.kind === 'foundations' ? 'N5' : step.level;
  const matches = topicId ? topic => topic.id === topicId
    : step.lessonId ? topic => topic.lessonId === step.lessonId
    : step.blockId ? topic => topic.skills.some(skill => skill.recoveryPracticeId === step.blockId) : null;
  const level = matches && levels.find(item => (!levelId || item.id === levelId) && item.topics.some(matches));
  const topic = level?.topics.find(matches);
  if (!topic && matches) {
    return { level: coverageLevels.includes(levelId) ? levelId : null,
      reason: 'Тема из плана пока недоступна на карте. Откройте план, чтобы продолжить занятие.' };
  }
  const action = studyStep(step, course);
  const afterReview = plan.steps.slice(0, index === -1 ? plan.steps.length : index)
    .some(item => ['errors', 'cards', 'transfers'].includes(item.kind));
  return action ? { topicId: topic?.id, level: level?.id, title: step.title, reason: step.reason, action, afterReview } : null;
}

function coverageGoal(entry, topicTitle) {
  const label = entry.afterReview ? 'Следующая цель после повторения' : 'Цель занятия';
  return `<div class="coverage-goal">
    ${entry.action ? `<p><strong>${label}</strong>${entry.title && entry.title !== topicTitle ? ' · ' + cardText(entry.title) : ''}</p>` : ''}
    ${entry.reason ? `<p>${cardText(entry.reason)}</p>` : ''}
    ${planStepLink(entry.action)}
  </div>`;
}

function coverageTopic(topic, index, entry) {
  return `<li class="memory-card coverage-topic" data-coverage-topic="${escape(topic.id)}"${entry ? ' data-coverage-nearest' : ''}
    aria-labelledby="coverage-topic-${index}">
    <h3 id="coverage-topic-${index}" tabindex="-1">${cardText(topic.title)}</h3>
    ${entry ? coverageGoal(entry, topic.title) : ''}
    ${entry?.action?.practicePage ? '' : wishesLink(entry ? 'outline' : 'primary', topic.id)}
    <details class="coverage-progress" name="topic-progress" data-topic-progress="${escape(topic.id)}">
      <summary>Мой прогресс по теме</summary>
      <div data-topic-result aria-live="polite"></div>
    </details>
    <div class="coverage-prerequisites">
      <h4>Предпосылки</h4>
      ${topic.prerequisites.length ? `<ul>${topic.prerequisites.map(item => `<li>${cardText(item.title)} · ${escape(item.level)}</li>`).join('')}</ul>` :
        '<p>Предпосылок нет.</p>'}
    </div>
    <div class="coverage-skills">
      <h4>Навыки</h4>
      ${topic.skills.length ? `<ul class="coverage-skill-list">${topic.skills.map(skill => `<li data-coverage-skill="${escape(skill.id)}">
        <h5>${cardText(skill.title)}</h5>
        ${skill.exercises.length ? `<ul class="coverage-evidence-list">${skill.exercises.map(coverageEvidence).join('')}</ul>` : ''}
        ${skill.recoveryPracticeId ? `<p><a class="text-link" href="#/recovery-practice/${encodeURIComponent(skill.recoveryPracticeId)}">Открыть блок восстановления</a></p>`
          : skill.exercises.length || skill.externalPractice?.length ? '' : '<p class="coverage-gap">Проверенных заданий для навыка пока нет.</p>'}
        ${skill.externalPractice?.length ? `<ul class="coverage-local-list" aria-label="Внешняя практика">
          ${skill.externalPractice.map(practice => `<li>${coverageExternalPractice(practice, skill.id)}</li>`).join('')}
        </ul>` : ''}
        <div class="coverage-local-slot" hidden></div>
      </li>`).join('')}</ul>` : '<p class="coverage-gap">Для темы пока нет проверенных навыков.</p>'}
    </div>
  </li>`;
}

async function showCoverageProgress(details) {
  const active = coverageView;
  if (!active || active.page !== 'coverage' || !details.isConnected) return;
  const output = details.querySelector('[data-topic-result]');
  output.replaceChildren();
  if (active.progress?.details === details || details.open) {
    active.progress?.pending.abort();
    active.progress = null;
  }
  if (!details.open) return;
  const { level, controller } = active;
  const profile = offline.profileId;
  const context = attemptContext;
  if (!navigator.onLine || !profile || !context) {
    output.textContent = 'Для просмотра результатов нужен доступ к локальному профилю. Подключитесь и откройте раздел снова.';
    return;
  }
  const pending = new AbortController();
  active.progress = { pending, details };
  const current = () => coverageView === active && active.level === level && details.isConnected &&
    details.open && active.progress?.pending === pending && profile === offline.profileId && context === attemptContext &&
    !controller.signal.aborted && !pending.signal.aborted;
  output.textContent = 'Загружаем результаты…';
  try {
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    const data = await request('n5-workload?' + new URLSearchParams({ timeZone, level }), {
      signal: AbortSignal.any([controller.signal, pending.signal, AbortSignal.timeout(8000)]),
    });
    if (!current()) return;
    // A restore can keep the profile ID while replacing the server session.
    // Revalidate after the result arrives, before exposing it on the map.
    if (sessionRequest) await sessionRequest;
    if (!current() || await loadAppSession() !== profile || !current()) return;
    if (!validN5Workload(data, profile, level)) throw Error('Некорректные данные практики');
    const topic = data.topics.find(item => item.id === details.dataset.topicProgress);
    if (!topic) throw Error('Нет темы');
    output.innerHTML = n5WorkloadLesson(topic) + n5WorkloadTopicTransfer(topic) +
      '<ul class="coverage-skill-list">' + topic.skills.map(skill => n5WorkloadSkill(skill, topic.id, level)).join('') + '</ul>';
  } catch {
    if (current()) output.textContent = 'Не удалось загрузить результаты. Закройте и снова откройте раздел, чтобы повторить.';
  }
}

function clearCoverageProgress(active) {
  active?.progress?.pending.abort();
  if (active) active.progress = null;
  for (const details of main.querySelectorAll('[data-topic-progress][open]')) {
    details.querySelector('[data-topic-result]').replaceChildren();
    details.open = false;
  }
}

function libraryCourseTopics(level) {
  return (level?.topics ?? []).flatMap(topic => {
    const skills = topic.skills.filter(skill => skill.externalPractice?.length);
    if (!skills.length) return [];
    return [`<li class="memory-card coverage-topic" data-coverage-topic="${escape(topic.id)}">
      <h3>${cardText(topic.title)}</h3>
      <a class="text-link" href="${escape(coverageHref(level.id, topic.id))}">Открыть тему в карте программы</a>
      <ul class="coverage-skill-list">${skills.map(skill => `<li data-coverage-skill="${escape(skill.id)}">
        <h4>${cardText(skill.title)}</h4>
        <ul class="coverage-local-list">${skill.externalPractice.map(practice => `<li>${coverageExternalPractice(practice, skill.id)}</li>`).join('')}</ul>
      </li>`).join('')}</ul>
    </li>`];
  });
}

function libraryCourseSummary(level, topicCount) {
  const practices = level.topics.flatMap(topic => topic.skills.flatMap(skill => skill.externalPractice ?? []));
  const links = new Set(practices.flatMap(practice => practice.sources.map(source => source.url)));
  return `<p class="meta" id="coverage-external-summary">Внешние задания — ${practices.length} · Темы — ${topicCount} · Уникальные ссылки — ${links.size}</p>`;
}

function renderCoverage(active) {
  if (coverageView !== active) return;
  const inLibrary = active.page === 'library-course-materials';
  const output = main.querySelector('#coverage-results');
  const error = main.querySelector('#coverage-error');
  for (const link of main.querySelectorAll('#coverage-levels a')) {
    if (link.textContent === active.level) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  error.textContent = active.error;
  if (active.busy && !active.data) {
    output.innerHTML = `<p role="status">${inLibrary ? 'Загружаем материалы курса…' : 'Загружаем карту программы…'}</p>`;
  } else if (active.data) {
    const level = active.data.levels.find(item => item.id === active.level);
    const listed = level?.topics ?? [];
    const entry = active.entry;
    const nearest = entry?.topicId && listed.find(topic => topic.id === entry.topicId);
    const ordered = nearest ? [nearest, ...listed.filter(topic => topic !== nearest)] : listed;
    const topics = inLibrary ? libraryCourseTopics(level) : ordered.map((topic, index) =>
      coverageTopic(topic, index, topic === nearest ? entry : null));
    const version = `<p class="meta">Версия программы ${escape(active.data.courseVersion)}</p>`;
    output.innerHTML = `<h2 tabindex="-1">${cardText(level?.title || active.level)}</h2>
      ${inLibrary ? version : ''}
      ${entry && !nearest ? coverageGoal(entry) : ''}
      ${inLibrary && topics.length ? libraryCourseSummary(level, topics.length) : ''}
      ${topics.length ? `<ul id="coverage-topics" class="coverage-topic-list">${topics.join('')}</ul>` :
        `<p class="coverage-gap">Для уровня ${active.level} пока нет ${inLibrary ? 'внешних заданий' : 'проверенных тем'}.</p>`}
      ${inLibrary ? '' : `<details class="coverage-details"><summary>Версия программы</summary>${version}</details>`}`;
  } else {
    output.innerHTML = `<button class="button outline" type="button" data-action="coverage-retry">Загрузить ${inLibrary ? 'материалы' : 'карту'} ещё раз</button>`;
  }
  renderCoverageLocal(active);
}

async function loadCoverage(active, { refreshPlan = false } = {}) {
  if (active.busy) return;
  const { controller } = active;
  const profileId = offline.profileId;
  const reuseCatalog = refreshPlan && Boolean(active.data);
  const previousLevel = active.level;
  const previousError = active.error;
  const entryExpired = active.entry && active.entryContext !== attemptContext;
  active.busy = true;
  active.error = '';
  if (entryExpired) active.entry = null;
  const previousEntry = JSON.stringify(active.entry);
  if (!reuseCatalog || entryExpired) renderCoverage(active);
  try {
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]);
    const readPlan = () => requestCurrentPlan(active.from === 'today' ? 'study-plan?mode=today' : 'study-plan', { signal });
    const planRequest = active.followPlan && typeof attemptContext === 'string'
      ? waitWithSignal(planDurationRequest?.catch(() => {}) ?? Promise.resolve(), signal).then(readPlan).catch(() => null) : null;
    const [data, firstPlan] = await Promise.all([reuseCatalog ? active.data : request('coverage', { signal }), planRequest]);
    if (!Array.isArray(data?.levels)) throw new Error('Некорректная карта программы.');
    const validPlan = plan => profileId === offline.profileId && plan?.attemptContext === attemptContext &&
      (plan.stateRevision === undefined || plan.stateRevision >= stateRevision);
    const plan = firstPlan && !validPlan(firstPlan) && profileId === offline.profileId && !signal.aborted
      ? await readPlan().catch(() => null) : firstPlan;
    if (controller.signal.aborted) return;
    const entry = plan && validPlan(plan) ? coveragePlanEntry(plan, data.levels) : null;
    const level = entry?.level ?? active.initialLevel;
    if (level !== active.level) {
      active.level = level;
      lastCoverageLevel = level;
      resetCoverageLocal(active);
    }
    active.data = data;
    active.entry = entry;
    active.entryContext = entry && attemptContext;
  } catch (error) {
    if (!controller.signal.aborted) {
      active.error = error.status ? error.message : active.page === 'library-course-materials'
        ? 'Не удалось загрузить материалы курса. Попробуйте ещё раз.'
        : 'Не удалось загрузить карту программы. Попробуйте ещё раз.';
    }
  } finally {
    if (!controller.signal.aborted) {
      active.busy = false;
      if (!reuseCatalog || previousEntry !== JSON.stringify(active.entry) || previousError !== active.error) renderCoverage(active);
      const topic = active.topic ?? active.entry?.topicId;
      if (!reuseCatalog && topic && coverageView === active &&
          (document.activeElement === document.body || document.activeElement === main.querySelector('.page-heading h1'))) {
        main.querySelector(`[data-coverage-topic="${CSS.escape(topic)}"] h3`)?.focus();
      }
      if (active.data && (!reuseCatalog || previousLevel !== active.level)) void loadCoverageLocal(active);
    }
  }
}

function coverageLocalMaterial(link) {
  const { source, anchor } = link;
  const href = libraryHref(source.id, {
    offset: anchor.offset,
    exact: true,
    paragraph: anchor.position.kind === 'docx-paragraph' ? anchor.position.index : undefined,
  });
  return `<li class="coverage-local-material" data-coverage-local="${escape(link.id)}">
    <h6>${cardText(link.chapterTitle)}</h6>
    <a class="text-link" href="${escape(href)}">Открыть место</a>
    <details class="coverage-details">
      <summary>Сведения об источнике</summary>
      <p class="coverage-local-position">${cardText(source.displayName)} · ${escape(libraryPosition(anchor.position))}</p>
      <p class="coverage-local-rights">Локальный допуск</p>
      <p class="coverage-local-attribution">Атрибуция: ${cardText(link.attribution)}</p>
    </details>
  </li>`;
}

function renderCoverageLocal(active) {
  if (coverageView !== active) return;
  const { local } = active;
  const scoped = navigator.onLine && typeof local?.profileId === 'string' && offline.profileId === local.profileId;
  const groups = new Map();
  if (scoped && offline.connected) {
    for (const link of local.links) {
      const key = JSON.stringify([link.topicId, link.skillId]);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(link);
    }
  }
  main.querySelectorAll('#coverage .coverage-local-slot').forEach(slot => {
    const skill = slot.closest('[data-coverage-skill]').dataset.coverageSkill;
    const topic = slot.closest('[data-coverage-topic]').dataset.coverageTopic;
    const links = groups.get(JSON.stringify([topic, skill]));
    slot.hidden = !links?.length;
    slot.innerHTML = links?.length ? `<ul class="coverage-local-list" aria-label="Локальные материалы">
      ${links.map(coverageLocalMaterial).join('')}
    </ul>` : '';
  });

  const controls = main.querySelector('#coverage-local-controls');
  controls.hidden = !scoped;
  controls.innerHTML = scoped ? `<p class="form-error" id="coverage-local-error" role="alert">${escape(local.error)}</p>
    ${local.busy ? '<p role="status">Проверяем локальные материалы…</p>' : ''}
    ${local.error && !local.busy ? '<button class="button outline" type="button" data-action="coverage-local-retry">Обновить материалы</button>' : ''}
    ${local.hasMore && !local.busy ? '<button class="button outline" type="button" data-action="coverage-local-more">Ещё материалы</button>' : ''}` : '';
}

function resetCoverageLocal(active) {
  if (active.page !== 'coverage') return;
  active.local?.controller?.abort();
  active.local = { profileId: offline.profileId, links: [], hasMore: false, error: '', busy: false };
  renderCoverageLocal(active);
}

async function loadCoverageLocal(active, { append = false, focus = false } = {}) {
  const { local } = active;
  if (!navigator.onLine || !local || local.busy || typeof local.profileId !== 'string') return;
  const controller = new AbortController();
  const offset = append ? local.links.length : 0;
  const { profileId } = local;
  const { level } = active;
  const current = () => coverageView === active && active.local === local && active.level === level &&
    offline.profileId === profileId && navigator.onLine && !controller.signal.aborted;
  Object.assign(local, { controller, error: '', busy: true });
  renderCoverageLocal(active);
  let firstNewLink;
  try {
    const confirmedProfile = await loadAppSession();
    if (!current() || confirmedProfile !== profileId) return;
    const params = new URLSearchParams({ level, offset, limit: 30 });
    const result = await request('coverage/local?' + params, {
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]), cache: 'no-store',
    });
    if (!current()) return;
    if (result?.profileId !== profileId) throw new Error('Локальный профиль изменился. Обновите материалы.');
    if (!Array.isArray(result.links) || result.links.some(link => link.source?.rights !== 'local' || !libraryPosition(link.anchor?.position))) {
      throw new Error('Сервер вернул некорректный список локальных материалов.');
    }
    local.links = append ? [...local.links, ...result.links] : result.links;
    local.hasMore = result.hasMore;
    firstNewLink = result.links[0]?.id;
  } catch (error) {
    if (!current()) return;
    Object.assign(local, { links: [], hasMore: false, error: error instanceof TypeError || error instanceof DOMException ?
      'Не удалось сверить локальные материалы. Попробуйте ещё раз.' : error.message });
  } finally {
    if (current()) {
      local.busy = false;
      renderCoverageLocal(active);
      if (focus && document.activeElement === document.body) {
        const material = firstNewLink && main.querySelector(`[data-coverage-local="${CSS.escape(firstNewLink)}"] a`);
        (material || main.querySelector('#coverage-local-controls button, #coverage-results h2'))?.focus();
      }
    }
  }
}

function skillProgressPanel() {
  const level = skillProgressView.level;
  return `<section class="progress-list skill-progress" aria-labelledby="skill-progress-heading">
    <h2 id="skill-progress-heading">Навыки и покрытие курса</h2>
    <p class="meta">Здесь учитываются ответы на задания NihongoAI и темы, для которых задания уже готовы.</p>
    <div class="section-top">
      <label for="skill-progress-level">Уровень программы</label>
      <select id="skill-progress-level">${coverageLevels.map(id =>
        `<option value="${id}"${level === id ? ' selected' : ''}>${id}</option>`).join('')}</select>
    </div>
    <div id="skill-progress-results" aria-live="polite"><p role="status">Загружаем результаты…</p></div>
    <div class="actions">
      <a class="text-link" id="skill-progress-map" href="${coverageHref(level)}">Карта программы</a>
      ${offline.profileId ? button('#/recovery', 'Оценка по навыкам', 'outline') : ''}
      ${offline.profileId ? button('#/phonetics', 'Практика произношения', 'outline') : ''}
    </div>
  </section>`;
}

function renderSkillProgress(active) {
  const target = main.querySelector('#skill-progress-results');
  if (!target || skillProgressView !== active || readRoute().page !== 'progress') return;
  main.querySelector('#skill-progress-map').href = coverageHref(active.level);
  if (active.error) {
    target.innerHTML = `<p class="form-error" role="alert">${escape(active.error)}</p>
      <button class="button outline" type="button" data-action="skill-progress-reload">Загрузить ещё раз</button>`;
    return;
  }
  const level = active.levels?.find(item => item.id === active.level);
  if (!level) {
    target.innerHTML = '<p role="status">Загружаем результаты…</p>';
    return;
  }
  target.innerHTML = `<ul class="coverage-topic-list">${level.skills.map(skill =>
    `<li class="coverage-topic skill-progress-row" data-progress-skill="${escape(skill.id)}">
      <h3>${escape(skill.title)}</h3>
      <p class="meta">Тем с заданиями: ${format(skill.coveredTopics)} из ${format(skill.topics)}</p>
      <p>${skill.available ? `Опробовано ${format(skill.attempted)} из ${format(skill.available)} заданий · Верных ${format(skill.correct)}
        ${skill.needsReview ? ` · К разбору ${format(skill.needsReview)}` : ''}
        ${skill.assisted ? ` · С помощью ${format(skill.assisted)}` : ''}` : 'Проверяемые задания ещё готовятся.'}</p>
    </li>`).join('')}</ul>`;
}

async function loadSkillProgress(active) {
  if (active.busy || skillProgressView !== active) return;
  active.busy = true;
  active.error = '';
  renderSkillProgress(active);
  try {
    const data = await request('skill-progress', { signal: AbortSignal.any([active.controller.signal, AbortSignal.timeout(8000)]) });
    if (skillProgressView !== active || active.controller.signal.aborted) return;
    if (data?.profileId !== active.profileId || !Array.isArray(data.levels) ||
        !data.levels.every(level => coverageLevels.includes(level.id) && Array.isArray(level.skills))) {
      throw new Error('Сервер вернул недоступные результаты.');
    }
    active.levels = data.levels;
  } catch (error) {
    if (!active.controller.signal.aborted) active.error = error.status ? error.message : 'Не удалось загрузить результаты по навыкам.';
  } finally {
    active.busy = false;
    renderSkillProgress(active);
  }
}

function studyActivityPanel() {
  return `<section class="progress-list study-activity" id="study-activity" aria-labelledby="study-activity-heading">
    <h2 id="study-activity-heading">Учебная активность</h2>
    <div class="study-activity-period" role="group" aria-label="Период учебной активности">
      <button class="button primary" type="button" data-action="study-activity-period" data-days="7"
        aria-controls="study-activity-results" aria-pressed="true">7 дней</button>
      <button class="button outline" type="button" data-action="study-activity-period" data-days="30"
        aria-controls="study-activity-results" aria-pressed="false">30 дней</button>
    </div>
    <div id="study-activity-results" aria-live="polite"></div>
  </section>`;
}

const delayedCheckLabels = [
  ['independent', 'Самостоятельно'], ['assisted', 'С помощью'],
  ['review', 'На разборе'], ['incorrect', 'Нужна ещё попытка'],
];
const activityPaceLabels = new Map([
  ['lesson', 'Обычные уроки'], ['diagnostic', 'Стартовая диагностика'], ['review', 'Повторение ошибок'],
  ['guided', 'Пошаговые уроки'], ['delayed', 'Отложенные проверки'],
  ['topicDelayed', 'Отложенные проверки по темам'],
  ['skillPractice', 'Текстовая практика по навыкам'], ['recoveryCheck', 'Самостоятельная текстовая проверка навыков'],
  ['listeningCheck', 'Проверка аудирования · только ответы'], ['listeningPractice', 'Практика аудирования · только ответы'],
  ['listeningCheckTotal', 'Проверка аудирования · прослушивание и ответ'],
  ['listeningPracticeTotal', 'Практика аудирования · прослушивание и ответ'],
  ['speakingCheck', 'Устная проверка · длительность реплик'],
  ['speakingPractice', 'Практика речи · длительность реплик'],
  ['cards', 'Карточки по расписанию'],
]);

function validActivityPace(pace) {
  const isCount = value => Number.isSafeInteger(value) && value >= 0;
  if (!isCount(pace?.minimumSamples) || !isCount(pace.minimumDays) || !pace.minimumSamples || !pace.minimumDays) return false;
  return [7, 30].every(period => {
    const rows = pace.periods?.[period];
    if (!Array.isArray(rows) || new Set(rows.map(row => row?.kind)).size !== rows.length) return false;
    return rows.every(row => {
      if (!activityPaceLabels.has(row?.kind) || !isCount(row.samples) || !isCount(row.days) ||
          row.days > row.samples || row.days > period) return false;
      if (row.estimate === null) return true;
      const { lowerMs, medianMs, upperMs } = row.estimate ?? {};
      return row.samples >= pace.minimumSamples && row.days >= pace.minimumDays &&
        [lowerMs, medianMs, upperMs].every(ms => Number.isFinite(ms) && ms > 0) &&
        lowerMs <= medianMs && medianMs <= upperMs;
    });
  });
}

function validStudyActivity(data, active) {
  if (data?.formatVersion !== 1 || typeof data.profileId !== 'string' || !data.profileId ||
      typeof active.profileId === 'string' && data.profileId !== active.profileId ||
      data.timeZone !== active.timeZone || !['local', 'classic'].includes(data.scope) ||
      !Array.isArray(data.days) || data.days.length !== 30 ||
      data.pace !== undefined && !validActivityPace(data.pace)) return false;
  let priorDate;
  return data.days.every(day => {
    if (typeof day?.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(day.date)) return false;
    const time = Date.parse(day.date + 'T00:00:00Z');
    if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== day.date ||
        priorDate !== undefined && time - priorDate !== 86400000) return false;
    priorDate = time;
    const { answerTime, listeningTime, speakingTime, cardTime, delayedChecks } = day;
    const counts = [day.practice, day.diagnostic, day.cards];
    if (answerTime !== undefined) counts.push(answerTime?.attempts, answerTime?.activeMs);
    if (listeningTime !== undefined) counts.push(listeningTime?.attempts, listeningTime?.activeMs);
    if (speakingTime !== undefined) counts.push(speakingTime?.attempts, speakingTime?.speechMs);
    if (listeningTime?.playedAttempts !== undefined || listeningTime?.playbackMs !== undefined) {
      counts.push(listeningTime.playedAttempts, listeningTime.playbackMs);
      if (listeningTime.playedAttempts > listeningTime.attempts) return false;
    }
    if (cardTime !== undefined) counts.push(cardTime?.reviews, cardTime?.activeMs);
    if (delayedChecks !== undefined) {
      counts.push(...delayedCheckLabels.map(([key]) => delayedChecks?.[key]), delayedChecks?.measured, delayedChecks?.activeMs);
    }
    return counts.every(count => Number.isSafeInteger(count) && count >= 0);
  });
}

function formatStudyDuration(milliseconds) {
  const totalSeconds = Math.floor(milliseconds / 1000);
  if (!totalSeconds) return 'меньше 1 с';
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const seconds = totalSeconds % 60;
  return [[hours, 'ч'], [minutes, 'мин'], [seconds, 'с']]
    .filter(([value]) => value > 0).map(([value, unit]) => format(value) + '\u00a0' + unit).join(' ');
}

function studyActivityPaceContent(pace, period, open) {
  if (!pace) return '';
  const rows = new Map(pace.periods[period].map(row => [row.kind, row]));
  return `<details class="study-activity-details" data-study-activity-pace${open ? ' open' : ''}>
    <summary>Темп по видам работы</summary>
    <p class="meta">Берётся первый измеренный ответ или оценка для каждого задания и его версии за выбранный период. Для оценки темпа нужны замеры по разным заданиям и дням. Минимум — ${format(pace.minimumSamples)} заданий и ${format(pace.minimumDays)} учебных дня.</p>
    <p class="meta">Медиана показывает типичное время одного действия. Центральная половина замеров (P25–P75) показывает разброс. Срок подготовки к JLPT требует отдельной оценки.</p>
    <ul class="study-activity-days">${[...activityPaceLabels].map(([kind, label]) => {
      const row = rows.get(kind);
      if (!row) return '';
      const estimate = row.estimate;
      return `<li data-study-activity-pace-kind="${kind}">
        <strong>${label}</strong>
        <span class="meta">Заданий с замером: ${format(row.samples)} · Дней: ${format(row.days)}</span>
        ${estimate ? `<span>Медиана — <strong>${formatStudyDuration(estimate.medianMs)}</strong> · Центральная половина замеров — ${formatStudyDuration(estimate.lowerMs)} – ${formatStudyDuration(estimate.upperMs)}</span>`
          : '<span>Пока мало замеров для оценки темпа.</span>'}
      </li>`;
    }).join('')}</ul>
  </details>`;
}

function studyActivityContent(active, detailsOpen, paceOpen) {
  const { scope } = active.data;
  const days = active.data.days.slice(-active.period);
  const local = scope === 'local';
  const categories = [['practice', 'Практика'], ['diagnostic', 'Диагностика']];
  if (local) categories.push(['cards', 'Карточки']);
  const activeDays = days.filter(day => day.answerTime?.attempts > 0 || day.listeningTime?.attempts > 0 || day.speakingTime?.attempts > 0 ||
    categories.some(([key]) => day[key] > 0)).length;
  const answerTime = days.reduce((total, { answerTime }) => {
    if (answerTime?.attempts) {
      total.attempts += answerTime.attempts;
      total.activeMs += answerTime.activeMs;
    }
    return total;
  }, { attempts: 0, activeMs: 0 });
  const listeningTime = days.reduce((total, { listeningTime }) => {
    if (listeningTime?.attempts) {
      total.attempts += listeningTime.attempts;
      total.activeMs += listeningTime.activeMs;
      total.playedAttempts += listeningTime.playedAttempts ?? 0;
      total.playbackMs += listeningTime.playbackMs ?? 0;
    }
    return total;
  }, { attempts: 0, activeMs: 0, playedAttempts: 0, playbackMs: 0 });
  const speakingTime = days.reduce((total, { speakingTime }) => {
    if (speakingTime?.attempts) {
      total.attempts += speakingTime.attempts;
      total.speechMs += speakingTime.speechMs;
    }
    return total;
  }, { attempts: 0, speechMs: 0 });
  const cardTime = days.reduce((total, { cardTime }) => {
    if (cardTime?.reviews) {
      total.reviews += cardTime.reviews;
      total.activeMs += cardTime.activeMs;
    }
    return total;
  }, { reviews: 0, activeMs: 0 });
  const delayedChecks = { independent: 0, assisted: 0, review: 0, incorrect: 0, measured: 0, activeMs: 0 };
  for (const day of days) {
    if (!day.delayedChecks) continue;
    for (const field of Object.keys(delayedChecks)) delayedChecks[field] += day.delayedChecks[field];
  }
  const delayedCount = delayedCheckLabels.reduce((total, [key]) => total + delayedChecks[key], 0);
  return `<p class="study-activity-count" data-study-activity-count tabindex="-1">
      Дней занятий: <strong>${format(activeDays)} из ${format(active.period)}</strong>
    </p>
    ${activeDays ? '' : '<p class="meta">В этом периоде пока нет сохранённых действий.</p>'}
    ${answerTime.attempts ? `<p data-study-activity-answer-time>
      Время на ответы: <strong>${formatStudyDuration(answerTime.activeMs)}</strong> · Замеров: ${format(answerTime.attempts)}
    </p>` : ''}
    ${listeningTime.attempts ? `<p data-study-activity-listening-time>
      Активное время ответа после прослушивания: <strong>${formatStudyDuration(listeningTime.activeMs)}</strong> · Замеров: ${format(listeningTime.attempts)}
    </p>` : ''}
    ${listeningTime.playedAttempts ? `<p data-study-activity-listening-playback>
      Время воспроизведения: <strong>${formatStudyDuration(listeningTime.playbackMs)}</strong> · Совместных замеров воспроизведения и ответа: ${format(listeningTime.playedAttempts)}
    </p>` : ''}
    ${speakingTime.attempts ? `<p data-study-activity-speaking-time>
      Длительность реплик: <strong>${formatStudyDuration(speakingTime.speechMs)}</strong> · Замеров: ${format(speakingTime.attempts)}
    </p>` : ''}
    ${cardTime.reviews ? `<p data-study-activity-card-time>
      Время на карточки: <strong>${formatStudyDuration(cardTime.activeMs)}</strong> · Замеров: ${format(cardTime.reviews)}
    </p>` : ''}
    ${delayedCount ? `<div data-study-activity-delayed-checks>
      <p>Отложенные проверки: <strong>${format(delayedCount)}</strong></p>
      <p>${delayedCheckLabels.map(([key, label]) => `${label} — ${format(delayedChecks[key])}`).join(' · ')}</p>
      ${delayedChecks.measured ? `<p>Время последних ответов: <strong>${formatStudyDuration(delayedChecks.activeMs)}</strong> · Замеров: ${format(delayedChecks.measured)}</p>` : ''}
    </div>` : ''}
    ${studyActivityPaceContent(active.data.pace, active.period, paceOpen)}
    <details class="study-activity-details" data-study-activity-by-day${detailsOpen ? ' open' : ''}>
      <summary>Подробности по дням</summary>
      <p class="meta">День считается учебным, если в нём сохранено хотя бы одно действие из списка. Даты показаны
        в часовом поясе ${escape(active.data.timeZone)}. Выбранные минуты и паузы не учитываются.</p>
      <p class="meta">${local
        ? 'Практика включает ответы в обычных уроках, повторении, основах, пошаговых уроках, отложенных проверках и практике по навыкам. Диагностика включает ответы стартовой проверки и завершённые проверки навыков. Для карточек учитываются сохранённые оценки повторений. Отменённые оценки исключаются.'
        : 'В этом профиле учитываются ответы в обычных уроках и стартовой диагностике.'}</p>
      ${answerTime.attempts ? `<p class="meta">Время ответов измеряется в обычных уроках, повторении ошибок и стартовой диагностике${local ?
        ', а также в пошаговых уроках, отложенных проверках, текстовой практике и самостоятельной текстовой проверке навыков' : ''}.</p>` : ''}
      ${speakingTime.attempts ? '<p class="meta">Длительность реплик включает паузы внутри записанной речи. Подготовка и ожидание распознавания остаются за пределами замера.</p>' : ''}
      ${delayedCount ? '<p class="meta">Для каждой отложенной проверки показан последний сохранённый результат за выбранный период. Время берётся из этой же попытки.</p>' : ''}
      ${cardTime.reviews ? '<p class="meta">Время карточек измеряется при повторении по расписанию с подключением к серверу. Отмена оценки исключает её замер из сводки.</p>' : ''}
      ${answerTime.attempts || listeningTime.attempts || cardTime.reviews ? '<p class="meta">Отсчёт приостанавливается в скрытом или неактивном окне, после минуты без учебных действий и на время ожидания сети.</p>' : ''}
      <ul class="study-activity-days">${days.slice().reverse().map(day =>
        `<li data-study-activity-date="${day.date}">
          <time datetime="${day.date}">${escape(activityDate.format(new Date(day.date + 'T00:00:00Z')))}</time>
          <dl>${categories.map(([key, title]) =>
            `<div><dt>${title}</dt><dd>${format(day[key])}</dd></div>`).join('')}</dl>
          ${day.answerTime?.attempts ? `<span class="meta">Время на ответы — ${formatStudyDuration(day.answerTime.activeMs)}</span>` : ''}
          ${day.listeningTime?.attempts ? `<span class="meta">Активное время ответа после прослушивания — ${formatStudyDuration(day.listeningTime.activeMs)}</span>` : ''}
          ${day.listeningTime?.playedAttempts ? `<span class="meta">Время воспроизведения — ${formatStudyDuration(day.listeningTime.playbackMs)}</span>` : ''}
          ${day.speakingTime?.attempts ? `<span class="meta">Длительность реплик — ${formatStudyDuration(day.speakingTime.speechMs)}</span>` : ''}
        </li>`).join('')}</ul>
    </details>`;
}

function renderStudyActivity(active) {
  const target = main.querySelector('#study-activity-results');
  if (!target || studyActivityView !== active || offline.profileId !== active.profileId ||
      active.controller.signal.aborted || readRoute().page !== 'progress') return;
  const previousFocus = document.activeElement;
  const hadFocus = target.contains(previousFocus);
  const details = target.querySelector('[data-study-activity-by-day]');
  const pace = target.querySelector('[data-study-activity-pace]');
  const focusSummary = previousFocus === pace?.firstElementChild ? '[data-study-activity-pace] > summary' :
    previousFocus === details?.firstElementChild ? '[data-study-activity-by-day] > summary' : null;
  target.innerHTML = active.error
    ? `<p class="form-error" role="alert">${escape(active.error)}</p>
       <button class="button outline" type="button" data-action="study-activity-reload">Загрузить ещё раз</button>`
    : active.data ? studyActivityContent(active, details?.open, pace?.open)
      : '<p role="status" tabindex="-1">Загружаем учебную активность…</p>';
  if (hadFocus) {
    const summary = focusSummary ? target.querySelector(focusSummary) : null;
    (summary ?? target.querySelector('[data-action="study-activity-reload"], [data-study-activity-count], [role="status"]'))?.focus();
  }
}

async function loadStudyActivity(active) {
  if (active.busy || studyActivityView !== active) return;
  active.busy = true;
  active.error = '';
  renderStudyActivity(active);
  try {
    const params = new URLSearchParams({ timeZone: active.timeZone });
    const data = await request('study-activity?' + params, {
      signal: AbortSignal.any([active.controller.signal, AbortSignal.timeout(8000)]),
    });
    if (studyActivityView !== active || active.controller.signal.aborted || offline.profileId !== active.profileId) return;
    if (!validStudyActivity(data, active)) throw new Error('Сервер вернул неполные данные активности.');
    active.data = data;
  } catch (error) {
    if (!active.controller.signal.aborted) {
      active.error = error.status ? error.message : 'Не удалось загрузить учебную активность.';
    }
  } finally {
    active.busy = false;
    renderStudyActivity(active);
  }
}

function progressPage() {
  const diagnostics = Object.keys(state.diagnostics).length;
  const accuracy = state.attempts ? Math.round(state.correct / state.attempts * 100) + '%' : '—';
  const { attemptKinds } = state;
  const guidedAnswers = Object.values(state.guide ?? {}).flatMap(({ mainAnswers, delayedAnswers }) =>
    [mainAnswers, delayedAnswers].filter(Boolean));
  const guidedTotal = guidedAnswers.reduce((total, outcomes) =>
    total + Object.values(outcomes).reduce((sum, count) => sum + count, 0), 0);
  return `${heading('Стартовый маршрут · N5', 'Учебный прогресс',
    'Здесь сохраняются пройденные уроки и результаты заданий.')}
    <div class="stats">
      <div class="stat"><strong>${state.completed.length} / ${course.lessons.length}</strong><span>Уроков пройдено</span></div>
      <div class="stat"><strong>${format(state.attempts + guidedTotal)}</strong><span>Ответов в уроках, повторении и отложенных проверках пошаговых уроков</span></div>
      <div class="stat"><strong>${format(attemptKinds?.diagnostic ?? diagnostics)}</strong><span>Ответов во входной диагностике</span></div>
    </div>
    <section class="learning-entry-progress" id="learning-entry-progress"${learningEntryView?.saved ? '' : ' hidden'}>
      ${learningEntryProfileContent()}
    </section>
    ${studyActivityPanel()}
    ${skillProgressPanel()}
    ${draftCourseVersion ? `<details class="progress-list narrow" id="answer-history">
      <summary>Недавние варианты ответов</summary><div data-answer-history role="status"></div>
    </details>` : ''}
    <section class="progress-list" aria-labelledby="practice-outcomes"><h2 id="practice-outcomes">Обычные упражнения</h2>
      ${attemptKinds ? `<p>В уроках — ${format(attemptKinds.lesson)}. При повторении — ${format(attemptKinds.review)}.</p>`
        : `<p>В уроках и повторении — ${format(state.attempts)}.</p>`}
      <p>Доля верных ответов в обычных упражнениях — ${accuracy}.</p>
    </section>
    <section class="progress-list" aria-labelledby="your-lessons"><h2 id="your-lessons">Результаты по урокам</h2>
      ${course.lessons.map(lesson => {
        const guided = state.guide?.[lesson.id];
        if (guided?.step && guided.step !== 'intro') {
          const reinforcement = lessonRouteStatus(guided, 'main');
          const delayed = lessonRouteStatus(guided, 'delayed');
          const answers = guided.mainAnswers;
          return `<div class="progress-row progress-row-guided">
            <a class="text-link" href="${lessonLink(lesson)}">${escape(lesson.title)}</a>
            <span>${guided.completedAt ? 'Урок пройден' : 'Урок в процессе'}</span>
            ${answers ? `<p>Ответы в пошаговом уроке. Верно в промежуточных заданиях — ${format(answers.correct)}.
              Самостоятельных закреплений — ${format(answers.independent)}. С помощью — ${format(answers.assisted)}.
              С ошибкой — ${format(answers.incorrect)}. На сверке — ${format(answers.review)}.</p>` : ''}
            ${guided.mistakes?.length ? button('#/review?guided=' + lesson.id, 'Разобрать ошибки урока', 'outline') : ''}
            ${reinforcement || delayed ? `<div>
              ${reinforcement ? `<div>Закрепление — <span>${escape(reinforcement)}</span></div>` : ''}
              ${delayed ? `<div>Через три дня или позже — <span>${escape(delayed)}</span></div>` : ''}
            </div>` : ''}
          </div>`;
        }
        const solved = lesson.exercises.filter(question => state.solved.includes(question.id)).length;
        return `<div class="progress-row">
          <a class="text-link" href="${lessonLink(lesson)}">${escape(lesson.title)}</a>
          <progress aria-label="${escape(lesson.title)}" value="${solved}" max="${lesson.exercises.length}"></progress>
          <span>${solved} из ${lesson.exercises.length}</span>
        </div>`;
      }).join('')}
    </section>
    <div class="progress-summary">
      <p>Диагностика <strong>${diagnostics} из ${course.diagnostic.length}</strong></p>
      <p>В очереди повторения обычных упражнений <strong>${state.pending.length}</strong></p>
      ${button('#/review', 'Открыть повторение', 'outline')}
      ${button('/api/progress/export', 'Скачать историю', 'outline')}
    </div>`;
}

function recoveryPage() {
  return `<a class="text-link back" href="#/progress">Учебный прогресс</a>
    ${route.skillId === 'listening' ? senseiBack() : ''}
    <header class="page-heading"><h1 tabindex="-1">${route.purpose === 'n4-entry' ? 'Проверка основы N5' : 'Оценка по навыкам'}</h1></header>
    <div id="recovery-workspace"><p role="status">Загружаем диагностику…</p></div>`;
}

function recoveryPracticePage() {
  if (route.fromCourse) return `${route.sessionBudget ? '' : '<a class="text-link back" href="#/today">К дневному плану</a>'}
    <header class="page-heading"><h1 tabindex="-1">Практика по теме</h1></header>
    <div id="recovery-practice-workspace"><p role="status">Загружаем учебный блок…</p></div>`;
  return `<a class="text-link back" href="#/recovery">Оценка по навыкам</a>
    <header class="page-heading"><h1 tabindex="-1">Восстановление навыка</h1></header>
    <div id="recovery-practice-workspace"><p role="status">Загружаем учебный блок…</p></div>`;
}

function particlePracticePage() {
  return `<header class="page-heading"><h1 tabindex="-1">Практика に и で</h1></header>
    <section id="particle-practice" class="lesson-route-panel" aria-label="Практика частиц"></section>`;
}

function preparationPage() {
  const title = lessonTopics.get(route.topicId)?.title;
  if (route.awaitingSession || !title) return `<a class="text-link back" href="#/today">К дневному плану</a>
    <header class="page-heading"><h1 tabindex="-1">Подготовка</h1></header>
    <p>${route.awaitingSession ? 'Не удалось подключиться к серверу. Обновите страницу, чтобы продолжить подготовку.'
      : 'Эта тема недоступна в открытой вкладке. Обновите страницу, чтобы загрузить актуальный список тем.'}</p>
    <div class="actions"><button type="button" class="button primary" data-action="preparation-reload">Обновить страницу</button></div>
    <p class="meta" id="preparation-reload-status" role="status"></p>`;
  const budget = route.origin && readSenseiBudget(new URLSearchParams(route.origin.split('?')[1]), 'session');
  const sensei = offline.profileId && budget && budget.duration !== null && budget.remaining !== null;
  const back = sensei ? senseiSessionHref(senseiBalance(offline.profileId, budget)) : '#/today';
  return `<a class="text-link back" href="${escape(back)}">${sensei ? 'К занятию Sensei' : 'К дневному плану'}</a>
    <header class="page-heading"><p class="eyebrow">Слова и кандзи</p><h1 tabindex="-1">${escape(title)}</h1></header>
    <section id="lesson-preparation" aria-label="Слова и кандзи"><p role="status">Загружаем занятие…</p></section>`;
}

function preparationLinks(items, hiddenTopics = [], budget) {
  if (!Array.isArray(items)) return '';
  return items.filter(item => lessonTopics.has(item.topicId) && !hiddenTopics.includes(item.topicId))
    .map(({ topicId, phase, position, total, origin }) => {
      const topic = lessonTopics.get(topicId);
      const target = preparationOrigin(origin, block => topic.blocks.includes(block), budget, deepLessonHref(topicId)?.slice(2));
      const href = '#/lesson-preparation/' + encodeURIComponent(topicId) + (target ? '?' + new URLSearchParams({ origin: target }) : '');
      return `<a class="button outline" href="${escape(href)}">Продолжить · ${escape(topic.title)} ·
        ${phase === 'kanji' ? 'Кандзи' : 'Слова'} · ${escape(position)} из ${escape(total)}</a>`;
    }).join('');
}

function wishesPage(title) {
  return `${route.sessionBudget || route.courseHref ? '' : '<a class="text-link back" href="#/recovery">К восстановлению</a>'}
    <header class="page-heading"><h1 tabindex="-1">${escape(title)}</h1></header>
    <section id="wishes" class="lesson-route-panel" aria-label="Практика по теме"><p role="status">Загружаем занятие…</p></section>`;
}

function phoneticsPage() {
  const back = route.from ? conversationReviewLinks[route.from] : '#/progress';
  return `<a class="text-link back" href="${back}">${route.from ? 'К разбору разговора' : 'Учебный прогресс'}</a>
    ${senseiBack()}
    <header class="page-heading"><h1 tabindex="-1">Практика произношения</h1></header>
    <div id="phonetics-workspace"><p role="status">Загружаем образцы…</p></div>`;
}

function senseiBack() {
  return offline.profileId ? '<a class="text-link back sensei-workspace-back" href="#/sensei">К Sensei</a>' : '';
}

function senseiPage() {
  return `<header class="page-heading"><h1 tabindex="-1">Sensei</h1></header>
    <div id="sensei-workspace" class="sensei-workspace"><p role="status">Загружаем учебный профиль…</p></div>
    <section id="tutor-hybrid" class="sensei-workspace-panel tutor-hybrid" aria-labelledby="tutor-hybrid-title"></section>`;
}

function senseiRepairPage() {
  return `${senseiBack()}<header class="page-heading"><h1 tabindex="-1">Разбор ошибок с Sensei</h1></header>
    <div id="sensei-repair" class="sensei-workspace"><p role="status">Загружаем ошибки…</p></div>`;
}

function senseiSessionPage() {
  return `${senseiBack()}<header class="page-heading"><h1 tabindex="-1">Занятие Sensei</h1></header>
    <div id="sensei-session" class="sensei-workspace"><p role="status">Собираем занятие…</p></div>`;
}

function senseiSessionBack(budget) {
  return budget ? `<a class="text-link back sensei-workspace-back" href="${escape(senseiSessionHref(senseiBalance(offline.profileId, budget)))}"
    data-sensei-session-back>К занятию Sensei</a>` : '';
}

function recordSessionAnswer(budget, profileId, exerciseId, confirmedRemaining, recoveryConfirmation) {
  if (!budget || offline.profileId !== profileId) return;
  if (recoveryConfirmation) {
    if (recoveryConfirmation.run !== budget.run) return;
    const confirmed = senseiBalance(profileId, budget, recoveryConfirmation.spent);
    Object.assign(budget, confirmed);
    if (confirmed.cap === undefined) delete budget.cap;
    if (route.sessionBudget === budget) history.replaceState(history.state, '', withSenseiBudget(location.hash, budget));
  } else recordSenseiWork(profileId, budget, exerciseId, confirmedRemaining);
  const back = main.querySelector('[data-sensei-session-back]');
  if (route.sessionBudget === budget && back) back.href = senseiSessionHref(senseiBalance(profileId, budget));
}

function pronunciationHref(pronunciation, from) {
  if (!validPhoneticsId(pronunciation?.exerciseId) || !validPhoneticsId(pronunciation.wordId) ||
      !Object.hasOwn(conversationReviewLinks, from)) return '';
  return '#/phonetics/' + pronunciation.exerciseId + '?' + new URLSearchParams({ sample: pronunciation.wordId, from });
}

function readRoute() {
  const [path, query] = location.hash.split('?');
  const [, page, id, documentId, savedLessonId, ...remaining] = path.split('/');
  const params = new URLSearchParams(query);
  const rawLimit = params.get('limit');
  const amount = Number(rawLimit);
  const limit = /^[1-9]\d*$/u.test(rawLimit ?? '') && Number.isSafeInteger(amount) ? amount : null;
  if (page === 'library' && id === 'offline') return { page: 'library-offline', sourceId: documentId || '' };
  if (page === 'library' && id === 'personal-lessons' && documentId === 'offline') {
    return { page: 'personal-lessons-offline', id: savedLessonId,
      invalid: remaining.length > 0 || (savedLessonId !== undefined && !personalLessonId(savedLessonId)) };
  }
  if (!course && page === 'lesson-preparation' && /^[a-z][a-z0-9-]*$/u.test(id ?? '') && documentId === undefined) {
    return { page, topicId: id, awaitingSession: true };
  }
  if (page === 'offline' || !course) return { page: 'offline' };
  if (page === 'sensei' && id === 'review') {
    const exerciseId = params.get('exercise');
    return { page: 'sensei-repair', exerciseId: repairExerciseIds.has(exerciseId) ? exerciseId : null };
  }
  if (page === 'sensei' && id === 'session') return { page: 'sensei-session', budget: readSenseiBudget(params) };
  if (page === 'foundations') return { page, unitId: id || '', limit: id ? null : limit };
  if (page === 'recovery') {
    const skillId = /^[a-z]+$/u.test(id ?? '') ? id : '';
    const preferredLevel = params.get('level');
    const preferredTopic = /^[a-z][a-z0-9-]*$/u.test(params.get('topic') ?? '') ? params.get('topic') : null;
    const purpose = params.get('purpose');
    const delayed = purpose === 'voice-delayed' && documentId === undefined &&
      voiceDelayedHref({ skillId, level: preferredLevel, topicId: preferredTopic });
    return { page, skillId, preferredLevel, preferredTopic, purpose: delayed || purpose === 'n4-entry' ? purpose : null };
  }
  if (page === 'lesson-preparation') {
    const topic = lessonTopics.get(id);
    const origin = preparationOrigin(params.get('origin'), block => topic?.blocks.includes(block), undefined, deepLessonHref(id)?.slice(2));
    const continueHref = origin ?? deepLessonHref(id) ?? (topic ? '#/recovery-practice/' + encodeURIComponent(topic.grammar) : '#/today');
    const [target, originQuery] = origin?.split('?') ?? [];
    const courseGrammar = topic && target === '#/recovery-practice/' + topic.grammar &&
      new URLSearchParams(originQuery).get('from') === 'course';
    return { page, topicId: id, continueHref, origin, continueLabel: courseGrammar ? 'Перейти к грамматике' : undefined };
  }
  if (page === 'recovery-practice') return { page, blockId: /^[a-z][a-z0-9-]+$/u.test(id ?? '') ? id : '',
    fromCourse: params.get('from') === 'course', showExample: params.get('view') === 'example',
    purpose: params.get('purpose') === 'n4-entry' ? 'n4-entry' : null };
  if (page === 'phonetics') {
    const sample = params.get('sample');
    const from = params.get('from');
    const requested = id !== undefined || params.has('sample');
    return { page, from: requested && Object.hasOwn(conversationReviewLinks, from) ? from : null,
      selection: requested ? {
        exerciseId: documentId === undefined && validPhoneticsId(id) ? id : null,
        wordId: validPhoneticsId(sample) ? sample : null,
      } : null };
  }
  if (page === 'transfers') return { page, unitId: id || '', limit };
  if (page === 'cards' && id === 'candidates') return { page: 'candidates' };
  if (page === 'coverage' || (page === 'library' && id === 'course-materials')) {
    return readCoverageRoute(params, page === 'library');
  }
  if (page === 'library' && id === 'notes') return { page: 'library-notes', noteId: params.get('id') };
  if (page === 'library' && id === 'search') {
    const kind = params.get('kind');
    return { page: 'library-search', kind: Object.hasOwn(librarySearchKinds, kind) ? kind : 'all',
      q: (params.get('q') ?? '').trim().slice(0, 200).toWellFormed() };
  }
  if (page === 'library' && id === 'written-reviews') return { page: 'library-written-reviews' };
  if (page === 'library' && id === 'reading-history') {
    const status = params.get('status');
    const stage = params.get('stage');
    const sourceId = params.get('sourceId');
    return { page: 'library-reading-history', status: Object.hasOwn(readingHistoryStatuses, status) ? status : '',
      stage: Object.hasOwn(readingHistoryStages, stage) ? stage : '',
      sourceId: /^source-[a-f0-9]{64}$/u.test(sourceId ?? '') ? sourceId : '' };
  }
  if (page === 'library' && id === 'grammar') {
    const level = params.get('level');
    return { page: 'library-grammar', q: (params.get('q') ?? '').trim().slice(0, 200).toWellFormed(),
      level: coverageLevels.includes(level) ? level : '' };
  }
  if (page === 'library' && id === 'personal-lessons') {
    const revision = libraryIndex(params.get('revision'), 1);
    return { page: 'personal-lessons', id: documentId, revision,
      invalid: documentId !== undefined && !personalLessonId(documentId) ||
        params.has('revision') && (!documentId || revision === undefined) };
  }
  if (page === 'library') {
    const edition = libraryIndex(params.get('edition'), 1);
    const exerciseId = params.get('exercise');
    const anchorSha256 = params.get('anchorSha256');
    const grammar = params.get('grammar');
    return { page, sourceId: id || '', q: id ? params.get('q') ?? '' : '',
      offset: id ? libraryIndex(params.get('offset')) ?? 0 : 0, exact: Boolean(id && params.has('offset')),
      paragraph: id ? libraryIndex(params.get('paragraph'), 1) : undefined,
      ...(id && params.has('anchorSha256') ? {
        anchorSha256, anchorPosition: params.get('anchorPosition') ?? '', reviewRevision: params.get('reviewRevision') ?? '',
      } : {}),
      ...(id && edition ? { edition, editionSha256: params.get('editionSha256') } : {}),
      ...(id && anchorSha256 && grammar?.length <= 120 && /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u.test(grammar) ? { grammar } : {}),
      ...(id && params.has('exerciseAfter') ? { exerciseAfter: params.get('exerciseAfter') } : {}),
      ...(id && params.has('exerciseAttempt') ? { exerciseAttempt: params.get('exerciseAttempt') } : {}),
      ...(/^exercise-[a-f0-9]{64}$/u.test(exerciseId ?? '') ? { exerciseId, exerciseVersion: params.get('exerciseVersion') } : {}),
    };
  }
  if (page === 'lesson') {
    const lesson = course.lessons.find(item => item.id === id);
    if (lesson) {
      const exercise = lesson.exercises.find(item => item.id === params.get('exercise'));
      const localConversation = !exercise && Boolean(offline.profileId);
      const cafe = localConversation && lesson.id === 'cafe-order';
      const conversationValue = params.get('conversation');
      const meeting = localConversation && lesson.id === 'meeting-plans';
      const conversation = meeting && ['meeting', 'check-meeting'].includes(conversationValue) ? conversationValue
        : cafe && ['free', 'check-cafe', '1'].includes(conversationValue)
          ? conversationValue === '1' ? 'standard' : conversationValue : null;
      const dialogue = cafe && !conversation && params.get('dialogue') === '1';
      const listening = params.get('listen');
      const guided = !exercise && !conversation && !dialogue && params.get('classic') !== '1' && guidedLessonIds.has(lesson.id)
        ? params.get('guided') === 'delayed' ? 'delayed' : 'main' : null;
      return { page, lesson, exercise, guided, dialogue, conversation, resume: params.get('resume') === '1',
        listeningMode: dialogue && ['colloquial', 'noise', 'dictation', 'comprehension', 'retell'].includes(listening) ? listening : undefined,
        openReview: Boolean(conversation) && params.get('review') === '1' };
    }
  }
  if (page === 'diagnostic') {
    const exerciseId = params.get('exercise');
    const exercise = course.diagnostic.find(item => item.id === exerciseId);
    return { page, exercise, limit: exercise ? null : limit };
  }
  if (page === 'review') {
    const guidedReview = course.lessons.find(item => item.id === params.get('guided') && guidedLessonIds.has(item.id));
    if (guidedReview) return { page, guidedReview };
    for (const kind of ['errors', 'cards', 'new']) {
      const value = params.get(kind);
      const limit = Number(value);
      if (/^[1-9]\d*$/u.test(value) && Number.isSafeInteger(limit)) {
        const collectionId = kind === 'cards' ? params.get('collection') : null;
        const dueOnly = kind === 'cards' && params.get('due') === '1';
        return { page, batch: { kind, limit, ...(collectionId ? { collectionId } : {}), ...(dueOnly ? { dueOnly } : {}) } };
      }
    }
  }
  const practiceTopic = practiceTopicByPage(page);
  if (practiceTopic && path === '#/' + page) {
    const topic = lessonTopics.get(practiceTopic.topicId);
    const origin = location.hash.length <= 550 ? params.get('origin') : null;
    const course = params.get('course');
    return { page, practiceTopic, courseFinal: ['final', 'final-text'].includes(course) ? course : undefined,
      courseHref: deepPracticeCourseOrigin(page, origin, block => topic?.blocks?.includes(block)) };
  }
  if (page === 'course' && course.units?.length) return { page };
  if (['progress', 'plan', 'today', 'review', 'cards', 'sensei', 'particle-practice'].includes(page)) return { page };
  return { page: 'home' };
}

function createRound(mode, lesson, restart = false) {
  const { batch, exercise, limit } = route;
  const alreadyCompleted = Boolean(exercise && mode === 'diagnostic' && Object.hasOwn(state.diagnostics, exercise.id));
  let items;
  if (exercise) {
    items = alreadyCompleted ? [] : [exercise];
  } else if (mode === 'diagnostic') {
    items = course.diagnostic.filter(question => !Object.hasOwn(state.diagnostics, question.id));
    if (limit) items = items.slice(0, limit);
  } else if (mode === 'review') {
    const pending = batch ? state.pending.slice(0, batch.limit) : state.pending;
    items = pending.map(id => questions.get(id));
  } else {
    const unattempted = lesson.exercises.filter(question => !state.attempted.includes(question.id));
    items = restart ? lesson.exercises : unattempted.length ? unattempted :
      lesson.exercises.filter(question => !state.solved.includes(question.id));
  }
  return { mode, lesson, batch, items, limit, attemptContext, attemptRevisions, targeted: Boolean(exercise), alreadyCompleted,
    index: 0, feedback: null, request: null, tutor: null };
}

function render(focus = true) {
  practiceDraft?.close();
  practiceDraft = null;
  homePlanRequest?.abort();
  closeLibraryExerciseVoice();
  closePersonalLessonPicker?.();
  closePersonalLessonPicker = null;
  closePersonalLessons?.();
  closePersonalLessons = null;
  answerTimer?.close();
  answerTimer = null;
  cardsView?.timer?.close();
  closeGlossary(false);
  closeLibraryQuestion(false);
  stopLibraryAudio();
  closeAnnotationEditor(false);
  knowledgeLibrary?.annotationRequest?.abort();
  knowledgeLibrary?.exercises?.controller?.abort();
  writtenReviewsView?.controller?.abort();
  readingHistoryView?.controller?.abort();
  libraryGrammarView?.controller?.abort();
  librarySearchView?.controller?.abort();
  annotationsView?.controller?.abort();
  coverageView?.controller.abort();
  coverageView?.local?.controller?.abort();
  skillProgressView?.controller.abort();
  studyActivityView?.controller.abort();
  planView?.workload?.controller.abort();
  foundationsView?.controller?.abort();
  foundationsView?.stopAudio?.();
  closeLessonRoute?.();
  closeLessonRoute = null;
  closeRecovery?.();
  closeRecovery = null;
  closeRecoveryPractice?.();
  closeRecoveryPractice = null;
  closeParticlePractice?.();
  closeParticlePractice = null;
  closePreparation?.();
  closePreparation = null;
  closeWishes?.();
  closeWishes = null;
  closeSenseiCafe?.();
  closeSenseiCafe = null;
  closeSenseiConversation?.();
  closeSenseiConversation = null;
  closeSenseiWorkspace?.();
  closeSenseiWorkspace = null;
  closeTutorHybrid?.();
  closeTutorHybrid = null;
  closeSenseiRepair?.();
  closeSenseiRepair = null;
  closeSenseiSession?.();
  closeSenseiSession = null;
  closePhonetics?.();
  closePhonetics = null;
  readingSelection = null;
  if (route.page === 'offline') offline.revealed = null;
  route = readRoute();
  const { page, lesson, batch, practiceTopic } = route;
  if (offline.profileId && (practiceTopic ||
      ['lesson', 'diagnostic', 'review', 'foundations', 'transfers', 'recovery', 'recovery-practice', 'particle-practice'].includes(page))) {
    const budget = readSenseiBudget(new URLSearchParams(location.hash.split('?')[1]), 'session');
    if (budget.duration !== null && budget.remaining !== null) route.sessionBudget = budget;
  }
  const { sessionBudget } = route;
  const sessionProfile = offline.profileId;
  const onAnswer = sessionBudget ? exerciseId => recordSessionAnswer(sessionBudget, sessionProfile, exerciseId) : undefined;
  const pages = { home, course: courseListPage, plan: planPage, today: todayPage, coverage: coveragePage, review: reviewPage, lesson: lessonPage, diagnostic: diagnosticPage,
    progress: progressPage, cards: cardLibraryPage, candidates: candidatePage, offline: offlinePage,
    library: knowledgeLibraryPage, 'library-notes': annotationsPage, 'library-offline': offlineReadingPage,
    'library-written-reviews': writtenReviewsPage,
    'library-reading-history': readingHistoryPage,
    'library-grammar': libraryGrammarPage,
    'library-search': librarySearchPage,
    'library-course-materials': coveragePage,
    'personal-lessons': personalLessonsPage, 'personal-lessons-offline': offlinePersonalLessonsPage,
    foundations: foundationsPage, transfers: foundationsPage, recovery: recoveryPage, 'recovery-practice': recoveryPracticePage,
    'particle-practice': particlePracticePage, 'lesson-preparation': preparationPage,
    phonetics: phoneticsPage, sensei: senseiPage, 'sensei-repair': senseiRepairPage, 'sensei-session': senseiSessionPage };
  const hasGuidedMistakes = Object.values(state?.guide ?? {}).some(guide => guide.mistakes?.length);
  const exercises = page === 'review' ? !route.guidedReview && (!batch || batch.kind === 'errors') &&
    (batch || !hasGuidedMistakes || state.pending.length) :
    page === 'diagnostic' || (page === 'lesson' && !route.guided && !route.dialogue && !route.conversation);
  round = exercises ? createRound(page, lesson) : null;
  cardsView = page === 'review' && !route.guidedReview && batch?.kind !== 'errors'
    ? { data: null, revealed: null, review: null, correction: null, undo: null, notice: '', error: '',
        busy: true, batch, cardIds: null, ratedInBatch: new Set(), sessionProfile } : null;
  cardLibrary = page === 'cards'
    ? { cards: [], filter: {}, collections: null, collectionId: '', hasMore: false,
        loaded: false, busy: false, screen: null, notice: '', error: '' } : null;
  const draft = cardLibrary && pendingCardDraft?.profileId === offline.profileId ? pendingCardDraft : null;
  const retainedCard = cardLibrary && !draft && retainedCardEditors.get(offline.profileId);
  if (retainedCard) retainedCardEditors.delete(offline.profileId);
  pendingCardDraft = null;
  knowledgeLibrary = page === 'library' ? { ...route, profileId: offline.profileId, items: [], error: '', busy: true } : null;
  offlineReading = page === 'library-offline' ? { ...route, copies: [], offset: 0, busy: true, error: '', notice: '' } : null;
  annotationsView = page === 'library-notes'
    ? { records: [], noteId: route.noteId, profileId: offline.profileId, error: '', notice: '', busy: true } : null;
  writtenReviewsView = page === 'library-written-reviews'
    ? { profileId: offline.profileId, answers: [], loaded: false, error: '' } : null;
  readingHistoryView = page === 'library-reading-history'
    ? { ...route, profileId: offline.profileId, attempts: [], error: '' } : null;
  libraryGrammarView = page === 'library-grammar'
    ? { ...route, profileId: offline.profileId, items: [], loaded: false, error: '' } : null;
  librarySearchView = page === 'library-search'
    ? { ...route, profileId: offline.profileId, error: '' } : null;
  const workloadLevel = savedWorkloadLevel();
  planView = ['plan', 'today'].includes(page) ?
    { page, profileId: offline.profileId, data: null, error: '', busy: true, retry: false,
      workload: page === 'plan' && offline.profileId
        ? { controller: new AbortController(), level: workloadLevel, savedLevel: workloadLevel, attemptContext,
            data: null, error: '', pending: null }
        : null } : null;
  foundationsView = ['foundations', 'transfers'].includes(page) ?
    { page, profileId: offline.profileId, unitId: route.unitId, limit: route.limit, error: '', busy: false } : null;
  coverageView = ['coverage', 'library-course-materials'].includes(page) ? {
    ...route, initialLevel: route.level, controller: new AbortController(), data: null, error: '', busy: false,
  } : null;
  const previousLevel = learningEntryView?.saved?.previousLevel;
  skillProgressView = page === 'progress' ? {
    level: lastSkillProgressLevel ?? (coverageLevels.includes(previousLevel) ? previousLevel : 'N5'),
    profileId: offline.profileId, controller: new AbortController(), levels: null, busy: false, error: '',
  } : null;
  studyActivityView = page === 'progress' ? {
    period: 7, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    controller: new AbortController(), profileId: offline.profileId, data: null, busy: false, error: '',
  } : null;
  if (coverageView) lastCoverageLevel = coverageView.level;
  updateNav();
  main.innerHTML = senseiSessionBack(route.sessionBudget) + (practiceTopic ? wishesPage(practiceTopic.title) : pages[page](lesson));
  studyFocus.sync(page);
  if (round) renderPractice();
  if (route.guided) {
    closeLessonRoute = mountLessonRoute(main.querySelector('#lesson-route'), {
      lesson, part: route.guided, resume: route.resume, profileId: offline.profileId, attemptContext, request, escape, glossaryButton, feedbackSource, onAnswer,
      profileChanged: () => loadAppSession().catch(() => {}),
      rememberFuriganaSnapshot,
      isCurrentScope: cardSnapshotMatchesSession,
      latestFuriganaMode: () => furiganaSnapshot?.attemptContext === attemptContext ? furiganaSnapshot.mode : undefined,
      updateState(data) {
        if (data.attemptContext !== attemptContext || data.stateRevision < stateRevision) return;
        stateRevision = data.stateRevision;
        state = data.state;
        updateNav();
      },
    });
  }
  if (route.dialogue) {
    closeSenseiCafe = mountSenseiCafe(main.querySelector('#sensei-cafe'), {
      profileId: offline.profileId, request, escape, feedbackSource,
      listeningMode: route.listeningMode,
      profileChanged: () => loadAppSession().catch(() => {}),
    });
  }
  if (route.conversation) {
    closeSenseiConversation = mountSenseiConversation(main.querySelector('#sensei-conversation'), {
      profileId: offline.profileId, request, escape, mode: route.conversation, glossaryButton,
      openReview: route.openReview, pronunciationHref,
      profileChanged: () => loadAppSession().catch(() => {}),
    });
  }
  if (page === 'sensei') {
    closeSenseiWorkspace = mountSenseiWorkspace(main.querySelector('#sensei-workspace'), {
      profileId: offline.profileId, request, escape, lessons: course.lessons,
      profileChanged: () => loadAppSession(),
    });
    closeTutorHybrid = mountTutorHybrid(main.querySelector('#tutor-hybrid'), {
      profileId: offline.profileId, request, refreshSession: loadAppSession,
    });
  }
  if (page === 'sensei-repair') closeSenseiRepair = mountSenseiRepair(main.querySelector('#sensei-repair'), {
    profileId: offline.profileId, exerciseId: route.exerciseId, request, escape,
    refreshProfile: () => loadAppSession(),
    isCurrentSnapshot: data => data.profileId === offline.profileId && data.attemptContext === attemptContext &&
      data.stateRevision >= stateRevision,
    updateState(data) {
      stateRevision = data.stateRevision;
      attemptRevisions = data.attemptRevisions;
      state = data.state;
      updateNav();
    },
  });
  if (page === 'sensei-session') closeSenseiSession = mountSenseiSession(main.querySelector('#sensei-session'), {
    preparationLinks, practicePanels,
    profileId: offline.profileId, budget: route.budget, request: requestCurrentPlan, escape, course, refreshProfile: () => loadAppSession(),
  });
  if (cardsView) {
    renderCards(cardsView);
    void loadCards(cardsView);
  }
  if (draft) {
    cardLibrary.screen = { mode: 'edit', draft: draft.values, fromLibrary: draft.origin, context: cardContext(draft) };
    if (draft.values.prompt.length > 2000) cardLibrary.error = libraryPromptLimit;
    renderCardLibrary(cardLibrary);
  } else if (retainedCard) {
    Object.assign(cardLibrary, retainedCard);
    cardLibrary.error = 'Черновик сохранён. Проверьте текущий профиль и карточку перед записью.';
    renderCardLibrary(cardLibrary);
  } else if (cardLibrary) void loadCardLibrary(cardLibrary);
  if (knowledgeLibrary) void loadKnowledgeLibrary(knowledgeLibrary,
    { focus: route.paragraph ? `#library-paragraph-${route.paragraph}` : route.exact ? '#library-position-0' : route.q ? '#library-search' : undefined });
  if (annotationsView) void loadAnnotationsPage(annotationsView);
  if (writtenReviewsView) void loadWrittenReviews(writtenReviewsView);
  if (readingHistoryView) void loadReadingHistory(readingHistoryView);
  if (libraryGrammarView) void loadLibraryGrammar(libraryGrammarView);
  if (librarySearchView) void loadLibrarySearch(librarySearchView);
  if (offlineReading) void loadOfflineReading(offlineReading);
  if (page === 'personal-lessons') closePersonalLessons = mountPersonalLessons(main.querySelector('#personal-lessons'), {
    ...route, profileId: offline.profileId, request, escape, referenceLink: personalLessonReferenceLink, positionLabel: libraryPosition,
  });
  if (page === 'personal-lessons-offline') closePersonalLessons = mountOfflinePersonalLessons(main.querySelector('#offline-personal-lessons'), {
    ...route, authorize: authorizeOfflinePersonalLessons, escape, positionLabel: libraryPosition,
  });
  if (page === 'candidates') {
    if (!candidateView || candidateView.profileId !== offline.profileId) {
      candidateView = { profileId: offline.profileId, candidates: [], pending: null, notice: '', error: '' };
    }
    if (candidateView.busy) renderCandidates(candidateView);
    else void loadCandidates(candidateView);
  }
  if (planView) void loadPlan(planView);
  if (page === 'home') void loadHomeStep();
  if (planView?.workload) {
    const active = planView;
    const details = main.querySelector('#n5-workload');
    details.addEventListener('toggle', () => {
      if (details.open && !active.workload.data && !active.workload.error) void loadN5Workload(active);
    }, { signal: active.workload.controller.signal });
  }
  if (skillProgressView) void loadSkillProgress(skillProgressView);
  if (studyActivityView) void loadStudyActivity(studyActivityView);
  if (page === 'progress') mountAnswerHistory(main.querySelector('#answer-history'), { profileId: offline.profileId, request, escape });
  if (page === 'recovery') {
    closeRecovery = mountRecovery(main.querySelector('#recovery-workspace'), {
      skillId: route.skillId, preferredLevel: route.preferredLevel, preferredTopic: route.preferredTopic,
      purpose: route.purpose,
      sessionReturn: sessionBudget ? () => senseiSessionHref(senseiBalance(sessionProfile, sessionBudget)) : null,
      profileId: offline.profileId, request, escape, feedbackSource, onAnswer,
      profileChanged: () => loadAppSession().catch(() => {}),
    });
  }
  if (page === 'recovery-practice') {
    closeRecoveryPractice = mountRecoveryPractice(main.querySelector('#recovery-practice-workspace'), {
      sourceHash: location.hash,
      fromCourse: route.fromCourse,
      purpose: route.purpose,
      sessionReturn: sessionBudget ? () => senseiSessionHref(senseiBalance(sessionProfile, sessionBudget)) : null,
      blockId: route.blockId, showExample: route.showExample, profileId: offline.profileId, request, escape, glossaryButton, feedbackSource,
      sensei: sessionBudget?.proof ? { run: sessionBudget.run, duration: sessionBudget.duration,
        start: sessionBudget.start, proof: sessionBudget.proof } : undefined,
      onAnswer: sessionBudget ? (id, confirmation) =>
        recordSessionAnswer(sessionBudget, sessionProfile, id, undefined, confirmation) : undefined,
      profileChanged: () => loadAppSession().catch(() => {}),
    });
  }
  if (page === 'particle-practice') closeParticlePractice = mountParticlePractice(main.querySelector('#particle-practice'), {
    profileId: sessionProfile, sessionContext: () => attemptContext, refreshSession: loadAppSession, request, escape,
    sessionReturn: sessionBudget ? () => senseiSessionHref(senseiBalance(sessionProfile, sessionBudget)) : null,
  });
  if (page === 'phonetics') closePhonetics = mountPhonetics(main.querySelector('#phonetics-workspace'), {
    profileId: offline.profileId, request, escape, selection: route.selection,
  });
  if (page === 'lesson-preparation' && !route.awaitingSession && lessonTopics.has(route.topicId)) {
    closePreparation = mountLessonPreparation(main.querySelector('#lesson-preparation'), {
      topicId: route.topicId, title: lessonTopics.get(route.topicId).title,
      continueHref: route.continueHref, continueLabel: route.continueLabel, origin: route.origin, profileId: sessionProfile, request, escape,
      sessionContext: () => attemptContext, refreshSession: loadAppSession,
    });
  }
  if (practiceTopic) {
    const { topicId } = practiceTopic;
    const budget = sessionBudget && senseiBalance(sessionProfile, sessionBudget);
    const topic = lessonTopics.get(topicId);
    const acceptsBlock = block => topic?.blocks?.includes(block);
    const returnHref = practiceResumeHref(page, location.hash, acceptsBlock, budget);
    closeWishes = mountWishes(main.querySelector('#wishes'), {
      topicId, budget, courseFinal: route.courseFinal, courseHref: route.courseHref,
      onAnswer: route.courseFinal && sessionBudget
        ? (id, remaining) => recordSessionAnswer(sessionBudget, sessionProfile, id, remaining) : undefined,
      onRemaining(remaining, spent, cap) {
        if (!sessionBudget || route.sessionBudget !== sessionBudget || offline.profileId !== sessionProfile) return;
        const merged = lowerSenseiBudget(sessionBudget, { remaining, spent, cap });
        Object.assign(sessionBudget, merged);
        if (merged.cap === undefined) delete sessionBudget.cap;
        const back = main.querySelector('[data-sensei-session-back]');
        if (back) back.href = senseiSessionHref(senseiBalance(sessionProfile, sessionBudget));
      },
      returnHref: returnHref === '#/' + page ? undefined : returnHref,
      preparationReturn: route.courseHref || route.courseFinal
        ? preparationOrigin(location.hash, acceptsBlock, budget, page) : undefined,
      profileId: sessionProfile, sessionContext: () => attemptContext, refreshSession: loadAppSession, request, escape,
    });
  }
  if (foundationsView) void loadFoundations(foundationsView);
  if (coverageView) {
    resetCoverageLocal(coverageView);
    void loadCoverage(coverageView);
  }
  if (page === 'offline') {
    if (location.hash.split('?')[0] !== '#/offline') history.replaceState(null, '', '#/offline');
    renderOffline();
    void updateOffline('open');
  }
  document.title = main.querySelector('h1').textContent.trim().replace(/\s+/gu, ' ') + ' · NihongoAI';
  window.scrollTo(0, 0);
  if (focus) {
    const target = draft ? cardLibrary.error ? '#card-editor-prompt' : '#card-editor-answer' :
      round?.targeted || (round && route.resume) ? '#practice h2' : page === 'personal-lessons' ? '#personal-lesson-title' : 'h1';
    (main.querySelector(target) ?? main.querySelector('h1')).focus({ preventScroll: true });
  }
}

function roundSummary(current) {
  const { mode, lesson, batch, items } = current;
  if (current.targeted) {
    const ordinary = mode === 'diagnostic' ? button('#/diagnostic', 'Ко всем заданиям диагностики', 'outline') :
      button(lessonLink(lesson), 'К уроку', 'outline');
    return `<h2 tabindex="-1">${current.alreadyCompleted ? 'Задание уже выполнено' : 'Задание завершено'}</h2>
      <div class="actions">${button(coverageHref(lastCoverageLevel), 'К карте программы')}${ordinary}</div>`;
  }
  if (mode === 'diagnostic') {
    const { total, count } = diagnosticStatus();
    const remaining = total - count;
    if (current.limit && remaining > 0) return `<h2 tabindex="-1">Шаг диагностики завершён</h2>
      <p>Осталось вопросов общей диагностики: ${format(remaining)}.</p>`;
    const { lesson: target, gap } = diagnosticChoice();
    return `<h2 tabindex="-1">Диагностика завершена</h2>
      <p>${gap ? 'Начните с первой темы, в которой возникла ошибка.' :
        'Ответы по трём темам верны. Начните со связанного задания последнего урока.'}</p>
      <div class="actions">${button(lessonLink(target), escape(target.title) + ' →')}${button('#/', 'Все уроки', 'outline')}</div>`;
  }
  if (mode === 'review') {
    if (batch) {
      const remaining = items.filter(item => state.pending.includes(item.id)).length;
      return `<h2 tabindex="-1">${items.length ? 'Шаг плана завершён' : 'Нет заданий для повторения'}</h2>
        ${remaining ? `<p>Задания с ошибками остались в очереди. Всего из этого шага ${remaining}.</p>` : ''}
        <div class="actions">${button('#/plan', 'К плану занятия')}</div>`;
    }
    const remaining = state.pending.length;
    return `<h2 tabindex="-1">${remaining ? 'Круг повторения завершён' : 'Очередь повторения пуста'}</h2>
      <p>${remaining ? `В очереди осталось заданий: ${remaining}. Можно попробовать ещё раз.` :
        items.length ? 'Все ответы в очереди исправлены.' : 'Ошибки из уроков и диагностики появятся здесь.'}</p>
      <div class="actions">
        ${remaining ? '<button class="button primary" type="button" data-action="review-again">Повторить ещё раз</button>' : ''}
        ${button('#/', 'К урокам', remaining ? 'outline' : 'primary')}
      </div>`;
  }
  const done = state.completed.includes(lesson.id);
  const next = course.lessons[course.lessons.indexOf(lesson) + 1];
  return `<h2 tabindex="-1">${done ? 'Урок пройден' : 'Практика завершена'}</h2>
    <p>${done ? 'Верные ответы сохранены в прогрессе.' : 'Ошибки сохранены. Вернитесь к ним в повторении.'}</p>
    <div class="actions">${!done ? button('#/review', 'Повторить ошибки →') :
      next ? button(lessonLink(next), 'Следующий урок →') : button('#/progress', 'Мой прогресс →')}
      <button class="button outline" type="button" data-action="lesson-again">Пройти упражнения ещё раз</button>
    </div>`;
}

function feedbackSource(source) {
  if (source?.position?.kind !== 'json-pointer') return '';
  return `<details class="feedback-source">
    <summary>Источник задания</summary>
    <p>${escape(source.title)}</p>
    <dl>
      <div><dt>Версия</dt><dd>${escape(source.version)}</dd></div>
      <div><dt>Позиция в источнике</dt><dd><code>${escape(source.position.pointer)}</code></dd></div>
    </dl>
  </details>`;
}

function questionForm(question, current) {
  const { feedback, items, index, mode } = current;
  const foundation = mode === 'foundation' || mode === 'transfer';
  const formId = mode === 'transfer' ? 'transfer-answer-form' : foundation ? 'foundation-answer-form' : 'answer-form';
  const attempt = foundation ? current.attempt : null;
  const locked = Boolean(attempt?.pending);
  const submitting = attempt?.pending?.busy;
  const isJapanese = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
  const choice = option => isJapanese.test(option) ? jp(option) : escape(option);
  const kanaRoute = mode === 'foundation' && question.answerLanguage;
  const answerLang = kanaRoute === 'en' ? 'ja-Latn' : 'ja';
  const promptLang = kanaRoute && !isJapanese.test(question.ja) ? 'ja-Latn' : 'ja';
  const answerAttrs = `id="answer" name="answer" maxlength="240" required lang="${answerLang}"${kanaRoute ? ' data-kana-input' : ''}
    autocomplete="off" autocapitalize="off" spellcheck="false"${locked ? ' readonly' : ''}`;
  const controls = question.kind === 'choice'
    ? `<fieldset class="choices"${locked ? ' disabled' : ''}><legend class="sr-only">Варианты ответа</legend>
      ${question.options.map(option => `<label class="choice">
        <input type="radio" name="answer" value="${escape(option)}" required${attempt?.answer === option ? ' checked' : ''}>
        <span>${choice(option)}</span></label>`).join('')}</fieldset>`
    : `<label class="answer-label" for="answer">Ваш ответ</label>
      ${question.multiline ? `<textarea ${answerAttrs} rows="5">\n${escape(attempt?.answer ?? '')}</textarea>` :
        `<input ${answerAttrs} type="text"${attempt ? ` value="${escape(attempt.answer)}"` : ''}>`}`;
  const pendingReview = mode === 'transfer' && feedback?.status === 'review';
  const independent = mode === 'transfer' && feedback?.status === 'independent';
  const feedbackLabel = pendingReview ? 'Ответ сохранён для разбора' : independent ? 'Самостоятельная проверка пройдена' :
    feedback?.correct ? 'Верно' : 'Есть ошибка';
  const feedbackClass = pendingReview ? 'feedback' : `feedback ${feedback?.correct ? 'correct' : 'incorrect'}`;
  const canAskTutor = !foundation && mode !== 'diagnostic' && (!feedback || current.request?.id) &&
    !course.diagnostic.some(item => item.id === question.id);
  const progress = current.courseProgress ?? { count: index + Number(Boolean(feedback)), total: items.length };
  const progressText = current.courseProgress ? `Решено ${progress.count} из ${progress.total}` : `Задание ${index + 1} из ${items.length}`;
  const spokenWord = feedback && kanaRoute && question.id.startsWith('reading-')
    ? answerLang === 'ja-Latn' ? question.ja : feedback.expected
    : null;
  return `<div class="practice-top"><span class="eyebrow">${progressText}</span>
    <progress aria-label="Ход тренировки" value="${progress.count}" max="${progress.total}"></progress></div>
    <h2 tabindex="-1" id="question-title">${escape(question.prompt)}</h2>
    ${question.ja ? `<p class="prompt-ja" lang="${promptLang}">${escape(question.ja)}</p>` : ''}
    ${feedback ? `<div class="${feedbackClass}" tabindex="-1">
      <p class="feedback-title">${feedbackLabel}</p>
      ${assessmentDetails(feedback.assessment, escape)}
      ${!pendingReview && typeof feedback.expected === 'string' && feedback.expected.trim()
        ? `<p>${feedback.correct ? 'Ответ' : 'Правильный ответ'} <strong>${choice(feedback.expected)}</strong></p>` : ''}
      ${typeof feedback.explanation === 'string' && feedback.explanation.trim() ? `<p>${escape(feedback.explanation)}</p>` : ''}
      ${spokenWord ? foundationAudioControl(spokenWord) : ''}
      ${feedback.correct && mode === 'review' ? '<p class="feedback-note">Задание закрыто в очереди.</p>' : ''}
      ${!foundation && !feedback.correct ? '<p class="feedback-note">Задание сохранено в очереди повторения.</p>' : ''}
      ${mode === 'lesson' && !feedback.correct && offline.profileId && repairExerciseIds.has(question.id)
        ? `<p><a class="text-link" href="#/sensei/review?exercise=${encodeURIComponent(question.id)}">Разобрать эту ошибку с Sensei</a></p>` : ''}
      ${feedbackSource(feedback.source)}
    </div>
    <button class="button primary" type="button" data-action="${foundation ? 'foundation-next' : 'next'}">${current.nextLabel ?? (index + 1 < items.length ? 'Дальше' : 'К результату')} <span aria-hidden="true">→</span></button>`
    : `<form id="${formId}" aria-labelledby="question-title"${foundation ? ' data-supplemental-answer' : ''}>
      ${controls}<p class="form-error" id="form-error" role="alert"${foundation ? ' tabindex="-1"' : ''}>${escape(attempt?.error || '')}</p>
      ${locked ? submitting ? '<p role="status">Проверяем ответ…</p>' :
        '<button class="button outline" type="button" data-action="foundation-retry-answer">Повторить отправку</button>' :
        '<button class="button primary" type="submit">Проверить ответ</button>'}
    </form>`}
    ${canAskTutor ? `<div class="tutor">
      <button class="button outline" type="button" data-action="tutor" data-intent="${feedback ? 'explain' : 'hint'}"
        aria-controls="tutor-response">${feedback ? 'Объяснение преподавателя' : 'Подсказка преподавателя'}</button>
      <div id="tutor-response" role="status" aria-atomic="true">
        <p class="tutor-status" id="tutor-status"></p>
        <p class="tutor-text" id="tutor-text"></p>
      </div>
    </div>` : ''}
    ${current.targeted ? `<p class="targeted-practice-back"><a class="text-link" href="${coverageHref(lastCoverageLevel)}">К карте программы</a></p>` : ''}`;
}

function renderPractice(focus = false) {
  practiceDraft?.close();
  practiceDraft = null;
  answerTimer?.close();
  const practice = main.querySelector('#practice');
  const question = round.items[round.index];
  practice.innerHTML = question ? questionForm(question, round) : roundSummary(round);
  const form = practice.querySelector('#answer-form');
  const field = form?.querySelector('#answer');
  if (field && draftCourseVersion && offline.profileId) {
    const panel = document.createElement('div');
    field.after(panel);
    practiceDraft = createAnswerDraft({ profileId: offline.profileId, mode: round.mode, exerciseId: question.id,
      version: draftCourseVersion, attemptContext: round.attemptContext }, request);
    practiceDraft.attach(field, panel);
  }
  answerTimer = form ? mountAnswerTimer(practice, form) : null;
  if (focus) practice.querySelector(round.feedback ? '.feedback' : 'h2')?.focus();
}

function foundationHref(unitId, page = 'foundations') {
  return '#/' + page + (unitId ? '/' + encodeURIComponent(unitId) : '');
}

function practicePanelId(active) {
  return active.page === 'transfers' ? 'transfer-practice' : 'foundation-practice';
}

function foundationsPage() {
  const transfer = route.page === 'transfers';
  const back = route.unitId || route.limit ? foundationHref(null, route.page) : transfer ? '#/today' : '#/';
  const backLabel = transfer ? (route.unitId || route.limit ? 'Все отложенные проверки' : 'К экрану «Сегодня»') :
    route.unitId ? 'Все разделы' : 'К учебному маршруту';
  return `<a class="back text-link" href="${back}">${backLabel}</a>
    ${!transfer && !route.unitId ? senseiBack() : ''}
    <header class="page-heading"><h1 id="${route.page}-title" data-supplemental-title tabindex="-1">${transfer ? 'Отложенные проверки' : 'Кана и первые фразы'}</h1></header>
    <div id="${route.page}">
      <p class="form-error" id="${route.page}-error" data-supplemental-error role="alert" tabindex="-1"></p>
      <div id="${route.page}-content" data-supplemental-content></div>
    </div>`;
}

function foundationCounts(units, solved) {
  let count = 0, total = 0;
  for (const unit of units) {
    if (unit.stage === 'skipped') {
      count++;
      total++;
    } else {
      count += unit.exercises.filter(item => solved.has(item.id)).length;
      total += unit.exercises.length;
    }
  }
  return { count, total, remaining: total - count };
}

function foundationProgress(units, solved) {
  const { count, total, remaining } = foundationCounts(units, solved);
  return `Решено <strong>${count} из ${total}</strong> · Осталось <strong>${remaining}</strong>`;
}

function foundationExamples(unit) {
  return `<ul class="foundation-examples">${unit.examples.map(item => `<li>
    <span class="foundation-glyph" lang="ja">${escape(item.ja)}</span>
    <span${item.breakdown || unit.stage === 'study' ? ' lang="ja-Latn"' : ''}>${cardText(item.reading)}</span>
    ${item.meaning ? `<span class="meta">${cardText(item.meaning)}</span>` : ''}
    ${item.breakdown ? `<span class="meta">${cardText(item.breakdown)}</span>${foundationAudioControl(item.ja, item.audio)}` : ''}
  </li>`).join('')}</ul>`;
}

function foundationAudioControl(word, audio) {
  return `<button class="button outline" type="button" data-action="foundation-audio" data-kana-word="${escape(word)}"
    ${audio ? `data-kana-recording="${escape(audio.url)}"` : ''} aria-label="Прослушать ${escape(word)}">Прослушать</button>
    ${audio?.source ? `<a class="meta text-link" href="${escape(audio.source.url)}" target="_blank" rel="noopener noreferrer">${cardText(audio.label)}</a>` :
      audio ? `<span class="meta">${cardText(audio.label)}</span>` : ''}
    <span class="meta" role="status" data-kana-audio-status></span>`;
}

function playFoundationAudio(active, control) {
  active.stopAudio?.();
  const { kanaWord, kanaRecording } = control.dataset;
  const status = control.parentElement.querySelector('[data-kana-audio-status]');
  const unavailable = () => {
    status.textContent = 'Звук недоступен. Чтение и разбор указаны рядом.';
  };
  if (kanaRecording && /^\/audio\/(?:phonetics-[a-z0-9-]+\.wav|glossary-[a-z0-9-]+\.mp3)$/u.test(kanaRecording)) {
    const audio = new Audio(kanaRecording);
    active.stopAudio = () => audio.pause();
    status.textContent = '';
    void audio.play().catch(unavailable);
    return;
  }
  const speech = globalThis.speechSynthesis;
  const voice = speech?.getVoices().find(item => item.localService === true && /^ja(?:-|$)/iu.test(item.lang));
  if (!voice || !globalThis.SpeechSynthesisUtterance) {
    unavailable();
    return;
  }
  const utterance = new SpeechSynthesisUtterance(kanaWord);
  utterance.voice = voice;
  utterance.lang = voice.lang;
  utterance.onerror = unavailable;
  active.stopAudio = () => speech.cancel();
  status.textContent = 'Локальный японский голос';
  speech.speak(utterance);
}

function foundationIntro(intro) {
  return intro?.split(/\r?\n/u).filter(Boolean).map(paragraph => `<p>${cardText(paragraph)}</p>`).join('') ?? '';
}

function foundationUnitList(active) {
  const { units, nextUnitId } = active.data;
  return `<p id="foundation-progress" class="foundation-progress">${foundationProgress(units, active.workspace.solved)}</p>
    ${nextUnitId ? button(escape(foundationHref(nextUnitId)), 'Продолжить с первого незавершённого раздела') : ''}
    <ul id="foundation-units" class="foundation-units">${units.map(unit => `<li class="memory-card" data-foundation-unit="${escape(unit.id)}">
      <h2><a class="text-link" href="${escape(foundationHref(unit.id))}">${cardText(unit.title)}</a></h2>
      <p class="meta">${unit.stage === 'probe' ? 'Короткая проба' : unit.stage === 'skipped' ? 'Ряд зачтён короткой пробой' :
        foundationProgress([unit], active.workspace.solved)}</p>
    </li>`).join('')}</ul>`;
}

function transferScheduleList(active) {
  const { schedule, units } = active.data;
  const available = new Map(units.map(unit => [unit.id, unit]));
  const solved = active.workspace.solved;
  const due = schedule.some(item => item.status === 'due' && !solved.has(item.exerciseId));
  const voice = voiceCheckLinks(active.data.voiceChecks);
  return `${voice}${due || voice ? '' : '<p role="status">На сегодня отложенных проверок нет.</p>'}
    ${schedule.some(item => item.status === 'locked' && !item.recoveryTransfer) ? '<p class="meta">Сначала пройдите урок. Проверка откроется через три дня.</p>' : ''}
    <ul class="foundation-units" id="transfer-schedule">${schedule.map(item => {
    const status = item.status === 'due' && solved.has(item.exerciseId) ? 'complete' : item.status;
    const label = {
      locked: item.recoveryTransfer ? 'Через три дня после успешной практики по теме' : 'Через три дня после урока',
      waiting: item.dueAt ? 'Откроется ' + cardTime(item.dueAt) : 'Ожидает срока',
      due: item.dueAt ? 'Доступна · С ' + cardTime(item.dueAt) : 'Доступна сейчас',
      complete: item.recoveryTransfer && item.result?.status === 'independent' ? 'Самостоятельная проверка пройдена' :
        (item.lessonRoute && lessonRouteStatus({ delayed: item.result }, 'delayed')) || 'Проверка пройдена',
    }[status] ?? '';
    const title = cardText(item.title);
    const unit = available.get(item.lessonId);
    const href = item.lessonRoute ? studyTransferLink(item.lessonId) : foundationHref(item.lessonId, active.page);
    const open = (status === 'due' && unit) || (status === 'complete' && item.lessonRoute);
    return `<li class="memory-card" data-transfer-lesson="${escape(item.lessonId)}" data-status="${escape(status)}">
      <h2>${open ? `<a class="text-link" href="${escape(href)}">${title}</a>` : title}</h2>
      <p>${label}${status === 'due' && item.recoveryTransfer && item.result?.status === 'review' ?
        ' · Ответ сохранён для разбора' : ''}</p>
    </li>`;
  }).join('')}</ul>`;
}

function transferReviewNotice(unit) {
  return typeof unit.review?.answer === 'string' && unit.review.answer.trim() ?
    `<p data-transfer-review>Последний ответ на разборе<br><span lang="ja">${cardText(unit.review.answer)}</span></p>` : '';
}

function foundationUnitContent(active) {
  const { unit, workspace } = active;
  const prefix = active.page === 'transfers' ? 'transfer' : 'foundation';
  return `<section class="foundation-lesson narrow" aria-label="Материал раздела">
      ${active.page === 'transfers' ? foundationIntro(unit.intro) : ''}
      <p id="${prefix}-unit-progress" class="foundation-progress" data-supplemental-progress>${foundationProgress([unit], workspace.solved)}</p>
      ${active.page === 'transfers' && unit.examples?.length ? `<div id="transfer-examples"><h2>Примеры</h2>${foundationExamples(unit)}</div>` : ''}
      ${active.page === 'transfers' && active.unitId ? '<div data-transfer-unit-review></div>' : ''}
      ${active.page === 'foundations' || active.limit && !active.unitId ? `<div id="${prefix}-context"></div>` : ''}
    </section>
    <section class="practice narrow" id="${practicePanelId(active)}" aria-label="Практика раздела"></section>`;
}

function foundationsCurrent(active) {
  const currentRoute = readRoute();
  return foundationsView === active && offline.profileId === active.profileId &&
    currentRoute.page === active.page && currentRoute.unitId === active.unitId && currentRoute.limit === active.limit;
}

function renderFoundations(active, focus) {
  if (!foundationsCurrent(active)) return;
  active.stopAudio?.();
  answerTimer?.close();
  answerTimer = null;
  const title = main.querySelector('[data-supplemental-title]');
  const transfer = active.page === 'transfers';
  title.textContent = active.unit?.title ?? (transfer ? 'Отложенные проверки' : 'Кана и первые фразы');
  document.title = title.textContent + ' · NihongoAI';
  main.querySelector('[data-supplemental-error]').textContent = active.error;
  const content = main.querySelector('[data-supplemental-content]');
  if (active.busy) {
    content.innerHTML = '<p role="status">Загружаем разделы…</p>';
  } else if (active.data) {
    content.innerHTML = active.unit ? foundationUnitContent(active) : transfer ? transferScheduleList(active) : foundationUnitList(active);
    if (active.unit) renderFoundationPractice(active);
  } else {
    content.innerHTML = active.profileId ?
      '<button class="button outline" type="button" data-action="foundation-reload">Загрузить ещё раз</button>' : '';
  }
  if (focus && document.activeElement === document.body) main.querySelector(focus)?.focus();
}

function createFoundationRound(active) {
  const { unit, workspace } = active;
  const items = unit.exercises.filter(question => !workspace.solved.has(question.id) || workspace.attempts.get(question.id)?.pending);
  return { mode: active.page === 'transfers' ? 'transfer' : 'foundation', items, index: 0, feedback: null };
}

function foundationApi(active) {
  return active.page === 'foundations' ? 'foundations?route=kana' : active.page;
}

function limitedFoundationQuestions(active) {
  return active.data.units.flatMap(unit => unit.exercises).filter(question =>
    !active.workspace.solved.has(question.id) || active.workspace.attempts.get(question.id)?.pending).slice(0, active.limit);
}

function dueTransferUnits(units, schedule, limit) {
  const due = new Map(schedule.filter(item => item.status === 'due').map(item => [item.exerciseId, item.lessonId]));
  const lessonsDue = new Set(due.values());
  let remaining = limit ?? Infinity;
  return units.flatMap(unit => {
    if (!remaining) return [];
    if (unit.lessonRoute) {
      if (!lessonsDue.has(unit.id)) return [];
      remaining--;
      return [unit];
    }
    const exercises = unit.exercises.filter(question => due.get(question.id) === unit.id).slice(0, remaining);
    remaining -= exercises.length;
    return exercises.length ? [{ ...unit, exercises }] : [];
  });
}

async function loadFoundations(active, focus = false) {
  if (active.busy) return;
  if (typeof active.profileId !== 'string') {
    active.error = active.page === 'transfers' ? 'Отложенные проверки доступны в локальном профиле.' : 'Тренажёр доступен в локальном профиле.';
    renderFoundations(active);
    return;
  }
  const controller = new AbortController();
  Object.assign(active, { data: null, unit: null, round: null, reveal: null, error: '', busy: true, controller });
  renderFoundations(active);
  const current = () => foundationsCurrent(active) && active.controller === controller && !controller.signal.aborted;
  try {
    const profileId = await loadAppSession();
    if (!current() || profileId !== active.profileId) return;
    const data = await request(foundationApi(active), { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]) });
    if (!current()) return;
    if (data?.profileId !== profileId) {
      active.error = 'Локальный профиль изменился. Откройте тренажёр ещё раз.';
      return;
    }
    const transfer = active.page === 'transfers';
    if (typeof data.version !== 'string' || !Array.isArray(data.units) || !Array.isArray(data.solvedIds) ||
        !data.attemptContext || !data.attemptRevisions ||
        (transfer && !Array.isArray(data.schedule))) {
      active.error = 'Сервер вернул некорректный тренажёр.';
      return;
    }
    const previous = practiceWorkspaces.get(active.page);
    if (previous?.profileId !== profileId || previous.version !== data.version || previous.context !== data.attemptContext) {
      practiceWorkspaces.set(active.page, { profileId, version: data.version, context: data.attemptContext, attempts: new Map(), solved: new Set() });
    }
    active.workspace = practiceWorkspaces.get(active.page);
    data.solvedIds.forEach(id => active.workspace.solved.add(id));
    active.data = data;
    if (transfer) data.units = dueTransferUnits(data.units, data.schedule, active.limit);
    active.guidedUnits = data.units.filter(unit => unit.lessonRoute);
    const exercises = data.units.filter(unit => !unit.lessonRoute).flatMap(unit => unit.exercises);
    if (active.limit && !active.unitId && !transfer) {
      active.unit = { title: 'Кана и первые фразы', exercises: limitedFoundationQuestions(active) };
    } else if (transfer && active.limit && !active.unitId && exercises.length) {
      active.unit = { title: 'Отложенные проверки', exercises };
    } else active.unit = data.units.find(unit => !unit.lessonRoute && unit.id === active.unitId);
    if (active.unit) active.round = createFoundationRound(active);
    else if (active.unitId && !(transfer && data.schedule.some(item => item.lessonId === active.unitId))) {
      active.error = 'Такого раздела нет. Выберите раздел из списка.';
    }
  } catch (error) {
    if (current()) active.error = error.status ? error.message : 'Не удалось загрузить тренажёр. Проверьте подключение к серверу.';
  } finally {
    if (current()) {
      active.busy = false;
      active.controller = null;
      renderFoundations(active, focus && (active.data ? '[data-supplemental-title]' : '[data-action="foundation-reload"]'));
    }
  }
}

function foundationAttempt(active) {
  const question = active.round.items[active.round.index];
  if (!question) return null;
  let attempt = active.workspace.attempts.get(question.id);
  if (!attempt) {
    attempt = { answer: '', pending: null, error: '' };
    active.workspace.attempts.set(question.id, attempt);
  }
  return attempt;
}

function foundationSummary(active) {
  const { unit, data, workspace } = active;
  const transfer = active.page === 'transfers';
  const { remaining } = foundationCounts([unit], workspace.solved);
  const resumeHref = data.nextUnitId ? escape(foundationHref(data.nextUnitId)) : null;
  if (!transfer && active.limit && !active.unitId) {
    const { remaining: allRemaining } = data;
    return `<h2 tabindex="-1">${unit.exercises.length ? 'Шаг занятия завершён' : 'На этот шаг заданий нет'}</h2>
      ${allRemaining ? `<p>Нерешённых заданий по кане и первым фразам: ${format(allRemaining)}.</p>` : ''}
      <div class="actions">
        ${resumeHref && !route.sessionBudget ? button(resumeHref, 'Продолжить') : ''}
        ${route.sessionBudget ? '' : button(foundationHref(null), 'К разделам', 'outline')}
      </div>`;
  }
  const guided = transfer && active.limit ? active.guidedUnits : [];
  return `<h2 tabindex="-1">${transfer ? (remaining ? 'Проверка завершена' : 'Проверка пройдена') :
    unit.stage === 'skipped' ? 'Ряд зачтён короткой пробой' :
    remaining ? 'Упражнения пройдены' : 'Раздел завершён'}</h2>
    <p>${foundationProgress([unit], workspace.solved)}</p>
    <div class="actions">
      ${remaining ? '<button class="button primary" type="button" data-action="foundation-again">Повторить оставшиеся</button>' :
        resumeHref ? button(resumeHref, 'Следующий раздел') : ''}
      ${guided.map(item => button(escape(studyTransferLink(item.id)), cardText(item.title), 'outline')).join('')}
      ${button(foundationHref(null, active.page), transfer ? 'К отложенным проверкам' : 'К разделам', 'outline')}
    </div>`;
}

function foundationScene(active) {
  const question = active.round.items[active.round.index];
  return active.unitId ? active.unit : question && active.data.units.find(item =>
    item.exercises.some(({ id }) => id === question.id));
}

async function showFoundationExamples(active) {
  const scene = foundationScene(active);
  if (!scene?.revealRequired) return;
  const pending = active.reveal?.unitId === scene.id ? active.reveal : {
    unitId: scene.id, requestId: crypto.randomUUID(),
  };
  if (pending.busy || pending.content) return;
  active.reveal = pending;
  pending.busy = true;
  pending.error = '';
  pending.recoveryActive = false;
  const current = () => foundationsCurrent(active) && active.round && active.reveal === pending &&
    foundationScene(active)?.id === pending.unitId;
  renderFoundationPractice(active);
  try {
    const receipt = await request('foundations/reveal?route=kana', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(8000),
      body: JSON.stringify({
        profileId: active.profileId, version: active.data.version, attemptContext: active.data.attemptContext,
        unitId: pending.unitId, requestId: pending.requestId,
      }),
    });
    if (!current()) return;
    if (receipt.profileId !== active.profileId || receipt.version !== active.data.version ||
        receipt.unitId !== pending.unitId || receipt.requestId !== pending.requestId || !Array.isArray(receipt.examples)) {
      throw new Error('Сервер не подтвердил показ примеров.');
    }
    pending.content = { intro: receipt.intro, examples: receipt.examples };
  } catch (error) {
    if (!current()) return;
    if (error.status >= 400 && error.status < 500) pending.requestId = crypto.randomUUID();
    pending.error = error.status ? error.message : 'Не удалось открыть примеры. Попробуйте ещё раз.';
    pending.recoveryActive = error.code === 'recovery_active';
  } finally {
    pending.busy = false;
    if (current()) {
      const restoreFocus = document.activeElement === document.body ||
        document.activeElement?.dataset.action === 'foundation-reveal';
      renderFoundationPractice(active);
      if (restoreFocus) main.querySelector(pending.content ? '#foundation-examples h2' : '[data-action="foundation-reveal"]')?.focus();
    }
  }
}

function renderFoundationPractice(active, focus) {
  if (!foundationsCurrent(active) || !active.round) return;
  active.stopAudio?.();
  answerTimer?.close();
  answerTimer = null;
  const { round, unit, workspace } = active;
  const practice = main.querySelector('#' + practicePanelId(active));
  const question = round.items[round.index];
  round.attempt = foundationAttempt(active);
  const context = main.querySelector(active.page === 'transfers' ? '#transfer-context' : '#foundation-context');
  const transferReview = main.querySelector('[data-transfer-unit-review]');
  if (transferReview) transferReview.innerHTML = transferReviewNotice(unit);
  if (context) {
    const scene = foundationScene(active);
    const reveal = active.reveal?.unitId === scene?.id ? active.reveal : null;
    const examples = reveal?.content ? { ...scene, ...reveal.content } : scene;
    const proof = scene?.stage === 'probe'
      ? '<p>Верный ответ зачтёт ряд. После ошибки откроются таблица и новое упражнение.</p>' : '';
    const revealControl = scene?.revealRequired && !reveal?.content
      ? `<button class="button outline" type="button" data-action="foundation-reveal"
          ${reveal?.busy ? 'aria-disabled="true"' : ''}>${reveal?.busy ? 'Открываем примеры…' : 'Показать примеры'}</button>
        ${reveal?.error ? `<p role="status">${cardText(reveal.error)}</p>` : ''}
        ${reveal?.recoveryActive ? button('#/recovery/kana', 'К текущей проверке каны', 'outline') : ''}` : '';
    context.innerHTML = scene ? `${active.unitId ? '' : `<h2>${cardText(scene.title)}</h2>`}
      ${proof}${foundationIntro(examples.intro)}${revealControl}
      ${examples.examples?.length ? active.page === 'foundations'
        ? `<div id="foundation-examples"><h2 tabindex="-1">Примеры</h2>${foundationExamples(examples)}</div>`
        : foundationExamples(examples) : ''}
      ${active.page === 'transfers' ? transferReviewNotice(scene) : ''}` : '';
  }
  const keepFocus = focus && (document.activeElement === document.body || practice.contains(document.activeElement));
  const units = active.page === 'foundations' && active.limit && !active.unitId ? active.data.units : [unit];
  if (units !== active.data.units) round.courseProgress = undefined;
  else round.courseProgress = foundationCounts(units, workspace.solved);
  practice.innerHTML = question ? questionForm(question, round) : foundationSummary(active);
  if (round.attempt?.recoveryActive) {
    practice.insertAdjacentHTML('beforeend', button('#/recovery/kana', 'К текущей проверке каны', 'outline'));
  }
  main.querySelector('[data-supplemental-progress]').innerHTML = foundationProgress(units, workspace.solved);
  if (keepFocus) practice.querySelector(focus)?.focus();
  const form = question?.checkVersion && question.kind === 'input' && !round.attempt.pending &&
    practice.querySelector('#transfer-answer-form');
  if (form) answerTimer = mountAnswerTimer(practice, form);
}

function recordFoundationDraft(control) {
  const active = foundationsView;
  if (!control.form?.hasAttribute('data-supplemental-answer') || !active?.round || control.name !== 'answer') return;
  if (control.type === 'radio' && !control.checked) return;
  const attempt = foundationAttempt(active);
  if (attempt && !attempt.pending) attempt.answer = control.value;
}

async function answerFoundation(active, answer) {
  if (!active?.round || !foundationsCurrent(active) || active.round.feedback) return;
  const { round, workspace, profileId } = active;
  const { sessionBudget } = route;
  const question = round.items[round.index];
  const attempt = foundationAttempt(active);
  if (!question || attempt.pending?.busy) return;
  if (!attempt.pending && (typeof answer !== 'string' || !answer.trim() || answer.length > 240)) {
    attempt.error = 'Введите или выберите ответ.';
    renderFoundationPractice(active, '#form-error');
    return;
  }
  if (!attempt.pending) {
    attempt.answer = answer;
    attempt.pending = {
      attemptContext: active.data.attemptContext,
      attemptRevision: active.data.attemptRevisions[question.id] ?? 0,
      requestId: crypto.randomUUID(), answer, checkVersion: question.checkVersion, activeAnswerMs: answerTimer?.take(),
    };
  }
  const pending = attempt.pending;
  pending.busy = true;
  attempt.error = '';
  attempt.recoveryActive = false;
  const current = () => foundationsCurrent(active) && active.round === round && round.items[round.index] === question;
  const sameWorkspace = () => practiceWorkspaces.get(active.page) === workspace && offline.profileId === profileId;
  renderFoundationPractice(active);
  let focus = '#form-error';
  try {
    const data = await request(foundationApi(active), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({
        profileId,
        version: workspace.version,
        exerciseId: question.id,
        answer: pending.answer,
        requestId: pending.requestId,
        attemptContext: pending.attemptContext,
        attemptRevision: pending.attemptRevision,
        checkVersion: pending.checkVersion,
        activeAnswerMs: pending.activeAnswerMs,
      }),
    });
    if (!sameWorkspace()) return;
    if (data?.profileId !== profileId) {
      throw Object.assign(new Error('Локальный профиль изменился. Обновите тренажёр.'), { status: 409 });
    }
    if (typeof data.result?.correct !== 'boolean' || !Array.isArray(data.solvedIds)) {
      throw new Error('Сервер не подтвердил результат.');
    }
    recordSessionAnswer(sessionBudget, profileId, question.id);
    data.solvedIds.forEach(id => workspace.solved.add(id));
    if (active.page === 'foundations') attempt.pending = null;
    if (current()) {
      attempt.pending = null;
      active.data.attemptRevisions[question.id] = data.attemptRevision;
      if (active.page === 'foundations') {
        const probeUnit = active.data.units.find(unit => unit.stage === 'probe' &&
          unit.exercises.some(({ id }) => id === question.id));
        Object.assign(active.data, data.route);
        const advancedUnit = probeUnit && active.data.units.find(unit => unit.id === probeUnit.id);
        if (advancedUnit?.stage === 'study' && advancedUnit.remaining) {
          round.items.splice(round.index + 1, 0, ...advancedUnit.exercises);
          if (active.limit) round.items.splice(active.limit);
          if (round.items[round.index + 1] === advancedUnit.exercises[0]) round.nextLabel = 'Изучить ряд';
        }
      }
      if (pending.checkVersion) {
        const scene = active.data.units.find(item => item.exercises.includes(question));
        if (scene) scene.review = data.result.status === 'review' ? { answer: pending.answer } : null;
      }
      round.feedback = data.result;
      focus = '.feedback';
    }
  } catch (error) {
    if (!sameWorkspace()) return;
    if (error.code === 'recovery_active' && active.page === 'foundations') {
      attempt.pending = null;
      attempt.error = error.message;
      attempt.recoveryActive = true;
    } else if ([401, 403, 404, 409].includes(error.status)) {
      attempt.pending = null;
      if (current()) {
        Object.assign(active, { data: null, round: null, unit: null, error: error.message });
        renderFoundations(active, '[data-supplemental-error]');
      }
    } else if (error.status === 400) {
      attempt.pending = null;
      attempt.error = error.message;
    } else {
      attempt.error = 'Подтверждение ответа потеряно. Можно повторить отправку.';
      focus = '[data-action="foundation-retry-answer"]';
    }
  } finally {
    pending.busy = false;
    if (current()) renderFoundationPractice(active, focus);
    else if (sameWorkspace() && foundationsView?.workspace === workspace && foundationsView?.data) {
      if (foundationsView.round) renderFoundationPractice(foundationsView);
      else renderFoundations(foundationsView);
    }
  }
}

function handleFoundationAction(action, control) {
  const active = foundationsView;
  if (!active || !foundationsCurrent(active)) return;
  const { round } = active;
  if (action === 'foundation-reload') void loadFoundations(active, true);
  else if (action === 'foundation-retry-answer') void answerFoundation(active);
  else if (action === 'foundation-audio') playFoundationAudio(active, control);
  else if (action === 'foundation-reveal') void showFoundationExamples(active);
  else if (action === 'foundation-next' && round?.feedback) {
    active.workspace.attempts.delete(round.items[round.index].id);
    round.index++;
    round.feedback = null;
    round.nextLabel = undefined;
    if (active.page === 'foundations' && active.unitId) {
      active.unit = active.data.units.find(unit => unit.id === active.unitId);
    }
    renderFoundationPractice(active, 'h2');
  } else if (action === 'foundation-again') {
    active.round = createFoundationRound(active);
    renderFoundationPractice(active, 'h2');
  }
}

function openPractice() {
  main.querySelector('#practice').scrollIntoView({ block: 'start' });
  main.querySelector('#practice h2').focus({ preventScroll: true });
}

function tutorStatus({ source, reason }) {
  if (source === 'simulated') return 'Ответ тестового преподавателя';
  switch (reason) {
    case 'budget': return 'Локальный разбор · лимит преподавателя исчерпан';
    case 'timeout': return 'Локальный разбор · преподаватель не успел ответить';
    case 'unavailable': return 'Локальный разбор · преподаватель временно недоступен';
    case 'privacy': return 'Локальный разбор · по настройкам приватности';
    default: return 'Локальный разбор';
  }
}

async function handleTutor(control) {
  if (control.getAttribute('aria-disabled') === 'true') return;
  const active = round;
  const exerciseId = active.items[active.index].id;
  const intent = control.dataset.intent;
  active.tutor ??= { requestId: crypto.randomUUID(), exerciseId, intent,
    ...(intent === 'explain' && { attemptId: active.request.id, attemptContext: active.attemptContext }) };
  const status = main.querySelector('#tutor-status');
  const output = main.querySelector('#tutor-text');
  control.setAttribute('aria-disabled', 'true');
  status.textContent = 'Готовим ответ…';
  try {
    const data = await request('tutor', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(active.tutor),
    });
    if (!control.isConnected) return;
    if (data.exerciseId !== exerciseId || data.intent !== intent || typeof data.text !== 'string') {
      throw new Error('Некорректный ответ преподавателя.');
    }
    status.textContent = tutorStatus(data);
    output.textContent = data.text;
  } catch (error) {
    if (!control.isConnected) return;
    status.textContent = error.status === 403 ? error.message :
      error.status === 409 ? 'Ответ ещё готовится. Попробуйте чуть позже.' : 'Не удалось получить ответ. Нажмите кнопку ещё раз.';
    control.removeAttribute('aria-disabled');
  }
}

function cardTime(value) {
  return `<time datetime="${escape(value)}">${escape(cardDate.format(new Date(value)))}</time>`;
}

function cardText(value) {
  return value.split(/([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}。、！？ー＿]+)/u)
    .map((part, index) => index % 2 ? jp(part) : escape(part)).join('');
}

function cardDetails(details) {
  const entries = cardDetailFields.filter(({ key }) => typeof details?.[key] === 'string' && details[key].trim());
  return entries.length ? `<dl class="card-details" data-card-details>${entries.map(({ key, label }) =>
    `<div><dt>${escape(label)}</dt><dd>${cardText(details[key])}</dd></div>`).join('')}</dl>` : '';
}

function cardReviewFormat(card) {
  const type = card.cardType && card.cardType !== 'text' ? cardTypes.find(({ key }) => key === card.cardType)?.label : null;
  const direction = card.direction && card.direction !== 'custom' ?
    cardDirections.find(({ key }) => key === card.direction)?.label : null;
  const label = [type, direction].filter(Boolean).join(' · ');
  return label ? `<p class="meta" data-card-review-format>${escape(label)}</p>` : '';
}

function ratingButtons(action) {
  return `<fieldset class="card-rating">
    <legend>Как удалось вспомнить?</legend>
    <div class="card-rating-options">${Object.entries(cardRatings).map(([rating, label]) =>
      `<button class="button outline" type="button" data-action="${action}" data-rating="${rating}">${label}</button>`
    ).join('')}</div>
  </fieldset>`;
}

function availableCards(active) {
  const cards = active.data.cards.filter(card => card.available);
  if (!active.batch) return cards;
  return active.cardIds.map(id => cards.find(card => card.id === id)).filter(Boolean);
}

function cardContent(active) {
  if (!active.data) {
    return active.busy
      ? '<p role="status">Загружаем карточки…</p>'
      : '<button class="button outline" type="button" data-action="cards-load">Обновить список карточек</button>';
  }

  const { summary } = active.data;
  if (active.data.supported === false) return '<p>Карточки доступны в локальной версии.</p>';
  const cards = availableCards(active);
  const card = cards[0];
  if (active.batch && !card) {
    if (active.batch.collectionId) return '<p>В подборке больше нет карточек к повторению.</p>';
    if (active.batch.kind === 'new' || active.batch.dueOnly || route.sessionBudget) {
      return '<p>В этой серии больше нет доступных карточек.</p>';
    }
    return `<p>Карточек для этого шага больше нет.</p>
      <div class="actions">${button('#/plan', 'К плану занятия')}</div>`;
  }
  const overview = active.batch ? `<dl class="card-counts card-counts-single">
    <div><dt>Осталось в этом шаге</dt><dd>${format(cards.length)}</dd></div>
  </dl>` : `<dl class="card-counts">
    <div><dt>К повторению</dt><dd>${format(summary.due)}</dd></div>
    <div><dt>Новые</dt><dd>${format(summary.new)}</dd></div>
    <div><dt>На будущее</dt><dd>${format(summary.future)}</dd></div>
  </dl>`;
  if (!card) {
    return `${overview}
      <p>${summary.nextDueAt ? `Ближайший срок <strong>${cardTime(summary.nextDueAt)}</strong>` :
        'Карточки уроков открываются после верных ответов.'}</p>
      ${summary.nextDueAt ? '<button class="button outline card-refresh" type="button" data-action="cards-load">Обновить список карточек</button>' : ''}`;
  }

  const lesson = course.lessons.find(item => item.id === card.lessonId);
  return `${overview}
    <article class="memory-card" aria-labelledby="card-prompt">
      ${lesson ? `<p class="meta">${escape(lesson.title)}</p>` :
        card.source === 'anki' ? '<p class="meta">Из Anki</p>' : ''}
      ${cardReviewFormat(card)}
      <h3 id="card-prompt">${cardText(card.prompt)}</h3>
      ${!active.revealed
        ? '<button class="button primary card-reveal" type="button" data-action="card-reveal">Показать ответ</button>'
        : `<div class="feedback" id="card-answer" tabindex="-1">
            <p class="feedback-title">Ответ</p>
            <p>${cardText(active.revealed.answer)}</p>
            ${cardDetails(active.revealed.details)}
          </div>
          ${active.review
            ? `<button class="button primary" type="button" data-action="card-rate">
                Повторить отправку оценки «${cardRatings[active.review.rating]}»</button>`
            : ratingButtons('card-rate')}`}
    </article>`;
}

function cardCorrectionForm(card, pending) {
  const { rating: previousRating } = card.lastReview;
  return `<form id="card-correction-form" class="card-correction-form">
    <fieldset class="card-rating"${pending ? ' disabled' : ''}>
      <legend>Исправить последнюю оценку</legend>
      <div class="card-rating-options">
        ${Object.entries(cardRatings).map(([rating, label]) => `<label class="card-correction-option">
          <input type="radio" name="rating" value="${rating}"${rating === (pending?.rating ?? previousRating) ? ' checked' : ''}>
          <span>${label}</span>
        </label>`).join('')}
      </div>
    </fieldset>
    <div class="actions">
      <button class="button primary" id="card-correction-submit" type="submit"${pending ? '' : ' disabled'}>
        ${pending ? 'Повторить отправку исправления' : 'Сохранить исправление'}
      </button>
      ${pending ? '' : '<button class="button outline" type="button" data-action="card-correct-cancel">Отмена</button>'}
    </div>
  </form>`;
}

function cardUndoForm(card, pending) {
  return `<form id="card-undo-form" class="card-correction-form" aria-labelledby="card-undo-question">
    <p id="card-undo-question">Отменить оценку «${escape(cardRatings[card.lastReview.rating])}»? Восстановится прежнее расписание карточки.</p>
    <div class="actions">
      <button class="button primary" id="card-undo-submit" type="submit">
        ${pending ? 'Повторить отправку отмены' : 'Подтвердить отмену оценки'}
      </button>
      ${pending ? '' : '<button class="button outline" type="button" data-action="card-undo-cancel">Оставить оценку</button>'}
    </div>
  </form>`;
}

function cardHistoryActions(active, card) {
  if (active.correction?.card.id === card.id) return cardCorrectionForm(active.correction.card, active.correction.request);
  if (active.undo?.card.id === card.id && card.lastReview.canUndo) return cardUndoForm(active.undo.card, active.undo.request);
  const disabled = active.review || active.correction?.request || active.undo?.request ? ' disabled' : '';
  return `<div class="actions">
    <button class="button outline" type="button" data-action="card-correct-open"${disabled}>Исправить оценку</button>
    ${card.lastReview.canUndo ? `<button class="button outline" type="button" data-action="card-undo-open"${disabled}>Отменить оценку</button>` : ''}
  </div>`;
}

function cardReviewHistory(active, open) {
  const reviewed = active.data?.cards.filter(card => card.lastReview)
    .sort((left, right) => Date.parse(right.lastReview.reviewedAt) - Date.parse(left.lastReview.reviewedAt));
  if (!reviewed?.length) return '';
  return `<details class="card-history" id="card-review-history"${open ? ' open' : ''}>
    <summary>Последние оценки карточек</summary>
    <ul class="card-history-list">
      ${reviewed.map(card => `<li data-review-card="${escape(card.id)}">
        <p><strong>${cardText(card.prompt)}</strong></p>
        <p>Последняя оценка «${escape(cardRatings[card.lastReview.rating])}» · ${cardTime(card.lastReview.reviewedAt)}</p>
        <p>${card.available ? 'Повтор доступен с' : 'Следующий повтор'} ${cardTime(card.dueAt)}</p>
        ${cardHistoryActions(active, card)}
      </li>`).join('')}
    </ul>
  </details>`;
}

function renderCards(active, focusSelector) {
  if (cardsView !== active) return;
  const panel = main.querySelector('#cards');
  const restoreFocus = focusSelector && panel.contains(document.activeElement);
  const historyOpen = panel.querySelector('#card-review-history')?.open ?? true;
  panel.innerHTML = `${active.notice ? `<p class="card-notice" id="card-notice" role="status" tabindex="-1">${escape(active.notice)}</p>` : ''}
    ${active.error ? `<p class="form-error" id="card-error" role="alert" tabindex="-1">${escape(active.error)}</p>` : ''}
    ${cardContent(active)}${cardReviewHistory(active, historyOpen)}`;
  if (active.correction?.request || active.undo?.request) {
    panel.querySelectorAll('[data-action="card-rate"], [data-action="card-reveal"], [data-action="cards-load"]')
      .forEach(button => button.setAttribute('aria-disabled', 'true'));
  }
  const card = panel.querySelector('#card-prompt') && availableCards(active)[0];
  const timerKey = card && JSON.stringify([active.data.attemptContext, card.id, card.revision, card.contentVersion]);
  if (timerKey !== active.timerKey) {
    active.timer?.close();
    active.timer = null;
    active.timerKey = timerKey;
  }
  if (card && !active.busy && !active.review && !active.correction && !active.undo) {
    if (active.timer) active.timer.resume();
    else active.timer = mountAnswerTimer(panel, panel);
  } else {
    active.timer?.pause();
  }
  if (restoreFocus) panel.querySelector(focusSelector)?.focus();
}

async function loadCards(active, focusSelector) {
  if (cardsView !== active) return;
  active.timer?.pause();
  const revealed = active.revealed?.proof;
  active.correction = null;
  active.undo = null;
  active.error = '';
  active.refresh = false;
  try {
    const collection = active.batch?.collectionId;
    const params = new URLSearchParams();
    if (collection) params.set('collectionId', collection);
    if (active.batch?.kind === 'new') params.set('new', '1');
    if (active.batch?.dueOnly) params.set('due', '1');
    const data = await request('cards' + (params.size ? '?' + params : ''));
    if (cardsView !== active) return;
    if (!cardSnapshotMatchesSession(data)) await loadAppSession();
    if (cardsView !== active) return;
    verifyCardSnapshot(data);
    if (active.context && active.context.attemptContext !== data.attemptContext) {
      active.revealed = null;
      active.review = null;
      active.cardIds = null;
      active.ratedInBatch.clear();
    }
    active.data = data;
    active.context = cardContext(data);
    if (active.batch) {
      if (active.cardIds === null) {
        active.cardIds = active.data.cards.filter(card => card.available).slice(0, active.batch.limit).map(card => card.id);
      } else if (availableCards(active).length === 0) {
        active.cardIds = [];
      }
    }
  } catch (error) {
    if (cardsView !== active) return;
    active.data = null;
    active.error = error.status === 404 && active.batch?.collectionId ? 'Подборка карточек не найдена.'
      : 'Не удалось загрузить список карточек. Проверьте связь с NihongoAI и попробуйте ещё раз.';
  }
  if (revealed) {
    const current = active.data && availableCards(active)[0];
    if (current?.id !== revealed.cardId || current.revision !== revealed.revision || current.contentVersion !== revealed.contentVersion) {
      active.revealed = null;
      active.review = null;
    }
  }
  if (active.refresh && cardsView === active) return loadCards(active, focusSelector);
  active.busy = false;
  renderCards(active, active.error ? '#card-error' : focusSelector);
}

function refreshAfterPractice() {
  const active = cardsView;
  if (!active || active.revealed || active.correction || active.undo || active.data?.supported === false) return;
  if (active.busy) {
    active.refresh = true;
    return;
  }
  active.busy = true;
  void loadCards(active);
}

async function submitCardCorrection(form) {
  const active = cardsView;
  if (!active?.correction || active.busy || active.review || active.undo?.request) return;
  const { card, context } = active.correction;
  const rating = new FormData(form).get('rating');
  if (!active.correction.request) {
    if (!Object.hasOwn(cardRatings, rating) || rating === card.lastReview.rating) return;
    active.correction.request = {
      ...cardIdentity(card),
      ...context,
      requestId: crypto.randomUUID(),
      reviewRequestId: card.lastReview.requestId,
      rating,
    };
  }

  active.busy = true;
  active.error = '';
  active.notice = '';
  form.querySelector('fieldset').disabled = true;
  main.querySelectorAll('#cards button').forEach(button => button.setAttribute('aria-disabled', 'true'));
  try {
    const data = await postCard('cards/correct', active.correction.request);
    if (cardsView !== active) return;
    verifyCardSnapshot(context);
    active.correction = null;
    active.notice = `Оценка исправлена. ${data.card.available ? 'Повтор доступен с' : 'Следующий повтор этой карточки'} ${cardTime(data.card.dueAt)}.`;
  } catch (error) {
    if (cardsView !== active) return;
    if (error.status !== 409) {
      active.busy = false;
      active.error = 'Не удалось подтвердить исправление оценки. Повторите отправку.';
      renderCards(active, '#card-error');
      return;
    }
    active.correction = null;
    active.notice = cardConflictMessage(error,
      'Последняя оценка или содержание карточки изменились. Проверьте текущую оценку и срок повторения.');
  }
  await loadCards(active, '#card-notice');
}

async function submitCardUndo() {
  const active = cardsView;
  if (!active?.undo || active.busy || active.review || active.correction?.request) return;
  const { card, context } = active.undo;
  active.undo.request ??= {
    ...cardIdentity(card), ...context, reviewRequestId: card.lastReview.requestId, requestId: crypto.randomUUID(),
  };
  active.busy = true;
  active.error = '';
  active.notice = '';
  main.querySelectorAll('#cards button').forEach(button => button.setAttribute('aria-disabled', 'true'));
  try {
    await postCard('cards/undo', active.undo.request);
    if (cardsView !== active) return;
    verifyCardSnapshot(context);
    if (active.ratedInBatch.delete(card.id)) active.cardIds.unshift(card.id);
    active.revealed = null;
    active.notice = 'Оценка отменена. Прежнее расписание восстановлено.';
  } catch (error) {
    if (cardsView !== active) return;
    if (error.status !== 409) {
      active.busy = false;
      active.error = 'Не удалось подтвердить отмену оценки. Повторите отправку.';
      renderCards(active, '#card-error');
      return;
    }
    active.notice = cardConflictMessage(error, 'Оценка, расписание или содержание карточки изменились. Проверьте текущий срок.');
  }
  active.undo = null;
  await loadCards(active, '#card-notice');
}

async function handleCards(control) {
  const active = cardsView;
  if (!active || active.busy || active.correction?.request || active.undo?.request) return;
  const { action, rating } = control.dataset;
  if (action === 'card-undo-open' || action === 'card-undo-cancel') {
    if (active.review) return;
    const cardId = control.closest('[data-review-card]').dataset.reviewCard;
    const card = active.data.cards.find(card => card.id === cardId && card.lastReview?.canUndo);
    if (!card) return;
    active.correction = null;
    active.undo = action === 'card-undo-open' ? { card, context: active.context, request: null } : null;
    renderCards(active, active.undo ? '#card-undo-submit' :
      `[data-review-card="${CSS.escape(cardId)}"] [data-action="card-undo-open"]`);
    return;
  }
  if (action === 'card-correct-open' || action === 'card-correct-cancel') {
    if (active.review) return;
    const cardId = control.closest('[data-review-card]').dataset.reviewCard;
    const card = active.data.cards.find(card => card.id === cardId && card.lastReview);
    if (!card) return;
    active.undo = null;
    active.correction = action === 'card-correct-open' ? { card, context: active.context, request: null } : null;
    renderCards(active, active.correction ? '#card-correction-form input:checked' :
      `[data-review-card="${CSS.escape(cardId)}"] [data-action="card-correct-open"]`);
    return;
  }
  active.busy = true;
  main.querySelectorAll('#cards button').forEach(button => button.setAttribute('aria-disabled', 'true'));
  if (action === 'cards-load') {
    await loadCards(active, 'button');
    return;
  }

  const [card] = availableCards(active);
  const revealing = action === 'card-reveal';
  const { sessionBudget } = route;
  const snapshot = revealing ? { ...cardIdentity(card), ...active.context } : active.revealed.proof;
  active.error = '';
  active.notice = '';
  if (!revealing && !active.review) {
    active.correction = null;
    active.undo = null;
    active.review = {
      ...snapshot,
      requestId: crypto.randomUUID(),
      rating,
      activeReviewMs: active.timer?.take(),
      ...(active.batch?.kind === 'new' ? { newPractice: true } : {}),
    };
  }
  active.timer?.pause();

  try {
    const body = revealing ? snapshot : active.review;
    const data = await postCard(revealing ? 'cards/reveal' : 'cards/review', body);
    if (cardsView !== active) return;
    verifyCardSnapshot(body);
    if (revealing) {
      active.revealed = { ...data, proof: snapshot };
    } else {
      if (body.profileId === active.sessionProfile) recordSessionAnswer(sessionBudget, body.profileId, body.cardId);
      if (active.batch) {
        active.ratedInBatch.add(body.cardId);
        active.cardIds = active.cardIds.filter(id => id !== body.cardId);
      }
      active.revealed = null;
      active.review = null;
      active.correction = null;
      active.undo = null;
      active.notice = `Оценка сохранена. Следующий повтор этой карточки ${cardTime(data.card.dueAt)}.`;
      await loadCards(active, '#card-notice');
      return;
    }
  } catch (error) {
    if (cardsView !== active) return;
    if (error.status === 409) {
      active.revealed = null;
      active.review = null;
      active.correction = null;
      active.undo = null;
      active.notice = cardConflictMessage(error, active.batch?.kind === 'new'
        ? error.message : 'Расписание или содержание карточки изменилось.');
      await loadCards(active, '#card-notice');
      return;
    }
    active.error = revealing ? 'Не удалось показать ответ. Попробуйте ещё раз.' :
      'Не удалось подтвердить сохранение оценки. Повторите отправку.';
  }
  if (active.refresh && !active.revealed && cardsView === active) {
    await loadCards(active, 'button');
    return;
  }
  active.busy = false;
  renderCards(active, active.error ? '#card-error' : '#card-answer');
}

function cardLibraryPage() {
  return `<header class="page-heading card-library-heading">
    <h1 tabindex="-1">Карточки</h1>
    ${button('#/cards/candidates', 'Кандидаты', 'outline')}
  </header>
  <div id="card-library">
    <p id="card-library-notice" class="card-notice" role="status" tabindex="-1"></p>
    <p id="card-library-error" class="form-error" role="alert" tabindex="-1"></p>
    <section id="card-library-list" aria-label="Список карточек">
      <div class="card-library-toolbar">
        <form id="card-search-form" role="search">
          <label for="card-search">Поиск карточек</label>
          <div class="card-search-controls">
            <input id="card-search" name="q" type="search" maxlength="200" placeholder="По-русски или по-японски">
            <button type="submit" class="button outline">Найти</button>
          </div>
          ${cardFilterControls(course.lessons, escape)}
        </form>
        <button type="button" class="button primary" data-action="card-library-create">Создать карточку</button>
      </div>
      <div id="card-collection-controls"></div>
      <p id="card-library-count" class="sr-only" role="status"></p>
      <div id="card-library-results"></div>
    </section>
    <div id="card-library-workflow" hidden></div>
  </div>`;
}

function managedCardStatus(card) {
  if (card.paused) return '<span class="card-state">На паузе</span>';
  if (card.available) return '<span class="card-state ready">К повторению</span>';
  return `<span class="card-state">Следующий повтор ${cardTime(card.dueAt)}</span>`;
}

function managedLessonTitle(lessonId) {
  return course.lessons.find(lesson => lesson.id === lessonId)?.title;
}

function managedCardContext(card) {
  const origin = { anki: 'Из Anki', course: 'Из урока', manual: 'Своя карточка' }[card.origin];
  return [origin, managedLessonTitle(card.linkedLessonId ?? card.lessonId), card.sourceLabel]
    .filter(Boolean).join(' · ');
}

function cardLibraryResults(active) {
  if (!active.loaded) return active.busy ? '<p role="status">Загружаем карточки…</p>' : '';
  if (!active.cards.length) {
    return `<p role="status">${Object.keys(active.filter).length ? 'По этому запросу ничего не найдено.' : 'Карточек пока нет.'}</p>`;
  }
  return `<ul class="managed-cards">${active.cards.map(card => {
    const context = managedCardContext(card);
    return `<li class="memory-card" data-managed-card="${escape(card.id)}">
      ${managedCardStatus(card)}
      <h2 class="managed-card-prompt" tabindex="-1">${cardText(card.prompt)}</h2>
      ${context ? `<p class="meta">${escape(context)}</p>` : ''}
      <div class="actions">
        ${card.paused ? '' : '<button type="button" class="button primary" data-action="card-library-early">Повторить сейчас</button>'}
        <button type="button" class="button outline" data-action="card-library-open">Редактировать</button>
        <button type="button" class="button outline" data-action="card-library-${card.paused ? 'resume' : 'pause'}">
          ${card.paused ? 'Возобновить' : 'Поставить на паузу'}</button>
      </div>
    </li>`;
  }).join('')}</ul>${active.hasMore
    ? '<button type="button" class="button outline card-library-more" data-action="card-library-more">Ещё карточки</button>' : ''}`;
}

function cardTextVersions(screen) {
  const previous = screen.versions?.filter(version => version.contentVersion !== screen.card.contentVersion);
  if (!previous?.length) return '';
  return `<details class="card-history" id="card-text-versions"${screen.historyOpen ? ' open' : ''}>
    <summary>Предыдущие версии</summary>
    <ol class="card-history-list">${previous.map(version => {
      const context = [managedLessonTitle(version.linkedLessonId), version.sourceLabel].filter(Boolean).join(' · ');
      const { prompt, answer } = cardEditorFaces(version);
      const metadata = [cardTypes.find(({ key }) => key === version.cardType)?.label,
        version.direction !== 'custom' && cardDirections.find(({ key }) => key === version.direction)?.label].filter(Boolean);
      return `<li>
        <p>${cardTime(version.createdAt)}${context ? ` · ${escape(context)}` : ''}</p>
        ${metadata.length ? `<p class="meta">${escape(metadata.join(' · '))}</p>` : ''}
        <p class="managed-card-prompt"><strong>${escape(prompt)}</strong> ${cardText(version.prompt)}</p>
        <p class="managed-card-prompt"><strong>${escape(answer)}</strong> ${cardText(version.answer)}</p>
        ${cardDetails(version.details)}
        ${screen.stale ? '' : `<button type="button" class="button outline" data-action="card-library-restore"
          data-version="${escape(version.contentVersion)}">Восстановить как новую версию</button>`}
      </li>`;
    }).join('')}</ol>
  </details>`;
}

const directionalCardType = type => type === 'text' || type === 'sentence-translation';
const reversibleCard = card => directionalCardType(card?.cardType ?? 'text') &&
  ['ja-ru', 'ru-ja'].includes(card?.direction);
const clozeEditorHint = 'Обозначьте пропуск, например ＿＿. В ответе укажите, чем его заполнить.';
const cardTypeFaces = {
  'kanji-reading': ['Кандзи', 'Чтение', 'Запишите знак или слово с кандзи.'],
  'kanji-meaning': ['Кандзи', 'Значение', 'Запишите знак, значение которого нужно вспомнить.'],
  'kanji-writing': ['Подсказка к записи', 'Кандзи', 'Укажите значение и, если нужно, чтение.'],
  cloze: ['Фраза с пропуском', 'Ответ для пропуска'],
  grammar: ['Условие', 'Грамматическая форма', 'Опишите задачу или дайте фразу с пропуском.'],
  'sentence-translation': ['Исходное предложение', 'Перевод', 'Укажите фразу для перевода.'],
  error: ['Фраза с ошибкой', 'Исправленная фраза', 'Предложите найти и исправить ошибку.'],
  'similar-words': ['Слова для сравнения', 'Различие между словами', 'Укажите слова и ситуацию, если она важна.'],
  naturalness: ['Фраза для оценки', 'Естественный вариант', 'Укажите исходную фразу и контекст.'],
};

function cardEditorFaces({ cardType = 'text', direction = 'custom' } = {}) {
  const [prompt, answer, hint = ''] = cardTypeFaces[cardType] ?? ['Вопрос', 'Ответ'];
  if (!directionalCardType(cardType)) return { prompt, answer, hint };
  if (direction === 'ja-ru') return { prompt: 'Японский текст', answer: 'Русский перевод', hint };
  if (direction === 'ru-ja') return { prompt: 'Русский текст', answer: 'Японский перевод', hint };
  return { prompt, answer, hint };
}

function cardEditorDetails(screen, details) {
  const open = screen.detailsOpen ?? cardDetailFields.some(({ key }) => details[key]);
  return `<details id="card-editor-details"${open ? ' open' : ''}>
    <summary>Дополнительные поля</summary>
    <div class="managed-card-form">${cardDetailFields.map(({ key, label, maxLength }) => {
      const id = 'card-editor-detail-' + key;
      const name = 'detail-' + key;
      const value = details[key] ?? '';
      const control = key === 'level'
        ? `<select id="${id}" name="${name}"><option value="">Не указан</option>
          ${cardLevels.map(level => `<option value="${level}"${value === level ? ' selected' : ''}>${level}</option>`).join('')}</select>`
        : maxLength > 300
          ? `<textarea id="${id}" name="${name}" rows="2" maxlength="${maxLength}">\n${escape(value)}</textarea>`
          : `<input id="${id}" name="${name}" type="text" maxlength="${maxLength}" value="${escape(value)}">`;
      return `<label for="${id}">${escape(label)}</label>${control}`;
    }).join('')}</div>
  </details>`;
}

function cardEditor(screen) {
  const draft = screen.draft ?? screen.card ?? {};
  const { cardType = 'text', direction = 'custom', details = {} } = draft;
  const { prompt, answer, hint } = cardEditorFaces(draft);
  return `<section class="memory-card managed-card-workflow" aria-labelledby="card-workflow-title">
    <h2 id="card-workflow-title" tabindex="-1">${screen.card ? 'Редактировать карточку' : screen.reverseOf ? 'Новая обратная карточка' : 'Создать карточку'}</h2>
    ${screen.card ? `<p class="meta">${escape(managedCardContext(screen.card))}</p>` : ''}
    ${screen.reverseOf ? '<p class="meta">У обратной карточки будет своё расписание повторений.</p>' : ''}
    <form id="card-editor-form" class="managed-card-form">
      <label for="card-editor-type">Тип карточки</label>
      <select id="card-editor-type" name="cardType">
        ${cardTypes.filter(({ key }) => !screen.card || direction === 'custom' || directionalCardType(key))
          .map(({ key, label }) => `<option value="${key}"${key === cardType ? ' selected' : ''}>${escape(label)}</option>`).join('')}
      </select>
      <label for="card-editor-direction">Направление</label>
      <select id="card-editor-direction" name="direction"${screen.card || !directionalCardType(cardType) ? ' disabled' : ''}>
        ${cardDirections.map(({ key, label }) => `<option value="${key}"${key === direction ? ' selected' : ''}>${escape(label)}</option>`).join('')}
      </select>
      <label for="card-editor-prompt" data-card-face-label="prompt">${escape(prompt)}</label>
      <p class="meta" id="card-editor-prompt-hint"${cardType === 'cloze' ? '' : ' hidden'}>${cardType === 'cloze' ? clozeEditorHint : ''}</p>
      <textarea id="card-editor-prompt" name="prompt" rows="3" maxlength="2000" placeholder="${escape(hint)}"
        aria-describedby="card-editor-prompt-hint" required>\n${escape(draft.prompt ?? '')}</textarea>
      <label for="card-editor-answer" data-card-face-label="answer">${escape(answer)}</label>
      <textarea id="card-editor-answer" name="answer" rows="3" maxlength="6000" required>\n${escape(draft.answer ?? '')}</textarea>
      <label for="card-editor-lesson">Связанный урок</label>
      <select id="card-editor-lesson" name="linkedLessonId">
        <option value="">Без урока</option>
        ${course.lessons.map(lesson => `<option value="${escape(lesson.id)}"${draft.linkedLessonId === lesson.id ? ' selected' : ''}>
          ${escape(lesson.title)}</option>`).join('')}
      </select>
      <label for="card-editor-source">Источник <span class="meta">(необязательно)</span></label>
      <input id="card-editor-source" name="sourceLabel" type="text" maxlength="300" value="${escape(draft.sourceLabel ?? '')}">
      ${cardEditorDetails(screen, details)}
      <div class="actions">
        ${screen.stale
          ? `<button type="button" class="button primary" data-action="card-library-reload">${screen.card ? 'Загрузить текущую версию' : 'Проверить профиль'}</button>`
          : '<button type="submit" class="button primary">Сохранить</button>'}
        ${!screen.stale && screen.savedDraft ?
          '<button type="button" class="button outline" data-action="card-library-draft">Вернуть черновик</button>' : ''}
        ${!screen.stale && reversibleCard(screen.card) ?
          '<button type="button" class="button outline" data-action="card-library-reverse">Создать обратную карточку</button>' : ''}
        <button type="button" class="button outline" data-action="card-library-cancel">Отмена</button>
      </div>
    </form>
    ${cardTextVersions(screen)}
  </section>`;
}

function earlyCardReview(active) {
  const { card, answer, details } = active.screen;
  return `<section class="memory-card managed-card-workflow" aria-labelledby="card-workflow-title">
    <h2 id="card-workflow-title">Повторение карточки</h2>
    ${cardReviewFormat(card)}
    <h3 class="managed-card-prompt">${cardText(card.prompt)}</h3>
    <div class="feedback" id="managed-card-answer" tabindex="-1">
      <p class="feedback-title">Ответ</p>
      <p class="managed-card-prompt">${cardText(answer)}</p>
      ${cardDetails(details)}
    </div>
    ${active.pending ? `<button type="button" class="button primary" data-action="card-library-rate"
      data-rating="${escape(active.pending.rating)}">Повторить отправку оценки «${cardRatings[active.pending.rating]}»</button>`
      : ratingButtons('card-library-rate')}
    <div class="actions"><button type="button" class="button outline" data-action="card-library-cancel">Отмена</button></div>
  </section>`;
}

function renderCardLibrary(active, focus) {
  if (cardLibrary !== active) return;
  const panel = main.querySelector('#card-library');
  const restoreFocus = focus && panel.contains(document.activeElement);
  const workflow = panel.querySelector('#card-library-workflow');
  panel.querySelector('#card-library-notice').innerHTML = active.notice;
  panel.querySelector('#card-library-error').textContent = active.error;
  panel.querySelector('#card-library-list').hidden = Boolean(active.screen) || active.unsupported === true;
  panel.querySelector('#card-library-count').textContent = active.cards.length ? `Показано карточек ${format(active.cards.length)}.` : '';
  panel.querySelector('#card-library-results').innerHTML = cardLibraryResults(active);
  workflow.hidden = !active.screen;
  workflow.innerHTML = !active.screen ? '' : active.screen.mode === 'review' ? earlyCardReview(active) : cardEditor(active.screen);
  panel.querySelectorAll('button[aria-disabled="true"]').forEach(button => button.removeAttribute('aria-disabled'));
  const collectionSelect = panel.querySelector('#card-collection-select');
  collectionSelect?.removeAttribute('aria-disabled');
  if (restoreFocus) (panel.querySelector(focus) ?? panel.querySelector('#card-search')).focus();
}

function setCardLibraryBusy(active) {
  active.busy = true;
  main.querySelectorAll('#card-library button').forEach(button => button.setAttribute('aria-disabled', 'true'));
  main.querySelectorAll('#card-editor-form textarea, #card-editor-form input').forEach(input => { input.readOnly = true; });
  main.querySelectorAll('#card-editor-form select').forEach(select => { select.disabled = true; });
  main.querySelector('#card-collection-select')?.setAttribute('aria-disabled', 'true');
}

async function loadCardLibrary(active, { append = false, focus } = {}) {
  const offset = append ? active.cards.length : 0;
  if (cardLibrary !== active) return;
  setCardLibraryBusy(active);
  if (!active.loaded) main.querySelector('#card-library-results').innerHTML = cardLibraryResults(active);
  try {
    const params = new URLSearchParams({ ...active.filter, offset, limit: 30 });
    const result = await request('cards/editor?' + params);
    if (cardLibrary !== active) return;
    if (!cardSnapshotMatchesSession(result)) await loadAppSession();
    if (cardLibrary !== active) return;
    verifyCardSnapshot(result);
    if (append && result.attemptContext !== active.context?.attemptContext) return loadCardLibrary(active, { focus: '#card-search' });
    const refreshCollections = active.collectionContext && active.collectionContext.attemptContext !== result.attemptContext;
    if (refreshCollections) retainCardCollectionDraft(active);
    const { cards, hasMore } = result;
    active.cards = append ? [...active.cards, ...cards] : cards;
    active.context = cardContext(result);
    active.hasMore = hasMore;
    active.loaded = true;
    if (refreshCollections) {
      active.collectionContext = null;
      active.collections = null;
      renderCardCollections(active);
      if (await loadCardCollections(active)) return loadCardLibrary(active, { focus });
    } else if (!active.collections) {
      void loadCardCollections(active);
    }
  } catch (error) {
    active.unsupported = error.status === 501;
    active.error = error.status ? error.message : 'Не удалось загрузить карточки. Попробуйте ещё раз.';
    focus = '#card-library-error';
  }
  active.busy = false;
  renderCardLibrary(active, focus);
}

function renderCardCollections(active, focus) {
  if (cardLibrary !== active) return;
  const controls = main.querySelector('#card-collection-controls');
  controls.innerHTML = collectionControls(active, escape);
  if (active.collectionContext && retainedCardCollections.has(active.collectionContext.profileId)) {
    controls.querySelector('#card-collection-form .actions')?.insertAdjacentHTML('beforeend',
      '<button type="button" class="button outline" data-action="card-collection-draft">Вернуть черновик подборки</button>');
  }
  if (focus) controls.querySelector(focus)?.focus();
}

async function loadCardCollections(active) {
  try {
    const result = await request('cards/collections');
    if (cardLibrary !== active) return false;
    if (!cardSnapshotMatchesSession(result)) await loadAppSession();
    if (cardLibrary !== active) return;
    verifyCardSnapshot(result);
    const { collections } = result;
    const synchronizing = Boolean(active.collectionId);
    active.collections = collections;
    active.collectionContext = cardContext(result);
    if (synchronizing) applyCardCollectionSelection(active, collections.find(item => item.id === active.collectionId));
    renderCardCollections(active);
    return synchronizing;
  } catch { /* The existing library and its ad hoc search are available independently. */ }
  return false;
}

function applyCardCollectionSelection(active, collection) {
  active.collectionId = collection?.id ?? '';
  active.filter = collection?.filter ?? {};
  applyCardFilter(main.querySelector('#card-search-form'), active.filter);
}

function retainCardCollectionDraft(active) {
  const profileId = active?.collectionContext?.profileId;
  const form = main.querySelector('#card-collection-form');
  if (!profileId || !form) return;
  const selected = active.collections.find(item => item.id === active.collectionId);
  const name = form.elements.name.value.trim();
  const filter = readCardFilter(main.querySelector('#card-search-form'));
  const currentFilter = selected?.filter ?? {};
  if (name === (selected?.name ?? '') &&
      Object.keys({ ...filter, ...currentFilter }).every(key => filter[key] === currentFilter[key])) return;
  const previous = retainedCardCollections.get(profileId);
  const pending = active.pendingCollection ??
    (previous?.pending?.signature === JSON.stringify([name, filter]) ? previous.pending : null);
  if (selected || name) retainedCardCollections.set(profileId, { selection: selected?.id, name, filter, pending });
}

function restoreCardCollectionDraft(active) {
  if (!active || active.busy || !active.collectionContext || !cardSnapshotMatchesSession(active.collectionContext)) return;
  const { profileId } = active.collectionContext;
  const draft = retainedCardCollections.get(profileId);
  if (!draft) return;
  const selected = active.collections.find(item => item.id === draft.selection);
  if (draft.selection && !selected) {
    active.error = 'Подборка из черновика больше недоступна.';
    renderCardLibrary(active, '#card-library-error');
    return;
  }
  retainedCardCollections.delete(profileId);
  active.collectionId = selected?.id ?? '';
  active.filter = draft.filter;
  active.pendingCollection = draft.pending;
  renderCardCollections(active, '#card-collection-name');
  main.querySelector('#card-collection-name').value = draft.name;
  applyCardFilter(main.querySelector('#card-search-form'), draft.filter);
  void loadCardLibrary(active, { focus: '#card-collection-name' });
}

function chooseCardCollection(active, id) {
  if (active.busy) return;
  const collection = active.collections.find(item => item.id === id);
  active.collectionId = collection?.id ?? '';
  active.pendingCollection = null;
  renderCardCollections(active, '#card-collection-select');
  if (!collection) return;
  applyCardCollectionSelection(active, collection);
  active.notice = '';
  active.error = '';
  void loadCardLibrary(active, { focus: '#card-collection-select' });
}

async function saveCardCollection(active, action, form) {
  if (!active?.collectionContext || active.busy) return;
  const selected = active.collections.find(item => item.id === active.collectionId);
  if (action === 'remove' && !selected) return;
  const filter = readCardFilter(main.querySelector('#card-search-form'));
  const name = form.elements.name.value.trim();
  if (action === 'save' && !name) {
    form.elements.name.focus();
    return;
  }
  const signature = JSON.stringify([name, filter]);
  const pendingId = active.pendingCollection?.signature === signature ? active.pendingCollection.id : undefined;
  const id = selected?.id ?? pendingId ?? crypto.randomUUID();
  const context = active.collectionContext;
  const data = action === 'remove' ? { ...context, action, id, revision: selected.revision }
    : { ...context, action, id, revision: selected?.revision, name, filter };
  active.pendingCollection = selected ? null : { id, signature };
  active.notice = '';
  active.error = '';
  setCardLibraryBusy(active);
  try {
    const { collection, removed } = await postCard('cards/collections', data);
    if (cardLibrary !== active) return;
    verifyCardSnapshot(context);
    active.pendingCollection = null;
    if (collection) {
      active.collections = selected ? active.collections.map(item => item.id === collection.id ? collection : item)
        : [...active.collections.filter(item => item.id !== collection.id), collection];
      applyCardCollectionSelection(active, collection);
      active.notice = 'Подборка сохранена.';
    } else {
      active.collections = active.collections.filter(item => item.id !== removed);
      active.collectionId = '';
      active.notice = 'Подборка удалена.';
    }
    renderCardCollections(active, '#card-collection-select');
    await loadCardLibrary(active, { focus: '#card-collection-select' });
  } catch (error) {
    if (cardLibrary !== active) return;
    active.error = error.status ? error.message : 'Не удалось сохранить изменение подборки. Попробуйте ещё раз.';
    if (error.status === 409) {
      retainCardCollectionDraft(active);
      active.pendingCollection = null;
      if (await loadCardCollections(active)) return loadCardLibrary(active, { focus: '#card-library-error' });
      if (cardLibrary !== active) return;
    }
    active.busy = false;
    renderCardLibrary(active, '#card-library-error');
  }
}

function managedCardFocus(card) {
  return card ? `[data-managed-card="${CSS.escape(card.id)}"] .managed-card-prompt`
    : '[data-action="card-library-create"]';
}

function cardIdentity(card) {
  return { cardId: card.id, revision: card.revision, contentVersion: card.contentVersion };
}

function cardContext({ profileId, attemptContext }) {
  return { profileId, attemptContext };
}

function cardSnapshotMatchesSession(snapshot) {
  return snapshot.supported === false || (Boolean(snapshot.profileId) &&
    snapshot.profileId === offline.profileId && snapshot.attemptContext === attemptContext);
}

function verifyCardSnapshot(snapshot) {
  if (!cardSnapshotMatchesSession(snapshot)) {
    throw Object.assign(new Error('Профиль или список карточек изменился. Откройте карточку заново.'),
      { status: 409, code: 'stale_session' });
  }
}

function cardConflictMessage(error, fallback) {
  return error.code === 'stale_session' ? error.message : fallback;
}

function postCard(path, body, signal) {
  return request(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
}

function editorDraft(form) {
  const values = new FormData(form);
  const cardType = values.get('cardType');
  const direction = directionalCardType(cardType) ? form.elements.direction.value : 'custom';
  const details = Object.fromEntries(cardDetailFields.flatMap(({ key }) => {
    const value = values.get('detail-' + key)?.trim();
    return value ? [[key, value]] : [];
  }));
  return { prompt: values.get('prompt'), answer: values.get('answer'),
    linkedLessonId: values.get('linkedLessonId') || null, sourceLabel: values.get('sourceLabel').trim() || null,
    cardType, direction, details };
}

function syncCardEditorFaces(form, screen) {
  const { cardType, direction } = form.elements;
  const directional = directionalCardType(cardType.value);
  if (!directional) direction.value = 'custom';
  direction.disabled = Boolean(screen.card) || !directional;
  const { prompt, answer, hint } = cardEditorFaces({ cardType: cardType.value, direction: direction.value });
  form.querySelector('[data-card-face-label="prompt"]').textContent = prompt;
  form.querySelector('[data-card-face-label="answer"]').textContent = answer;
  form.elements.prompt.placeholder = hint;
  const note = form.querySelector('#card-editor-prompt-hint');
  note.hidden = cardType.value !== 'cloze';
  note.textContent = note.hidden ? '' : clozeEditorHint;
}

function captureCardEditor(screen, form) {
  screen.draft = editorDraft(form);
  screen.detailsOpen = form.querySelector('#card-editor-details').open;
}

function retainCardEditor(active) {
  const screen = active?.screen;
  if (screen?.mode !== 'edit' || !screen.context?.profileId) return;
  const form = main.querySelector('#card-editor-form');
  if (form && !active.busy) captureCardEditor(screen, form);
  screen.stale = true;
  retainedCardEditors.set(screen.context.profileId, { screen, pending: active.pending });
}

async function openManagedCard(active, card, action) {
  const reloading = action === 'reload';
  const screen = active.screen;
  const context = reloading ? screen.context : active.context;
  if (reloading) captureCardEditor(screen, main.querySelector('#card-editor-form'));
  setCardLibraryBusy(active);
  active.error = '';
  active.notice = '';
  if (!reloading) active.pending = null;
  let focus = '#card-editor-prompt';
  try {
    if (action === 'early') {
      const { answer, details } = await postCard('cards/reveal', { ...cardIdentity(card), ...context, early: true });
      if (cardLibrary !== active) return;
      verifyCardSnapshot(context);
      active.screen = { mode: 'review', card, context, answer, details };
      focus = '#managed-card-answer';
    } else {
      const path = card ? 'cards/editor?' + new URLSearchParams({ cardId: card.id }) : 'cards/editor?limit=1';
      const details = await request(path);
      if (cardLibrary !== active) return;
      if (reloading && !cardSnapshotMatchesSession(details)) await loadAppSession();
      if (cardLibrary !== active) return;
      verifyCardSnapshot(details);
      if (details.profileId !== context.profileId || (!reloading && details.attemptContext !== context.attemptContext)) {
        verifyCardSnapshot(context);
      }
      if (reloading && active.pending) {
        const { body, requestId } = active.pending;
        try {
          await postCard('cards/editor', { ...body, ...cardContext(details), requestId, receiptOnly: true });
          if (cardLibrary !== active) return;
          verifyCardSnapshot(details);
          active.pending = null;
          active.screen = null;
          active.notice = editorNotices[body.action];
          return loadCardLibrary(active, { focus: '#card-library-notice' });
        } catch (error) {
          if (error.status !== 409 || error.code === 'stale_session') throw error;
          active.pending = null;
        }
      }
      if (card) {
        active.screen = { mode: 'edit', card: details.card, versions: details.versions, context: cardContext(details),
          ...(reloading ? { savedDraft: screen.savedDraft ?? screen.draft } : {}) };
      } else {
        if (screen.reverseOf && screen.context.attemptContext !== details.attemptContext) screen.reverseOf.stale = true;
        screen.context = cardContext(details);
        screen.stale = false;
      }
    }
  } catch (error) {
    if (cardLibrary !== active) return;
    active.error = error.status ? error.message : 'Не удалось открыть карточку. Попробуйте ещё раз.';
    if (!reloading && (error.status === 409 || error.status === 404)) {
      return loadCardLibrary(active, { focus: '#card-library-error' });
    }
    focus = '#card-library-error';
  }
  active.busy = false;
  renderCardLibrary(active, focus);
}

const editorNotices = {
  create: 'Карточка создана.', edit: 'Карточка сохранена.', pause: 'Карточка поставлена на паузу.',
  resume: 'Повторение карточки возобновлено.', 'restore-version': 'Предыдущий текст сохранён как новая версия.',
};

async function saveManagedCard(active, body, review = false) {
  const context = active.screen?.context ?? active.context;
  body = { ...context, ...body };
  const signature = JSON.stringify(body);
  if (active.pending?.signature !== signature) active.pending = { signature, body, requestId: crypto.randomUUID(), rating: body.rating };
  setCardLibraryBusy(active);
  active.error = '';
  active.notice = '';
  try {
    const { card } = await postCard(review ? 'cards/review' : 'cards/editor', { ...body, requestId: active.pending.requestId });
    if (cardLibrary !== active) return;
    verifyCardSnapshot(body);
    active.pending = null;
    active.screen = null;
    active.notice = review ? `Оценка сохранена. Следующий повтор ${cardTime(card.dueAt)}.` : editorNotices[body.action];
    await loadCardLibrary(active, { focus: '#card-library-notice' });
    return;
  } catch (error) {
    if (cardLibrary !== active) return;
    active.error = error.status ? error.message : 'Не удалось подтвердить сохранение. Попробуйте ещё раз.';
    if (error.status === 409 || error.status === 404) {
      if (active.screen?.mode === 'edit' && (active.screen.card || error.code === 'stale_session')) {
        active.screen.stale = true;
        if (error.code === 'stale_session') {
          await loadAppSession().catch(() => {});
          if (cardLibrary !== active) return;
        } else {
          active.pending = null;
          active.error = 'Карточка изменилась. Загрузите текущую версию перед сохранением.';
        }
      } else {
        active.pending = null;
        active.screen = null;
        await loadCardLibrary(active, { focus: '#card-library-error' });
        return;
      }
    }
  }
  active.busy = false;
  renderCardLibrary(active, '#card-library-error');
}

function handleCardLibrary(control) {
  const active = cardLibrary;
  if (!active || active.busy) return;
  const action = control.dataset.action.slice('card-library-'.length);
  const id = control.closest('[data-managed-card]')?.dataset.managedCard;
  const card = active.screen?.card ?? active.cards.find(item => item.id === id);
  switch (action) {
    case 'create':
      if (!active.context) break;
      active.screen = { mode: 'edit', context: active.context };
      active.pending = null;
      active.error = '';
      active.notice = '';
      renderCardLibrary(active, '#card-editor-prompt');
      break;
    case 'cancel':
      if (active.screen?.fromLibrary) {
        location.hash = active.screen.fromLibrary.href;
        break;
      }
      if (active.screen?.reverseOf) {
        active.screen = active.screen.reverseOf;
        active.pending = null;
        active.error = '';
        renderCardLibrary(active, '[data-action="card-library-reverse"]');
        break;
      }
      active.screen = null;
      active.pending = null;
      active.error = '';
      if (active.loaded) renderCardLibrary(active, managedCardFocus(card));
      else void loadCardLibrary(active, { focus: managedCardFocus(card) });
      break;
    case 'more':
      active.error = '';
      void loadCardLibrary(active, { append: true, focus: `.managed-cards li:nth-child(${active.cards.length + 1}) h2` });
      break;
    case 'open':
    case 'reload':
    case 'early':
      void openManagedCard(active, card, action);
      break;
    case 'draft':
      if (!active.screen?.savedDraft) break;
      active.screen.draft = active.screen.savedDraft;
      active.screen.savedDraft = null;
      renderCardLibrary(active, '#card-editor-prompt');
      break;
    case 'pause':
    case 'resume':
      void saveManagedCard(active, { action, ...cardIdentity(card) });
      break;
    case 'restore': {
      captureCardEditor(active.screen, main.querySelector('#card-editor-form'));
      active.screen.historyOpen = true;
      void saveManagedCard(active, { action: 'restore-version', ...cardIdentity(card), restoreVersion: control.dataset.version });
      break;
    }
    case 'reverse': {
      const source = active.screen;
      if (!reversibleCard(source?.card) || source.stale) break;
      captureCardEditor(source, main.querySelector('#card-editor-form'));
      source.historyOpen = main.querySelector('#card-text-versions')?.open;
      const { prompt, answer, direction } = source.draft;
      active.screen = { mode: 'edit', reverseOf: source, context: source.context, detailsOpen: source.detailsOpen,
        draft: { ...source.draft, prompt: answer, answer: prompt, direction: direction === 'ja-ru' ? 'ru-ja' : 'ja-ru' } };
      active.pending = null;
      active.error = '';
      active.notice = '';
      renderCardLibrary(active, '#card-editor-prompt');
      break;
    }
    case 'rate':
      if (active.screen?.mode === 'review') {
        void saveManagedCard(active, { ...cardIdentity(card), rating: control.dataset.rating, early: true }, true);
      }
      break;
  }
}

const libraryPromptLimit = 'Сократите вопрос до 2000 знаков, чтобы сохранить карточку.';

function libraryIndex(value, minimum = 0) {
  if (typeof value !== 'number' && !/^\d+$/u.test(value)) return undefined;
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= minimum ? number : undefined;
}

function libraryHref(sourceId, { q = '', offset = 0, paragraph, exact = false, anchor, edition, exercise, grammar } = {}) {
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (offset || exact) params.set('offset', offset);
  if (paragraph) params.set('paragraph', paragraph);
  if (anchor) {
    params.set('anchorSha256', anchor.fragmentSha256);
    params.set('anchorPosition', JSON.stringify(anchor.position));
    params.set('reviewRevision', anchor.reviewRevision);
  }
  if (edition) {
    params.set('edition', edition.adaptationRevision);
    params.set('editionSha256', edition.adaptationSha256);
  }
  if (exercise) {
    params.set('exercise', exercise.exerciseId);
    params.set('exerciseVersion', exercise.exerciseVersion);
    if (exercise.after) params.set('exerciseAfter', exercise.after);
    if (exercise.attempt) params.set('exerciseAttempt', exercise.attempt);
  }
  if (grammar) params.set('grammar', grammar);
  return '#/library/' + encodeURIComponent(sourceId) + (params.size ? '?' + params : '');
}

function knowledgeLibraryPage() {
  const { sourceId, q } = route;
  return `${sourceId ? '<a class="text-link back" href="#/library">Все материалы</a>' : ''}
    <header class="page-heading card-library-heading"><h1 id="library-title" tabindex="-1">${sourceId ? 'Материал' : 'Библиотека'}</h1>
      ${sourceId ? '' : `<div class="actions library-header-actions">
        ${button('#/library/personal-lessons', 'Мои уроки', 'outline')}
        ${button('#/library/notes', 'Заметки и закладки', 'outline')}
        ${button('#/library/search', 'Поиск по библиотеке', 'outline')}
        ${button(libraryCourseMaterialsHref(), 'Материалы курса', 'outline')}
        ${button('#/library/grammar', 'Пояснения грамматики', 'outline')}
        ${button('#/library/written-reviews', 'Ответы на разбор', 'outline')}
        ${button('#/library/reading-history', 'История чтения', 'outline')}
        ${button('#/library/offline', 'Сохранённые материалы', 'outline')}
      </div>`}
    </header>
    <div id="knowledge-library">
      <p class="form-error" id="library-error" role="alert" tabindex="-1"></p>
      <p class="form-error" id="library-annotation-error" role="alert" tabindex="-1"></p>
      <p class="card-notice" id="library-annotation-notice" role="status" tabindex="-1"></p>
      ${sourceId ? '<div id="library-offline-controls"></div>' : ''}
      ${sourceId ? '<section id="library-exercises" aria-label="Задания по тексту" hidden></section>' : ''}
      ${sourceId ? `<form id="library-search-form" class="library-search-form" role="search" hidden>
        <label for="library-search">Поиск по документу</label>
        <div class="card-search-controls">
          <input id="library-search" name="q" type="search" maxlength="200" value="${escape(q)}" placeholder="По-русски или по-японски">
          <button type="submit" class="button outline">Найти</button>
        </div>
      </form>` : ''}
      <p class="sr-only" id="library-count" role="status"></p>
      <div id="library-results"></div>
    </div>`;
}

function librarySearchHref(q, kind) {
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (kind && kind !== 'all') params.set('kind', kind);
  return '#/library/search' + (params.size ? '?' + params : '');
}

function librarySearchPage() {
  const { q, kind } = route;
  return `<a class="text-link back" href="#/library">Библиотека</a>
    <header class="page-heading"><h1 id="library-unified-search-title" tabindex="-1">Поиск по библиотеке</h1></header>
    <section class="library-unified-search">
      <form id="library-unified-search-form" class="library-search-form" role="search">
        <label for="library-unified-search-query">Поисковый запрос</label>
        <input id="library-unified-search-query" name="q" type="search" maxlength="200" value="${escape(q)}">
        <label for="library-unified-search-kind">Категория</label>
        <select id="library-unified-search-kind" name="kind">
          ${Object.entries(librarySearchKinds).map(([name, label]) => `<option value="${name}"${name === kind ? ' selected' : ''}>${label}</option>`).join('')}
        </select>
        <div class="actions library-grammar-actions"><button type="submit" class="button primary">Найти</button></div>
      </form>
      <p class="form-error" id="library-unified-search-error" role="alert"></p>
      <div id="library-unified-search-results"></div>
    </section>`;
}

function librarySearchSourceHref(source, anchor) {
  return libraryHref(source.id, anchor ? {
    anchor, exact: true, paragraph: anchor.position.kind === 'docx-paragraph' ? anchor.position.index : undefined,
  } : undefined);
}

function librarySearchItem(kind, item) {
  let title, href, context = '';
  if (kind === 'materials') {
    title = item.source.displayName;
    href = librarySearchSourceHref(item.source, item.anchor);
    if (item.anchor) context = escape(libraryPosition(item.anchor.position));
  } else if (kind === 'notes') {
    title = 'Открыть заметку';
    href = '#/library/notes?' + new URLSearchParams({ id: item.id });
    context = item.source ? cardText(item.source.displayName) : 'Исходный фрагмент недоступен';
    if (item.source && item.anchor) context += ` · <a class="text-link" href="${escape(librarySearchSourceHref(item.source, item.anchor))}">Открыть фрагмент</a>`;
  } else {
    title = item.title;
    href = '#/library/personal-lessons/' + encodeURIComponent(item.id);
    context = [item.folder, ...(item.tags ?? [])].filter(Boolean).map(cardText).join(' · ');
  }
  return `<li class="memory-card library-search-item" data-library-search-item>
    <h3 tabindex="-1"><a class="text-link" href="${escape(href)}">${cardText(title)}</a></h3>
    ${item.excerpt ? `<p class="library-search-excerpt">${cardText(item.excerpt)}</p>` : ''}
    ${context ? `<p class="meta">${context}</p>` : ''}
  </li>`;
}

function renderLibrarySearch(active) {
  if (librarySearchView !== active) return;
  main.querySelector('#library-unified-search-error').textContent = active.error;
  const results = Object.entries(active.results ?? {}).filter(([kind, group]) =>
    group.items.length && Object.hasOwn(librarySearchKinds, kind) && kind !== 'all');
  main.querySelector('#library-unified-search-results').innerHTML = `
    ${results.map(([kind, group]) => `<section class="library-search-group" data-library-search-group="${kind}">
      <h2>${librarySearchKinds[kind]}</h2>
      <ul class="library-fragments">${group.items.map(item => librarySearchItem(kind, item)).join('')}</ul>
      ${group.hasMore && !active.controller ? active.kind === 'all' ?
        `<a class="text-link library-more" href="${escape(librarySearchHref(active.q, kind))}">Все результаты в категории «${librarySearchKinds[kind]}»</a>`
        : '<button type="button" class="button outline library-more" data-action="library-unified-search-more">Ещё результаты</button>' : ''}
    </section>`).join('')}
    ${active.controller ? '<p role="status">Ищем в библиотеке…</p>' :
      active.results && !results.length ? '<p role="status">По этому запросу ничего не найдено.</p>' : ''}
    ${!active.q && !active.error ? '<p class="meta">Введите запрос для поиска по библиотеке.</p>' : ''}
    ${active.error && navigator.onLine ?
      '<button class="button outline library-more" type="button" data-action="library-unified-search-retry">Повторить поиск</button>' : ''}`;
}

function clearLibrarySearch(active) {
  active.controller?.abort();
  Object.assign(active, { controller: null, results: null, error: '' });
}

async function loadLibrarySearch(active, { append = false, focus = false } = {}) {
  if (librarySearchView !== active || active.controller) return;
  const { q, kind, profileId } = active;
  if (!navigator.onLine || !profileId || !q) {
    if (!navigator.onLine || !profileId) active.error = 'Поиск доступен в локальном профиле при подключении к серверу.';
    renderLibrarySearch(active);
    return;
  }
  const offset = append ? active.results?.[kind]?.items.length ?? 0 : 0;
  const params = new URLSearchParams({ q, kind, offset, limit: kind === 'all' ? 3 : 20 });
  const controller = active.controller = new AbortController();
  const current = () => librarySearchView === active && active.controller === controller;
  active.error = '';
  renderLibrarySearch(active);
  try {
    const [sessionProfile, data] = await Promise.all([
      loadAppSession(), request('library/search?' + params, {
        cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
      }),
    ]);
    if (!current()) return;
    if (data.profileId !== profileId || sessionProfile !== profileId || offline.profileId !== profileId) {
      throw Object.assign(new Error('Локальный профиль изменился. Откройте поиск ещё раз.'), { status: 409 });
    }
    const page = data.results?.[kind];
    active.results = append && page ? { [kind]: { ...page, items: [...active.results[kind].items, ...page.items] } } : data.results;
  } catch (error) {
    if (!current()) return;
    active.results = null;
    active.error = error.status ? error.message : 'Не удалось выполнить поиск. Проверьте подключение к серверу.';
  } finally {
    if (current()) {
      active.controller = null;
      renderLibrarySearch(active);
      if (focus && document.activeElement === document.body) {
        (main.querySelector('[data-action="library-unified-search-retry"]') ??
          main.querySelector(`[data-library-search-item]:nth-child(${offset + 1}) h3`) ??
          main.querySelector('#library-unified-search-query')).focus();
      }
    }
  }
}

function libraryGrammarHref(q, level) {
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (level) params.set('level', level);
  return '#/library/grammar' + (params.size ? '?' + params : '');
}

function libraryGrammarPage() {
  const { q, level } = route;
  return `<a class="text-link back" href="#/library">Библиотека</a>
    <header class="page-heading"><h1 id="library-grammar-title" tabindex="-1">Пояснения грамматики</h1></header>
    <section class="library-grammar-search">
      <form id="library-grammar-form" class="library-search-form" role="search">
        <label for="library-grammar-query">Слово или конструкция</label>
        <input id="library-grammar-query" name="q" type="search" maxlength="200" value="${escape(q)}">
        <label for="library-grammar-level">Уровень</label>
        <select id="library-grammar-level" name="level">
          <option value="">Все уровни</option>
          ${coverageLevels.map(value => `<option value="${value}"${value === level ? ' selected' : ''}>${value}</option>`).join('')}
        </select>
        <div class="actions library-grammar-actions">
          <button type="submit" class="button primary">Найти</button>
          <button type="reset" class="button outline">Очистить</button>
        </div>
      </form>
      <p class="form-error" id="library-grammar-error" role="alert"></p>
      <p class="sr-only" id="library-grammar-count" role="status"></p>
      <div id="library-grammar-results"></div>
    </section>`;
}

function libraryGrammarExplanation(item) {
  return `<p class="library-grammar-explanation">${cardText(item.explanation)}</p>
    <dl class="library-grammar-example">
      <dt>Авторский пример NihongoAI</dt>
      <dd lang="ja">${escape(item.example.ja)}</dd>
      <dd>${cardText(item.example.ru)}</dd>
    </dl>`;
}

function libraryGrammarLinks(item) {
  const topic = '#/coverage?' + new URLSearchParams({ level: item.topic.level, topic: item.topic.id });
  return `<a class="text-link" href="${escape(topic)}">Тема ${escape(item.topic.level)} · ${cardText(item.topic.title)}</a>
    ${item.practice ? `<a class="text-link" href="#/recovery-practice/${encodeURIComponent(item.practice.id)}"
      title="${escape(item.practice.title)}">К практике</a>` : ''}`;
}

function libraryGrammarCard(item) {
  const { anchor, source } = item;
  const position = anchor.position;
  const href = libraryHref(source.id, { anchor, exact: true, grammar: item.id,
    paragraph: position.kind === 'docx-paragraph' ? position.index : undefined });
  return `<li class="memory-card">
    <h2 tabindex="-1">${cardText(item.title)}</h2>
    ${libraryGrammarExplanation(item)}
    <p class="meta">${cardText(source.displayName)} · ${escape(libraryPosition(position))}</p>
    <div class="actions library-grammar-actions">
      <a class="text-link" href="${escape(href)}">Открыть фрагмент</a>
      ${libraryGrammarLinks(item)}
    </div>
  </li>`;
}

function renderLibraryGrammar(active) {
  if (active !== libraryGrammarView) return;
  main.querySelector('#library-grammar-error').textContent = active.error;
  main.querySelector('#library-grammar-count').textContent = active.loaded && !active.controller && !active.error && active.items.length
    ? `Показано пояснений ${format(active.items.length)}.` : '';
  main.querySelector('#library-grammar-results').innerHTML = `
    ${active.items.length ? `<ol id="library-grammar-list" class="library-fragments" aria-label="Грамматические пояснения">
      ${active.items.map(libraryGrammarCard).join('')}</ol>` : ''}
    ${active.controller ? '<p role="status">Загружаем пояснения…</p>' :
      active.loaded && !active.items.length ? '<p role="status">По этим условиям пояснения не найдены.</p>' : ''}
    ${active.error && navigator.onLine ? '<button class="button outline library-more" type="button" data-action="library-grammar-retry">Повторить загрузку</button>' : ''}
    ${active.hasMore && !active.controller && !active.error ? '<button class="button outline library-more" type="button" data-action="library-grammar-more">Ещё пояснения</button>' : ''}`;
}

async function loadLibraryGrammar(active, { append = false, focus = false } = {}) {
  if (active !== libraryGrammarView || active.controller) return;
  if (!navigator.onLine) {
    active.error = 'Пояснения доступны при подключении к серверу.';
    renderLibraryGrammar(active);
    return;
  }
  const offset = append ? active.items.length : 0;
  const params = new URLSearchParams({ offset, limit: 20 });
  if (active.q) params.set('q', active.q);
  if (active.level) params.set('level', active.level);
  const controller = active.controller = new AbortController();
  const current = () => libraryGrammarView === active && active.controller === controller;
  active.error = '';
  renderLibraryGrammar(active);
  try {
    const [profileId, result] = await Promise.all([
      loadAppSession(), request('library/grammar?' + params, {
        cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
      }),
    ]);
    if (!current()) return;
    if (result.profileId !== active.profileId || profileId !== active.profileId || profileId !== offline.profileId) {
      active.items = [];
      active.hasMore = false;
      active.error = 'Локальный профиль изменился. Откройте пояснения снова.';
      return;
    }
    active.items = append ? [...active.items, ...result.items] : result.items;
    active.hasMore = result.hasMore;
    active.loaded = true;
  } catch (error) {
    if (current()) active.error = error.status ? error.message : 'Не удалось загрузить пояснения. Проверьте подключение к серверу.';
  } finally {
    if (current()) {
      active.controller = null;
      renderLibraryGrammar(active);
      if (focus && document.activeElement === document.body) {
        (main.querySelector('[data-action="library-grammar-retry"]') ??
          main.querySelector(`#library-grammar-list li:nth-child(${offset + 1}) h2`) ??
          main.querySelector('#library-grammar-query')).focus();
      }
    }
  }
}

function personalLessonsPage() {
  const back = route.id ? '#/library/personal-lessons' : '#/library';
  return `<a class="text-link back" href="${back}">${route.id ? 'Мои уроки' : 'Библиотека'}</a>
    <header class="page-heading"><h1 tabindex="-1">${route.id ? 'Личный урок' : 'Мои уроки'}</h1></header>
    <section id="personal-lessons" aria-label="Личные уроки"></section>`;
}

function offlinePersonalLessonsPage() {
  const list = '#/library/personal-lessons/offline';
  const canOpenLibrary = course && navigator.onLine;
  const back = route.id ? list : canOpenLibrary ? '#/library/personal-lessons' : '#/offline';
  const label = route.id ? 'Сохранённые уроки' : canOpenLibrary ? 'Мои уроки' : 'Офлайн';
  return `<a class="text-link back" href="${back}">${label}</a>
    <header class="page-heading"><h1 tabindex="-1">${route.id ? 'Сохранённая копия урока' : 'Сохранённые уроки'}</h1></header>
    <section id="offline-personal-lessons" aria-label="Сохранённые личные уроки"></section>`;
}

function personalLessonReferenceLink(reference) {
  const offset = libraryIndex(reference.offset);
  if (offset === undefined) return '';
  return libraryHref(reference.sourceId, {
    offset, exact: true,
    paragraph: reference.position.kind === 'docx-paragraph' ? reference.position.index : undefined,
    anchor: reference.reviewRevision ? reference : undefined,
    edition: reference.kind === 'adaptation' ? reference : undefined,
    exercise: reference.kind === 'exercise' ? reference : undefined,
  });
}

function addPersonalLessonReference(active, control, reference) {
  if (!active.profileId || glossaryView || annotationEditor) return;
  closePersonalLessonPicker?.();
  closePersonalLessonPicker = openPersonalLessonPicker(control, {
    ...reference, sourceId: active.sourceId, displayName: active.source.displayName, available: true,
  }, { profileId: active.profileId, request, escape,
    returnHref: personalLessonReferenceLink({ ...reference, sourceId: active.sourceId }) });
}

function personalLessonControl(active, action) {
  return active.profileId ? `<button class="button outline" type="button" data-action="${action}"
    aria-haspopup="dialog">В личный урок</button>` : '';
}

function libraryTime(milliseconds) {
  const millis = String(milliseconds % 1000).padStart(3, '0');
  const seconds = Math.floor(milliseconds / 1000);
  const units = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60];
  return units.map(value => String(value).padStart(2, '0')).join(':') + '.' + millis;
}

function libraryPosition(position) {
  if (position?.kind === 'docx-paragraph' && libraryIndex(position.index, 1)) return `Абзац ${position.index}`;
  if (position?.kind === 'lines' && libraryIndex(position.startLine, 1) &&
      libraryIndex(position.endLine, position.startLine)) {
    return position.startLine === position.endLine ? `Строка ${position.startLine}` :
      `Строки ${position.startLine}–${position.endLine}`;
  }
  if (position?.kind === 'time' && libraryIndex(position.startMs) !== undefined &&
      libraryIndex(position.endMs, position.startMs) !== undefined) {
    return `Время ${libraryTime(position.startMs)}–${libraryTime(position.endMs)}`;
  }
  return '';
}

function libraryEditionKey(active, fragment) {
  return JSON.stringify([active.sourceId, fragment.sha256, libraryPosition(fragment.position)]);
}

function libraryEditionVersion(adaptation) {
  return JSON.stringify([adaptation.revision, adaptation.sha256]);
}

function libraryActiveAdaptation(active, fragment) {
  const { adaptation } = fragment;
  return adaptation && active.editions?.get(libraryEditionKey(active, fragment)) === libraryEditionVersion(adaptation)
    ? adaptation : undefined;
}

function libraryAdaptationFor(active, fragment, side) {
  if (side === 'original') return undefined;
  return side === 'adaptation' ? fragment.adaptation : libraryActiveAdaptation(active, fragment);
}

function libraryIsComparing(active, fragment) {
  return Boolean(fragment.adaptation && active.comparisons?.get(libraryEditionKey(active, fragment)) ===
    libraryEditionVersion(fragment.adaptation));
}

function libraryEditionCredit(adaptation) {
  return adaptation ? `Адаптация, редакция ${adaptation.revision} · ${adaptation.author}` : '';
}

const libraryReadingModes = {
  always: 'Показывать всегда',
  unfamiliar: 'Только для незнакомых слов',
  'on-demand': 'Показывать по нажатию',
};

function libraryReadingKey(text, reading) {
  return JSON.stringify([text, reading]);
}

function setLibraryReadingPreference(active, preference) {
  active.readingMode = preference?.mode ?? 'unfamiliar';
  active.knownReadings = Array.isArray(preference?.knownWords)
    ? new Set(preference.knownWords.map(({ text, reading }) => libraryReadingKey(text, reading))) : null;
}

function currentFuriganaSnapshot(snapshot) {
  return cardSnapshotMatchesSession(snapshot) && Number.isSafeInteger(snapshot.stateRevision) &&
    snapshot.stateRevision >= stateRevision && (furiganaSnapshot?.attemptContext !== snapshot.attemptContext ||
      snapshot.stateRevision >= furiganaSnapshot.stateRevision);
}

function rememberFuriganaSnapshot(snapshot) {
  if (!currentFuriganaSnapshot(snapshot)) return false;
  furiganaSnapshot = { attemptContext: snapshot.attemptContext, stateRevision: snapshot.stateRevision, mode: snapshot.mode };
  return true;
}

async function applyLibraryReadingSnapshot(active, preference) {
  const current = () => active === knowledgeLibrary || active === offlineReading;
  if (!current() || !rememberFuriganaSnapshot(preference)) return false;
  active.readingSnapshot = preference;
  setLibraryReadingPreference(active, preference);
  active.readingError = '';
  try {
    await saveOfflineReadingPreferences(active.profileId, preference, () => current() && currentFuriganaSnapshot(preference));
  } catch { /* Online reading still works. */ }
  return true;
}

async function loadLibraryReadingPreference(active, online, retry = true) {
  const { profileId } = active;
  if (!profileId) return;
  if (online) {
    try {
      const preference = await request('reading/preferences', {
        cache: 'no-store', signal: AbortSignal.timeout(8000),
      });
      if (profileId !== preference.profileId) {
        active.studyProfileMismatch = true;
        setLibraryReadingPreference(active);
        active.readingError = 'Локальный профиль изменился. Откройте материал ещё раз.';
        if (knowledgeLibrary === active) void loadAppSession().catch(() => {});
        return false;
      }
      if (!cardSnapshotMatchesSession(preference)) await loadAppSession();
      if (!await applyLibraryReadingSnapshot(active, preference) && (knowledgeLibrary === active || offlineReading === active)) {
        if (retry) return loadLibraryReadingPreference(active, true, false);
        active.readingError = 'Настройка фуриганы изменилась. Откройте материал ещё раз.';
      }
      return;
    } catch {
      active.readingError = 'Не удалось загрузить настройку фуриганы. Попробуйте открыть материал ещё раз.';
      if (active.readingSnapshot && cardSnapshotMatchesSession(active.readingSnapshot)) return;
    }
  }
  try { setLibraryReadingPreference(active, await loadOfflineReadingPreferences(profileId)); } catch {
    setLibraryReadingPreference(active);
  }
}

function libraryReadingControls(active, fragments, label = 'Фуригана') {
  if (!fragments.some(fragment => fragment.readings || fragment.adaptation?.readings)) return '';
  return `<div class="library-reading-preference">
    <label for="library-furigana-mode">${label}</label>
    <select id="library-furigana-mode"${active.readingPending ? ' aria-disabled="true"' : ''}>
      ${Object.entries(libraryReadingModes).map(([mode, title]) =>
        `<option value="${mode}"${mode === (active.readingMode ?? 'unfamiliar') ? ' selected' : ''}>${title}</option>`).join('')}
    </select>
    <p class="form-error" id="library-furigana-error" role="alert">${escape(active.readingError ?? '')}</p>
  </div>`;
}

function libraryReadingVocabulary(active, edition, cached, open = false) {
  const entries = new Map();
  for (const { word, reading } of libraryReadingSpans(edition)) {
    const key = libraryReadingKey(word, reading);
    if (!entries.has(key)) entries.set(key, { word, reading, known: active.knownReadings?.has(key) });
  }
  if (!entries.size) return '';
  const known = [...entries.values()].filter(entry => entry.known).length;
  const status = active.knownReadings ? `По прогрессу уроков подтверждено ${format(known)} из ${format(entries.size)}.` :
    'Прогресс уроков для этого профиля сейчас недоступен.';
  return `<details class="library-vocabulary" data-library-vocabulary${open ? ' open' : ''}>
    <summary>Чтения к фрагменту</summary>
    <p class="meta">${status} Здесь только написания с проверенным чтением. Повторы с тем же чтением собраны в одну строку.</p>
    <ul>${[...entries.values()].map(({ word, reading, known }) => `<li>
      ${cached ? `<span lang="ja">${escape(word)}</span>` : `<button class="library-vocabulary-word" type="button"
        data-action="glossary-open" data-glossary-query="${escape(word)}" data-glossary-reading="${escape(reading)}" aria-haspopup="dialog"
        aria-label="Словарь · ${escape(word)} · ${escape(reading)}"><span lang="ja">${escape(word)}</span></button>`}
      <span lang="ja">${escape(reading)}</span>
      ${known === undefined ? '' : `<span class="meta">${known ? 'Подтверждено в уроке' : 'Пока без подтверждения'}</span>`}
    </li>`).join('')}</ul>
  </details>`;
}

const libraryEditorialEffort = {
  basic: 'Базовая сложность',
  intermediate: 'Средняя сложность',
  advanced: 'Повышенная сложность',
};

function libraryPreparationExerciseHref(sourceId, entry, exercise = { exerciseId: entry.id, exerciseVersion: entry.version }) {
  const { anchor } = entry;
  return libraryHref(sourceId, {
    anchor, exact: true,
    paragraph: anchor.position.kind === 'docx-paragraph' ? anchor.position.index : undefined,
    exercise,
  });
}

function libraryPreparationExercises(sourceId, exercises) {
  if (!exercises?.length) return '';
  const link = (entry, question = false) => {
    const href = libraryPreparationExerciseHref(sourceId, entry);
    return `<a class="text-link" data-preparation-exercise="${escape(entry.id)}" href="${escape(href)}">${question
      ? cardText(entry.question) : 'Проверить понимание'}</a>`;
  };
  return `<div class="library-preparation-exercises">${exercises.length === 1 ? link(exercises[0]) :
    `<p>Проверить понимание</p><ul>${exercises.map(entry => `<li>${link(entry, true)}</li>`).join('')}</ul>`}</div>`;
}

function libraryStudyRecommendation(sourceId, recommendation) {
  if (!recommendation) return '';
  const { kind, reason, topic, count, exercise, practiceId } = recommendation;
  const topicName = topic ? ` «${cardText(topic.title)}»` : '';
  const reasons = {
    resume: `Проверка темы${topicName} уже начата.`,
    partial: `Для темы${topicName} нужна ещё одна самостоятельная проба.`,
    unchecked: `По теме${topicName} пока нет самостоятельных ответов.`,
    'needs-review': `В последней самостоятельной пробе по теме${topicName} была ошибка.`,
    'grammar-available': `К фрагменту есть проверенное пояснение${topic ? ` по теме${topicName}` : ''}.`,
    'unconfirmed-readings': `В уроках ещё не подтверждены некоторые чтения из этого фрагмента (${format(count)}).`,
    'readings-available': 'Во фрагменте есть проверенные чтения.',
    'ready-exercise': 'К этому фрагменту есть задание на понимание текста.',
    'retry-in-new-context': 'После прошлой попытки доступна проверка на новом примере.',
    'written-review': 'Письменный ответ сохранён для разбора.',
    'previous-error': 'Можно разобрать результат предыдущей попытки.',
    'completed-exercise': 'Проверка понимания этого фрагмента уже пройдена.',
    'confirmed-material': 'Доступные чтения или грамматические темы этого фрагмента уже подтверждены.',
  };
  let action;
  const localActions = { grammar: 'Начать с пояснения', readings: 'Начать с чтений', read: 'К отрывку' };
  if (Object.hasOwn(localActions, kind)) {
    action = `<button class="button primary" type="button" data-library-recommendation-action
      data-action="library-guide-${kind}">${localActions[kind]}</button>`;
  } else {
    let href, label;
    if (kind === 'diagnostic' && topic) {
      href = '#/recovery/grammar?' + new URLSearchParams({ level: topic.level, topic: topic.id });
      label = reason === 'resume' ? 'Продолжить диагностику' : 'Перейти к диагностике';
    } else if (kind === 'practice' && practiceId) {
      href = '#/recovery-practice/' + encodeURIComponent(practiceId);
      label = 'Начать с практики';
    } else if (kind === 'exercise' && exercise) {
      href = libraryPreparationExerciseHref(sourceId, exercise);
      label = 'Открыть задание';
    } else if (kind === 'follow-up' && exercise?.followUp) {
      const { exerciseId, version, after } = exercise.followUp;
      href = libraryPreparationExerciseHref(sourceId, exercise, { exerciseId, exerciseVersion: version, after });
      label = 'К новому примеру';
    } else if (kind === 'review' && exercise?.attempt) {
      href = libraryPreparationExerciseHref(sourceId, exercise, {
        exerciseId: exercise.id, exerciseVersion: exercise.version, after: exercise.after, attempt: exercise.attempt,
      });
      label = 'Открыть прошлый разбор';
    }
    if (!href) return '';
    action = `<a class="button primary" href="${escape(href)}" data-library-recommendation-action>${label}</a>`;
  }
  return `<div class="library-study-recommendation" data-library-recommendation="${escape(kind)}">
    <p><strong>С чего начать</strong></p>
    ${reasons[reason] ? `<p data-library-recommendation-reason="${escape(reason)}">${reasons[reason]}</p>` : ''}
    ${action}
  </div>`;
}

const libraryGrammarCheckStatuses = {
  confirmed: 'Тема подтверждена двумя самостоятельными пробами.',
  'needs-review': 'В последней самостоятельной пробе по теме была ошибка.',
  partial: 'По теме нужна ещё одна самостоятельная проба.',
  unchecked: 'Самостоятельных ответов по теме пока нет.',
  uncovered: 'В текущем банке нет диагностических проб по теме.',
};

function libraryGrammarChecks(grammar, checks, cached) {
  if (!grammar?.length) return '';
  if (cached) return `<p class="meta library-grammar-checks" data-library-grammar-checks>
    Проверка грамматических тем доступна при подключении к серверу.</p>`;
  if (!checks?.length) return '';
  const topics = new Map(grammar.map(({ topic }) => [topic.id, topic]));
  const byTopic = new Map(checks.map(check => [check.topicId, check]));
  const items = [...topics.values()].flatMap(topic => {
    const check = byTopic.get(topic.id);
    if (!check || !Object.hasOwn(libraryGrammarCheckStatuses, check.status)) return [];
    const { status, remaining, practiceId } = check;
    const resume = check.resume === true;
    const canCheck = resume || (remaining > 0 && status !== 'confirmed' && status !== 'uncovered');
    const canPractice = practiceId && status !== 'confirmed';
    const href = '#/recovery/grammar?' + new URLSearchParams({ level: topic.level, topic: topic.id });
    return [`<li data-library-grammar-check="${escape(topic.id)}" data-status="${escape(status)}">
      <p><strong>${cardText(topic.title)}</strong> <span class="meta">${escape(topic.level)}</span></p>
      <p class="meta">${libraryGrammarCheckStatuses[status]}</p>
      ${!resume && remaining === 0 && status !== 'uncovered' && status !== 'confirmed'
        ? '<p class="meta">Свежих заданий для проверки темы пока нет.</p>' : ''}
      ${canCheck || canPractice ? `<div class="actions library-grammar-check-actions">
        ${canCheck ? `<a class="text-link" href="${escape(href)}" data-grammar-check-link="diagnostic">${resume ?
          'Продолжить проверку' : 'Проверить тему'}</a>` : ''}
        ${canPractice ? `<a class="text-link" href="#/recovery-practice/${encodeURIComponent(practiceId)}"
          data-grammar-check-link="practice">К практике</a>` : ''}
      </div>` : ''}
    </li>`];
  });
  return items.length ? `<div class="library-grammar-checks" data-library-grammar-checks>
    <p><strong>Грамматические темы в диагностике</strong></p><ul>${items.join('')}</ul>
  </div>` : '';
}

function libraryReadingGuide(active, edition, grammar, { preparationExercises, cached = false, open = false } = {}) {
  const preparation = libraryPreparationExercises(active.sourceId, preparationExercises);
  const grammarChecks = libraryGrammarChecks(grammar, edition.grammarChecks, cached);
  const { knownReadings } = active;
  const guide = describeLibraryReading(edition, grammar, knownReadings);
  const recommendation = libraryStudyRecommendation(active.sourceId, recommendLibraryStudy({
    guide, grammar, grammarChecks: cached ? undefined : edition.grammarChecks, exercises: preparationExercises, cached,
  }));
  if (!guide && !grammarChecks && !recommendation) return preparation;
  const hasReadings = Boolean(edition.readings?.spans?.length);
  return `<details class="library-reading-guide" data-library-reading-guide${open ? ' open' : ''}>
    <summary>Подготовка к чтению</summary>
    ${recommendation}
    ${guide ? libraryReadingGuideSummary(guide, cached) : ''}
    ${hasReadings || grammar?.length ? `<div class="actions library-reading-guide-actions">
      ${hasReadings ? '<button class="button outline" type="button" data-action="library-guide-readings">К проверенным чтениям</button>' : ''}
      ${grammar?.length ? '<button class="button outline" type="button" data-action="library-guide-grammar">К грамматике</button>' : ''}
    </div>` : ''}
    ${grammarChecks}
    ${preparation}
  </details>`;
}

function libraryReadingGuideSummary(guide, cached) {
  const { japaneseCount, kanjiCount, markedKanji, uniqueReadings, unconfirmedReadings, editorial } = guide;
  return `${editorial ? `<div class="library-reading-editorial">
      <p class="meta">Редакторский ориентир для проверенного японского примера</p>
      <p><strong>${escape(libraryEditorialEffort[editorial.effort])}</strong> · ${cardText(editorial.reason)}</p>
    </div>` : ''}
    <dl class="library-reading-counts">
      <dt>Японские знаки</dt><dd>${format(japaneseCount)}</dd>
      <dt>Кандзи с проверенным чтением</dt><dd>${format(markedKanji)} из ${format(kanjiCount)}</dd>
    </dl>
    <p class="meta">Считаются позиции знаков ${editorial ? 'в проверенном японском примере' : 'в этой редакции'}.
      Проверенные чтения охватывают только размеченные места.</p>
    ${uniqueReadings ? unconfirmedReadings === null
      ? '<p class="meta">Данные о знакомых чтениях в уроках недоступны.</p>'
      : `<p class="meta">Без подтверждения ${cached ? 'в сохранённом прогрессе' : 'в уроках'}
      ${format(unconfirmedReadings)} из ${format(uniqueReadings)} проверенных пар написания и чтения.</p>` : ''}`;
}

function openLibraryGuideTarget(control) {
  const panel = control.closest('[data-library-edition-panel], [data-library-fragment]');
  const action = control.dataset.action;
  const selector = action === 'library-guide-read' ? '[data-glossary-text]' : action === 'library-guide-readings' ?
    '[data-library-vocabulary]' : 'details.library-grammar';
  const target = panel?.querySelector(selector);
  if (!target) return;
  if (action === 'library-guide-read') {
    target.tabIndex = -1;
    target.focus();
    return;
  }
  target.open = true;
  target.querySelector('summary').focus();
}

function libraryReadingView(active, fragment, side) {
  const adaptation = libraryAdaptationFor(active, fragment, side);
  const edition = adaptation ?? fragment;
  const spans = edition.readings?.spans;
  const mode = active.readingMode ?? 'unfamiliar';
  const readingKey = spans?.length ? JSON.stringify([
    libraryEditionKey(active, fragment), adaptation ? libraryEditionVersion(adaptation) : null,
    edition.readings.revision, edition.readings.sha256,
  ]) : null;
  const canReveal = Boolean(readingKey && mode === 'on-demand');
  const revealed = Boolean(canReveal && active.revealedReadings?.has(readingKey));
  const { text } = edition;
  if (!readingKey || (canReveal && !revealed)) return { readingKey, canReveal, revealed, html: cardText(text) };
  let html = '';
  let offset = 0;
  for (const { start, end, reading, word } of libraryReadingSpans(edition)) {
    const known = active.knownReadings?.has(libraryReadingKey(word, reading));
    html += cardText(text.slice(offset, start)) + (mode === 'unfamiliar' && known
      ? cardText(word) : `<ruby lang="ja">${escape(word)}<rt>${escape(reading)}</rt></ruby>`);
    offset = end;
  }
  return { readingKey, canReveal, revealed, html: html + cardText(text.slice(offset)) };
}

function updateLibraryFragmentReading(active, fragment, container, refreshVocabulary = false) {
  const side = container.dataset.libraryEditionPanel;
  const { canReveal, revealed, html } = libraryReadingView(active, fragment, side);
  container.querySelector('[data-glossary-text]').innerHTML = html;
  const button = container.querySelector('[data-action="library-furigana-toggle"]');
  button.hidden = !canReveal;
  button.setAttribute('aria-pressed', String(revealed));
  if (refreshVocabulary) {
    const adaptation = libraryAdaptationFor(active, fragment, side);
    const edition = adaptation ?? fragment;
    const vocabulary = container.querySelector('[data-library-vocabulary]');
    if (vocabulary) vocabulary.outerHTML = libraryReadingVocabulary(active,
      edition, active === offlineReading, vocabulary.open);
    updateLibraryReadingGuide(active, fragment, container, adaptation);
  }
  readingSelection = null;
}

function updateLibraryReadingGuide(active, fragment, container, adaptation) {
  const guide = container.querySelector('[data-library-reading-guide]');
  if (!guide) return;
  const cached = active === offlineReading;
  const focused = guide.contains(document.activeElement) ? document.activeElement : null;
  guide.outerHTML = libraryReadingGuide(active, adaptation ?? fragment, adaptation ? undefined : fragment.grammar,
    { cached, open: guide.open, preparationExercises: cached || adaptation ? undefined : fragment.preparationExercises });
  if (!focused) return;
  const { action, preparationExercise, grammarCheckLink } = focused.dataset;
  const topic = focused.closest('[data-library-grammar-check]')?.dataset.libraryGrammarCheck;
  const checkSelector = grammarCheckLink && topic
    ? `[data-library-grammar-check="${CSS.escape(topic)}"] [data-grammar-check-link="${CSS.escape(grammarCheckLink)}"]` : null;
  const recommendation = focused.matches('[data-library-recommendation-action]');
  const selector = recommendation ? '[data-library-recommendation-action]' :
    preparationExercise ? `[data-preparation-exercise="${CSS.escape(preparationExercise)}"]` :
    action ? `[data-action="${CSS.escape(action)}"]` : checkSelector;
  const next = selector && container.querySelector(selector);
  const sameRecommendation = !recommendation || next?.getAttribute('href') === focused.getAttribute('href') &&
    next?.dataset.action === focused.dataset.action;
  ((sameRecommendation && next) || container.querySelector('[data-library-reading-guide] summary'))?.focus({ preventScroll: true });
}

function toggleLibraryFragmentReading(active, control) {
  const container = control.closest('[data-library-fragment]');
  const index = Number(container.dataset.libraryFragment);
  const fragment = (active.copy?.fragments ?? active.items)[index];
  if (!fragment) return;
  const panel = control.closest('[data-library-edition-panel]') ?? container;
  const { readingKey, canReveal, revealed } = libraryReadingView(active, fragment, panel.dataset.libraryEditionPanel);
  if (!canReveal) return;
  const readings = active.revealedReadings ??= new Set();
  if (revealed) readings.delete(readingKey);
  else readings.add(readingKey);
  updateLibraryFragmentReading(active, fragment, panel);
}

async function changeLibraryReadingPreference(active, select) {
  const { profileId } = active;
  const mode = select.value;
  if (active.readingPending || active.busy || active.studyProfileMismatch) {
    select.value = active.readingMode ?? 'unfamiliar';
    return;
  }
  if (!Object.hasOwn(libraryReadingModes, mode)) return;
  if (active === offlineReading) {
    active.readingMode = mode;
  } else {
    const snapshot = active.readingSnapshot;
    if (!snapshot) {
      select.value = active.readingMode ?? 'unfamiliar';
      return;
    }
    active.readingPending = true;
    select.setAttribute('aria-disabled', 'true');
    try {
      const preference = await request('reading/preferences', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...cardContext(snapshot), stateRevision: snapshot.stateRevision, mode }), signal: AbortSignal.timeout(8000),
      });
      if (knowledgeLibrary !== active || offline.profileId !== profileId || active.studyProfileMismatch) return;
      if (!await applyLibraryReadingSnapshot(active, preference)) {
        throw Object.assign(new Error('Настройка фуриганы уже изменилась. Проверьте текущий режим.'), { status: 409 });
      }
    } catch (error) {
      if (error.code === 'stale_session') await loadAppSession().catch(() => {});
      if (knowledgeLibrary !== active) return;
      if (error.status === 409) await loadLibraryReadingPreference(active, true);
      if (knowledgeLibrary === active) {
        active.readingError = error.status === 409 ? error.message : 'Не удалось сохранить настройку фуриганы. Попробуйте ещё раз.';
      }
    } finally {
      active.readingPending = false;
      if (knowledgeLibrary === active) {
        const currentSelect = main.querySelector('#library-furigana-mode');
        if (currentSelect) {
          currentSelect.removeAttribute('aria-disabled');
          currentSelect.value = active.readingMode ?? 'unfamiliar';
          main.querySelector('#library-furigana-error').textContent = active.readingError;
        }
      }
    }
    if (knowledgeLibrary !== active) return;
  }
  select.value = active.readingMode ?? 'unfamiliar';
  const fragments = active.copy?.fragments ?? active.items;
  main.querySelectorAll('[data-library-fragment]').forEach(container => {
    const fragment = fragments[Number(container.dataset.libraryFragment)];
    if (!fragment) return;
    if (libraryIsComparing(active, fragment)) {
      container.querySelectorAll('[data-library-edition-panel]').forEach(panel => updateLibraryFragmentReading(active, fragment, panel, true));
    } else updateLibraryFragmentReading(active, fragment, container, true);
  });
}

function libraryStudyActions(active, position) {
  return `${glossaryButton()}
    ${position ? `<button class="button outline" type="button" data-action="library-draft"
      aria-describedby="library-selection-help">В карточку</button>
      ${personalLessonControl(active, 'library-personal-add')}` : ''}`;
}

function libraryGrammar(notes, cached, openId) {
  if (!notes?.length) return '';
  const target = notes.find(note => note.id === openId);
  const ordered = target ? [target, ...notes.filter(note => note !== target)] : notes;
  return `<details class="library-grammar"${target ? ' open' : ''}>
    <summary${target ? ' id="library-fragment-grammar-target"' : ''}>Грамматика в этом фрагменте</summary>
    <ul>${ordered.map(({ id, title, explanation, example, topic }) => {
      const href = coverageHref(topic.level) + '&' + new URLSearchParams({ topic: topic.id });
      return `<li data-library-grammar-note="${escape(id)}">
        <p tabindex="-1" data-library-grammar-heading><strong>${cardText(title)}</strong></p>
        <p>${cardText(explanation)}</p>
        <div class="library-grammar-example">
          <p class="meta">Авторский пример NihongoAI</p>
          <p lang="ja">${cardText(example.ja)}</p>
          <p>${cardText(example.ru)}</p>
        </div>
        <p class="meta">${escape(topic.level)} · ${cached ? cardText(topic.title) :
          `<a class="text-link" href="${escape(href)}">${cardText(topic.title)}</a>`}</p>
      </li>`;
    }).join('')}</ul>
  </details>`;
}

function libraryAudioControls(audio) {
  if (!audio || !['recording', 'synthetic'].includes(audio.kind)) return '';
  return `<div class="library-audio" data-library-audio${navigator.onLine ? '' : ' hidden'}>
    <p><strong>${cardText(audio.label)}</strong></p>
    <p class="meta">${audio.kind === 'synthetic' ? 'Синтезированная озвучка' : 'Запись'} · ${cardText(audio.author)}
      · ${formatStudyDuration(audio.durationMs)}</p>
    <button class="button outline" type="button" data-action="library-audio-play">Воспроизвести</button>
    <p class="meta" role="status" data-library-audio-status></p>
  </div>`;
}

function libraryEditionText(active, fragment, { side, cached, position }) {
  const adaptation = libraryAdaptationFor(active, fragment, side);
  const { canReveal, revealed, html } = libraryReadingView(active, fragment, side);
  const text = `<p class="library-fragment-text" data-glossary-text>${html}</p>`;
  const grammarSelectionControl = !adaptation && fragment.position?.kind === 'docx-paragraph' &&
    fragment.grammar?.some(note => note.selectionRange) ? `<div class="library-grammar-selection" data-library-grammar-selection>
      <button class="button outline" type="button" data-action="library-grammar-selection">Пояснить выделение</button>
      <p class="meta" role="status" data-library-grammar-selection-status></p>
    </div>` : '';
  const furigana = `
    <button class="button outline library-furigana-toggle" type="button" data-action="library-furigana-toggle"
      aria-pressed="${revealed}"${canReveal ? '' : ' hidden'}>Фуригана</button>`;
  const vocabulary = libraryReadingVocabulary(active, adaptation ?? fragment, cached);
  const grammar = adaptation ? '' : libraryGrammar(fragment.grammar, cached, active.grammar);
  const translation = !adaptation && fragment.translation ? `<details class="library-translation" data-library-translation>
    <summary>Перевод на русский</summary>
    <p class="meta">Редакция ${format(fragment.translation.revision)} · ${cardText(fragment.translation.author)}</p>
    <p class="library-translation-text" lang="ru">${escape(fragment.translation.text)}</p>
  </details>` : '';
  const questionControl = !adaptation && !cached && active.profileId && active.sourceReviewRevision && position
    ? `<div class="library-question-control" data-library-question-control${navigator.onLine ? '' : ' hidden'}>
      <button class="button outline" type="button" data-action="library-question-open" aria-haspopup="dialog">Задать вопрос</button>
      <p class="meta" role="status" data-library-question-status></p>
    </div>` : '';
  const audio = !adaptation && !cached && active.profileId && active.sourceReviewRevision
    ? libraryAudioControls(fragment.audio) : '';
  const guide = libraryReadingGuide(active, adaptation ?? fragment, adaptation ? undefined : fragment.grammar, {
    cached, preparationExercises: cached || adaptation ? undefined : fragment.preparationExercises,
  });
  if (side) {
    const label = side === 'adaptation' ? 'Адаптация' : 'Оригинал';
    return `<section class="library-edition-panel" data-library-edition-panel="${side}" aria-label="${label}">
      <h3>${label}</h3>
      ${text}${grammarSelectionControl}${questionControl}
      ${adaptation ? `<p class="meta">${escape(libraryEditionCredit(adaptation))}</p>` : ''}
      <div class="actions library-edition-actions">
        ${furigana}${cached ? '' : libraryStudyActions(active, position)}
      </div>
      ${audio}
      ${translation}
      ${guide}
      ${vocabulary}
      ${grammar}
    </section>`;
  }
  const action = cached ? 'offline-library-edition' : 'library-edition';
  return `${text}${grammarSelectionControl}${questionControl}${furigana}
    ${fragment.adaptation ? `<p class="meta" data-library-edition-credit${adaptation ? '' : ' hidden'}>${escape(libraryEditionCredit(adaptation))}</p>
    <button class="button outline" type="button" data-action="${action}">${adaptation ? 'Оригинал' : 'Адаптация'}</button>` : ''}
    ${audio}${translation}${guide}${vocabulary}${grammar}`;
}

function libraryFragmentBody(active, fragment, cached) {
  const position = libraryPosition(fragment.position);
  const comparing = libraryIsComparing(active, fragment);
  const edition = options => libraryEditionText(active, fragment, { cached, position, ...options });
  return `${fragment.adaptation ? `<div class="actions library-edition-controls">
      <button class="button outline" type="button" data-action="library-compare" aria-pressed="${comparing}">Сравнить версии</button>
    </div>` : ''}
    ${comparing ? `<div class="library-comparison">
      ${edition({ side: 'original' })}${edition({ side: 'adaptation' })}
    </div>` : edition()}
    ${!cached && (!comparing || position) ? `<div class="actions library-fragment-actions">
      ${comparing ? '' : libraryStudyActions(active, position)}
      ${position ? `<span class="library-annotation-actions" data-annotation-controls>${fragmentAnnotationControls(active, fragment)}</span>` : ''}
    </div>` : ''}`;
}

function toggleLibraryComparison(active, control) {
  if (active.busy || active.removing) return;
  const container = control.closest('[data-library-fragment]');
  const fragment = (active.copy?.fragments ?? active.items)[Number(container.dataset.libraryFragment)];
  if (!fragment?.adaptation) return;
  closeLibraryQuestion(false);
  closeLibraryExerciseVoice();
  stopLibraryAudio();
  const comparisons = active.comparisons ??= new Map();
  const key = libraryEditionKey(active, fragment);
  if (libraryIsComparing(active, fragment)) comparisons.delete(key);
  else comparisons.set(key, libraryEditionVersion(fragment.adaptation));
  container.querySelector('[data-library-fragment-body]').innerHTML = libraryFragmentBody(active, fragment, active === offlineReading);
  container.querySelector('[data-action="library-compare"]').focus({ preventScroll: true });
  readingSelection = null;
}

function toggleLibraryEdition(active, fragment, control) {
  if (!fragment?.adaptation) return;
  closeLibraryQuestion(false);
  closeLibraryExerciseVoice();
  stopLibraryAudio();
  const editions = active.editions ??= new Map();
  const key = libraryEditionKey(active, fragment);
  if (libraryActiveAdaptation(active, fragment)) editions.delete(key);
  else editions.set(key, libraryEditionVersion(fragment.adaptation));
  const container = control.closest('[data-library-fragment]');
  const action = control.dataset.action;
  container.querySelector('[data-library-fragment-body]').innerHTML = libraryFragmentBody(active, fragment, active === offlineReading);
  container.querySelector(`[data-action="${action}"]`).focus({ preventScroll: true });
  readingSelection = null;
}

function offlineReadingPage() {
  return `<a class="text-link back" href="${route.sourceId ? '#/library/offline' : '#/library'}">${route.sourceId ? 'Сохранённые материалы' : 'Библиотека'}</a>
    <header class="page-heading"><h1 id="offline-library-title" tabindex="-1">${route.sourceId ? 'Сохранённая копия' : 'Сохранённые материалы'}</h1></header>
    <section id="offline-library">
      <p class="form-error" id="offline-library-error" role="alert"></p>
      <p class="card-notice" id="offline-library-notice" role="status"></p>
      <div id="offline-library-results"></div>
    </section>`;
}

function offlineReadingHref(sourceId) {
  return '#/library/offline/' + encodeURIComponent(sourceId);
}

async function requestOfflineLibrary(params) {
  const response = await fetch('/api/library/offline?' + new URLSearchParams(params), {
    signal: AbortSignal.timeout(8000),
    cache: 'no-store',
  });
  try {
    return await apiResponse(response);
  } catch (error) {
    error.profileId = response.headers.get('x-nihongo-profile-id');
    if (error.status === 401 || error.status === 403) await denyOfflineLibrarySession();
    throw error;
  }
}

async function denyOfflineLibrarySession() {
  librarySessionDenied = true;
  try { await rememberOfflineLibraryProfile(null); } catch { libraryMarkerError = true; }
}

function offlineVersionKey(profileId, copy) {
  return JSON.stringify([profileId, copy.source.id, copy.version]);
}

async function checkOfflineLibrary() {
  const online = navigator.onLine;
  if (offlineLibraryCheck?.online === online) return offlineLibraryCheck.promise;
  const active = { online };
  offlineLibraryCheck = active;
  active.promise = readOfflineLibrary(online).finally(() => {
    if (offlineLibraryCheck === active) offlineLibraryCheck = null;
  });
  return active.promise;
}

async function offlineLibrarySession(online) {
  let profileId;
  let verifiedSession = false;
  if (online) {
    try {
      profileId = await loadAppSession();
      verifiedSession = true;
    } catch (error) {
      if (error.status || librarySessionDenied) throw new Error('Сервер не подтвердил доступ к локальному профилю.');
    }
  }
  if (!verifiedSession) {
    if (librarySessionDenied || libraryMarkerError) throw new Error('Не удалось подтвердить локальный профиль.');
    profileId = await loadOfflineLibraryProfile();
  }
  return { profileId, verifiedSession };
}

async function validateOfflineLibrarySession(profileId, verifiedSession) {
  if (librarySessionDenied || (verifiedSession && offline.profileId !== profileId) ||
      (!verifiedSession && await loadOfflineLibraryProfile() !== profileId)) {
    throw new Error('Локальный профиль изменился. Откройте список ещё раз.');
  }
}

async function authorizeOfflinePersonalLessons() {
  const { profileId, verifiedSession } = await offlineLibrarySession(navigator.onLine);
  if (profileId) await validateOfflineLibrarySession(profileId, verifiedSession);
  return profileId;
}

async function readOfflineLibrary(online) {
  const { profileId, verifiedSession } = await offlineLibrarySession(online);
  const stripped = new Map();
  if (!profileId) return { profileId, verifiedSession, copies: [], removed: 0, unchecked: 0, stripped };
  const stored = await listOfflineDocuments(profileId);
  const copies = [];
  let removed = 0;
  let unchecked = 0;
  for (let offset = 0; offset < stored.length; offset += 4) {
    const batch = await Promise.all(stored.slice(offset, offset + 4).map(async copy => {
      const key = offlineVersionKey(profileId, copy);
      if (verifiedSession) {
        const { id: sourceId } = copy.source;
        try {
          const result = await requestOfflineLibrary({ sourceId, version: copy.version });
          if (result?.profileId !== profileId) {
            throw Object.assign(new Error('Локальный профиль изменился. Откройте список ещё раз.'), { status: 409, profileChanged: true });
          }
          if (result.sourceId === sourceId && result.replacedVersion === copy.version && result.version !== copy.version) {
            const removedExtras = await stripOfflineDocumentExtras(profileId, sourceId, copy.version, result.version);
            if (!removedExtras) {
              throw Object.assign(new Error('Сохранённая копия изменилась во время проверки.'), { status: 502 });
            }
            stripped.set(sourceId, removedExtras);
            blockedOfflineVersions.delete(key);
            const original = { ...copy, version: result.version };
            blockedOfflineVersions.delete(offlineVersionKey(profileId, original));
            return original;
          }
          if (result.sourceId !== sourceId || result.version !== copy.version || result.replacedVersion !== undefined) {
            throw Object.assign(new Error('Сервер вернул другую версию материала.'), { status: 502 });
          }
          blockedOfflineVersions.delete(key);
        } catch (error) {
          if (error.status) blockedOfflineVersions.add(key);
          if (error.status === 401 || error.status === 403 || error.profileChanged ||
              (error.profileId && error.profileId !== profileId)) {
            throw new Error('Сервер не подтвердил доступ к локальному профилю.');
          }
          if ([404, 409].includes(error.status) && error.profileId === profileId) {
            if (await removeOfflineDocument(profileId, sourceId, copy.version)) {
              blockedOfflineVersions.delete(key);
              removed++;
            }
            return null;
          }
          unchecked++;
        }
      }
      return blockedOfflineVersions.has(key) ? null : copy;
    }));
    copies.push(...batch.filter(Boolean));
  }
  await validateOfflineLibrarySession(profileId, verifiedSession);
  return { profileId, verifiedSession, copies, removed, unchecked, stripped };
}

function offlineCopyDetails(active) {
  const pageSize = 30;
  const copy = active.copy;
  const fragments = copy.fragments.slice(active.offset, active.offset + pageSize);
  const pages = `<div class="actions offline-library-actions">
    ${active.offset ? '<button class="button outline" type="button" data-action="offline-library-prev">Предыдущие фрагменты</button>' : ''}
    ${active.offset + fragments.length < copy.fragments.length ? '<button class="button outline" type="button" data-action="offline-library-next">Следующие фрагменты</button>' : ''}
  </div>`;
  return `<div class="actions offline-library-actions">
    <button class="button outline" type="button" data-action="offline-library-remove"${active.removing ? ' disabled' : ''}>Удалить копию</button>
  </div>
  <p class="meta">Сохранено ${cardTime(copy.savedAt)} · ${escape(copy.source.format.toUpperCase())}</p>
  ${libraryReadingControls(active, copy.fragments, 'Фуригана в сохранённой копии')}
  ${fragments.length ? `<p class="meta" role="status">Фрагменты ${active.offset + 1}–${active.offset + fragments.length} из ${copy.fragments.length}</p>
    <ol id="offline-library-fragments" class="library-fragments" aria-label="Фрагменты сохранённого материала">
      ${fragments.map((fragment, index) => `<li class="memory-card library-fragment" data-library-fragment="${active.offset + index}">
        <h2 class="library-fragment-position" tabindex="-1">${escape(libraryPosition(fragment.position) || 'Фрагмент')}</h2>
        <div data-library-fragment-body>${libraryFragmentBody(active, fragment, true)}</div>
      </li>`).join('')}
    </ol>${pages}` : '<p>В сохранённой копии нет фрагментов.</p>'}`;
}

function renderOfflineReading(active) {
  if (offlineReading !== active) return;
  const title = main.querySelector('#offline-library-title');
  const results = main.querySelector('#offline-library-results');
  title.textContent = active.sourceId ? active.copy?.source.displayName ??
    (active.busy ? 'Сохранённая копия' : 'Копия недоступна') : 'Сохранённые материалы';
  document.title = title.textContent + ' · NihongoAI';
  main.querySelector('#offline-library-error').textContent = active.error;
  main.querySelector('#offline-library-notice').textContent = active.notice;
  if (active.busy) {
    results.innerHTML = '<p role="status">Проверяем сохранённые материалы…</p>';
  } else if (active.copy) {
    results.innerHTML = offlineCopyDetails(active);
  } else {
    const list = active.copies.map(copy => `<li class="memory-card" data-offline-source>
      <h2><a class="text-link" href="${escape(offlineReadingHref(copy.source.id))}">${cardText(copy.source.displayName)}</a></h2>
      <p class="meta">${escape(copy.source.format.toUpperCase())} · Сохранено ${cardTime(copy.savedAt)}</p>
    </li>`).join('');
    results.innerHTML = (!active.sourceId ? list ? `<ul id="offline-library-sources" class="library-sources">${list}</ul>` :
      active.error ? '' : '<p>Сохранённых материалов пока нет.</p>' : '') +
      (active.error ? '<button type="button" class="button outline" data-action="offline-library-retry">Проверить ещё раз</button>' : '');
  }
}

async function loadOfflineReading(active) {
  const load = active.load = (active.load ?? 0) + 1;
  Object.assign(active, { busy: true, copy: null, copies: [], error: '', notice: '' });
  renderOfflineReading(active);
  const current = () => offlineReading === active && active.load === load;
  try {
    const result = await checkOfflineLibrary();
    if (!current()) return;
    const metadata = result.copies.find(copy => copy.source.id === active.sourceId);
    const copy = metadata ? await loadOfflineDocument(result.profileId, active.sourceId) : null;
    if (!current()) return;
    if (librarySessionDenied || (offline.connected && offline.profileId !== result.profileId)) {
      throw new Error('Локальный профиль изменился. Откройте список ещё раз.');
    }
    if (active.profileId !== result.profileId) active.comparisons?.clear();
    const hasReadings = copy?.fragments.some(fragment => fragment.readings || fragment.adaptation?.readings);
    if (hasReadings && (active.preferenceProfile !== result.profileId ||
        result.verifiedSession && !active.preferencesVerified)) {
      active.profileId = result.profileId;
      await loadLibraryReadingPreference(active, result.verifiedSession);
      if (!current()) return;
      await validateOfflineLibrarySession(result.profileId, result.verifiedSession);
      if (!current()) return;
      active.preferenceProfile = result.profileId;
      active.preferencesVerified = result.verifiedSession && !active.readingError;
    }
    active.profileId = result.profileId;
    active.copies = result.copies;
    active.copy = metadata && copy?.version === metadata.version ? copy : null;
    const stripped = result.stripped.get(active.sourceId);
    if (stripped?.adaptation) {
      active.editions?.clear();
      active.comparisons?.clear();
      active.notice = 'Адаптация больше недоступна. Сохранён оригинал.';
    }
    if (stripped?.readings) {
      active.revealedReadings?.clear();
      active.notice += (active.notice ? ' ' : '') + 'Чтения удалены из копии. Сохраните материал снова, чтобы получить текущие чтения.';
    }
    if (stripped?.grammar) {
      active.notice += (active.notice ? ' ' : '') + 'Пояснения грамматики изменились. Сохраните материал снова, чтобы получить текущие пояснения.';
    }
    if (active.sourceId && !active.copy) {
      active.error = result.unchecked ? 'Сервер не подтвердил доступ к сохранённой копии.' :
        'Копия отсутствует, изменилась или материал больше недоступен.';
    }
    if (result.removed) active.notice = 'Устаревшие или отозванные копии удалены.';
    if (stripped?.translation || (!active.sourceId && [...result.stripped.values()].some(fields => fields.translation))) {
      active.notice += (active.notice ? ' ' : '') +
        'Редакция перевода изменилась. Сохраните материал снова, чтобы получить текущий перевод.';
    }
    if (result.unchecked && !active.sourceId) active.notice += (active.notice ? ' ' : '') +
      'Связь или проверка доступа к части материалов не удалась.';
    if (libraryCopyNotice?.profileId === result.profileId) active.notice ||= libraryCopyNotice.text;
    libraryCopyNotice = null;
  } catch (error) {
    if (current()) active.error = error.message || 'Не удалось прочитать сохранённые материалы.';
  } finally {
    if (current()) {
      active.busy = false;
      renderOfflineReading(active);
    }
  }
}

async function handleOfflineReading(control) {
  const active = offlineReading;
  if (!active || active.removing || active.busy) return;
  if (control.dataset.action === 'offline-library-retry') {
    await loadOfflineReading(active);
    if (offlineReading === active) main.querySelector('#offline-library-title').focus();
    return;
  }
  if (!active.copy) return;
  if (control.dataset.action === 'offline-library-edition') {
    const index = Number(control.closest('[data-library-fragment]').dataset.libraryFragment);
    toggleLibraryEdition(active, active.copy.fragments[index], control);
    return;
  }
  if (control.dataset.action === 'offline-library-remove') {
    const { profileId, sourceId } = active;
    active.removing = true;
    control.disabled = true;
    try {
      const removed = await removeOfflineDocument(profileId, sourceId, active.copy.version);
      if (offlineReading !== active) return;
      if (removed) {
        libraryCopyNotice = { profileId, text: 'Сохранённая копия удалена.' };
        location.hash = '#/library/offline';
      } else {
        await loadOfflineReading(active);
      }
    } catch {
      if (offlineReading === active) active.error = 'Не удалось удалить копию из хранилища браузера.';
    } finally {
      active.removing = false;
      if (offlineReading === active) {
        renderOfflineReading(active);
        main.querySelector('#offline-library-title').focus();
      }
    }
    return;
  }
  active.offset += control.dataset.action === 'offline-library-prev' ? -30 : 30;
  renderOfflineReading(active);
  main.querySelector('#offline-library-fragments h2')?.focus();
}

function renderLibrarySaveControls(active) {
  if (!active || knowledgeLibrary !== active || active.exerciseAfter !== undefined) return;
  const target = main.querySelector('#library-offline-controls');
  if (!target) return;
  const hadFocus = target.contains(document.activeElement);
  const controlled = Boolean(navigator.serviceWorker?.controller);
  const local = typeof offline.profileId === 'string';
  target.innerHTML = active.source && local ? `<div class="actions library-offline-actions">
    <button type="button" class="button outline" data-action="library-save-offline"${controlled && navigator.onLine ? '' : ' disabled'}${active.copyBusy ? ' aria-disabled="true"' : ''}>Сохранить для чтения без сети</button>
    ${active.copySaved ? button(offlineReadingHref(active.sourceId), 'Открыть сохранённую копию', 'outline') : ''}
  </div>
  ${!controlled ? `<p class="meta">${escape(offline.workerError || 'Готовим приложение к работе без сети…')}</p>` : ''}
  <p class="form-error" id="library-offline-save-error" role="alert">${escape(active.copyError || '')}</p>
  <p class="card-notice" id="library-offline-save-notice" role="status">${escape(active.copyNotice || '')}</p>` : '';
  if (hadFocus) target.querySelector('[data-action="library-save-offline"]')?.focus();
}

async function saveLibraryCopy(active) {
  const profileId = offline.profileId;
  if (!active?.source || active.copyBusy || !navigator.onLine || !navigator.serviceWorker?.controller || !profileId) return;
  active.copyBusy = true;
  active.copyError = '';
  active.copyNotice = '';
  renderLibrarySaveControls(active);
  let previous;
  try {
    previous = await loadOfflineDocument(profileId, active.sourceId);
    const currentProfile = await loadAppSession();
    if (knowledgeLibrary !== active || currentProfile !== profileId) return;
    const copy = await requestOfflineLibrary({ sourceId: active.sourceId, adaptations: 1, readings: 1, grammar: 1, translations: 1 });
    if (knowledgeLibrary !== active || offline.profileId !== profileId) return;
    if (copy?.profileId !== profileId || copy.source?.id !== active.sourceId || copy.source?.sha256 !== active.source.sha256) {
      active.copyError = 'Источник или локальный профиль изменился. Откройте материал ещё раз.';
      return;
    }
    await saveOfflineDocument(copy);
    active.copySaved = true;
    active.copyNotice = 'Копия сохранена для чтения без сети.';
    blockedOfflineVersions.delete(offlineVersionKey(profileId, copy));
  } catch (error) {
    if ([404, 409].includes(error.status) && error.profileId === profileId && previous) {
      try {
        await removeOfflineDocument(profileId, active.sourceId, previous.version);
      } catch {
        blockedOfflineVersions.add(offlineVersionKey(profileId, previous));
      }
      active.copySaved = false;
    }
    active.copyError = error.name === 'QuotaExceededError' ? 'В браузере нет места для сохранения копии.' :
      error.status ? error.message : 'Не удалось сохранить копию. Проверьте связь и хранилище браузера.';
  } finally {
    active.copyBusy = false;
    renderLibrarySaveControls(active);
  }
}

function librarySourceList(active) {
  if (!active.items.length) return '<p>Проверенных материалов пока нет.</p>';
  return `<ul id="library-sources" class="library-sources">${active.items.map(source => `<li class="memory-card">
    <h2 tabindex="-1"><a class="text-link" href="${escape(libraryHref(source.id))}">${cardText(source.displayName)}</a></h2>
    <p class="meta">${escape(source.format.toUpperCase())} · Проверен ${cardTime(source.reviewedAt)}</p>
  </li>`).join('')}</ul>`;
}

function libraryFragmentList(active) {
  if (!active.items.length) return active.q ? '<p>По этому запросу ничего не найдено.</p>' :
    '<p>В этом разделе документа нет фрагментов.</p>';
  return `<ol id="library-fragments" class="library-fragments" aria-label="Фрагменты документа">${active.items.map((fragment, index) => {
    const position = libraryPosition(fragment.position);
    const paragraph = fragment.position?.kind === 'docx-paragraph' && libraryIndex(fragment.position.index, 1);
    const headingId = paragraph ? `library-paragraph-${paragraph}` : `library-position-${index}`;
    const target = paragraph ? libraryHref(active.sourceId, { q: active.q, offset: active.offset + index, paragraph }) : '';
    const label = target ? `<a class="text-link" href="${escape(target)}">${escape(position)}</a>` : escape(position || 'Фрагмент');
    return `<li class="memory-card library-fragment" data-library-fragment="${index}" aria-labelledby="${headingId}">
      <h2 class="library-fragment-position" id="${headingId}" tabindex="-1">${label}</h2>
      <div data-library-fragment-body>${libraryFragmentBody(active, fragment, false)}</div>
    </li>`;
  }).join('')}</ol>`;
}

function renderKnowledgeLibrary(active, focus) {
  if (knowledgeLibrary !== active) return;
  closeLibraryQuestion(false);
  stopLibraryAudio();
  const panel = main.querySelector('#knowledge-library');
  const title = main.querySelector('#library-title');
  const keepFocus = focus && (panel.contains(document.activeElement) || title === document.activeElement ||
    ((active.paragraph || active.exact) && document.activeElement === document.body));
  const searchForm = panel.querySelector('#library-search-form');
  const targeted = active.exerciseAfter !== undefined;
  if (searchForm) {
    title.textContent = active.source?.displayName ?? (active.unavailable ? 'Материал недоступен' : 'Материал');
    document.title = title.textContent + ' · NihongoAI';
    searchForm.hidden = !active.source || targeted;
  }
  const error = panel.querySelector('#library-error');
  error.textContent = active.error;
  panel.querySelector('#library-count').textContent = active.loaded && !targeted ? (active.sourceId
    ? `Фрагментов ${format(active.total)}.` : `Показано материалов ${format(active.items.length)}.`) : '';
  const results = panel.querySelector('#library-results');
  if (!active.loaded) {
    results.innerHTML = active.busy ? '<p role="status">Загружаем библиотеку…</p>' : active.unsupported ? '' :
      '<button class="button outline" type="button" data-action="library-reload">Обновить</button>';
  } else if (targeted) {
    results.innerHTML = '';
  } else {
    const topLink = active.offset ? `<a class="text-link" href="${escape(libraryHref(active.sourceId, { q: active.q }))}">
      ${active.q ? 'К началу результатов' : 'К началу документа'}</a>` : '';
    results.innerHTML = `${active.source ? `<p class="meta library-selection-help" id="library-selection-help">
      Выделите текст, чтобы перенести его в карточку. Без выделения переносится весь фрагмент.</p>${topLink}` : ''}
      ${active.sourceId ? libraryReadingControls(active, active.items) + libraryFragmentList(active) : librarySourceList(active)}
      ${active.hasMore ? `<button type="button" class="button outline library-more" data-action="library-more">${active.sourceId ? 'Ещё фрагменты' : 'Ещё материалы'}</button>` : ''}
      ${active.error ? '<button type="button" class="button outline library-more" data-action="library-reload">Обновить</button>' : ''}`;
  }
  if (!active.busy) panel.querySelectorAll('button[aria-disabled="true"]').forEach(button => button.removeAttribute('aria-disabled'));
  renderLibrarySaveControls(active);
  renderLibraryExercises(active);
  if (keepFocus) {
    const target = panel.querySelector(focus) ?? (!searchForm?.hidden ? searchForm?.querySelector('#library-search') : null);
    (target ?? title).focus();
  }
}

function setKnowledgeLibraryBusy(active) {
  active.busy = true;
  main.querySelectorAll('#knowledge-library button').forEach(button => button.setAttribute('aria-disabled', 'true'));
}

function knowledgeLibraryLoadError(active, error, fallback) {
  active.unavailable = error.status === 404;
  active.unsupported = error.status === 501;
  if (active.unavailable || active.unsupported) {
    active.source = null;
    active.items = [];
    active.loaded = false;
    if (active.exercises) {
      resetLibraryExerciseView(active.exercises);
      active.exercises.open = false;
    }
  }
  active.error = error.status && error.message ? error.message : fallback;
}

function libraryWithoutStudyProgress({ grammarChecks, preparationExercises, ...fragment }) {
  const exercises = preparationExercises?.map(({ status, attempt, followUp, ...exercise }) => exercise);
  return exercises ? { ...fragment, preparationExercises: exercises } : fragment;
}

async function loadKnowledgeLibrary(active, { append = false, focus } = {}) {
  const offset = active.offset + (append ? active.items.length : 0);
  const params = new URLSearchParams({ offset, limit: 30 });
  active.error = '';
  setKnowledgeLibraryBusy(active);
  if (!active.loaded) renderKnowledgeLibrary(active);
  try {
    if (active.exerciseAfter !== undefined && (!active.exerciseId || active.anchorSha256 === undefined ||
        !active.exerciseVersion || !personalLessonId(active.exerciseAfter))) {
      throw Object.assign(new Error('Ссылка на новый пример недействительна.'), { status: 400 });
    }
    if (active.exerciseAttempt !== undefined && (!active.exerciseId || active.anchorSha256 === undefined ||
        !active.exerciseVersion || !personalLessonId(active.exerciseAttempt))) {
      throw Object.assign(new Error('Ссылка на сохранённый результат недействительна.'), { status: 400 });
    }
    if (active.sourceId) {
      params.set('sourceId', active.sourceId);
      if (active.q) params.set('q', active.q);
      if (active.anchorSha256 !== undefined) {
        params.delete('offset');
        params.delete('q');
        params.set('limit', '1');
        for (const key of ['anchorSha256', 'anchorPosition', 'reviewRevision']) params.set(key, active[key]);
      }
      const { source, fragments: loadedFragments, hasMore, total, anchorOffset, profileId, reviewRevision } = await request('library?' + params, {
        signal: AbortSignal.timeout(8000),
      });
      const sameProfile = active.profileId === profileId && offline.profileId === profileId && Boolean(profileId);
      let fragments = sameProfile ? loadedFragments : loadedFragments.map(libraryWithoutStudyProgress);
      const revision = libraryIndex(reviewRevision, 1);
      const conflictingProfile = (!sameProfile && profileId) || offline.profileId !== active.profileId;
      active.studyProfileMismatch = Boolean(conflictingProfile);
      if (conflictingProfile) {
        active.items = active.items.map(libraryWithoutStudyProgress);
        setLibraryReadingPreference(active);
        if (knowledgeLibrary === active) void loadAppSession().catch(() => {});
      }
      if (append && revision !== active.sourceReviewRevision) {
        active.offset = 0;
        if (conflictingProfile) renderKnowledgeLibrary(active);
        await loadKnowledgeLibrary(active, { focus: '#library-search' });
        return;
      }
      let readingProfileMatched;
      if (!conflictingProfile && active.exerciseAfter === undefined && (!append || active.readingMode === undefined) &&
          fragments.some(fragment => fragment.readings || fragment.adaptation?.readings)) {
        readingProfileMatched = await loadLibraryReadingPreference(active, true);
      }
      if (knowledgeLibrary !== active) return;
      if (readingProfileMatched === false || offline.profileId !== active.profileId) {
        active.studyProfileMismatch = true;
        active.items = active.items.map(libraryWithoutStudyProgress);
        fragments = fragments.map(libraryWithoutStudyProgress);
        setLibraryReadingPreference(active);
      }
      active.source = source;
      active.sourceReviewRevision = revision;
      if (libraryIndex(anchorOffset) !== undefined) active.offset = anchorOffset;
      active.items = append ? [...active.items, ...fragments] : fragments;
      active.hasMore = hasMore;
      active.total = total;
      if (!append && active.edition) {
        const target = active.items[0];
        const edition = target?.adaptation;
        if (edition?.revision === active.edition && edition.sha256 === active.editionSha256 &&
            (!active.paragraph || target.position.index === active.paragraph)) {
          (active.editions ??= new Map()).set(libraryEditionKey(active, target), libraryEditionVersion(edition));
        } else active.error = 'Эта редакция адаптации больше недоступна. Открыт оригинал.';
      }
      if (!append && active.grammar && fragments[0]?.grammar?.some(item => item.id === active.grammar)) {
        focus = '#library-fragment-grammar-target';
      }
    } else {
      const { sources, hasMore } = await request('library?' + params, { signal: AbortSignal.timeout(8000) });
      active.items = append ? [...active.items, ...sources] : sources;
      active.hasMore = hasMore;
    }
    active.loaded = true;
    active.unavailable = false;
    active.unsupported = false;
  } catch (error) {
    knowledgeLibraryLoadError(active, error, 'Не удалось загрузить библиотеку. Попробуйте ещё раз.');
    focus = '#library-error';
  }
  active.busy = false;
  renderKnowledgeLibrary(active, focus);
  if (knowledgeLibrary === active && active.source && active.exerciseId && !active.exercises) {
    active.exercises = { open: true, items: [] };
    void loadLibraryExercises(active);
  }
  if (knowledgeLibrary === active && active.source && active.exerciseAfter === undefined &&
      !active.annotations && !active.annotationRequest) void loadSourceAnnotations(active);
}

function selectedReadingText(control) {
  const scope = control.closest('[data-library-edition-panel], [data-library-fragment], .reading, [data-conversation-glossary], [data-recovery-glossary]');
  const selection = document.getSelection();
  if (!scope || !selection || selection.isCollapsed || selection.rangeCount !== 1) return '';
  const range = selection.getRangeAt(0);
  const inside = [...scope.querySelectorAll('[data-glossary-text]')].some(text =>
    text.contains(range.startContainer) && text.contains(range.endContainer));
  if (!inside) return '';
  return scope.matches('[data-library-edition-panel], [data-library-fragment], .lesson-route-panel')
    ? baseReadingText(range) : range.toString();
}

function baseReadingText(range) {
  const readingAt = node => (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement)?.closest('rt');
  const start = readingAt(range.startContainer);
  const end = readingAt(range.endContainer);
  if (start && start === end) return '';
  const base = range.cloneRange();
  if (start) base.setStartAfter(start);
  if (end) base.setEndBefore(end);
  const text = base.cloneContents();
  text.querySelectorAll('rt').forEach(reading => reading.remove());
  text.querySelectorAll('br').forEach(lineBreak => lineBreak.replaceWith('\n'));
  return text.textContent;
}

function selectedLibraryGrammarRange(control) {
  const scope = control.closest('[data-library-edition-panel], [data-library-fragment]');
  const text = scope?.querySelector('[data-glossary-text]');
  const selection = document.getSelection();
  if (!selection || selection.rangeCount !== 1 || selection.isCollapsed) return { status: 'empty' };
  const range = selection.getRangeAt(0);
  if (!text?.contains(range.startContainer) || !text.contains(range.endContainer)) return { status: 'outside' };
  const selected = baseReadingText(range);
  if (!selected) return { status: 'empty' };
  const prefix = document.createRange();
  prefix.selectNodeContents(text);
  const baseText = baseReadingText(prefix);
  prefix.setEnd(range.startContainer, range.startOffset);
  const start = baseReadingText(prefix).length;
  return { status: 'selected', start, end: start + selected.length, baseText };
}

function libraryRangeForClick(control, click) {
  const scope = control.closest('[data-library-edition-panel], [data-library-fragment]');
  const snapshot = readingSelection?.scope === scope ? readingSelection.range : null;
  const live = selectedLibraryGrammarRange(control);
  readingSelection = null;
  return snapshot && (click.detail || live.status === 'empty') ? snapshot : live;
}

function explainLibraryGrammarSelection(active, control, click) {
  const selected = libraryRangeForClick(control, click);
  const scope = control.closest('[data-library-edition-panel], [data-library-fragment]');
  const container = control.closest('[data-library-fragment]');
  const fragment = (active.copy?.fragments ?? active.items)[Number(container.dataset.libraryFragment)];
  const output = scope.querySelector('[data-library-grammar-selection-status]');
  if (selected.status === 'empty') {
    output.textContent = 'Сначала выделите текст в оригинале.';
    return;
  }
  if (selected.status === 'outside') {
    output.textContent = 'Выделите текст целиком внутри этого оригинала.';
    return;
  }
  const notes = selected.baseText === fragment?.text ? fragment.grammar?.filter(({ selectionRange }) =>
    selectionRange && selected.start <= selectionRange.start && selected.end >= selectionRange.end) : [];
  if (!notes?.length) {
    output.textContent = 'Для выделения нет проверенного пояснения. Можно открыть грамматику фрагмента вручную.';
    return;
  }
  const details = scope.querySelector('details.library-grammar');
  if (!details) return;
  details.open = true;
  const heading = details.querySelector(`[data-library-grammar-note="${CSS.escape(notes[0].id)}"] [data-library-grammar-heading]`);
  output.textContent = notes.length === 1 ? 'Проверенное пояснение открыто.' :
    `Найдено пояснений: ${format(notes.length)}. Открыто первое.`;
  heading?.focus();
}

function openLibraryQuestion(control, click) {
  const active = knowledgeLibrary;
  if (!active?.source || active.busy || !active.profileId || !active.sourceReviewRevision || !navigator.onLine ||
      libraryQuestion || glossaryView || annotationEditor) return;
  const selected = libraryRangeForClick(control, click);
  const container = control.closest('[data-library-fragment]');
  const index = Number(container.dataset.libraryFragment);
  const fragment = active.items[index];
  const output = control.closest('[data-library-question-control]').querySelector('[data-library-question-status]');
  output.textContent = '';
  if (selected.status === 'empty') {
    output.textContent = 'Сначала выделите японский текст в оригинале.';
    return;
  }
  if (selected.status === 'outside' || selected.baseText !== fragment?.text) {
    output.textContent = 'Выделите текст целиком внутри этого оригинала.';
    return;
  }
  const { start, end } = selected;
  const text = fragment.text.slice(start, end);
  if (!/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) {
    output.textContent = 'В выделении нужен японский текст.';
    return;
  }
  if (!text.isWellFormed() || text.length > 2000) {
    output.textContent = 'Выделите до 2000 знаков, не разделяя знаки пополам.';
    return;
  }
  main.insertAdjacentHTML('beforeend', `<dialog id="library-question-dialog" class="glossary-dialog library-question-dialog"
    aria-labelledby="library-question-title">
    <header class="glossary-header">
      <h2 id="library-question-title">Вопрос по выделению</h2>
      <button type="button" class="button outline" data-action="library-question-close">Закрыть</button>
    </header>
    <p class="library-question-excerpt" lang="ja">${escape(text)}</p>
    <form id="library-question-form" class="library-question-form">
      <label for="library-question-input">Ваш вопрос</label>
      <textarea id="library-question-input" name="question" rows="3" maxlength="200" required
        placeholder="Как это читается? Что это значит? Как устроена грамматика?"></textarea>
      <button type="submit" class="button primary">Задать вопрос</button>
    </form>
    <p id="library-question-error" class="form-error" role="alert"></p>
    <p id="library-question-progress" class="meta" role="status"></p>
    <div id="library-question-result" tabindex="-1"></div>
  </dialog>`);
  const dialog = main.querySelector('#library-question-dialog');
  libraryQuestion = {
    active, control, dialog, fragment, index, hash: location.hash, start, end,
    profileId: active.profileId, sourceId: active.sourceId,
    anchor: { fragmentSha256: fragment.sha256, position: fragment.position, reviewRevision: active.sourceReviewRevision },
  };
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    closeLibraryQuestion();
  });
  dialog.showModal();
  dialog.querySelector('#library-question-input').focus();
}

function closeLibraryQuestion(restoreFocus = true) {
  const view = libraryQuestion;
  if (!view) return;
  libraryQuestion = null;
  view.request?.abort();
  view.dialog.close();
  view.dialog.remove();
  if (restoreFocus && view.control.isConnected) view.control.focus();
}

function releaseReadingAudio(media, events) {
  events.abort();
  media.pause();
  media.removeAttribute('src');
  media.load();
  media.remove();
}

function stopLibraryAudio(message = '', label = 'Воспроизвести') {
  const playback = libraryAudio;
  if (!playback) return;
  libraryAudio = null;
  releaseReadingAudio(playback.media, playback.events);
  playback.control.textContent = label;
  playback.status.textContent = message;
}

function libraryAudioUrl(track, active, fragment) {
  const value = track.url;
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value, location.href);
    if (url.origin === location.origin && url.pathname === '/api/library/audio' &&
        url.searchParams.get('profileId') === active.profileId &&
        url.searchParams.get('sourceId') === active.sourceId && url.searchParams.get('fragmentSha256') === fragment.sha256 &&
        url.searchParams.get('position') === JSON.stringify(fragment.position) &&
        url.searchParams.get('revision') === String(track.revision) && url.searchParams.get('sha256') === track.sha256 &&
        url.searchParams.get('reviewRevision') === String(active.sourceReviewRevision) &&
        !url.hash && !url.username && !url.password) return url.href;
  } catch { /* Malformed source. */ }
  return null;
}

async function playLibraryAudio(control) {
  const active = knowledgeLibrary;
  if (!active?.source || active.busy || !active.profileId || !active.sourceReviewRevision ||
      active.profileId !== offline.profileId || !navigator.onLine) return;
  const container = control.closest('[data-library-fragment]');
  const panel = control.closest('[data-library-edition-panel]');
  const fragment = active.items[Number(container.dataset.libraryFragment)];
  const track = fragment?.audio;
  if (!track || libraryAdaptationFor(active, fragment, panel?.dataset.libraryEditionPanel)) return;
  const status = control.closest('[data-library-audio]').querySelector('[data-library-audio-status]');
  const url = libraryAudioUrl(track, active, fragment);
  if (!url) {
    status.textContent = 'Не удалось открыть запись для этого фрагмента.';
    return;
  }
  let playback = libraryAudio;
  if (playback?.control === control && playback.playing) {
    playback.playing = false;
    playback.sequence++;
    playback.media.pause();
    control.textContent = 'Продолжить';
    status.textContent = 'Запись на паузе.';
    return;
  }
  if (playback?.control !== control) {
    stopLibraryAudio();
    const media = document.createElement('audio');
    media.hidden = true;
    media.preload = 'none';
    const events = new AbortController();
    playback = { media, events, control, status, sequence: 0 };
    libraryAudio = playback;
    const on = (name, action) => media.addEventListener(name, () => {
      if (libraryAudio === playback) action();
    }, { signal: events.signal });
    on('playing', () => { if (playback.playing) status.textContent = 'Воспроизводится запись.'; });
    on('error', () => stopLibraryAudio('Не удалось воспроизвести запись. Попробуйте ещё раз.'));
    on('ended', () => stopLibraryAudio('Запись завершена.', 'Воспроизвести снова'));
    status.parentElement.append(media);
    media.src = url;
  }
  playback.playing = true;
  const sequence = ++playback.sequence;
  control.textContent = 'Пауза';
  status.textContent = 'Загружается запись.';
  try {
    await playback.media.play();
  } catch {
    if (libraryAudio === playback && playback.sequence === sequence) {
      stopLibraryAudio('Не удалось воспроизвести запись. Попробуйте ещё раз.');
    }
  }
}

const libraryQuestionAnswerKinds = {
  reading: 'Чтение',
  meaning: 'Значение',
  grammar: 'Грамматика',
  translation: 'Перевод на русский',
};

function libraryQuestionAnswerItem(kind, item) {
  if (kind === 'grammar') return `<strong>${cardText(item.title)}</strong><p>${cardText(item.explanation)}</p>`;
  if (kind === 'translation') return `<span class="meta">Редакция ${format(item.revision)} · ${cardText(item.author)}</span>
    <p class="library-translation-text" lang="ru">${escape(item.text)}</p>`;
  return `${jp(item.text)}${item.reading && item.reading !== item.text ? ` · ${jp(item.reading)}` : ''}
    ${kind === 'meaning' ? `<p>${cardText(item.meaning)}</p>` : ''}`;
}

function renderLibraryQuestionAnswer(result, target) {
  const { source } = result;
  const href = libraryHref(source.id, { anchor: source, offset: source.offset, exact: true,
    paragraph: source.position.kind === 'docx-paragraph' ? source.position.index : undefined });
  const detail = result.status === 'clarify'
    ? '<p>Задайте короткий вопрос о чтении, значении, грамматике или русском переводе.</p>'
    : result.answers.filter(group => Object.hasOwn(libraryQuestionAnswerKinds, group.kind)).map(({ kind, items }) =>
      `<section class="library-question-answer" data-library-question-answer="${kind}">
        <h3>${libraryQuestionAnswerKinds[kind]}</h3>
        ${items.length ? `<ul>${items.map(item => `<li>${libraryQuestionAnswerItem(kind, item)}</li>`).join('')}</ul>` :
          '<p>Для этой части вопроса нет подтверждённых данных.</p>'}
      </section>`).join('') || '<p>Для этого выделения нет подтверждённого ответа.</p>';
  target.innerHTML = `${detail}
    <p class="meta library-question-source">${cardText(source.displayName)} · ${escape(libraryPosition(source.position))}
      <a class="text-link" href="${escape(href)}" data-action="library-question-source">Открыть фрагмент</a></p>`;
}

async function submitLibraryQuestion(view) {
  if (view.request) return;
  const { dialog, active, anchor, profileId, sourceId, start, end } = view;
  const input = dialog.querySelector('#library-question-input');
  const submit = dialog.querySelector('[type="submit"]');
  const errorOutput = dialog.querySelector('#library-question-error');
  const progress = dialog.querySelector('#library-question-progress');
  const target = dialog.querySelector('#library-question-result');
  const question = input.value.trim();
  if (!question || question.length > 200) {
    errorOutput.textContent = 'Введите вопрос длиной до 200 знаков.';
    input.focus();
    return;
  }
  const controller = view.request = new AbortController();
  const current = () => libraryQuestion === view && view.request === controller && knowledgeLibrary === active &&
    location.hash === view.hash && offline.profileId === profileId && active.items[view.index] === view.fragment &&
    active.sourceReviewRevision === anchor.reviewRevision && view.control.isConnected;
  input.readOnly = true;
  submit.disabled = true;
  errorOutput.textContent = '';
  progress.textContent = 'Ищем подтверждённый ответ…';
  target.replaceChildren();
  try {
    const data = await request('library/questions', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
      body: JSON.stringify({ profileId, sourceId, anchor, start, end, question }),
    });
    if (!current()) return;
    const source = data.source;
    if (data.profileId !== profileId || source?.id !== sourceId || source.fragmentSha256 !== anchor.fragmentSha256 ||
        libraryPosition(source.position) !== libraryPosition(anchor.position) || source.reviewRevision !== anchor.reviewRevision ||
        libraryIndex(source.offset) === undefined || !['answer', 'unavailable', 'clarify'].includes(data.status) ||
        !Array.isArray(data.answers)) {
      throw new Error('Не удалось подтвердить связь ответа с этим фрагментом.');
    }
    renderLibraryQuestionAnswer(data, target);
    target.focus();
  } catch (error) {
    if (current()) {
      errorOutput.textContent = error instanceof TypeError || error.name === 'TimeoutError' ?
        'Связь прервалась. Вопрос сохранён в поле, его можно отправить снова.' : error.message;
      input.focus();
    }
  } finally {
    if (current()) {
      view.request = null;
      input.readOnly = false;
      submit.disabled = false;
      progress.textContent = '';
    }
  }
}

function readingTextForClick(control, click) {
  const selected = control.dataset.glossaryQuery ?? (click.detail && readingSelection?.control === control
    ? readingSelection.text : selectedReadingText(control));
  readingSelection = null;
  return selected;
}

function librarySourceLabel(source, position) {
  const suffix = ' · ' + position;
  const available = 300 - suffix.length;
  const name = source.displayName.length > available
    ? source.displayName.slice(0, available - 1).replace(/[\uD800-\uDBFF]$/u, '') + '…' : source.displayName;
  return name + suffix;
}

async function openLibraryDraft(active, index, selected, side) {
  const fragment = active.items[index];
  const position = libraryPosition(fragment?.position);
  if (!position || !active.source || typeof active.profileId !== 'string') return;
  const adaptation = libraryAdaptationFor(active, fragment, side);
  const offset = active.offset + index;
  const params = new URLSearchParams({ sourceId: active.sourceId, q: active.q, offset, limit: 1 });
  setKnowledgeLibraryBusy(active);
  try {
    const [profileId, latest] = await Promise.all([
      loadAppSession(), request('library?' + params, { signal: AbortSignal.timeout(8000) }),
    ]);
    if (knowledgeLibrary !== active) return;
    if (profileId !== active.profileId) {
      render(false);
      return;
    }
    if (latest.profileId && latest.profileId !== profileId) {
      active.studyProfileMismatch = true;
      active.items = active.items.map(libraryWithoutStudyProgress);
      setLibraryReadingPreference(active);
      active.busy = false;
      active.error = 'Локальный профиль изменился. Откройте материал ещё раз.';
      renderKnowledgeLibrary(active, '#library-error');
      return;
    }
    const current = latest.fragments[0];
    if (latest.source.id !== active.sourceId || latest.source.sha256 !== active.source.sha256 ||
        current?.sha256 !== fragment.sha256 || libraryPosition(current?.position) !== position) {
      active.items = [];
      active.loaded = false;
      active.busy = false;
      active.error = 'Фрагмент изменился. Обновите документ, чтобы открыть его заново.';
      renderKnowledgeLibrary(active, '#library-error');
      return;
    }
    if (adaptation && (!current.adaptation || libraryEditionVersion(current.adaptation) !== libraryEditionVersion(adaptation))) {
      const key = libraryEditionKey(active, fragment);
      active.editions?.delete(key);
      active.comparisons?.delete(key);
      active.items[index] = latest.profileId === profileId && offline.profileId === profileId
        ? current : libraryWithoutStudyProgress(current);
      active.busy = false;
      active.error = 'Адаптация изменилась или больше недоступна. Черновик не создан.';
      renderKnowledgeLibrary(active, '#library-error');
      return;
    }
    const origin = { profileId: active.profileId, href: libraryHref(active.sourceId, {
      q: active.q, offset, exact: Boolean(adaptation),
      paragraph: fragment.position.kind === 'docx-paragraph' ? fragment.position.index : undefined,
      edition: adaptation && { adaptationRevision: adaptation.revision, adaptationSha256: adaptation.sha256 },
    }) };
    pendingCardDraft = { profileId: active.profileId, attemptContext, origin, values: {
      prompt: selected.trim() ? selected : adaptation ? current.adaptation.text : current.text,
      answer: '',
      sourceLabel: librarySourceLabel(latest.source, adaptation ? `${position} · Адаптация, редакция ${adaptation.revision}` : position),
    } };
    location.hash = '#/cards';
  } catch (error) {
    active.busy = false;
    knowledgeLibraryLoadError(active, error, 'Не удалось проверить материал и локальный профиль. Черновик не создан.');
    renderKnowledgeLibrary(active, '#library-error');
  }
}

function handleKnowledgeLibrary(control, click) {
  const active = knowledgeLibrary;
  if (!active || active.busy) return;
  const { action } = control.dataset;
  if (action === 'library-furigana-toggle') {
    toggleLibraryFragmentReading(active, control);
  } else if (action === 'library-draft') {
    const index = Number(control.closest('[data-library-fragment]').dataset.libraryFragment);
    const side = control.closest('[data-library-edition-panel]')?.dataset.libraryEditionPanel;
    void openLibraryDraft(active, index, readingTextForClick(control, click), side);
  } else if (action === 'library-edition') {
    const index = Number(control.closest('[data-library-fragment]').dataset.libraryFragment);
    toggleLibraryEdition(active, active.items[index], control);
  } else if (action === 'library-personal-add') {
    const index = Number(control.closest('[data-library-fragment]').dataset.libraryFragment);
    const fragment = active.items[index];
    if (!fragment) return;
    const side = control.closest('[data-library-edition-panel]')?.dataset.libraryEditionPanel;
    const adaptation = libraryAdaptationFor(active, fragment, side);
    addPersonalLessonReference(active, control, {
      kind: adaptation ? 'adaptation' : 'original',
      fragmentSha256: fragment.sha256, position: fragment.position, offset: active.offset + index,
      ...(adaptation ? { adaptationRevision: adaptation.revision, adaptationSha256: adaptation.sha256 } : {}),
    });
  } else if (action === 'library-more') {
    const next = `li:nth-child(${active.items.length + 1}) h2`;
    void loadKnowledgeLibrary(active, { append: true, focus: next });
  } else if (action === 'library-reload') {
    void loadKnowledgeLibrary(active, { focus: active.sourceId ? '#library-search' : '#library-sources h2' });
  }
}

function exercisePending(profileId) {
  if (libraryExercisePending?.profileId !== profileId) {
    libraryExercisePending = { profileId, requests: new Map() };
  }
  return libraryExercisePending.requests;
}

function exerciseRequestKey(active, exercise) {
  return JSON.stringify([active.sourceId, exercise.id, exercise.version, exercise.attemptContext,
    active.exerciseAfter, active.exerciseAttempt]);
}

function exerciseAnchorHref(active, anchor, exercise) {
  const reviewRevision = anchor.reviewRevision ?? (active.anchorSha256 === anchor.fragmentSha256 ?
    libraryIndex(active.reviewRevision, 1) : undefined);
  return libraryHref(active.sourceId, {
    offset: anchor.offset,
    exact: true,
    anchor: reviewRevision ? { ...anchor, reviewRevision } : undefined,
    paragraph: anchor.position?.kind === 'docx-paragraph' ? anchor.position.index : undefined,
    exercise,
  });
}

function libraryExerciseFollowUp(active, anchor, followUp) {
  if (active.exerciseAfter !== undefined || !followUp) return '';
  const exact = anchor.reviewRevision || (active.anchorSha256 === anchor.fragmentSha256 && libraryIndex(active.reviewRevision, 1));
  if (!exact) return '';
  const href = exerciseAnchorHref(active, anchor, {
    exerciseId: followUp.exerciseId, exerciseVersion: followUp.version, after: followUp.after,
  });
  return `<a class="button primary" href="${escape(href)}" data-library-exercise-followup>Проверить на новом примере</a>`;
}

function libraryExerciseResult(active, result, exercise) {
  const { source } = result;
  const written = result.kind === 'input';
  const review = written && result.status === 'review';
  return `<div class="library-exercise-result" role="status" tabindex="-1">
    <p><strong>${written ? review ? 'Ответ сохранён для разбора' : 'Ответ принят' : result.correct ? 'Верно' : 'Неверно'}</strong></p>
    ${libraryAnswerMode(result.answerMode)}
    ${active.exerciseAttempt !== undefined ? `<p>Ваш ответ</p><p class="library-exercise-own-answer">${cardText(exercise.savedAnswer)}</p>` : ''}
    ${written ? `<p>Пример ответа: ${cardText(result.example)}</p>` : `<p>Правильный ответ: ${cardText(result.expected)}</p>`}
    <p class="library-fragment-text">${cardText(result.explanation)}</p>
    <p class="library-exercise-source">Источник: ${cardText(source.displayName)} · ${escape(libraryPosition(source.position))}.
      <a class="text-link" href="${escape(exerciseAnchorHref(active, source))}">Открыть источник</a>
    </p>
    <div class="actions library-exercise-actions">
      ${libraryExerciseFollowUp(active, source.reviewRevision ? source : exercise.anchor, result.followUp)}
      ${result.readingCandidate === true ? '<a class="button outline" href="#/cards/candidates" data-library-reading-candidates>К кандидатам в карточки</a>' : ''}
      ${active.exerciseAfter === undefined && active.exerciseAttempt === undefined ?
        '<button type="button" class="button outline" data-action="library-exercise-again">Пройти ещё раз</button>' : ''}
      ${review ? button('#/library/written-reviews', 'Ответы на разбор', 'outline') : ''}
    </div>
  </div>`;
}

function libraryExerciseRow(active, exercise, index) {
  const heading = 'library-exercise-question-' + index;
  const errorId = 'library-exercise-error-' + index;
  const request = exercisePending(active.profileId).get(exerciseRequestKey(active, exercise));
  const chosen = request?.payload.answer ?? exercise.selected;
  const fixed = Boolean(request || exercise.result);
  const answerId = heading + '-answer';
  const written = exercise.kind === 'input';
  const draft = request?.payload.answer ?? active.exercises.drafts?.get(exerciseRequestKey(active, exercise)) ?? exercise.selected ?? '';
  const position = libraryPosition(exercise.anchor.position);
  const targeted = active.exerciseAfter !== undefined;
  return `<li class="memory-card library-exercise" data-library-exercise="${escape(exercise.id)}" aria-labelledby="${heading}">
    <h2 class="library-exercise-question" id="${heading}" tabindex="-1">${cardText(exercise.question)}</h2>
    ${targeted ? `<div class="library-exercise-passage" data-library-exercise-passage>
      <p class="meta">Новый пример NihongoAI</p><p lang="ja">${escape(exercise.passage)}</p>
    </div>` : `<p class="library-exercise-source">${escape(position)}
      <a class="text-link" href="${escape(exerciseAnchorHref(active, exercise.anchor))}">Открыть место</a>
    </p>
    ${personalLessonControl(active, 'library-exercise-personal-add')}`}
    ${!exercise.result && exercise.followUp ? `<div class="actions library-exercise-actions">
      ${libraryExerciseFollowUp(active, exercise.anchor, exercise.followUp)}</div>` : ''}
    ${active.exerciseAttempt !== undefined || (targeted && exercise.result) ? '' : `<form data-library-exercise-form aria-describedby="${errorId}">
      <fieldset${fixed ? ' disabled' : ''}>
        ${written ? `<label for="${answerId}">Ответ по-японски</label>
          <textarea id="${answerId}" name="answer" rows="3" maxlength="240" required lang="ja">\n${escape(draft)}</textarea>`
          : `<legend class="sr-only">Выберите один ответ</legend>
          ${exercise.options.map((option, index) => `<label class="library-exercise-option">
          <input type="radio" name="answer" value="${index}" required${chosen === option ? ' checked' : ''}>
          <span>${cardText(option)}</span>
        </label>`).join('')}`}
      </fieldset>
      ${fixed ? '' : '<button type="submit" class="button primary">Ответить</button>'}
    </form>`}
    ${written && !fixed && !targeted && active.exerciseAttempt === undefined && active.exercises.voice?.transcription && navigator.onLine ?
      `<div class="library-exercise-voice" data-library-exercise-voice>
        <button type="button" class="button outline" data-action="library-exercise-voice" aria-expanded="false"
          aria-controls="${answerId}-voice">Ответить голосом</button>
        <div id="${answerId}-voice" data-library-exercise-voice-panel hidden></div>
      </div>` : ''}
    <p class="form-error library-exercise-error" id="${errorId}" role="alert" tabindex="-1">${escape(exercise.error || (request && !request.busy
      ? 'Подтверждение ответа потеряно. Можно повторить отправку.' : ''))}</p>
    ${request ? request.busy ? '<p role="status">Проверяем ответ…</p>' :
      '<button type="button" class="button outline" data-action="library-exercise-retry">Повторить отправку</button>' : ''}
    ${exercise.result ? libraryExerciseResult(active, exercise.result, exercise) : ''}
  </li>`;
}

function renderLibraryExercises(active, focus) {
  if (knowledgeLibrary !== active) return;
  const panel = main.querySelector('#library-exercises');
  if (!panel) return;
  const view = active.exercises;
  const keepFocus = Boolean(focus) || panel.contains(document.activeElement);
  const currentInput = !focus && panel.contains(document.activeElement) &&
    document.activeElement.matches('textarea[name="answer"]') ? document.activeElement : null;
  closeLibraryExerciseVoice();
  panel.hidden = !active.source;
  panel.innerHTML = active.source ? `<button class="button outline" type="button" data-action="library-exercises-toggle"
    aria-expanded="${Boolean(view?.open)}" aria-controls="library-exercises-content">Задания по тексту</button>
    <div id="library-exercises-content"${view?.open ? '' : ' hidden'}>
      <p class="form-error" id="library-exercises-error" role="alert" tabindex="-1">${escape(view?.error || '')}</p>
      ${view?.items.length ? `<ol id="library-exercise-list" class="library-fragments" aria-label="Задания по тексту">
        ${view.items.map((exercise, index) => libraryExerciseRow(active, exercise, index)).join('')}
      </ol>` : ''}
      ${view?.loading ? '<p role="status">Загружаем задания…</p>' : ''}
      ${view?.open && !view.loading && view.loaded && !view.items.length ? '<p role="status">Для этого материала пока нет заданий.</p>' : ''}
      <div class="actions library-exercise-actions">
        ${active.exerciseId ? button(escape(libraryHref(active.sourceId)), 'Все задания по тексту', 'outline') : ''}
        ${view?.error && navigator.onLine && !view.loading ? '<button type="button" class="button outline" data-action="library-exercises-reload">Обновить задания</button>' : ''}
        ${view?.hasMore && !view.loading ? '<button type="button" class="button outline" data-action="library-exercises-more">Ещё задания</button>' : ''}
      </div>
    </div>` : '';
  if (keepFocus) {
    const target = focus ? panel.querySelector(focus) : currentInput && panel.querySelector('#' + currentInput.id);
    (target ?? panel.querySelector('[data-action="library-exercises-toggle"]'))?.focus();
    if (currentInput && target) target.setSelectionRange(currentInput.selectionStart, currentInput.selectionEnd);
  }
}

function hideUnverifiedExercises(active, message, focus) {
  resetLibraryExerciseView(active.exercises, message);
  renderLibraryExercises(active, focus);
}

function resetLibraryExerciseView(view, error = '') {
  view.controller?.abort();
  Object.assign(view, { controller: null, items: [], loaded: false, loading: false, hasMore: false, voice: null, error });
}

async function loadLibraryExercises(active, append = false) {
  const { exercises: view, profileId, sourceId } = active;
  const targeted = active.exerciseAfter !== undefined;
  if (!navigator.onLine) {
    hideUnverifiedExercises(active, 'Задания доступны при подключении к серверу.');
    return;
  }
  if (view.loading) return;
  const controller = new AbortController();
  const offset = append ? view.items.length : 0;
  view.controller = controller;
  view.loading = true;
  view.error = '';
  renderLibraryExercises(active);
  const current = () => knowledgeLibrary === active && view.open && view.controller === controller && Boolean(active.source);
  try {
    const params = new URLSearchParams({ sourceId, offset, limit: 30 });
    if (active.exerciseId) {
      params.set('exerciseId', active.exerciseId);
      if (active.exerciseVersion) params.set('version', active.exerciseVersion);
      if (targeted) params.set('after', active.exerciseAfter);
      if (active.exerciseAttempt !== undefined) params.set('attempt', active.exerciseAttempt);
    }
    const [sessionProfile, data] = await Promise.all([
      loadAppSession(), request('library/exercises?' + params, {
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
      }),
    ]);
    if (!current()) return;
    if (sessionProfile !== profileId || data.profileId !== profileId) {
      hideUnverifiedExercises(active, 'Локальный профиль изменился. Откройте задания заново.', '#library-exercises-error');
      return;
    }
    if (typeof data.attemptContext !== 'string' || !Array.isArray(data.exercises) ||
        data.exercises.some(item => !Number.isSafeInteger(item?.attemptRevision) || item.attemptRevision < 0)) {
      throw new Error('В заданиях нет ревизии для отправки ответа.');
    }
    for (const exercise of data.exercises) exercise.attemptContext = data.attemptContext;
    if (active.exerciseId && active.anchorSha256 !== undefined) {
      const [exercise] = data.exercises;
      const [fragment] = active.items;
      if (data.exercises.length !== 1 || exercise?.id !== active.exerciseId ||
          (active.exerciseVersion && exercise.version !== active.exerciseVersion) ||
          !fragment || exercise.anchor?.fragmentSha256 !== fragment.sha256 ||
          JSON.stringify(exercise.anchor.position) !== JSON.stringify(fragment.position) ||
          exercise.anchor.offset !== active.offset ||
          (exercise.anchor.reviewRevision !== undefined && exercise.anchor.reviewRevision !== Number(active.reviewRevision)) ||
          (targeted && (typeof exercise.passage !== 'string' || !exercise.passage.trim()))) {
        hideUnverifiedExercises(active, 'Задание недоступно для этого фрагмента.', '#library-exercises-error');
        return;
      }
      if (active.exerciseAttempt !== undefined &&
          (!exercise.savedResult || typeof exercise.savedAnswer !== 'string')) {
        hideUnverifiedExercises(active, 'Сохранённый результат сейчас недоступен.', '#library-exercises-error');
        return;
      }
      if (exercise.savedResult && (targeted || active.exerciseAttempt !== undefined)) {
        const result = exercise.savedResult;
        if (result.exerciseId !== exercise.id || result.version !== exercise.version || result.source?.id !== sourceId ||
            result.source.fragmentSha256 !== exercise.anchor.fragmentSha256 || result.source.offset !== exercise.anchor.offset) {
          hideUnverifiedExercises(active, 'Не удалось подтвердить версию сохранённого ответа.', '#library-exercises-error');
          return;
        }
        exercisePending(profileId).delete(exerciseRequestKey(active, exercise));
        exercise.result = result;
      }
    }
    view.items = append ? [...view.items, ...data.exercises] : data.exercises;
    view.voice = data.voice ?? (append ? view.voice : null);
    view.loaded = true;
    view.hasMore = data.hasMore;
    view.loading = false;
    renderLibraryExercises(active, active.exerciseId && data.exercises.length ? '#library-exercise-question-0'
      : append && data.exercises.length ? '#library-exercise-question-' + offset : undefined);
  } catch (error) {
    if (current()) hideUnverifiedExercises(active, error.status ? error.message :
      'Не удалось загрузить задания. Проверьте подключение к серверу.', '#library-exercises-error');
  } finally {
    if (view.controller === controller) view.controller = null;
  }
}

async function refreshLibraryPreparation(active, exercise) {
  const index = active.items.findIndex(fragment => fragment.preparationExercises?.some(entry =>
    entry.id === exercise.id && entry.version === exercise.version));
  if (index < 0 || active.exerciseAfter !== undefined || active.studyProfileMismatch) return;
  const fragment = active.items[index];
  const reviewRevision = active.sourceReviewRevision;
  const params = new URLSearchParams({ sourceId: active.sourceId, limit: 1, reviewRevision,
    anchorSha256: fragment.sha256, anchorPosition: JSON.stringify(fragment.position) });
  const refreshes = active.preparationRefreshes ??= new Map();
  const controller = new AbortController();
  refreshes.get(fragment)?.abort();
  refreshes.set(fragment, controller);
  try {
    const data = await request('library?' + params, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]) });
    if (controller.signal.aborted || knowledgeLibrary !== active || active.items[index] !== fragment ||
        active.studyProfileMismatch || offline.profileId !== active.profileId || data.profileId !== active.profileId ||
        data.source?.id !== active.sourceId || data.reviewRevision !== reviewRevision) return;
    const [updated] = data.fragments;
    if (updated?.sha256 !== fragment.sha256 || libraryPosition(updated.position) !== libraryPosition(fragment.position)) return;
    const current = { ...fragment, preparationExercises: updated.preparationExercises };
    active.items[index] = current;
    const row = main.querySelector(`#library-fragments [data-library-fragment="${index}"]`);
    const original = row?.querySelector('[data-library-edition-panel="original"]') ??
      (row?.querySelector('[data-library-edition-panel]') ? null : row);
    if (original) updateLibraryReadingGuide(active, current, original);
  } catch {
    // The saved result stays available. A later source visit loads fresh preparation data.
  } finally {
    if (refreshes.get(fragment) === controller) refreshes.delete(fragment);
  }
}

async function answerLibraryExercise(active, exercise, answer) {
  if (!active.exercises.open || active.busy || !active.source || exercise.result) return;
  closeLibraryExerciseVoice();
  const requests = exercisePending(active.profileId);
  const key = exerciseRequestKey(active, exercise);
  let pending = requests.get(key);
  const written = exercise.kind === 'input';
  if (pending?.busy || (!pending && (written ? typeof answer !== 'string' || answer.length > 240 : !exercise.options.includes(answer)))) return;
  const selector = `[data-library-exercise="${CSS.escape(exercise.id)}"]`;
  if (!pending && written && !answer.trim()) {
    exercise.error = 'Введите ответ по-японски.';
    renderLibraryExercises(active, selector + ' .library-exercise-error');
    return;
  }
  if (!navigator.onLine) {
    hideUnverifiedExercises(active, 'Задания доступны при подключении к серверу.', '#library-exercises-error');
    return;
  }
  if (!pending) {
    const voiceDraftId = written ? active.exercises.voiceDrafts?.get(key) : undefined;
    pending = { payload: { profileId: active.profileId, exerciseId: exercise.id, version: exercise.version,
      attemptContext: exercise.attemptContext, attemptRevision: exercise.attemptRevision,
      answer, requestId: crypto.randomUUID(),
      ...(voiceDraftId ? { voiceDraftId } : {}),
      ...(active.exerciseAfter !== undefined ? { after: active.exerciseAfter } : {}) } };
    requests.set(key, pending);
    exercise.selected = answer;
  }
  pending.busy = true;
  exercise.error = '';
  renderLibraryExercises(active);
  let focus = selector + ' .library-exercise-error';
  const current = () => knowledgeLibrary === active && active.exercises.open && active.source &&
    offline.profileId === active.profileId && active.exercises.items.includes(exercise);
  try {
    const data = await request('library/exercises', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify(pending.payload),
    });
    const result = data?.result;
    if (data?.profileId !== active.profileId || result?.exerciseId !== exercise.id || result.version !== exercise.version ||
        result.source?.id !== active.sourceId || result.source?.fragmentSha256 !== exercise.anchor.fragmentSha256 ||
        result.source.offset !== exercise.anchor.offset || !Number.isSafeInteger(data.attemptRevision) ||
        data.attemptRevision < 1 ||
        (written && (result.kind !== 'input' || !['correct', 'review'].includes(result.status)))) {
      if (current()) hideUnverifiedExercises(active, 'Не удалось подтвердить профиль или версию задания.', '#library-exercises-error');
      return;
    }
    if (current()) {
      requests.delete(key);
      exercise.attemptRevision = data.attemptRevision;
      exercise.result = result;
      focus = selector + ' .library-exercise-result';
      void refreshLibraryPreparation(active, exercise);
    }
  } catch (error) {
    if (error.status >= 400 && error.status < 500 && error.status !== 408) requests.delete(key);
    if (current()) {
      if ([401, 403, 404, 409].includes(error.status)) {
        hideUnverifiedExercises(active, error.message, '#library-exercises-error');
      } else {
        exercise.error = requests.has(key) ? 'Подтверждение ответа потеряно. Можно повторить отправку.' :
          error.message || 'Не удалось отправить ответ.';
        if (requests.has(key)) focus = selector + ' [data-action="library-exercise-retry"]';
      }
    }
  } finally {
    pending.busy = false;
    const latest = knowledgeLibrary;
    if (current()) renderLibraryExercises(active, focus);
    else if (latest?.sourceId === active.sourceId && latest.profileId === active.profileId && latest.exercises?.open) {
      renderLibraryExercises(latest);
    }
  }
}

function libraryExerciseFor(active, control) {
  const id = control.closest('[data-library-exercise]')?.dataset.libraryExercise;
  return active.exercises?.items.find(exercise => exercise.id === id);
}

function closeLibraryExerciseVoice(restoreFocus = false) {
  const view = libraryExerciseVoice;
  if (!view) return;
  libraryExerciseVoice = null;
  view.recorder.close();
  view.panel.replaceChildren();
  view.panel.hidden = true;
  view.toggle.setAttribute('aria-expanded', 'false');
  if (restoreFocus && view.toggle.isConnected) view.toggle.focus();
}

function openLibraryExerciseVoice(active, exercise, toggle) {
  if (libraryExerciseVoice?.toggle === toggle) {
    closeLibraryExerciseVoice(true);
    return;
  }
  const { profileId, sourceId } = active;
  const { id: exerciseId, version, attemptContext: exerciseContext, attemptRevision } = exercise;
  const sessionContext = attemptContext;
  const limits = active.exercises.voice;
  const input = toggle.closest('[data-library-exercise]').querySelector('textarea[name="answer"]');
  if (!navigator.onLine || !limits?.transcription || !input || input.disabled || exercise.result ||
      profileId !== offline.profileId || !profileId || !exerciseContext || !Number.isSafeInteger(attemptRevision) ||
      active.exerciseAttempt !== undefined) return;
  closeLibraryExerciseVoice();
  const panel = toggle.parentElement.querySelector('[data-library-exercise-voice-panel]');
  panel.innerHTML = '<p class="form-error library-exercise-voice-error" data-library-voice-insert-error role="alert" tabindex="-1"></p><div data-library-exercise-recorder></div>';
  panel.hidden = false;
  toggle.setAttribute('aria-expanded', 'true');
  const view = { toggle, panel };
  let recognizedDraftId;
  libraryExerciseVoice = view;
  const current = () => libraryExerciseVoice === view && knowledgeLibrary === active && offline.profileId === profileId &&
    attemptContext === sessionContext && exercise.attemptContext === exerciseContext && exercise.attemptRevision === attemptRevision &&
    active.exercises.open && active.exercises.items.includes(exercise) && !exercise.result && input.isConnected && !input.disabled;
  view.recorder = mountSenseiVoice(panel.querySelector('[data-library-exercise-recorder]'), {
    profileId, limits, beforeRecording: stopLibraryAudio, beforePlayback: stopLibraryAudio,
    request: async (_path, options) => {
      recognizedDraftId = undefined;
      const headers = { ...options.headers, 'X-Nihongo-Source-Id': sourceId,
        'X-Nihongo-Exercise-Id': exerciseId, 'X-Nihongo-Version': version,
        'X-Nihongo-Attempt-Context': exerciseContext, 'X-Nihongo-Attempt-Revision': String(attemptRevision) };
      const data = await request('library/exercises/voice', { ...options, headers });
      if (!current() || data?.profileId !== profileId || data.sourceId !== sourceId || data.exerciseId !== exerciseId ||
          data.version !== version || data.attemptContext !== exerciseContext || data.attemptRevision !== attemptRevision) {
        throw new Error('Не удалось подтвердить, к какому заданию относится распознавание.');
      }
      recognizedDraftId = personalLessonId(data.voiceDraftId) ? data.voiceDraftId : undefined;
      return data;
    },
    onTranscript(text) {
      if (!current()) return;
      const { selectionStart, selectionEnd, value, maxLength } = input;
      if (value.length - (selectionEnd - selectionStart) + text.length > maxLength) {
        queueMicrotask(() => {
          if (!current()) return;
          panel.querySelector('.sensei-voice-status').textContent = '';
          const output = panel.querySelector('[data-library-voice-insert-error]');
          output.textContent = 'Текст не помещается в черновик. Сократите черновик или запишите более короткий ответ.';
          output.focus();
        });
        return;
      }
      input.setRangeText(text, selectionStart, selectionEnd, 'end');
      const key = exerciseRequestKey(active, exercise);
      if (recognizedDraftId) (active.exercises.voiceDrafts ??= new Map()).set(key, recognizedDraftId);
      else if (selectionStart === 0 && selectionEnd === value.length) active.exercises.voiceDrafts?.delete(key);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      closeLibraryExerciseVoice();
      input.focus();
    },
  });
  panel.querySelector('[data-voice="start"]:not([hidden])')?.focus();
}

function handleLibraryExercises(active, control) {
  if (!active?.source || active.busy) return;
  const { action } = control.dataset;
  if (action === 'library-exercises-toggle') {
    const view = active.exercises ??= { open: false, items: [] };
    view.open = !view.open;
    if (view.open) void loadLibraryExercises(active);
    else {
      resetLibraryExerciseView(view);
      renderLibraryExercises(active);
    }
    return;
  }
  if (action === 'library-exercises-more' || action === 'library-exercises-reload') {
    void loadLibraryExercises(active, action === 'library-exercises-more');
    return;
  }
  const exercise = libraryExerciseFor(active, control);
  if (!exercise) return;
  if (action === 'library-exercise-voice') openLibraryExerciseVoice(active, exercise, control);
  else if (action === 'library-exercise-personal-add') addPersonalLessonReference(active, control, {
    kind: 'exercise', fragmentSha256: exercise.anchor.fragmentSha256, position: exercise.anchor.position,
    offset: exercise.anchor.offset, exerciseId: exercise.id, exerciseVersion: exercise.version,
  });
  else if (action === 'library-exercise-retry') void answerLibraryExercise(active, exercise);
  else if (action === 'library-exercise-again') {
    exercise.result = null;
    exercise.selected = null;
    const key = exerciseRequestKey(active, exercise);
    active.exercises.drafts?.delete(key);
    active.exercises.voiceDrafts?.delete(key);
    renderLibraryExercises(active, `[data-library-exercise="${CSS.escape(exercise.id)}"] [name="answer"]`);
  }
}

function readingHistoryFilterHref({ status, stage, sourceId }) {
  const params = new URLSearchParams();
  if (status) params.set('status', status);
  if (stage) params.set('stage', stage);
  if (sourceId) params.set('sourceId', sourceId);
  return '#/library/reading-history' + (params.size ? '?' + params : '');
}

function readingHistoryPage() {
  return `<a class="text-link back" href="#/library">Библиотека</a>
    <header class="page-heading"><h1 id="reading-history-title" tabindex="-1">История чтения</h1></header>
    <section class="library-reading-history">
      <div class="library-reading-history-filters">
        <div><label for="reading-history-status">Результат</label>
          <select id="reading-history-status">
            <option value="">Все результаты</option>
            ${Object.entries(readingHistoryStatuses).map(([status, label]) =>
              `<option value="${status}"${route.status === status ? ' selected' : ''}>${label}</option>`).join('')}
          </select></div>
        <div><label for="reading-history-stage">Вид задания</label>
          <select id="reading-history-stage">
            <option value="">Все виды</option>
            ${Object.entries(readingHistoryStages).map(([stage, label]) =>
              `<option value="${stage}"${route.stage === stage ? ' selected' : ''}>${label}</option>`).join('')}
          </select></div>
        <div><label for="reading-history-source">Материал</label>
          <select id="reading-history-source" disabled><option value="">Все материалы</option></select></div>
      </div>
      <p class="form-error" id="reading-history-error" role="alert"></p>
      <div id="reading-history-results"></div>
    </section>`;
}

function libraryReadingAttemptHref(source, exercise) {
  return libraryHref(source.id, {
    offset: source.offset, exact: true, anchor: source, exercise,
    paragraph: source.position?.kind === 'docx-paragraph' ? source.position.index : undefined,
  });
}

function readingHistoryRow(attempt) {
  const { after, answeredAt, available, exerciseId, followUp, question, source, stage, status, version } = attempt;
  const accessible = available && source && question;
  const kind = readingHistoryStages[stage] ?? readingHistoryStages.unknown;
  return `<li class="memory-card library-reading-history-row" data-reading-history-attempt data-status="${escape(status)}"
    data-stage="${escape(stage)}" data-available="${Boolean(accessible)}">
    <h2 tabindex="-1">${accessible ? cardText(question) : 'Задание недоступно'}</h2>
    <p class="meta"><time datetime="${escape(answeredAt)}">${cardTime(answeredAt)}</time>
      · ${escape(kind)} · <strong>${escape(readingHistoryStatuses[status])}</strong></p>
    ${libraryAnswerMode(attempt.answerMode)}
    ${accessible ? `<p class="meta">${cardText(source.displayName)} · ${escape(libraryPosition(source.position))}</p>
      <div class="actions library-reading-history-actions">
        <a class="text-link" href="${escape(libraryReadingAttemptHref(source, {
          exerciseId, exerciseVersion: version, after, attempt: attempt.requestId,
        }))}">Открыть результат</a>
        ${followUp ? `<a class="button primary" href="${escape(libraryReadingAttemptHref(source, {
          exerciseId: followUp.exerciseId, exerciseVersion: followUp.version, after: followUp.after,
        }))}" data-library-exercise-followup>Проверить на новом примере</a>` : ''}
      </div>` : ''}
  </li>`;
}

function libraryAnswerMode(mode) {
  return Object.hasOwn(libraryAnswerModes, mode) ?
    `<p class="meta library-answer-mode" data-library-answer-mode="${mode}">${libraryAnswerModes[mode]}</p>` : '';
}

function readingHistoryBreakdown(rows, heading, kind) {
  const methods = kind === 'answer-modes';
  const display = methods ? rows?.filter(row => Object.hasOwn(libraryAnswerModes, row.mode)) : rows;
  if (!display?.length) return '';
  return `<section class="library-reading-history-breakdown" data-reading-history-breakdown="${kind}">
    <h2>${cardText(heading)}</h2>
    <ul>${display.map(row => `<li ${methods ? `data-reading-history-answer-mode-summary="${row.mode}"` :
      `data-reading-history-stage-summary="${escape(row.stage)}"`}>
      <p><strong>${methods ? libraryAnswerModes[row.mode] : readingHistoryStages[row.stage] ?? readingHistoryStages.unknown}</strong></p>
      <p class="meta">${Object.entries(readingHistoryStatuses).map(([status, label]) =>
        `<span data-reading-history-count="${status}">${label} ${format(row[status])}</span>`).join(' · ')}</p>
    </li>`).join('')}</ul>
  </section>`;
}

function renderReadingHistory(active) {
  if (readingHistoryView !== active) return;
  main.querySelector('#reading-history-error').textContent = active.error;
  const material = main.querySelector('#reading-history-source');
  const materials = active.breakdown?.materials ?? [];
  material.innerHTML = '<option value="">Все материалы</option>' + materials.map(({ source }) =>
    `<option value="${escape(source.id)}">${escape(source.displayName)}</option>`).join('');
  material.value = materials.some(({ source }) => source.id === active.sourceId) ? active.sourceId : '';
  material.disabled = !materials.length;
  const chosen = materials.find(({ source }) => source.id === active.sourceId);
  const unavailable = active.breakdown?.unavailable?.filter(row => row.correct || row.incorrect || row.review);
  const { attempts } = active;
  main.querySelector('#reading-history-results').innerHTML = `
    ${active.summary ? `<dl class="library-reading-history-summary" aria-label="Все попытки профиля">
      ${Object.entries(readingHistoryStatuses).map(([status, label]) => `<div data-reading-history-summary="${status}">
        <dt>${label}</dt><dd>${format(active.summary[status])}</dd></div>`).join('')}
    </dl>` : ''}
    ${readingHistoryBreakdown(active.breakdown?.stages, 'По видам заданий', 'stages')}
    ${readingHistoryBreakdown(active.breakdown?.answerModes, 'По способам ввода письменных ответов', 'answer-modes')}
    ${chosen ? readingHistoryBreakdown(chosen.stages, `По материалу «${chosen.source.displayName}»`, 'material') : ''}
    ${readingHistoryBreakdown(unavailable, 'Недоступные материалы', 'unavailable')}
    ${attempts.length ? `<ol id="reading-history-list" class="library-fragments" aria-label="Попытки">
      ${attempts.map(readingHistoryRow).join('')}</ol>` : ''}
    ${active.controller ? '<p role="status">Загружаем историю чтения…</p>' :
      active.summary && !attempts.length ? `<p role="status">${active.stage || active.sourceId ?
        'Нет попыток по выбранным фильтрам.' : active.status ?
          'Попыток с таким результатом пока нет.' : 'Попыток пока нет.'}</p>` : ''}
    ${active.error && navigator.onLine ?
      '<button class="button outline library-more" type="button" data-action="reading-history-reload">Обновить историю</button>' : ''}
    ${active.hasMore && !active.error && !active.controller ?
      '<button class="button outline library-more" type="button" data-action="reading-history-more">Ещё попытки</button>' : ''}`;
}

async function loadReadingHistory(active, { append = false, focus = false } = {}) {
  if (readingHistoryView !== active || active.controller) return;
  const { profileId, status, stage, sourceId } = active;
  if (!navigator.onLine || !profileId) {
    active.error = 'История доступна в локальном профиле при подключении к серверу.';
    renderReadingHistory(active);
    return;
  }
  const offset = append ? active.attempts.length : 0;
  const params = new URLSearchParams({ offset, limit: 30 });
  if (status) params.set('status', status);
  if (stage) params.set('stage', stage);
  if (sourceId) params.set('sourceId', sourceId);
  const controller = active.controller = new AbortController();
  const current = () => readingHistoryView === active && active.controller === controller;
  active.error = '';
  renderReadingHistory(active);
  try {
    const [sessionProfile, data] = await Promise.all([
      loadAppSession(), request('library/reading-history?' + params, {
        cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
      }),
    ]);
    if (!current()) return;
    if (data.profileId !== profileId || sessionProfile !== profileId || offline.profileId !== profileId) {
      throw Object.assign(new Error('Локальный профиль изменился. Откройте историю ещё раз.'), { status: 409 });
    }
    if (sourceId && data.breakdown && !data.breakdown.materials.some(({ source }) => source.id === sourceId)) {
      location.replace(readingHistoryFilterHref({ status, stage }));
      return;
    }
    active.attempts = append ? [...active.attempts, ...data.attempts] : data.attempts;
    active.summary = data.summary;
    active.breakdown = data.breakdown;
    active.hasMore = data.hasMore;
  } catch (error) {
    if (!current()) return;
    if (sourceId && error.status === 404) {
      location.replace(readingHistoryFilterHref({ status, stage }));
      return;
    }
    active.attempts = [];
    active.summary = null;
    active.breakdown = null;
    active.hasMore = false;
    active.error = error.status ? error.message : 'Не удалось загрузить историю. Проверьте подключение к серверу.';
  } finally {
    if (current()) {
      active.controller = null;
      renderReadingHistory(active);
      if (focus && document.activeElement === document.body) {
        (main.querySelector('[data-action="reading-history-reload"]') ??
          main.querySelector(`#reading-history-list li:nth-child(${offset + 1}) h2`) ??
          main.querySelector('[data-action="reading-history-more"]') ??
          main.querySelector('#reading-history-status')).focus();
      }
    }
  }
}

function writtenReviewsPage() {
  return `<a class="text-link back" href="#/library">Библиотека</a>
    <header class="page-heading"><h1 id="written-reviews-title" tabindex="-1">Ответы на разбор</h1></header>
    <p class="form-error" id="written-reviews-error" role="alert"></p>
    <div id="written-reviews-results"></div>`;
}

function writtenReviewRow(record) {
  const { source } = record;
  const available = record.available === true && source;
  const exact = available ? libraryHref(source.id, {
    offset: source.offset, exact: true, anchor: source,
    paragraph: source.position?.kind === 'docx-paragraph' ? source.position.index : undefined,
    exercise: { exerciseId: record.exerciseId, exerciseVersion: record.version },
  }) : null;
  return `<li class="memory-card library-written-review" data-library-written-review>
    <h2 tabindex="-1">${available ? cardText(record.question) : 'Задание недоступно'}</h2>
    <p class="meta">${cardTime(record.answeredAt)}</p>
    ${libraryAnswerMode(record.answerMode)}
    <p>Ваш ответ</p>
    <p class="library-fragment-text" lang="ja">${escape(record.answer)}</p>
    ${available ? `<p class="library-fragment-text">Пример ответа: ${cardText(record.example)}</p>
      <p class="library-fragment-text">${cardText(record.explanation)}</p>
      <p class="meta">${cardText(source.displayName)} · ${escape(libraryPosition(source.position))}</p>
      <a class="text-link" href="${escape(exact)}">Открыть задание</a>` : ''}
  </li>`;
}

function renderWrittenReviews(active) {
  if (writtenReviewsView !== active) return;
  main.querySelector('#written-reviews-error').textContent = active.error;
  main.querySelector('#written-reviews-results').innerHTML = `
    ${active.answers.length ? `<ol class="library-fragments" aria-label="Сохранённые ответы">
      ${active.answers.map(writtenReviewRow).join('')}</ol>` : ''}
    ${active.controller ? '<p role="status">Загружаем ответы…</p>' :
      active.loaded && !active.answers.length ? '<p>Ответов на разбор пока нет.</p>' : ''}
    ${active.error && navigator.onLine ?
      '<button class="button outline library-more" type="button" data-action="written-reviews-reload">Обновить ответы</button>' : ''}
    ${active.hasMore && !active.error && !active.controller ?
      '<button class="button outline library-more" type="button" data-action="written-reviews-more">Ещё ответы</button>' : ''}`;
}

async function loadWrittenReviews(active, append = false, focus = false) {
  if (writtenReviewsView !== active || active.controller) return;
  const { profileId } = active;
  if (!navigator.onLine || !profileId) {
    active.error = 'Ответы доступны в локальном профиле при подключении к серверу.';
    renderWrittenReviews(active);
    return;
  }
  const offset = append ? active.answers.length : 0;
  const controller = active.controller = new AbortController();
  const current = () => writtenReviewsView === active && active.controller === controller;
  active.error = '';
  renderWrittenReviews(active);
  try {
    const params = new URLSearchParams({ offset, limit: 30 });
    const [sessionProfile, data] = await Promise.all([
      loadAppSession(), request('library/written-reviews?' + params, {
        cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
      }),
    ]);
    if (!current()) return;
    if (data.profileId !== profileId || sessionProfile !== profileId || offline.profileId !== profileId) {
      throw Object.assign(new Error('Локальный профиль изменился. Откройте ответы ещё раз.'), { status: 409 });
    }
    active.answers = append ? [...active.answers, ...data.answers] : data.answers;
    active.hasMore = data.hasMore;
    active.loaded = true;
  } catch (error) {
    if (!current()) return;
    active.answers = [];
    active.loaded = false;
    active.hasMore = false;
    active.error = error.message && error.status ? error.message : 'Не удалось загрузить ответы. Проверьте подключение к серверу.';
  } finally {
    if (current()) {
      active.controller = null;
      renderWrittenReviews(active);
      if (focus && document.activeElement === document.body) {
        (main.querySelector(`[data-library-written-review]:nth-child(${offset + 1}) h2`) ??
          main.querySelector('#written-reviews-title')).focus();
      }
    }
  }
}

function getAnnotationWorkspace() {
  if (!annotationWorkspace || annotationWorkspace.profileId !== offline.profileId) {
    annotationWorkspace = { profileId: offline.profileId, drafts: new Map(), pending: new Map(), busy: new Set() };
  }
  return annotationWorkspace;
}

function annotationKey({ sourceId, kind, fragmentSha256, position }) {
  return JSON.stringify([sourceId, kind, fragmentSha256, position.kind, position.index,
    position.startLine, position.endLine, position.startMs, position.endMs]);
}

function annotationTarget(active, fragment, kind, index) {
  const anchor = { sourceId: active.sourceId, kind, fragmentSha256: fragment.sha256, position: fragment.position };
  return active.annotations?.get(annotationKey(anchor)) ?? { ...anchor,
    attemptContext: active.annotationContext,
    displayName: active.source.displayName, revision: 0, text: '', offset: active.offset + index, readable: true };
}

function fragmentAnnotationControls(active, fragment) {
  const workspace = getAnnotationWorkspace();
  const bookmark = annotationTarget(active, fragment, 'bookmark', 0);
  const key = annotationKey(bookmark);
  const pending = workspace.pending.has(key);
  const disabled = !active.annotations || active.busy;
  return `<button type="button" class="button outline" data-action="annotation-note" aria-haspopup="dialog"${disabled ? ' disabled' : ''}>Заметка</button>
    <button type="button" class="button outline" data-action="annotation-bookmark"${disabled || workspace.busy.has(key) ? ' disabled' : ''}>${
      pending ? 'Повторить отправку' : bookmark.id && !bookmark.archived ? 'Убрать закладку' : 'В закладки'}</button>`;
}

function refreshFragmentAnnotationControls(active, focusIndex) {
  if (knowledgeLibrary !== active) return;
  const panel = main.querySelector('#knowledge-library');
  const restoreFocus = focusIndex !== undefined && panel.contains(document.activeElement);
  for (const row of panel.querySelectorAll('[data-library-fragment]')) {
    const controls = row.querySelector('[data-annotation-controls]');
    if (controls) controls.innerHTML = fragmentAnnotationControls(active, active.items[Number(row.dataset.libraryFragment)]);
  }
  const error = panel.querySelector('#library-annotation-error');
  error.textContent = active.annotationError ?? '';
  if (active.annotationLoadFailed) error.insertAdjacentHTML('beforeend',
    ' <button type="button" class="button outline" data-action="annotation-reload-source">Повторить загрузку</button>');
  panel.querySelector('#library-annotation-notice').textContent = active.annotationNotice ?? '';
  if (restoreFocus) (active.annotationError ? error : panel.querySelector(
    `[data-library-fragment="${focusIndex}"] [data-action="annotation-bookmark"]`))?.focus();
}

async function sourceAnnotationIndex(sourceId, signal) {
  const found = new Map();
  let context;
  let offset = 0;
  while (true) {
    const params = new URLSearchParams({ sourceId, includeArchived: 1, offset, limit: 100 });
    const { annotations, hasMore, attemptContext } = await request('library/annotations?' + params,
      { signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]) });
    if (context !== undefined && context !== attemptContext) throw new Error('Профиль обновился. Загрузите заметки ещё раз.');
    context = attemptContext;
    for (const entry of annotations) found.set(annotationKey(entry), { ...entry, attemptContext });
    if (!hasMore) return { index: found, attemptContext };
    if (!annotations.length) throw new Error('Пустая страница заметок.');
    offset += annotations.length;
  }
}

async function loadSourceAnnotations(active) {
  active.annotationRequest?.abort();
  const controller = new AbortController();
  active.annotationRequest = controller;
  active.annotationLoadFailed = false;
  const current = () => knowledgeLibrary === active && active.annotationRequest === controller;
  try {
    const { index, attemptContext } = await sourceAnnotationIndex(active.sourceId, controller.signal);
    if (!current() || await loadAppSession() !== active.profileId || !current()) return;
    active.annotations = index;
    active.annotationContext = attemptContext;
  } catch (error) {
    if (controller.signal.aborted || knowledgeLibrary !== active) return;
    active.annotationLoadFailed = error.status !== 501;
    active.annotationError = error.status && error.message ? error.message : 'Не удалось загрузить заметки и закладки.';
  } finally {
    if (active.annotationRequest === controller) active.annotationRequest = null;
  }
  refreshFragmentAnnotationControls(active);
}

function annotationsPage() {
  const detail = route.noteId !== null;
  return `<a class="text-link back" href="${detail ? '#/library/notes' : '#/library'}">${detail ? 'Все заметки и закладки' : 'Все материалы'}</a>
    <header class="page-heading"><h1 id="annotations-title" tabindex="-1">${detail ? 'Заметка' : 'Заметки и закладки'}</h1></header>
    <section id="library-annotations" aria-labelledby="annotations-title">
      <p class="card-notice" id="annotations-notice" role="status" tabindex="-1"></p>
      <p class="form-error" id="annotations-error" role="alert" tabindex="-1"></p>
      ${detail ? '' : '<label class="annotation-archive-filter"><input type="checkbox" id="annotation-show-archived"> Показать архивные</label>'}
      <div id="annotations-results"></div>
    </section>`;
}

function annotationPlace(entry) {
  const paragraph = entry.position.kind === 'docx-paragraph' ? entry.position.index : undefined;
  const offset = libraryIndex(entry.offset);
  if (!entry.readable || offset === undefined) {
    return '<button class="button outline" type="button" disabled>Открыть место</button>';
  }
  return button(escape(libraryHref(entry.sourceId, { offset, paragraph, exact: true })), 'Открыть место', 'outline');
}

function annotationsList(active) {
  if (!active.records.length) return active.loaded ? '<p>Заметок и закладок пока нет.</p>' : '';
  const workspace = getAnnotationWorkspace();
  return `<ul id="annotation-list" class="annotation-list">${active.records.map(entry => {
    const key = annotationKey(entry);
    const note = entry.kind === 'note';
    return `<li class="memory-card annotation-card" data-annotation-id="${escape(entry.id)}">
      <h2 tabindex="-1">${active.noteId !== null && !entry.readable ? 'Исходный фрагмент недоступен' : cardText(entry.displayName)}</h2>
      <p class="meta">${note ? 'Заметка' : 'Закладка'} · ${escape(libraryPosition(entry.position))}${entry.archived ? ' · <span>В архиве</span>' : ''}</p>
      ${entry.text ? `<p class="annotation-text">${cardText(entry.text)}</p>` : ''}
      ${entry.readable ? '' : '<p class="meta">Материал недоступен для чтения.</p>'}
      <div class="actions">
        ${annotationPlace(entry)}
        ${note ? '<button type="button" class="button outline" data-action="annotation-note" aria-haspopup="dialog">Редактировать заметку</button>' :
          `<button type="button" class="button outline" data-action="annotation-bookmark"${workspace.busy.has(key) ? ' disabled' : ''}>${
            workspace.pending.has(key) ? 'Повторить отправку' : entry.archived ? 'Восстановить закладку' : 'Убрать закладку'}</button>`}
      </div>
    </li>`;
  }).join('')}</ul>`;
}

function renderAnnotationsPage(active, focus) {
  if (annotationsView !== active) return;
  const panel = main.querySelector('#library-annotations');
  const restoreFocus = focus && panel.contains(document.activeElement);
  panel.querySelector('#annotations-error').textContent = active.error;
  panel.querySelector('#annotations-notice').textContent = active.notice;
  const archive = panel.querySelector('#annotation-show-archived');
  if (archive) archive.disabled = Boolean(active.unsupported);
  panel.querySelector('#annotations-results').innerHTML = `${annotationsList(active)}
    ${active.busy ? '<p role="status">Загружаем заметки и закладки…</p>' : ''}
    ${!active.busy && active.hasMore ? '<button type="button" class="button outline library-more" data-action="annotation-more">Ещё заметки и закладки</button>' : ''}
    ${!active.busy && active.error && !active.unsupported ? '<button type="button" class="button outline library-more" data-action="annotation-reload">Обновить список</button>' : ''}`;
  if (restoreFocus) (panel.querySelector(focus) ?? main.querySelector('#annotations-title')).focus();
}

async function loadAnnotationsPage(active, { append = false, focus } = {}) {
  active.controller?.abort();
  const controller = new AbortController();
  active.controller = controller;
  const current = () => annotationsView === active && active.controller === controller;
  const offset = append ? active.records.length : 0;
  active.busy = true;
  active.error = '';
  if (!active.loaded) renderAnnotationsPage(active);
  try {
    const params = new URLSearchParams({ offset, limit: 30 });
    const detail = active.noteId !== null;
    if (detail) {
      if (!/^note-[0-9a-f]{64}$/u.test(active.noteId)) throw Object.assign(new Error('Укажите идентификатор заметки.'), { status: 400 });
      params.set('id', active.noteId);
    } else if (active.includeArchived) params.set('includeArchived', 1);
    const data = await request('library/annotations?' + params,
      { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]) });
    if (!current() || await loadAppSession() !== active.profileId || !current()) return;
    if (detail && (data.annotation?.id !== active.noteId || data.annotation.kind !== 'note')) {
      throw Object.assign(new Error('Заметка не найдена.'), { status: 404 });
    }
    if (append && active.records[0]?.attemptContext !== data.attemptContext) {
      throw Object.assign(new Error('Профиль обновился. Загрузите список ещё раз.'), { status: 409 });
    }
    const annotations = (detail ? [data.annotation] : data.annotations)
      .map(entry => ({ ...entry, attemptContext: data.attemptContext }));
    active.records = append ? [...active.records, ...annotations] : annotations;
    active.hasMore = !detail && data.hasMore;
    active.loaded = true;
  } catch (error) {
    if (annotationsView !== active || active.controller !== controller) return;
    active.unsupported = error.status === 501;
    active.error = error.status && error.message ? error.message : 'Не удалось загрузить заметки и закладки.';
    focus = '#annotations-error';
  }
  active.controller = null;
  active.busy = false;
  renderAnnotationsPage(active, focus);
}

function showAnnotationEditor(target, trigger) {
  if (annotationEditor || glossaryView) return;
  const workspace = getAnnotationWorkspace();
  const key = annotationKey(target);
  const row = trigger.closest('[data-annotation-id], [data-library-fragment]');
  const focusSelector = row.dataset.annotationId
    ? `[data-annotation-id="${CSS.escape(row.dataset.annotationId)}"] [data-action="annotation-note"]`
    : `[data-library-fragment="${row.dataset.libraryFragment}"] [data-action="annotation-note"]`;
  main.insertAdjacentHTML('beforeend', `<dialog id="annotation-dialog" class="glossary-dialog annotation-dialog" aria-labelledby="annotation-title">
    <header class="glossary-header">
      <h2 id="annotation-title">Заметка к фрагменту</h2>
      <button type="button" class="button outline" data-action="annotation-close">Закрыть</button>
    </header>
    <p id="annotation-context" class="meta"></p>
    <p id="annotation-dialog-notice" class="card-notice" role="status" tabindex="-1"></p>
    <p id="annotation-dialog-error" class="form-error" role="alert" tabindex="-1"></p>
    <form id="annotation-note-form" class="managed-card-form">
      <label for="annotation-text">Текст заметки</label>
      <textarea id="annotation-text" name="text" rows="5" maxlength="2000" required autofocus></textarea>
      <div id="annotation-editor-controls" class="actions"></div>
    </form>
    <div id="annotation-dialog-history"></div>
  </dialog>`);
  const dialog = main.querySelector('#annotation-dialog');
  const remembered = workspace.drafts.get(key);
  const editor = { dialog, trigger, focusSelector, workspace, key, target,
    draft: remembered ?? { text: target.text, revision: target.revision, attemptContext: target.attemptContext },
    history: [], notice: '', error: '', loading: Boolean(target.id),
    stale: Boolean(remembered && (remembered.revision !== target.revision || remembered.attemptContext !== target.attemptContext)) };
  annotationEditor = editor;
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    closeAnnotationEditor();
  });
  renderAnnotationEditor(editor);
  dialog.showModal();
  dialog.querySelector('#annotation-text').focus();
  if (target.id) void loadAnnotationDetail(editor);
}

function closeAnnotationEditor(restoreFocus = true) {
  const editor = annotationEditor;
  if (!editor) return;
  annotationEditor = null;
  editor.controller?.abort();
  editor.dialog.close();
  editor.dialog.remove();
  if (restoreFocus) (editor.trigger.isConnected ? editor.trigger :
    main.querySelector(editor.focusSelector) ?? main.querySelector('h1'))?.focus();
}

function annotationHistory(editor, open) {
  if (!editor.history.length) return '';
  return `<details class="card-history" id="annotation-history"${open ? ' open' : ''}>
    <summary>История изменений</summary>
    <ol class="card-history-list">${editor.history.map(item => `<li>
      <p>Версия ${format(item.revision)} · ${cardTime(item.changedAt)}${item.archived ? ' · В архиве' : ''}</p>
      ${item.text ? `<p class="annotation-text">${cardText(item.text)}</p>` : ''}
    </li>`).join('')}</ol>
    ${editor.historyHasMore ? '<button type="button" class="button outline library-more" data-action="annotation-history-more">Ещё версии</button>' : ''}
  </details>`;
}

function renderAnnotationEditor(editor, focus) {
  if (annotationEditor !== editor) return;
  const { dialog, target, draft, workspace, key } = editor;
  const pending = workspace.pending.has(key);
  const busy = workspace.busy.has(key);
  const history = dialog.querySelector('#annotation-dialog-history');
  const historyOpen = history.querySelector('details')?.open;
  const displayName = annotationsView?.noteId && !target.readable ? 'Исходный фрагмент недоступен' : target.displayName;
  dialog.querySelector('#annotation-context').textContent = `${displayName} · ${libraryPosition(target.position)}${
    target.readable ? '' : ' · Материал недоступен для чтения.'}${target.archived ? ' · В архиве.' : ''}`;
  dialog.querySelector('#annotation-dialog-error').textContent = editor.error;
  dialog.querySelector('#annotation-dialog-notice').textContent = editor.notice;
  const input = dialog.querySelector('#annotation-text');
  input.readOnly = Boolean(editor.loading || busy);
  if (input.value !== draft.text) input.value = draft.text;
  const blocked = editor.loading || busy || editor.stale;
  dialog.querySelector('#annotation-editor-controls').innerHTML = `${pending ?
    `<button type="button" class="button primary" data-action="annotation-retry"${busy ? ' disabled' : ''}>Повторить отправку</button>` :
    `<button type="submit" class="button primary"${blocked ? ' disabled' : ''}>${target.archived ? 'Восстановить заметку' : 'Сохранить заметку'}</button>`}
    ${target.id && !target.archived && !pending ? `<button type="button" class="button outline" data-action="annotation-archive"${blocked ? ' disabled' : ''}>Архивировать заметку</button>` : ''}
    ${editor.stale || editor.loadFailed ? `<button type="button" class="button outline" data-action="annotation-refresh-version"${
      editor.loading || busy ? ' disabled' : ''}>Обновить версию</button>` : ''}`;
  history.innerHTML = annotationHistory(editor, historyOpen);
  if (focus) dialog.querySelector(focus)?.focus();
}

async function loadAnnotationDetail(editor, { refresh = false, append = false, focus } = {}) {
  editor.controller?.abort();
  const controller = new AbortController();
  editor.controller = controller;
  const current = () => annotationEditor === editor && editor.controller === controller;
  editor.loading = true;
  editor.loadFailed = false;
  if (refresh) editor.error = '';
  renderAnnotationEditor(editor);
  try {
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]);
    const offset = append ? editor.history.length : 0;
    const snapshot = refresh || !editor.target.id ? await sourceAnnotationIndex(editor.target.sourceId, controller.signal) : null;
    const id = snapshot ? snapshot.index.get(editor.key)?.id : editor.target.id;
    const latest = id ? await request('library/annotations?' + new URLSearchParams({ id, offset, limit: 30 }), { signal }) : null;
    if (!current() || await loadAppSession() !== editor.workspace.profileId || !current()) return;
    if (latest) {
      if (append && editor.target.attemptContext !== latest.attemptContext) {
        throw Object.assign(new Error('Профиль обновился. Загрузите текущую версию записи.'), { status: 409 });
      }
      editor.target = { ...latest.annotation, attemptContext: latest.attemptContext };
      editor.history = append ? [...editor.history, ...latest.history] : latest.history;
      editor.historyHasMore = latest.hasMore;
    } else {
      editor.target = { ...editor.target, id: undefined, revision: 0, text: '', archived: false,
        attemptContext: snapshot.attemptContext };
      editor.history = [];
      editor.historyHasMore = false;
    }
    const localDraft = editor.workspace.drafts.get(editor.key);
    const { text, revision, attemptContext } = editor.target;
    if (refresh) {
      editor.draft = { text: localDraft?.text ?? text, revision, attemptContext };
      if (localDraft) editor.workspace.drafts.set(editor.key, editor.draft);
      editor.stale = false;
      editor.notice = localDraft ? 'Версия обновлена. Ваш текст остался в поле.' : 'Версия обновлена.';
    } else if (localDraft) {
      editor.stale = editor.draft.revision !== revision || editor.draft.attemptContext !== attemptContext;
      if (editor.stale) editor.error = 'У заметки есть более свежая версия. Обновите версию перед сохранением.';
    } else {
      editor.draft = { text, revision, attemptContext };
    }
  } catch (error) {
    if (annotationEditor !== editor || editor.controller !== controller) return;
    editor.loadFailed = true;
    editor.stale = editor.stale || refresh || !editor.history.length || error.status === 409;
    editor.error = error.status && error.message ? error.message : 'Не удалось прочитать версию заметки.';
    focus = '#annotation-dialog-error';
  }
  editor.controller = null;
  editor.loading = false;
  renderAnnotationEditor(editor, focus);
}

function annotationBody(entry, action, text = '', revision = entry.revision) {
  const { attemptContext, sourceId, kind, fragmentSha256, position } = entry;
  if (action === 'archive') return { action, id: entry.id, revision, attemptContext };
  return { action, sourceId, kind, fragmentSha256, position, revision, text, attemptContext };
}

function displayAnnotationMutation(entry, notice, error, sourceIndex) {
  const active = knowledgeLibrary;
  if (active?.sourceId === entry.sourceId) {
    active.annotationNotice = notice;
    active.annotationError = error;
    refreshFragmentAnnotationControls(active, sourceIndex);
  }
  if (annotationsView) {
    annotationsView.notice = notice;
    annotationsView.error = error;
    renderAnnotationsPage(annotationsView, error ? '#annotations-error' : '#annotations-notice');
  }
}

function applyAnnotationReceipt(workspace, key, entry, sent, receipt) {
  const text = sent.action === 'save' ? sent.text : entry.text;
  const current = { ...entry, ...receipt, text };
  const draft = workspace.drafts.get(key);
  if (sent.action === 'save' && draft?.text === sent.text) workspace.drafts.delete(key);
  else if (draft) draft.revision = receipt.revision;

  const reader = knowledgeLibrary;
  if (reader?.sourceId === current.sourceId) reader.annotations?.set(key, current);
  if (annotationsView) annotationsView.records = annotationsView.records.flatMap(record => record.id !== current.id ? [record] :
    annotationsView.noteId || !current.archived || annotationsView.includeArchived ? [current] : []);
  return current;
}

async function mutateAnnotation(entry, nextBody, sourceIndex) {
  const workspace = getAnnotationWorkspace();
  const key = annotationKey(entry);
  if (workspace.busy.has(key)) return;
  let pending = workspace.pending.get(key);
  if (!pending) {
    if (!nextBody) return;
    pending = { body: { ...nextBody, requestId: crypto.randomUUID() }, entry };
    workspace.pending.set(key, pending);
  }
  workspace.busy.add(key);
  const editor = annotationEditor?.key === key ? annotationEditor : null;
  if (editor) {
    editor.error = '';
    editor.notice = 'Сохраняем…';
    renderAnnotationEditor(editor);
  }

  let receipt;
  let error = '';
  let conflict = false;
  try {
    if (await loadAppSession() !== workspace.profileId || annotationWorkspace !== workspace) return;
    receipt = await postCard('library/annotations', pending.body, AbortSignal.timeout(8000));
    workspace.pending.delete(key);
  } catch (failure) {
    conflict = failure.status === 409;
    if (!failure.status || (failure.status >= 500 && failure.status !== 501)) {
      error = 'Не удалось подтвердить действие. Повторите отправку.';
    } else {
      workspace.pending.delete(key);
      error = failure.message || 'Не удалось сохранить изменение.';
    }
  } finally {
    workspace.busy.delete(key);
  }
  if (annotationWorkspace !== workspace) return;

  if (receipt) {
    const updated = applyAnnotationReceipt(workspace, key, pending.entry, pending.body, receipt);
    const notice = updated.kind === 'note' ? updated.archived ? 'Заметка в архиве.' : 'Заметка сохранена.' :
      updated.archived ? 'Закладка убрана.' : 'Закладка добавлена.';
    if (annotationEditor?.key === key) {
      const current = annotationEditor;
      current.target = updated;
      current.draft = workspace.drafts.get(key) ?? { text: updated.text, revision: updated.revision,
        attemptContext: updated.attemptContext };
      current.stale = false;
      current.error = '';
      current.notice = notice;
      void loadAnnotationDetail(current, { focus: '#annotation-dialog-notice' });
    } else {
      displayAnnotationMutation(updated, notice, '', sourceIndex);
    }
    if (annotationsView) void loadAnnotationsPage(annotationsView);
  } else if (annotationEditor?.key === key) {
    const current = annotationEditor;
    current.error = error;
    current.notice = '';
    if (conflict) current.stale = true;
    renderAnnotationEditor(current, '#annotation-dialog-error');
  } else {
    displayAnnotationMutation(entry, '', error, sourceIndex);
    if (conflict) {
      if (knowledgeLibrary?.sourceId === entry.sourceId) void loadSourceAnnotations(knowledgeLibrary);
      if (annotationsView) {
        const view = annotationsView;
        void loadAnnotationsPage(view).then(() => {
          if (annotationsView !== view || view.error) return;
          view.error = error;
          renderAnnotationsPage(view);
        });
      }
    }
  }
}

function annotationFromControl(control) {
  const entryRow = control.closest('[data-annotation-id]');
  if (entryRow) return { entry: annotationsView?.records.find(item => item.id === entryRow.dataset.annotationId) };
  const fragmentRow = control.closest('[data-library-fragment]');
  const active = knowledgeLibrary;
  if (!fragmentRow || !active?.annotations || active.busy) return {};
  const index = Number(fragmentRow.dataset.libraryFragment);
  const fragment = active.items[index];
  const kind = control.dataset.action === 'annotation-note' ? 'note' : 'bookmark';
  return { entry: annotationTarget(active, fragment, kind, index), index };
}

function handleAnnotation(control) {
  if (control.disabled || control.getAttribute('aria-disabled') === 'true') return;
  const { action } = control.dataset;
  if (action === 'annotation-note' || action === 'annotation-bookmark') {
    const { entry, index } = annotationFromControl(control);
    if (!entry) return;
    if (action === 'annotation-note') showAnnotationEditor(entry, control);
    else {
      const body = annotationBody(entry, entry.id && !entry.archived ? 'archive' : 'save');
      void mutateAnnotation(entry, body, index);
    }
  } else if (action === 'annotation-more' || action === 'annotation-reload') {
    if (annotationsView && !annotationsView.busy) void loadAnnotationsPage(annotationsView,
      { append: action === 'annotation-more', focus: '#annotation-list h2' });
  } else if (action === 'annotation-reload-source' && knowledgeLibrary) {
    knowledgeLibrary.annotationError = '';
    void loadSourceAnnotations(knowledgeLibrary);
  } else if (action === 'annotation-close') {
    closeAnnotationEditor();
  } else if (annotationEditor) {
    const editor = annotationEditor;
    if (editor.loading || editor.workspace.busy.has(editor.key)) return;
    if (action === 'annotation-refresh-version') void loadAnnotationDetail(editor, { refresh: true, focus: '#annotation-text' });
    else if (action === 'annotation-history-more') void loadAnnotationDetail(editor, { append: true, focus: '#annotation-history summary' });
    else if (action === 'annotation-retry') void mutateAnnotation(editor.target);
    else if (action === 'annotation-archive' && !editor.stale && !editor.workspace.pending.has(editor.key)) {
      void mutateAnnotation(editor.target, annotationBody(editor.target, 'archive'));
    }
  }
}

function glossaryButton() {
  return '<button class="button outline" type="button" data-action="glossary-open" aria-haspopup="dialog">Словарь</button>';
}

function glossaryPosition(source) {
  return typeof source?.position === 'string' ? source.position : source?.position?.pointer;
}

function glossaryExample(source) {
  const example = source?.example;
  return (source?.conversationId || ['recovery-practice', 'glossary-comparison'].includes(source?.kind)) &&
    typeof example?.ja === 'string' && example.ja.trim() &&
    typeof example.ru === 'string' && example.ru.trim() ? example : null;
}

function glossarySource(source, fromMorphology) {
  if (source?.kind === 'course') {
    const lesson = course.lessons.find(item => item.id === source.lessonId);
    const title = source.lessonTitle || lesson?.title;
    const link = lesson && title ? `<a class="text-link" href="${escape(lessonLink(lesson))}" data-action="glossary-source">${cardText(title)}</a>` :
      title ? cardText(title) : '';
    const position = glossaryPosition(source);
    const sourceTitle = source.title ? cardText(source.conversationId ? `Сцена «${source.title}»` : source.title) : 'Курс NihongoAI';
    const sourceDetails = [fromMorphology ? '' : 'Сверено по примеру курса', sourceTitle, source.version && `версия ${escape(source.version)}`, link]
      .filter(Boolean).join(' · ');
    return `<p class="meta glossary-source">${fromMorphology ? 'Источник словарного слова · ' : ''}${sourceDetails}${position ?
      ` <code>${escape(position)}</code>` : ''}</p>`;
  }
  if (source?.kind === 'anki') {
    const card = source.sourceCardId ? ` · Карточка <code>${escape(source.sourceCardId)}</code>` : '';
    const digest = typeof source.sourceSha256 === 'string' && /^[a-f0-9]{64}$/iu.test(source.sourceSha256)
      ? ` · Пакет <code title="${escape(source.sourceSha256)}">${escape(source.sourceSha256.slice(0, 12))}</code>` : '';
    return `<p class="meta glossary-source">Из Anki · Совпадение текста личной карточки${card}${digest}</p>`;
  }
  if (source?.kind === 'recovery-practice') {
    const href = '#/recovery-practice/' + encodeURIComponent(source.blockId) + '?view=example';
    const title = cardText(source.title);
    return `<p class="meta glossary-source">Учебный пример · ${escape(source.level)} · ${source.canOpen ?
      `<a class="text-link" href="${escape(href)}" data-action="glossary-source">${title}</a>` : title}
      <code>${escape(source.position)}</code></p>`;
  }
  if (source?.kind === 'glossary-comparison') {
    const position = glossaryPosition(source);
    return `<p class="meta glossary-source">${cardText(source.title)} · версия ${escape(source.version)}
      ${position ? `<code>${escape(position)}</code>` : ''}</p>`;
  }
  return '';
}

function glossaryMorphology(morphology) {
  const { label, reference } = morphology ?? {};
  if (typeof label !== 'string' || !label || typeof reference?.title !== 'string' || !reference.title ||
      typeof reference.url !== 'string') return '';
  let url;
  try { url = new URL(reference.url); } catch { return ''; }
  if (url.protocol !== 'https:' || url.host !== 'www.coelang.tufs.ac.jp' || url.username || url.password) return '';
  return `<p class="meta glossary-source">Правило образования · Форма построена по проверенному правилу · ${cardText(label)} ·
    <a class="text-link" href="${escape(url.href)}" target="_blank" rel="noopener noreferrer">${cardText(reference.title)}</a></p>`;
}

function glossaryDraft(entry) {
  const lesson = route.page === 'lesson' ? route.lesson : null;
  const { source } = entry;
  if (!offline.profileId) return null;
  let example = glossaryExample(source);
  if (source?.kind === 'recovery-practice' && example && route.page === 'recovery-practice' && route.blockId === source.blockId) {
    return {
      prompt: entry.matchedForm || entry.term,
      answer: [entry.matchedReading || entry.reading, entry.meaning, '', example.ja, example.ru].join('\n').trim(),
      sourceLabel: `Блок «${source.title}» · ${source.position}`,
    };
  }
  if (!lesson || source?.kind !== 'course' || source.lessonId !== lesson.id) return null;
  let sourceLabel;
  if (example) {
    const position = glossaryPosition(source);
    sourceLabel = position ? `Сцена «${source.title}» · ${position}` : `Сцена «${source.title}»`;
  } else {
    const forms = [entry.morphology ? null : entry.matchedForm, entry.term, ...(entry.forms ?? []).map(form => form.text)].filter(Boolean);
    const index = lesson.examples.findIndex(example => forms.some(form => example.ja.includes(form)));
    if (index < 0) return null;
    example = lesson.examples[index];
    sourceLabel = `Урок «${lesson.title}» · реплика ${index + 1}`;
  }
  return {
    prompt: entry.matchedForm || entry.term,
    answer: [entry.matchedReading || entry.reading, entry.meaning, '', example.ja, example.ru].join('\n').trim(),
    linkedLessonId: lesson.id,
    sourceLabel: entry.morphology ? `Пример к слову · ${sourceLabel}` : sourceLabel,
  };
}

const glossaryAudioPath = /^\/audio\/[a-z][a-z0-9-]*\.(?:mp3|wav)$/u;

function glossaryPlaybackControl(audio, label) {
  if (!glossaryAudioPath.test(audio?.url ?? '')) return '';
  const credit = typeof audio.attributionUrl === 'string' && audio.attributionUrl.startsWith('https://commons.wikimedia.org/wiki/File:')
    ? `<a class="text-link meta" href="${escape(audio.attributionUrl)}" target="_blank" rel="noopener noreferrer">${escape(audio.label)}</a>`
    : `<span class="meta">${escape(audio.label)}</span>`;
  return `<div class="glossary-audio">
    <button class="button outline" type="button" data-glossary-audio="${escape(audio.url)}">${escape(label)}</button>
    ${credit}
    <p class="meta" role="status" data-glossary-audio-status></p>
  </div>`;
}

function glossaryAccent(accent) {
  if (!accent) return '';
  const { morae, drops, source } = accent;
  const patterns = drops.map(drop => {
    const description = drop === 0 ? 'Ровный тип' : drop === morae.length
      ? 'Падение после последней моры' : `Падение после ${drop}-й моры`;
    const positions = morae.map((mora, index) => ({ mora, high: drop === 1 ? index === 0 :
      index > 0 && (drop === 0 || index < drop) }));
    const spoken = positions.map(({ mora, high }) => `${mora} ${high ? 'выше' : 'ниже'}`).join(', ');
    return `<div class="glossary-accent-pattern" data-glossary-accent-drop="${escape(drop)}" role="img"
      aria-label="${escape(`${description}. ${spoken}.`)}">
      <p class="meta" aria-hidden="true">${escape(description)}</p>
      <div class="glossary-accent-track" aria-hidden="true">${positions.map(({ mora, high }) =>
        `<span class="glossary-accent-mora${high ? ' high' : ''}" lang="ja">${escape(mora)}</span>`).join('')}</div>
    </div>`;
  }).join('');
  return `<div class="glossary-accent">
    <p class="meta">Токийское тональное ударение</p>
    ${patterns}
    <p class="meta glossary-source">
      <a class="text-link" href="${escape(source.url)}" target="_blank" rel="noopener noreferrer">${escape(source.title)}</a>
      · <abbr title="${escape(source.owner)}">NINJAL</abbr> · модифицированная BSD · ${escape(source.position)}
    </p>
  </div>`;
}

function glossaryRelations(relations) {
  if (!relations?.length) return '';
  return relations.map(({ id, title, note, targets }) => `<div class="glossary-relation" data-glossary-relation="${escape(id)}">
    <h4>${cardText(title)}</h4>
    <p>${cardText(note)}</p>
    <div class="actions">
      ${targets.map(({ term, reading }) => `<button class="button outline" type="button" data-action="glossary-relation"
        data-glossary-relation-target="${escape(term)}" data-glossary-relation-reading="${escape(reading)}">
        ${jp(term)} ${jp(reading)}
      </button>`).join('')}
    </div>
  </div>`).join('');
}

function glossaryEntry(entry, draftIndex) {
  const reading = entry.reading && entry.reading !== entry.term ? ` <span class="glossary-reading">${jp(entry.reading)}</span>` : '';
  const matched = entry.matchedForm && (entry.matchedForm !== entry.term || (entry.matchedReading && entry.matchedReading !== entry.reading))
    ? `<p class="meta">${entry.morphology ? 'Форма по правилу' : 'Найденная форма'} ${cardText(entry.matchedForm)}${entry.matchedReading && entry.matchedReading !== entry.matchedForm
      ? ` ${jp(entry.matchedReading)}` : ''}</p>` : '';
  const forms = entry.forms?.length ? `<ul class="glossary-forms" aria-label="Другие формы">${entry.forms.map(form => `<li>
    ${cardText(form.text)}${form.reading && form.reading !== form.text ? ` ${jp(form.reading)}` : ''}
    ${form.label ? `<span class="meta">${escape(form.label)}</span>` : ''}</li>`).join('')}</ul>` : '';
  const example = glossaryExample(entry.source);
  const pronunciation = entry.pronunciation;
  const audioLabel = { word: 'Прослушать слово', form: 'Прослушать форму', example: 'Прослушать пример' }[pronunciation?.kind];
  return `<li class="glossary-entry">
    <h3>${cardText(entry.term)}${reading}</h3>
    <p class="glossary-meaning">${cardText(entry.meaning)}</p>
    ${entry.definitionJa ? `<p class="glossary-definition-ja" lang="ja">${cardText(entry.definitionJa)}</p>` : ''}
    ${entry.partOfSpeech ? `<p class="meta">${escape(entry.partOfSpeech)}</p>` : ''}
    ${matched}${typeof entry.analysis === 'string' && entry.analysis ? `<p class="meta">${cardText(entry.analysis)}</p>` : ''}
    ${forms}
    ${glossaryAccent(entry.accent)}
    ${audioLabel ? `${pronunciation.kind === 'example' ? `<p lang="ja">${cardText(pronunciation.transcript)}</p>` : ''}
      ${glossaryPlaybackControl(pronunciation, audioLabel)}` : ''}
    ${example ? `<p lang="ja">${cardText(example.ja)}</p><p class="translation" lang="ru">${cardText(example.ru)}</p>
      ${glossaryPlaybackControl(example.audio, 'Прослушать реплику')}` : ''}
    ${glossarySource(entry.source, Boolean(entry.morphology))}
    ${entry.verificationUrl ? `<p class="meta glossary-source"><a class="text-link" href="${escape(entry.verificationUrl)}"
      target="_blank" rel="noopener noreferrer">Сверка чтения</a></p>` : ''}
    ${glossaryMorphology(entry.morphology)}
    ${glossaryRelations(entry.relations)}
    ${draftIndex !== undefined ? `<button class="button outline" type="button" data-action="glossary-draft" data-index="${draftIndex}">В карточку</button>` : ''}
  </li>`;
}

function glossaryKanjiExample(example) {
  const { source } = example;
  const lesson = course.lessons.find(item => item.id === source.lessonId);
  const title = source.lessonTitle || lesson?.title || '';
  return `<li data-glossary-kanji-example>
    <p>${cardText(example.meaning)}</p>
    <dl class="glossary-kanji-terms">
      <dt>Чтение знака в этом слове</dt><dd>${jp(example.reading)}</dd>
      <dt>Слово и его чтение</dt><dd>${jp(example.term)} · ${jp(example.wordReading)}</dd>
    </dl>
    <p class="meta glossary-source">Кандзи урока · ${lesson ?
      `<a class="text-link" href="${escape(lessonLink(lesson))}" data-action="glossary-source">${cardText(title)}</a>` : cardText(title)}
      · версия ${escape(source.version)} · карточка <code>${escape(source.cardId)}</code></p>
  </li>`;
}

function renderGlossaryKanji(dialog, entries) {
  const panel = dialog.querySelector('[data-glossary-kanji]');
  panel.hidden = !entries.length;
  panel.querySelector('#glossary-kanji-results').innerHTML = entries.map(({ character, examples }) =>
    `<li class="glossary-kanji-character" data-glossary-kanji-character="${escape(character)}">
      <h4 lang="ja">${escape(character)}</h4><ul>${examples.map(glossaryKanjiExample).join('')}</ul>
    </li>`).join('');
}

function openGlossary(trigger, selected) {
  if (trigger.getAttribute('aria-disabled') === 'true' || glossaryView || annotationEditor) return;
  main.insertAdjacentHTML('beforeend', `<dialog id="glossary-dialog" class="glossary-dialog" aria-labelledby="glossary-title">
    <header class="glossary-header">
      <h2 id="glossary-title">Словарь</h2>
      <button type="button" class="button outline" data-action="glossary-close">Закрыть</button>
    </header>
    <form id="glossary-form" class="glossary-form" role="search">
      <label for="glossary-query">Слово, форма или кандзи</label>
      <div class="card-search-controls">
        <textarea id="glossary-query" name="q" rows="1" maxlength="80" required autofocus></textarea>
        <button type="submit" class="button primary">Найти</button>
      </div>
    </form>
    <p id="glossary-error" class="form-error" role="alert"></p>
    <p id="glossary-status" class="meta" role="status" aria-atomic="true"></p>
    <ul id="glossary-results" class="glossary-results"></ul>
    <section class="glossary-kanji" aria-labelledby="glossary-kanji-title" data-glossary-kanji hidden>
      <h3 id="glossary-kanji-title">Кандзи</h3>
      <ul id="glossary-kanji-results" class="glossary-results"></ul>
    </section>
  </dialog>`);
  const dialog = main.querySelector('#glossary-dialog');
  const active = { dialog, trigger, profileId: offline.profileId, hash: location.hash, request: null,
    scene: trigger.closest('[data-conversation-glossary]')?.parentElement };
  glossaryView = active;
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    closeGlossary();
  });
  dialog.addEventListener('click', event => {
    const control = event.target.closest('button[data-glossary-audio]');
    if (control) void playGlossaryAudio(active, control);
  });
  const form = dialog.querySelector('#glossary-form');
  const input = dialog.querySelector('#glossary-query');
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
      event.preventDefault();
      form.requestSubmit();
    }
  });
  dialog.showModal();
  input.focus();
  const query = selected.trim();
  if (query.length > 80) dialog.querySelector('#glossary-error').textContent = 'Выделите до 80 знаков или введите слово.';
  else if (query) {
    input.value = query;
    void lookupGlossary(active, query, trigger.dataset.glossaryReading);
  }
}

function closeGlossary(restoreFocus = true) {
  const active = glossaryView;
  if (!active) return;
  glossaryView = null;
  active.request?.abort();
  stopGlossaryAudio(active);
  active.dialog.close();
  active.dialog.remove();
  if (restoreFocus) {
    const trigger = active.trigger.isConnected ? active.trigger
      : active.scene?.querySelector('[data-conversation-glossary] [data-action="glossary-open"]');
    trigger?.focus();
  }
}

function resetGlossaryOutput(active) {
  active.request?.abort();
  stopGlossaryAudio(active);
  active.request = null;
  active.drafts = [];
  active.dialog.querySelector('#glossary-error').textContent = '';
  active.dialog.querySelector('#glossary-status').textContent = '';
  active.dialog.querySelector('#glossary-results').replaceChildren();
  renderGlossaryKanji(active.dialog, []);
}

function stopGlossaryAudio(active, message = '') {
  const playback = active.playback;
  if (!playback) return;
  active.playback = null;
  const { media, events, control, label, status } = playback;
  releaseReadingAudio(media, events);
  control.textContent = label;
  status.textContent = message;
}

async function playGlossaryAudio(active, control) {
  const url = control.dataset.glossaryAudio;
  if (glossaryView !== active || !glossaryAudioPath.test(url)) return;
  const stopping = active.playback?.control === control;
  stopGlossaryAudio(active);
  if (stopping) return;

  const media = document.createElement('audio');
  const events = new AbortController();
  const status = control.parentElement.querySelector('[data-glossary-audio-status]');
  const playback = { media, events, control, label: control.textContent, status };
  active.playback = playback;
  control.textContent = 'Остановить';
  status.textContent = 'Загружается запись.';
  const onError = () => {
    if (active.playback === playback) stopGlossaryAudio(active, 'Не удалось воспроизвести запись. Попробуйте ещё раз.');
  };
  media.addEventListener('error', onError, { signal: events.signal });
  media.addEventListener('playing', () => { status.textContent = 'Воспроизводится запись.'; }, { signal: events.signal });
  media.addEventListener('ended', () => stopGlossaryAudio(active), { signal: events.signal });
  media.hidden = true;
  active.dialog.append(media);
  media.src = url;
  try { await media.play(); } catch { onError(); }
}

async function lookupGlossary(active, query, reading, { focusResult = false } = {}) {
  resetGlossaryOutput(active);
  if (!query) return;
  const errorOutput = active.dialog.querySelector('#glossary-error');
  if (query.length > 80) {
    errorOutput.textContent = 'Введите не больше 80 знаков.';
    return;
  }
  const status = active.dialog.querySelector('#glossary-status');
  const controller = new AbortController();
  active.request = controller;
  const current = () => glossaryView === active && active.request === controller &&
    active.hash === location.hash && active.profileId === offline.profileId;
  const timeout = setTimeout(() => controller.abort(), 8000);
  const input = focusResult ? active.dialog.querySelector('#glossary-query') : null;
  let canFocus = input === document.activeElement;
  const releaseFocus = () => { canFocus = false; };
  input?.addEventListener('blur', releaseFocus, { once: true });
  status.textContent = 'Ищем в локальном словаре…';
  try {
    const { entries, kanji = [] } = await request('glossary?' + new URLSearchParams({ q: query }), { signal: controller.signal });
    if (!current() || await loadAppSession() !== active.profileId || !current()) return;
    const matches = reading ? entries.filter(entry => (entry.term === query && entry.reading === reading) ||
      (entry.matchedForm === query && entry.matchedReading === reading)) : entries;
    const kanjiMatches = kanji.map(({ character, examples }) => ({
      character, examples: reading ? examples.filter(example => example.term === query ? example.wordReading === reading :
        character === query && example.reading === reading) : examples,
    })).filter(entry => entry.examples.length);
    active.drafts = matches.map(glossaryDraft);
    active.dialog.querySelector('#glossary-results').innerHTML = matches.map((entry, index) =>
      glossaryEntry(entry, active.drafts[index] ? index : undefined)).join('');
    renderGlossaryKanji(active.dialog, kanjiMatches);
    const resultCounts = [
      matches.length ? `Найдено статей ${format(matches.length)}.` : '',
      kanjiMatches.length ? `Найдено знаков ${format(kanjiMatches.length)}.` : '',
    ].filter(Boolean).join(' ');
    status.textContent = resultCounts || (reading ? `Для чтения ${reading} ничего не найдено. Можно изменить запрос.` :
      'По этому запросу ничего не найдено.');
    if (canFocus && document.activeElement === input) {
      const heading = active.dialog.querySelector('#glossary-results h3, #glossary-kanji-results h4');
      if (heading) {
        heading.tabIndex = -1;
        heading.focus();
      }
    }
  } catch (error) {
    if (!current()) return;
    status.textContent = '';
    errorOutput.textContent = error.status && error.message ? error.message : 'Не удалось загрузить словарную справку. Попробуйте ещё раз.';
  } finally {
    clearTimeout(timeout);
    input?.removeEventListener('blur', releaseFocus);
    if (active.request === controller) active.request = null;
  }
}

async function openGlossaryDraft(control) {
  const active = glossaryView;
  const values = active?.drafts?.[Number(control.dataset.index)];
  if (!values || control.disabled) return;
  control.disabled = true;
  try {
    if (await loadAppSession() !== active.profileId || glossaryView !== active || location.hash !== active.hash) return;
    pendingCardDraft = { profileId: active.profileId, attemptContext, values };
    location.hash = '#/cards';
  } catch {
    if (glossaryView === active) {
      active.dialog.querySelector('#glossary-error').textContent = 'Не удалось проверить профиль для карточки.';
    }
  } finally {
    control.disabled = false;
  }
}

function candidatePage() {
  return `<a class="text-link back" href="#/cards">Все карточки</a>
    <header class="page-heading"><h1 tabindex="-1">Кандидаты в карточки</h1></header>
    <div id="card-candidates">
      <p id="candidate-notice" class="card-notice" role="status" tabindex="-1"></p>
      <p id="candidate-error" class="form-error" role="alert" tabindex="-1"></p>
      <div id="candidate-panel"></div>
    </div>`;
}

function candidateWorkload({ workload, limitDraft, stale, pending }) {
  const { dailyLimit, activatedToday, dueToday, remaining, forecast } = workload;
  const blocked = stale || pending;
  return `<section id="candidate-workload" class="memory-card candidate-workload" aria-labelledby="candidate-workload-title">
    <h2 id="candidate-workload-title">Дневная нагрузка</h2>
    <dl class="card-counts">
      <div><dt>К повторению сегодня</dt><dd>${format(dueToday)}</dd></div>
      <div><dt>Добавлено сегодня</dt><dd>${format(activatedToday)}</dd></div>
      <div><dt>Осталось сегодня</dt><dd id="candidate-remaining">${format(remaining)}</dd></div>
    </dl>
    <form id="candidate-limit-form" class="candidate-limit-form">
      <label for="candidate-daily-limit">Дневной лимит</label>
      <div class="candidate-limit-controls">
        <input id="candidate-daily-limit" name="dailyLimit" type="number" min="0" max="100" step="1" required
          value="${escape(limitDraft ?? dailyLimit)}"${blocked ? ' readonly' : ''}>
        <button type="submit" class="button outline"${blocked ? ' disabled' : ''}>Сохранить лимит</button>
      </div>
    </form>
    ${remaining === 0 ? '<p id="candidate-limit-note">Дневной лимит исчерпан. Добавление откроется, когда появятся свободные места.</p>' : ''}
  </section>
  <section id="candidate-forecast" class="memory-card candidate-forecast" aria-labelledby="candidate-forecast-title">
    <h2 id="candidate-forecast-title">Прогноз на 7 дней</h2>
    <p class="meta">Карточки по текущим срокам повторения, дни по UTC.</p>
    <ol>${forecast.map(({ date, due }) => `<li>
      <time datetime="${escape(date)}">${escape(candidateDate.format(new Date(date)))}</time>
      <strong>${format(due)}</strong>
    </li>`).join('')}</ol>
  </section>`;
}

function candidateSource({ lessonId, sourceLabel, reading }) {
  if (reading?.source) {
    const { source, exerciseId, version, after, requestId } = reading;
    const href = libraryReadingAttemptHref(source, {
      exerciseId, exerciseVersion: version, after, attempt: requestId,
    });
    const label = sourceLabel || [source.displayName, libraryPosition(source.position)].filter(Boolean).join(' · ');
    return `<p class="meta candidate-source candidate-reading-source">Источник ${cardText(label)}
      <a class="text-link" href="${escape(href)}" data-candidate-reading-attempt>Открыть разбор</a>
    </p>`;
  }
  const lesson = course.lessons.find(item => item.id === lessonId);
  const label = sourceLabel || lesson?.title;
  const source = lesson ? `<a class="text-link" href="${lessonLink(lesson)}">${cardText(label)}</a>` : label ? cardText(label) : '';
  return `<p class="meta candidate-source">${source ? `Источник ${source}` : 'Источник не указан'}</p>`;
}

function candidateList(active) {
  const full = active.workload.remaining === 0;
  const blocked = active.stale || active.pending;
  return `<section class="candidates-section" aria-labelledby="candidate-list-title">
    <div class="card-library-heading">
      <h2 id="candidate-list-title">Ожидают подтверждения</h2>
      <button type="button" class="button outline" data-action="candidate-refresh">Обновить список</button>
    </div>
    ${active.candidates.length ? `<ul class="managed-cards">${active.candidates.map((candidate, index) => `<li class="memory-card"
        data-candidate-id="${escape(candidate.id)}" data-candidate-revision="${escape(candidate.candidateRevision)}"
        aria-labelledby="candidate-prompt-${index}">
      ${candidateSource(candidate)}
      <p class="meta candidate-question-label">${candidate.reading ? 'Авторский пример NihongoAI' : 'Вопрос'}</p>
      <h3 id="candidate-prompt-${index}" class="managed-card-prompt" tabindex="-1">${cardText(candidate.prompt)}</h3>
      <p class="candidate-answer managed-card-prompt"><strong>${candidate.reading ? 'Подсказка и перевод' : 'Ответ'}</strong> ${cardText(candidate.answer)}</p>
      <div class="actions">
        <button type="button" class="button primary" data-action="candidate-approve"${full ? ' aria-describedby="candidate-limit-note"' : ''}${full || blocked ? ' disabled' : ''}>Добавить в повторение</button>
        <button type="button" class="button outline" data-action="candidate-dismiss"${blocked ? ' disabled' : ''}>Скрыть</button>
      </div>
    </li>`).join('')}</ul>` : '<p role="status">Кандидатов пока нет.</p>'}
    ${active.hasMore ? `<button type="button" class="button outline card-library-more" data-action="candidate-more"${blocked ? ' disabled' : ''}>Ещё кандидаты</button>` : ''}
  </section>`;
}

function renderCandidates(active, focus) {
  const panel = main.querySelector('#card-candidates');
  if (active !== candidateView || !panel) return;
  const keepFocus = focus && panel.contains(document.activeElement);
  panel.querySelector('#candidate-notice').textContent = active.notice;
  panel.querySelector('#candidate-error').textContent = active.error;
  const retry = active.pending ? `<div class="candidate-retry">
    <p class="meta">Предыдущее действие ожидает подтверждения.</p>
    <button type="button" class="button outline" data-action="candidate-retry">Повторить отправку</button>
  </div>` : '';
  const content = active.unsupported && !active.pending ? '' : active.workload && !active.unsupported
    ? `${candidateWorkload(active)}${candidateList(active)}`
    : active.busy ? '<p role="status">Загружаем кандидатов…</p>'
      : '<button type="button" class="button outline" data-action="candidate-refresh">Обновить список</button>';
  panel.querySelector('#candidate-panel').innerHTML = retry + content;
  if (active.busy) setCandidateBusy(active);
  if (keepFocus) {
    (panel.querySelector(focus) ?? panel.querySelector('[data-action="candidate-refresh"]'))?.focus();
  }
}

function setCandidateBusy(active) {
  active.busy = true;
  if (active !== candidateView) return;
  main.querySelectorAll('#card-candidates button').forEach(button => button.setAttribute('aria-disabled', 'true'));
  const input = main.querySelector('#candidate-daily-limit');
  if (input) input.readOnly = true;
}

async function loadCandidates(active, { append = false, focus } = {}) {
  if (active !== candidateView) return;
  const offset = append ? active.candidates.length : 0;
  active.error = '';
  setCandidateBusy(active);
  if (!active.workload) renderCandidates(active);
  try {
    const params = new URLSearchParams({ offset, limit: 30 });
    const snapshot = await request('cards/candidates?' + params, { signal: AbortSignal.timeout(8000) });
    if (active !== candidateView) return;
    if (!cardSnapshotMatchesSession(snapshot)) await loadAppSession();
    if (active !== candidateView) return;
    verifyCardSnapshot(snapshot);
    const sameContext = active.context?.attemptContext === snapshot.attemptContext;
    if (append && !sameContext) return loadCandidates(active, { focus });
    if (!sameContext || active.limitRevision !== snapshot.limitRevision) active.limitDraft = undefined;
    if (active.pending && !cardSnapshotMatchesSession(active.pending.body)) active.pending = null;
    const { candidates, hasMore, workload, limitRevision } = snapshot;
    active.candidates = append ? [...active.candidates, ...candidates] : candidates;
    active.hasMore = hasMore;
    active.workload = workload;
    active.context = cardContext(snapshot);
    active.limitRevision = limitRevision;
    active.stale = false;
    active.unsupported = false;
  } catch (error) {
    if (active !== candidateView) return;
    if (error.status === 409) active.stale = true;
    active.unsupported = error.status === 501;
    active.error = error.status ? error.message : 'Не удалось загрузить кандидатов. Обновите список, чтобы повторить запрос.';
    focus = '#candidate-error';
  }
  active.busy = false;
  renderCandidates(active, focus);
}

const candidateNotices = {
  approve: 'Карточка добавлена в повторение.', dismiss: 'Кандидат скрыт.', 'set-limit': 'Дневной лимит сохранён.',
};

async function saveCandidateAction(active, body) {
  const pending = active.pending ??= { body: { ...active.context, ...body }, requestId: crypto.randomUUID() };
  active.error = '';
  active.notice = '';
  setCandidateBusy(active);
  try {
    await postCard('cards/candidates', { ...pending.body, requestId: pending.requestId }, AbortSignal.timeout(8000));
    if (active !== candidateView) return;
    verifyCardSnapshot(pending.body);
  } catch (error) {
    if (active !== candidateView) return;
    if (!error.status || error.status >= 500 && error.status !== 501) {
      active.error = 'Не удалось подтвердить действие. Повторите отправку.';
    } else {
      active.pending = null;
      active.stale = error.status === 409;
      active.unsupported = error.status === 501;
      active.error = error.message;
      if (error.code === 'stale_session') {
        await loadAppSession().catch(() => {});
        if (active !== candidateView) return;
      }
    }
    active.busy = false;
    renderCandidates(active, '#candidate-error');
    return;
  }
  active.pending = null;
  if (pending.body.action === 'set-limit') active.limitDraft = undefined;
  active.notice = candidateNotices[pending.body.action];
  await loadCandidates(active, { focus: '#candidate-notice' });
}

function handleCandidateAction(control) {
  const active = candidateView;
  if (!active || active.busy || control.disabled) return;
  const action = control.dataset.action.slice('candidate-'.length);
  if (action === 'refresh') {
    active.notice = '';
    void loadCandidates(active, { focus: '[data-action="candidate-refresh"]' });
  } else if (action === 'more') {
    void loadCandidates(active, { append: true, focus: `#candidate-prompt-${active.candidates.length}` });
  } else if (action === 'retry' && active.pending) {
    void saveCandidateAction(active);
  } else if (!active.stale && !active.pending && (action === 'approve' || action === 'dismiss')) {
    const { candidateId, candidateRevision } = control.closest('[data-candidate-id]').dataset;
    void saveCandidateAction(active, { action, candidateId, candidateRevision });
  }
}

function offlinePage() {
  return `<header class="page-heading"><h1 tabindex="-1">Офлайн-повторение</h1></header>
    <div id="offline-panel" class="offline-panel"></div>`;
}

function offlineCandidate() {
  const outstanding = new Set(offline.events.map(event => event.cardId));
  return offline.pack?.cards.find(card => !outstanding.has(card.id) && Date.parse(card.dueAt) <= Date.now());
}

function offlineAnswerRevealed(card) {
  return offline.revealed?.id === card.id && offline.revealed.revision === card.revision &&
    offline.revealed.contentVersion === card.contentVersion;
}

function offlinePractice() {
  if (!offline.pack) return '';
  const card = offlineCandidate();
  if (!card) return '<p>В этом наборе сейчас нет карточек к повторению.</p>';
  return `<article class="memory-card offline-practice" aria-labelledby="offline-question">
    ${cardReviewFormat(card)}
    <h2 id="offline-question" class="managed-card-prompt" tabindex="-1">${cardText(card.prompt)}</h2>
    ${offlineAnswerRevealed(card) ? `<div class="feedback" id="offline-answer" tabindex="-1">
      <p class="feedback-title">Ответ</p>
      <p class="managed-card-prompt">${cardText(card.answer)}</p>
      ${cardDetails(card.details)}
    </div>${ratingButtons('offline-rate')}` :
      '<button class="button primary card-reveal" type="button" data-action="offline-reveal">Показать ответ</button>'}
  </article>`;
}

function offlineEventHistory() {
  if (!offline.events.length) return '';
  const prompts = new Map(offline.pack?.cards.map(card => [card.id, card.prompt]));
  return `<section class="card-history" aria-labelledby="offline-events-title">
    <h2 id="offline-events-title">Локальная очередь оценок</h2>
    <ol class="card-history-list">${offline.events.map(event => {
      const conflicted = event.status === 'conflict';
      const prompt = prompts.get(event.cardId);
      return `<li data-offline-event="${escape(event.requestId)}">
        ${prompt ? `<p class="managed-card-prompt">${cardText(prompt)}</p>` : `<p>Карточка <code>${escape(event.cardId)}</code></p>`}
        <p>${conflicted ? 'Конфликт' : 'Ожидает отправки'} · «${escape(cardRatings[event.rating])}» · ${cardTime(event.reviewedAt)}</p>
        ${conflicted ? `<p>${escape(event.reason)}</p>
          <button type="button" class="button outline" data-action="offline-discard">Удалить конфликтную оценку</button>` : ''}
      </li>`;
    }).join('')}</ol>
  </section>`;
}

function renderOffline(focus) {
  const panel = main.querySelector('#offline-panel');
  if (!panel) return;
  const focused = document.activeElement;
  const keepFocus = panel.contains(focused);
  const previous = keepFocus && (focused.id ? `#${CSS.escape(focused.id)}` : focused.dataset.action
    ? `[data-action="${CSS.escape(focused.dataset.action)}"]${focused.dataset.rating ? `[data-rating="${CSS.escape(focused.dataset.rating)}"]` : ''}` : null);
  const local = offline.connected && typeof offline.profileId === 'string';
  const controlled = Boolean(navigator.serviceWorker?.controller);
  const label = offline.pack?.profileId ?? offline.profileId;
  const connected = offline.connected ? 'Сервер доступен' : 'Связи с сервером нет';
  const profile = label ? `<p><strong>Локальный профиль</strong> <code title="${escape(label)}">${escape(label.slice(0, 8))}</code></p>` : '';
  panel.innerHTML = `
    <p id="offline-notice" class="card-notice" role="status" tabindex="-1">${escape(offline.notice)}</p>
    <p id="offline-error" class="form-error" role="alert" tabindex="-1">${escape(offline.error)}</p>
    <section class="memory-card offline-preparation" aria-label="Подготовка офлайн-набора">
      <p><strong>${connected}</strong></p>
      ${profile}
      ${serverBuild && offline.connected ? `<details class="meta"><summary>Сборка сервера · ${escape(serverBuild.version)}</summary>
        <p>SHA-256 по манифесту</p><code style="overflow-wrap:anywhere">${escape(serverBuild.buildId)}</code></details>` : ''}
      ${offline.pack ? `<p>Набор подготовлен ${cardTime(offline.pack.preparedAt)}</p>` : '<p>Офлайн-набор ещё не подготовлен.</p>'}
      ${offline.profileId === null && offline.connected ? '<p>Подготовка набора доступна в локальном профиле.</p>' : ''}
      ${offline.otherProfile ? '<p>На этом устройстве есть набор другого профиля. Его оценки сохраняются отдельно.</p>' : ''}
      ${local && !controlled ? `<p>${escape(offline.workerError || (offline.workerReady
        ? 'Обновите страницу, чтобы включить загрузку приложения без сети.' : 'Готовим приложение к работе без сети…'))}</p>` : ''}
      ${!offline.connected && !offline.pack ? '<p>Подключитесь к серверу и подготовьте набор карточек.</p>' : ''}
      <div class="actions">
        ${local ? `<button type="button" class="button primary" data-action="offline-prepare"${controlled && offline.loaded && offline.preparation ? '' : ' disabled'}>
          ${offline.pendingPreparation ? 'Повторить подготовку' : 'Подготовить офлайн-набор'}</button>` : ''}
        ${local && !controlled && offline.workerReady ? '<button type="button" class="button outline" data-action="offline-reload">Перезагрузить страницу</button>' : ''}
        <button type="button" class="button outline" data-action="offline-sync">Отправить оценки</button>
        ${button('#/library/offline', 'Сохранённые материалы', 'outline')}
        ${button('#/library/personal-lessons/offline', 'Сохранённые уроки', 'outline')}
      </div>
      <p class="meta offline-storage-note">Оценки отправляются, пока приложение открыто. Браузер может удалить локальные данные.</p>
    </section>
    ${offlinePractice()}${offlineEventHistory()}`;
  if (offline.busy) panel.querySelectorAll('button').forEach(button => button.setAttribute('aria-disabled', 'true'));
  const next = focus || previous;
  if (keepFocus && next) (panel.querySelector(next) ?? panel.querySelector('[data-action="offline-sync"]'))?.focus();
}

function registerOfflineWorker() {
  if (!navigator.serviceWorker) {
    offline.workerError = 'Этот браузер не может включить офлайн-загрузку. Откройте приложение по HTTPS или на localhost.';
    return;
  }
  if (offline.workerRegistration) return;
  offline.workerRegistration = navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' })
    .then(() => navigator.serviceWorker.ready)
    .then(() => {
      offline.workerReady = true;
      offline.workerError = '';
    }).catch(() => {
      offline.workerRegistration = null;
      offline.workerError = 'Не удалось включить офлайн-загрузку. Проверьте связь и перезагрузите страницу.';
    }).finally(() => {
      renderOffline();
      renderLibrarySaveControls(knowledgeLibrary);
    });
}

let lastSeenProfile;
function checkProfileChange(profileId) {
  const key = 'nihongo.last-confirmed-profile';
  let previous = lastSeenProfile;
  try { previous ??= localStorage.getItem(key); } catch { /* Session-only fallback. */ }
  const notice = document.getElementById('profile-change');
  function remember() {
    lastSeenProfile = profileId;
    try { localStorage.setItem(key, profileId); } catch { /* Storage may be disabled. */ }
  }
  if (!profileId || !previous || previous === profileId) {
    notice?.remove();
    if (profileId && !previous) remember();
    else lastSeenProfile = previous;
    return;
  }
  lastSeenProfile = previous;
  if (notice && offline.profileId === profileId) return;
  notice?.remove();
  const panel = document.createElement('aside');
  panel.id = 'profile-change';
  panel.className = 'container';
  panel.setAttribute('role', 'alert');
  panel.innerHTML = '<strong>По этому адресу открыт другой профиль.</strong>' +
    '<p>Здесь своя история занятий. Если вы обновили приложение, проверьте папку данных перед продолжением.</p>' +
    '<details><summary>Как вернуться к прежнему профилю</summary>' +
    '<p>Остановите сервер. В PowerShell укажите полный путь к прежней папке с базами, обычно это .local в старой сборке. Затем запустите сервер и обновите страницу.</p>' +
    '<code>$env:NIHONGO_DATA_DIR = &quot;C:\\путь\\к\\старой\\.local&quot;</code><br><code>node server.mjs</code>' +
    '<p>Если сервер на другом устройстве, попросите его владельца проверить папку данных.</p></details>' +
    '<button type="button" class="button outline">Продолжить в этом профиле</button>';
  panel.querySelector('button').onclick = () => {
    if (offline.profileId !== profileId) return;
    remember();
    panel.remove();
    main.focus();
  };
  main.before(panel);
}

function loadAppSession() {
  const entryGeneration = learningEntryGeneration;
  if (!sessionRequest) sessionRequest = request('session', { cache: 'no-store', signal: AbortSignal.timeout(6000) }).then(async data => {
    if (!Array.isArray(data?.course?.lessons) || !Array.isArray(data.course.diagnostic) ||
        typeof data.attemptContext !== 'string' || !/^[a-f0-9]{64}$/u.test(data.attemptContext) ||
        (data.profileId != null && (typeof data.profileId !== 'string' ||
          !Number.isSafeInteger(data.stateRevision) || data.stateRevision < 0))) {
      throw Object.assign(new Error('Сервер вернул недоступную сессию.'), { status: 502 });
    }
    const profileId = data.profileId ?? null;
    const profileChanged = Boolean(course) && offline.profileId !== profileId;
    if (retiredAttemptContexts.has(data.attemptContext)) return offline.profileId;
    serverBuild = data.build ?? null;
    const nextDraftVersion = typeof data.draftCourseVersion === 'string' ? data.draftCourseVersion : null;
    const courseChanged = Boolean(course) && nextDraftVersion !== draftCourseVersion;
    const showNewSession = !course || profileChanged || courseChanged;
    draftCourseVersion = nextDraftVersion;
    guidedLessonIds = new Set(Array.isArray(data.guidedLessonIds) ? data.guidedLessonIds : []);
    repairExerciseIds = new Set(Array.isArray(data.repairExerciseIds) ? data.repairExerciseIds : []);
    try {
      await rememberOfflineLibraryProfile(profileId);
      libraryMarkerError = false;
    } catch {
      libraryMarkerError = true;
    }
    librarySessionDenied = false;
    if (!showNewSession && data.attemptContext === attemptContext && data.stateRevision < stateRevision) return profileId;
    const changedAttemptContext = data.attemptContext !== attemptContext;
    if (changedAttemptContext) {
      offline.preparation = null;
      offline.pendingPreparation = null;
    }
    const newerAttempt = changedAttemptContext ||
      !Object.entries(attemptRevisions).some(([id, revision]) => revision > (data.attemptRevisions?.[id] ?? 0));
    if (showNewSession || newerAttempt) {
      if (profileId && data.attemptContext) {
        const previousContext = attemptContextByProfile.get(profileId);
        if (previousContext && previousContext !== data.attemptContext) retiredAttemptContexts.add(previousContext);
        attemptContextByProfile.set(profileId, data.attemptContext);
      }
      stateRevision = data.stateRevision ?? 0;
      attemptContext = data.attemptContext;
      attemptRevisions = data.attemptRevisions ?? {};
    }
    if (showNewSession) {
      ({ course, state } = data);
      questions = new Map([
        ...course.diagnostic,
        ...course.lessons.flatMap(lesson => lesson.exercises),
      ].map(question => [question.id, question]));
      offline.revealed = null;
      if (offline.pack?.profileId !== profileId) {
        offline.pack = null;
        offline.events = [];
      }
    }
    if (!showNewSession && newerAttempt && route.page === 'home') applyHomeProgress(data);
    if (profileChanged || courseChanged) {
      retainCardEditor(cardLibrary);
      retainCardCollectionDraft(cardLibrary);
    }
    checkProfileChange(profileId);
    offline.profileId = profileId;
    if (showNewSession) updateNav();
    syncConversationDraftProfile(profileId);
    offline.connected = true;
    readLearningEntry(profileId, data.learningEntry, entryGeneration);
    if (profileChanged || courseChanged) {
      lastSkillProgressLevel = null;
      pendingCardDraft = null;
      libraryExercisePending = null;
      annotationWorkspace = null;
      practiceWorkspaces.clear();
      candidateView = null;
      if (knowledgeLibrary || writtenReviewsView || readingHistoryView || libraryGrammarView || librarySearchView || cardLibrary || cardsView ||
          glossaryView || annotationsView ||
          annotationEditor || offlineReading || coverageView || foundationsView || closeLessonRoute || closeRecovery ||
          closeRecoveryPractice || closeParticlePractice || closeWishes || closePreparation || closeSenseiCafe || closeSenseiConversation ||
          closeSenseiWorkspace || closeSenseiRepair ||
          closeSenseiSession || closePhonetics || closePersonalLessons || practiceDraft ||
          ['home', 'plan', 'today', 'progress', 'candidates'].includes(route.page)) {
        render(Boolean(glossaryView || annotationEditor));
      }
    } else if (changedAttemptContext) {
      if (coverageView) clearCoverageProgress(coverageView);
      if (coverageView?.followPlan) void loadCoverage(coverageView, { refreshPlan: true });
      if (candidateView?.context && !cardSnapshotMatchesSession(candidateView.context)) {
        candidateView.stale = true;
        candidateView.pending = null;
        candidateView.limitDraft = undefined;
        renderCandidates(candidateView);
      }
      if (closeTutorHybrid || closePreparation) render(false);
      else closeWishes?.refresh();
    }
    syncWorkloadLevel(planView);
    if (profileId) registerOfflineWorker();
    return profileId;
  }).catch(async error => {
    offline.connected = false;
    if (error.status) librarySessionDenied = true;
    if (error.status === 401 || error.status === 403) {
      syncConversationDraftProfile(null);
      await denyOfflineLibrarySession();
    }
    throw error;
  }).finally(() => { sessionRequest = null; });
  return sessionRequest;
}

async function refreshOfflineState() {
  const { profileId } = offline;
  const pack = profileId === null ? null : await loadOfflinePack(profileId);
  const knownProfile = profileId ?? pack?.profileId;
  const events = knownProfile ? await listOfflineEvents(knownProfile) : [];
  const last = !pack && profileId ? await loadOfflinePack() : null;
  offline.otherProfile = Boolean(last && last.profileId !== profileId);
  offline.pack = pack;
  offline.events = events;
  offline.loaded = true;
}

function offlinePayload(event) {
  const { requestId, batchId, profileId, cardId, rating, revision, contentVersion, reviewedAt } = event;
  return { requestId, batchId, profileId, cardId, rating, revision, contentVersion, reviewedAt };
}

async function syncOfflineEvents(manual) {
  let profileId;
  try {
    if (!navigator.onLine) throw new Error('offline');
    profileId = await loadAppSession();
  } catch {
    offline.connected = false;
    if (manual) offline.error = 'Не удалось подключиться к серверу. Оценки остались в браузере.';
    return;
  }
  if (!profileId) return;
  const pending = (await listOfflineEvents(profileId)).filter(event => event.status === 'pending' ||
    (manual && event.status === 'conflict' && event.reason === 'Офлайн-ответ относится к другому профилю.'))
    .sort((left, right) => left.sequence - right.sequence);
  let sent = 0;
  let conflicts = 0;
  for (const event of pending) {
    let receipt;
    try {
      receipt = await postCard('cards/offline/review', offlinePayload(event), AbortSignal.timeout(8000));
    } catch (error) {
      if (error.status === 409 && (error.code === 'profile_changed' ||
          error.message === 'Офлайн-ответ относится к другому профилю.')) {
        offline.error = 'Сервер открыл другой профиль. Вернитесь в исходный профиль и отправьте оценки снова.';
        break;
      }
      if (error.status === 409) {
        if (await markOfflineConflict(event, error.message || 'Карточка или её расписание изменились.')) conflicts++;
        continue;
      }
      if (!error.status) offline.connected = false;
      offline.error = 'Отправка остановлена. Неподтверждённые оценки остались в браузере.';
      break;
    }
    if (receipt?.card?.id !== event.cardId || receipt.card.lastReview?.requestId !== event.requestId) {
      offline.error = 'Сервер не подтвердил оценку. Она осталась в браузере.';
      break;
    }
    if (await finishOfflineReview(event, receipt)) sent++;
  }
  if (sent || conflicts) offline.notice = `Подтверждено оценок ${format(sent)}. Конфликтов ${format(conflicts)}.`;
  else if (manual && !offline.error) offline.notice = 'Оценок к отправке нет.';
  if (sent) refreshAfterPractice();
}

async function loadOfflinePreparation() {
  const snapshot = await request('cards/offline/prepare', { signal: AbortSignal.timeout(8000) });
  if (!cardSnapshotMatchesSession(snapshot)) await loadAppSession();
  verifyCardSnapshot(snapshot);
  offline.preparation = snapshot;
}

async function prepareOfflinePack() {
  if (!offline.preparation || !navigator.serviceWorker?.controller) return;
  const body = offline.pendingPreparation ??= { ...offline.preparation, limit: 40, requestId: crypto.randomUUID() };
  const current = () => offline.pendingPreparation === body && cardSnapshotMatchesSession(body);
  try {
    const pack = await postCard('cards/offline/prepare', body, AbortSignal.timeout(8000));
    if (!current() || pack.profileId !== body.profileId) return;
    const saved = await saveOfflinePack(pack, current);
    if (!saved || !current()) return;
    offline.pendingPreparation = null;
    offline.revealed = null;
    offline.notice = `Офлайн-набор сохранён. Карточек в наборе ${format(saved.cards.length)}.`;
  } catch (error) {
    if (offline.pendingPreparation === body && error.status && error.status < 500) {
      offline.pendingPreparation = null;
      offline.preparation = null;
    }
    throw error;
  }
}

async function rateOfflineCard(rating) {
  const card = offlineCandidate();
  if (!card || !offlineAnswerRevealed(card) || !Object.hasOwn(cardRatings, rating)) return;
  const stored = await queueOfflineReview({
    ...cardIdentity(card), profileId: offline.pack.profileId, batchId: offline.pack.batchId,
    requestId: crypto.randomUUID(), rating, reviewedAt: new Date().toISOString(),
  });
  offline.revealed = null;
  if (stored) offline.notice = 'Оценка сохранена в браузере и ожидает отправки.';
  else offline.error = 'В этом наборе карточка уже оценена или изменилась.';
}

async function updateOffline(action, value) {
  const auto = action === 'open' || action === 'online';
  if (offline.busy) {
    if (auto) offline.retry = true;
    return;
  }
  offline.busy = true;
  offline.error = '';
  offline.notice = '';
  renderOffline();
  try {
    if (action === 'prepare') await prepareOfflinePack();
    else if (action === 'rate') await rateOfflineCard(value);
    else if (action === 'discard') {
      if (await discardOfflineConflict(value)) offline.notice = 'Конфликтная оценка удалена из браузера.';
    } else await syncOfflineEvents(!auto);
  } catch (error) {
    offline.error = error.name === 'QuotaExceededError' ? 'В браузере нет места для хранения офлайн-данных.' :
      error.status ? error.message : 'Не удалось сохранить или прочитать офлайн-данные. Проверьте связь и настройки хранилища браузера.';
  }
  if (route.page === 'offline' && offline.profileId && offline.connected && !offline.pendingPreparation) {
    try { await loadOfflinePreparation(); } catch { /* The existing pack remains available offline. */ }
  }
  try {
    await refreshOfflineState();
  } catch {
    offline.loaded = false;
    offline.error ||= 'Локальное хранилище недоступно. Разрешите хранение данных для этого сайта.';
  }
  offline.busy = false;
  renderOffline(offline.error ? '#offline-error' : action === 'rate' ? '#offline-question' :
    !auto && offline.notice ? '#offline-notice' : undefined);
  if (offline.retry) {
    offline.retry = false;
    void updateOffline('online');
  }
}

function handleOffline(control) {
  if (offline.busy || control.disabled) return;
  const { action, rating } = control.dataset;
  if (action === 'offline-reload') location.reload();
  if (action === 'offline-reveal') {
    offline.revealed = offlineCandidate();
    renderOffline('#offline-answer');
  }
  if (action === 'offline-sync') void updateOffline('sync');
  if (action === 'offline-prepare') void updateOffline('prepare');
  if (action === 'offline-rate') void updateOffline('rate', rating);
  if (action === 'offline-discard') {
    const { offlineEvent } = control.closest('[data-offline-event]').dataset;
    const event = offline.events.find(item => item.requestId === offlineEvent && item.status === 'conflict');
    if (event) void updateOffline('discard', event);
  }
}

async function reloadPreparation(control) {
  if (control.getAttribute('aria-disabled') === 'true') return;
  const hash = location.hash;
  const current = () => control.isConnected && location.hash === hash;
  const status = main.querySelector('#preparation-reload-status');
  if (navigator.onLine === false) {
    status.textContent = 'Подключитесь к сети и попробуйте ещё раз.';
    return;
  }
  control.setAttribute('aria-disabled', 'true');
  status.textContent = 'Обновляем приложение…';
  try {
    const workers = navigator.serviceWorker;
    if (workers?.controller) {
      const signal = AbortSignal.timeout(6000);
      const registration = await waitWithSignal(workers.getRegistration(), signal);
      if (!current()) return;
      if (registration) {
        await waitWithSignal(registration.update(), signal);
        if (!current()) return;
        const target = registration.installing ?? registration.waiting ?? registration.active;
        if (target && workers.controller !== target) {
          const activated = new Promise(resolve => {
            const changed = () => {
              if (workers.controller !== target) return;
              workers.removeEventListener('controllerchange', changed);
              resolve();
            };
            workers.addEventListener('controllerchange', changed, { signal });
          });
          await waitWithSignal(activated, signal);
        }
      }
    }
    if (current()) location.reload();
  } catch {
    if (!current()) return;
    control.removeAttribute('aria-disabled');
    status.textContent = 'Не удалось обновить приложение. Попробуйте ещё раз.';
  }
}

main.addEventListener('click', event => {
  const control = event.target.closest('[data-action]');
  const action = control?.dataset.action;
  if (action === 'preparation-reload' && route.page === 'lesson-preparation' &&
      (route.awaitingSession || !lessonTopics.has(route.topicId))) {
    void reloadPreparation(control);
    return;
  }
  if (action === 'card-collection-remove') {
    void saveCardCollection(cardLibrary, 'remove', control.form);
    return;
  }
  if (action === 'card-collection-draft') {
    restoreCardCollectionDraft(cardLibrary);
    return;
  }
  if (action === 'skill-progress-reload' && skillProgressView) {
    void loadSkillProgress(skillProgressView);
    return;
  }
  if (action === 'study-activity-reload' && studyActivityView) {
    void loadStudyActivity(studyActivityView);
    return;
  }
  if (action === 'study-activity-period' && studyActivityView) {
    const period = Number(control.dataset.days);
    if (![7, 30].includes(period) || studyActivityView.period === period) return;
    studyActivityView.period = period;
    for (const option of main.querySelectorAll('#study-activity [data-action="study-activity-period"]')) {
      const selected = option === control;
      option.setAttribute('aria-pressed', String(selected));
      option.classList.toggle('primary', selected);
      option.classList.toggle('outline', !selected);
    }
    renderStudyActivity(studyActivityView);
    return;
  }
  if (action?.startsWith('foundation-')) {
    handleFoundationAction(action, control);
    return;
  }
  if (action?.startsWith('learning-entry-')) {
    handleLearningEntry(control);
    return;
  }
  if (action === 'coverage-retry') {
    const active = coverageView;
    if (active) void loadCoverage(active).then(() => {
      if (coverageView === active && document.activeElement === document.body) {
        main.querySelector('#coverage-results h2, [data-action="coverage-retry"]')?.focus();
      }
    });
    return;
  }
  if (action === 'coverage-local-retry' || action === 'coverage-local-more') {
    if (coverageView) void loadCoverageLocal(coverageView, { append: action === 'coverage-local-more', focus: true });
    return;
  }
  if (action?.startsWith('library-exercise')) {
    handleLibraryExercises(knowledgeLibrary, control);
    return;
  }
  if (action === 'written-reviews-more' || action === 'written-reviews-reload') {
    if (writtenReviewsView) void loadWrittenReviews(writtenReviewsView, action === 'written-reviews-more', true);
    return;
  }
  if (action === 'reading-history-more' || action === 'reading-history-reload') {
    if (readingHistoryView) void loadReadingHistory(readingHistoryView, {
      append: action === 'reading-history-more', focus: true,
    });
    return;
  }
  if (action === 'library-grammar-more' || action === 'library-grammar-retry') {
    if (libraryGrammarView) void loadLibraryGrammar(libraryGrammarView, {
      append: action === 'library-grammar-more', focus: true,
    });
    return;
  }
  if (action === 'library-unified-search-more' || action === 'library-unified-search-retry') {
    if (librarySearchView) void loadLibrarySearch(librarySearchView, {
      append: action === 'library-unified-search-more', focus: true,
    });
    return;
  }
  if (action === 'library-save-offline') {
    void saveLibraryCopy(knowledgeLibrary);
    return;
  }
  if (action === 'library-compare') {
    const active = offlineReading ?? knowledgeLibrary;
    if (active) toggleLibraryComparison(active, control);
    return;
  }
  if (['library-guide-readings', 'library-guide-grammar', 'library-guide-read'].includes(action)) {
    openLibraryGuideTarget(control);
    return;
  }
  if (action === 'library-grammar-selection') {
    const active = offlineReading ?? knowledgeLibrary;
    if (active && !active.busy && control.getAttribute('aria-disabled') !== 'true') {
      explainLibraryGrammarSelection(active, control, event);
    }
    return;
  }
  if (action === 'library-question-open') {
    openLibraryQuestion(control, event);
    return;
  }
  if (action === 'library-audio-play') {
    void playLibraryAudio(control);
    return;
  }
  if (action === 'library-question-close') {
    closeLibraryQuestion();
    return;
  }
  if (action === 'library-question-source') {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    if (control.getAttribute('href') === location.hash) {
      event.preventDefault();
      closeLibraryQuestion();
    }
    return;
  }
  if (action === 'library-furigana-toggle' && offlineReading) {
    toggleLibraryFragmentReading(offlineReading, control);
    return;
  }
  if (action?.startsWith('offline-library-')) {
    void handleOfflineReading(control);
    return;
  }
  if (action?.startsWith('annotation-')) {
    handleAnnotation(control);
    return;
  }
  if (action === 'glossary-open') {
    openGlossary(control, readingTextForClick(control, event));
    return;
  }
  if (action === 'glossary-close') {
    closeGlossary();
    return;
  }
  if (action === 'glossary-draft') {
    void openGlossaryDraft(control);
    return;
  }
  if (action === 'glossary-relation' && glossaryView?.dialog.contains(control)) {
    const active = glossaryView;
    const input = active.dialog.querySelector('#glossary-query');
    input.value = control.dataset.glossaryRelationTarget;
    input.focus();
    void lookupGlossary(active, input.value, control.dataset.glossaryRelationReading, { focusResult: true });
    return;
  }
  if (action === 'glossary-source') {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const href = control.getAttribute('href');
    const sameLesson = href === location.hash;
    closeGlossary(sameLesson);
    if (!sameLesson) location.hash = href;
    return;
  }
  if (control?.closest('#knowledge-library')) {
    handleKnowledgeLibrary(control, event);
    return;
  }
  if (control?.closest('#card-candidates')) {
    handleCandidateAction(control);
    return;
  }
  if (control?.closest('#offline-panel')) {
    handleOffline(control);
    return;
  }
  if (control?.closest('#card-library')) {
    handleCardLibrary(control);
    return;
  }
  if (control?.closest('#cards')) {
    void handleCards(control);
    return;
  }
  if (action === 'plan-load' || action === 'plan-duration') {
    if (planView.busy || control.getAttribute('aria-pressed') === 'true') return;
    void loadPlan(planView, action === 'plan-duration' ? Number(control.dataset.minutes) : undefined);
    return;
  }
  if (action === 'n5-workload-retry') {
    void loadN5Workload(planView);
    return;
  }
  if (action === 'practice') openPractice();
  if (action === 'tutor') void handleTutor(control);
  if (action === 'next') {
    round.index++;
    round.feedback = null;
    round.request = null;
    round.tutor = null;
    renderPractice(true);
  }
  if (action === 'lesson-again' || action === 'review-again') {
    round = createRound(route.page, route.lesson, true);
    renderPractice(true);
  }
});

main.addEventListener('focusin', event => {
  const view = libraryExerciseVoice;
  const row = event.target.closest('[data-library-exercise]');
  if (view && row && !row.contains(view.toggle)) closeLibraryExerciseVoice();
});

main.addEventListener('pointerdown', event => {
  const control = event.target.closest('[data-action="library-draft"], [data-action="glossary-open"], [data-action="library-grammar-selection"], [data-action="library-question-open"]');
  readingSelection = null;
  if (control && control.getAttribute('aria-disabled') !== 'true') {
    // The browser may collapse the selection when it moves focus to the button.
    const usesRange = ['library-grammar-selection', 'library-question-open'].includes(control.dataset.action);
    const scope = usesRange && control.closest('[data-library-edition-panel], [data-library-fragment]');
    readingSelection = usesRange ? { scope, range: selectedLibraryGrammarRange(control) } :
      { control, text: selectedReadingText(control) };
  }
});

document.addEventListener('keydown', event => {
  if ((event.key === 'Enter' || event.keyCode === 229) && (event.isComposing || event.keyCode === 229) &&
      event.target.matches('[data-kana-input]')) {
    const input = event.target;
    input.dataset.kanaImeKey = '';
    setTimeout(() => delete input.dataset.kanaImeKey, 0);
    return;
  }
  if (event.key !== 'Tab') return;
  const selection = document.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount !== 1) {
    const button = document.activeElement?.matches('[data-action="library-grammar-selection"], [data-action="library-question-open"]');
    if (!button) readingSelection = null;
    return;
  }
  readingSelection = null;
  const start = selection.getRangeAt(0).startContainer;
  const element = start.nodeType === Node.ELEMENT_NODE ? start : start.parentElement;
  const scope = element?.closest('[data-library-edition-panel], [data-library-fragment]');
  const control = scope?.querySelector('[data-action="library-grammar-selection"], [data-action="library-question-open"]');
  if (control && element.closest('[data-glossary-text]')) {
    readingSelection = { scope, range: selectedLibraryGrammarRange(control) };
  }
});

document.addEventListener('copy', event => {
  const selection = document.getSelection();
  if (!event.clipboardData || !selection || selection.isCollapsed || selection.rangeCount !== 1) return;
  const range = selection.getRangeAt(0);
  const readingSelected = [...main.querySelectorAll('.library-fragment-text rt')]
    .some(reading => range.intersectsNode(reading));
  if (!readingSelected) return;
  event.clipboardData.setData('text/plain', baseReadingText(range));
  event.preventDefault();
});

main.addEventListener('change', event => {
  const radio = event.target;
  recordFoundationDraft(radio);
  if (radio.id === 'library-unified-search-kind') {
    radio.form?.requestSubmit();
    return;
  }
  if (readingHistoryView && ['reading-history-status', 'reading-history-stage', 'reading-history-source'].includes(radio.id)) {
    const active = readingHistoryView;
    const filters = { status: active.status, stage: active.stage, sourceId: active.sourceId };
    if (radio.id === 'reading-history-status') {
      filters.status = Object.hasOwn(readingHistoryStatuses, radio.value) ? radio.value : '';
    } else if (radio.id === 'reading-history-stage') {
      filters.stage = Object.hasOwn(readingHistoryStages, radio.value) ? radio.value : '';
    } else {
      filters.sourceId = active.breakdown?.materials.some(({ source }) => source.id === radio.value) ? radio.value : '';
    }
    location.hash = readingHistoryFilterHref(filters);
    return;
  }
  if (radio.id === 'library-furigana-mode' && (knowledgeLibrary || offlineReading)) {
    void changeLibraryReadingPreference(knowledgeLibrary ?? offlineReading, radio);
    return;
  }
  if (radio.id === 'card-collection-select' && cardLibrary) {
    if (cardLibrary.busy) radio.value = cardLibrary.collectionId;
    else chooseCardCollection(cardLibrary, radio.value);
    return;
  }
  if (radio.form?.id === 'card-editor-form' && ['cardType', 'direction'].includes(radio.name) && cardLibrary?.screen) {
    syncCardEditorFaces(radio.form, cardLibrary.screen);
    return;
  }
  if (radio.id === 'skill-progress-level' && skillProgressView && coverageLevels.includes(radio.value)) {
    lastSkillProgressLevel = skillProgressView.level = radio.value;
    renderSkillProgress(skillProgressView);
    return;
  }
  if (radio.id === 'n5-workload-level' && planView?.workload && coverageLevels.includes(radio.value)) {
    setWorkloadLevel(planView, radio.value);
    return;
  }
  if (radio.form?.id === 'learning-entry-form' && learningEntryView && !learningEntryView.pending) {
    const active = learningEntryView;
    switch (radio.name) {
      case 'level':
        active.level = radio.value;
        return;
      case 'topic-level':
        Object.assign(active, { topicLevel: radio.value, topicId: '', skillId: '' });
        break;
      case 'topic':
        Object.assign(active, { topicId: radio.value, skillId: '' });
        break;
      case 'skill':
        active.skillId = radio.value;
        break;
    }
    active.error = '';
    renderLearningEntry(active, '#' + radio.id);
    return;
  }
  if (radio.form?.hasAttribute('data-library-exercise-form') && knowledgeLibrary) {
    const exercise = libraryExerciseFor(knowledgeLibrary, radio);
    if (exercise && radio.checked) exercise.selected = exercise.options[radio.value];
    return;
  }
  if (radio.id === 'annotation-show-archived' && annotationsView) {
    annotationsView.includeArchived = radio.checked;
    annotationsView.records = [];
    annotationsView.loaded = false;
    annotationsView.hasMore = false;
    annotationsView.notice = '';
    void loadAnnotationsPage(annotationsView);
    return;
  }
  if (radio.form?.id !== 'card-correction-form') return;
  const card = cardsView?.correction?.card;
  if (!card?.lastReview) return;
  radio.form.querySelector('#card-correction-submit').disabled = radio.value === card.lastReview.rating;
});

main.addEventListener('submit', async event => {
  if (event.target.id === 'library-unified-search-form') {
    event.preventDefault();
    if (!librarySearchView) return;
    const values = new FormData(event.target);
    const q = values.get('q').trim();
    const kind = values.get('kind');
    const href = librarySearchHref(q, Object.hasOwn(librarySearchKinds, kind) ? kind : 'all');
    if (location.hash === href) await loadLibrarySearch(librarySearchView);
    else location.hash = href;
    return;
  }
  if (event.target.id === 'library-question-form') {
    event.preventDefault();
    if (libraryQuestion) await submitLibraryQuestion(libraryQuestion);
    return;
  }
  if (event.target.id === 'card-collection-form') {
    event.preventDefault();
    await saveCardCollection(cardLibrary, 'save', event.target);
    return;
  }
  if (event.target.hasAttribute('data-supplemental-answer')) {
    event.preventDefault();
    if (event.target.querySelector('[data-kana-ime-key]')) return;
    if (foundationsView) await answerFoundation(foundationsView, new FormData(event.target).get('answer'));
    return;
  }
  if (event.target.id === 'learning-entry-form') {
    event.preventDefault();
    const active = learningEntryView;
    if (!active?.mode || active.pending) return;
    let selection;
    if (active.mode === 'diagnostic') {
      selection = { path: 'returning', previousLevel: new FormData(event.target).get('level') };
    } else {
      const { topic, skill } = learningEntrySelection(active);
      if (!skill?.available) return;
      selection = { path: 'returning', previousLevel: topic.level, target: { topicId: topic.id, skillId: skill.id } };
    }
    await saveLearningEntry(active, selection, '#learning-entry-form button');
    return;
  }
  if (event.target.hasAttribute('data-library-exercise-form')) {
    event.preventDefault();
    const active = knowledgeLibrary;
    const exercise = active && libraryExerciseFor(active, event.target);
    if (exercise) {
      const answer = new FormData(event.target).get('answer');
      await answerLibraryExercise(active, exercise, exercise.kind === 'input' ? answer : exercise.options[answer]);
    }
    return;
  }
  if (event.target.id === 'annotation-note-form') {
    event.preventDefault();
    const editor = annotationEditor;
    if (!editor || editor.loading || editor.stale || editor.workspace.busy.has(editor.key) || editor.workspace.pending.has(editor.key)) return;
    const text = new FormData(event.target).get('text');
    if (!text.trim() || text.length > 2000) {
      editor.error = 'Введите текст заметки длиной до 2000 знаков.';
      renderAnnotationEditor(editor, '#annotation-text');
      return;
    }
    editor.draft.text = text;
    editor.workspace.drafts.set(editor.key, editor.draft);
    await mutateAnnotation(editor.target, annotationBody(editor.target, 'save', text, editor.draft.revision));
    return;
  }
  if (event.target.id === 'glossary-form') {
    event.preventDefault();
    if (glossaryView) await lookupGlossary(glossaryView, new FormData(event.target).get('q').trim());
    return;
  }
  if (event.target.id === 'library-search-form') {
    event.preventDefault();
    const active = knowledgeLibrary;
    if (!active?.source || active.busy) return;
    const q = new FormData(event.target).get('q').trim();
    const href = libraryHref(active.sourceId, { q });
    if (href === location.hash) await loadKnowledgeLibrary(active, { focus: '#library-search' });
    else location.hash = href;
    return;
  }
  if (event.target.id === 'library-grammar-form') {
    event.preventDefault();
    const active = libraryGrammarView;
    if (!active) return;
    const data = new FormData(event.target);
    const q = data.get('q').trim();
    const level = data.get('level');
    const href = libraryGrammarHref(q, coverageLevels.includes(level) ? level : '');
    if (href === location.hash) await loadLibraryGrammar(active);
    else location.hash = href;
    return;
  }
  if (event.target.id === 'candidate-limit-form') {
    event.preventDefault();
    const active = candidateView;
    if (!active?.context || active.busy || active.stale || active.pending) return;
    const dailyLimit = event.target.elements.dailyLimit.valueAsNumber;
    if (Number.isInteger(dailyLimit) && dailyLimit >= 0 && dailyLimit <= 100) {
      await saveCandidateAction(active, { action: 'set-limit', dailyLimit, limitRevision: active.limitRevision });
    }
    return;
  }
  if (event.target.id === 'card-search-form' || event.target.id === 'card-editor-form') {
    event.preventDefault();
    const active = cardLibrary;
    if (!active || active.busy) return;
    if (event.target.id === 'card-search-form') {
      active.filter = readCardFilter(event.target);
      active.error = '';
      active.notice = '';
      active.pending = null;
      await loadCardLibrary(active, { focus: '#card-search' });
    } else if (active.screen && !active.screen.stale) {
      const { card } = active.screen;
      captureCardEditor(active.screen, event.target);
      active.screen.historyOpen = main.querySelector('#card-text-versions')?.open;
      if ((active.screen.reverseOf || active.screen.fromLibrary) && active.screen.draft.prompt.length > 2000) {
        active.error = libraryPromptLimit;
        renderCardLibrary(active, '#card-editor-prompt');
        return;
      }
      await saveManagedCard(active, { action: card ? 'edit' : 'create', ...(card ? cardIdentity(card) : {}), ...active.screen.draft });
    }
    return;
  }
  if (event.target.id === 'card-correction-form') {
    event.preventDefault();
    await submitCardCorrection(event.target);
    return;
  }
  if (event.target.id === 'card-undo-form') {
    event.preventDefault();
    await submitCardUndo();
    return;
  }
  if (event.target.id !== 'answer-form') return;
  event.preventDefault();
  if (practiceDraft?.blocksSubmit()) return;
  const form = event.target;
  const submit = form.querySelector('button');
  if (submit.disabled) return;
  const active = round;
  const answer = new FormData(form).get('answer');
  const { sessionBudget } = route;
  const profileId = offline.profileId;
  const exerciseId = active.items[active.index].id;
  const pendingDraft = practiceDraft;
  const timer = answerTimer;
  if (active.request?.answer === answer) timer?.pause();
  else active.request = { answer, id: crypto.randomUUID(), activeAnswerMs: timer?.take() };
  const errorOutput = form.querySelector('#form-error');
  submit.disabled = true;
  const field = form.querySelector('#answer');
  if (field) field.readOnly = true;
  errorOutput.textContent = '';
  try {
    const data = await request('attempts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requestId: active.request.id,
        attemptContext: active.attemptContext,
        attemptRevision: active.attemptRevisions[exerciseId] ?? 0,
        exerciseId,
        mode: active.mode,
        answer,
        draft: pendingDraft?.receipt(),
        activeAnswerMs: active.request.activeAnswerMs,
      }),
    });
    if (round !== active || offline.profileId !== profileId) return;
    if (data.attemptContext !== active.attemptContext || attemptContext !== active.attemptContext ||
        Object.entries(attemptRevisions).some(([id, revision]) => revision > (data.attemptRevisions?.[id] ?? 0))) {
      throw new Error('Занятие изменилось. Обновите страницу для продолжения.');
    }
    if (data.result.status === 'format') {
      active.request = null;
      errorOutput.textContent = assessmentNotes(data.result.assessment);
      errorOutput.classList.remove('form-error');
      submit.disabled = false;
      if (field) {
        field.readOnly = false;
        field.focus();
      }
      timer?.resume();
      return;
    }
    recordSessionAnswer(sessionBudget, profileId, exerciseId);
    pendingDraft?.accepted(answer);
    if (data.stateRevision === undefined || data.stateRevision >= stateRevision) {
      stateRevision = data.stateRevision ?? 0;
      attemptRevisions = data.attemptRevisions;
      state = data.state;
      updateNav();
    }
    if (round === active) {
      round.feedback = data.result;
      round.tutor = null;
      renderPractice(true);
      if (active.mode === 'review' && data.result.correct) refreshAfterPractice();
    }
  } catch (error) {
    if (round !== active) return;
    if (error.status === 409 && error.code !== 'stale_session') void pendingDraft?.refresh();
    errorOutput.textContent = error instanceof TypeError
      ? 'Связь с NihongoAI потеряна. Запустите сервер и отправьте ответ ещё раз.'
      : error.message;
    errorOutput.classList.add('form-error');
    submit.disabled = false;
    if (field) field.readOnly = false;
    timer?.resume();
  }
});

main.addEventListener('reset', event => {
  if (event.target.id !== 'library-grammar-form') return;
  event.preventDefault();
  const active = libraryGrammarView;
  if (!active) return;
  if (location.hash !== libraryGrammarHref('', '')) {
    location.hash = libraryGrammarHref('', '');
    return;
  }
  event.target.elements.q.value = '';
  event.target.elements.level.value = '';
  event.target.elements.q.focus();
});

main.addEventListener('input', event => {
  if (event.target.id === 'course-search') filterCourseLessons(event.target.value);
  recordFoundationDraft(event.target);
  if (event.target.matches('textarea[data-coverage-writing]')) {
    coverageWritingDraft(event.target.dataset.coverageWriting, event.target.value);
  }
  if (event.target.id === 'library-unified-search-query' && librarySearchView) {
    clearLibrarySearch(librarySearchView);
    renderLibrarySearch(librarySearchView);
  }
  if (event.target.matches('textarea[name="answer"][id^="library-exercise-question-"]') && knowledgeLibrary?.exercises) {
    const active = knowledgeLibrary;
    const exercise = libraryExerciseFor(active, event.target);
    if (exercise?.kind === 'input') {
      const key = exerciseRequestKey(active, exercise);
      (active.exercises.drafts ??= new Map()).set(key, event.target.value);
      if (!event.target.value) active.exercises.voiceDrafts?.delete(key);
    }
  }
  if (event.target.id === 'candidate-daily-limit') candidateView.limitDraft = event.target.value;
  if (event.target.id === 'glossary-query' && glossaryView) resetGlossaryOutput(glossaryView);
  if (event.target.id === 'annotation-text' && annotationEditor) {
    const editor = annotationEditor;
    editor.draft.text = event.target.value;
    editor.workspace.drafts.set(editor.key, editor.draft);
  }
});

document.querySelector('.skip').addEventListener('click', event => {
  event.preventDefault();
  main.focus();
});

main.addEventListener('toggle', event => {
  if (event.target.matches?.('[data-topic-progress]')) void showCoverageProgress(event.target);
}, true);

window.addEventListener('hashchange', () => render());
window.addEventListener('focus', () => {
  if (route.page === 'home' && offline.profileId) {
    void loadAppSession().then(() => {
      if (route.page !== 'home') return;
      renderHomeIntro();
      return loadHomeStep();
    }).catch(() => {});
  } else if (planView && !planView.busy) void loadPlan(planView);
  else if (coverageView && navigator.onLine) {
    if (coverageView.followPlan) void loadCoverage(coverageView, { refreshPlan: true });
    const details = main.querySelector('[data-topic-progress][open]');
    if (details) void showCoverageProgress(details);
  }
});
window.addEventListener('online', () => {
  main.querySelectorAll('[data-library-question-control]').forEach(control => { control.hidden = false; });
  main.querySelectorAll('[data-library-audio]').forEach(control => { control.hidden = false; });
  if (route.page === 'personal-lessons-offline') render(false);
  void updateOffline('online');
  renderLibrarySaveControls(knowledgeLibrary);
  if (knowledgeLibrary?.source && knowledgeLibrary.exercises?.open) void loadLibraryExercises(knowledgeLibrary);
  if (writtenReviewsView) void loadWrittenReviews(writtenReviewsView);
  if (readingHistoryView) void loadReadingHistory(readingHistoryView);
  if (libraryGrammarView) void loadLibraryGrammar(libraryGrammarView);
  if (librarySearchView && main.querySelector('#library-unified-search-query').value.trim() === librarySearchView.q) {
    void loadLibrarySearch(librarySearchView);
  }
  if (offlineReading) void loadOfflineReading(offlineReading);
  else void checkOfflineLibrary().catch(() => {});
  if (coverageView) {
    const active = coverageView;
    resetCoverageLocal(active);
    active.controller.abort();
    active.controller = new AbortController();
    active.busy = false;
    void loadCoverage(active);
  }
});
window.addEventListener('offline', () => {
  if (coverageView) clearCoverageProgress(coverageView);
  closeLibraryExerciseVoice();
  closeLibraryQuestion(false);
  stopLibraryAudio();
  main.querySelectorAll('[data-library-question-control]').forEach(control => { control.hidden = true; });
  main.querySelectorAll('[data-library-audio]').forEach(control => { control.hidden = true; });
  offline.connected = false;
  if (route.page === 'personal-lessons-offline') render(false);
  renderOffline();
  renderLibrarySaveControls(knowledgeLibrary);
  if (knowledgeLibrary?.exercises?.open) hideUnverifiedExercises(knowledgeLibrary, 'Задания доступны при подключении к серверу.');
  if (writtenReviewsView) {
    writtenReviewsView.controller?.abort();
    Object.assign(writtenReviewsView, { controller: null, answers: [], loaded: false, hasMore: false });
    void loadWrittenReviews(writtenReviewsView);
  }
  if (readingHistoryView) {
    readingHistoryView.controller?.abort();
    Object.assign(readingHistoryView, { controller: null, attempts: [], summary: null, breakdown: null, hasMore: false });
    void loadReadingHistory(readingHistoryView);
  }
  if (libraryGrammarView) {
    libraryGrammarView.controller?.abort();
    Object.assign(libraryGrammarView, { controller: null, items: [], loaded: false, hasMore: false });
    void loadLibraryGrammar(libraryGrammarView);
  }
  if (librarySearchView) {
    clearLibrarySearch(librarySearchView);
    void loadLibrarySearch(librarySearchView);
  }
  if (offlineReading) void loadOfflineReading(offlineReading);
  if (coverageView) resetCoverageLocal(coverageView);
});
navigator.serviceWorker?.addEventListener('controllerchange', () => {
  renderOffline();
  renderLibrarySaveControls(knowledgeLibrary);
});

if (location.hash.split('?')[0] === '#/offline') render(false);
if (navigator.onLine) {
  try { await loadAppSession(); } catch { /* The offline panel can load without a session. */ }
}
if (route.page !== 'offline') {
  render(false);
  if (route.page !== 'offline' && typeof offline.profileId === 'string') void updateOffline('online');
}
