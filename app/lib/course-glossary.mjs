import { readFileSync } from 'node:fs';
import { assessmentContentHash } from './course-assessment.mjs';
import { loadAudioAsset, publicLessonAudio, verifyAudioSpec } from './lesson-audio.mjs';
import { findSourceFragment } from './source-registry.mjs';

const courseVersion = 'starter-v1';
const courseTitle = 'Стартовый курс NihongoAI';
const noun = 'Существительное';
const particle = 'Частица';
const formula = 'Речевая формула';
const godan = 'Глагол I группы';
const ichidan = 'Глагол II группы';

const grammarModule = 'https://www.coelang.tufs.ac.jp/mt/ja/gmod/contents/explanation/';
const politePresent = { title: 'Токийский университет иностранных языков · ます и ません', url: grammarModule + '023.html' };
const politePast = { title: 'Токийский университет иностранных языков · ました и ませんでした', url: grammarModule + '025.html' };
const plain = { title: 'Токийский университет иностранных языков · Простые формы', url: grammarModule + '038.html' };
const verbEndings = [
  { stem: 'polite', ending: 'ます', label: 'Вежливая непрошедшая форма',
    meaning: 'Может выражать привычку, настоящее состояние или будущее действие.', reference: politePresent },
  { stem: 'polite', ending: 'ません', label: 'Вежливое непрошедшее отрицание',
    meaning: 'Отрицает привычное, текущее или будущее действие.', reference: politePresent },
  { stem: 'polite', ending: 'ました', label: 'Вежливая прошедшая форма',
    meaning: 'Обозначает действие, которое произошло или уже завершилось.', reference: politePast },
  { stem: 'polite', ending: 'ませんでした', label: 'Вежливое прошедшее отрицание',
    meaning: 'Указывает, что действие в прошлом не произошло.', reference: politePast },
  { stem: 'negative', ending: 'ない', label: 'Простое непрошедшее отрицание',
    meaning: 'Отрицает привычное, текущее или будущее действие.', reference: plain },
  { stem: 'negative', ending: 'なかった', label: 'Простое прошедшее отрицание',
    meaning: 'Указывает, что действие в прошлом не произошло.', reference: plain },
  { stem: 'connective', ending: 'た', label: 'Простая прошедшая форма',
    meaning: 'Часто обозначает прошедшее или завершившееся действие.', reference: plain },
  { stem: 'connective', ending: 'て', label: 'て-форма',
    meaning: 'Связывает глагол со следующим действием или конструкцией.', reference: plain },
];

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
    { term: 'お願いする', reading: 'おねがいする', meaning: 'Просить, обращаться с просьбой',
      partOfSpeech: 'Глагол III группы', position: 'examples/3/ja', evidence: 'お願いします', aliases: [],
      stems: { polite: ['お願いし', 'おねがいし'], negative: ['お願いし', 'おねがいし'], connective: ['お願いし', 'おねがいし'] } },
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
    { term: '会う', reading: 'あう', meaning: 'Встретиться с кем-либо', partOfSpeech: godan,
      position: 'points/0/pattern', evidence: '会います', aliases: ['встретиться', 'встречаться'],
      stems: { polite: ['会い', 'あい'], negative: ['会わ', 'あわ'], connective: ['会っ', 'あっ'] },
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
        partOfSpeech: godan, position: 'takeaway', evidence: 'お召し上がり', aliases: ['есть уважительно', 'пить уважительно'],
        stems: { polite: ['召し上がり', 'めしあがり'], negative: ['召し上がら', 'めしあがら'], connective: ['召し上がっ', 'めしあがっ'] },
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
      { term: '持ち帰る', reading: 'もちかえる', meaning: 'Забрать с собой, унести домой',
        partOfSpeech: godan, position: 'takeaway', evidence: '持ち帰り', aliases: [],
        stems: { polite: ['持ち帰り', 'もちかえり'], negative: ['持ち帰ら', 'もちかえら'], connective: ['持ち帰っ', 'もちかえっ'] } },
      { term: '付ける', reading: 'つける', meaning: 'Прикрепить или добавить. В сцене сотрудник предлагает добавить сахар.',
        partOfSpeech: ichidan, position: 'no-sugar', evidence: 'お付けします', aliases: [],
        stems: { polite: ['付け', 'つけ'], negative: ['付け', 'つけ'], connective: ['付け', 'つけ'] } },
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
  const audio = line.audio?.transcript === line.ja ? publicLessonAudio(line.audio) : undefined;
  return {
    kind: 'course', title: conversation.title, version: conversation.version, conversationId: conversation.id,
    lessonId: lesson.id, lessonTitle: lesson.title, position: `/steps/${index}/line/ja`,
    example: { ja: line.ja, ru: line.ru, ...(audio ? { audio } : {}) },
  };
}

export function loadGlossaryAudio(file, mediaDir, course, lookup, registry) {
  const manifest = JSON.parse(readFileSync(file, 'utf8'));
  const { version, voice, recordings } = manifest;
  if (version !== 'glossary-audio-v1' || voice?.engine !== 'VOICEVOX Nemo' ||
      !Array.isArray(recordings) || !recordings.length) {
    throw new Error('Проверьте выпуск и записи словарной озвучки.');
  }
  const source = findSourceFragment(registry, {
    sourceId: 'nihongoai-glossary-audio', version, chapterId: 'pronunciation', fragmentId: 'recordings',
  });
  const rights = source?.edition.rights;
  if (rights?.status !== 'approved' || !rights.study || !rights.redistribution ||
      source.edition.locator !== 'knowledge/glossary-audio.json' || source.chapter.status !== 'reviewed' ||
      source.fragment.status !== 'verified' || source.fragment.position.kind !== 'json-pointer' ||
      source.fragment.position.pointer !== '/recordings' || source.edition.sha256 !== assessmentContentHash(manifest) ||
      source.fragment.sha256 !== assessmentContentHash(recordings)) {
    throw new Error('В реестре нужна сверенная словарная озвучка с допуском для воспроизведения.');
  }
  const audioByForm = new Map();
  const assets = new Map();
  const key = (form, reading) => JSON.stringify([form, reading]);
  for (const { id, form, reading, example, audio: recording } of recordings) {
    if (typeof id !== 'string' || !/^[a-z][a-z0-9-]*$/u.test(id) || typeof form !== 'string' ||
        typeof reading !== 'string' || !lookup(form).some(entry =>
          entry.matchedForm === form && entry.matchedReading === reading || entry.term === form && entry.reading === reading)) {
      throw new Error('Нет проверенной словарной формы для озвучки ' + id + '.');
    }
    const audio = verifyAudioSpec(recording, `glossary-${id}.mp3`);
    const transcript = example ? course.lessons.find(lesson => lesson.id === example.lessonId)
      ?.examples[example.index]?.ja : form;
    if (audio.transcript !== transcript || !transcript.includes(form) || !audio.label.includes(voice.engine) ||
        audioByForm.has(key(form, reading)) || assets.has(audio.file)) {
      throw new Error('Проверьте текст или повтор записи словаря ' + id + '.');
    }
    assets.set(audio.file, loadAudioAsset(mediaDir, audio));
    audioByForm.set(key(form, reading), { ...publicLessonAudio(audio), transcript, kind: example ? 'example' : 'word' });
  }
  return {
    assets,
    forEntry(entry) {
      const matched = audioByForm.get(key(entry.matchedForm, entry.matchedReading));
      return matched ? { ...matched, kind: 'form' } : audioByForm.get(key(entry.term, entry.reading));
    },
  };
}

function conjugatedForms(stems, source) {
  return verbEndings.map(({ stem, ending, label, meaning, reference }) => {
    const [written, kana] = stems[stem];
    const text = written + ending;
    const reading = kana + ending;
    return {
      form: { text, reading }, source,
      analysis: `Основа ${written} и окончание ${ending}. ${meaning}`,
      keys: new Set([text, reading].map(normalizeGlossaryQuery)),
      morphology: { label, reference },
    };
  });
}

function entriesFor(definitions, sourceAt) {
  const entries = [];
  for (const definition of definitions) {
    const { term, reading, meaning, partOfSpeech, position, evidence = term, aliases, forms = [], stems } = definition;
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
    if (stems) variants.push(...conjugatedForms(stems, source));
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
          analysis: match.analysis, source: match.source,
          ...(match.morphology ? { morphology: match.morphology } : {}) });
      } else if (keys.has(key)) {
        results.push(entry);
      }
      if (results.length === maximum) break;
    }
    return structuredClone(results);
  };
}

export function openCourseKanjiGlossary(course, lessonRoutes) {
  const lessonTitles = new Map(course.lessons.map(({ id, title }) => [id, title]));
  const index = new Map();
  for (const [lessonId, route] of lessonRoutes) {
    const words = new Map(route.words.cards.map(card => [card.id, card]));
    for (const { id: cardId, character, meaning, wordId, reading } of route.kanji.cards) {
      const { term, reading: wordReading } = words.get(wordId);
      const source = { lessonId, lessonTitle: lessonTitles.get(lessonId), version: route.version, cardId };
      const example = { term, wordReading, reading, meaning, source };
      for (const key of new Set([character, term].map(normalizeGlossaryQuery))) {
        const signs = index.get(key) ?? new Map();
        const entries = signs.get(character) ?? [];
        entries.push(example);
        signs.set(character, entries);
        index.set(key, signs);
      }
    }
  }
  return query => {
    const key = normalizeGlossaryQuery(query);
    const signs = index.get(key);
    if (!signs) return [];
    const matches = [...signs].map(([character, examples]) => ({ character, examples }));
    matches.sort((first, second) =>
      key.indexOf(normalizeGlossaryQuery(first.character)) - key.indexOf(normalizeGlossaryQuery(second.character)));
    return structuredClone(matches);
  };
}
