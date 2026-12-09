const section = document.querySelector('#dictionary');
const form = section.querySelector('[data-dictionary-form]');
const query = section.querySelector('#dictionary-query');
const status = section.querySelector('[data-dictionary-status]');
const results = section.querySelector('[data-dictionary-results]');
const make = (tag,text) => {const node = document.createElement(tag); if (text !== undefined) node.textContent = text; return node;};
let favorites = new Set(), sequence = 0;
const suggestions = make('section');
const suggestionTitle = make('h3','Предложения по ответам');
const suggestionStatus = make('p','Загрузка предложений…'); suggestionStatus.setAttribute('role','status');
const suggestionList = make('div');
const refreshSuggestions = make('button','Обновить предложения'); refreshSuggestions.type = 'button';
suggestions.append(suggestionTitle,refreshSuggestions,suggestionStatus,suggestionList); form.before(suggestions);
async function loadSuggestions() {
  refreshSuggestions.disabled = true;
  try {
    const response = await fetch('/api/v1/suggestions'); if (!response.ok) throw new Error();
    const data = await response.json(); suggestionStatus.textContent = data.coverage; suggestionList.replaceChildren();
    if (!data.suggestions.length) suggestionList.append(make('p','Предложений пока нет.'));
    for (const item of data.suggestions) {
      const article = make('article');
      article.append(make('p',`${item.japanese}（${item.reading}）— ${item.meaning}`),make('p',item.reason));
      const button = make('button','Добавить в повторение'); button.type = 'button';
      button.addEventListener('click',async () => {
        button.disabled = true;
        try {
          const result = await fetch('/api/v1/dictionary/review-card',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({wordId:item.wordId})});
          if (!result.ok) throw new Error();
          suggestionStatus.textContent = (await result.json()).added ? 'Карточка добавлена в повторение.' : 'Карточка уже добавлена; расписание сохранено.';
        } catch {suggestionStatus.textContent = 'Не удалось добавить карточку.';}
        finally {button.disabled = false;}
      });
      article.append(button); suggestionList.append(article);
    }
  } catch {suggestionStatus.textContent = 'Не удалось загрузить предложения.';}
  finally {refreshSuggestions.disabled = false;}
}
refreshSuggestions.addEventListener('click',loadSuggestions);
loadSuggestions();

function render(data) {
  results.replaceChildren();
  for (const word of data.entries) {
    const article = make('article');
    article.append(make('h3',`${word.japanese}（${word.reading}）— ${word.meaning}`),make('p',word.partOfSpeech));
    const button = make('button',favorites.has(word.id) ? 'Убрать из избранного' : 'В избранное');
    button.type = 'button'; button.setAttribute('aria-pressed',String(favorites.has(word.id)));
    button.addEventListener('click',async () => {
      button.disabled = true;
      try {
        const response = await fetch('/api/v1/dictionary/favorite',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:word.id,favorite:!favorites.has(word.id)})});
        if (!response.ok) throw new Error(); favorites = new Set((await response.json()).ids);
        button.textContent = favorites.has(word.id) ? 'Убрать из избранного' : 'В избранное'; button.setAttribute('aria-pressed',String(favorites.has(word.id)));
        status.textContent = 'Избранное сохранено локально.';
      } catch {status.textContent = 'Не удалось сохранить избранное.';}
      finally {button.disabled = false;}
    });
    article.append(button);
    const add = make('button','Добавить в повторение'); add.type = 'button';
    add.addEventListener('click',async () => {
      add.disabled = true;
      try {
        const response = await fetch('/api/v1/dictionary/review-card',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({wordId:word.id})});
        if (!response.ok) throw new Error();
        const result = await response.json();
        status.textContent = result.added ? 'Карточка добавлена в очередь повторения.' : 'Эта карточка уже добавлена; её расписание сохранено.';
      } catch {status.textContent = 'Не удалось добавить карточку. Проверьте локальный сервер.';}
      finally {add.disabled = false;}
    });
    article.append(add);
    const examples = make('ul');
    for (const example of word.examples) {
      const item = make('li',`${example.japanese} (${example.reading}) — ${example.translation} `);
      const link = make('a','Открыть урок'); link.href = '#lesson';
      link.addEventListener('click',() => {
        const selector = document.querySelector('#lesson-select');
        if (selector && [...selector.options].some(option => option.value === example.lessonId)) {selector.value = example.lessonId; selector.dispatchEvent(new Event('change',{bubbles:true}));}
      });
      item.append(link); examples.append(item);
    }
    article.append(examples,make('p','Примеры взяты из авторских уроков. Источники уроков служат справкой; данные словаря требуют проверки.'));
    const refs = make('ul');
    const seen = new Set();
    for (const source of word.sources) {
      if (seen.has(source.locator)) continue; seen.add(source.locator);
      const item = make('li');
      if (source.kind === 'public' && source.locator.startsWith('https://')) {const link = make('a','Источник урока'); link.href = source.locator; link.rel = 'noopener noreferrer'; item.append(link);}
      else item.textContent = `Локальный источник урока: ${source.locator} (права не проверены)`;
      refs.append(item);
    }
    article.append(refs); results.append(article);
  }
  status.textContent = data.total ? `Найдено записей: ${data.total}.` : 'По этому запросу ничего не найдено.';
}
async function search() {
  const current = ++sequence; status.textContent = 'Ищем…';
  try {
    const [words, saved] = await Promise.all([fetch(`/api/v1/dictionary?q=${encodeURIComponent(query.value)}`),fetch('/api/v1/dictionary/favorites')]);
    if (!words.ok || !saved.ok) throw new Error();
    const [data, list] = await Promise.all([words.json(),saved.json()]);
    if (current === sequence) {favorites = new Set(list.ids); render(data);}
  } catch {if (current === sequence) {results.replaceChildren(); status.textContent = 'Не удалось загрузить словарь. Проверьте локальный сервер.';}}
}
form.addEventListener('submit',event => {event.preventDefault(); search();});
search();
