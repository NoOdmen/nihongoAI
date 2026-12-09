import { getLocationQuestionLessons } from './curriculum-location-questions.mjs';
import { getCountingDurationLessons } from './curriculum-counting-duration.mjs';
import { getComparisonPastLessons } from './curriculum-comparison-past.mjs';
import { getUnderstandingLessons } from './curriculum-understanding.mjs';
import { getIntroductionLessons } from './curriculum-introduction.mjs';
import { getDemonstrativeLessons } from './curriculum-demonstratives.mjs';
import { getTimeCalendarLessons } from './curriculum-time-calendar.mjs';
import { getTravelMeetingLessons } from './curriculum-travel-meeting.mjs';
import { getTeConjugationLessons } from './curriculum-te-conjugation.mjs';
import { getFoundationalGaps } from './curriculum-foundational-gaps.mjs';
import { getRegisterLessons } from './curriculum-register.mjs';
import { getInferenceLessons } from './curriculum-inference.mjs';
import { getReadingDiscourseLessons } from './curriculum-reading-discourse.mjs';
import { getArgumentLessons } from './curriculum-argument.mjs';
import { getNuanceLessons } from './curriculum-nuance.mjs';
import { getContextLessons } from './curriculum-context.mjs';
import { getDiscourseLessons } from './curriculum-discourse.mjs';
import { getCommunicationLessons } from './curriculum-communication.mjs';
import { getConditionLessons } from './curriculum-conditions.mjs';
import { getExperienceLessons } from './curriculum-experience.mjs';
import { getPlacesLessons } from './curriculum-places.mjs';
import { getDescriptionLessons } from './curriculum-description.mjs';
import { getQuantityLessons } from './curriculum-quantity.mjs';
import { getActionLessons } from './curriculum-actions.mjs';
import { getSequenceLessons } from './curriculum-sequence.mjs';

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
      explanation:'В этих примерах も заменяет тематическую частицу は и добавляет значение «тоже»: утверждение относится и к названному предмету.',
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
    },
    {
      id:'starter-polite-past', title:'Прошедшее действие с ました', goal:'Различать вежливое прошедшее и непрошедшее действие.', prerequisites:['starter-time-ni'],
      explanation:'В вежливой форме глагола ました обозначает прошедшее действие. Форма на ます сама по себе может обозначать настоящее или будущее.',
      grammar:['ました: вежливое прошедшее действие'], vocabulary:['昨日（きのう）— вчера','読みました（よみました）— читал / прочитал','飲みました（のみました）— пил / выпил'],
      examples:[{japanese:'昨日、本を読みました。',reading:'きのう、ほんを よみました。',translation:'Вчера я читал книгу.'},{japanese:'七時に水を飲みました。',reading:'しちじに みずを のみました。',translation:'В семь часов я выпил воду.'}],
      exercises:[{id:'starter-polite-past-1',type:'choice',prompt:'Какое предложение означает «Вчера я читал книгу»?',options:['昨日、本を読みます。','昨日、本を読みました。','昨日、本を読みませんでした。'],answerIndex:1,feedback:'読みました — вежливая прошедшая форма действия «читать».'},{id:'starter-polite-past-2',type:'choice',prompt:'Что сообщает «七時に水を飲みました。»?',options:['Я выпил воду в семь часов.','Я не пил воду в семь часов.','Я выпью воду в семь часов.'],answerIndex:0,feedback:'飲みました указывает на прошедшее действие.'}],
      sources:[{kind:'local',locator:'МАТЕРИАЛ/TaeKim/TaeKim_RU.zip!TaeKimJapaneseGuideRu-master/polite.html',status:'license_unverified'}]
    },
    {
      id:'starter-past-negative', title:'Прошедшее отрицание с ませんでした', goal:'Распознавать вежливое отрицание прошедшего действия.', prerequisites:['starter-polite-past'],
      explanation:'Вежливая отрицательная форма прошедшего действия оканчивается на ませんでした. Она отличается от ません — непрошедшего отрицания.',
      grammar:['ませんでした: вежливое прошедшее отрицание'], vocabulary:['読みませんでした（よみませんでした）— не читал','飲みませんでした（のみませんでした）— не пил'],
      examples:[{japanese:'昨日、本を読みませんでした。',reading:'きのう、ほんを よみませんでした。',translation:'Вчера я не читал книгу.'},{japanese:'七時に水を飲みませんでした。',reading:'しちじに みずを のみませんでした。',translation:'В семь часов я не пил воду.'}],
      exercises:[{id:'starter-past-negative-1',type:'choice',prompt:'Как сказать «Вчера я не читал книгу»?',options:['昨日、本を読みませんでした。','昨日、本を読みました。','本を読みません。'],answerIndex:0,feedback:'読みませんでした выражает вежливое отрицание прошедшего действия.'},{id:'starter-past-negative-2',type:'choice',prompt:'Какое отличие у 飲みませんでした по сравнению с 飲みません?',options:['Отрицание относится к прошлому.','Это утверждение о будущем.','Оно обозначает книгу.'],answerIndex:0,feedback:'ませんでした — прошедшее отрицание; ません — непрошедшее.'}],
      sources:[{kind:'local',locator:'МАТЕРИАЛ/TaeKim/TaeKim_RU.zip!TaeKimJapaneseGuideRu-master/polite.html',status:'license_unverified'}]
    },
    {
      id:'starter-past-question', title:'Вопрос о прошедшем действии', goal:'Понимать вежливые вопросы о прошедшем и краткие ответы.', prerequisites:['starter-past-negative'],
      explanation:'После вежливой прошедшей формы глагола か оформляет вопрос. В кратком ответе глагол может повторяться в утвердительной или отрицательной форме.',
      grammar:['ましたか: вежливый вопрос о прошлом'], vocabulary:['はい — да','いいえ — нет','昨日（きのう）— вчера'],
      examples:[{japanese:'昨日、本を読みましたか。はい、読みました。',reading:'きのう、ほんを よみましたか。はい、よみました。',translation:'Вы вчера читали книгу? Да, читал.'},{japanese:'水を飲みましたか。いいえ、飲みませんでした。',reading:'みずを のみましたか。いいえ、のみませんでした。',translation:'Вы пили воду? Нет, не пил.'}],
      exercises:[{id:'starter-past-question-1',type:'choice',prompt:'Как спросить «Вы вчера читали книгу»?',options:['昨日、本を読みましたか。','昨日、本を読みませんでした。','本を読みます。'],answerIndex:0,feedback:'か после 読みました оформляет вопрос о прошлом.'},{id:'starter-past-question-2',type:'choice',prompt:'Выберите отрицательный ответ на «水を飲みましたか。»',options:['はい、飲みました。','いいえ、飲みませんでした。','水を飲みます。'],answerIndex:1,feedback:'いいえ и 飲みませんでした дают отрицательный ответ о прошлом.'}],
      sources:[{kind:'local',locator:'МАТЕРИАЛ/TaeKim/TaeKim_RU.zip!TaeKimJapaneseGuideRu-master/polite.html',status:'license_unverified'},{kind:'local',locator:'МАТЕРИАЛ/TaeKim/TaeKim_RU.zip!TaeKimJapaneseGuideRu-master/question.html',status:'license_unverified'}]
    },
    {
      id:'starter-polite-request',title:'Вежливая просьба с てください',goal:'Понимать просьбу выполнить действие.',prerequisites:['starter-past-question'],
      explanation:'К форме глагола на て или で можно добавить ください: получается вежливая просьба. Например, 食べる → 食べて и 飲む → 飲んで; образование формы зависит от глагола.',
      grammar:['〜てください: просьба'],vocabulary:['食べてください（たべてください）— пожалуйста, ешьте','飲んでください（のんでください）— пожалуйста, пейте'],
      examples:[{japanese:'水を飲んでください。',reading:'みずを のんでください。',translation:'Пожалуйста, пейте воду.'},{japanese:'これを食べてください。',reading:'これを たべてください。',translation:'Пожалуйста, съешьте это.'}],
      exercises:[{id:'starter-polite-request-1',type:'choice',prompt:'Как попросить: «Пожалуйста, пейте воду»?',options:['水を飲みました。','水を飲んでください。','水を飲んでもいいですか。'],answerIndex:1,feedback:'飲んでください — просьба выпить или пить.'},{id:'starter-polite-request-2',type:'choice',prompt:'Что означает «これを食べてください。»?',options:['Пожалуйста, съешьте это.','Можно мне съесть это?','Я не ел это.'],answerIndex:0,feedback:'食べてください выражает просьбу.'}],
      sources:[{kind:'local',locator:'МАТЕРИАЛ/TaeKim/TaeKim_RU.zip!TaeKimJapaneseGuideRu-master/requests.html',status:'license_unverified'}]
    },
    {
      id:'starter-permission',title:'Спросить разрешение: てもいいですか',goal:'Отличать просьбу о разрешении от просьбы к собеседнику.',prerequisites:['starter-polite-request'],
      explanation:'Форма глагола на て или で + もいいですか вежливо спрашивает, разрешено ли действие. Кто именно будет действовать, определяется контекстом.',
      grammar:['〜てもいいですか: вопрос о разрешении'],vocabulary:['飲んでもいいですか（のんでもいいですか）— можно выпить?','読んでもいいですか（よんでもいいですか）— можно прочитать?'],
      examples:[{japanese:'水を飲んでもいいですか。',reading:'みずを のんでもいいですか。',translation:'Можно мне выпить воды?'},{japanese:'この本を読んでもいいですか。',reading:'この ほんを よんでもいいですか。',translation:'Можно мне прочитать эту книгу?'}],
      exercises:[{id:'starter-permission-1',type:'choice',prompt:'Как спросить разрешения выпить воды?',options:['水を飲んでください。','水を飲んでもいいですか。','水を飲みました。'],answerIndex:1,feedback:'飲んでもいいですか спрашивает разрешение; 飲んでください — просьба к собеседнику.'},{id:'starter-permission-2',type:'choice',prompt:'Что означает «この本を読んでもいいですか。»?',options:['Можно мне прочитать эту книгу?','Пожалуйста, прочитайте эту книгу.','Я не читал эту книгу.'],answerIndex:0,feedback:'読んでもいいですか — вопрос о разрешении прочитать.'}],
      sources:[{kind:'local',locator:'МАТЕРИАЛ/TaeKim/TaeKim_RU.zip!TaeKimJapaneseGuideRu-master/haveto.html',status:'license_unverified'}]
    },
    {
      id:'starter-shop-question',title:'В магазине: сколько стоит?',goal:'Задать вежливый вопрос о цене предмета.',prerequisites:['starter-permission'],
      explanation:'В магазине いくらですか спрашивает цену. この ставится перед существительным; これ употребляется самостоятельно.',
      grammar:['いくらですか: вопрос о цене','この + существительное'],vocabulary:['いくら — сколько (о цене)','この — этот / эта перед существительным','本（ほん）— книга'],
      examples:[{japanese:'この本はいくらですか。',reading:'この ほんは いくらですか。',translation:'Сколько стоит эта книга?'},{japanese:'これはいくらですか。',reading:'これは いくらですか。',translation:'Сколько это стоит?'}],
      exercises:[{id:'starter-shop-question-1',type:'choice',prompt:'Как спросить «Сколько стоит эта книга»?',options:['この本はいくらですか。','この本を読んでください。','この本を読みました。'],answerIndex:0,feedback:'いくらですか задаёт вопрос о цене.'},{id:'starter-shop-question-2',type:'choice',prompt:'Как перевести «これはいくらですか。»?',options:['Можно мне прочитать это?','Сколько это стоит?','Пожалуйста, съешьте это.'],answerIndex:1,feedback:'Это вопрос о цене указанного предмета.'}],
      sources:[{kind:'local',locator:'МАТЕРИАЛ/TaeKim/TaeKim_RU.zip!TaeKimJapaneseGuideRu-master/question.html',status:'license_unverified'},{kind:'local',locator:'МАТЕРИАЛ/TaeKim/TaeKim_RU.zip!TaeKimJapaneseGuideRu-master/windex.html',status:'license_unverified'},{kind:'public',locator:'https://www.irodori.jpf.go.jp/assets/data/starter/pdf/X_L16.pdf#page=22',status:'reference_only'}]
    }
  ]
};

const chapters = [
  {id:'sentences',title:'Простые высказывания',lessonIds:['starter-topic-copula','starter-negative-copula','starter-question-ka','starter-also-mo','starter-possessive-no']},
  {id:'demonstratives',title:'Указания и выбор',lessonIds:['starter-point-object','starter-point-noun','starter-ellipsis-no','starter-point-place','starter-choice-dochira','starter-alternative-identification']},
  {id:'introduction',title:'Знакомство и ориентирование',lessonIds:['starter-self-introduction','starter-origin-organization','starter-introduce-person','starter-ask-age','starter-polite-direction','starter-price-yen']},
  {id:'actions',title:'Действия и время',lessonIds:['starter-polite-verbs','starter-object-wo','starter-verb-negative','starter-time-ni']},
  {id:'past',title:'Прошедшие действия',lessonIds:['starter-polite-past','starter-past-negative','starter-past-question']},
  {id:'requests',title:'Просьбы и вопросы',lessonIds:['starter-polite-request','starter-permission','starter-shop-question']},
  {id:'places',title:'Места и перемещение',lessonIds:['starter-place-existence','starter-person-existence','starter-location','starter-destination','starter-place-action','starter-from-to','starter-invitation']},
  {id:'location-questions',title:'Спросить о месте и наличии',lessonIds:['starter-ask-object-location','starter-ask-person-location','starter-existence-question','starter-relative-positions','starter-who-what-location']},
  {id:'travel-meeting',title:'Договориться о поездке',lessonIds:['starter-transport-de','starter-companion-to','starter-invite-masenka','starter-weekday-range']},
  {id:'time-calendar',title:'Время, дни и даты',lessonIds:['starter-minute-readings','starter-clock-minutes','starter-weekday-tue-sat','starter-hours-range','starter-calendar-special']},
  {id:'description',title:'Признаки и предпочтения',lessonIds:['starter-means-de','starter-give-receive','starter-i-adjective','starter-na-adjective','starter-adjective-noun','starter-like','starter-reason-kara']},
  {id:'understanding',title:'Понимание, умения и наличие',lessonIds:['starter-understand-ga','starter-noun-ability','starter-skill-jouzu','starter-dislike-kirai','starter-possess-arimasu']},
  {id:'quantity',title:'Количество, время и сравнение',lessonIds:['starter-counter-general','starter-counter-people','starter-counter-flat','starter-frequency','starter-travel-time','starter-noun-past','starter-adjective-past','starter-comparison']},
  {id:'counting-duration',title:'Счёт и длительность',lessonIds:['starter-counter-hon','starter-counter-satsu','starter-counter-hiki','starter-duration-hours','starter-duration-weeks']},
  {id:'comparison-past',title:'Вчера и сравнение вариантов',lessonIds:['starter-i-past-negative','starter-na-past-negative','starter-which-comparison','starter-houga-comparison','starter-group-superlative']},
  {id:'intentions',title:'Желания и действия',lessonIds:['starter-want-object','starter-want-action','starter-purpose-motion','starter-te-form','starter-prohibition','starter-progressive']},
  {id:'te-conjugation',title:'Как образовать て-форму',lessonIds:['starter-te-ichidan','starter-te-u-tsu-ru','starter-te-mu-bu-nu','starter-te-ku-gu','starter-te-su-irregular']},
  {id:'sequence',title:'Порядок действий и возможности',lessonIds:['starter-connect-actions','starter-after-tekara','starter-obligation','starter-no-need','starter-ability-koto','starter-before-maeni']},
  {id:'experience',title:'Опыт, изменения и мнения',lessonIds:['starter-experience','starter-tari-list','starter-become','starter-plain-polite','starter-opinion','starter-quoted-speech','starter-plain-adjectives','starter-plain-noun','starter-deshou-confirm']},
  {id:'conditions',title:'Уточнение, время и условия',lessonIds:['starter-relative-clause','starter-toki-before','starter-toki-after','starter-condition-to','starter-favor-kureru','starter-condition-tara','starter-even-if','starter-favor-ageru']},
  {id:'communication',title:'Объяснения, планы и взаимодействие',lessonIds:['next-explanation','next-polite-favor','next-advice','next-intention','next-simultaneous','next-new-ability','next-favor-morau']},
  {id:'discourse',title:'Причины и связная речь',lessonIds:['continuation-reason-node','continuation-contrast-keredo','continuation-reasons-shi','continuation-unexpected-noni','continuation-habit-you-ni','continuation-appearance-sou']},
  {id:'context',title:'Сообщения, решения и подготовка',lessonIds:['continuation-reported-source','continuation-decide-koto','continuation-arranged-koto','continuation-report-instruction','continuation-prepare-oku','continuation-regret-shimau']},
  {id:'nuance',title:'Повторение, причины и уточнения',lessonIds:['continuation-every-time','continuation-purpose-tame','continuation-while-uchi','continuation-thanks-okage','continuation-cause-sei','continuation-not-necessarily']},
  {id:'argument',title:'Условия, оговорки и сравнение',lessonIds:['continuation-concession-monono','continuation-depending-oujite','continuation-even-assuming','continuation-as-long-kagiri','continuation-compared-kurabete']},
  {id:'reading-discourse',title:'Чтение и структура сообщения',lessonIds:['continuation-topic-tsuite','continuation-contrast-ippou','continuation-basis-kotokara','continuation-after-consideration','continuation-range-watatte']},
  {id:'inference',title:'Уверенность и вывод',lessonIds:['continuation-possibility-kamo','continuation-expectation-hazu','continuation-certainty-kimatte','continuation-inference-wake','continuation-unlikely-souni']},
  {id:'register',title:'Официальные сообщения',lessonIds:['continuation-formal-topic','continuation-formal-setting','continuation-formal-occasion','continuation-formal-basis','continuation-formal-medium']},
];
export function getCurriculum() {
  const course=structuredClone(curriculum);
  course.lessons.push(...getPlacesLessons());
  course.lessons.push(...getDescriptionLessons());
  course.lessons.push(...getQuantityLessons());
  course.lessons.push(...getActionLessons());
  course.lessons.push(...getSequenceLessons());
  course.lessons.push(...getExperienceLessons());
  course.lessons.push(...getConditionLessons());
  course.lessons.push(...getCommunicationLessons());
  course.lessons.push(...getDiscourseLessons());
  course.lessons.push(...getContextLessons());
  course.lessons.push(...getNuanceLessons());
  course.lessons.push(...getArgumentLessons());
  course.lessons.push(...getReadingDiscourseLessons());
  course.lessons.push(...getInferenceLessons());
  course.lessons.push(...getRegisterLessons());
  course.lessons.push(...getFoundationalGaps());
  course.lessons.push(...getTeConjugationLessons());
  course.lessons.push(...getTravelMeetingLessons());
  course.lessons.push(...getTimeCalendarLessons());
  course.lessons.push(...getDemonstrativeLessons());
  course.lessons.push(...getIntroductionLessons());
  course.lessons.push(...getUnderstandingLessons());
  course.lessons.push(...getComparisonPastLessons());
  course.lessons.push(...getCountingDurationLessons());
  course.lessons.push(...getLocationQuestionLessons());
  const lookup=new Map();
  for(const chapter of chapters) for(const id of chapter.lessonIds) {
    if(lookup.has(id)) throw new Error('Duplicate chapter lesson');
    lookup.set(id,chapter.id);
  }
  for(const lesson of course.lessons) {
    if(!lookup.has(lesson.id)) throw new Error('Lesson without chapter');
    lesson.chapterId=lookup.get(lesson.id);
  }
  course.chapters=chapters.map(({id,title})=>({id,title}));
  return course;
}
