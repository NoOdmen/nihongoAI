import { foundationsCheckpoint } from './diagnostics-foundations-checkpoint.mjs';
import { orderListening } from './diagnostics-order-listening.mjs';
import { longReadingDiagnostic } from './diagnostics-long-reading.mjs';
import { DatabaseSync } from 'node:sqlite';
import { gradeCourseInput } from './course-grading.mjs';

const diagnostic = {
  id:'starter-skills', version:'1', title:'Проверка начальных навыков',
  coverage:'Пять отдельных навыков начальной программы. Это не определение уровня JLPT и не диагностика 12 глав Minna; соответствие главам не установлено. Авторские задания ожидают лингвистической проверки.',
  items:[
    {id:'topic',skill:'Тема и утверждение',lessonId:'starter-topic-copula',prompt:'Как перевести «これは水です。»?',options:['Это вода.','Это кошка.','Это вода?'],answer:'Это вода.',feedback:'水（みず） — вода; です оформляет вежливое утверждение.'},
    {id:'negative',skill:'Отрицание',lessonId:'starter-negative-copula',prompt:'Что означает «これは猫ではありません。»?',options:['Это кошка.','Это не кошка.','Это кошка?'],answer:'Это не кошка.',feedback:'ではありません выражает вежливое отрицание.'},
    {id:'question',skill:'Вопрос с か',lessonId:'starter-question-ka',prompt:'Какая фраза означает «Это книга?»?',options:['これは本です。','これは本ではありません。','これは本ですか。'],answer:'これは本ですか。',feedback:'В этом вопросе か стоит после です.'},
    {id:'also',skill:'Частица も',lessonId:'starter-also-mo',prompt:'これは水です。それも水です。 Что сообщает второе предложение?',options:['То тоже вода.','То не вода.','То вода?'],answer:'То тоже вода.',feedback:'も добавляет значение «тоже».'},
    {id:'possession',skill:'Связь с の',lessonId:'starter-possessive-no',prompt:'Как перевести «友達の本»?',options:['друг книги','книга друга','тоже книга'],answer:'книга друга',feedback:'友達 — друг, 本 — книга; の связывает владельца и предмет.'}
  ]
};

const minna79 = {
  id:'minna-7-9-skills',version:'1',title:'Дополнительная проверка: темы Minna 7–9',
  coverage:'Семь авторских заданий с выбором ответа по отдельным темам, связанным с Minna 7–9. Это не полная проверка глав и не определение уровня JLPT. Чтение связных текстов, аудирование, письменная и устная речь здесь не проверяются; задания ожидают лингвистической проверки.',
  items:[
    {id:'means',skill:'Средство действия с で',lessonId:'starter-means-de',prompt:'В «公園で日本語で話します» что обозначают две частицы で?',options:['Сначала язык, затем место.','Сначала место, затем язык.','Обе обозначают направление.'],answer:'Сначала место, затем язык.',feedback:'公園で обозначает место действия, 日本語で — язык речи.'},
    {id:'give',skill:'Передача с あげます',lessonId:'starter-give-receive',prompt:'Что означает «友達に本をあげます»?',options:['Получаю книгу от друга.','Читаю книгу друга.','Даю книгу другу.'],answer:'Даю книгу другу.',feedback:'あげます обозначает передачу другому человеку.'},
    {id:'receive',skill:'Получение с もらいます',lessonId:'starter-give-receive',prompt:'Что означает «友達に本をもらいます»?',options:['Даю книгу другу.','Получаю книгу от друга.','Читаю книгу друга.'],answer:'Получаю книгу от друга.',feedback:'もらいます обозначает получение.'},
    {id:'iadj',skill:'い-прилагательное',lessonId:'starter-i-adjective',prompt:'Какое выражение означает «книга интересная»?',options:['本はおもしろくないです。','本はおもしろいです。','本は静かです。'],answer:'本はおもしろいです。',feedback:'おもしろい — интересный; おもしろくない выражает отрицание.'},
    {id:'naadj',skill:'な-прилагательное',lessonId:'starter-na-adjective',prompt:'Какое выражение означает «комната тихая»?',options:['部屋は静かではありません。','部屋はおもしろいです。','部屋は静かです。'],answer:'部屋は静かです。',feedback:'静かです — вежливое утверждение «тихо».'},
    {id:'like',skill:'Нравится с が',lessonId:'starter-like',prompt:'Как выразить «мне нравится японский язык»?',options:['日本語が好きではありません。','日本語が好きです。','日本語を勉強します。'],answer:'日本語が好きです。',feedback:'好きです выражает симпатию; が отмечает то, что нравится.'},
    {id:'reason',skill:'Причина с から',lessonId:'starter-reason-kara',prompt:'Какую роль играет から в «忙しいですから、行きません»?',options:['Обозначает вопрос.','Обозначает причину.','Обозначает получателя.'],answer:'Обозначает причину.',feedback:'から связывает причину с последующим результатом.'}
  ]
};
const minna1112 = {
  id:'minna-11-12-skills',version:'1',title:'Дополнительная проверка: темы Minna 11–12',
  coverage:'Восемь авторских заданий с выбором ответа по отдельным темам Minna 11–12. Другие счётные слова, отрицательные прошедшие формы прилагательных, вопросы о сравнении, связное чтение, аудирование, самостоятельное письмо и устная речь не проверяются. Это не полная проверка глав и не оценка JLPT; задания ожидают лингвистической проверки.',
  items:[
    {id:'general-count',skill:'Общий счёт つ',lessonId:'starter-counter-general',prompt:'Сколько мандаринов в «みかんをふたつ買います»?',options:['Один.','Два.','Три.'],answer:'Два.',feedback:'ふたつ обозначает две штуки.'},
    {id:'people-count',skill:'Счёт людей',lessonId:'starter-counter-people',prompt:'Как читается 二人 в значении «два человека»?',options:['ひとり','にまい','ふたり'],answer:'ふたり',feedback:'二人 в этом значении читается ふたり.'},
    {id:'flat-count',skill:'Счёт плоских предметов',lessonId:'starter-counter-flat',prompt:'Как сказать «один лист бумаги»?',options:['紙を一枚','紙を二枚','紙を一人'],answer:'紙を一枚',feedback:'一枚 используется для одного плоского предмета.'},
    {id:'frequency',skill:'Частота',lessonId:'starter-frequency',prompt:'Что означает 週に二回?',options:['Раз в неделю.','Два дня в неделю.','Дважды в неделю.'],answer:'Дважды в неделю.',feedback:'二回 считает два случая, а 週に задаёт период.'},
    {id:'duration',skill:'Длительность пути',lessonId:'starter-travel-time',prompt:'Сколько длится путь в «駅まで二十分歩きます»?',options:['Двадцать минут.','Десять минут.','Два часа.'],answer:'Двадцать минут.',feedback:'二十分 в этом примере — двадцать минут.'},
    {id:'noun-past',skill:'Прошедшее с существительным',lessonId:'starter-noun-past',prompt:'Как сказать «Не был студентом»?',options:['学生です。','学生ではありませんでした。','学生でした。'],answer:'学生ではありませんでした。',feedback:'ではありませんでした выражает вежливое отрицание в прошлом.'},
    {id:'adjective-past',skill:'Прошедшее с прилагательным',lessonId:'starter-adjective-past',prompt:'Как сказать «В комнате было тихо»?',options:['部屋は静かです。','部屋は静かではありません。','部屋は静かでした。'],answer:'部屋は静かでした。',feedback:'静かでした выражает прошедший признак.'},
    {id:'comparison',skill:'Сравнение с より',lessonId:'starter-comparison',prompt:'В «この本はその本より高いです» какая книга дороже?',options:['Та книга.','Эта книга.','Цена одинаковая.'],answer:'Эта книга.',feedback:'В AはBより高い сравнивается A, и A дороже B.'}
  ]
};
const minnaEarly = {
  id:'minna-1-6-10-skills',version:'1',title:'Дополнительная проверка: темы Minna 1–6 и 10',
  coverage:'Восемь авторских заданий с выбором ответа по отдельным темам Minna 1–6 и 10. Уроки в рекомендациях дают близкую основу и могут не охватывать всю проверяемую ситуацию. Возраст, полный ряд указательных слов, этажи и организации, дни недели и даты, приглашение с ませんか, связное чтение, аудирование, самостоятельное письмо и устная речь не проверяются. Это не полная проверка глав и не оценка JLPT; задания ожидают лингвистической проверки.',
  items:[
    {id:'introduction',skill:'Представление себя',lessonId:'starter-topic-copula',prompt:'В представлении «わたしは学生です» что говорится о говорящем?',options:['Он преподаватель.','Он студент.','Он спрашивает о студенте.'],answer:'Он студент.',feedback:'わたしは学生です — «я студент»; は обозначает тему, です оформляет утверждение.'},
    {id:'demonstrative',skill:'Указание на предмет',lessonId:'starter-shop-question',prompt:'Что означает この本 в вопросе «この本はいくらですか»?',options:['Та книга.','Какая книга.','Эта книга.'],answer:'Эта книга.',feedback:'この стоит перед существительным и указывает на близкий к говорящему предмет.'},
    {id:'yen-price',skill:'Цена в иенах',lessonId:'starter-shop-question',prompt:'На вопрос о цене продавец ответил «500円です». Сколько стоит предмет?',options:['500 иен.','500 минут.','Пять иен.'],answer:'500 иен.',feedback:'円 обозначает иены; число перед ним — цена в иенах.'},
    {id:'half-hour',skill:'Время на часах',lessonId:'starter-time-ni',prompt:'Во сколько начинается встреча, если сказано «七時半に会います»?',options:['В семь часов.','В половине восьмого.','В половине седьмого.'],answer:'В половине восьмого.',feedback:'七時半 — семь часов тридцать минут; に отмечает время действия.'},
    {id:'transport',skill:'Средство передвижения',lessonId:'starter-means-de',prompt:'Как добираются в «電車で学校へ行きます»?',options:['Пешком.','На автобусе.','На поезде.'],answer:'На поезде.',feedback:'電車で обозначает средство передвижения: на поезде.'},
    {id:'companion',skill:'Спутник действия',lessonId:'starter-invitation',prompt:'Что означает «友達と公園へ行きます»?',options:['Иду с другом в парк.','Иду к другу из парка.','Друг не идёт в парк.'],answer:'Иду с другом в парк.',feedback:'友達と здесь означает «с другом», 公園へ — направление в парк.'},
    {id:'action-question',skill:'Вопрос о действии',lessonId:'starter-object-wo',prompt:'О чём спрашивают в «何を読みますか»?',options:['Когда читают?','Что читают?','Где читают?'],answer:'Что читают?',feedback:'何を спрашивает об объекте действия; 読みますか задаёт вопрос о чтении.'},
    {id:'location-question',skill:'Вопрос о местонахождении',lessonId:'starter-location',prompt:'На вопрос «本はどこですか» ответили «机の下です». Где книга?',options:['На столе.','Рядом со столом.','Под столом.'],answer:'Под столом.',feedback:'どこ спрашивает о месте, 机の下 — под столом.'}
  ]
};
const writingTransfer = {
 id:'starter-transfer-writing',version:'1',title:'Самостоятельные ответы: начальные конструкции',
 coverage:'Семь авторских заданий с письменным вводом в новых ситуациях. Проверяются только явно заданные варианты и известные ошибки; иные ответы требуют проверки и не уменьшают число верных среди оценённых. Устная речь, аудирование и полноценное владение языком не проверяются; это не оценка JLPT. Задания ожидают лингвистической проверки.',
 items:[
  {id:'question',type:'input',skill:'Вежливый вопрос',lessonId:'starter-question-ka',prompt:'Спросите вежливо: «То — вода?». Используйте それ、水 и конструкцию は…ですか.',accepted:['それは水ですか','それはみずですか'],errors:[{answers:['それは水です','それはみずです'],feedback:'Для вопроса добавьте か после です.'}],feedback:'は отмечает тему, а ですか оформляет вежливый вопрос.'},
  {id:'object',type:'input',skill:'Объект действия',lessonId:'starter-object-wo',prompt:'Напишите: «Ем яблоко». Используйте りんご、食べます и частицу を.',accepted:['りんごを食べます','りんごをたべます'],errors:[{answers:['りんご食べます','りんごたべます','りんごが食べます','りんごがたべます'],feedback:'Отметьте яблоко как объект действия частицей を.'}],feedback:'を отмечает яблоко как объект действия.'},
  {id:'time',type:'input',skill:'Время действия',lessonId:'starter-time-ni',prompt:'Напишите: «Встаю в восемь часов». Используйте 八時、起きます и частицу に.',accepted:['八時に起きます','はちじにおきます','八時におきます','はちじに起きます','私は八時に起きます','私ははちじにおきます','私は八時におきます','私ははちじに起きます','わたしは八時に起きます','わたしははちじにおきます','わたしは八時におきます','わたしははちじに起きます'],errors:[{answers:['八時起きます','はちじおきます'],feedback:'В этом задании отметьте точное время частицей に.'}],feedback:'に отмечает точное время действия.'},
  {id:'negative',type:'input',skill:'Отрицание действия',lessonId:'starter-verb-negative',prompt:'Напишите вежливо: «Не ем яблоко». Используйте りんご、食べる и отрицание на ません.',accepted:['りんごを食べません','りんごをたべません'],errors:[{answers:['りんごを食べます','りんごをたべます'],feedback:'ます утверждает действие; здесь требуется отрицание ません.'}],feedback:'食べません — вежливое отрицание действия.'},
  {id:'location',type:'input',skill:'Местонахождение',lessonId:'starter-place-existence',prompt:'Напишите: «В комнате есть книга». Используйте 部屋、本 и конструкцию に…が…あります.',accepted:['部屋に本があります','へやにほんがあります','部屋にほんがあります','へやに本があります'],errors:[{answers:['部屋で本があります','へやでほんがあります'],feedback:'Для места нахождения с あります используйте に.'}],feedback:'に отмечает место нахождения, が — предмет в этой модели.'},
  {id:'wish',type:'input',skill:'Желание действия',lessonId:'starter-want-action',prompt:'Напишите: «Хочу купить книгу». Используйте 本、買う и форму желания たいです.',accepted:['本を買いたいです','ほんをかいたいです','本をかいたいです','ほんを買いたいです'],errors:[{answers:['本を買います','ほんをかいます'],feedback:'買います обозначает действие; добавьте форму желания たい.'}],feedback:'買いたいです выражает желание купить.'},
  {id:'frequency',type:'input',skill:'Частота действия',lessonId:'starter-frequency',prompt:'Напишите: «Хожу пешком раз в неделю». Используйте 週に一回 и 歩きます.',accepted:['週に一回歩きます','しゅうにいっかいあるきます','週に一回あるきます','しゅうにいっかい歩きます'],errors:[{answers:['週に二回歩きます','しゅうににかいあるきます'],feedback:'二回 означает два раза; требуется 一回.'}],feedback:'週に一回 — раз в неделю.'}
 ]
};
const readingComprehension = {
 id:'starter-reading-comprehension',version:'1',title:'Понимание коротких текстов',
 coverage:'Два авторских коротких текста и шесть вопросов с выбором ответа: общий смысл, детали и вывод из текста. Аудирование, самостоятельное письмо, устная речь и понимание длинных текстов не проверяются. Это не оценка JLPT; материалы ожидают лингвистической проверки.',
 passages:[
  {id:'library',title:'Библиотека',goal:'Понять сообщение о закрытии и планах на другой день.',text:'図書館は今日休みです。田中さんは明日、本を読みます。',translation:'Сегодня библиотека закрыта. Танака будет читать книгу завтра.'},
  {id:'route',title:'Дорога в школу',goal:'Понять маршрут, транспорт и время прибытия.',text:'駅から学校までバスで行きます。八時に学校に着きます。',translation:'От станции до школы еду на автобусе. Прибываю в школу в восемь часов.'}
 ],
 items:[
  {id:'library-main',passageId:'library',skill:'Общий смысл сообщения',lessonId:'starter-topic-copula',prompt:'О чём прежде всего говорится в сообщении?',options:['О закрытии библиотеки сегодня и планах на завтра.','О цене книги в магазине.','О поездке в школу.'],answer:'О закрытии библиотеки сегодня и планах на завтра.',feedback:'Первое предложение сообщает о сегодняшнем закрытии; второе — о чтении завтра.'},
  {id:'library-detail',passageId:'library',skill:'Деталь о времени',lessonId:'starter-time-ni',prompt:'Когда Танака будет читать книгу?',options:['Сегодня.','Завтра.','Вчера.'],answer:'Завтра.',feedback:'明日 означает «завтра».'},
  {id:'library-inference',passageId:'library',skill:'Вывод о закрытии',lessonId:'starter-topic-copula',prompt:'По сообщению, открыта ли библиотека сегодня?',options:['Да.','В тексте не сказано.','Нет.'],answer:'Нет.',feedback:'Сегодня библиотека 休み — закрыта.'},
  {id:'route-main',passageId:'route',skill:'Общий смысл маршрута',lessonId:'starter-from-to',prompt:'Какой путь описан?',options:['От школы до станции.','От станции до школы.','От парка до библиотеки.'],answer:'От станции до школы.',feedback:'駅から отмечает начало у станции, 学校まで — конечную точку у школы.'},
  {id:'route-detail',passageId:'route',skill:'Деталь о транспорте',lessonId:'starter-means-de',prompt:'На чём едут до школы?',options:['Пешком.','На поезде.','На автобусе.'],answer:'На автобусе.',feedback:'バスで обозначает средство передвижения — автобус.'},
  {id:'route-inference',passageId:'route',skill:'Вывод о времени',lessonId:'starter-time-ni',prompt:'В этой поездке прибывают в школу в семь часов?',options:['Нет, в восемь.','Да, в семь.','Время не указано.'],answer:'Нет, в восемь.',feedback:'八時に学校に着きます указывает прибытие в восемь.'}
 ]
};
const listeningComprehension={
 id:'starter-listening-comprehension',version:'1',title:'Понимание коротких аудиофрагментов',
 coverage:'Два коротких фрагмента IRODORI: первый уже доступен в практике и может быть знаком. Результат показывает ответы на эти задания, не определяет уровень или независимое владение аудированием. Фрагменты сверены с рабочим листом и локальным автоматическим распознаванием, без проверки носителем.',
 items:[
  {id:'vietnam',skill:'Страна в короткой реплике',lessonId:'starter-from-to',prompt:'Из какой страны приехал говорящий?',audio:{id:'104ecd5d9fc1a7ab36033b187f2242ce4177c052dd29fd4f9fe4ddcd7bad0b09',start:1.6,end:4.2},options:['Вьетнам.','Китай.','Индонезия.'],answer:'Вьетнам.',feedback:'ベトナムから来ました。 — Я приехал(а) из Вьетнама.'},
  {id:'indonesia',skill:'Страна во второй реплике',lessonId:'starter-from-to',prompt:'Из какой страны приехал говорящий в этой реплике?',audio:{id:'104ecd5d9fc1a7ab36033b187f2242ce4177c052dd29fd4f9fe4ddcd7bad0b09',start:16,end:18.5},options:['Вьетнам.','Индонезия.','Япония.'],answer:'Индонезия.',feedback:'インドネシアから来ました。 — Я приехал(а) из Индонезии.'}
 ]
};
const listeningDetails={
 id:'starter-listening-details',version:'1',title:'Аудирование: две новые реплики',
 coverage:'Две ранее не использованные в упражнениях короткие реплики IRODORI, три вопроса о деталях. Рабочий лист и ключ сверены с локальным распознаванием отдельных срезов; проверка носителем не проводилась. Результат относится только к этим заданиям и не определяет уровень или независимое владение аудированием.',
 items:[
  {id:'first-country',skill:'Страна в первой реплике',lessonId:'starter-from-to',prompt:'Из какой страны приехал человек в первой реплике?',audio:{id:'104ecd5d9fc1a7ab36033b187f2242ce4177c052dd29fd4f9fe4ddcd7bad0b09',start:20.5,end:24.3},options:['Из Кореи.','Из Бразилии.','Из Вьетнама.'],answer:'Из Кореи.',feedback:'韓国から来ました。 — Я приехал(а) из Кореи. 韓国 обозначает Корею.'},
  {id:'second-country',skill:'Страна во второй реплике',lessonId:'starter-from-to',prompt:'Из какой страны приехал человек во второй реплике?',audio:{id:'104ecd5d9fc1a7ab36033b187f2242ce4177c052dd29fd4f9fe4ddcd7bad0b09',start:30.9,end:32.7},options:['Из Кореи.','Из Вьетнама.','Из Бразилии.'],answer:'Из Бразилии.',feedback:'ブラジルから来ました。 — Я приехал(а) из Бразилии. ブラジル обозначает Бразилию.'},
  {id:'first-direction',skill:'Направление в первой реплике',lessonId:'starter-from-to',prompt:'Что человек говорит о стране в первой реплике?',audio:{id:'104ecd5d9fc1a7ab36033b187f2242ce4177c052dd29fd4f9fe4ddcd7bad0b09',start:20.5,end:24.3},options:['Он приехал из неё.','Он собирается в неё.','Он купил там книгу.'],answer:'Он приехал из неё.',feedback:'韓国から来ました。 — «приехал(а) из Кореи»: から указывает исходный пункт, 来ました — прибытие.'}
 ]
};
const curriculumCheckpoint={
 id:'intro-curriculum-checkpoint',version:'1',title:'Контрольный срез начальных тем курса',
 coverage:'Самостоятельный учебный срез без ограничения времени: грамматика, короткое чтение и письменный ответ. Время не измеряется. Это не официальный экзамен и не оценка уровня JLPT; аудирование и устная речь не проверяются. Задания авторские, лингвистическая проверка ожидается. Неизвестные письменные ответы требуют проверки и не считаются ошибками.',
 provenance:{authorship:'Авторские задания приложения, версия 1',basis:'Связанные уроки курса указаны для каждого задания; задания составлены отдельно от уроков.',review:'Требуется независимая лингвистическая проверка'},
 passages:[{id:'library-walk',title:'Дорога в библиотеку',goal:'Прочитайте текст и ответьте на вопросы.',text:'明日、学校から図書館まで歩きます。図書館で日本語の本を読みます。',translation:'Завтра иду пешком от школы до библиотеки. В библиотеке читаю книгу на японском языке.'}],
 items:[
  {id:'grammar-negative',skill:'Отрицание именного сказуемого',lessonId:'starter-negative-copula',prompt:'Какое предложение означает «Это не газета»?',options:['これは新聞です。','これは新聞ではありません。','これは新聞ですか。'],answer:'これは新聞ではありません。',feedback:'ではありません оформляет вежливое отрицание.'},
  {id:'grammar-also',skill:'Добавление с も',lessonId:'starter-also-mo',prompt:'Выберите перевод: «それも日本語の本です。»',options:['То тоже книга на японском языке.','Это не японская книга.','Та книга дорогая.'],answer:'То тоже книга на японском языке.',feedback:'も добавляет значение «тоже».'},
  {id:'reading-route',passageId:'library-walk',skill:'Понимание маршрута',lessonId:'starter-from-to',prompt:'Откуда и куда идёт человек?',options:['От библиотеки до школы.','От школы до библиотеки.','От дома до школы.'],answer:'От школы до библиотеки.',feedback:'学校から — от школы, 図書館まで — до библиотеки.'},
  {id:'reading-action',passageId:'library-walk',skill:'Понимание действия в тексте',lessonId:'starter-object-wo',prompt:'Что человек читает в библиотеке?',options:['Газету.','Письмо.','Книгу на японском языке.'],answer:'Книгу на японском языке.',feedback:'日本語の本を読みます означает чтение книги на японском языке.'},
  {id:'write-question',type:'input',skill:'Письменный вежливый вопрос',lessonId:'starter-question-ka',prompt:'Спросите вежливо: «Это журнал?». Используйте これ и 雑誌（ざっし）.',accepted:['これは雑誌ですか','これはざっしですか'],errors:[{answers:['これは雑誌です','これはざっしです'],feedback:'Для вопроса добавьте か.'}],feedback:'ですか оформляет вежливый вопрос.'},
  {id:'write-object',type:'input',skill:'Письменное обозначение объекта',lessonId:'starter-object-wo',prompt:'Напишите вежливо: «Читаю газету». Используйте 新聞（しんぶん） и 読みます（よみます）.',accepted:['新聞を読みます','しんぶんをよみます','新聞をよみます','しんぶんを読みます'],errors:[{answers:['新聞が読みます','しんぶんがよみます','新聞読みます','しんぶんよみます'],feedback:'В этом упражнении объект чтения отмечается частицей を.'}],feedback:'を отмечает объект действия 読みます.'}
 ]
};
const diagnostics=new Map([[diagnostic.id,diagnostic],[minna79.id,minna79],[minna1112.id,minna1112],[minnaEarly.id,minnaEarly],[writingTransfer.id,writingTransfer],[readingComprehension.id,readingComprehension],[listeningComprehension.id,listeningComprehension],[listeningDetails.id,listeningDetails],[curriculumCheckpoint.id,curriculumCheckpoint],[longReadingDiagnostic.id,longReadingDiagnostic],[orderListening.id,orderListening],[foundationsCheckpoint.id,foundationsCheckpoint]]);
function definition(id=diagnostic.id){const item=diagnostics.get(id);if(!item)throw new RangeError('Unknown diagnostic');return item;}

export function getDiagnostic(id=diagnostic.id) {
  const diagnostic=definition(id);
  const {passages,review,...rest}=diagnostic;
  return {...rest,...(passages ? {passages:passages.map(({translation,analysis,...passage})=>structuredClone(passage))} : {}),items:diagnostic.items.map(({answer,feedback,accepted,errors,...item}) => structuredClone(item))};
}

// Only sets whose item-to-lesson links identify the construction being tested.
// Other sets use lessonId as a nearby recommendation or test broader comprehension.
export function getDiagnosticEvidenceDefinitions() {
  return [diagnostic,minna79,minna1112,writingTransfer].map(set=>({
    id:set.id,version:set.version,items:set.items.map(({id,lessonId})=>({id,lessonId}))
  }));
}

function openDb(path) {
  const db = new DatabaseSync(path);
  try {
    db.exec(`PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS diagnostic_attempts (client_id TEXT PRIMARY KEY, answers_json TEXT NOT NULL, result_json TEXT NOT NULL);`);
    return db;
  } catch (error) { db.close(); throw error; }
}

export function submitDiagnostic(dbPath, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(k => !['clientId','answers','diagnosticId'].includes(k)) || typeof input.clientId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(input.clientId) || !Array.isArray(input.answers)) throw new RangeError('Invalid diagnostic submission');
  const diagnostic=definition(input.diagnosticId);
  if(input.answers.length!==diagnostic.items.length)throw new RangeError('Invalid diagnostic submission');
  const choices = new Map();
  for (const entry of input.answers) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) || Object.keys(entry).some(k => !['itemId','answer'].includes(k))) throw new RangeError('Invalid answer');
    const item = diagnostic.items.find(x => x.id === entry.itemId);
    if (!item || choices.has(item.id) || typeof entry.answer!=='string' || !entry.answer.trim() || entry.answer.length>500 || (item.type!=='input' && !item.options.includes(entry.answer))) throw new RangeError('Invalid answer');
    choices.set(item.id,entry.answer);
  }
  const canonical = JSON.stringify(diagnostic.items.map(item => ({itemId:item.id,answer:choices.get(item.id)})));
  const db = openDb(dbPath);
  try {
    db.exec('BEGIN IMMEDIATE');
    try {
      const old = db.prepare('SELECT answers_json,result_json FROM diagnostic_attempts WHERE client_id=?').get(input.clientId);
      if (old) {
        if (old.answers_json !== canonical || JSON.parse(old.result_json).diagnosticId !== diagnostic.id) {const error = new Error('Diagnostic ID already used'); error.code='ID_CONFLICT'; throw error;}
        db.exec('COMMIT'); return {...JSON.parse(old.result_json),replayed:true};
      }
      const results = diagnostic.items.map(item => {
        if(item.type!=='input') return {itemId:item.id,skill:item.skill,lessonId:item.lessonId,correct:choices.get(item.id)===item.answer,feedback:item.feedback};
        const grade=gradeCourseInput(item,choices.get(item.id));
        return {itemId:item.id,skill:item.skill,lessonId:item.lessonId,correct:grade.verdict==='disputed'?null:grade.verdict==='correct',verdict:grade.verdict,feedback:grade.feedback};
      });
      const result = {clientId:input.clientId,diagnosticId:diagnostic.id,version:diagnostic.version,createdAt:new Date().toISOString(),coverage:diagnostic.coverage,results,correctCount:results.filter(x => x.correct===true).length,totalCount:results.length,recommendedLessonId:results.find(x => x.correct===false)?.lessonId ?? null};
      if([readingComprehension.id,curriculumCheckpoint.id,longReadingDiagnostic.id,foundationsCheckpoint.id].includes(diagnostic.id))result.translations=diagnostic.passages.map(({id,title,translation,analysis})=>({id,title,translation,...(analysis?{analysis}:{})}));
      if(diagnostic.id===orderListening.id)result.translations=[structuredClone(diagnostic.review)];
      if([writingTransfer.id,curriculumCheckpoint.id,foundationsCheckpoint.id].includes(diagnostic.id)){result.gradedCount=results.filter(item=>item.correct!==null).length;result.disputedCount=results.filter(item=>item.correct===null).length;}
      db.prepare('INSERT INTO diagnostic_attempts VALUES (?,?,?)').run(input.clientId,canonical,JSON.stringify(result));
      db.exec('COMMIT'); return {...result,replayed:false};
    } catch (error) {db.exec('ROLLBACK'); throw error;}
  } finally {db.close();}
}

export function getDiagnosticHistory(dbPath, id=diagnostic.id) {
  definition(id);
  const db = openDb(dbPath);
  try {return db.prepare("SELECT result_json FROM diagnostic_attempts WHERE json_extract(result_json,'$.diagnosticId')=? ORDER BY rowid DESC").all(id).map(row => JSON.parse(row.result_json));}
  finally {db.close();}
}
