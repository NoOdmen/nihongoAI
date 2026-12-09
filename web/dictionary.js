const section = document.querySelector('#dictionary');
const form = section.querySelector('[data-dictionary-form]');
const query = section.querySelector('#dictionary-query');
const status = section.querySelector('[data-dictionary-status]');
const results = section.querySelector('[data-dictionary-results]');
const make = (tag,text) => {const node = document.createElement(tag); if (text !== undefined) node.textContent = text; return node;};
const partLabel=make('label','Часть речи');partLabel.htmlFor='dictionary-part';
const partSelect=make('select');partSelect.id=partLabel.htmlFor;
for(const [value,title] of [['','Все части речи'],['существительное','Существительное'],['глагол','Глагол'],['местоимение','Местоимение'],['い-прилагательное','い-прилагательное'],['な-прилагательное','な-прилагательное'],['наречие','Наречие'],['счётное слово','Счётное слово']]) {const option=make('option',title);option.value=value;partSelect.append(option);}
form.querySelector('button[type="submit"]').before(partLabel,partSelect);
const directionLabel=make('label','Направление добавляемой карточки');directionLabel.htmlFor='dictionary-direction';
const direction=make('select');direction.id=directionLabel.htmlFor;
for(const [value,title] of [['jp-ru','Японский → русский'],['ru-jp','Русский → японский']]) {const option=make('option',title);option.value=value;direction.append(option);}
form.after(directionLabel,direction);
const initialParams=new URLSearchParams(location.search);
query.value=initialParams.get('q') ?? '';
if ([...partSelect.options].some(option=>option.value===initialParams.get('partOfSpeech'))) partSelect.value=initialParams.get('partOfSpeech');
let lessonFilter=initialParams.get('lesson') ?? '';
const lessonFilterStatus=make('p');lessonFilterStatus.setAttribute('role','status');
const clearLesson=make('button','Снять фильтр урока');clearLesson.type='button';clearLesson.hidden=!lessonFilter;
form.before(lessonFilterStatus,clearLesson);
function syncUrl() {
  const url=new URL(location.href);
  for (const [key,value] of [['lesson',lessonFilter],['q',query.value],['partOfSpeech',partSelect.value]]) {if(value)url.searchParams.set(key,value);else url.searchParams.delete(key);}
  history.replaceState(null,'',url.pathname+url.search+url.hash);
}
clearLesson.addEventListener('click',()=>{lessonFilter='';clearLesson.hidden=true;lessonFilterStatus.textContent='';syncUrl();search();});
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
          const result = await fetch('/api/v1/dictionary/review-card',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({wordId:item.wordId,direction:direction.value})});
          if (!result.ok) throw new Error();
          const data=await result.json();suggestionStatus.textContent = data.added ? 'Карточка добавлена в повторение.' : 'Карточка уже добавлена; расписание сохранено.';
          const link=make('a','Открыть выбранную карточку');link.href=`/reviews?card=${encodeURIComponent(data.card.id)}`;article.querySelector('[data-card-links]')?.remove();const links=make('span');links.dataset.cardLinks='';const offline=make('a','Открыть автономную копию');offline.href=link.href+'&offline=1';links.append(link,document.createTextNode(' · '),offline);article.append(links);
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
    if(word.match?.type==='inflection') article.append(make('p',`Найдено по словоформе: ${word.match.form}. Запись словаря приведена выше.`));
    else if(query.value.trim()) article.append(make('p','Найдено по записи, чтению или переводу.'));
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
        const response = await fetch('/api/v1/dictionary/review-card',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({wordId:word.id,direction:direction.value})});
        if (!response.ok) throw new Error();
        const result = await response.json();
        status.textContent = result.added ? 'Карточка добавлена в очередь повторения.' : 'Эта карточка уже добавлена; её расписание сохранено.';
        const link=make('a','Открыть выбранную карточку');link.href=`/reviews?card=${encodeURIComponent(result.card.id)}`;article.querySelector('[data-card-links]')?.remove();const links=make('span');links.dataset.cardLinks='';const offline=make('a','Открыть автономную копию');offline.href=link.href+'&offline=1';links.append(link,document.createTextNode(' · '),offline);article.append(links);
      } catch {status.textContent = 'Не удалось добавить карточку. Проверьте локальный сервер.';}
      finally {add.disabled = false;}
    });
    article.append(add);
    const examples = make('ul');
    const groups=new Map();
    for (const example of word.examples) {
      const key=JSON.stringify([example.japanese,example.reading,example.translation]);
      if(!groups.has(key))groups.set(key,{example,lessonIds:new Set()});groups.get(key).lessonIds.add(example.lessonId);
    }
    for (const {example,lessonIds} of groups.values()) {
      const item = make('li',`${example.japanese} (${example.reading}) — ${example.translation} `);
      for (const id of lessonIds) {const link=make('a','Открыть урок');link.href=`/course?lesson=${encodeURIComponent(id)}`;item.append(link,document.createTextNode(' '));}
      examples.append(item);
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
    const params=new URLSearchParams({q:query.value,partOfSpeech:partSelect.value,lesson:lessonFilter});
    const [words, saved] = await Promise.all([fetch(`/api/v1/dictionary?${params}`),fetch('/api/v1/dictionary/favorites')]);
    if (!words.ok || !saved.ok) throw new Error();
    const [data, list] = await Promise.all([words.json(),saved.json()]);
    if (current === sequence) {favorites = new Set(list.ids);lessonFilterStatus.textContent=lessonFilter?`Слова, связанные с уроком «${data.lessonTitle}».`:'';clearLesson.hidden=!lessonFilter;render(data);}
  } catch {if (current === sequence) {results.replaceChildren(); status.textContent = lessonFilter?'Не удалось открыть выбранный урок в словаре. Сбросьте фильтр или проверьте сервер.':'Не удалось загрузить словарь. Проверьте локальный сервер.';clearLesson.hidden=!lessonFilter;}}
}
form.addEventListener('submit',event => {event.preventDefault();syncUrl();search();});
search();
