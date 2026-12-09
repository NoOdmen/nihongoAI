const $ = s => document.querySelector(s);
let files = [];
function render() {
  const query = $('#search').value.trim().toLocaleLowerCase('ru');
  const found = files.filter(f=>f.path.toLocaleLowerCase('ru').includes(query));
  $('#sources').replaceChildren();
  for (const f of found) {
    const row = document.createElement('article'); row.className='source';
    const badge = document.createElement('span'); badge.className='badge';badge.textContent=f.extension.slice(1).toUpperCase();
    const info = document.createElement('div');
    const name = document.createElement('h3');name.textContent=f.path;
    const detail = document.createElement('p');detail.textContent=`${(f.bytes / 1024 / 1024).toFixed(1)} МБ · ${f.archive ? f.archive.entries+' записей в архиве' : 'Файл'} · Права требуют проверки`;
    info.append(name,detail);
    const state = document.createElement('span');state.className='state';state.textContent=f.status==='quarantine' ? 'Карантин' : f.status==='excluded_pdf' ? 'Исключён из импорта' : 'В реестре';
    row.append(badge,info,state);$('#sources').append(row);
  }
  $('#status').textContent=files.length ? `Показано ${found.length} из ${files.length} файлов` : 'Реестр пока пуст. Запустите npm run inventory в папке проекта.';
}
async function load() {
  $('#refresh').disabled=true;
  try {
    const response=await fetch('/api/v1/sources'); if(!response.ok) throw new Error();
    const data=await response.json();files=data.files;
    $('#count').textContent=data.count;$('#size').textContent=(data.bytes/1024/1024/1024).toFixed(2)+' ГБ';render();
  } catch {$('#status').textContent='Сервер недоступен или реестр повреждён. Проверьте локальный запуск и нажмите «Обновить».';}
  finally {$('#refresh').disabled=false;}
}
$('#search').addEventListener('input',render);$('#refresh').onclick=load;load();

// Catalog data is rendered exclusively as text; imported content is untrusted.
let catalog = null, offset = 0, total = 0, requestId = 0;
const limit = 20;
const language = value => ({und: 'язык не размечен', en: 'английский', ru: 'русский', ja: 'японский'}[value] || value || 'язык не размечен');
function textElement(tag, value, className) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.textContent = String(value ?? '—');
  return element;
}
function showSource() {
  const source = catalog.sources.find(item => item.source_id === $('#catalog-source').value);
  const details = $('#catalog-source-details'); details.replaceChildren();
  if (!source) return;
  details.append(textElement('p', `Версия: ${source.version} · Хеш: ${source.hash}`),
    textElement('p', `Записей: ${source.records} · В карантине: ${source.quarantined}`));
}
function addPayload(container, value, key = '') {
  if (value === null || value === undefined) return;
  if (typeof value === 'object') {
    for (const [name, child] of Object.entries(value)) addPayload(container, child, key ? `${key} / ${name}` : name);
  } else {
    const entry = document.createElement('div'); entry.className = 'payload-field';
    if (key) entry.append(textElement('dt', key));
    entry.append(textElement('dd', value)); container.append(entry);
  }
}
function renderRecords(records) {
  const list = $('#records'); list.replaceChildren();
  for (const record of records) {
    const article = document.createElement('article'); article.className = 'catalog-record';
    const payload = document.createElement('dl'); payload.className = 'payload';
    addPayload(payload, record.payload);
    article.append(payload);
    const details = document.createElement('details');
    details.append(textElement('summary', 'Сведения о записи'));
    const meta = document.createElement('dl'); meta.className = 'record-meta';
    for (const [label, value] of [['Источник', record.source], ['Идентификатор источника', record.source_id], ['Версия', record.adapter_version], ['Хеш источника', record.source_hash], ['Локатор', record.locator], ['Качество', record.quality], ['Права', record.license], ['Язык перевода', language(record.translation_language)]]) {
      const row = document.createElement('div');
      row.append(textElement('dt', label), textElement('dd', typeof value === 'object' && value !== null ? JSON.stringify(value) : value)); meta.append(row);
    }
    details.append(meta); article.append(details); list.append(article);
  }
}
async function loadRecords() {
  const id = ++requestId;
  $('#records').replaceChildren(); $('#records-status').textContent = 'Загрузка записей…';
  $('#previous').disabled = true; $('#next').disabled = true; $('#page-info').textContent = '';
  const params = new URLSearchParams({source_id: $('#catalog-source').value, q: $('#catalog-query').value.trim(), offset: String(offset), limit: String(limit)});
  try {
    const response = await fetch(`/api/v1/catalog/records?${params}`);
    if (!response.ok) throw new Error();
    const data = await response.json(); if (id !== requestId) return;
    total = data.total; renderRecords(data.records);
    $('#records-status').textContent = total ? `Найдено записей: ${total}` : 'Совпадений нет. Измените запрос или выберите другой источник.';
    $('#page-info').textContent = total ? `${offset + 1}–${offset + data.records.length} из ${total}` : '';
    $('#previous').disabled = offset === 0; $('#next').disabled = offset + limit >= total;
  } catch {
    if (id !== requestId) return;
    $('#records-status').textContent = 'Не удалось прочитать записи. Проверьте локальный сервер и обновите каталог.';
  }
}
async function loadCatalog() {
  ++requestId; $('#catalog-refresh').disabled = true; $('#catalog-content').hidden = true;
  $('#catalog-status').textContent = 'Загрузка каталога…';
  try {
    const response = await fetch('/api/v1/catalog'); if (!response.ok) throw new Error();
    const data = await response.json();
    if (data === null) { $('#catalog-status').textContent = 'Импорт ещё не выполнен. После завершения импорта здесь появится каталог.'; return; }
    if (!Array.isArray(data.sources)) throw new Error();
    catalog = data;
    if (!catalog.sources.length) { $('#catalog-status').textContent = 'Каталог пуст: в завершённом импорте нет источников.'; return; }
    const select = $('#catalog-source'); const previous = select.value; select.replaceChildren();
    for (const source of catalog.sources) {
      const option = textElement('option', `${source.source} (${source.records})`); option.value = source.source_id; select.append(option);
    }
    if (catalog.sources.some(source => source.source_id === previous)) select.value = previous;
    $('#catalog-status').textContent = `Источников: ${catalog.count} · Записей: ${catalog.records}`;
    $('#catalog-content').hidden = false; offset = 0; showSource(); await loadRecords();
  } catch { $('#catalog-status').textContent = 'Не удалось прочитать каталог. Проверьте локальный сервер и нажмите «Обновить каталог».'; }
  finally { $('#catalog-refresh').disabled = false; }
}
$('#catalog-source').addEventListener('change', () => { offset = 0; showSource(); loadRecords(); });
$('#catalog-form').addEventListener('submit', event => { event.preventDefault(); offset = 0; loadRecords(); });
$('#previous').addEventListener('click', () => { offset = Math.max(0, offset - limit); loadRecords(); });
$('#next').addEventListener('click', () => { offset += limit; loadRecords(); });
$('#catalog-refresh').addEventListener('click', loadCatalog);
loadCatalog();

const coverageSection = document.createElement('section');
coverageSection.className = 'catalog';
const coverageTitle = textElement('h2','Грамматика Hanabira: состав источника');
const coverageStatus = textElement('p','Загрузка локального отчёта…'); coverageStatus.setAttribute('role','status');
const coverageDetails = document.createElement('div');
coverageSection.append(coverageTitle,coverageStatus,coverageDetails);
document.querySelector('#catalog').after(coverageSection);
async function loadHanabiraCoverage() {
  try {
    const response = await fetch('/api/v1/hanabira-coverage'); if (!response.ok) throw new Error();
    const data = await response.json(); coverageDetails.replaceChildren();
    if (!data) {coverageStatus.textContent='Отчёт ещё не создан. Запустите python -m content_engine.hanabira_metadata в папке проекта.'; return;}
    coverageStatus.textContent = 'Метки уровней приведены по источнику и не подтверждают полноту JLPT. Английские данные и качество требуют проверки.';
    const list = document.createElement('ul');
    for (const item of data.levels) {
      const description = item.status === 'matched' ? `${item.total} записей, структурно принято ${item.valid}, карантин ${item.quarantined}` : item.status === 'missing' ? 'файл отсутствует' : item.status === 'changed_or_invalid' ? 'файл изменён или некорректен' : 'источник или лицензия недоступны для проверки';
      list.append(textElement('li',`${item.source_level_label}: ${description}`));
    }
    const rights = textElement('p',data.license_status === 'matched' ? 'Лицензия источника: CC BY 4.0; атрибуция hanabira.org. Счётчики относятся к исходным данным, а не к готовым урокам.' : 'Лицензия локальной копии не подтверждена; содержимое не учитывается как проверенное.');
    const source = textElement('a','Репозиторий Hanabira'); source.href='https://github.com/tristcoil/hanabira.org-japanese-content'; source.rel='noopener noreferrer';
    const license = textElement('a','Условия CC BY 4.0'); license.href='https://creativecommons.org/licenses/by/4.0/'; license.rel='noopener noreferrer';
    const links = document.createElement('p'); links.append(source,document.createTextNode(' · '),license);
    coverageDetails.append(list,rights,links);
  } catch {coverageStatus.textContent='Не удалось прочитать отчёт Hanabira. Проверьте локальный сервер.';}
}
loadHanabiraCoverage();
