// Author-written practice. Source references identify grammar background, not copied text.
const irodori = {kind:'local',locator:'МАТЕРИАЛ/Irodori/Grammar_Worksheets_X.docx',status:'license_unverified'};
const particles = {kind:'local',locator:'МАТЕРИАЛ/TaeKim/TaeKim_RU.zip!TaeKimJapaneseGuideRu-master/particles2.html',status:'license_unverified'};
const konomi = {kind:'local',locator:'МАТЕРИАЛ/Konomi/Book_1.docx',status:'license_unverified'};

export const placeLessons = [
  {
    id:'starter-place-existence',title:'Предмет есть: あります',goal:'Сказать, что предмет находится в месте.',prerequisites:['starter-shop-question'],
    explanation:'Для существования неодушевлённого предмета используется あります: место に предмет が あります. Здесь に обозначает место нахождения.',
    grammar:['場所に物があります: предмет находится'],vocabulary:['机（つくえ）— стол','本（ほん）— книга','あります — находится / есть'],
    examples:[{japanese:'机の上に本があります。',reading:'つくえの うえに ほんが あります。',translation:'На столе лежит книга.'},{japanese:'部屋に本があります。',reading:'へやに ほんが あります。',translation:'В комнате есть книга.'}],
    exercises:[{id:'starter-place-existence-1',type:'choice',prompt:'Как сказать «В комнате есть вода»?',options:['部屋に水があります。','部屋に水がありません。','部屋に猫がいます。'],answerIndex:0,feedback:'Для неодушевлённой воды используется あります.'},{id:'starter-place-existence-2',type:'input',prompt:'Напишите: «В комнате есть стол». Используйте 部屋、机、に、が и あります.',accepted:['部屋に机があります','へやにつくえがあります','部屋につくえがあります','へやに机があります'],errors:[{answers:['部屋に机がいます','へやにつくえがいます'],feedback:'Для неодушевлённого стола здесь нужно あります.'},{answers:['部屋で机があります','へやでつくえがあります'],feedback:'Место нахождения с あります обозначается に: 部屋に机があります.'}],feedback:'Место нахождения обозначает に; предмет с が сочетается с あります.'}],sources:[irodori,particles]
  },
  {
    id:'starter-person-existence',title:'Человек или животное: います',goal:'Различать います и あります в простых фразах.',prerequisites:['starter-place-existence'],
    explanation:'Для нахождения человека или животного в обычной ситуации используется います. Для предметов в предыдущем уроке использовалось あります.',
    grammar:['場所に人・動物がいます: человек или животное находится'],vocabulary:['公園（こうえん）— парк','猫（ねこ）— кошка','います — находится / есть'],
    examples:[{japanese:'公園に友達がいます。',reading:'こうえんに ともだちが います。',translation:'В парке находится друг.'},{japanese:'部屋に猫がいます。',reading:'へやに ねこが います。',translation:'В комнате находится кошка.'}],
    exercises:[{id:'starter-person-existence-1',type:'choice',prompt:'Как сказать «На станции находится друг»?',options:['駅に友達がいます。','駅に友達がいません。','部屋に友達がいます。'],answerIndex:0,feedback:'Для человека здесь используется います.'},{id:'starter-person-existence-2',type:'input',prompt:'Напишите: «В парке есть кошка». Используйте 公園、猫、に、が и います.',accepted:['公園に猫がいます','こうえんにねこがいます','公園にねこがいます','こうえんに猫がいます'],errors:[{answers:['公園に猫があります','こうえんにねこがあります'],feedback:'Для животного в этом примере нужно います.'},{answers:['公園で猫がいます','こうえんでねこがいます'],feedback:'Место нахождения с います обозначается に: 公園に猫がいます.'}],feedback:'Для кошки как животного используйте います; место обозначает に.'}],sources:[irodori,particles]
  },
  {
    id:'starter-location',title:'Где находится предмет?',goal:'Использовать の上 и の下 для обозначения расположения.',prerequisites:['starter-person-existence'],
    explanation:'の связывает ориентир и слово положения: 机の上 — верх стола, 机の下 — место под столом. После получившегося места ставится に.',
    grammar:['место の 上 / 下 に'],vocabulary:['上（うえ）— верх, на','下（した）— низ, под','机（つくえ）— стол'],
    examples:[{japanese:'机の上に水があります。',reading:'つくえの うえに みずが あります。',translation:'На столе есть вода.'},{japanese:'机の下に猫がいます。',reading:'つくえの したに ねこが います。',translation:'Под столом находится кошка.'}],
    exercises:[{id:'starter-location-1',type:'choice',prompt:'Где кошка в «机の下に猫がいます。»?',options:['Под столом.','На столе.','В парке.'],answerIndex:0,feedback:'机の下 — под столом.'},{id:'starter-location-2',type:'input',prompt:'Напишите: «На столе лежит книга». Используйте 机の上、本、に、が и あります.',accepted:['机の上に本があります','つくえのうえにほんがあります','机の上にほんがあります','つくえのうえに本があります'],errors:[{answers:['机の下に本があります','つくえのしたにほんがあります'],feedback:'下 обозначает «под»; для «на столе» используйте 上.'},{answers:['机の上に本がいます','つくえのうえにほんがいます'],feedback:'Для неодушевлённой книги используется あります.'}],feedback:'机の上に — на столе; 本があります — находится книга.'}],sources:[irodori,particles]
  },
  {
    id:'starter-destination',title:'Куда идти: に и へ',goal:'Указывать пункт назначения или направление движения.',prerequisites:['starter-location'],
    explanation:'С глаголом движения に указывает пункт назначения, а へ подчёркивает направление. Частица へ читается «э». Во многих простых фразах движения возможны оба варианта.',
    grammar:['場所に行きます / 場所へ行きます'],vocabulary:['駅（えき）— станция','行きます（いきます）— иду / поеду','公園（こうえん）— парк'],
    examples:[{japanese:'駅に行きます。',reading:'えきに いきます。',translation:'Иду / поеду на станцию.'},{japanese:'公園へ行きます。',reading:'こうえんへ いきます。',translation:'Иду / поеду в направлении парка.'}],
    exercises:[{id:'starter-destination-1',type:'choice',prompt:'Что означает «駅に行きます。»?',options:['Иду на станцию.','Я на станции.','Не иду на станцию.'],answerIndex:0,feedback:'駅に行きます обозначает движение к станции.'},{id:'starter-destination-2',type:'choice',prompt:'Как читается частица へ в «公園へ行きます»?',options:['э','хэ','ни'],answerIndex:0,feedback:'Частица へ читается «э».'},{id:'starter-destination-3',type:'input',prompt:'Напишите: «Иду в школу». Используйте 学校 и 行きます; укажите направление или пункт назначения.',accepted:['学校に行きます','学校へ行きます','がっこうにいきます','がっこうへいきます','学校にいきます','学校へいきます','がっこうに行きます','がっこうへ行きます'],errors:[{answers:['学校で行きます','がっこうでいきます','学校でいきます','がっこうで行きます'],feedback:'Для пункта назначения с 行きます используйте に или へ; で здесь не обозначает направление.'}],feedback:'С 行きます здесь возможны и に для пункта назначения, и へ для направления.'}],sources:[particles]
  },
  {
    id:'starter-place-action',title:'Где происходит действие: で',goal:'Отличать место действия с で от места нахождения с に.',prerequisites:['starter-destination'],
    explanation:'で обозначает место, где совершается действие. Для нахождения с います и あります в предыдущих уроках использовалось に.',
    grammar:['場所で動作: место действия'],vocabulary:['図書館（としょかん）— библиотека','読みます（よみます）— читаю','公園（こうえん）— парк'],
    examples:[{japanese:'図書館で本を読みます。',reading:'としょかんで ほんを よみます。',translation:'Читаю книгу в библиотеке.'},{japanese:'公園で水を飲みます。',reading:'こうえんで みずを のみます。',translation:'Пью воду в парке.'}],
    exercises:[{id:'starter-place-action-1',type:'choice',prompt:'Как сказать «Читаю книгу в библиотеке»?',options:['図書館で本を読みます。','図書館に本を読みます。','図書館へ本があります。'],answerIndex:0,feedback:'で обозначает место, где происходит чтение.'},{id:'starter-place-action-2',type:'choice',prompt:'Что делает говорящий в парке в «公園で水を飲みます。»?',options:['Пьёт воду.','Читает книгу.','Идёт на станцию.'],answerIndex:0,feedback:'水を飲みます — пить воду.'}],sources:[particles]
  },
  {
    id:'starter-from-to',title:'Маршрут: から и まで',goal:'Указывать начало и конец маршрута.',prerequisites:['starter-place-action'],
    explanation:'から обозначает исходную точку, まで — конечную границу маршрута. Они могут использоваться и для других границ, например времени.',
    grammar:['場所から場所まで: от места до места'],vocabulary:['駅（えき）— станция','学校（がっこう）— школа','歩きます（あるきます）— иду пешком'],
    examples:[{japanese:'駅から学校まで歩きます。',reading:'えきから がっこうまで あるきます。',translation:'Иду пешком от станции до школы.'},{japanese:'学校から公園まで歩きます。',reading:'がっこうから こうえんまで あるきます。',translation:'Иду пешком от школы до парка.'}],
    exercises:[{id:'starter-from-to-1',type:'choice',prompt:'Где начинается маршрут в «駅から学校まで歩きます。»?',options:['На станции.','В школе.','В парке.'],answerIndex:0,feedback:'駅から — от станции.'},{id:'starter-from-to-2',type:'choice',prompt:'Что означает «学校から公園まで»?',options:['От школы до парка.','От парка до школы.','В школе и в парке.'],answerIndex:0,feedback:'から отмечает начало, まで — конец маршрута.'}],sources:[irodori,particles]
  },
  {
    id:'starter-invitation',title:'Предложение вместе: ましょう',goal:'Распознавать вежливое предложение сделать что-то вместе.',prerequisites:['starter-from-to'],
    explanation:'Вежливая форма на ましょう может выражать предложение сделать действие вместе. Её перевод зависит от ситуации.',
    grammar:['〜ましょう: предложение действия'],vocabulary:['行きましょう（いきましょう）— пойдёмте','歩きましょう（あるきましょう）— пойдёмте пешком','一緒に（いっしょに）— вместе'],
    examples:[{japanese:'一緒に公園へ行きましょう。',reading:'いっしょに こうえんへ いきましょう。',translation:'Давайте вместе пойдём в парк.'},{japanese:'駅まで歩きましょう。',reading:'えきまで あるきましょう。',translation:'Давайте дойдём пешком до станции.'}],
    exercises:[{id:'starter-invitation-1',type:'choice',prompt:'Что означает «駅まで歩きましょう。»?',options:['Давайте дойдём пешком до станции.','Я не дошёл до станции.','Где находится станция?'],answerIndex:0,feedback:'歩きましょう здесь предлагает пройти пешком.'},{id:'starter-invitation-2',type:'choice',prompt:'Как предложить пойти вместе в парк?',options:['一緒に公園へ行きましょう。','公園に猫がいます。','公園で水を飲みませんでした。'],answerIndex:0,feedback:'一緒に — вместе; 行きましょう — давайте пойдём.'}],sources:[irodori,konomi]
  }
];

export function getPlacesLessons() { return structuredClone(placeLessons); }
