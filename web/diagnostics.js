const section = document.querySelector('#diagnostic');
const make = (tag, text) => {const node = document.createElement(tag); if (text !== undefined) node.textContent = text; return node;};
const status = section.querySelector('[data-diagnostic-status]');
const form = section.querySelector('form');
const history = section.querySelector('[data-diagnostic-history]');
let definition, retry;

function renderHistory(entries) {
  history.replaceChildren();
  if (!entries.length) {history.append(make('p','Проверок пока нет.')); return;}
  for (const result of entries) {
    const article = make('article');
    article.append(make('h4',`${new Date(result.createdAt).toLocaleString('ru-RU')} — ${result.correctCount} из ${result.totalCount}`));
    article.append(make('p',result.coverage));
    const list = make('ul');
    for (const item of result.results) list.append(make('li',`${item.skill}: ${item.correct ? 'верно' : 'ошибка'}. ${item.feedback}`));
    article.append(list);
    const weak = result.results.find(item => item.lessonId === result.recommendedLessonId);
    article.append(make('p',weak ? `Рекомендуем повторить: ${weak.skill}. Выберите соответствующий урок в разделе «Начальные уроки».` : 'Все ответы верны в пределах этой небольшой проверки.'));
    history.append(article);
  }
}
async function loadHistory() {
  const response = await fetch('/api/v1/diagnostic/history');
  if (!response.ok) throw new Error();
  renderHistory(await response.json());
}
async function start() {
  try {
    const response = await fetch('/api/v1/diagnostic'); if (!response.ok) throw new Error();
    definition = await response.json();
    section.querySelector('[data-diagnostic-coverage]').textContent = definition.coverage;
    form.replaceChildren();
    for (const item of definition.items) {
      const field = make('fieldset'); field.append(make('legend',item.prompt));
      item.options.forEach((value,index) => {
        const label = make('label'); const input = document.createElement('input');
        input.type = 'radio'; input.name = item.id; input.value = value; input.required = index === 0;
        label.append(input,document.createTextNode(` ${value}`)); field.append(label);
      });
      form.append(field);
    }
    const button = make('button','Проверить ответы'); button.type = 'submit'; form.append(button);
    await loadHistory(); status.textContent = '';
  } catch { status.textContent = 'Не удалось загрузить диагностику. Проверьте локальный сервер.'; }
}
form.addEventListener('submit',async event => {
  event.preventDefault();
  const values = new FormData(form);
  const answers = definition.items.map(item => ({itemId:item.id,answer:values.get(item.id)}));
  if (answers.some(item => typeof item.answer !== 'string')) return;
  const payload = JSON.stringify(answers);
  if (!retry || retry.payload !== payload) retry = {payload,clientId:crypto.randomUUID()};
  const button = form.querySelector('button'); button.disabled = true; status.textContent = 'Сохраняем результат…';
  try {
    const response = await fetch('/api/v1/diagnostic/submit',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({clientId:retry.clientId,answers})});
    if (!response.ok) throw new Error();
    retry = null;
    await loadHistory(); status.textContent = 'Результат сохранён. История и рекомендации ниже.';
    history.tabIndex = -1; history.focus();
  } catch { status.textContent = 'Результат не подтверждён. Повторите отправку, когда сервер будет доступен.'; }
  finally {button.disabled = false;}
});
start();
