import { additionalReadings } from './reading-additional.mjs';
import { DatabaseSync } from 'node:sqlite';
import { searchDictionary } from './dictionary.mjs';

const reading = {
  id:'starter-two-books',version:'1',title:'Две книги',status:'review_needed',
  coverage:'Авторский короткий текст по начальным конструкциям; ожидает лингвистической проверки. Уровень JLPT не установлен.',
  passage:[
    {segments:[{text:'これは'},{text:'私',reading:'わたし'},{text:'の'},{text:'本',reading:'ほん'},{text:'です。'}],translation:'Это моя книга.'},
    {segments:[{text:'それも'},{text:'私',reading:'わたし'},{text:'の'},{text:'本',reading:'ほん'},{text:'です。'}],translation:'То тоже моя книга.'},
    {segments:[{text:'これは'},{text:'水',reading:'みず'},{text:'ですか。'}],translation:'Это вода?'},
    {segments:[{text:'いいえ、これは'},{text:'水',reading:'みず'},{text:'ではありません。'}],translation:'Нет, это не вода.'}
  ],
  glossary:[{japanese:'私',reading:'わたし',meaning:'я'},{japanese:'本',reading:'ほん',meaning:'книга'},{japanese:'水',reading:'みず',meaning:'вода'},{japanese:'それ',reading:'それ',meaning:'то'},{japanese:'も',reading:'も',meaning:'тоже'}],
  questions:[
    {id:'owner',prompt:'Чья это книга?',options:['Моя','Друга','Не сказано'],answer:'Моя',feedback:'私の本 — «моя книга».'},
    {id:'also',prompt:'Что сказано о другом предмете?',options:['Это тоже моя книга.','Это вода.','Это кошка.'],answer:'Это тоже моя книга.',feedback:'それも私の本です — «то тоже моя книга».'},
    {id:'water',prompt:'Это вода?',options:['Да.','Нет.','Ответа нет.'],answer:'Нет.',feedback:'水ではありません — вежливое отрицание: «не вода».'}
  ],
  sources:[{kind:'local',locator:'МАТЕРИАЛ/TaeKim/TaeKim_RU.zip!TaeKimJapaneseGuideRu-master/particles.html',status:'license_unverified'},{kind:'local',locator:'МАТЕРИАЛ/TaeKim/TaeKim_RU.zip!TaeKimJapaneseGuideRu-master/particles3.html',status:'license_unverified'},{kind:'local',locator:'МАТЕРИАЛ/TaeKim/TaeKim_RU.zip!TaeKimJapaneseGuideRu-master/question.html',status:'license_unverified'},{kind:'public',locator:'https://www.irodori.jpf.go.jp/assets/data/starter/pdf/X_L03.pdf#page=17',status:'reference_only'}]
};

const source=name=>({kind:'local',locator:`МАТЕРИАЛ/TaeKim/TaeKim_RU.zip!TaeKimJapaneseGuideRu-master/${name}`,status:'license_unverified'});
const newReadings=[
  {id:'starter-library-schedule',version:'1',title:'Клуб чтения в библиотеке',status:'review_needed',coverage:'Авторское объявление; лингвистическая проверка впереди, уровень JLPT не установлен.',wordIds:['toshokan','shichiji','hachiji','hon','yomimasu'],
   passage:[{segments:[{text:'図書館',reading:'としょかん'},{text:'で、'},{text:'本',reading:'ほん'},{text:'を'},{text:'読',reading:'よ'},{text:'みます。'}],translation:'В библиотеке читаем книги.'},{segments:[{text:'七時',reading:'しちじ'},{text:'から'},{text:'八時',reading:'はちじ'},{text:'までです。'}],translation:'С семи до восьми часов.'}],
   questions:[{id:'schedule-start',prompt:'Во сколько начинается указанное время?',options:['В семь.','В восемь.','В девять.'],answer:'В семь.',feedback:'七時から — начиная с семи часов.'},{id:'schedule-end',prompt:'До какого времени указана библиотека?',options:['До семи.','До восьми.','До десяти.'],answer:'До восьми.',feedback:'八時まで — до восьми часов.'},{id:'schedule-action',prompt:'Что делают с книгами?',options:['Читают.','Покупают.','Получают.'],answer:'Читают.',feedback:'本を読みます — читать книги.'}],sources:[source('particles2.html'),source('numbers.html')]},
  {id:'starter-cafe-order',version:'1',title:'Заказ фруктов',status:'review_needed',coverage:'Авторская сценка; лингвистическая проверка впереди, уровень JLPT не установлен.',wordIds:['ringo','hitotsu','futatsu'],
   passage:[{segments:[{text:'りんごをひとつください。'}],translation:'Одно яблоко, пожалуйста.'},{segments:[{text:'みかんをふたつください。'}],translation:'Два мандарина, пожалуйста.'},{segments:[{text:'はい、どうぞ。'}],translation:'Да, пожалуйста.'}],
   questions:[{id:'order-water',prompt:'Сколько яблок заказано?',options:['Одна.','Две.','Три.'],answer:'Одна.',feedback:'りんごをひとつ — одно яблоко.'},{id:'order-apples',prompt:'Что заказали в количестве двух штук?',options:['Книги.','Мандарины.','Билеты.'],answer:'Мандарины.',feedback:'みかんをふたつ — два мандарина.'}],sources:[source('numbers.html'),source('requests.html')]},
  {id:'starter-route-message',version:'1',title:'Сообщение о маршруте',status:'review_needed',coverage:'Авторское сообщение; лингвистическая проверка впереди, уровень JLPT не установлен.',wordIds:['gakkou','eki','arukimasu','tomodachi'],
   passage:[{segments:[{text:'学校',reading:'がっこう'},{text:'で'},{text:'友達',reading:'ともだち'},{text:'に'},{text:'会',reading:'あ'},{text:'います。'}],translation:'Встречаюсь с другом в школе.'},{segments:[{text:'駅',reading:'えき'},{text:'まで'},{text:'一緒',reading:'いっしょ'},{text:'に'},{text:'歩',reading:'ある'},{text:'きます。'}],translation:'Вместе идём пешком до станции.'}],
   questions:[{id:'route-start',prompt:'Где происходит встреча?',options:['В школе.','На станции.','В парке.'],answer:'В школе.',feedback:'学校で友達に会います — встречаюсь с другом в школе.'},{id:'route-end',prompt:'Куда они идут?',options:['В библиотеку.','На станцию.','В школу.'],answer:'На станцию.',feedback:'駅まで — до станции.'},{id:'route-friends',prompt:'С кем идёт говорящий?',options:['С другом.','С преподавателем.','Один.'],answer:'С другом.',feedback:'В тексте упомянут друг; 一緒に означает «вместе».'}],sources:[source('particles2.html'),source('numbers.html')]}
];
newReadings.push(
  {id:'starter-library-plan',version:'1',title:'План встречи в библиотеке',status:'review_needed',
   coverage:'Авторское сообщение о планах; опора на частицы места и направления. Язык ожидает проверки; уровень JLPT не установлен.',wordIds:['toshokan','tomodachi','eki','hon','yomimasu'],
   passage:[
     {segments:[{text:'明日',reading:'あした'},{text:'、'},{text:'友達',reading:'ともだち'},{text:'と'},{text:'図書館',reading:'としょかん'},{text:'へ'},{text:'行',reading:'い'},{text:'きます。'}],translation:'Завтра я пойду с другом в библиотеку.'},
     {segments:[{text:'駅',reading:'えき'},{text:'で'},{text:'友達',reading:'ともだち'},{text:'に'},{text:'会',reading:'あ'},{text:'います。'}],translation:'Я встречусь с другом на станции.'},
     {segments:[{text:'それから、'},{text:'一緒',reading:'いっしょ'},{text:'に'},{text:'図書館',reading:'としょかん'},{text:'へ'},{text:'歩',reading:'ある'},{text:'きます。'}],translation:'Затем мы вместе пойдём пешком в библиотеку.'},
     {segments:[{text:'図書館',reading:'としょかん'},{text:'で'},{text:'日本語',reading:'にほんご'},{text:'の'},{text:'本',reading:'ほん'},{text:'を'},{text:'読',reading:'よ'},{text:'みます。'}],translation:'В библиотеке мы будем читать книги на японском языке.'},
     {segments:[{text:'そのあと、'},{text:'友達',reading:'ともだち'},{text:'は'},{text:'学校',reading:'がっこう'},{text:'へ'},{text:'行',reading:'い'},{text:'きます。'}],translation:'После этого друг пойдёт в школу.'},
     {segments:[{text:'私',reading:'わたし'},{text:'は'},{text:'駅',reading:'えき'},{text:'へ'},{text:'帰',reading:'かえ'},{text:'ります。'}],translation:'Я вернусь на станцию.'}
   ],
   questions:[
     {id:'library-plan-purpose',prompt:'О чём это сообщение?',options:['О плане встречи и чтения.','О покупке книг.','О расписании школы.'],answer:'О плане встречи и чтения.',feedback:'Говорящий собирается встретиться с другом и читать книги в библиотеке; о покупке и расписании школы речи нет.'},
     {id:'library-plan-meeting',prompt:'Где друзья встретятся?',options:['На станции.','В школе.','В библиотеке.'],answer:'На станции.',feedback:'駅で友達に会います указывает станцию как место встречи.'},
     {id:'library-plan-order',prompt:'Что произойдёт раньше: чтение или поход друга в школу?',options:['Чтение.','Поход в школу.','Порядок не указан.'],answer:'Чтение.',feedback:'После чтения стоит そのあと («после этого»): друг пойдёт в школу позже.'},
     {id:'library-plan-separate',prompt:'Куда направятся говорящий и друг после чтения?',options:['Говорящий на станцию, друг в школу.','Оба на станцию.','Оба в школу.'],answer:'Говорящий на станцию, друг в школу.',feedback:'友達は学校へ行きます, а 私は駅へ帰ります: после чтения направления различаются.'}
   ],sources:[source('particles2.html')]},
  {id:'starter-book-request',version:'1',title:'Просьба о книге',status:'review_needed',
   coverage:'Авторское сообщение с просьбой; опора на форму ～てください. Язык ожидает проверки; уровень JLPT не установлен.',wordIds:['hon','gakkou','toshokan'],
   passage:[
     {segments:[{text:'田中',reading:'たなか'},{text:'さん、こんにちは。'}],translation:'Танака-сан, здравствуйте.'},
     {segments:[{text:'明日',reading:'あした'},{text:'、'},{text:'学校',reading:'がっこう'},{text:'で'},{text:'日本語',reading:'にほんご'},{text:'の'},{text:'本',reading:'ほん'},{text:'を'},{text:'読',reading:'よ'},{text:'みます。'}],translation:'Завтра я буду читать книгу на японском языке в школе.'},
     {segments:[{text:'でも、'},{text:'本',reading:'ほん'},{text:'は'},{text:'図書館',reading:'としょかん'},{text:'にあります。'}],translation:'Но книга находится в библиотеке.'},
     {segments:[{text:'今日',reading:'きょう'},{text:'、'},{text:'私',reading:'わたし'},{text:'は'},{text:'図書館',reading:'としょかん'},{text:'へ'},{text:'行',reading:'い'},{text:'きません。'}],translation:'Сегодня я не пойду в библиотеку.'},
     {segments:[{text:'田中',reading:'たなか'},{text:'さん、'},{text:'本',reading:'ほん'},{text:'を'},{text:'学校',reading:'がっこう'},{text:'へ'},{text:'持',reading:'も'},{text:'ってきてください。'}],translation:'Танака-сан, пожалуйста, принесите книгу в школу.'},
     {segments:[{text:'明日',reading:'あした'},{text:'、'},{text:'学校',reading:'がっこう'},{text:'で'},{text:'会',reading:'あ'},{text:'いましょう。'}],translation:'Давайте встретимся завтра в школе.'}
   ],
   questions:[
     {id:'book-request-purpose',prompt:'Зачем написано сообщение?',options:['Попросить принести книгу.','Заказать билет.','Рассказать о покупке книги.'],answer:'Попросить принести книгу.',feedback:'本を学校へ持ってきてください — просьба принести книгу в школу.'},
     {id:'book-request-location',prompt:'Где сейчас находится книга?',options:['В библиотеке.','В школе.','На станции.'],answer:'В библиотеке.',feedback:'本は図書館にあります прямо указывает место книги.'},
     {id:'book-request-timing',prompt:'Когда предлагается встреча в школе?',options:['Завтра.','Сегодня.','Время не указано.'],answer:'Завтра.',feedback:'明日、学校で会いましょう — предложение встретиться завтра в школе.'},
     {id:'book-request-inference',prompt:'Почему книгу нужно принести в школу для чтения?',options:['Книга в библиотеке, а читать её собираются в школе.','Книга уже в школе.','Встреча назначена в библиотеке.'],answer:'Книга в библиотеке, а читать её собираются в школе.',feedback:'В сообщении место книги — 図書館, а место чтения — 学校; просьба соединяет эти два факта.'}
   ],sources:[source('requests.html'),source('particles2.html')]}
);
newReadings.push(
 {id:'continuation-rain-event',version:'1',title:'Объявление: праздник в дождь',status:'review_needed',
  coverage:'Авторское объявление для маршрута «Продолжение»; формы условия и разрешения ожидают лингвистической проверки. Уровень JLPT не установлен.',
  glossary:[{japanese:'雨',reading:'あめ',meaning:'дождь'},{japanese:'中止',reading:'ちゅうし',meaning:'отмена'},{japanese:'市民会館',reading:'しみんかいかん',meaning:'городской общественный центр'},{japanese:'入り口',reading:'いりぐち',meaning:'вход'},{japanese:'参加',reading:'さんか',meaning:'участие'}],
  passage:[
   {segments:[{text:'日曜日',reading:'にちようび'},{text:'の'},{text:'公園',reading:'こうえん'},{text:'のまつりは、'},{text:'午前十時',reading:'ごぜんじゅうじ'},{text:'に'},{text:'始',reading:'はじ'},{text:'まります。'}],translation:'Воскресный праздник в парке начнётся в десять утра.'},
   {segments:[{text:'雨',reading:'あめ'},{text:'が'},{text:'降',reading:'ふ'},{text:'ったら、'},{text:'中止',reading:'ちゅうし'},{text:'ではなく、'},{text:'市民会館',reading:'しみんかいかん'},{text:'で'},{text:'行',reading:'おこな'},{text:'います。'}],translation:'Если пойдёт дождь, праздник не отменят, а проведут в городском общественном центре.'},
   {segments:[{text:'会館',reading:'かいかん'},{text:'で'},{text:'行',reading:'おこな'},{text:'う'},{text:'場合',reading:'ばあい'},{text:'も、'},{text:'開始時間',reading:'かいしじかん'},{text:'は'},{text:'同',reading:'おな'},{text:'じです。'}],translation:'Если праздник пройдёт в центре, время начала останется тем же.'},
   {segments:[{text:'参加',reading:'さんか'},{text:'する'},{text:'人',reading:'ひと'},{text:'は、'},{text:'入',reading:'い'},{text:'り'},{text:'口',reading:'ぐち'},{text:'で'},{text:'名前',reading:'なまえ'},{text:'を'},{text:'書',reading:'か'},{text:'いてください。'}],translation:'Участников просят записать своё имя у входа.'},
   {segments:[{text:'申',reading:'もう'},{text:'し'},{text:'込',reading:'こ'},{text:'みは'},{text:'必要',reading:'ひつよう'},{text:'ありません。'}],translation:'Предварительная запись не нужна.'}
  ],
  questions:[
   {id:'rain-location',prompt:'Где пройдёт праздник, если будет дождь?',options:['В городском общественном центре.','В парке.','Его отменят.'],answer:'В городском общественном центре.',feedback:'雨が降ったら событие перенесут в 市民会館, а не отменят.'},
   {id:'rain-time',prompt:'Вы пришли в центр в 9:50 из-за дождя. Что следует из объявления?',options:['Начало ещё через десять минут.','Начало уже прошло.','Время начала не указано.'],answer:'Начало ещё через десять минут.',feedback:'В обоих местах начало в десять; в 9:50 осталось десять минут.'},
   {id:'rain-entry',prompt:'Что нужно сделать у входа?',options:['Записать своё имя.','Показать подтверждение предварительной записи.','Купить билет.'],answer:'Записать своё имя.',feedback:'入り口で名前を書いてください просит записать имя у входа; предварительная запись не нужна.'},
   {id:'rain-short',type:'text',prompt:'Ответьте по-японски: где пройдёт праздник в дождь? Укажите место с частицей で.',answers:['市民会館で','しみんかいかんで'],feedback:'市民会館で — «в городском общественном центре»; で отмечает место проведения.',disputedFeedback:'Сверьте место и частицу で: например, 市民会館で. Ответ сохранён для самостоятельной проверки.'}
  ],sources:[source('conditional.html'),source('particles2.html')]},
 {id:'continuation-delivery-note',version:'1',title:'Записка о доставке',status:'review_needed',
  coverage:'Авторская бытовая записка для маршрута «Продолжение»; язык и задания ожидают лингвистической проверки. Уровень JLPT не установлен.',
  glossary:[{japanese:'荷物',reading:'にもつ',meaning:'посылка'},{japanese:'不在',reading:'ふざい',meaning:'отсутствие дома'},{japanese:'再配達',reading:'さいはいたつ',meaning:'повторная доставка'},{japanese:'受付',reading:'うけつけ',meaning:'приём заявок'},{japanese:'玄関',reading:'げんかん',meaning:'вход в дом'}],
  passage:[
   {segments:[{text:'今日',reading:'きょう'},{text:'、'},{text:'荷物',reading:'にもつ'},{text:'を'},{text:'届',reading:'とど'},{text:'けに'},{text:'来',reading:'き'},{text:'ましたが、ご'},{text:'不在',reading:'ふざい'},{text:'でした。'}],translation:'Сегодня мы приходили доставить посылку, но вас не было дома.'},
   {segments:[{text:'荷物',reading:'にもつ'},{text:'は'},{text:'持',reading:'も'},{text:'ち'},{text:'帰',reading:'かえ'},{text:'りました。'}],translation:'Мы увезли посылку обратно.'},
   {segments:[{text:'再配達',reading:'さいはいたつ'},{text:'を'},{text:'希望',reading:'きぼう'},{text:'する'},{text:'場合',reading:'ばあい'},{text:'は、'},{text:'明日',reading:'あした'},{text:'の'},{text:'午後五時',reading:'ごごごじ'},{text:'までに'},{text:'電話',reading:'でんわ'},{text:'してください。'}],translation:'Если вы хотите повторную доставку, позвоните до пяти вечера завтра.'},
   {segments:[{text:'電話',reading:'でんわ'},{text:'の'},{text:'受付',reading:'うけつけ'},{text:'時間',reading:'じかん'},{text:'は'},{text:'午前九時',reading:'ごぜんくじ'},{text:'から'},{text:'午後五時',reading:'ごごごじ'},{text:'までです。'}],translation:'Звонки принимаются с девяти утра до пяти вечера.'},
   {segments:[{text:'玄関',reading:'げんかん'},{text:'の'},{text:'前',reading:'まえ'},{text:'に'},{text:'荷物',reading:'にもつ'},{text:'は'},{text:'置',reading:'お'},{text:'いていません。'}],translation:'Перед входом посылку не оставляли.'}
  ],
  questions:[
   {id:'delivery-where',prompt:'Где сейчас посылка согласно записке?',options:['Её увезли обратно.','Перед входом.','Её передали соседу.'],answer:'Её увезли обратно.',feedback:'荷物は持ち帰りました означает, что посылку увезли обратно.'},
   {id:'delivery-action',prompt:'Что сделать, чтобы попросить повторную доставку?',options:['Позвонить до пяти вечера завтра.','Ждать посылку у входа.','Позвонить послезавтра.'],answer:'Позвонить до пяти вечера завтра.',feedback:'Для 再配達 просят позвонить до завтрашних пяти вечера.'},
   {id:'delivery-transfer',prompt:'Вы можете позвонить завтра только в 8:30 или в 16:00. Какое время подходит?',options:['16:00.','8:30.','Оба времени.'],answer:'16:00.',feedback:'Приём звонков начинается в 9:00 и заканчивается в 17:00; 16:00 попадает в этот интервал.'},
   {id:'delivery-short',type:'text',prompt:'Ответьте по-японски: до скольки завтра нужно позвонить? Укажите полное время суток и время с частицей までに.',answers:['午後五時までに','午後5時までに','ごごごじまでに'],feedback:'午後五時までに — до пяти вечера; までに указывает срок.',disputedFeedback:'Сверьте срок и частицу までに: например, 午後五時までに. Ответ сохранён для самостоятельной проверки.'}
  ],sources:[source('particles2.html'),source('compound.html')]}
);
const readings=[reading,...newReadings,...additionalReadings];
// Explicitly selected exact written forms; no automatic tokenization or inferred senses.
const passageWordIds={
 'starter-two-books':{私:'watashi',本:'hon',水:'mizu'},
 'starter-library-schedule':{図書館:'toshokan',本:'hon'},
 'starter-cafe-order':{},
 'starter-route-message':{学校:'gakkou',友達:'tomodachi',駅:'eki'},
 'starter-library-plan':{友達:'tomodachi',図書館:'toshokan',駅:'eki',本:'hon'},
 'starter-book-request':{本:'hon',学校:'gakkou',図書館:'toshokan'},
 'continuation-rain-event':{公園:'kouen'},
 'continuation-delivery-note':{時間:'jikan'},
 'continuation-rainy-shopping':{友達:'tomodachi',駅:'eki',水:'mizu',図書館:'toshokan',本:'hon'},
 'continuation-work-schedule':{会議:'kaigi',部屋:'heya'}
};
// Human-authored notes anchored to the complete sentence, not automatic analysis.
const sentenceNotes={
 'starter-two-books':[
  {sentence:'これは私の本です。',note:'は обозначает тему; の связывает 私 и 本, показывая принадлежность. です завершает вежливое утверждение.',lessonId:'starter-possessive-no'},
 ],
 'starter-library-plan':[
  {sentence:'駅で友達に会います。',note:'で отмечает место действия, а に указывает человека, с которым встречаются при глаголе 会う.',lessonId:'starter-place-action'},
 ],
 'starter-book-request':[
  {sentence:'田中さん、本を学校へ持ってきてください。',note:'を отмечает предмет просьбы, へ — направление; форма てください выражает вежливую просьбу.',lessonId:'starter-polite-request'},
 ],
 'continuation-rain-event':[
  {sentence:'雨が降ったら、中止ではなく、市民会館で行います。',note:'降ったら задаёт условие «если пойдёт»; ではなく противопоставляет отмену другому варианту, а で отмечает место проведения.',lessonId:'starter-condition-tara'},
  {sentence:'参加する人は、入り口で名前を書いてください。',note:'参加する определяет 人; は выделяет участников как тему, で отмечает место, а てください выражает просьбу.',lessonId:'starter-polite-request'},
 ],
 'continuation-rainy-shopping':[
  {sentence:'そこで、私は水を家から持って行くことにしました。',note:'そこで связывает решение с предыдущими обстоятельствами; ことにしました выражает принятое решение.',lessonId:'continuation-decide-koto'},
  {sentence:'駅で友達に会ってから、二人で図書館へ行きました。',note:'駅で отмечает место встречи, 会ってから — последовательность, へ — направление.',lessonId:'starter-after-tekara'},
 ],
 'continuation-work-schedule':[
  {sentence:'しかし、その部屋は火曜日には使えないことがわかりました。',note:'その部屋 отсылает к ранее названной комнате; 使えないことがわかりました сообщает, что выяснилась невозможность её использовать.'},
  {sentence:'そのため、会議は二階の部屋で行います。',note:'そのため связывает изменение места с предыдущим обстоятельством; で отмечает место проведения.',lessonId:'starter-place-action'},
 ],
 'continuation-delivery-note':[
  {sentence:'荷物は持ち帰りました。',note:'は выделяет посылку как тему; 持ち帰りました — вежливая прошедшая форма действия, которым её забрали обратно.'},
  {sentence:'電話の受付時間は午前九時から午後五時までです。',note:'の связывает телефон и время приёма; から и まで обозначают начало и конец интервала.',lessonId:'starter-from-to'},
 ]
};
export function listReadings() {return readings.map(({id,title})=>({id,title}));}
function selectReading(id='starter-two-books') {const found=readings.find(item=>item.id===id);if(!found)throw new RangeError('Unknown reading');return found;}

export function getReading(id='starter-two-books') {
  const selected=selectReading(id);
  const {questions,...rest} = selected;
  if(selected.wordIds) {const words=new Map(searchDictionary().entries.map(item=>[item.id,item]));rest.glossary=selected.wordIds.map(wordId=>{const word=words.get(wordId);if(!word)throw new Error('Missing glossary word');return {id:word.id,japanese:word.japanese,reading:word.reading,meaning:word.meaning};});}
  const words=new Map(searchDictionary().entries.map(item=>[item.id,item]));
  const links=passageWordIds[id] ?? {};
  const seen=new Set(), notes=sentenceNotes[id] ?? [], seenNotes=new Set();
  rest.passage=selected.passage.map(line=>{
    const sentence=line.segments.map(segment=>segment.text).join('');
    const note=notes.find(item=>item.sentence===sentence); if(note) seenNotes.add(sentence);
    return {...line,...(note ? {breakdown:{note:note.note,...(note.lessonId ? {lessonId:note.lessonId} : {})}} : {}),segments:line.segments.map(segment=>{
    const wordId=links[segment.text]; if (!wordId) return segment;
    const word=words.get(wordId);
    if (!word || word.japanese!==segment.text || (segment.reading && word.reading!==segment.reading)) throw new Error('Invalid reading dictionary link');
    seen.add(segment.text);
    return {...segment,dictionary:{id:word.id,japanese:word.japanese,reading:word.reading,meaning:word.meaning}};
  })};});
  if(notes.some(item=>!seenNotes.has(item.sentence))) throw new Error('Unmatched sentence note');
  if(Object.keys(links).some(form=>!seen.has(form))) throw new Error('Unused reading dictionary link');
  return structuredClone({...rest,questions:questions.map(({answer,answers,feedback,disputedFeedback,...item}) => item)});
}
function openDb(path) {
  const db = new DatabaseSync(path);
  try {db.exec('PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS reading_attempts (client_id TEXT PRIMARY KEY, question_id TEXT NOT NULL, answer TEXT NOT NULL, result_json TEXT NOT NULL)'); return db;}
  catch (error) {db.close(); throw error;}
}
export function submitReading(dbPath,input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(k => !['clientId','questionId','answer','readingId'].includes(k)) || typeof input.clientId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(input.clientId)) throw new RangeError('Invalid reading attempt');
  const selected=selectReading(input.readingId ?? 'starter-two-books');
  const question = selected.questions.find(item => item.id === input.questionId);
  if (!question || typeof input.answer !== 'string' || (question.type === 'text' ? !input.answer.trim() || input.answer.length > 200 : !question.options.includes(input.answer))) throw new RangeError('Invalid answer');
  const db = openDb(dbPath);
  try {
    db.exec('BEGIN IMMEDIATE');
    try {
      const old = db.prepare('SELECT * FROM reading_attempts WHERE client_id=?').get(input.clientId);
      if (old) {
        if (old.question_id !== input.questionId || old.answer !== input.answer || JSON.parse(old.result_json).readingId!==selected.id) {const error = new Error('Attempt ID already used'); error.code='ID_CONFLICT'; throw error;}
        db.exec('COMMIT'); return {...JSON.parse(old.result_json),replayed:true};
      }
      const correct=question.type === 'text' ? question.answers.includes(input.answer.normalize('NFKC').trim().replace(/[。．.]$/u,'')) : input.answer === question.answer;
      const result = {clientId:input.clientId,readingId:selected.id,version:selected.version,questionId:question.id,answer:input.answer,verdict:correct ? 'correct' : question.type === 'text' ? 'disputed' : 'incorrect',feedback:correct || question.type !== 'text' ? question.feedback : question.disputedFeedback,createdAt:new Date().toISOString()};
      db.prepare('INSERT INTO reading_attempts VALUES (?,?,?,?)').run(input.clientId,question.id,input.answer,JSON.stringify(result));
      db.exec('COMMIT'); return {...result,replayed:false};
    } catch (error) {db.exec('ROLLBACK'); throw error;}
  } finally {db.close();}
}
export function getReadingState(dbPath,id='starter-two-books') {
  selectReading(id);
  const db = openDb(dbPath);
  try {return {attempts:db.prepare('SELECT result_json FROM reading_attempts ORDER BY rowid').all().map(row => JSON.parse(row.result_json)).filter(item=>item.readingId===id)};}
  finally {db.close();}
}
