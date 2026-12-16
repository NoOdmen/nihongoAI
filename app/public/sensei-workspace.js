const endpoint = 'sensei-workspace';
const roleLabels = {
  lesson: 'Уроки', conversation: 'Разговор', assessment: 'Проверка без подсказок',
  listening: 'Аудирование', pronunciation: 'Произношение', review: 'Повторение',
};
const sceneLabels = { any: 'Любая', cafe: 'Кафе', meeting: 'Встреча' };
const pathLabels = { beginner: 'Для начинающих', returning: 'Для тех, кто уже изучал японский' };
const previousLevels = ['unknown', 'N5', 'N4', 'N3', 'N2', 'N1'];
const allowedActions = {
  lesson: { foundations: '#/foundations', 'current-lesson': null, today: '#/today' },
  conversation: { standard: '#/lesson/cafe-order?conversation=1', free: '#/lesson/cafe-order?conversation=free',
    meeting: '#/lesson/meeting-plans?conversation=meeting' },
  assessment: { 'check-cafe': '#/lesson/cafe-order?conversation=check-cafe',
    'check-meeting': '#/lesson/meeting-plans?conversation=check-meeting' },
  listening: { 'listening-check': '#/recovery/listening', 'cafe-listening': '#/lesson/cafe-order?dialogue=1',
    colloquial: '#/lesson/cafe-order?dialogue=1&listen=colloquial',
    noise: '#/lesson/cafe-order?dialogue=1&listen=noise',
    dictation: '#/lesson/cafe-order?dialogue=1&listen=dictation',
    comprehension: '#/lesson/cafe-order?dialogue=1&listen=comprehension',
    retell: '#/lesson/cafe-order?dialogue=1&listen=retell' },
  pronunciation: { phonetics: '#/phonetics' },
  review: { 'repair-errors': '#/sensei/review', repeat: '#/review' },
};
const fields = ['focus', 'scene'];
const text = value => typeof value === 'string' && Boolean(value.trim());
const count = value => Number.isSafeInteger(value) && value >= 0;

function validPreferences(preferences) {
  return preferences && Object.hasOwn(roleLabels, preferences.focus) && Object.hasOwn(sceneLabels, preferences.scene) &&
    count(preferences.revision);
}

function readWorkspace(data, profileId, lessonLinks) {
  if (text(data?.profileId) && data.profileId !== profileId) throw Object.assign(new Error(), { status: 409 });
  const { attemptContext, preferences, profile, roles, recommendation } = data ?? {};
  if (data?.profileId !== profileId || !text(attemptContext) || !validPreferences(preferences) || !profile ||
      !(profile.learningPath === null || Object.hasOwn(pathLabels, profile.learningPath)) ||
      !(profile.previousLevel === null || previousLevels.includes(profile.previousLevel)) ||
      ![profile.minutes, profile.completedLessons, profile.totalLessons, profile.pendingErrors].every(count) ||
      !Array.isArray(roles)) throw new Error('Сервер вернул неполные данные Sensei.');

  const availableRoles = Object.keys(roleLabels).map(id => {
    const role = roles.find(entry => entry?.id === id);
    const allowed = allowedActions[id];
    const actions = (Array.isArray(role?.actions) ? role.actions : []).filter(action => {
      if (!action || !Object.hasOwn(allowed, action.id) || !text(action.label) ||
          !['ready', 'active', 'completed'].includes(action.status)) return false;
      const href = allowed[action.id];
      return href ? href === action.href : lessonLinks.has(action.href);
    });
    return { id, actions };
  });
  const recommended = availableRoles.find(role => role.id === recommendation?.roleId)?.actions
    .find(action => action.id === recommendation.actionId);
  return { attemptContext, preferences, profile, roles: availableRoles,
    recommendation: recommended && text(recommendation.reason) ? { ...recommendation, action: recommended } : null };
}

export function mountSenseiWorkspace(root, { profileId, request, escape, lessons, profileChanged }) {
  const lifetime = new AbortController();
  const lessonLinks = new Set(lessons.map(lesson => '#/lesson/' + encodeURIComponent(lesson.id)));
  const current = () => !lifetime.signal.aborted && root.isConnected;
  const network = () => ({ cache: 'no-store', signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(10000)]) });
  let view;
  let saved;
  let draft;
  let busy = false;
  let conflict = false;
  let changedProfile = false;
  let notice = '';
  let error = '';

  function renderProfile(profile) {
    const { learningPath, previousLevel, minutes, completedLessons, totalLessons, pendingErrors } = profile;
    return `<section class="sensei-workspace-panel" aria-labelledby="sensei-profile-title">
      <h2 id="sensei-profile-title">Учебный профиль</h2>
      <dl class="sensei-workspace-profile">
        <div><dt>Маршрут</dt><dd>${learningPath ? pathLabels[learningPath] : 'Ещё не выбран'}</dd></div>
        ${previousLevel ? `<div><dt>Прошлый уровень (самооценка)</dt><dd>${previousLevel === 'unknown' ? 'Не указан' : previousLevel}</dd></div>` : ''}
        <div><dt>Уроки</dt><dd>${completedLessons} из ${totalLessons}</dd></div>
        <div><dt>План на день</dt><dd>${minutes} мин</dd></div>
        <div><dt>Задания с ошибками в очереди</dt><dd>${pendingErrors}</dd></div>
      </dl>
    </section>`;
  }

  function renderAction(action, style) {
    return `<a class="button ${style}" href="${escape(action.href)}" data-sensei-action="${escape(action.id)}"
      data-sensei-status="${escape(action.status)}">${escape(action.label)}</a>`;
  }

  function renderActivities() {
    const rec = conflict ? null : view.recommendation;
    const recommendedOnly = rec && view.roles.find(role => role.id === rec.roleId)?.actions.length === 1;
    const recommendation = rec ? `<section class="sensei-workspace-panel sensei-workspace-recommendation"
      data-sensei-recommendation${recommendedOnly ? ` data-sensei-role="${escape(rec.roleId)}"` : ''} aria-labelledby="sensei-next-title">
        <h2 id="sensei-next-title">С чего начать</h2>
        <p>${escape(rec.reason)}</p>
        <div class="actions">${renderAction(rec.action, 'primary')}</div>
      </section>` : '';
    const roles = view.roles.map(role => {
      const alternatives = role.actions.filter(action => action !== rec?.action);
      if (!alternatives.length) return '';
      return `<section class="sensei-workspace-panel" data-sensei-role="${role.id}" aria-labelledby="sensei-role-${role.id}">
        <h2 id="sensei-role-${role.id}">${roleLabels[role.id]}</h2>
        <div class="actions">${alternatives.map(action => renderAction(action, 'outline')).join('')}</div>
      </section>`;
    }).join('');
    return { recommendation, roles };
  }

  function renderForm() {
    const select = (name, label, options) => `<div><label for="sensei-${name}">${label}</label>
      <select id="sensei-${name}" name="${name}">${Object.entries(options).map(([id, title]) =>
        `<option value="${id}"${draft[name] === id ? ' selected' : ''}>${title}</option>`).join('')}</select>
    </div>`;
    return `<form class="sensei-workspace-panel" data-sensei-preferences aria-labelledby="sensei-preferences-title">
      <h2 id="sensei-preferences-title">Настройки Sensei</h2>
      <div class="sensei-workspace-fields">
        ${select('focus', 'С чего начинать', roleLabels)}
        ${select('scene', 'Тема общения', sceneLabels)}
      </div>
      <div class="actions"><button type="submit" class="button primary">${conflict ? 'Сохранить мой выбор' : 'Сохранить настройки'}</button></div>
      <p class="form-error" role="alert" tabindex="-1" data-sensei-error>${escape(error)}</p>
      <p class="meta" role="status" tabindex="-1" data-sensei-notice>${escape(notice)}</p>
    </form>`;
  }

  function updateForm() {
    const form = root.querySelector('[data-sensei-preferences]');
    if (!form) return;
    for (const field of fields) form.elements.namedItem(field).disabled = busy;
    form.querySelector('button').disabled = busy || (!conflict && fields.every(field => saved[field] === draft[field]));
  }

  function render(focus) {
    if (!view || changedProfile) {
      root.innerHTML = `${error ? `<p class="form-error" role="alert" tabindex="-1" data-sensei-error>${escape(error)}</p>` : ''}
        ${busy ? '<p role="status">Загружаем учебный профиль…</p>' :
          `<button type="button" class="button outline" data-sensei-reload>${changedProfile ? 'Открыть текущий профиль' : 'Повторить загрузку'}</button>`}`;
    } else {
      const { recommendation, roles } = renderActivities();
      root.innerHTML = `<div class="actions"><a class="button primary" href="#/sensei/session">Собрать занятие</a></div>
        ${recommendation}<div class="sensei-workspace-grid">${renderProfile(view.profile)}${renderForm()}</div>
        <div class="sensei-workspace-grid">${roles}</div>`;
      updateForm();
    }
    if (focus) root.querySelector(focus)?.focus();
  }

  function showProfileError(failure) {
    changedProfile = true;
    error = failure.code === 'stale_session' ? 'Сессия Sensei обновилась. Откройте настройки ещё раз.' :
      'Профиль изменился. Настройки на этой странице не сохранены.';
  }

  async function load() {
    if (!current() || busy) return;
    if (!profileId) {
      error = 'Подключитесь к локальному серверу, чтобы открыть Sensei.';
      render('[data-sensei-error]');
      return;
    }
    busy = true;
    error = '';
    render();
    try {
      const value = await request(endpoint, network());
      if (!current()) return;
      view = readWorkspace(value, profileId, lessonLinks);
      saved = view.preferences;
      draft = { ...saved };
      conflict = false;
    } catch (failure) {
      if (!current()) return;
      if ([401, 403, 409].includes(failure.status)) showProfileError(failure);
      else error = 'Не удалось загрузить учебный профиль. Попробуйте ещё раз.';
    } finally {
      busy = false;
      if (current()) render(error ? '[data-sensei-error]' : undefined);
    }
  }

  async function save() {
    if (!current() || !view || busy || changedProfile || (!conflict && fields.every(field => saved[field] === draft[field]))) return;
    const { focus, scene } = draft;
    const submitted = { profileId, attemptContext: view.attemptContext, focus, scene, revision: saved.revision };
    busy = true;
    error = '';
    notice = 'Сохраняем настройки…';
    const noticeNode = root.querySelector('[data-sensei-notice]');
    noticeNode.textContent = notice;
    noticeNode.focus();
    root.querySelector('[data-sensei-error]').textContent = '';
    updateForm();
    try {
      const value = await request(endpoint, { ...network(), method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(submitted) });
      if (!current()) return;
      view = readWorkspace(value, profileId, lessonLinks);
      saved = view.preferences;
      draft = { ...saved };
      conflict = false;
      notice = 'Настройки сохранены.';
    } catch (failure) {
      if (!current()) return;
      notice = '';
      if (failure.status === 409 && validPreferences(failure.preferences)) {
        for (const field of fields) {
          if (submitted[field] === saved[field]) draft[field] = failure.preferences[field];
        }
        saved = failure.preferences;
        conflict = true;
        error = 'Настройки изменились в другой вкладке. Ваши правки сохранены в форме. Проверьте выбор и подтвердите сохранение.';
      } else if ([401, 403, 409].includes(failure.status)) showProfileError(failure);
      else error = 'Не удалось сохранить настройки. Можно повторить с тем же выбором.';
    } finally {
      busy = false;
      if (current()) render(error ? '[data-sensei-error]' : '[data-sensei-notice]');
    }
  }

  async function reload() {
    if (!changedProfile && profileId) return load();
    if (busy) return;
    busy = true;
    render();
    let activeProfile;
    try {
      activeProfile = await profileChanged();
    } catch {
      // The retry control remains available if the profile could not be loaded.
    }
    busy = false;
    if (!current()) return;
    if (profileId && activeProfile === profileId) {
      changedProfile = false;
      return load();
    }
    error = 'Не удалось открыть текущий профиль. Попробуйте ещё раз.';
    render('[data-sensei-error]');
  }

  const events = { signal: lifetime.signal };
  root.addEventListener('change', event => {
    const { name, value } = event.target;
    if (!draft || busy || !event.target.closest('[data-sensei-preferences]')) return;
    if (name === 'focus' && Object.hasOwn(roleLabels, value) || name === 'scene' && Object.hasOwn(sceneLabels, value)) {
      draft[name] = value;
      updateForm();
    }
  }, events);
  root.addEventListener('submit', event => {
    if (!event.target.matches('[data-sensei-preferences]')) return;
    event.preventDefault();
    void save();
  }, events);
  root.addEventListener('click', event => {
    if (event.target.closest('[data-sensei-reload]')) void reload();
  }, events);
  void load();
  return () => lifetime.abort();
}
