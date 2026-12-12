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
  { edition: 2, volume: 'I', lesson: 13, title: 'Сказать, чего хочется или зачем куда-то идёшь', topicIds: [] },
  { edition: 2, volume: 'I', lesson: 14, title: 'Попросить о действии, предложить помощь и сказать, что сейчас происходит', topicIds: ['n4-te-form-and-requests'] },
  { edition: 2, volume: 'I', lesson: 15, title: 'Спросить о разрешении, объяснить запрет и описать состояние', topicIds: ['n4-permission-and-prohibition'] },
  { edition: 2, volume: 'I', lesson: 16, title: 'Связать несколько признаков и действий в рассказе', topicIds: [] },
  { edition: 2, volume: 'I', lesson: 17, title: 'Попросить воздержаться и сказать, что нужно или необязательно', topicIds: ['n4-te-form-and-requests', 'n4-permission-and-prohibition'] },
  { edition: 2, volume: 'I', lesson: 18, title: 'Рассказать об умениях, увлечениях и действиях перед событием', topicIds: [] },
  { edition: 2, volume: 'I', lesson: 19, title: 'Рассказать об опыте, привести примеры занятий и описать перемену', topicIds: [] },
  { edition: 2, volume: 'I', lesson: 20, title: 'Перейти на обычные формы в разговоре со знакомым', topicIds: ['n4-plain-forms-and-plans'] },
  { edition: 2, volume: 'I', lesson: 21, title: 'Высказать мнение, передать реплику и попросить подтверждения', topicIds: ['n3-reported-speech'] },
  { edition: 2, volume: 'I', lesson: 22, title: 'Уточнить, о каком человеке или предмете идёт речь', topicIds: [] },
  { edition: 2, volume: 'I', lesson: 23, title: 'Указать время относительно события и объяснить обычный результат', topicIds: [] },
  { edition: 2, volume: 'I', lesson: 24, title: 'Рассказать, кто что дал или сделал для другого', topicIds: [] },
  { edition: 2, volume: 'I', lesson: 25, title: 'Назвать запасное действие и сказать, когда план сохраняется', topicIds: ['n3-conditions-and-assumptions'] },
  { edition: 2, volume: 'II', lesson: 26, title: 'Объяснить обстоятельства и вежливо обратиться за помощью', topicIds: ['n3-study-and-work-registers'] },
  { edition: 2, volume: 'II', lesson: 27, title: 'Сообщить, что можешь, что видно или слышно и что появилось', topicIds: [] },
  { edition: 2, volume: 'II', lesson: 28, title: 'Рассказать о привычках и одновременных действиях, обосновать выбор', topicIds: [] },
  { edition: 2, volume: 'II', lesson: 29, title: 'Описать результат изменения или досадное происшествие', topicIds: [] },
  { edition: 2, volume: 'II', lesson: 30, title: 'Сообщить, что уже подготовлено и что нужно сделать заранее', topicIds: [] },
  { edition: 2, volume: 'II', lesson: 31, title: 'Предложить совместное действие и назвать своё намерение', topicIds: ['n4-plain-forms-and-plans'] },
  { edition: 2, volume: 'II', lesson: 32, title: 'Дать совет и оценить вероятность события', topicIds: [] },
  { edition: 2, volume: 'II', lesson: 33, title: 'Понять команду, запрет и переданное распоряжение', topicIds: ['n3-reported-speech'] },
  { edition: 2, volume: 'II', lesson: 34, title: 'Объяснить, как повторить действие, что сделать потом или пропустить', topicIds: [] },
  { edition: 2, volume: 'II', lesson: 35, title: 'Связать условие с результатом и посоветовать подходящее действие', topicIds: ['n3-conditions-and-assumptions'] },
  { edition: 2, volume: 'II', lesson: 36, title: 'Объяснить цель, новое умение и усилие, которое стало привычкой', topicIds: [] },
  { edition: 2, volume: 'II', lesson: 37, title: 'Рассказать, на кого или на что было направлено действие', topicIds: [] },
  { edition: 2, volume: 'II', lesson: 38, title: 'Сделать действие темой оценки, предпочтения или уточнения', topicIds: [] },
  { edition: 2, volume: 'II', lesson: 39, title: 'Объяснить причину реакции, решения или последствия', topicIds: ['n4-reasons-and-short-story'] },
  { edition: 2, volume: 'II', lesson: 40, title: 'Сформулировать косвенный вопрос и предложить попробовать действие', topicIds: ['n3-reported-speech'] },
  { edition: 2, volume: 'II', lesson: 41, title: 'Вежливо рассказать о подарке или оказанной помощи', topicIds: [] },
  { edition: 2, volume: 'II', lesson: 42, title: 'Объяснить, зачем нужно действие и для чего подходит предмет', topicIds: [] },
  { edition: 2, volume: 'II', lesson: 43, title: 'Оценить ситуацию по внешним признакам и сообщить об отлучке', topicIds: [] },
  { edition: 2, volume: 'II', lesson: 44, title: 'Описать избыточность, удобство и изменение свойства', topicIds: [] },
  { edition: 2, volume: 'II', lesson: 45, title: 'Дать инструкцию на случай сбоя и описать несбывшееся ожидание', topicIds: ['n3-conditions-and-assumptions'] },
  { edition: 2, volume: 'II', lesson: 46, title: 'Уточнить стадию действия, недавность и обоснованное ожидание', topicIds: [] },
  { edition: 2, volume: 'II', lesson: 47, title: 'Передать услышанную новость и сделать вывод по признакам', topicIds: ['n3-reported-speech'] },
  { edition: 2, volume: 'II', lesson: 48, title: 'Понять, кому велели действовать, и вежливо попросить разрешения', topicIds: [] },
  { edition: 2, volume: 'II', lesson: 49, title: 'Почтительно сказать о действиях собеседника', topicIds: [] },
  { edition: 2, volume: 'II', lesson: 50, title: 'Уместно употребить скромные формы о своих действиях', topicIds: [] },
];

// Several lessons can reuse one skill. Place the topic at its earliest verified connection.
// Keep unlinked legacy material accessible without inventing a textbook position for it.
const firstLesson = new Map();
for (const { lesson, topicIds } of minnaSequence) {
  for (const id of topicIds) if (!firstLesson.has(id)) firstLesson.set(id, lesson);
}

export function orderCourseTopics(topics) {
  const rank = topic => firstLesson.get(topic.id) ?? Infinity;
  return [...topics].sort((a, b) => rank(a) - rank(b));
}
