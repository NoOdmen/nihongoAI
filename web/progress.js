const section = document.createElement('section');
section.id = 'progress'; section.className = 'notice';
const title = document.createElement('h2'); title.textContent = 'Ваш прогресс';
const description = document.createElement('p'); description.textContent = 'Статистика хранится локально. Спорные ответы не входят в процент правильных.';
const refresh = document.createElement('button'); refresh.type = 'button'; refresh.textContent = 'Обновить статистику';
const status = document.createElement('p'); status.setAttribute('role','status');
const content = document.createElement('div');
section.append(title,description,refresh,status,content);
document.querySelector('#progress-mount').append(section);
function element(tag, text) { const result=document.createElement(tag); result.textContent=text; return result; }
function render(data) {
  content.replaceChildren();
  const attempts = data.attempts;
  content.append(element('h3','Ответы'), element('p', attempts.total ? `Всего попыток: ${attempts.total}. Верно: ${attempts.correct}; неверно: ${attempts.incorrect}; требуется проверка: ${attempts.disputed}${attempts.other ? `; другой результат: ${attempts.other}` : ''}.` : 'Пока нет ответов.'));
  content.append(element('p', attempts.accuracyPercent === null ? 'Процент правильных ответов пока не рассчитан.' : `Правильных среди проверенных: ${attempts.accuracyPercent}%.`));
  content.append(element('h3','Активность'),element('p',`Сегодня: ответов в уроках — ${data.today.attempts}, повторений карточек — ${data.today.reviews}. Всего повторений: ${data.reviews.total}.`));
  const days = document.createElement('ul');
  for (const day of data.activity) days.append(element('li', `${day.date}: ответов в уроках — ${day.attempts}, повторений — ${day.reviews}`));
  content.append(days);
  const history=data.reviewAnalytics;
  if(history){
    content.append(element('h3','История карточек за 30 дней'));
    if(history.status==='unavailable')content.append(element('p','Журнал карточек недоступен.'));
    else {
      content.append(element('p',`Период: ${history.startDate} — ${history.endDate}, местные календарные дни до текущего момента. Дней с оценкой карточки: ${history.activeDays}.`));
      const review=history.review;
      if(review.total)content.append(element('p',`Оценок на этапе повторения: ${review.total}. «Снова» — ${review.forgot}; «Трудно», «Хорошо» или «Легко» — ${review.remembered}; оценка неизвестна — ${review.unknownRating}.`));
      else content.append(element('p','Оценок на этапе повторения за этот период нет.'));
      content.append(element('p',`Оценок новых карточек: ${history.newCards}; на этапе обучения: ${history.learning}; переучивания: ${history.relearning}; этап неизвестен: ${history.unknownPhase}.`));
      if(history.excludedInvalidOrFuture)content.append(element('p',`Записей без корректного прошедшего времени: ${history.excludedInvalidOrFuture}; они исключены из периода.`));
      content.append(element('p','Это самооценки на момент ответа, а не измеренный процент сохранения материала. Время занятий не измерялось.'));
    }
  }
  content.append(element('h3','По заданиям и навыкам'));
  content.append(element('p','Это числа сохранённых попыток, а не оценка владения языком. Общий счётчик выше относится только к урокам.'));
  for (const group of data.breakdown || []) {
    content.append(element('h4',group.label));
    if(group.status==='unavailable'){content.append(element('p','Данные временно недоступны.'));continue;}
    if(!group.total){content.append(element('p','Попыток пока нет.'));continue;}
    const list=document.createElement('ul');
    for(const item of group.tasks)list.append(element('li',`${item.id}: попыток ${item.total}, верно ${item.correct}, неверно ${item.incorrect}, спорных ${item.disputed}${item.other ? `, не распознано ${item.other}` : ''}.`));
    content.append(list);
    if(group.skills.length){const skills=document.createElement('ul');for(const item of group.skills)skills.append(element('li',`Навык ${item.id}: попыток ${item.total}, верно ${item.correct}, неверно ${item.incorrect}, спорных ${item.disputed}.`));content.append(skills);}
  }
  if(data.skillMap) {
    content.append(element('h3','Наблюдения по темам уроков'));
    content.append(element('p','Это сохранённые результаты текущих версий, а не оценка владения или прогноз JLPT. Уроки и диагностика не записывают использование помощи. Задание переноса может быть связано с несколькими темами; его результат не доказывает каждую из них. Разные задания не обязательно означают разные контексты.'));
    content.append(element('p','Диагностика включает начальную проверку, наборы по темам Minna 7–9 и 11–12, письменные начальные конструкции, а также грамматические и письменные задания контрольного среза. Вопросы по тексту из контрольного среза не входят. Показаны результаты заданий, связанных с темой; они не подтверждают владение всей темой. Остальные диагностические наборы и отдельные занятия чтением, письмом и другие виды практики пока не включены.'));
    if(data.skillMap.transferStatus==='unavailable') content.append(element('p','Данные переноса недоступны.'));
    if(data.skillMap.diagnosticStatus==='unavailable') content.append(element('p','Данные диагностики недоступны.'));
    if(data.skillMap.skippedDiagnosticRecords) content.append(element('p',`Не удалось учесть записей диагностики: ${data.skillMap.skippedDiagnosticRecords}.`));
    const format = (label, row) => {
      if(!row.total) return `${label}: наблюдений нет.`;
      const last = row.lastAttempt ? new Date(row.lastAttempt).toLocaleString('ru-RU') : 'дата неизвестна';
      return `${label}: попыток ${row.total}, разных заданий ${row.distinctTasks}; верно без подсказки ${row.independentCorrect}, верно с подсказкой ${row.assistedCorrect}, верно при неизвестной помощи ${row.unknownAssistanceCorrect}, неверно ${row.incorrect}, спорных ${row.disputed}, других ${row.other}. Последняя попытка: ${last}.`;
    };
    const details=document.createElement('details'); details.append(element('summary','Открыть карту тем'));
    for(const item of data.skillMap.items) {
      const topic=document.createElement('section'); topic.append(element('h4',item.title));
      if(item.goal) topic.append(element('p',item.goal));
      topic.append(element('p',format('Урок',item.lesson)));
      topic.append(element('p',data.skillMap.transferStatus==='unavailable' ? 'Перенос: данные недоступны.' : format('Связанный перенос',item.transfer)));
      topic.append(element('p',data.skillMap.diagnosticStatus==='unavailable' ? 'Диагностика: данные недоступны.' : format('Диагностика',item.diagnostic)));
      details.append(topic);
    }
    content.append(details);
  }
  content.append(element('h3','Практика по главам'));
  const practice=data.chapterPractice;
  if(!practice || practice.status==='unavailable')content.append(element('p','Данные практики недоступны.'));
  else if(practice.status==='no_data')content.append(element('p','Попыток пока нет.'));
  else {
    content.append(element('p','Числа относятся к попыткам, а не к оценке освоения. Текущие и предыдущие или неизвестные версии заданий показаны отдельно.'));
    const list=document.createElement('ul');
    for(const chapter of practice.chapters)for(const [label,counts] of [['текущие версии',chapter.current],['предыдущие или неизвестные версии',chapter.previous]])if(counts.total)list.append(element('li',`${chapter.title}, ${label}: попыток ${counts.total}, верно без подсказки в этой попытке ${counts.independentCorrect}, верно после подсказки ${counts.assistedCorrect}, ошибок ${counts.incorrect}, спорных ${counts.disputed}${counts.other ? `, не распознано ${counts.other}` : ''}.`));
    content.append(list);
  }
  content.append(element('h3','Уроки'));
  const lessons=document.createElement('ul');
  for (const lesson of data.lessons) lessons.append(element('li',`${lesson.title}: ${lesson.completedExercises} из ${lesson.totalExercises} заданий${lesson.completed ? ' — завершён' : ''}`));
  content.append(lessons);
}
async function load() {
  refresh.disabled=true; status.textContent='Загрузка статистики…';
  try {const response=await fetch('/api/v1/progress'); if(!response.ok) throw new Error(); const data=await response.json(); render(data); status.textContent='';}
  catch {content.replaceChildren(); status.textContent='Не удалось загрузить статистику. Проверьте локальный сервер и повторите попытку.';}
  finally {refresh.disabled=false;}
}
refresh.addEventListener('click',load); load();

const journal=document.createElement('section');journal.append(element('h3','Последние ошибки и спорные ответы'));
const journalStatus=element('p','Загрузка журнала…');journalStatus.setAttribute('role','status');const journalList=document.createElement('div');journal.append(journalStatus,journalList);section.append(journal);
function journalLink(href,label) {
  if(typeof href!=='string' || !(href.startsWith('/course?') || href.startsWith('/reading?'))) return element('span',label);
  const link=element('a',label);link.href=href;return link;
}
async function loadJournal() {
  journalStatus.textContent='Загрузка журнала…';
  try {
    const response=await fetch('/api/v1/error-journal');if(!response.ok)throw new Error();const data=await response.json();journalList.replaceChildren();
    journalStatus.textContent=data.unavailable.length ? `Не удалось прочитать: ${data.unavailable.join(', ')}.` : data.scope;
    if(!data.entries.length){journalList.append(element('p','Последних ошибок или спорных ответов нет.'));return;}
    const list=document.createElement('ul');for(const entry of data.entries){
      const li=element('li',`${entry.verdict==='disputed'?'Нужна проверка':'Ошибка'}: ${entry.title} `);
      li.append(journalLink(entry.href,'Открыть исходное задание'));
      if(entry.related){li.append(document.createTextNode(' '),journalLink(entry.related.href,`Другой контекст: ${entry.related.label}`));}
      list.append(li);
    }journalList.append(list);
  } catch {journalList.replaceChildren();journalStatus.textContent='Не удалось загрузить журнал. Проверьте локальный сервер.';}
}
refresh.addEventListener('click',loadJournal);loadJournal();
