// Цели сверены по MINNA_RECOVERY.md и PROGRAM_N5_N4.md.
// Связь указывает на подтверждённую часть урока. Зачёт определяется отдельной проверкой.
export const minnaSequence = [
  { edition: 2, volume: 'I', lesson: 1, title: 'Представиться и уточнить, кто собеседник', topicIds: ['n5-nominal-identity'] },
  { edition: 2, volume: 'I', lesson: 2, title: 'Указать на предмет и спросить, чей он', topicIds: ['n5-reference-and-possession'] },
  { edition: 2, volume: 'I', lesson: 3, title: 'Узнать, где находится отдел, откуда товар и сколько он стоит', topicIds: ['n5-place-origin-and-price'] },
  { edition: 2, volume: 'I', lesson: 4, title: 'Назвать часы работы и рассказать о вчерашнем дне', topicIds: ['n5-time-and-polite-verbs'] },
  { edition: 2, volume: 'I', lesson: 5, title: 'Сказать, куда, на чём и с кем едешь', topicIds: ['n5-travel-and-companions'] },
  { edition: 2, volume: 'I', lesson: 6, title: 'Назвать действие и место, предложить сделать что-то вместе', topicIds: ['n5-actions-and-invitations'] },
  { edition: 2, volume: 'I', lesson: 7, title: 'Указать средство действия и рассказать, кто кому передал вещь', topicIds: ['n5-means-and-giving'] },
  { edition: 2, volume: 'I', lesson: 8, title: 'Описать предмет или место прилагательными', topicIds: ['n5-adjective-description'] },
  { edition: 2, volume: 'I', lesson: 9, title: 'Объяснить, что нравится или понятно и почему', topicIds: ['n5-preferences-understanding-and-reasons'] },
  { edition: 2, volume: 'I', lesson: 10, title: 'Сказать, кто или что есть и где его найти', topicIds: ['n5-presence-and-location'] },
  { edition: 2, volume: 'I', lesson: 11, title: 'Посчитать предметы и людей, назвать длительность и частоту', topicIds: ['n5-quantity-duration-frequency'] },
  { edition: 2, volume: 'I', lesson: 12, title: 'Рассказать, как было раньше, и сравнить варианты', topicIds: ['n5-past-descriptions-and-comparison'] },
  { edition: 2, volume: 'I', lesson: 13, title: 'Сказать, чего хочется или зачем куда-то идёшь', topicIds: ['n5-wishes-and-purpose'] },
  { edition: 2, volume: 'I', lesson: 14, title: 'Попросить о действии, предложить помощь и сказать, что сейчас происходит', topicIds: ['n4-requests-help-and-actions'] },
  { edition: 2, volume: 'I', lesson: 15, title: 'Спросить о разрешении, объяснить запрет и описать состояние', topicIds: ['n4-permission-and-state'] },
  { edition: 2, volume: 'I', lesson: 16, title: 'Связать несколько признаков и действий в рассказе', topicIds: ['n4-sequences-and-descriptions'] },
  { edition: 2, volume: 'I', lesson: 17, title: 'Попросить воздержаться и сказать, что нужно или необязательно', topicIds: ['n4-negative-requests-and-obligations'] },
  { edition: 2, volume: 'I', lesson: 18, title: 'Рассказать об умениях, увлечениях и действиях перед событием', topicIds: ['n4-abilities-and-hobbies'] },
  { edition: 2, volume: 'I', lesson: 19, title: 'Рассказать об опыте, привести примеры занятий и описать перемену', topicIds: ['n4-experience-and-changes'] },
  { edition: 2, volume: 'I', lesson: 20, title: 'Перейти на обычные формы в разговоре со знакомым', topicIds: ['n4-plain-conversation', 'n4-plain-forms-and-plans'] },
  { edition: 2, volume: 'I', lesson: 21, title: 'Высказать мнение, передать реплику и попросить подтверждения', topicIds: ['n4-opinions-and-quotes', 'n3-reported-speech'] },
  { edition: 2, volume: 'I', lesson: 22, title: 'Уточнить, о ком или о чём речь, и сказать, на что нет времени', topicIds: ['n4-noun-modifiers'] },
  { edition: 2, volume: 'I', lesson: 23, title: 'Указать время относительно события и объяснить обычный результат', topicIds: ['n4-time-and-results'] },
  { edition: 2, volume: 'I', lesson: 24, title: 'Рассказать, кто что дал или сделал для другого', topicIds: ['n4-favors-and-gifts'] },
  { edition: 2, volume: 'I', lesson: 25, title: 'Назвать запасное действие и сказать, когда план сохраняется', topicIds: ['n4-conditional-plans', 'n3-conditions-and-assumptions'] },
  { edition: 2, volume: 'II', lesson: 26, title: 'Объяснить обстоятельства и вежливо обратиться за помощью', topicIds: ['n4-explanations-and-help', 'n3-study-and-work-registers'] },
  { edition: 2, volume: 'II', lesson: 27, title: 'Сообщить, что можешь, что видно или слышно и что появилось', topicIds: ['n4-potential-and-perception'] },
  { edition: 2, volume: 'II', lesson: 28, title: 'Рассказать о привычках и одновременных действиях, обосновать выбор', topicIds: ['n4-habits-and-reasons'] },
  { edition: 2, volume: 'II', lesson: 29, title: 'Описать результат изменения или досадное происшествие', topicIds: ['n4-resulting-states-and-mishaps'] },
  { edition: 2, volume: 'II', lesson: 30, title: 'Сообщить, что уже подготовлено и что нужно сделать заранее', topicIds: ['n4-preparations-and-arrangements'] },
  { edition: 2, volume: 'II', lesson: 31, title: 'Предложить совместное действие и назвать своё намерение', topicIds: ['n4-intentions-and-schedules', 'n4-plain-forms-and-plans'] },
  { edition: 2, volume: 'II', lesson: 32, title: 'Дать совет и оценить вероятность события', topicIds: ['n4-advice-and-probability'] },
  { edition: 2, volume: 'II', lesson: 33, title: 'Понять команду и надпись, передать сообщение', topicIds: ['n4-signs-and-messages', 'n3-reported-speech'] },
  { edition: 2, volume: 'II', lesson: 34, title: 'Объяснить, как повторить действие, что сделать потом или пропустить', topicIds: ['n4-instructions-and-order'] },
  { edition: 2, volume: 'II', lesson: 35, title: 'Связать условие с результатом и посоветовать подходящее действие', topicIds: ['n4-conditions-and-advice', 'n3-conditions-and-assumptions'] },
  { edition: 2, volume: 'II', lesson: 36, title: 'Объяснить цель, новое умение и усилие, которое стало привычкой', topicIds: ['n4-goals-and-efforts'] },
  { edition: 2, volume: 'II', lesson: 37, title: 'Рассказать, на кого или на что было направлено действие', topicIds: ['n4-passive-events'] },
  { edition: 2, volume: 'II', lesson: 38, title: 'Сделать действие темой оценки, предпочтения или уточнения', topicIds: ['n4-actions-as-topics'] },
  { edition: 2, volume: 'II', lesson: 39, title: 'Объяснить причину реакции, решения или последствия', topicIds: ['n4-causes-and-reactions', 'n4-reasons-and-short-story'] },
  { edition: 2, volume: 'II', lesson: 40, title: 'Сформулировать косвенный вопрос и предложить попробовать действие', topicIds: ['n4-indirect-questions-and-trials', 'n3-reported-speech'] },
  { edition: 2, volume: 'II', lesson: 41, title: 'Вежливо рассказать о подарке или помощи и попросить о действии', topicIds: ['n4-polite-gifts-and-help'] },
  { edition: 2, volume: 'II', lesson: 42, title: 'Объяснить цель действия, назначение предмета и затраты', topicIds: ['n4-purpose-and-use'] },
  { edition: 2, volume: 'II', lesson: 43, title: 'Выразить впечатление, сделать прогноз и сообщить о короткой отлучке', topicIds: ['n4-appearances-and-returns'] },
  { edition: 2, volume: 'II', lesson: 44, title: 'Описать избыточность и удобство, изменить свойство и выбрать вариант', topicIds: ['n4-excess-ease-and-change'] },
  { edition: 2, volume: 'II', lesson: 45, title: 'Дать инструкцию на случай сбоя и описать несбывшееся ожидание', topicIds: ['n4-contingencies-and-setbacks', 'n3-conditions-and-assumptions'] },
  { edition: 2, volume: 'II', lesson: 46, title: 'Уточнить стадию действия, недавность и обоснованное ожидание', topicIds: ['n4-stages-and-expectations'] },
  { edition: 2, volume: 'II', lesson: 47, title: 'Передать услышанную новость и понять вывод по признакам', topicIds: ['n4-reports-and-clues', 'n3-reported-speech'] },
  { edition: 2, volume: 'II', lesson: 48, title: 'Понять поручение или разрешение и пересказать, кто что должен или может сделать', topicIds: ['n4-instructions-and-permission'] },
  { edition: 2, volume: 'II', lesson: 49, title: 'Понять уважительное сообщение и просьбу, пересказать действие', topicIds: ['n4-respectful-actions'] },
  { edition: 2, volume: 'II', lesson: 50, title: 'Понять обещание своей стороны и пересказать, кто, куда и когда направится', topicIds: ['n4-humble-messages'] },
];

// Эти смешанные темы сохраняют координаты Minna для ручной работы. Результаты
// по ним не заменяют новую тему и не учитываются как работа в автоматическом курсе.
const referenceTopics = new Set([
  'n4-plain-forms-and-plans', 'n3-reported-speech', 'n3-conditions-and-assumptions', 'n3-study-and-work-registers',
  'n4-reasons-and-short-story',
]);

// Повторное применение модели в другом уроке не меняет её первую подтверждённую позицию.
const minnaTopicPositions = new Map();
for (const { lesson, topicIds } of minnaSequence) {
  for (const id of topicIds) {
    if (!minnaTopicPositions.has(id)) {
      minnaTopicPositions.set(id, { lesson, kind: referenceTopics.has(id) ? 'reference' : 'goal' });
    }
  }
}

// 0 задаёт порядок каны и ввода перед уроками Minna. Чтение времени и форм в этой теме
// остаётся практикой своего уровня (MINNA_RECOVERY.md, раздел «Чтение надписей на кане N5»).
const foundationPositions = new Map([
  ['n5-kana-and-input', { lesson: 0, kind: 'foundation' }],
]);

// Позиция применения ставит его проверенное ядро после нужных моделей Minna, 2-е издание.
// Расширения темы не входят в её позицию и не становятся обязательными стадиями маршрута.
// null оставляет тему доступной, пока опора Minna для её ядра не подтверждена.
const applicationPositions = new Map([
  // Mixed scenes also use material from lessons 17–26. Preserve their original
  // evaluations and offer them manually until all prerequisites are mapped.
  ['n4-te-form-and-requests', null],
  ['n4-permission-and-prohibition', null],
  // I/2, 1: представление, именное утверждение и вопрос с は／です／か (CURRICULUM.md).
  // Позднее аудирование с Vのが好きです относится к II/2, 38.2 (PROGRAM_N5_N4.md).
  ['introductions', { lesson: 1, kind: 'application' }],
  // I/2, 6 подтверждает を объекта. Для Nをください CURRICULUM.md приводит опоры
  // Irodori и Marugoto; координата именно этой модели в Minna ещё открыта.
  ['cafe-order', null],
  // I/2, 4 и 6: точное время с に, место действия с で и предложение с ましょう (CURRICULUM.md).
  // Пространственные ориентиры и Vてください в расширении опираются на I/2, 10 и 14.
  ['meeting-plans', { lesson: 6, kind: 'application' }],
  // I/2, 4 и 6: вежливые времена и を объекта (MINNA_RECOVERY.md, таблица уроков 1–12).
  // Дополнительная проба Nの前に использует более позднее I/2, 18 (PROGRAM_N5_N4.md).
  ['n5-daily-actions', { lesson: 6, kind: 'application' }],
  // I/2, 5 и 10 охватывают направление и расположение. Письменное ядро требует также
  // указать место выхода с を при 出る. Эту координату ещё предстоит сверить.
  ['n5-movement-and-existence', null],
  // I/2, 3–4: цена и часы с から／まで (MINNA_RECOVERY.md, «Письмо о пути, расположении
  // и расписаниях N5»). Состояние 開いています в расширении относится к II/2, 29.1.
  ['n5-menus-and-schedules', { lesson: 4, kind: 'application' }],
  // I/2, 4 и 6 поддерживают договорённость, 14–15 и 17 — просьбу о действии, разрешение
  // и просьбу воздержаться. Для пробы recovery-exp-n5-write-milk-request открыта опора Nをください.
  ['n5-message-and-dialogue', null],
]);

function findTopicPosition(topicId) {
  return minnaTopicPositions.get(topicId)
    ?? foundationPositions.get(topicId)
    ?? applicationPositions.get(topicId)
    ?? null;
}

export function courseTopicPosition(topicId) {
  const position = findTopicPosition(topicId);
  return position && { ...position };
}

export function minnaCoursePositions(sequence = minnaSequence) {
  const introduced = new Set();
  return sequence.map(position => {
    // Keep every coordinate, including lessons without a verified new goal.
    const topicIds = position.topicIds.filter(id => {
      if (referenceTopics.has(id) || introduced.has(id)) return false;
      introduced.add(id);
      return true;
    });
    return { ...position, topicIds };
  });
}

const unpositioned = { lesson: Infinity, kind: null };

export function orderCourseTopics(topics) {
  return [...topics].sort((a, b) => {
    const left = findTopicPosition(a.id) ?? unpositioned;
    const right = findTopicPosition(b.id) ?? unpositioned;
    if (left.lesson !== right.lesson) return left.lesson - right.lesson;
    return Number(left.kind === 'application') - Number(right.kind === 'application');
  });
}
