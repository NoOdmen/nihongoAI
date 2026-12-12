export const practiceTopics = Object.freeze([
  {
    topicId: 'n5-wishes-and-purpose', page: 'wishes', level: 'N5', blockPrefix: 'practice-n5-wishes',
    title: 'Желания и цель движения', focuses: ['thing', 'action', 'purpose'],
    intro: 'Различайте желание получить вещь, желание что-то сделать и цель поездки. Начните с примеров. Можно ускориться или разобрать трудную форму.',
    reminder: 'Вспомните, как сказать о желаниях и цели движения в новой ситуации.',
  },
  {
    topicId: 'n4-requests-help-and-actions', page: 'requests', level: 'N4', blockPrefix: 'practice-n4-minna-14',
    title: 'Просьбы, предложение помощи и действия сейчас', focuses: ['request', 'offer', 'ongoing'],
    intro: 'Различайте просьбу к собеседнику, предложение сделать что-то самому и действие, которое уже идёт. Начните с примеров. Можно ускориться или разобрать трудную форму.',
    reminder: 'Потренируйтесь просить о помощи, предлагать её и описывать происходящее.',
  },
  {
    topicId: 'n4-permission-and-state', page: 'permission', level: 'N4', blockPrefix: 'practice-n4-minna-15',
    title: 'Разрешение, запрет и состояние', focuses: ['permission', 'prohibition', 'state'],
    intro: 'Потренируйтесь спрашивать разрешение, сообщать о запрете и описывать состояние. Начните с примеров.',
    reminder: 'Вспомните, как спросить разрешение, сообщить о запрете и описать состояние.',
  },
  {
    topicId: 'n4-sequences-and-descriptions', page: 'sequence', level: 'N4', blockPrefix: 'practice-n4-minna-16',
    title: 'Порядок действий и описание признаков', focuses: ['sequence', 'after', 'description'],
    intro: 'Потренируйтесь перечислять действия, указывать, что следует за первым действием, и соединять признаки. Начните с примеров.',
    reminder: 'Вспомните, как указать порядок действий и соединить несколько признаков.',
  },
  {
    topicId: 'n4-negative-requests-and-obligations', page: 'obligations', level: 'N4', blockPrefix: 'practice-n4-minna-17',
    title: 'Отрицательная просьба и обязанность', focuses: ['request', 'duty', 'optional'],
    intro: 'Потренируйтесь просить воздержаться от действия, говорить об обязанности и объяснять, что действие можно пропустить. Начните с примеров.',
    reminder: 'Вспомните, как попросить не делать что-либо и различить обязанность и необязательное действие.',
  },
  {
    topicId: 'n4-abilities-and-hobbies', page: 'abilities', level: 'N4', blockPrefix: 'practice-n4-minna-18',
    title: 'Умения, увлечения и действия до события', focuses: ['ability', 'hobby', 'before'],
    intro: 'Потренируйтесь говорить об умениях и возможностях, рассказывать об увлечениях и объяснять, что происходит до события.',
    reminder: 'Вспомните, как рассказать об умении, увлечении и действии до события.',
  },
  {
    topicId: 'n4-experience-and-changes', page: 'experience', level: 'N4', blockPrefix: 'practice-n4-minna-19',
    title: 'Опыт, примеры занятий и изменения', focuses: ['experience', 'examples', 'change'],
    intro: 'Потренируйтесь рассказывать об опыте и отдельных событиях, приводить примеры занятий и описывать изменения.',
    reminder: 'Вспомните, как отличить опыт от конкретного случая, назвать несколько занятий и описать изменение.',
  },
  {
    topicId: 'n4-plain-conversation', page: 'plain', level: 'N4', blockPrefix: 'practice-n4-minna-20',
    title: 'Обычные формы в разговоре', focuses: ['verb', 'description', 'conversation'],
    intro: 'Потренируйтесь говорить о действиях и признаках в обычной форме, задавать вопросы друзьям и выбирать вежливую форму по ситуации.',
    reminder: 'Вспомните обычные формы глаголов и описаний и выберите подходящий тон разговора.',
  },
  {
    topicId: 'n4-opinions-and-quotes', page: 'opinions', level: 'N4', blockPrefix: 'practice-n4-minna-21',
    title: 'Мнение, чужая реплика и подтверждение', focuses: ['opinion', 'quote', 'confirmation'],
    intro: 'Потренируйтесь высказывать своё мнение, передавать чужие слова и спрашивать, верно ли вы поняли собеседника.',
    reminder: 'Вспомните, как высказать мнение, передать реплику и попросить подтверждения.',
  },
  {
    topicId: 'n4-noun-modifiers', page: 'modifiers', level: 'N4', blockPrefix: 'practice-n4-minna-22',
    title: 'Как уточнить, о ком или о чём идёт речь', focuses: ['object', 'person', 'time'],
    intro: 'Потренируйтесь узнавать человека или предмет по описанию и объяснять, на какое действие есть время.',
    reminder: 'Вспомните, как уточнить, о ком или о чём речь, и сказать, на что не хватает времени.',
  },
  {
    topicId: 'n4-time-and-results', page: 'timing', level: 'N4', blockPrefix: 'practice-n4-minna-23',
    title: 'Когда происходит действие и что за ним следует', focuses: ['before', 'after', 'result'],
    intro: 'Потренируйтесь объяснять, что нужно сделать до события и после него, и говорить об обычном результате действия.',
    reminder: 'Вспомните, как уточнить момент действия и описать обычный результат.',
  },
].map(topic => Object.freeze({ ...topic, focuses: Object.freeze(topic.focuses),
  chapterId: topic.level.toLowerCase(), version: topic.page + '-v1' })));

export const practiceTopicById = topicId => practiceTopics.find(topic => topic.topicId === topicId);
export const practiceTopicByPage = page => practiceTopics.find(topic => topic.page === page);
