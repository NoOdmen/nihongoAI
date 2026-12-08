const $ = s => document.querySelector(s);
let files = [];
try {document.documentElement.dataset.theme = localStorage.getItem('theme') || 'dark';} catch {}
$('#theme').onclick = () => {
  const theme = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
  document.documentElement.dataset.theme = theme;
  try {localStorage.setItem('theme',theme);} catch {}
};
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
