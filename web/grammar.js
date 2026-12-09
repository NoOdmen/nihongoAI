const section = document.querySelector('#grammar');
const form = section.querySelector('[data-grammar-form]');
const input = section.querySelector('#grammar-query');
const status = section.querySelector('[data-grammar-status]');
const results = section.querySelector('[data-grammar-results]');
const make = (tag,text) => {const node = document.createElement(tag); if (text !== undefined) node.textContent = text; return node;};
let sequence = 0;

function lessonLink(id,title) {
  const link = make('a',title); link.href = '#lesson';
  link.addEventListener('click',() => {
    const selector = document.querySelector('#lesson-select');
    if (selector && [...selector.options].some(option => option.value === id)) {
      selector.value = id; selector.dispatchEvent(new Event('change',{bubbles:true}));
    }
  });
  return link;
}
function render(data) {
  results.replaceChildren();
  for (const entry of data.entries) {
    const article = make('article');
    article.append(make('h3',`${entry.construction} — ${entry.meaning}`),make('p',entry.usage),make('p',`Ограничения: ${entry.limitations}`));
    const examples = make('ul');
    for (const item of entry.examples) examples.append(make('li',`${item.japanese} (${item.reading}) — ${item.translation}`));
    article.append(examples,lessonLink(entry.lessonId,`Открыть урок: ${entry.title}`));
    const comparisons = make('ul');
    for (const comparison of entry.comparisons) {
      const item = make('li',`${comparison.explanation} `); item.append(lessonLink(comparison.lessonId,comparison.title)); comparisons.append(item);
    }
    article.append(make('h4','Сравнение'),comparisons);
    const refs = make('ul');
    for (const source of entry.sources) {
      const item = make('li');
      if (source.kind === 'public' && source.locator.startsWith('https://')) {
        const link = make('a','Источник правила'); link.href = source.locator; link.rel = 'noopener noreferrer'; item.append(link);
      } else item.textContent = `Локальный источник: ${source.locator} (права не проверены)`;
      refs.append(item);
    }
    article.append(make('h4','Источники'),refs); results.append(article);
  }
  status.textContent = data.total ? `Найдено конструкций: ${data.total}.` : 'По этому запросу ничего не найдено.';
}
async function search() {
  const current = ++sequence; status.textContent = 'Ищем…';
  try {
    const response = await fetch(`/api/v1/grammar?q=${encodeURIComponent(input.value)}`);
    if (!response.ok) throw new Error();
    const data = await response.json(); if (current === sequence) render(data);
  } catch { if (current === sequence) {results.replaceChildren(); status.textContent = 'Не удалось загрузить справочник. Проверьте локальный сервер.';} }
}
form.addEventListener('submit',event => {event.preventDefault(); search();});
search();
