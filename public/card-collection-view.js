import { cardDirections, cardLevels, cardTypes } from './card-format.js';

const origins = [
  { key: 'course', label: 'Из урока' },
  { key: 'anki', label: 'Из Anki' },
  { key: 'manual', label: 'Свои карточки' },
];

export function cardFilterControls(lessons, escape) {
  const select = (name, label, options) => `<label>${label}
    <select name="${name}">
      <option value="">Любой</option>
      ${options.map(({ key, label: title }) => `<option value="${escape(key)}">${escape(title)}</option>`).join('')}
    </select></label>`;
  return `<details class="card-filter-panel">
    <summary>Фильтры карточек</summary>
    <div class="card-filter-fields">
      ${select('cardType', 'Тип', cardTypes)}
      ${select('direction', 'Направление', cardDirections)}
      ${select('origin', 'Источник', origins)}
      ${select('level', 'Ориентир JLPT', cardLevels.map(level => ({ key: level, label: level })))}
      ${select('lessonId', 'Урок', lessons.map(({ id, title }) => ({ key: id, label: title })))}
      <label>Глава источника <input name="chapter" maxlength="200"></label>
    </div>
  </details>`;
}

export function collectionControls(active, escape) {
  if (!active.collections) return '';
  const selected = active.collections.find(item => item.id === active.collectionId);
  return `<form id="card-collection-form" class="card-collection-form">
    <label for="card-collection-select">Подборка</label>
    <select id="card-collection-select">
      <option value="">Новая подборка</option>
      ${active.collections.map(({ id, name }) => `<option value="${escape(id)}"${id === selected?.id ? ' selected' : ''}>
        ${escape(name)}</option>`).join('')}
    </select>
    <label for="card-collection-name">Название</label>
    <input id="card-collection-name" name="name" maxlength="80" required value="${escape(selected?.name ?? '')}">
    <div class="actions">
      <button type="submit" class="button outline">Сохранить подборку</button>
      ${selected ? `<a class="button outline" href="#/review?cards=100&collection=${encodeURIComponent(selected.id)}">Повторить подборку</a>
        <button type="button" class="button outline" data-action="card-collection-remove">Удалить подборку</button>` : ''}
    </div>
  </form>`;
}

export function readCardFilter(form) {
  return Object.fromEntries([...new FormData(form)].map(([key, value]) => [key, value.trim()]).filter(([, value]) => value));
}

export function applyCardFilter(form, filter) {
  for (const control of form.elements) {
    if (control.name) control.value = filter[control.name] ?? '';
  }
  if (Object.keys(filter).some(key => key !== 'q')) form.querySelector('details').open = true;
}
