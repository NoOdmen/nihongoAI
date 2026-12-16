export const cardTypes = [
  { key: 'text', label: 'Текстовая' },
  { key: 'kanji-reading', label: 'Кандзи → чтение' },
  { key: 'kanji-meaning', label: 'Кандзи → значение' },
  { key: 'kanji-writing', label: 'Значение → написание' },
  { key: 'cloze', label: 'Пропуск в предложении' },
  { key: 'grammar', label: 'Грамматика' },
  { key: 'sentence-translation', label: 'Перевод предложения' },
  { key: 'error', label: 'Разбор ошибки' },
  { key: 'similar-words', label: 'Похожие слова' },
  { key: 'naturalness', label: 'Естественность выражения' },
];

export const cardDirections = [
  { key: 'custom', label: 'Без заданного направления' },
  { key: 'ja-ru', label: 'Японский → русский' },
  { key: 'ru-ja', label: 'Русский → японский' },
];

export const cardLevels = ['N5', 'N4', 'N3', 'N2', 'N1'];

export const cardDetailFields = [
  { key: 'reading', label: 'Чтение', maxLength: 300 },
  { key: 'example', label: 'Примеры', maxLength: 1200 },
  { key: 'pitchAccent', label: 'Тональный акцент', maxLength: 300 },
  { key: 'level', label: 'Ориентир JLPT', maxLength: 2 },
  { key: 'partOfSpeech', label: 'Часть речи', maxLength: 300 },
  { key: 'forms', label: 'Формы', maxLength: 1200 },
  { key: 'synonyms', label: 'Синонимы', maxLength: 1200 },
  { key: 'antonyms', label: 'Антонимы', maxLength: 1200 },
  { key: 'nuance', label: 'Оттенки значения', maxLength: 1200 },
  { key: 'frequency', label: 'Частотность', maxLength: 300 },
  { key: 'register', label: 'Регистр', maxLength: 300 },
  { key: 'mnemonic', label: 'Мнемоника', maxLength: 1200 },
  { key: 'chapter', label: 'Глава источника', maxLength: 300 },
];
