// Original teaching examples. References identify grammar background, not copied text.
const curriculum = {
  id:'starter-authored', version:'1', status:'review_needed',
  coverage:'Авторская начальная последовательность; покрытие JLPT не установлено, лингвистическая проверка человеком не выполнена.',
  lessons:[
    {
      id:'starter-topic-copula', title:'Тема и вежливое утверждение', goal:'Понимать простое утверждение с は и です.', prerequisites:[],
      explanation:'は обозначает тему высказывания; в роли частицы читается «ва». です придаёт утверждению вежливую форму.',
      grammar:['は: тема','です: вежливое утверждение'], vocabulary:['これ — это','本（ほん）— книга','猫（ねこ）— кошка'],
      examples:[{japanese:'これは本です。',reading:'これは ほん です。',translation:'Это книга.'},{japanese:'これは猫です。',reading:'これは ねこ です。',translation:'Это кошка.'}],
      exercises:[{id:'starter-topic-copula-1',type:'choice',prompt:'Как перевести «これは本です。»?',options:['Это книга.','Это кошка.','Это книга?'],answerIndex:0,feedback:'本（ほん） означает «книга».'},{id:'starter-topic-copula-2',type:'choice',prompt:'Как читается частица は в «これは»?',options:['ха','ва','но'],answerIndex:1,feedback:'В роли частицы は читается «ва».'}],
      sources:[{kind:'local',locator:'МАТЕРИАЛ/TaeKim/TaeKim_RU.zip!TaeKimJapaneseGuideRu-master/particles.html',status:'license_unverified'},{kind:'local',locator:'МАТЕРИАЛ/TaeKim/TaeKim_RU.zip!TaeKimJapaneseGuideRu-master/polite.html',status:'license_unverified'}]
    },
    {
      id:'starter-negative-copula', title:'Вежливое отрицание', goal:'Различать утверждение и отрицание с ではありません.', prerequisites:['starter-topic-copula'],
      explanation:'После существительного ではありません выражает вежливое отрицание: «не является».',
      grammar:['ではありません: вежливое отрицание'], vocabulary:['これ — это','本（ほん）— книга','水（みず）— вода'],
      examples:[{japanese:'これは本ではありません。',reading:'これは ほん ではありません。',translation:'Это не книга.'},{japanese:'これは水ではありません。',reading:'これは みず ではありません。',translation:'Это не вода.'}],
      exercises:[{id:'starter-negative-copula-1',type:'choice',prompt:'Как сказать «Это не вода»?',options:['これは水です。','これは水ではありません。','これは水ですか。'],answerIndex:1,feedback:'ではありません показывает отрицание.'},{id:'starter-negative-copula-2',type:'choice',prompt:'Что означает «これは本ではありません。»?',options:['Это не книга.','Это книга.','Это книга?'],answerIndex:0,feedback:'本 — книга, ではありません — вежливое отрицание.'}],
      sources:[{kind:'public',locator:'https://www.irodori.jpf.go.jp/assets/data/starter/pdf/X_L03.pdf#page=17',status:'reference_only'}]
    },
    {
      id:'starter-question-ka', title:'Вопрос с ですか', goal:'Распознавать вежливый вопрос с か.', prerequisites:['starter-topic-copula','starter-negative-copula'],
      explanation:'Частица か после です оформляет вежливый вопрос.',
      grammar:['ですか: вежливый вопрос'], vocabulary:['これ — это','猫（ねこ）— кошка','水（みず）— вода'],
      examples:[{japanese:'これは猫ですか。',reading:'これは ねこ ですか。',translation:'Это кошка?'},{japanese:'これは水ですか。',reading:'これは みず ですか。',translation:'Это вода?'}],
      exercises:[{id:'starter-question-ka-1',type:'choice',prompt:'Какая фраза задаёт вопрос «Это вода?»?',options:['これは水です。','これは水ですか。','これは水ではありません。'],answerIndex:1,feedback:'В конце вежливого вопроса стоит か.'},{id:'starter-question-ka-2',type:'choice',prompt:'Как перевести «これは猫ですか。»?',options:['Это не кошка.','Это кошка.','Это кошка?'],answerIndex:2,feedback:'猫 — кошка; ですか оформляет вопрос.'}],
      sources:[{kind:'local',locator:'МАТЕРИАЛ/TaeKim/TaeKim_RU.zip!TaeKimJapaneseGuideRu-master/question.html',status:'license_unverified'}]
    },
    {
      id:'starter-also-mo', title:'Частица も: тоже', goal:'Распознавать добавление «тоже» с частицей も.', prerequisites:['starter-question-ka'],
      explanation:'も после темы добавляет значение «тоже»: это утверждение относится и к названному предмету или человеку.',
      grammar:['も: тоже'], vocabulary:['これ — это','それ — то','本（ほん）— книга'],
      examples:[{japanese:'これは本です。それも本です。',reading:'これは ほん です。それも ほん です。',translation:'Это книга. То тоже книга.'},{japanese:'これは猫です。それも猫です。',reading:'これは ねこ です。それも ねこ です。',translation:'Это кошка. То тоже кошка.'}],
      exercises:[{id:'starter-also-mo-1',type:'choice',prompt:'Как перевести «それも本です。» в ответ на «これは本です。»?',options:['То тоже книга.','То не книга.','То книга?'],answerIndex:0,feedback:'も добавляет значение «тоже».'},{id:'starter-also-mo-2',type:'choice',prompt:'Какая частица в «それも本です» выражает «тоже»?',options:['も','か','の'],answerIndex:0,feedback:'Здесь も соответствует слову «тоже».'}],
      sources:[{kind:'local',locator:'МАТЕРИАЛ/TaeKim/TaeKim_RU.zip!TaeKimJapaneseGuideRu-master/particles.html',status:'license_unverified'}]
    },
    {
      id:'starter-possessive-no', title:'Связь существительных с の', goal:'Понимать простую принадлежность с の.', prerequisites:['starter-also-mo'],
      explanation:'の связывает два существительных. В примерах первое обозначает владельца, второе — предмет.',
      grammar:['の: принадлежность'], vocabulary:['私（わたし）— я','友達（ともだち）— друг','本（ほん）— книга'],
      examples:[{japanese:'これは私の本です。',reading:'これは わたしの ほん です。',translation:'Это моя книга.'},{japanese:'それは友達の猫です。',reading:'それは ともだちの ねこ です。',translation:'То — кошка друга.'}],
      exercises:[{id:'starter-possessive-no-1',type:'choice',prompt:'Как перевести «私の本»?',options:['моя книга','книга друга','я и книга'],answerIndex:0,feedback:'私 — я, の связывает владельца и предмет.'},{id:'starter-possessive-no-2',type:'choice',prompt:'Что означает «友達の猫»?',options:['друг кошки','кошка друга','тоже кошка'],answerIndex:1,feedback:'友達 — друг, 猫 — кошка; порядок — владелец, затем предмет.'}],
      sources:[{kind:'local',locator:'МАТЕРИАЛ/TaeKim/TaeKim_RU.zip!TaeKimJapaneseGuideRu-master/particles3.html',status:'license_unverified'}]
    },
    {
      id:'starter-polite-verbs', title:'Вежливые действия с ます', goal:'Распознавать вежливые формы действий в настоящем и будущем.', prerequisites:['starter-possessive-no'],
      explanation:'Формы на ます вежливо обозначают действие. По контексту они могут относиться к настоящему или будущему; точное время зависит от ситуации.',
      grammar:['ます: вежливая форма действия'], vocabulary:['食べます（たべます）— ем / буду есть','飲みます（のみます）— пью / буду пить'],
      examples:[{japanese:'食べます。',reading:'たべます。',translation:'Ем / буду есть.'},{japanese:'飲みます。',reading:'のみます。',translation:'Пью / буду пить.'}],
      exercises:[{id:'starter-polite-verbs-1',type:'choice',prompt:'Какое выражение означает «пью / буду пить»?',options:['飲みます。','食べます。','飲みません。'],answerIndex:0,feedback:'飲みます — вежливая форма «пью / буду пить».'},{id:'starter-polite-verbs-2',type:'choice',prompt:'Как перевести «食べます。» без дополнительного контекста?',options:['Ем / буду есть.','Не ем.','Это еда?'],answerIndex:0,feedback:'食べます выражает вежливую форму действия «есть».'}],
      sources:[{kind:'local',locator:'МАТЕРИАЛ/TaeKim/TaeKim_RU.zip!TaeKimJapaneseGuideRu-master/polite.html',status:'license_unverified'}]
    },
    {
      id:'starter-object-wo', title:'Прямой объект с を', goal:'Понимать, на что направлено действие.', prerequisites:['starter-polite-verbs'],
      explanation:'を обозначает прямой объект действия и читается «о». Существительное с を обычно стоит перед глаголом.',
      grammar:['を: прямой объект'], vocabulary:['水（みず）— вода','本（ほん）— книга','読みます（よみます）— читаю / буду читать'],
      examples:[{japanese:'水を飲みます。',reading:'みずを のみます。',translation:'Пью / буду пить воду.'},{japanese:'本を読みます。',reading:'ほんを よみます。',translation:'Читаю / буду читать книгу.'}],
      exercises:[{id:'starter-object-wo-1',type:'choice',prompt:'Что является объектом действия в «本を読みます。»?',options:['Книга.','Вода.','Кошка.'],answerIndex:0,feedback:'本を обозначает книгу как объект чтения.'},{id:'starter-object-wo-2',type:'choice',prompt:'Какое предложение означает «Пью воду»?',options:['水を飲みます。','本を読みます。','水ですか。'],answerIndex:0,feedback:'水を飲みます — «пью воду».'}],
      sources:[{kind:'local',locator:'МАТЕРИАЛ/TaeKim/TaeKim_RU.zip!TaeKimJapaneseGuideRu-master/particles2.html',status:'license_unverified'}]
    },
    {
      id:'starter-verb-negative', title:'Отрицание действия с ません', goal:'Различать действие и вежливое отрицание действия.', prerequisites:['starter-object-wo'],
      explanation:'В вежливой отрицательной форме глагола вместо ます используется ません. Контекст определяет, относится ли речь к настоящему или будущему.',
      grammar:['ません: вежливое отрицание действия'], vocabulary:['読みません（よみません）— не читаю / не буду читать','飲みません（のみません）— не пью / не буду пить'],
      examples:[{japanese:'本を読みません。',reading:'ほんを よみません。',translation:'Не читаю / не буду читать книгу.'},{japanese:'水を飲みません。',reading:'みずを のみません。',translation:'Не пью / не буду пить воду.'}],
      exercises:[{id:'starter-verb-negative-1',type:'choice',prompt:'Какое предложение означает «Не пью воду»?',options:['水を飲みません。','水を飲みます。','本を読みます。'],answerIndex:0,feedback:'飲みません — вежливое отрицание действия «пить».'},{id:'starter-verb-negative-2',type:'choice',prompt:'Какая форма выражает отрицание действия?',options:['読みません','読みます','本です'],answerIndex:0,feedback:'Окончание ません показывает отрицательную вежливую форму.'}],
      sources:[{kind:'local',locator:'МАТЕРИАЛ/TaeKim/TaeKim_RU.zip!TaeKimJapaneseGuideRu-master/polite.html',status:'license_unverified'}]
    },
    {
      id:'starter-time-ni', title:'Время действия с に', goal:'Понимать простые фразы с указанным временем на часах.', prerequisites:['starter-verb-negative'],
      explanation:'После конкретного времени на часах に обозначает время действия. Некоторые другие выражения времени употребляются без に.',
      grammar:['время на часах + に'], vocabulary:['七時（しちじ）— семь часов','八時（はちじ）— восемь часов','起きます（おきます）— встаю / встану'],
      examples:[{japanese:'七時に起きます。',reading:'しちじに おきます。',translation:'Встаю / встану в семь часов.'},{japanese:'八時に本を読みます。',reading:'はちじに ほんを よみます。',translation:'Читаю / буду читать книгу в восемь часов.'}],
      exercises:[{id:'starter-time-ni-1',type:'choice',prompt:'Когда происходит действие в «七時に起きます。»?',options:['В семь часов.','В восемь часов.','Время не указано.'],answerIndex:0,feedback:'七時（しちじ）に — в семь часов.'},{id:'starter-time-ni-2',type:'choice',prompt:'Что происходит в «八時に本を読みます。»?',options:['Читаю книгу в восемь.','Пью воду в семь.','Не читаю книгу.'],answerIndex:0,feedback:'八時 — восемь часов, 本を読みます — читаю книгу.'}],
      sources:[{kind:'local',locator:'МАТЕРИАЛ/TaeKim/TaeKim_RU.zip!TaeKimJapaneseGuideRu-master/particles2.html',status:'license_unverified'}]
    }
  ]
};

export function getCurriculum() { return structuredClone(curriculum); }
