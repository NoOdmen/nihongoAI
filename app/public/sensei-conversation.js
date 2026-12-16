import { mountSenseiVoice } from './sensei-voice.js';
import { mountSenseiStream } from './sensei-stream.js';
import { conversationVoiceCommand } from './sensei-voice-controls.js';

const endpoint = 'sensei-conversation';
const draftKey = 'nihongo-sensei-conversation-draft';
const audioPath = /^\/audio\/(?:cafe-(?:opening|closing|conversation-[a-z0-9][a-z0-9-]*)|sensei-meeting-(?:place|time|confirmation|closing))\.mp3$/u;
const alternateAudioPath = /^\/audio\/(?:cafe-conversation-voice-[a-z0-9][a-z0-9-]*|sensei-meeting-voice-alternate-(?:place|time|confirmation|closing))\.mp3$/u;
const clarificationAudioPath = /^\/audio\/sensei-clarification-(?!voice-alternate-)[a-z0-9][a-z0-9-]*\.mp3$/u;
const clarificationAlternateAudioPath = /^\/audio\/sensei-clarification-voice-alternate-[a-z0-9][a-z0-9-]*\.mp3$/u;
const phrasePartAudioPath = /^\/audio\/sensei-phrase-part-(?!voice-alternate-)[a-z0-9][a-z0-9-]*-([12])\.mp3$/u;
const phrasePartAlternateAudioPath = /^\/audio\/sensei-phrase-part-voice-alternate-[a-z0-9][a-z0-9-]*-([12])\.mp3$/u;
const phrasePartIds = ['part-1', 'part-2'];
const playbackRates = [0.6, 0.8, 1, 1.2];
const rateLabel = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 });
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const isText = value => typeof value === 'string' && Boolean(value.trim());
const answerLimit = 240;
const languageLabels = { ja: 'Японский', ru: 'Русский', mixed: 'Смешанный' };
// Sensei stops playback before recording. Preserve the mixed utterance for local decoding.
const mixedAudioConstraints = {
  channelCount: { ideal: 1 }, sampleRate: { ideal: 48000 },
  echoCancellation: false, noiseSuppression: false, autoGainControl: false,
};
const assessmentSceneIds = { 'check-cafe': 'cafe-assessment', 'check-meeting': 'meeting-assessment' };
const alternateSceneIds = { free: 'tea-free-order', meeting: 'station-meeting', ...assessmentSceneIds };
const commandLabels = {
  repeat: 'Повторить реплику Sensei',
  'slow-repeat': 'Повторить реплику Sensei медленнее',
  hint: 'Показать подсказку',
  pause: 'Поставить разговор на паузу',
};
const confirmationLabels = {
  independent: 'Самостоятельно', assisted: 'С подсказкой', unconfirmed: 'Пока не подтверждено',
};
const assessmentLabels = { confirmed: 'Подтверждено', mismatch: 'Ответ не подошёл', review: 'Требует разбора' };
const reportDate = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short' });
const isCount = value => Number.isSafeInteger(value) && value >= 0;

function validAssessmentReport(report, sessionId, stepCount) {
  return report?.sessionId === sessionId && isText(report.completedAt) && Number.isFinite(Date.parse(report.completedAt)) &&
    Array.isArray(report.steps) && report.steps.length === stepCount &&
    new Set(report.steps.map(step => step?.stepId)).size === stepCount &&
    report.steps.every(step => isText(step?.stepId) && isText(step.title) &&
      Object.hasOwn(assessmentLabels, step.status) && isText(step.explanation));
}

function validReport(report) {
  return isText(report?.sessionId) && isText(report.attemptContext) && isText(report.completedAt) && Number.isFinite(Date.parse(report.completedAt)) &&
    Array.isArray(report.context) && report.context.every(item => isText(item?.stepId) && isText(item.label)) &&
    Array.isArray(report.steps) && report.steps.every(step => isText(step?.stepId) && isText(step.title) &&
      Object.hasOwn(confirmationLabels, step.confirmed) && isCount(step.retries) && isCount(step.unassessed)) &&
    Array.isArray(report.practice) && report.practice.every(item => isText(item?.id) && isText(item.stepId) &&
      isText(item.prompt) && isCount(item.attempts) && typeof item.passed === 'boolean' &&
      Array.isArray(item.options) && item.options.length > 1 &&
      item.options.every(option => isText(option?.id) && isText(option.text)));
}

function mountConversationReview(root, { profileId, escape, request, network, readPath, events, profileChanged,
  openReview, pronunciationHref, mode, onRefresh }) {
  const pane = () => root.querySelector('[data-conversation-report]');
  let workspace;
  let conversation;
  let version;
  let openOnReturn = openReview;

  function applyReport(report) {
    if (report === null) {
      workspace = null;
    } else if (validReport(report)) {
      if (workspace?.report.sessionId === report.sessionId && workspace.report.attemptContext === report.attemptContext) {
        const previous = new Map(workspace.report.practice.map(item => [item.id, item]));
        workspace.report = { ...report, practice: report.practice.map(item => {
          const known = previous.get(item.id);
          return known && (known.attempts > item.attempts || known.passed && !item.passed) ? known : item;
        }) };
      } else {
        workspace = { report, open: conversation?.status !== 'active', selections: new Map(), feedback: new Map() };
      }
    }
  }

  function renderItem(item) {
    const active = workspace.pending?.itemId === item.id;
    const feedback = workspace.feedback.get(item.id);
    const error = workspace.error?.itemId === item.id ? workspace.error.message : '';
    const status = item.passed ? feedback?.correct ? 'Верно.' : 'Выполнено.'
      : active && workspace.sending ? 'Проверяем ответ…' : feedback ? 'Попробуйте другой вариант.' : '';
    const explanation = item.passed && !feedback?.correct ? item.explanation : feedback?.explanation;
    const selected = workspace.selections.get(item.id);
    const disabled = Boolean(workspace.pending) || Boolean(workspace.refreshNeeded);
    return `<form class="sensei-review-exercise" data-review-item="${escape(item.id)}">
      <fieldset${disabled ? ' disabled' : ''}>
        <legend>${escape(item.prompt)}</legend>
        <p class="meta">Попытки ${item.attempts}</p>
        ${item.passed ? '' : item.options.map(option => `<label class="sensei-review-choice">
          <input type="radio" name="choice" value="${escape(option.id)}"${option.id === selected ? ' checked' : ''} required>
          <span lang="ja">${escape(option.text)}</span>
        </label>`).join('')}
        ${item.passed ? '' : `<button class="button outline" type="submit"${selected ? '' : ' disabled'}>Проверить ответ</button>`}
      </fieldset>
      ${status ? `<p role="status" tabindex="-1">${escape(status)}</p>` : ''}
      ${isText(explanation) ? `<p data-review-explanation>${escape(explanation)}</p>` : ''}
      ${error ? `<p class="form-error" role="alert" tabindex="-1">${escape(error)}</p>` : ''}
      ${active && !workspace.sending ? '<button class="button outline" type="button" data-review-action="retry">Повторить проверку</button>' : ''}
    </form>`;
  }

  function renderStep(step) {
    const pronunciation = step.pronunciation;
    const href = isText(pronunciation?.ja) ? pronunciationHref?.(pronunciation, mode) : '';
    return `<li>
      <h3>${escape(step.title)}</h3>
      <p>${confirmationLabels[step.confirmed]}</p>
      <dl><dt>Повторные попытки</dt><dd>${step.retries}</dd><dt>Ответы без оценки</dt><dd>${step.unassessed}</dd></dl>
      ${href ? `<p lang="ja">${escape(pronunciation.ja)}</p>
        <a class="text-link" href="${escape(href)}">Повторить фразу</a>` : ''}
    </li>`;
  }

  function render(itemId) {
    const mount = pane();
    if (!mount) return;
    if (!workspace) {
      mount.replaceChildren();
      return;
    }
    const active = workspace;
    const { report } = active;
    const focus = itemId && mount.contains(document.activeElement);
    mount.innerHTML = `<details class="sensei-conversation-report"${active.open ? ' open' : ''}>
      <summary>Разбор разговора</summary>
      <div class="sensei-review-content">
        <time class="meta" datetime="${escape(report.completedAt)}">${escape(reportDate.format(new Date(report.completedAt)))}</time>
        <p>В разборе отражены содержание ответов и практика. Произношение можно потренировать отдельно.</p>
        <a class="text-link" href="#/phonetics">Практика произношения</a>
        ${conversation?.id !== report.sessionId && report.context.length ? `<section aria-label="Итог прошлого разговора">
          <h3>Итог прошлого разговора</h3>
          <ul class="sensei-conversation-context">${report.context.map(item => `<li>${escape(item.label)}</li>`).join('')}</ul>
        </section>` : ''}
        <ul class="sensei-review-steps">${report.steps.map(renderStep).join('')}</ul>
        ${active.refreshNeeded ? `<p class="form-error" role="alert">${escape(active.refreshNeeded)}</p>
          <button class="button outline" type="button" data-review-action="refresh"${active.refreshing ? ' disabled' : ''}>Обновить разбор</button>` : ''}
        ${report.practice.length ? `<section class="sensei-review-practice" aria-labelledby="sensei-review-practice">
          <h3 id="sensei-review-practice">Практика по разговору</h3>
          <a class="text-link" href="#/transfers">Отложенные проверки</a>
          ${report.practice.map(renderItem).join('')}
        </section>` : ''}
      </div>
    </details>`;
    const details = mount.querySelector('details');
    details.addEventListener('toggle', () => {
      if (active === workspace && details.isConnected) active.open = details.open;
    });
    if (focus) {
      const item = mount.querySelector(`[data-review-item="${CSS.escape(itemId)}"]`);
      (item?.querySelector('[data-review-action="retry"], [role="alert"], [role="status"]') ??
        details.querySelector('summary')).focus();
    }
  }

  const currentReview = active => root.isConnected && !events.signal.aborted && workspace === active;

  async function check(active) {
    if (!active?.pending || active.sending || active.refreshNeeded) return;
    const submitted = active.pending;
    active.sending = true;
    active.error = null;
    active.feedback.delete(submitted.itemId);
    render(submitted.itemId);
    try {
      const data = await request(endpoint, { ...network(), method: 'POST',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(submitted) });
      if (!currentReview(active)) return;
      if (isText(data?.profileId) && data.profileId !== profileId) {
        workspace = null;
        render();
        void profileChanged();
        return;
      }
      const feedback = data?.practiceFeedback;
      const item = data?.report?.practice?.find?.(entry => entry?.id === submitted.itemId);
      if (data?.profileId !== profileId || data.sessionId !== submitted.sessionId || !validReport(data.report) ||
          data.report.attemptContext !== submitted.attemptContext || data.report.sessionId !== data.sessionId || feedback?.itemId !== submitted.itemId ||
          typeof feedback.correct !== 'boolean' || !isText(feedback.explanation) ||
          !item || feedback.attempts !== item.attempts || feedback.passed !== item.passed) {
        throw new Error('Сервер не подтвердил проверку упражнения.');
      }
      applyReport(data.report);
      active.pending = null;
      active.feedback.set(submitted.itemId, feedback);
    } catch (error) {
      if (!currentReview(active)) return;
      if ([401, 403, 404, 409].includes(error.status)) {
        active.pending = null;
        active.refreshNeeded = 'Разбор обновился. Загрузите его ещё раз.';
        if ([401, 403].includes(error.status)) void profileChanged();
      } else if (error.status === 400) {
        active.pending = null;
        active.error = { itemId: submitted.itemId, message: error.message };
      } else {
        active.error = { itemId: submitted.itemId, message: 'Подтверждение потеряно. Можно повторить проверку.' };
      }
    } finally {
      active.sending = false;
      if (currentReview(active)) render(submitted.itemId);
    }
  }

  async function refresh(active) {
    if (!active?.refreshNeeded || active.refreshing) return;
    active.refreshing = true;
    const button = pane()?.querySelector('[data-review-action="refresh"]');
    if (button) button.disabled = true;
    let updated = false;
    try {
      const data = await request(readPath(), network());
      if (!currentReview(active)) return;
      if (isText(data?.profileId) && data.profileId !== profileId) {
        workspace = null;
        updated = true;
        void profileChanged();
      } else if (data?.profileId === profileId && data.scene?.version === version &&
          (data.report === null || validReport(data.report))) {
        onRefresh(data);
        active.refreshNeeded = '';
        active.error = null;
        applyReport(data.report);
        updated = true;
      } else {
        active.refreshNeeded = 'Не удалось обновить разбор. Попробуйте ещё раз.';
      }
    } catch {
      if (currentReview(active)) active.refreshNeeded = 'Не удалось обновить разбор. Попробуйте ещё раз.';
    } finally {
      active.refreshing = false;
      if (currentReview(active) || updated && root.isConnected && !events.signal.aborted) render();
    }
  }

  root.addEventListener('change', event => {
    const form = event.target.closest('[data-review-item]');
    const item = workspace?.report.practice.find(entry => entry.id === form?.dataset.reviewItem);
    if (!item || item.passed || workspace.pending || workspace.refreshNeeded ||
        !item.options.some(option => option.id === event.target.value)) return;
    workspace.selections.set(item.id, event.target.value);
    form.querySelector('[type="submit"]').disabled = false;
  }, events);
  root.addEventListener('submit', event => {
    const form = event.target.closest('[data-review-item]');
    if (!form) return;
    event.preventDefault();
    if (!workspace || workspace.pending || workspace.refreshNeeded) return;
    const item = workspace.report.practice.find(entry => entry.id === form.dataset.reviewItem);
    const optionId = new FormData(form).get('choice');
    if (!item || item.passed || !item.options.some(option => option.id === optionId)) return;
    workspace.pending = { action: 'practice', profileId, version, sessionId: workspace.report.sessionId,
      attemptContext: workspace.report.attemptContext, attemptRevision: item.attempts,
      requestId: crypto.randomUUID(), itemId: item.id, optionId };
    void check(workspace);
  }, events);
  root.addEventListener('click', event => {
    const action = event.target.closest('[data-review-action]')?.dataset.reviewAction;
    if (action === 'retry') void check(workspace);
    else if (action === 'refresh') void refresh(workspace);
  }, events);
  return data => {
    const startedAgain = conversation?.id !== data.session?.id && data.session?.status === 'active';
    conversation = data.session;
    version = data.scene.version;
    applyReport(data.report);
    if (startedAgain && workspace) workspace.open = false;
    const focusReport = openOnReturn && Boolean(workspace);
    openOnReturn = false;
    if (focusReport) workspace.open = true;
    render();
    if (focusReport) pane()?.querySelector('summary')?.focus();
    return focusReport;
  };
}

function readPreferences(profileId) {
  try {
    const saved = JSON.parse(localStorage.getItem('nihongo-sensei-voice:' + profileId));
    return {
      language: Object.hasOwn(languageLabels, saved?.language) ? saved.language : 'ja',
      voice: saved?.voice === 'alternate' ? 'alternate' : 'standard',
      rate: playbackRates.includes(saved?.rate) ? saved.rate : 1,
    };
  } catch {
    return { language: 'ja', voice: 'standard', rate: 1 };
  }
}

function readDraftStore() {
  try {
    return JSON.parse(sessionStorage.getItem(draftKey));
  } catch {
    return null;
  }
}

function readDrafts(profileId) {
  const saved = readDraftStore();
  if (!saved || saved.profileId !== profileId) return [];
  return Array.isArray(saved.drafts) ? saved.drafts : [saved];
}

function writeDraft(profileId, version, draft) {
  try {
    const drafts = readDrafts(profileId).filter(item => item?.version !== version);
    if (draft) drafts.push(draft);
    if (drafts.length) sessionStorage.setItem(draftKey, JSON.stringify({ profileId, drafts }));
    else sessionStorage.removeItem(draftKey);
  } catch {
    // The form still holds the draft when the browser blocks storage.
  }
}

export function syncConversationDraftProfile(profileId) {
  const saved = readDraftStore();
  if (saved && saved.profileId !== profileId) {
    try {
      sessionStorage.removeItem(draftKey);
    } catch {
      // Drafts from another profile are excluded from reads.
    }
  }
}

function validLine(line) {
  return isText(line?.ja) && isText(line.ru) && audioPath.test(line.audio?.url ?? '') && isText(line.audio.label);
}

function validRecording(audio, pattern) {
  return pattern.test(audio?.url ?? '') && isText(audio.label) && Number.isFinite(audio.durationMs) && audio.durationMs > 0;
}

function control(action, label, style = 'outline') {
  return `<button class="button ${style}" type="button" data-conversation-action="${action}">${label}</button>`;
}

export function mountSenseiConversation(root, { profileId, request, escape, profileChanged, mode, openReview, pronunciationHref,
  glossaryButton }) {
  const lifecycle = new AbortController();
  const events = { signal: lifecycle.signal };
  const current = () => !lifecycle.signal.aborted && root.isConnected;
  const network = () => ({ cache: 'no-store', signal: AbortSignal.any([lifecycle.signal, AbortSignal.timeout(8000)]) });
  const preferences = readPreferences(profileId);
  let state;
  let controls;
  let voice;
  let stream;
  let streamBusy = false;
  let playback;
  let paused = false;
  let assisted = false;
  let shownHintLevel = 0;
  let hintRequest;
  let loading = false;
  let draft;
  let sending = false;
  let pending = null;
  let needsReload = false;
  let command = null;
  const alternateMode = Object.hasOwn(alternateSceneIds, mode) ? mode : null;
  const expectedSceneId = alternateMode ? alternateSceneIds[alternateMode] : null;
  const assessment = Object.hasOwn(assessmentSceneIds, mode);
  const useGlossary = !assessment && typeof glossaryButton === 'function';

  function readPath() {
    return alternateMode ? endpoint + '?' + new URLSearchParams({ mode: alternateMode }) : endpoint;
  }
  const syncReview = assessment ? null : mountConversationReview(root, {
    profileId, escape, request, network, readPath, events, profileChanged, openReview, pronunciationHref, mode,
    onRefresh(data) {
      if (state.attemptContext === data.attemptContext || sending) return;
      const refreshed = verify(data);
      if (state.session?.status === 'completed' && refreshed.session?.status === 'completed' &&
          state.session.id === refreshed.session.id) {
        state = refreshed;
      } else {
        stale('Профиль обновился. Загрузите текущий шаг.');
      }
    },
  });

  function languages() {
    const limits = state?.voice;
    const available = limits?.transcription || limits?.streaming ? limits.languages : null;
    return Array.isArray(available) ? Object.keys(languageLabels).filter(id => id === 'ja' || available.includes(id)) : ['ja'];
  }

  function voices() {
    const available = state?.voice.voices;
    return ['standard', 'alternate'].flatMap(id => {
      const option = Array.isArray(available) && available.find(item => item?.id === id && isText(item.label));
      if (option) return [option];
      return id === 'standard' ? [{ id, label: 'Женский голос' }] : [];
    });
  }

  function recognitionLanguage() {
    return languages().includes(preferences.language) ? preferences.language : 'ja';
  }

  function recognitionAudioConstraints(language = recognitionLanguage()) {
    return language === 'mixed' ? mixedAudioConstraints : undefined;
  }

  function playbackVoice() {
    return voices().some(item => item.id === preferences.voice) ? preferences.voice : 'standard';
  }

  function lineAudio(line) {
    const alternate = line.voices?.alternate;
    return playbackVoice() === 'alternate' && validRecording(alternate, alternateAudioPath) ? alternate : line.audio;
  }

  function preferredRecording(base, alternate) {
    return playbackVoice() === 'alternate' ? alternate ?? base : base ?? alternate;
  }

  function clarificationAudio(reply) {
    const base = validRecording(reply?.audio, clarificationAudioPath) ? reply.audio : null;
    const alternate = validRecording(reply?.voices?.alternate, clarificationAlternateAudioPath) ? reply.voices.alternate : null;
    return preferredRecording(base, alternate);
  }

  function partAudio(part) {
    if (!part || !phrasePartIds.includes(part.id)) return null;
    const number = part.id.slice(-1);
    const clip = (audio, path) => validRecording(audio, path) && path.exec(audio.url)?.[1] === number ? audio : null;
    return preferredRecording(clip(part.audio, phrasePartAudioPath), clip(part.voices?.alternate, phrasePartAlternateAudioPath));
  }

  function availableParts(line) {
    if (!Array.isArray(line?.parts)) return [];
    return phrasePartIds.map(id => line.parts.find(part => part?.id === id && isText(part.ja) && partAudio(part))).filter(Boolean);
  }

  function slowerRate() {
    return Math.min(0.8, Math.round(preferences.rate * 0.8 * 100) / 100);
  }

  function savePreferences() {
    try {
      localStorage.setItem('nihongo-sensei-voice:' + profileId, JSON.stringify(preferences));
    } catch {
      // The selected values stay available for the current visit.
    }
  }

  function verify(data) {
    if (isText(data?.profileId) && data.profileId !== profileId) {
      syncConversationDraftProfile(data.profileId);
      void profileChanged();
      throw Object.assign(new Error('Открыт другой профиль.'), { status: 409, profileMismatch: true });
    }
    const { scene, session, step, context, voice: limits, assessmentReport } = data ?? {};
    const validClosing = assessment ? scene?.closing === null : validLine(scene?.closing);
    const validStepLine = assessment ? validRecording(step?.line?.audio, audioPath) : validLine(step?.line);
    const validAssessment = !assessment || scene?.assessment === true &&
      (session?.status !== 'completed' || validAssessmentReport(assessmentReport, session.id, scene.stepCount));
    if (data?.profileId !== profileId || !isText(data.attemptContext) || !isText(scene?.id) || !isText(scene.version) || !isText(scene.title) ||
        (expectedSceneId ? scene.id !== expectedSceneId : Object.values(alternateSceneIds).includes(scene.id)) ||
        !Number.isSafeInteger(scene.stepCount) || scene.stepCount < 1 || !validClosing || !validAssessment ||
        (session !== null && (!isText(session?.id) || !['active', 'completed'].includes(session.status) ||
          !Number.isSafeInteger(session.stepIndex) || session.stepIndex < 0)) ||
        (session?.status === 'active' ? session.stepIndex >= scene.stepCount ||
          !isText(step?.id) || !validStepLine || !isText(step.instruction) ||
          (!assessment && step.hintLevel !== undefined && ![0, 1, 2].includes(step.hintLevel)) : step !== null) ||
        !Array.isArray(context) || !context.every(item => isText(item?.stepId) && isText(item.label)) ||
        typeof limits?.transcription !== 'boolean') {
      throw new Error('Сервер вернул неполные данные разговора.');
    }
    return data;
  }

  function scope() {
    return { profileId, version: state.scene.version, sessionId: state.session?.id, stepId: state.step?.id };
  }

  function persistDraft() {
    if (!controls?.answer || !state.step) return;
    const submitted = pending?.action === 'submit' ? pending : null;
    const text = submitted?.answer ?? controls.answer.value;
    const requestId = submitted?.requestId;
    const usedHint = submitted?.assisted ?? assisted;
    const binding = scope();
    draft = text || usedHint ? { ...binding, text, assisted: usedHint, requestId, attemptContext: submitted?.attemptContext, attemptRevision: submitted?.attemptRevision } : null;
    writeDraft(profileId, binding.version, draft);
  }

  function restoreDraft() {
    assisted = !assessment && state.step?.hintLevel > 0;
    const binding = scope();
    const saved = draft?.version === binding.version ? draft
      : readDrafts(profileId).find(item => item?.version === binding.version);
    if (!state.step || !saved || !Object.keys(binding).every(key => saved[key] === binding[key])) {
      if (saved) writeDraft(profileId, binding.version, null);
      draft = null;
      return;
    }
    if (typeof saved.text === 'string' && saved.text.length <= answerLimit) controls.answer.value = saved.text;
    assisted ||= !assessment && saved.assisted === true;
    const answer = controls.answer.value;
    if (saved.attemptContext === state.attemptContext && answer.trim() && typeof saved.requestId === 'string' && uuid.test(saved.requestId)) {
      pending = { ...binding, attemptContext: saved.attemptContext, action: 'submit', requestId: saved.requestId, answer,
        attemptRevision: saved.attemptRevision ?? 0, assisted: !assessment && saved.assisted === true };
    }
  }

  function stopReply() {
    if (!playback) return;
    const job = playback;
    playback = null;
    job.button.textContent = job.label;
    if (job.language) job.button.lang = job.language;
    job.audio.pause();
    job.audio.removeAttribute('src');
    job.audio.load();
  }

  function closeMedia() {
    stopReply();
    const activeStream = stream;
    stream = null;
    streamBusy = false;
    activeStream?.close();
    voice?.close();
    voice = null;
    hintRequest?.abort();
    hintRequest = null;
  }

  async function playReply({ button = controls?.play, rate = preferences.rate, restart = false, reply = false, partId } = {}) {
    if (!button || paused || pending || needsReload || streamBusy) return;
    const line = reply ? clarification(state.feedback) : state.step?.line ?? state.scene.closing;
    const recording = partId ? partAudio(availableParts(line).find(part => part.id === partId))
      : reply ? clarificationAudio(line) : lineAudio(line);
    if (!recording) return;
    if (playback) {
      const sameControl = playback.button === button;
      stopReply();
      if (sameControl && !restart) return;
    }
    if (voice?.captureActive()) {
      controls.replyStatus.textContent = 'Остановите запись, чтобы прослушать реплику.';
      return;
    }
    voice?.stopPlayback();
    controls.replyStatus.textContent = '';
    const job = { button, audio: controls.audio, label: button.textContent, language: button.lang };
    playback = job;
    job.button.textContent = 'Остановить озвучивание';
    if (job.language) job.button.lang = 'ru';
    try {
      job.audio.src = recording.url;
      job.audio.defaultPlaybackRate = rate;
      job.audio.playbackRate = rate;
      job.audio.preservesPitch = true;
      await job.audio.play();
    } catch {
      if (current() && playback === job) {
        stopReply();
        controls.replyStatus.textContent = 'Не удалось воспроизвести реплику. Попробуйте ещё раз.';
      }
    }
  }

  function updateControls() {
    if (!controls) return;
    const locked = Boolean(pending) || needsReload;
    for (const button of controls.playbackButtons) button.disabled = paused || locked || streamBusy;
    if (controls.language) controls.language.disabled = locked || streamBusy;
    if (controls.voice) controls.voice.disabled = locked || streamBusy;
    if (controls.rate) controls.rate.disabled = locked || streamBusy;
    if (controls.start) controls.start.disabled = locked;
    if (controls.form) {
      controls.answer.readOnly = paused || locked;
      controls.actions.hidden = paused;
      controls.submit.disabled = locked || paused || streamBusy;
      controls.pause.disabled = locked;
      controls.pausePanel.hidden = !paused;
      if (!assessment) {
        controls.firstHint.hidden = shownHintLevel !== 0;
        controls.nextHint.hidden = shownHintLevel !== 1;
        controls.hintButton.disabled = Boolean(hintRequest);
        controls.nextHintButton.disabled = Boolean(hintRequest);
      }
      voice?.setDisabled(paused || locked || streamBusy);
      stream?.setDisabled(paused || locked);
    }
    controls.status.textContent = sending ? pending?.action === 'start'
      ? assessment ? 'Открываем проверку…' : 'Открываем разговор…'
      : assessment ? 'Сохраняем ответ…' : 'Проверяем ответ…' : '';
  }

  function renderSettings() {
    const availableLanguages = languages();
    const availableVoices = voices();
    const select = (name, label, options, selected) => `<div>
      <label for="sensei-conversation-${name}">${label}</label>
      <select id="sensei-conversation-${name}" data-conversation-setting="${name}">${options.map(({ id, label: title }) =>
        `<option value="${id}"${selected === id ? ' selected' : ''}>${escape(title)}</option>`).join('')}</select>
    </div>`;
    return `<div class="sensei-conversation-settings">
      ${availableLanguages.length > 1 ? select('language', 'Язык распознавания',
        availableLanguages.map(id => ({ id, label: languageLabels[id] })), recognitionLanguage()) : ''}
      ${availableVoices.length > 1 ? select('voice', 'Голос Sensei', availableVoices, playbackVoice()) : ''}
      ${select('rate', 'Темп Sensei', playbackRates.map(id => ({ id, label: rateLabel.format(id) + '×' })), preferences.rate)}
    </div>`;
  }

  function clarification(feedback) {
    return feedback?.outcome === 'review' && isText(feedback.reply?.ja) && isText(feedback.reply.ru)
      ? feedback.reply : null;
  }

  function renderClarification(reply) {
    const recording = clarificationAudio(reply);
    return `<p class="utterance-ja" lang="ja"${useGlossary ? ' data-glossary-text' : ''}>${escape(reply.ja)}</p><p class="translation" lang="ru">${escape(reply.ru)}</p>
      ${recording ? `<div class="actions">
        ${control('play-clarification', 'Прослушать уточнение')}
        ${control('play-clarification-slow', 'Прослушать уточнение медленнее')}
      </div>
      <p class="meta" data-conversation-clarification-credit>${escape(recording.label)}</p>` : ''}
      ${renderParts(reply, true)}`;
  }

  function renderParts(line, reply = false) {
    const parts = availableParts(line);
    if (!parts.length) return '';
    const action = reply ? 'play-clarification-part' : 'play-part';
    const titleId = reply ? 'sensei-clarification-parts-title' : 'sensei-line-parts-title';
    return `<div class="sensei-phrase-parts" role="group" aria-labelledby="${titleId}">
      <p class="meta" id="${titleId}">По частям</p>
      <div class="sensei-phrase-part-buttons">
        ${parts.map(part => `<button class="button outline" type="button" lang="ja"
          data-conversation-action="${action}" data-conversation-part="${part.id}">${escape(part.ja)}</button>`).join('')}
      </div>
    </div>`;
  }

  function renderFeedback(feedback, reply) {
    if (!feedback) return '';
    const title = reply ? 'Sensei уточняет'
      : { accepted: 'Ответ принят', retry: 'Попробуйте ещё раз', review: 'Ответ требует разбора' }[feedback.outcome];
    if (!title) return '';
    const style = { accepted: '', retry: 'incorrect', review: 'sensei-conversation-review' }[feedback.outcome];
    return `<section class="sensei-cafe-feedback" aria-label="Результат ответа" tabindex="-1">
      <div class="feedback ${style}">
        <p class="feedback-title">${title}</p>
        ${reply
          ? renderClarification(reply)
          : `${feedback.explanation ? `<p>${escape(feedback.explanation)}</p>` : ''}
            ${feedback.assisted ? '<p class="meta">Ответ с подсказкой</p>' : ''}`}
      </div>
    </section>`;
  }

  function renderLine(line) {
    return `<article class="sensei-cafe-line" aria-label="Реплика Sensei">
      <p class="meta">Sensei</p>
      ${assessment ? '' : `<p class="utterance-ja" lang="ja"${useGlossary ? ' data-glossary-text' : ''}>${escape(line.ja)}</p>
        <p class="translation">${escape(line.ru)}</p>`}
      <div class="actions">${control('play', 'Прослушать Sensei')}${useGlossary ? glossaryButton() : ''}</div>
      <p class="meta" data-conversation-credit>${escape(lineAudio(line).label)}</p>
      ${assessment ? '' : renderParts(line)}
      <audio preload="none" hidden></audio>
      <p class="sensei-cafe-reply-status" role="status"></p>
    </article>`;
  }

  function renderForm(instruction) {
    return `<form class="sensei-cafe-form" aria-labelledby="sensei-conversation-prompt">
      <h3 id="sensei-conversation-prompt" tabindex="-1">${escape(instruction)}</h3>
      <label for="sensei-conversation-answer">Ваш ответ на японском</label>
      <textarea id="sensei-conversation-answer" lang="ja" maxlength="${answerLimit}" rows="3" required></textarea>
      ${state.voice.transcription
        ? '<p class="meta">Голос распознаётся локально. Проверьте текст перед отправкой.</p>'
        : state.voice.streaming !== true
          ? '<p class="meta">Локальное распознавание сейчас недоступно. Можно ответить текстом.</p>' : ''}
      <div class="sensei-conversation-voice"></div>
      ${state.voice.streaming === true ? '<div class="sensei-conversation-stream"></div>' : ''}
      <section class="sensei-cafe-pause" aria-labelledby="sensei-conversation-command" data-conversation-command hidden>
        <h3 id="sensei-conversation-command">Распознана голосовая команда</h3>
        <p data-conversation-command-text lang="ru"></p>
        <p class="meta" data-conversation-command-action></p>
        <div class="actions">
          ${control('execute-command', 'Выполнить команду', 'primary')}
          ${control('use-command-text', 'Вставить как ответ')}
          ${control('cancel-command', 'Отменить команду')}
        </div>
      </section>
      <div class="actions sensei-cafe-actions">
        <button type="submit" class="button primary">Отправить ответ</button>
        ${control('pause', 'Дай подумать')}
      </div>
    </form>
    <section class="sensei-cafe-pause" aria-labelledby="sensei-conversation-pause" data-conversation-pause hidden>
      <h3 id="sensei-conversation-pause" tabindex="-1">Пауза</h3>
      <p>Sensei ждёт. Продолжите, когда будете готовы.</p>
      <div class="actions">
        ${control('continue', 'Продолжить', 'primary')}
        ${control('text', 'Ответить текстом')}
        ${assessment ? '' : `<span data-conversation-first-hint>${control('hint', 'Подсказка')}</span>`}
      </div>
      ${assessment ? '' : `<p class="sensei-cafe-hint-status" role="status"></p>
        <p class="sensei-cafe-hint" tabindex="-1" hidden></p>
        <div class="actions sensei-cafe-actions" data-conversation-next-hint hidden>${control('next-hint', 'Ещё подсказка')}</div>
        <p class="form-error sensei-cafe-hint-error" role="alert" tabindex="-1"></p>`}
    </section>`;
  }

  function insertTranscript(text) {
    if (!current() || paused || pending || needsReload || streamBusy) return;
    controls.answer.value = text.slice(0, answerLimit);
    persistDraft();
    controls.answer.focus();
  }

  function clearCommand() {
    command = null;
    if (controls?.command) {
      controls.command.hidden = true;
      controls.commandText.textContent = '';
      controls.commandAction.textContent = '';
    }
  }

  function receiveTranscript(text) {
    if (!current() || paused || pending || needsReload || streamBusy) return;
    const action = recognitionLanguage() === 'ja' ? null : conversationVoiceCommand(text);
    if (assessment && action === 'hint') {
      voice?.discard();
      controls.answer.focus();
      return;
    }
    if (!Object.hasOwn(commandLabels, action)) {
      clearCommand();
      insertTranscript(text);
      return;
    }
    // The original recognized text remains in the confirmation panel.
    voice?.discard();
    command = { action, text };
    controls.command.hidden = false;
    controls.commandText.textContent = text;
    controls.commandAction.textContent = commandLabels[action];
    controls.commandConfirm.focus();
  }

  function chooseCommand(choice) {
    if (!command || (paused && command.action !== 'hint') || pending || needsReload || streamBusy) return;
    const { action, text } = command;
    clearCommand();
    if (choice === 'use-command-text') insertTranscript(text);
    else if (choice === 'cancel-command') controls.answer.focus();
    else if (action === 'repeat' || action === 'slow-repeat') {
      controls.play.focus();
      void playReply({ rate: action === 'slow-repeat' ? slowerRate() : preferences.rate, restart: true });
    } else {
      if (!paused) setPaused(true, '#sensei-conversation-pause');
      if (action === 'hint') void showHint();
    }
  }

  function updateAnswerLanguage() {
    if (!controls.answer) return;
    const language = recognitionLanguage();
    const readingLanguage = language === 'mixed' ? '' : language;
    controls.answer.lang = readingLanguage;
    controls.answerLabel.textContent = language === 'ja' ? 'Ваш ответ на японском' : 'Ваш ответ';
    const transcript = root.querySelector('.sensei-conversation-voice .sensei-voice-transcript');
    if (transcript) transcript.lang = readingLanguage;
  }

  function renderCompletion(scene, report) {
    if (!assessment) {
      return '<h3 id="sensei-conversation-complete" tabindex="-1">Разговор завершён</h3>' + renderLine(scene.closing) +
        '<div class="actions">' + control('start', 'Начать заново', 'primary') + '</div>';
    }
    return `<h3 id="sensei-conversation-complete" tabindex="-1">Проверка завершена</h3>
      <section class="sensei-review-content" data-assessment-report aria-labelledby="sensei-assessment-report-title">
        <h4 id="sensei-assessment-report-title">Итог проверки</h4>
        <p>Проверено содержание ответов в этой сцене.</p>
        <ol class="sensei-review-steps">${report.steps.map(step => `<li data-assessment-step="${escape(step.stepId)}">
          <strong>${escape(step.title)}</strong>
          <p>${assessmentLabels[step.status]}</p>
          <p>${escape(step.explanation)}</p>
        </li>`).join('')}</ol>
      </section>
      <div class="actions">${control('start', 'Начать заново', 'primary')}</div>`;
  }

  function render(focus) {
    closeMedia();
    paused = false;
    assisted = false;
    shownHintLevel = 0;
    command = null;
    const { scene, session, step, context, assessmentReport } = state;
    const completed = session?.status === 'completed';
    const feedback = assessment ? null : state.feedback;
    const reply = clarification(feedback);
    const result = renderFeedback(feedback, reply);
    root.innerHTML = `<section class="sensei-cafe-scene" aria-labelledby="sensei-conversation-title"${useGlossary ? ' data-conversation-glossary' : ''}>
      <h2 id="sensei-conversation-title" tabindex="-1">${escape(scene.title)}</h2>
      ${renderSettings()}
      ${step ? `<p class="meta">Шаг ${session.stepIndex + 1} из ${scene.stepCount}</p>` : ''}
      ${!assessment && context.length ? `<section aria-label="Что уже обсудили">
        <h3>Что уже обсудили</h3>
        <ul class="sensei-conversation-context">${context.map(item => `<li>${escape(item.label)}</li>`).join('')}</ul>
      </section>` : ''}
      ${reply && step ? '' : result}
      ${step ? renderLine(step.line) + (reply ? result : '') + renderForm(step.instruction)
        : completed ? renderCompletion(scene, assessmentReport)
        : assessment ? '<p>Прослушайте реплики Sensei и отвечайте голосом или текстом. Итог появится после всех ответов.</p>' +
          '<div class="actions">' + control('start', 'Начать проверку', 'primary') + '</div>'
        : '<p>Ответьте на реплики Sensei голосом или текстом. Во время ответа можно сделать паузу.</p>' +
          '<div class="actions">' + control('start', 'Начать разговор', 'primary') + '</div>'}
      <p class="sensei-cafe-sending" role="status"></p>
      <p class="form-error sensei-conversation-error" role="alert" tabindex="-1" hidden></p>
      <div class="actions sensei-cafe-actions" data-conversation-retry hidden>${control('retry', 'Повторить отправку')}</div>
      <div class="actions sensei-cafe-actions" data-conversation-reload hidden>${control('reload', 'Загрузить текущий шаг')}</div>
    </section><div data-conversation-report></div>`;
    const find = selector => root.querySelector(selector);
    controls = {
      form: find('form'), answer: find('textarea'), pause: find('[data-conversation-action="pause"]'),
      answerLabel: find('label[for="sensei-conversation-answer"]'),
      actions: find('form .sensei-cafe-actions'), start: find('[data-conversation-action="start"]'),
      play: find('[data-conversation-action="play"]'), audio: find('audio'), replyStatus: find('.sensei-cafe-reply-status'),
      playbackButtons: root.querySelectorAll('[data-conversation-action^="play"]'),
      clarificationCredit: find('[data-conversation-clarification-credit]'),
      submit: find('[type="submit"]'), pausePanel: find('[data-conversation-pause]'), hint: find('.sensei-cafe-hint'),
      hintStatus: find('.sensei-cafe-hint-status'), hintError: find('.sensei-cafe-hint-error'),
      hintButton: find('[data-conversation-action="hint"]'), status: find('.sensei-cafe-sending'),
      nextHintButton: find('[data-conversation-action="next-hint"]'),
      firstHint: find('[data-conversation-first-hint]'), nextHint: find('[data-conversation-next-hint]'),
      error: find('.sensei-conversation-error'), retry: find('[data-conversation-retry]'), reload: find('[data-conversation-reload]'),
      language: find('[data-conversation-setting="language"]'), voice: find('[data-conversation-setting="voice"]'),
      rate: find('[data-conversation-setting="rate"]'),
      credit: find('[data-conversation-credit]'), command: find('[data-conversation-command]'),
      commandText: find('[data-conversation-command-text]'), commandAction: find('[data-conversation-command-action]'),
      commandConfirm: find('[data-conversation-action="execute-command"]'),
    };
    controls.audio?.addEventListener('ended', stopReply);
    restoreDraft();
    if (step && state.voice.transcription) {
      voice = mountSenseiVoice(find('.sensei-conversation-voice'), {
        profileId,
        limits: state.voice,
        capture: { audioConstraints: recognitionAudioConstraints },
        recognitionTimeout: () => recognitionLanguage() === 'mixed' ? 90000 : 60000,
        beforeRecording() {
          clearCommand();
          stopReply();
        },
        beforePlayback: stopReply,
        async request(_path, options) {
          const language = recognitionLanguage();
          try {
            const data = await request(endpoint + '/transcribe', { ...options, cache: 'no-store', headers: {
              ...options.headers,
              'X-Nihongo-Version': scene.version,
              'X-Nihongo-Session-Id': session.id,
              'X-Nihongo-Step-Id': step.id,
              'X-Nihongo-Voice-Language': language,
            } });
            options.signal.throwIfAborted();
            if (isText(data?.profileId) && data.profileId !== profileId) {
              syncConversationDraftProfile(data.profileId);
              void profileChanged();
              throw Object.assign(new Error('Открыт другой профиль.'), { status: 409, profileMismatch: true });
            }
            if (data?.sessionId !== session.id || data?.stepId !== step.id || data.profileId !== profileId) {
              throw Object.assign(new Error('Разговор изменился. Загрузите текущий шаг.'), { status: 409 });
            }
            if (data.language !== undefined && data.language !== language) {
              throw new Error('Сервер вернул текст на другом языке распознавания.');
            }
            return data;
          } catch (error) {
            if (error.status === 409 && current() && state.session?.id === session.id && state.step?.id === step.id) {
              stale(error.message, error.profileMismatch);
              if (!error.profileMismatch) void profileChanged();
            }
            throw error;
          }
        },
        onTranscript: receiveTranscript,
      });
    }
    if (step && state.voice.streaming === true) {
      stream = mountSenseiStream(find('.sensei-conversation-stream'), {
        request, binding: scope(), recognitionLanguage, recognitionAudioConstraints,
        beforeStart() {
          if (!current() || paused || pending || needsReload || voice?.captureActive()) return false;
          clearCommand();
          stopReply();
          controls.replyStatus.textContent = '';
          return true;
        },
        onActive(active) {
          streamBusy = active;
          if (current() && stream) updateControls();
        },
        onText: receiveTranscript,
        onStale(error) {
          if (!current()) return;
          stale(error.message, error.otherProfile || [401, 403].includes(error.status));
          if (error.status === 409) void profileChanged();
        },
      });
    }
    updateAnswerLanguage();
    updateControls();
    const reviewFocused = syncReview?.(state);
    if (pending) showError('Можно повторить отправку сохранённого ответа.', 'retry');
    else if (focus && !reviewFocused) find(focus)?.focus();
  }

  function showError(message, recovery) {
    controls.error.textContent = message;
    controls.error.hidden = !message;
    controls.retry.hidden = recovery !== 'retry';
    controls.reload.hidden = recovery !== 'reload';
    if (message) controls.error.focus();
  }

  function stale(message, discardDraft = false) {
    stopReply();
    clearCommand();
    paused = false;
    hintRequest?.abort();
    hintRequest = null;
    clearHintPanel();
    pending = null;
    needsReload = true;
    if (discardDraft) {
      draft = null;
      writeDraft(profileId, state.scene.version, null);
      if (controls.answer) controls.answer.value = '';
    } else {
      persistDraft();
    }
    showError(message || 'Разговор изменился. Загрузите текущий шаг.', 'reload');
    updateControls();
  }

  async function load(focus = false) {
    if (!current() || loading || sending) return;
    loading = true;
    closeMedia();
    controls = null;
    root.innerHTML = '<p role="status">Загружаем разговор…</p>';
    try {
      if (!profileId) throw Object.assign(new Error('Разговор доступен в локальном профиле.'), { status: 403 });
      const data = await request(readPath(), network());
      if (!current()) return;
      state = verify(data);
      pending = null;
      needsReload = false;
      render(focus ? '#sensei-conversation-title' : undefined);
    } catch (error) {
      if (!current()) return;
      root.innerHTML = `<p class="form-error" id="sensei-conversation-load-error" role="alert" tabindex="-1">
        ${escape(error.status ? error.message : 'Не удалось загрузить разговор. Проверьте подключение.')}</p>
        ${profileId ? control('reload', 'Загрузить ещё раз') : ''}`;
      if (focus) root.querySelector('#sensei-conversation-load-error').focus();
    } finally {
      loading = false;
    }
  }

  function setPaused(next, focus) {
    if (!state?.step || !controls || pending || needsReload) return;
    paused = next;
    if (next) {
      clearCommand();
      stopReply();
      controls.replyStatus.textContent = '';
    } else {
      hintRequest?.abort();
      hintRequest = null;
    }
    clearHintPanel();
    updateControls();
    root.querySelector(focus)?.focus();
  }

  function clearHintPanel() {
    shownHintLevel = 0;
    if (!controls?.hint) return;
    controls.hint.hidden = true;
    controls.hint.textContent = '';
    controls.hintStatus.textContent = '';
    controls.hintError.textContent = '';
  }

  async function showHint(level = shownHintLevel + 1) {
    if (assessment || !paused || hintRequest || pending || needsReload || level !== shownHintLevel + 1 || level > 2) return;
    const task = new AbortController();
    const binding = scope();
    hintRequest = task;
    const active = () => current() && hintRequest === task && paused;
    controls.hintStatus.textContent = 'Загружаем подсказку…';
    controls.hintError.textContent = '';
    updateControls();
    try {
      const settings = network();
      const response = await request(endpoint, {
        ...settings, signal: AbortSignal.any([settings.signal, task.signal]),
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...binding, attemptContext: state.attemptContext, action: 'hint', level }),
      });
      if (!active()) return;
      const data = verify(response);
      if (data.session?.id !== binding.sessionId || data.step?.id !== binding.stepId || data.scene.version !== binding.version) {
        stale('Разговор изменился. Загрузите текущий шаг.');
        return;
      }
      const savedLevel = data.step.hintLevel;
      if (!isText(data.hint) || (savedLevel !== undefined && savedLevel < level)) throw new Error('Сервер не вернул подсказку.');
      if (savedLevel !== undefined) state.step.hintLevel = savedLevel;
      shownHintLevel = level;
      assisted = true;
      persistDraft();
      controls.hint.textContent = data.hint;
      controls.hint.hidden = false;
      controls.hint.focus();
    } catch (error) {
      if (active() && [401, 403, 409].includes(error.status)) {
        stale(error.message, error.profileMismatch || error.status !== 409);
      }
      else if (active()) {
        controls.hintError.textContent = 'Не удалось получить подсказку. Попробуйте ещё раз.';
        controls.hintError.focus();
      }
    } finally {
      if (active()) {
        hintRequest = null;
        controls.hintStatus.textContent = '';
        updateControls();
      }
    }
  }

  async function send(action) {
    if (!current() || !controls || sending || paused || needsReload || streamBusy) return;
    if (!pending) {
      const base = { profileId, attemptContext: state.attemptContext, version: state.scene.version, action, requestId: crypto.randomUUID() };
      if (action === 'start') pending = { ...base, previousId: state.session?.id ?? null };
      else {
        const answer = controls.answer.value;
        if (!answer.trim() || answer.length > answerLimit) {
          showError('Введите ответ длиной до 240 знаков.');
          return;
        }
        pending = { ...base, sessionId: state.session.id, stepId: state.step.id, answer, assisted,
          attemptRevision: state.step.attemptRevision ?? 0 };
      }
    }
    const submitted = pending;
    const submittedIndex = state.session?.stepIndex;
    clearCommand();
    if (submitted.action === 'submit') persistDraft();
    sending = true;
    stopReply();
    showError('');
    updateControls();
    try {
      const response = await request(endpoint, { ...network(), method: 'POST',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(submitted) });
      if (!current()) return;
      const data = verify(response);
      const submittedAnswerConfirmed = assessment
        ? data.session?.stepIndex > submittedIndex
        : data.feedback?.stepId === submitted.stepId && ['accepted', 'retry', 'review'].includes(data.feedback?.outcome);
      if (data.scene.version !== submitted.version || (submitted.action === 'start'
        ? data.session?.id !== submitted.requestId
        : data.session?.id !== submitted.sessionId || !submittedAnswerConfirmed)) {
        throw new Error('Сервер не подтвердил действие.');
      }
      pending = null;
      if (submitted.action === 'submit') persistDraft();
      state = data;
      const next = data.session.status === 'completed' ? '#sensei-conversation-complete'
        : !assessment && ['retry', 'review'].includes(data.feedback?.outcome)
          ? '.sensei-cafe-feedback' : '#sensei-conversation-prompt';
      render(next);
    } catch (error) {
      if (!current()) return;
      if ([401, 403, 404, 409].includes(error.status)) {
        stale(error.message, error.profileMismatch || [401, 403].includes(error.status));
        if (error.status === 409 && !error.profileMismatch) void profileChanged();
      } else if (error.status === 400) {
        pending = null;
        if (submitted.action === 'submit') persistDraft();
        showError(error.message);
      } else {
        showError('Подтверждение потеряно. Можно повторить отправку.', 'retry');
      }
    } finally {
      sending = false;
      if (current()) updateControls();
    }
  }

  root.addEventListener('click', event => {
    const button = event.target.closest('[data-conversation-action]');
    const action = button?.dataset.conversationAction;
    if (action === 'reload') void load(true);
    else if (action === 'start') void send('start');
    else if (action === 'retry' && pending) void send(pending.action);
    else if (action === 'play') void playReply();
    else if (action === 'play-clarification' || action === 'play-clarification-slow') {
      void playReply({ button, reply: true, rate: action === 'play-clarification-slow' ? slowerRate() : preferences.rate });
    } else if (action === 'play-part' || action === 'play-clarification-part') {
      void playReply({ button, reply: action === 'play-clarification-part', partId: button.dataset.conversationPart });
    }
    else if (action === 'pause') setPaused(true, '#sensei-conversation-pause');
    else if (action === 'continue') setPaused(false, '#sensei-conversation-prompt');
    else if (action === 'text') setPaused(false, '#sensei-conversation-answer');
    else if (action === 'hint') void showHint(1);
    else if (action === 'next-hint') void showHint(2);
    else if (['execute-command', 'use-command-text', 'cancel-command'].includes(action)) chooseCommand(action);
  }, events);
  root.addEventListener('change', event => {
    if (!controls || pending || needsReload || streamBusy) return;
    const input = event.target;
    if (input === controls.language && languages().includes(input.value)) {
      clearCommand();
      voice?.discard();
      preferences.language = input.value;
      updateAnswerLanguage();
    } else if (input === controls.voice && voices().some(option => option.id === input.value)) {
      stopReply();
      preferences.voice = input.value;
      const line = state.step?.line ?? (state.session?.status === 'completed' ? state.scene.closing : null);
      if (line && controls.credit) controls.credit.textContent = lineAudio(line).label;
      if (controls.clarificationCredit) {
        controls.clarificationCredit.textContent = clarificationAudio(clarification(state.feedback))?.label ?? '';
      }
      if (controls.replyStatus) controls.replyStatus.textContent = '';
    } else if (input === controls.rate && playbackRates.includes(Number(input.value))) {
      stopReply();
      preferences.rate = Number(input.value);
      if (controls.replyStatus) controls.replyStatus.textContent = '';
    } else {
      return;
    }
    savePreferences();
  }, events);
  root.addEventListener('input', event => {
    if (event.target === controls?.answer) persistDraft();
  }, events);
  root.addEventListener('submit', event => {
    if (event.target !== controls?.form) return;
    event.preventDefault();
    if (!pending) void send('submit');
  }, events);
  void load();
  return () => {
    lifecycle.abort();
    closeMedia();
  };
}
