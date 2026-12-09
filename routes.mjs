// Canonical routes are an explicit allowlist, not filesystem-derived URLs.
export const ROUTES = [
  ['/','home','Главная','plan.js'], ['/course','course','Уроки','lesson.js'],
  ['/diagnostics','diagnostics','Диагностика','diagnostics.js'], ['/reviews','reviews','Повторение','review.js'],
  ['/library','library','Библиотека','app.js'], ['/grammar','grammar','Грамматика','grammar.js'],
  ['/dictionary','dictionary','Словарь','dictionary.js'], ['/kana','kana','Кана','kana.js'], ['/kanji','kanji','Кандзи','kanji.js'],
  ['/reading','reading','Чтение','reading.js'], ['/writing','writing','Письмо','writing.js'],
  ['/listening','listening','Аудирование','audio.js'], ['/pronunciation','pronunciation','Произношение','pronunciation.js'],
  ['/dialogue','dialogue','Диалог','dialogue.js'], ['/tutor','tutor','AI-помощник','tutor.js'],
  ['/progress','progress','Прогресс','progress.js'], ['/settings','settings','Настройки','settings.js'],
].map(([path,slug,title,script])=>Object.freeze({path,slug,title,script,output:slug==='home'?'index.html':`${slug}.html`}));
