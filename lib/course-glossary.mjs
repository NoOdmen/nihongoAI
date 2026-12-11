const courseVersion = 'starter-v1';
const courseTitle = 'Стартовый курс NihongoAI';
const noun = 'Существительное';
const particle = 'Частица';
const formula = 'Речевая формула';

const vocabulary = {
  introductions: [
    { term: '私', reading: 'わたし', meaning: 'Я', partOfSpeech: 'Местоимение',
      position: 'examples/3/ja', aliases: ['я'] },
    { term: '大学生', reading: 'だいがくせい', meaning: 'Студент или студентка университета', partOfSpeech: noun,
      position: 'examples/1/ja', aliases: ['студент', 'студентка', 'студент университета', 'студентка университета'] },
    { term: '高校生', reading: 'こうこうせい', meaning: 'Ученик или ученица старшей школы', partOfSpeech: noun,
      position: 'examples/3/ja', aliases: ['старшеклассник', 'старшеклассница', 'ученик старшей школы'] },
    { term: 'はじめまして', reading: 'はじめまして', meaning: 'Приятно познакомиться', partOfSpeech: formula,
      position: 'examples/0/ja', aliases: ['приятно познакомиться'] },
    { term: 'はい', reading: 'はい', meaning: 'Да, в подтверждение сказанного', partOfSpeech: 'Междометие',
      position: 'examples/2/ja', aliases: ['да'] },
    { term: 'は', reading: 'わ', meaning: 'Обозначает тему высказывания', partOfSpeech: particle,
      position: 'points/0/pattern', aliases: ['частица темы', 'тема'] },
    { term: 'です', reading: 'です', meaning: 'Вежливая связка после существительного', partOfSpeech: 'Связка',
      position: 'points/0/pattern', aliases: ['вежливая связка', 'связка'],
      forms: [{
        text: 'ですか', reading: 'ですか', position: 'examples/1/ja', label: 'Вежливый вопрос',
        analysis: 'После вежливой связки です стоит вопросительная частица か.',
      }] },
    { term: 'よろしくお願いします', reading: 'よろしくおねがいします', meaning: 'Рад познакомиться, рассчитываю на добрые отношения',
      partOfSpeech: formula, position: 'examples/3/ja', aliases: ['рад познакомиться', 'рада познакомиться'] },
  ],
  'cafe-order': [
    { term: 'いらっしゃいませ', reading: 'いらっしゃいませ', meaning: 'Добро пожаловать! Так сотрудник встречает гостя.',
      partOfSpeech: formula, position: 'examples/0/ja', aliases: ['добро пожаловать'] },
    { term: 'すみません', reading: 'すみません', meaning: 'Извините, обращение для привлечения внимания', partOfSpeech: formula,
      position: 'examples/1/ja', aliases: ['извините', 'простите'] },
    { term: 'アイスティー', reading: 'あいすてぃー', meaning: 'Холодный чай', partOfSpeech: noun,
      position: 'examples/1/ja', aliases: ['холодный чай', 'чай со льдом', 'чай'] },
    { term: 'ミルクティー', reading: 'みるくてぃー', meaning: 'Чай с молоком', partOfSpeech: noun,
      position: 'examples/2/ja', aliases: ['чай с молоком', 'молочный чай', 'чай'] },
    { term: 'ください', reading: 'ください', meaning: 'Пожалуйста, дайте. Ставится после названия того, что просят.',
      partOfSpeech: 'Глагольная форма в просьбе', position: 'examples/1/ja', aliases: ['дайте', 'пожалуйста', 'дайте пожалуйста'] },
    { term: 'かしこまりました', reading: 'かしこまりました', meaning: 'Понял вас, заказ принят. Вежливый ответ сотрудника.',
      partOfSpeech: formula, position: 'examples/3/ja', aliases: ['заказ принят', 'принято', 'понял вас'] },
    { term: 'を', reading: 'お', meaning: 'Отмечает прямой объект, здесь предмет заказа', partOfSpeech: particle,
      position: 'points/0/pattern', aliases: ['частица объекта', 'прямой объект'] },
  ],
  'meeting-plans': [
    { term: '会う', reading: 'あう', meaning: 'Встретиться с кем-либо', partOfSpeech: 'Глагол I группы',
      position: 'points/0/pattern', evidence: '会います', aliases: ['встретиться', 'встречаться'],
      forms: [
        { text: '会います', reading: 'あいます', position: 'points/0/pattern', label: 'Вежливая непрошедшая форма',
          analysis: 'Основа 会い и окончание ます. В этом уроке речь о будущей встрече.' },
        { text: '会いますか', reading: 'あいますか', position: 'examples/0/ja', label: 'Вежливый вопрос',
          analysis: 'К форме 会います добавлена вопросительная частица か.' },
        { text: '会いましょう', reading: 'あいましょう', position: 'points/2/pattern', label: 'Вежливое предложение',
          analysis: 'Основа 会い и окончание ましょう. Говорящий предлагает встретиться.' },
      ] },
    { term: '何時', reading: 'なんじ', meaning: 'Который час, в сочетании с に — во сколько', partOfSpeech: 'Вопросительное слово',
      position: 'examples/0/ja', aliases: ['который час', 'во сколько'] },
    { term: 'どこ', reading: 'どこ', meaning: 'Где, какое место', partOfSpeech: 'Вопросительное местоимение',
      position: 'examples/2/ja', aliases: ['где', 'какое место'] },
    { term: '図書館', reading: 'としょかん', meaning: 'Библиотека', partOfSpeech: noun,
      position: 'examples/3/ja', aliases: ['библиотека'] },
    { term: '前', reading: 'まえ', meaning: 'Пространство перед чем-либо, здесь перед библиотекой', partOfSpeech: noun,
      position: 'examples/3/ja', aliases: ['перед', 'спереди'] },
    { term: '来週', reading: 'らいしゅう', meaning: 'Следующая неделя', partOfSpeech: noun,
      position: 'examples/4/ja', aliases: ['следующая неделя', 'на следующей неделе'] },
    { term: 'に', reading: 'に', meaning: 'Отмечает точное время встречи', partOfSpeech: particle,
      position: 'points/0/pattern', aliases: ['частица времени', 'точное время'] },
    { term: 'で', reading: 'で', meaning: 'Отмечает место действия, здесь место встречи', partOfSpeech: particle,
      position: 'points/1/pattern', aliases: ['частица места', 'место действия'] },
    { term: '駅', reading: 'えき', meaning: 'Железнодорожная станция', partOfSpeech: noun,
      position: 'exercises/2/ja', aliases: ['станция', 'железнодорожная станция', 'вокзал'] },
  ],
};

const conversationVocabulary = {
  'tea-followup': {
    lessonId: 'cafe-order',
    entries: [
      { term: '店内', reading: 'てんない', meaning: 'Внутри заведения. В кафе 店内で значит «здесь, в зале».',
        partOfSpeech: noun, position: 'takeaway', aliases: ['в зале', 'внутри заведения', 'на месте'] },
      { term: '召し上がる', reading: 'めしあがる', meaning: 'Есть или пить. Уважительная форма о действии собеседника или другого человека.',
        partOfSpeech: 'Глагол I группы', position: 'takeaway', evidence: 'お召し上がり', aliases: ['есть уважительно', 'пить уважительно'],
        forms: [{ text: 'お召し上がり', reading: 'おめしあがり', position: 'takeaway', label: 'Уважительное обращение',
          analysis: 'Префикс お добавлен к основе 召し上がり. В этой реплике сотрудник спрашивает, будет ли гость пить чай в зале.' }] },
      { term: '持ち帰り', reading: 'もちかえり', meaning: 'Заказ с собой, навынос.',
        partOfSpeech: noun, position: 'takeaway', aliases: ['с собой', 'навынос', 'заказ с собой'],
        forms: [{ text: 'お持ち帰り', reading: 'おもちかえり', position: 'takeaway', label: 'Форма с вежливым префиксом',
          analysis: 'Сотрудник добавляет お к 持ち帰り. Клиент может назвать свой выбор словом 持ち帰り.' }] },
      { term: '砂糖', reading: 'さとう', meaning: 'Сахар.',
        partOfSpeech: noun, position: 'no-sugar', aliases: ['сахар'],
        forms: [{ text: 'お砂糖', reading: 'おさとう', position: 'no-sugar', label: 'Форма с вежливым префиксом',
          analysis: 'В обращении к гостю сотрудник использует 砂糖 с префиксом お.' }] },
    ],
  },
  'station-meeting': {
    lessonId: 'meeting-plans',
    entries: [
      { term: '待ち合わせ', reading: 'まちあわせ', meaning: 'Встреча в заранее согласованном месте и в согласованное время.',
        partOfSpeech: noun, position: 'meeting-place', aliases: ['договорённая встреча', 'встреча по договорённости'] },
      { term: '東口', reading: 'ひがしぐち', meaning: 'Восточный выход, здесь выход со станции.',
        partOfSpeech: noun, position: 'meeting-place', aliases: ['восточный выход'] },
      { term: '午後', reading: 'ごご', meaning: 'После полудня. Перед названием часа указывает на вторую половину суток.',
        partOfSpeech: noun, position: 'meeting-time', aliases: ['после полудня', 'вторая половина дня'] },
      { term: '大丈夫', reading: 'だいじょうぶ', meaning: 'Всё в порядке. В этой реплике собеседник спрашивает, подходят ли согласованные место и время.',
        partOfSpeech: 'Прилагательное с な', position: 'meeting-confirmation', aliases: ['всё в порядке', 'все в порядке', 'подходит'],
        forms: [{ text: '大丈夫ですか', reading: 'だいじょうぶですか', position: 'meeting-confirmation', label: 'Вежливый вопрос',
          analysis: 'К 大丈夫 добавлены вежливая связка です и вопросительная частица か.' }] },
    ],
  },
};

export function normalizeGlossaryQuery(value) {
  if (typeof value !== 'string' || !value.isWellFormed()) return '';
  return value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();
}

function findSource(lesson, lessonIndex, position, evidence) {
  const [section, index, field] = position.split('/');
  const text = lesson[section]?.[Number(index)]?.[field];
  if (typeof text !== 'string' || !normalizeGlossaryQuery(text).includes(normalizeGlossaryQuery(evidence))) return null;
  return {
    kind: 'course', title: courseTitle, version: courseVersion, lessonId: lesson.id, lessonTitle: lesson.title,
    position: `/lessons/${lessonIndex}/${position}`,
  };
}

function findConversationSource(conversation, lesson, stepId, evidence) {
  const index = conversation.steps.findIndex(step => step.id === stepId);
  const line = conversation.steps[index]?.line;
  if (!line || !normalizeGlossaryQuery(line.ja).includes(normalizeGlossaryQuery(evidence))) return null;
  return {
    kind: 'course', title: conversation.title, version: conversation.version, conversationId: conversation.id,
    lessonId: lesson.id, lessonTitle: lesson.title, position: `/steps/${index}/line/ja`,
    example: { ja: line.ja, ru: line.ru },
  };
}

function entriesFor(definitions, sourceAt) {
  const entries = [];
  for (const definition of definitions) {
    const { term, reading, meaning, partOfSpeech, position, evidence = term, aliases, forms = [] } = definition;
    const source = sourceAt(position, evidence);
    if (!source) continue;

    const entry = { term, reading, meaning, partOfSpeech, source };
    const variants = [];
    for (const { text, reading, label, position, analysis } of forms) {
      const source = sourceAt(position, text);
      if (!source) continue;
      variants.push({ form: { text, reading, label }, source, analysis,
        keys: new Set([text, reading].map(normalizeGlossaryQuery)) });
    }
    if (variants.length) entry.forms = variants.map(variant => variant.form);
    entries.push({ entry, variants, keys: new Set([term, reading, ...aliases].map(normalizeGlossaryQuery)) });
  }
  return entries;
}

export function openCourseGlossary(course, conversations = []) {
  const index = [];
  if (course?.version === courseVersion && Array.isArray(course.lessons)) {
    for (const [lessonIndex, lesson] of course.lessons.entries()) {
      if (typeof lesson?.title !== 'string' || !lesson.title.trim() || !Object.hasOwn(vocabulary, lesson.id)) continue;
      index.push(...entriesFor(vocabulary[lesson.id], (position, evidence) => findSource(lesson, lessonIndex, position, evidence)));
    }
    for (const conversation of conversations) {
      if (!Object.hasOwn(conversationVocabulary, conversation.id)) continue;
      const { lessonId, entries } = conversationVocabulary[conversation.id];
      const lesson = course.lessons.find(item => item?.id === lessonId && typeof item.title === 'string' && item.title.trim());
      if (lesson) index.push(...entriesFor(entries, (stepId, evidence) => findConversationSource(conversation, lesson, stepId, evidence)));
    }
  }
  return (query, limit = 8) => {
    const key = normalizeGlossaryQuery(query);
    const maximum = Number.isSafeInteger(limit) ? Math.min(8, Math.max(0, limit)) : 8;
    if (!key || !maximum) return [];
    const results = [];
    for (const { entry, variants, keys } of index) {
      const match = variants.find(variant => variant.keys.has(key));
      if (match) {
        results.push({ ...entry, matchedForm: match.form.text, matchedReading: match.form.reading,
          analysis: match.analysis, source: match.source });
      } else if (keys.has(key)) {
        results.push(entry);
      }
      if (results.length === maximum) break;
    }
    return structuredClone(results);
  };
}
