import { getCurriculum } from './curriculum.mjs';

const notes = {
  'starter-topic-copula': {
    construction:'は / です', meaning:'Тема и вежливое утверждение',
    usage:'После темы ставится は; существительное с です оформляет вежливое утверждение.',
    limitations:'は имеет и другие употребления. Тема не всегда совпадает с подлежащим.',
    comparisons:[{lessonId:'starter-negative-copula',explanation:'です утверждает; ではありません выражает отрицание.'},{lessonId:'starter-question-ka',explanation:'Добавление か после です оформляет вопрос.'}]
  },
  'starter-negative-copula': {
    construction:'ではありません', meaning:'Вежливое отрицание после существительного',
    usage:'После существительного ではありません выражает отрицание.',
    limitations:'В разговорной речи встречаются другие формы; отрицание глаголов и прилагательных строится иначе.',
    comparisons:[{lessonId:'starter-topic-copula',explanation:'です утверждает; ではありません выражает отрицание.'}]
  },
  'starter-question-ka': {
    construction:'ですか', meaning:'Вежливый вопрос',
    usage:'か после です оформляет вежливый вопрос.',
    limitations:'Вопросы возможны и с другими формами; одна частица か не охватывает все способы задавать вопросы.',
    comparisons:[{lessonId:'starter-topic-copula',explanation:'ですか оформляет вопрос; вопрос с です возможен и с вопросительной интонацией.'}]
  },
  'starter-also-mo': {
    construction:'も', meaning:'Тоже',
    usage:'も после слова добавляет значение «тоже»; смысл зависит от контекста.',
    limitations:'Значение зависит от конструкции; в этих примерах も заменяет тематическую は.',
    comparisons:[{lessonId:'starter-topic-copula',explanation:'は обозначает тему; も добавляет значение «тоже».'}]
  },
  'starter-possessive-no': {
    construction:'の', meaning:'Связь существительных, в том числе принадлежность',
    usage:'Первое существительное уточняет второе; в данных примерах оно обозначает владельца.',
    limitations:'の не всегда обозначает владение: связь существительных может быть и иной.',
    comparisons:[{lessonId:'starter-also-mo',explanation:'の связывает существительные; も добавляет значение «тоже».'}]
  },
  'starter-polite-verbs': {
    construction:'〜ます', meaning:'Вежливая форма действия',
    usage:'Глагол в форме на ます вежливо обозначает действие в настоящем или будущем; время определяется контекстом.',
    limitations:'Способ образования основы зависит от глагола. Форма ます сама по себе не различает настоящее и будущее.',
    comparisons:[{lessonId:'starter-verb-negative',explanation:'ます утверждает действие, а ません выражает его отрицание.'}]
  },
  'starter-object-wo': {
    construction:'существительное + を + глагол', meaning:'Прямой объект действия',
    usage:'を отмечает прямой объект; частица произносится «о».',
    limitations:'を также встречается в других конструкциях, например с обозначением пути; не каждый глагол принимает прямой объект.',
    comparisons:[{lessonId:'starter-time-ni',explanation:'を может отмечать объект действия, а に после точного времени — время действия.'}]
  },
  'starter-verb-negative': {
    construction:'〜ません', meaning:'Вежливое отрицание действия',
    usage:'В вежливой отрицательной форме глагола используется ません вместо ます.',
    limitations:'Отрицание существительных и прилагательных образуется иначе; время определяется контекстом.',
    comparisons:[{lessonId:'starter-polite-verbs',explanation:'ます утверждает действие, а ません выражает отрицание.'},{lessonId:'starter-negative-copula',explanation:'ません используется для глагола; ではありません в данном курсе — после существительного.'}]
  },
  'starter-time-ni': {
    construction:'время на часах + に', meaning:'Время действия',
    usage:'に после конкретного времени на часах указывает, когда совершается действие.',
    limitations:'Не все выражения времени требуют に; частица имеет и другие значения.',
    comparisons:[{lessonId:'starter-object-wo',explanation:'に после точного времени указывает время действия; を может отмечать объект.'}]
  },
  'starter-polite-past': {
    construction:'〜ました', meaning:'Вежливое прошедшее действие',
    usage:'Вежливая форма глагола на ました обозначает прошедшее действие.',
    limitations:'Контекст определяет детали действия; русское совершенное или несовершенное время не выводится однозначно из одной формы.',
    comparisons:[{lessonId:'starter-polite-verbs',explanation:'ました обозначает прошлое; ます — непрошедшую форму.'},{lessonId:'starter-past-negative',explanation:'ました утверждает прошедшее действие, а ませんでした отрицает его.'}]
  },
  'starter-past-negative': {
    construction:'〜ませんでした', meaning:'Вежливое отрицание прошедшего действия',
    usage:'Форма глагола на ませんでした вежливо отрицает прошедшее действие.',
    limitations:'Это форма глагола; отрицательные формы существительных и прилагательных строятся иначе.',
    comparisons:[{lessonId:'starter-polite-past',explanation:'ました утверждает действие в прошлом; ませんでした его отрицает.'},{lessonId:'starter-verb-negative',explanation:'ません — непрошедшее отрицание, ませんでした — прошедшее.'}]
  },
  'starter-past-question': {
    construction:'〜ましたか', meaning:'Вежливый вопрос о прошедшем действии',
    usage:'か после вежливой прошедшей формы глагола оформляет вопрос.',
    limitations:'В зависимости от контекста и стиля вопросы могут оформляться и иначе; приведена одна вежливая модель.',
    comparisons:[{lessonId:'starter-polite-past',explanation:'ました утверждает прошедшее действие; ましたか оформляет вопрос о нём.'},{lessonId:'starter-question-ka',explanation:'か оформляет вопрос и после です, и после вежливой формы глагола; сами конструкции различаются.'}]
  },
  'starter-polite-request': {
    construction:'〜てください / 〜でください', meaning:'Вежливая просьба выполнить действие',
    usage:'После формы глагола на て или で ください выражает просьбу.',
    limitations:'Форма て/で образуется по-разному в зависимости от глагола; уместность просьбы зависит от ситуации и отношений собеседников.',
    comparisons:[{lessonId:'starter-permission',explanation:'〜てください просит собеседника выполнить действие; 〜てもいいですか спрашивает разрешение.'}]
  },
  'starter-permission': {
    construction:'〜てもいいですか / 〜でもいいですか', meaning:'Вопрос о разрешении',
    usage:'Форма глагола на て или で с もいいですか вежливо спрашивает, разрешено ли действие.',
    limitations:'Кто совершает действие, определяется контекстом; форма не является просьбой собеседнику выполнить действие.',
    comparisons:[{lessonId:'starter-polite-request',explanation:'〜てもいいですか спрашивает разрешение; 〜てください выражает просьбу выполнить действие.'}]
  },
  'starter-shop-question': {
    construction:'いくらですか', meaning:'Вопрос о цене',
    usage:'いくらですか спрашивает, сколько стоит предмет; この стоит перед существительным, а これ употребляется самостоятельно.',
    limitations:'いくら может употребляться и в других конструкциях; здесь рассмотрен конкретно вопрос о цене.',
    comparisons:[{lessonId:'starter-question-ka',explanation:'Обе конструкции используют ですか для вопроса; いくら уточняет, что спрашивают цену.'}]
  },
  'starter-place-existence': {
    construction:'場所に物があります',meaning:'Наличие или расположение предмета',
    usage:'に обозначает место нахождения; あります употребляется для неодушевлённого предмета.',
    limitations:'Выбор あります и います зависит от того, о чём идёт речь; возможны другие модели предложения.',
    comparisons:[{lessonId:'starter-person-existence',explanation:'Для человека или животного в обычной ситуации используется います.'}]
  },
  'starter-person-existence': {
    construction:'場所に人・動物がいます',meaning:'Нахождение человека или животного',
    usage:'に обозначает место, а います используется для человека или животного.',
    limitations:'Рассмотрена базовая модель; отдельные контексты выбора глагола могут быть сложнее.',
    comparisons:[{lessonId:'starter-place-existence',explanation:'Для неодушевлённого предмета в базовой модели используется あります.'}]
  },
  'starter-location': {
    construction:'場所の上 / 下に',meaning:'Положение относительно предмета',
    usage:'の связывает ориентир с 上 или 下; に обозначает получившееся место нахождения.',
    limitations:'Перевод верхних и нижних пространственных отношений зависит от контекста.',
    comparisons:[{lessonId:'starter-place-action',explanation:'に отмечает место нахождения; で может отмечать место действия.'}]
  },
  'starter-destination': {
    construction:'場所に / へ行きます',meaning:'Направление движения и пункт назначения',
    usage:'に указывает пункт назначения, へ — направление; частица へ читается «э».',
    limitations:'В простых фразах движения обе частицы часто возможны, но не взаимозаменяемы во всех конструкциях.',
    comparisons:[{lessonId:'starter-place-action',explanation:'に и へ используются с движением к месту; で отмечает место действия.'}]
  },
  'starter-place-action': {
    construction:'場所で動作',meaning:'Место действия',
    usage:'で обозначает место, где совершается действие.',
    limitations:'У で есть другие употребления; место нахождения с あります и います выражается иначе.',
    comparisons:[{lessonId:'starter-person-existence',explanation:'で отмечает место действия; に с います отмечает место нахождения.'}]
  },
  'starter-from-to': {
    construction:'場所から場所まで',meaning:'Начало и конец маршрута',
    usage:'から отмечает исходную точку, まで — конечную границу.',
    limitations:'Обе частицы употребляются и вне маршрутов, например для временных границ.',
    comparisons:[{lessonId:'starter-destination',explanation:'から и まで задают границы маршрута; に или へ могут обозначать пункт назначения или направление.'}]
  },
  'starter-invitation': {
    construction:'〜ましょう',meaning:'Вежливое предложение действия',
    usage:'Форма на ましょう может выражать предложение сделать что-либо вместе.',
    limitations:'Точный смысл и уместность предложения зависят от ситуации.',
    comparisons:[{lessonId:'starter-polite-request',explanation:'ましょう может предлагать совместное действие; てください просит собеседника выполнить действие.'}]
  },
  'starter-means-de': {construction:'手段・言語 + で',meaning:'Средство действия или язык',usage:'で может обозначать средство действия или язык речи.',limitations:'У で есть и другие употребления, включая место действия.',comparisons:[{lessonId:'starter-place-action',explanation:'で может обозначать средство или место; смысл зависит от контекста.'}]},
  'starter-give-receive': {construction:'人に物をあげます / もらいます',meaning:'Передача и получение',usage:'あげます и もらいます описывают передачу с разных точек зрения.',limitations:'Выбор глагола зависит от направления передачи и перспективы говорящего.',comparisons:[{lessonId:'starter-object-wo',explanation:'を отмечает передаваемый предмет; に — участника передачи.'}]},
  'starter-i-adjective': {construction:'い / くない',meaning:'Отрицание い-прилагательного',usage:'У 高い конечное い заменяется на くない.',limitations:'Есть исключения, например いい → よくない.',comparisons:[{lessonId:'starter-na-adjective',explanation:'な-прилагательные образуют отрицание иначе.'}]},
  'starter-na-adjective': {construction:'な-прилагательное + です / ではありません',meaning:'Утверждение и отрицание признака',usage:'静かです утверждает признак, 静かではありません отрицает.',limitations:'Разговорные варианты и прошедшие формы здесь не рассматриваются.',comparisons:[{lessonId:'starter-i-adjective',explanation:'い-прилагательные используют другую отрицательную форму.'}]},
  'starter-adjective-noun': {construction:'高い本 / 静かな部屋',meaning:'Признак перед существительным',usage:'Перед существительным い-прилагательное сохраняет い, а な-прилагательное получает な.',limitations:'Принадлежность прилагательного к группе необходимо знать отдельно.',comparisons:[{lessonId:'starter-na-adjective',explanation:'な ставится перед существительным, но не перед です в сказуемом.'}]},
  'starter-like': {construction:'物が好きです',meaning:'Выражение предпочтения',usage:'好き — な-прилагательное; предмет предпочтения часто отмечается が.',limitations:'Рассмотрена простая модель; возможны другие темы и контексты.',comparisons:[{lessonId:'starter-na-adjective',explanation:'好き относится к な-прилагательным.'}]},
  'starter-reason-kara': {construction:'причина + から',meaning:'Объяснение причины',usage:'から после предложения может связывать причину с результатом.',limitations:'から также отмечает исходную точку или временную границу.',comparisons:[{lessonId:'starter-from-to',explanation:'Здесь から связывает причину с результатом; в маршруте отмечает исходную точку.'}]},
  'starter-counter-general': {construction:'ひとつ / ふたつ',meaning:'Общий счёт предметов',usage:'ひとつ и ふたつ обозначают одну и две штуки.',limitations:'Выбор счётного слова зависит от предмета и контекста.',comparisons:[{lessonId:'starter-counter-flat',explanation:'枚 используется для плоских предметов.'}]},
  'starter-counter-people': {construction:'一人 / 二人',meaning:'Счёт людей',usage:'一人 и 二人 читаются ひとり и ふたり.',limitations:'Другие количества людей имеют другие чтения.',comparisons:[{lessonId:'starter-counter-general',explanation:'Для людей используются отдельные счётные формы.'}]},
  'starter-counter-flat': {construction:'一枚 / 二枚',meaning:'Счёт плоских предметов',usage:'枚 используется для плоских предметов, например листов.',limitations:'Выбор счётного слова зависит от предмета.',comparisons:[{lessonId:'starter-counter-people',explanation:'Для людей используется другое счётное слово.'}]},
  'starter-frequency': {construction:'期間に回数',meaning:'Частота действия',usage:'週に一回 означает раз в неделю.',limitations:'Другие единицы времени и счётные формы требуют отдельных чтений.',comparisons:[{lessonId:'starter-travel-time',explanation:'Частота и длительность отвечают на разные вопросы.'}]},
  'starter-travel-time': {construction:'число + 分',meaning:'Длительность в минутах',usage:'Число с 分 может обозначать длительность.',limitations:'Чтение 分 зависит от числа; возможно и значение минут на часах.',comparisons:[{lessonId:'starter-frequency',explanation:'Длительность отличается от частоты.'}]},
  'starter-noun-past': {construction:'名詞でした / ではありませんでした',meaning:'Именное сказуемое в прошлом',usage:'でした выражает прошлое, ではありませんでした — отрицание в прошлом.',limitations:'Отрицание и прошлое прилагательных имеют свои формы.',comparisons:[{lessonId:'starter-adjective-past',explanation:'い- и な-прилагательные образуют прошлое по-разному.'}]},
  'starter-adjective-past': {construction:'高かったです / 静かでした',meaning:'Прошедшее признака',usage:'い-прилагательное меняет окончание, な-прилагательное использует でした.',limitations:'Исключения и отрицательные формы требуют отдельной проверки.',comparisons:[{lessonId:'starter-noun-past',explanation:'Именное сказуемое также может использовать でした.'}]},
  'starter-comparison': {construction:'AはBより… / 一番',meaning:'Сравнение и превосходная степень',usage:'より вводит объект сравнения; 一番 указывает на высшую степень в группе.',limitations:'Группа для 一番 должна быть понятна из контекста.',comparisons:[{lessonId:'starter-i-adjective',explanation:'Прилагательное передаёт сравниваемый признак.'}]},
  'starter-want-object': {construction:'物が欲しいです',meaning:'Желание иметь предмет',usage:'欲しい в простой фразе выражает желание иметь предмет; предмет часто отмечен が.',limitations:'При выражении желаний других людей выбор формы зависит от контекста и требует отдельного изучения.',comparisons:[{lessonId:'starter-want-action',explanation:'欲しい выражает желание иметь предмет; たい — желание выполнить действие.'}]},
  'starter-want-action': {construction:'動詞のます形の基礎 + たいです',meaning:'Желание выполнить действие',usage:'たい присоединяется к основе вежливой формы глагола: 読みます → 読みたいです.',limitations:'Здесь рассматривается желание говорящего; употребление о других людях требует отдельного изучения.',comparisons:[{lessonId:'starter-want-object',explanation:'たい выражает желание совершить действие, 欲しい — желание иметь предмет.'}]},
  'starter-purpose-motion': {construction:'動詞のます形の基礎 + に行きます',meaning:'Движение с целью',usage:'Основа глагола с に行きます может обозначать цель движения: 読みに行きます.',limitations:'Место назначения и цель действия выражаются разными частицами; приведена только базовая модель.',comparisons:[{lessonId:'starter-destination',explanation:'に или へ может отмечать пункт назначения; основа глагола с に обозначает цель похода.'}]},
  'starter-te-form': {construction:'食べて / 読んで / 書いて',meaning:'Форма て знакомых глаголов',usage:'Форма зависит от глагола: 食べる → 食べて, 読む → 読んで, 書く → 書いて.',limitations:'Эти три примера не заменяют полную таблицу образования формы て/で.',comparisons:[{lessonId:'starter-polite-request',explanation:'Форма て/で с ください может выражать просьбу.'}]},
  'starter-prohibition': {construction:'〜てはいけません / 〜ではいけません',meaning:'Запрет действия',usage:'После формы глагола на て/で はいけません выражает запрет.',limitations:'Уместность формулировки зависит от ситуации; она не является вопросом о разрешении.',comparisons:[{lessonId:'starter-permission',explanation:'〜てはいけません запрещает действие; 〜てもいいですか спрашивает разрешение.'}]},
  'starter-progressive': {construction:'〜ています / 〜でいます',meaning:'Действие в процессе',usage:'Форма て/で с います может обозначать действие, происходящее сейчас.',limitations:'С некоторыми глаголами ている выражает состояние; значение зависит от глагола и контекста.',comparisons:[{lessonId:'starter-polite-verbs',explanation:'Форма ます сама по себе не указывает, что действие происходит прямо сейчас.'}]},
  'starter-connect-actions': {construction:'〜て / 〜で、動詞',meaning:'Связь действий',usage:'Форма て/で может соединять действия в одном предложении.',limitations:'Она имеет и другие значения; порядок и связь зависят от контекста.',comparisons:[{lessonId:'starter-after-tekara',explanation:'てから явно указывает, что следующее действие происходит после первого.'}]},
  'starter-after-tekara': {construction:'〜てから / 〜でから',meaning:'После выполнения действия',usage:'После формы て/で から указывает на последующее действие.',limitations:'Значение зависит от контекста; не путайте с причинным から.',comparisons:[{lessonId:'starter-before-maeni',explanation:'てから выражает «после», 前に — «перед».'}]},
  'starter-obligation': {construction:'〜なければなりません',meaning:'Необходимость действия',usage:'Форма выражает необходимость сделать действие.',limitations:'Образование зависит от глагола; существуют другие способы выражения обязанности.',comparisons:[{lessonId:'starter-no-need',explanation:'なくてもいいです означает отсутствие необходимости.'}]},
  'starter-no-need': {construction:'〜なくてもいいです',meaning:'Отсутствие необходимости',usage:'Форма сообщает, что действие можно не делать.',limitations:'Это не означает запрет совершать действие.',comparisons:[{lessonId:'starter-prohibition',explanation:'てはいけません выражает запрет, а не необязательность.'}]},
  'starter-ability-koto': {construction:'辞書形 + ことができます',meaning:'Умение или возможность',usage:'Словарная форма глагола с ことができます может выражать умение или возможность.',limitations:'Конкретный смысл зависит от контекста.',comparisons:[{lessonId:'starter-want-action',explanation:'たい выражает желание, а ことができます — умение или возможность.'}]},
  'starter-before-maeni': {construction:'辞書形 + 前に',meaning:'Перед действием',usage:'Словарная форма глагола с 前に указывает, перед каким действием происходит другое.',limitations:'Рассмотрена конструкция с глаголом; у 前に есть и другие употребления.',comparisons:[{lessonId:'starter-after-tekara',explanation:'前に — перед действием; てから — после него.'}]}

  ,'starter-experience': {construction:'た形 + ことがあります',meaning:'Прошлый опыт',usage:'Прошедшая простая форма с ことがあります описывает опыт.',limitations:'Конкретное время события обычно не указано.',comparisons:[{lessonId:'starter-polite-past',explanation:'Прошедшая форма может сообщать о конкретном событии.'}]}
  ,'starter-tari-list': {construction:'た形 + り、た形 + りします',meaning:'Примеры действий',usage:'たり перечисляет некоторые действия.',limitations:'Порядок и полнота перечисления не утверждаются.',comparisons:[{lessonId:'starter-connect-actions',explanation:'て также связывает действия, но не отмечает их как примеры.'}]}
  ,'starter-become': {construction:'く / になります',meaning:'Изменение состояния',usage:'い меняется на く; после な-прилагательного и существительного ставится に.',limitations:'У いい особая форма よく.',comparisons:[{lessonId:'starter-i-adjective',explanation:'Форма зависит от типа прилагательного.'}]}
  ,'starter-plain-polite': {construction:'読む / 読みます',meaning:'Простая и вежливая формы',usage:'Формы различаются по стилю и спряжению.',limitations:'Выбор зависит от ситуации и отношений.',comparisons:[{lessonId:'starter-polite-verbs',explanation:'Урок рассматривает вежливые формы.'}]}
  ,'starter-opinion': {construction:'普通形 + と思います',meaning:'Мнение',usage:'と отмечает содержание мысли.',limitations:'Перед と утверждение с существительным или な-прилагательным использует だ.',comparisons:[{lessonId:'starter-quoted-speech',explanation:'と言いました передаёт сказанное.'}]}
  ,'starter-quoted-speech': {construction:'普通形 + と言いました',meaning:'Передача слов',usage:'と отмечает содержание сказанного.',limitations:'В прямой цитате сохраняются исходные слова.',comparisons:[{lessonId:'starter-opinion',explanation:'と思います передаёт мысль говорящего.'}]}

  ,'starter-relative-clause': {construction:'普通形 + 名詞',meaning:'Определение существительного',usage:'Предложение стоит перед определяемым существительным.',limitations:'Исполнитель внутри определения часто отмечается が.',comparisons:[{lessonId:'starter-adjective-noun',explanation:'Прилагательное также может определять существительное.'}]}
  ,'starter-toki-before': {construction:'辞書形 + とき',meaning:'Время до события',usage:'В данном контексте словарная форма обозначает предстоящее событие.',limitations:'Временная связь зависит от глагола и контекста.',comparisons:[{lessonId:'starter-toki-after',explanation:'た形 может указывать на уже завершённое событие.'}]}
  ,'starter-toki-after': {construction:'た形 + とき',meaning:'Время после события',usage:'た形 указывает на завершение события к моменту другого действия.',limitations:'Смысл временной связи зависит от глагола и контекста.',comparisons:[{lessonId:'starter-toki-before',explanation:'辞書形 может указывать на ещё не наступившее событие.'}]}
  ,'starter-condition-to': {construction:'普通形非過去 + と',meaning:'Закономерное условие',usage:'と связывает условие с закономерным результатом.',limitations:'В результате обычно не выражается воля или просьба говорящего.',comparisons:[{lessonId:'starter-condition-tara',explanation:'たら может вводить условие для действия по желанию говорящего.'}]}
  ,'starter-favor-kureru': {construction:'て形 + くれます',meaning:'Действие для говорящего',usage:'Другой человек выполняет услугу для говорящего или его круга.',limitations:'Направление услуги зависит от точки зрения.',comparisons:[{lessonId:'starter-give-receive',explanation:'くれる также связано с направлением передачи.'}]}
  ,'starter-condition-tara': {construction:'た形 + ら',meaning:'Условие',usage:'たら может вводить условие будущего действия.',limitations:'Конструкция имеет и другие контекстные значения.',comparisons:[{lessonId:'starter-even-if',explanation:'ても выражает уступку, а не только условие.'}]}
  ,'starter-even-if': {construction:'て形 + も',meaning:'Уступка',usage:'ても может означать «даже если».',limitations:'В てもいい выражается разрешение.',comparisons:[{lessonId:'starter-permission',explanation:'てもいいですか спрашивает о разрешении.'}]}

  ,'next-explanation': {construction:'普通形 + んです',meaning:'Объяснение и уточнение',usage:'んです связывает высказывание с ситуацией.',limitations:'После существительных и な-прилагательных употребляется なんです.',comparisons:[{lessonId:'starter-reason-kara',explanation:'から явно связывает причину и следствие.'}]}
  ,'next-polite-favor': {construction:'て形 + いただけませんか',meaning:'Вежливая просьба',usage:'Вежливо попросите собеседника выполнить действие.',limitations:'Уместность зависит от отношений и ситуации.',comparisons:[{lessonId:'starter-polite-request',explanation:'てください тоже выражает просьбу.'}]}
  ,'next-advice': {construction:'た形 + らいい',meaning:'Совет',usage:'たらいいです может предлагать совет.',limitations:'Значение зависит от контекста.',comparisons:[{lessonId:'starter-condition-tara',explanation:'たら также вводит условие.'}]}
  ,'next-intention': {construction:'辞書形 + つもりです',meaning:'Намерение',usage:'Выражает намерение совершить действие.',limitations:'Не гарантирует осуществления плана.',comparisons:[{lessonId:'starter-want-action',explanation:'たい выражает желание.'}]}
  ,'next-simultaneous': {construction:'ます-основа + ながら',meaning:'Одновременные действия',usage:'ながら вводит сопутствующее действие.',limitations:'Обычно исполнитель один; главное действие стоит в конце.',comparisons:[{lessonId:'starter-after-tekara',explanation:'てから выражает последовательность.'}]}
  ,'next-new-ability': {construction:'可能形 + ようになる',meaning:'Изменение умения',usage:'Выражает приобретённую возможность.',limitations:'ようになる также описывает другие изменения.',comparisons:[{lessonId:'starter-ability-koto',explanation:'ことができます сообщает о возможности без обязательного указания на изменение.'}]}
  ,'next-favor-morau': {construction:'て形 + もらう',meaning:'Полученная услуга',usage:'Описывает помощь с точки зрения получателя.',limitations:'Помощник обычно отмечается に.',comparisons:[{lessonId:'starter-favor-kureru',explanation:'てくれる представляет услугу со стороны помощника.'}]}

  ,'continuation-reason-node': {construction:'普通形 + ので',meaning:'Причина',usage:'ので связывает причину и следствие.',limitations:'После существительных и な-прилагательных используется なので.',comparisons:[{lessonId:'starter-reason-kara',explanation:'から тоже вводит причину.'}]}
  ,'continuation-contrast-keredo': {construction:'普通形 + けれど',meaning:'Противопоставление',usage:'けれど связывает противопоставленные факты.',limitations:'Существует разговорный вариант けど.',comparisons:[{lessonId:'continuation-unexpected-noni',explanation:'のに подчёркивает неожиданность результата.'}]}
  ,'continuation-reasons-shi': {construction:'普通形 + し',meaning:'Причины и признаки',usage:'し перечисляет признаки или причины.',limitations:'Перечисление может быть неполным.',comparisons:[{lessonId:'continuation-reason-node',explanation:'ので связывает причину со следствием.'}]}
  ,'continuation-unexpected-noni': {construction:'普通形 + のに',meaning:'Неожиданный контраст',usage:'のに связывает факт с неожиданным результатом.',limitations:'После существительных и な-прилагательных используется なのに.',comparisons:[{lessonId:'continuation-contrast-keredo',explanation:'けれど выражает противопоставление.'}]}
  ,'continuation-habit-you-ni': {construction:'辞書形 / ない形 + ようにする',meaning:'Усилие и привычка',usage:'ようにしています может описывать регулярное усилие.',limitations:'Не гарантирует успеха при каждом повторении.',comparisons:[{lessonId:'next-new-ability',explanation:'ようになる описывает изменение состояния или способности.'}]}
  ,'continuation-appearance-sou': {construction:'形容詞の語幹 + そうです',meaning:'Впечатление по виду',usage:'そうです выражает впечатление по внешнему виду.',limitations:'Отличается от передачи услышанного с обычной формой.',comparisons:[{lessonId:'starter-opinion',explanation:'と思います выражает мнение.'}]}

  ,'continuation-reported-source': {construction:'名詞 + によれば、普通形 + そうです',meaning:'Сведения с указанием источника',usage:'によれば называет источник, そうです передаёт услышанное.',limitations:'Не путайте с формой そうです для впечатления по виду.',comparisons:[{lessonId:'continuation-appearance-sou',explanation:'Видимое впечатление строится иначе, чем передача услышанного.'}]}
  ,'continuation-decide-koto': {construction:'辞書形 + ことにしました',meaning:'Принятое решение',usage:'Сообщает о выборе выполнить действие.',limitations:'Кто принял решение, определяется контекстом.',comparisons:[{lessonId:'continuation-arranged-koto',explanation:'ことになりました представляет решение как сложившийся результат.'}]}
  ,'continuation-arranged-koto': {construction:'辞書形 + ことになりました',meaning:'Сложившееся решение',usage:'Сообщает о решении или договорённости как о результате.',limitations:'Не определяет само по себе, кто принял решение.',comparisons:[{lessonId:'continuation-decide-koto',explanation:'ことにしました может описывать личный выбор.'}]}
  ,'continuation-report-instruction': {construction:'人に + 辞書形 / ない形 + ように言いました',meaning:'Передача просьбы или указания',usage:'に отмечает адресата, ように言いました передаёт указание.',limitations:'Уместность перевода зависит от отношений и контекста.',comparisons:[{lessonId:'starter-quoted-speech',explanation:'と言いました передаёт содержание высказывания.'}]}
  ,'continuation-prepare-oku': {construction:'て形 + おきます',meaning:'Предварительная подготовка',usage:'Обозначает действие, выполненное заранее для подготовки.',limitations:'У ておく есть и другие употребления.',comparisons:[{lessonId:'starter-after-tekara',explanation:'てから связывает действия последовательностью.'}]}
  ,'continuation-regret-shimau': {construction:'て形 + しまいました',meaning:'Нежелательный результат',usage:'В контексте может выражать сожаление о результате.',limitations:'Также может подчёркивать завершённость без сожаления.',comparisons:[{lessonId:'starter-polite-past',explanation:'Прошедшая форма сама по себе не выражает сожаления.'}]}

  ,'continuation-every-time': {construction:'辞書形 + たびに',meaning:'Каждый раз',usage:'Одно событие повторяется при каждом наступлении другого.',limitations:'С существительным используется のたびに.',comparisons:[{lessonId:'starter-frequency',explanation:'Частоту можно также выразить числом раз за период.'}]}
  ,'continuation-purpose-tame': {construction:'辞書形 + ために',meaning:'Цель',usage:'Словарная форма волевого глагола с ために может выражать цель.',limitations:'ために имеет и причинное значение.',comparisons:[{lessonId:'starter-purpose-motion',explanation:'Основа глагола с に行きます также может указывать цель движения.'}]}
  ,'continuation-while-uchi': {construction:'状態 + うちに',meaning:'Пока сохраняется состояние',usage:'うちに указывает на действие до изменения состояния.',limitations:'Контекст определяет временную связь.',comparisons:[{lessonId:'starter-toki-before',explanation:'とき обозначает время события без обязательного акцента на изменении состояния.'}]}
  ,'continuation-thanks-okage': {construction:'名詞 + のおかげで',meaning:'Причина положительного результата',usage:'おかげで связывает фактор с благоприятным результатом.',limitations:'Оттенок благодарности зависит от контекста.',comparisons:[{lessonId:'continuation-cause-sei',explanation:'せいで часто указывает на причину нежелательного результата.'}]}
  ,'continuation-cause-sei': {construction:'名詞 + のせいで',meaning:'Причина нежелательного результата',usage:'せいで связывает причину с неприятным результатом.',limitations:'Фраза может звучать как обвинение.',comparisons:[{lessonId:'continuation-thanks-okage',explanation:'おかげで обычно связывают с положительным результатом.'}]}
  ,'continuation-not-necessarily': {construction:'普通形 + わけではありません',meaning:'Ограничение вывода',usage:'Отрицает конкретное обобщение или вывод.',limitations:'Не утверждает автоматически противоположное.',comparisons:[{lessonId:'starter-negative-copula',explanation:'Простое отрицание может прямо отрицать признак.'}]}

  ,'continuation-concession-monono': {construction:'普通形 + ものの',meaning:'Оговорка после признанного факта',usage:'ものの связывает факт с контрастирующим обстоятельством.',limitations:'Более формальное выражение; форма перед ним зависит от части речи.',comparisons:[{lessonId:'continuation-contrast-keredo',explanation:'けれど также связывает противопоставленные факты.'}]}
  ,'continuation-depending-oujite': {construction:'名詞 + に応じて',meaning:'Соответствие условиям',usage:'に応じて указывает условие, в зависимости от которого меняется выбор или действие.',limitations:'Перед に応じて стоит существительное.',comparisons:[{lessonId:'starter-condition-to',explanation:'Условное と выражает закономерное следствие.'}]}
  ,'continuation-even-assuming': {construction:'普通形 + としても',meaning:'Допущение',usage:'としても вводит допущение, при котором сохраняется последующий вывод.',limitations:'Форма перед конструкцией зависит от части речи.',comparisons:[{lessonId:'starter-even-if',explanation:'ても также может выражать уступительное условие.'}]}
  ,'continuation-as-long-kagiri': {construction:'普通形 + 限り',meaning:'Пока условие выполняется',usage:'限り указывает предел условия, при котором справедливо утверждение.',limitations:'У 限り есть и другие значения в зависимости от контекста.',comparisons:[{lessonId:'continuation-while-uchi',explanation:'うちに может описывать действие до изменения состояния.'}]}
  ,'continuation-compared-kurabete': {construction:'名詞 + に比べて',meaning:'Основание сравнения',usage:'に比べて называет объект, с которым проводится сравнение.',limitations:'Сравниваемый признак следует понимать из контекста.',comparisons:[{lessonId:'starter-comparison',explanation:'より также вводит объект сравнения.'}]}

  ,'continuation-topic-tsuite': {construction:'名詞 + について',meaning:'Тема сообщения',usage:'について отмечает тему разговора или текста.',limitations:'Само выражение не сообщает вывод о теме.',comparisons:[{lessonId:'starter-topic-copula',explanation:'は также может отмечать тему высказывания.'}]}
  ,'continuation-contrast-ippou': {construction:'普通形 + 一方',meaning:'Сопоставление сторон',usage:'一方 может связывать разные стороны ситуации.',limitations:'Форма перед 一方 зависит от части речи.',comparisons:[{lessonId:'continuation-concession-monono',explanation:'ものの тоже связывает факт с контрастирующим обстоятельством.'}]}
  ,'continuation-basis-kotokara': {construction:'普通形 + ことから',meaning:'Основание вывода',usage:'ことから вводит факт, на котором основан вывод.',limitations:'Оно не гарантирует достоверности вывода.',comparisons:[{lessonId:'continuation-reason-node',explanation:'ので также вводит причину.'}]}
  ,'continuation-after-consideration': {construction:'た形 + 上で',meaning:'Решение после предварительного шага',usage:'た上で связывает решение или действие с выполненной предварительной проверкой.',limitations:'У 上で есть и другие употребления.',comparisons:[{lessonId:'starter-after-tekara',explanation:'てから также обозначает последовательность действий.'}]}
  ,'continuation-range-watatte': {construction:'期間 + にわたって',meaning:'Временной охват',usage:'にわたって показывает период, охваченный событием.',limitations:'Конструкция может обозначать и другие виды протяжённости.',comparisons:[{lessonId:'starter-travel-time',explanation:'Длительность также можно выразить числом минут.'}]}

  ,'continuation-possibility-kamo': {construction:'普通形 + かもしれません',meaning:'Возможность',usage:'かもしれません выражает неопределённую возможность.',limitations:'Не утверждает, что событие произойдёт.',comparisons:[{lessonId:'continuation-expectation-hazu',explanation:'はずです выражает ожидание на основе сведений.'}]}
  ,'continuation-expectation-hazu': {construction:'普通形 + はずです',meaning:'Обоснованное ожидание',usage:'はずです выражает ожидание на основе знаний говорящего.',limitations:'Ожидание не гарантирует результата.',comparisons:[{lessonId:'continuation-possibility-kamo',explanation:'かもしれません выражает возможность без утверждения уверенности.'}]}
  ,'continuation-certainty-kimatte': {construction:'普通形 + に決まっています',meaning:'Сильная уверенность',usage:'に決まっています выражает уверенность говорящего.',limitations:'Это субъективное мнение и может звучать категорично.',comparisons:[{lessonId:'continuation-expectation-hazu',explanation:'はずです также выражает ожидание на основе сведений.'}]}
  ,'continuation-inference-wake': {construction:'普通形 + わけです',meaning:'Вывод из объяснения',usage:'わけです может выражать понятный из ситуации вывод.',limitations:'Не путайте с отрицанием вывода わけではありません.',comparisons:[{lessonId:'continuation-not-necessarily',explanation:'わけではありません ограничивает или отрицает вывод.'}]}
  ,'continuation-unlikely-souni': {construction:'ます形の基礎 + そうにありません',meaning:'Маловероятный исход',usage:'そうにありません выражает впечатление о маловероятности действия.',limitations:'Оно основано на признаках, а не гарантии.',comparisons:[{lessonId:'continuation-appearance-sou',explanation:'そうです может выражать впечатление по виду.'}]}

  ,'continuation-formal-topic': {construction:'名詞 + に関して',meaning:'Тема официального сообщения',usage:'に関して обозначает тему в более официальной речи.',limitations:'Контекст и отношения влияют на выбор выражения.',comparisons:[{lessonId:'continuation-topic-tsuite',explanation:'について также обозначает тему и подходит для разных ситуаций.'}]}
  ,'continuation-formal-setting': {construction:'名詞 + において',meaning:'Место или ситуация',usage:'において может указывать место или ситуацию события.',limitations:'В повседневной речи для места действия часто используется で.',comparisons:[{lessonId:'starter-place-action',explanation:'で может обозначать место действия.'}]}
  ,'continuation-formal-occasion': {construction:'名詞 + に際して',meaning:'В связи с особым случаем',usage:'に際して указывает событие или связанный с ним момент.',limitations:'Оборот часто встречается в официальной и письменной речи.',comparisons:[{lessonId:'starter-toki-before',explanation:'とき обозначает время события в более широком круге ситуаций.'}]}
  ,'continuation-formal-basis': {construction:'名詞 + に基づいて',meaning:'Основание решения',usage:'に基づいて называет данные или правило, на которых основано действие.',limitations:'Связь с основанием зависит от контекста.',comparisons:[{lessonId:'continuation-basis-kotokara',explanation:'ことから может вводить факт как основание вывода.'}]}
  ,'continuation-formal-medium': {construction:'名詞 + を通じて',meaning:'Средство передачи',usage:'を通じて может указывать канал или посредника.',limitations:'В других контекстах может указывать период.',comparisons:[{lessonId:'continuation-range-watatte',explanation:'にわたって также может указывать временной охват.'}]}

  ,'starter-plain-adjectives': {construction:'高い / 高くない; 静かだ / 静かじゃない',meaning:'Простые формы прилагательных',usage:'い- и な-прилагательные образуют утверждение и отрицание по-разному.',limitations:'Показаны только непрошедшие формы.',comparisons:[{lessonId:'starter-plain-polite',explanation:'Простые и вежливые формы выбираются с учётом ситуации.'}]}
  ,'starter-plain-noun': {construction:'名詞 + だ / じゃない',meaning:'Простое именное сказуемое',usage:'だ утверждает, じゃない отрицает сказуемое с существительным.',limitations:'В разговоре утверждение может употребляться и без だ.',comparisons:[{lessonId:'starter-negative-copula',explanation:'ではありません — вежливая отрицательная форма.'}]}
  ,'starter-deshou-confirm': {construction:'文 + でしょう？',meaning:'Просьба о подтверждении',usage:'В контексте общей информации и с восходящей интонацией でしょう может просить подтверждение.',limitations:'С другой интонацией и контекстом でしょう может выражать предположение.',comparisons:[{lessonId:'starter-question-ka',explanation:'か также может оформлять вежливый вопрос.'}]}
  ,'starter-favor-ageru': {construction:'人に + て形 + あげます',meaning:'Действие для другого',usage:'てあげます описывает услугу, оказанную другому человеку.',limitations:'Выражение может звучать свысока, особенно по отношению к старшему.',comparisons:[{lessonId:'starter-favor-kureru',explanation:'てくれる описывает услугу для говорящего или его круга.'}]}

  ,'starter-te-ichidan': {construction:'二類: る → て',meaning:'て-форма второй группы',usage:'У глагола второй группы замените る на て.',limitations:'Глагол на る не всегда относится ко второй группе.',comparisons:[{lessonId:'starter-te-u-tsu-ru',explanation:'У глаголов первой группы на る форма иная.'}]}
  ,'starter-te-u-tsu-ru': {construction:'一類: う / つ / る → って',meaning:'て-форма первой группы',usage:'Окончания う, つ и る заменяются на って.',limitations:'Правило для る относится к глаголам первой группы.',comparisons:[{lessonId:'starter-te-ichidan',explanation:'У глаголов второй группы る заменяется на て.'}]}
  ,'starter-te-mu-bu-nu': {construction:'一類: む / ぶ / ぬ → んで',meaning:'Форма на んで',usage:'У глаголов первой группы окончания む, ぶ и ぬ меняются на んで.',limitations:'Форма на で относится к той же группе употреблений, что и форма на て.',comparisons:[{lessonId:'starter-te-ku-gu',explanation:'Окончание ぐ образует форму на いで.'}]}
  ,'starter-te-ku-gu': {construction:'く → いて / ぐ → いで; 行く → 行って',meaning:'て/で-форма на く и ぐ',usage:'書く → 書いて, 泳ぐ → 泳いで.',limitations:'行く — исключение: 行って.',comparisons:[{lessonId:'starter-te-mu-bu-nu',explanation:'Окончания む, ぶ, ぬ дают んで.'}]}
  ,'starter-te-su-irregular': {construction:'す → して; する → して; 来る → 来て',meaning:'Форма на す и исключения',usage:'話す → 話して; する → して; 来る → 来て.',limitations:'Чтение 来て — きて.',comparisons:[{lessonId:'starter-te-ichidan',explanation:'来る — неправильный глагол и не следует правилу второй группы.'}]}

  ,'starter-transport-de': {construction:'乗り物 + で + 行きます',meaning:'Средство передвижения',usage:'で после названия транспорта может обозначать способ поездки.',limitations:'Пешее передвижение обычно выражают иначе: 歩いて.',comparisons:[{lessonId:'starter-means-de',explanation:'で может обозначать также инструмент или язык.'}]}
  ,'starter-companion-to': {construction:'人 + と + 行きます',meaning:'Спутник',usage:'と после названия человека может обозначать спутника.',limitations:'と также используется для перечисления и в других конструкциях.',comparisons:[{lessonId:'starter-give-receive',explanation:'に в моделях передачи может отмечать получателя или источник.'}]}
  ,'starter-invite-masenka': {construction:'ます形の基礎 + ませんか',meaning:'Приглашение',usage:'ませんか может приглашать собеседника к совместному действию.',limitations:'Интерпретация отрицательного вопроса зависит от контекста.',comparisons:[{lessonId:'starter-invitation',explanation:'ましょう также может выражать предложение совместного действия.'}]}
  ,'starter-weekday-range': {construction:'曜日 + に / 曜日 + から + 曜日 + まで',meaning:'День и диапазон дней',usage:'月曜日 — понедельник, 金曜日 — пятница; から и まで отмечают границы.',limitations:'Остальные дни недели и календарные даты здесь не рассматриваются.',comparisons:[{lessonId:'starter-time-ni',explanation:'に также может отмечать время действия.'}]}

  ,'starter-minute-readings': {construction:'一分 / 二分 / 三分 / 六分',meaning:'Чтения минут',usage:'一分 — いっぷん, 二分 — にふん, 三分 — さんぷん, 六分 — ろっぷん.',limitations:'Другие числа имеют собственные чтения.',comparisons:[{lessonId:'starter-travel-time',explanation:'分 также обозначает длительность.'}]}
  ,'starter-clock-minutes': {construction:'時刻 + に',meaning:'Часы и минуты',usage:'時 обозначает часы, 分 — минуты; に может отмечать время действия.',limitations:'Чтения часов и минут зависят от чисел.',comparisons:[{lessonId:'starter-time-ni',explanation:'に также отмечает время в целых часах.'}]}
  ,'starter-weekday-tue-sat': {construction:'火曜日 / 土曜日 + に',meaning:'Вторник и суббота',usage:'月曜日（げつようび）、火曜日（かようび）、水曜日（すいようび）、木曜日（もくようび）、金曜日（きんようび）、土曜日（どようび）、日曜日（にちようび）.',limitations:'В упражнениях этого урока проверяются вторник и суббота.',comparisons:[{lessonId:'starter-weekday-range',explanation:'Другой урок знакомит с понедельником и пятницей.'}]}
  ,'starter-hours-range': {construction:'時刻 + から + 時刻 + まで',meaning:'Начало и конец интервала',usage:'から указывает начало, まで — конец интервала.',limitations:'При необходимости время дня нужно уточнить из контекста.',comparisons:[{lessonId:'starter-weekday-range',explanation:'から и まで также задают диапазон дней.'}]}
  ,'starter-calendar-special': {construction:'一日 / 四日 / 二十日',meaning:'Особые чтения дат',usage:'一日 ついたち; 二日 ふつか; 三日 みっか; 四日 よっか; 五日 いつか; 六日 むいか; 七日 なのか; 八日 ようか; 九日 ここのか; 十日 とおか; 十四日 じゅうよっか; 二十日 はつか; 二十四日 にじゅうよっか.',limitations:'一日 может читаться いちにち в значении «один день».',comparisons:[{lessonId:'starter-weekday-range',explanation:'День недели и календарное число выражаются разными словами.'}]}

  ,'starter-point-object': {construction:'これ / それ / あれ / どれ',meaning:'Самостоятельные указания на предмет',usage:'これ — у говорящего, それ — у собеседника, あれ — вдали от обоих, どれ — какое из нескольких.',limitations:'Выбор точки отсчёта зависит от ситуации.',comparisons:[{lessonId:'starter-point-noun',explanation:'この и подобные формы стоят перед существительным.'}]}
  ,'starter-point-noun': {construction:'この / その / あの / どの + 名詞',meaning:'Указание перед существительным',usage:'この ряд используется перед существительным.',limitations:'Выбор ко-, со-, а- зависит от ситуации.',comparisons:[{lessonId:'starter-point-object',explanation:'これ и подобные формы употребляются самостоятельно.'}]}
  ,'starter-ellipsis-no': {construction:'人 + の（名詞省略）',meaning:'Принадлежность без повторения предмета',usage:'Если предмет понятен, после обозначения владельца его можно опустить.',limitations:'Нужен контекст, из которого ясно, о каком предмете речь.',comparisons:[{lessonId:'starter-possessive-no',explanation:'の также связывает владельца с названным предметом.'}]}
  ,'starter-point-place': {construction:'ここ / そこ / あそこ / どこ',meaning:'Указание места',usage:'ここ — здесь, そこ — там у собеседника, あそこ — вдали от обоих, どこ — где.',limitations:'Выбор зависит от ситуации; こちら・そちら・あちら отдельно не рассматриваются.',comparisons:[{lessonId:'starter-location',explanation:'Положение предмета также можно уточнить с 上 и 下.'}]}
  ,'starter-choice-dochira': {construction:'AとBとどちら',meaning:'Выбор из двух',usage:'どちら спрашивает о выборе между двумя указанными вариантами; второе と может опускаться.',limitations:'Вопрос может выражать предпочтение или сравнение в зависимости от контекста.',comparisons:[{lessonId:'starter-comparison',explanation:'より также используется в сравнении.'}]}

  ,'starter-alternative-identification': {construction:'Aですか、Bですか',meaning:'Уточнение предмета из двух вариантов',usage:'Последовательные вопросы уточняют, что за предмет перед говорящим.',limitations:'Контекст определяет два предполагаемых варианта.',comparisons:[{lessonId:'starter-choice-dochira',explanation:'どちらがいいですか спрашивает о предпочтении или выборе.'}]}

  ,'starter-self-introduction': {construction:'はじめまして。私は名前です。',meaning:'Представление себя',usage:'При первом знакомстве можно поприветствовать и назвать имя.',limitations:'さん обычно не добавляется к собственному имени.',comparisons:[{lessonId:'starter-introduce-person',explanation:'Для представления другого человека можно использовать こちら.'}]}
  ,'starter-origin-organization': {construction:'国 + 出身です / 組織 + の学生です',meaning:'Происхождение и организация',usage:'出身 сообщает происхождение, の связывает студента с университетом.',limitations:'出身 не обязательно означает гражданство.',comparisons:[{lessonId:'starter-possessive-no',explanation:'の связывает два существительных.'}]}
  ,'starter-introduce-person': {construction:'こちらは名前さんです',meaning:'Представление другого',usage:'こちらは…さんです может представить находящегося рядом человека.',limitations:'こちら имеет и другие значения в зависимости от контекста.',comparisons:[{lessonId:'starter-polite-direction',explanation:'こちら также может обозначать место или направление.'}]}
  ,'starter-ask-age': {construction:'何歳ですか / 二十歳です',meaning:'Вопрос и ответ о возрасте',usage:'何歳 спрашивает возраст; 二十歳 может читаться はたち.',limitations:'おいくつですか более вежливо; вопрос о возрасте уместен не всегда.',comparisons:[{lessonId:'starter-calendar-special',explanation:'二十日（はつか） — дата, а не возраст.'}]}
  ,'starter-polite-direction': {construction:'こちら / そちら / あちら',meaning:'Вежливое указание направления',usage:'Выбор указывает сторону говорящего, собеседника или удалённую от обоих.',limitations:'Значение зависит от ситуации; слова могут обозначать и другие объекты.',comparisons:[{lessonId:'starter-point-place',explanation:'ここ・そこ・あそこ тоже указывают место.'}]}
  ,'starter-price-yen': {construction:'いくらですか / 数字 + 円',meaning:'Цена в иенах',usage:'円 обозначает иены; 三百円 читается さんびゃくえん.',limitations:'Для других сумм нужно проверить соответствующие чтения.',comparisons:[{lessonId:'starter-shop-question',explanation:'いくらですか используется для вопроса о цене.'}]}

  ,'starter-understand-ga': {construction:'対象 + が分かります',meaning:'Понимание',usage:'То, что понимают, в этой модели часто отмечается が.',limitations:'Понимание языка не обязательно означает умение говорить.',comparisons:[{lessonId:'starter-noun-ability',explanation:'言語ができます может сообщать о владении языком.'}]}
  ,'starter-noun-ability': {construction:'言語 + ができます',meaning:'Владение языком',usage:'Название языка с ができます может сообщать о владении им.',limitations:'Степень владения зависит от контекста.',comparisons:[{lessonId:'starter-ability-koto',explanation:'辞書形 + ことができます выражает умение или возможность действия.'}]}
  ,'starter-skill-jouzu': {construction:'活動 + が上手です / 下手です',meaning:'Оценка навыка',usage:'上手 и 下手 могут оценивать навык в названной деятельности.',limitations:'Прямая оценка 下手 может прозвучать невежливо.',comparisons:[{lessonId:'starter-na-adjective',explanation:'上手 и 下手 относятся к な-прилагательным.'}]}
  ,'starter-dislike-kirai': {construction:'対象 + が嫌いです',meaning:'Нелюбовь',usage:'嫌い выражает неприязнь к названному объекту.',limitations:'Степень выражения может отличаться от 好きではありません.',comparisons:[{lessonId:'starter-like',explanation:'好き выражает симпатию.'}]}
  ,'starter-possess-arimasu': {construction:'お金 / 時間 + があります / ありません',meaning:'Наличие денег или времени',usage:'あります и ありません могут сообщать о наличии или отсутствии.',limitations:'Обладатель определяется контекстом; у あります есть и другие употребления.',comparisons:[{lessonId:'starter-place-existence',explanation:'あります также сообщает о существовании предмета в месте.'}]}

  ,'starter-i-past-negative': {construction:'高くなかったです',meaning:'Прошедшее отрицание い-прилагательного',usage:'Конечное い заменяется на くなかった, далее может следовать です.',limitations:'У いい особая основа: よくなかった.',comparisons:[{lessonId:'starter-adjective-past',explanation:'高かったです утверждает признак в прошлом.'}]}
  ,'starter-na-past-negative': {construction:'静かではありませんでした / 静かじゃなかったです',meaning:'Прошедшее отрицание な-прилагательного',usage:'После основы можно использовать ではありませんでした или じゃなかったです.',limitations:'Выбор варианта зависит от стиля речи.',comparisons:[{lessonId:'starter-i-past-negative',explanation:'い-прилагательные образуют отрицание иначе.'}]}
  ,'starter-which-comparison': {construction:'AとB（と）どちらが + 形容詞',meaning:'Вопрос о сравнении двух вариантов',usage:'どちらが спрашивает, какой из двух вариантов обладает признаком.',limitations:'Второе と может опускаться.',comparisons:[{lessonId:'starter-choice-dochira',explanation:'どちらがいいですか также может спрашивать о предпочтении.'}]}
  ,'starter-houga-comparison': {construction:'AよりBのほうが…',meaning:'Выбранная сторона сравнения',usage:'Bのほうが указывает на вариант с большим признаком.',limitations:'Второй вариант может быть понятен из контекста.',comparisons:[{lessonId:'starter-comparison',explanation:'AはBより… также сравнивает два предмета.'}]}
  ,'starter-group-superlative': {construction:'グループで何が一番 + 形容詞',meaning:'Вопрос о высшей степени в группе',usage:'Назовите группу и спросите, что в ней нравится больше всего.',limitations:'Группа должна быть известна из фразы или контекста.',comparisons:[{lessonId:'starter-comparison',explanation:'一番 также используется в ответе о высшей степени.'}]}

  ,'starter-counter-hon': {construction:'一本 / 二本 / 三本',meaning:'Счёт длинных предметов',usage:'本 может считать карандаши: いっぽん, にほん, さんぼん.',limitations:'Выбор счётного слова зависит от предмета.',comparisons:[{lessonId:'starter-counter-flat',explanation:'枚 используется для плоских предметов.'}]}
  ,'starter-counter-satsu': {construction:'一冊 / 二冊',meaning:'Счёт книг',usage:'冊 используется для книг: いっさつ, にさつ.',limitations:'Выбор счётного слова зависит от предмета.',comparisons:[{lessonId:'starter-counter-hon',explanation:'本 может считать длинные предметы, а 冊 — книги.'}]}
  ,'starter-counter-hiki': {construction:'一匹 / 二匹 / 三匹',meaning:'Счёт небольших животных',usage:'匹 часто используется для кошек: いっぴき, にひき, さんびき.',limitations:'Выбор счётного слова зависит от животного и контекста.',comparisons:[{lessonId:'starter-counter-people',explanation:'人 используется для подсчёта людей.'}]}
  ,'starter-duration-hours': {construction:'一時間 / 二時間',meaning:'Длительность в часах',usage:'時間 после числа обозначает продолжительность.',limitations:'一時 обозначает время на часах, а не длительность.',comparisons:[{lessonId:'starter-clock-minutes',explanation:'時 с に может обозначать время действия.'}]}
  ,'starter-duration-weeks': {construction:'一週間 / 二週間 / 三日間',meaning:'Длительность в неделях и днях',usage:'一週間 — одна неделя, 三日間 — три дня.',limitations:'一日（いちにち） может быть длительностью; ついたち — первое число месяца.',comparisons:[{lessonId:'starter-calendar-special',explanation:'Одно и то же написание 一日 имеет разные чтения по смыслу.'}]}

  ,'starter-ask-object-location': {construction:'物はどこにありますか / 場所にあります',meaning:'Вопрос о месте предмета',usage:'どこにありますか спрашивает, где находится неодушевлённый предмет.',limitations:'Ответ зависит от конкретного контекста.',comparisons:[{lessonId:'starter-ask-person-location',explanation:'Для человека в этой ситуации используется いますか.'}]}
  ,'starter-ask-person-location': {construction:'人はどこにいますか / 場所にいます',meaning:'Вопрос о месте человека',usage:'どこにいますか спрашивает, где находится человек.',limitations:'Место нахождения в этой модели отмечается に.',comparisons:[{lessonId:'starter-ask-object-location',explanation:'Для неодушевлённого предмета в этих примерах используется ありますか.'}]}
  ,'starter-existence-question': {construction:'場所に物がありますか / 人がいますか',meaning:'Вопрос о наличии',usage:'ありますか спрашивает о предмете, いますか — о человеке.',limitations:'Краткий ответ относится к понятному из вопроса предмету или человеку.',comparisons:[{lessonId:'starter-place-existence',explanation:'あります также используется в утверждении о предмете.'}]}
  ,'starter-relative-positions': {construction:'名詞の隣 / 名詞の前 + に',meaning:'Положение рядом или перед',usage:'隣 обозначает положение рядом, 前 — перед объектом.',limitations:'Расположение зависит от точки отсчёта.',comparisons:[{lessonId:'starter-location',explanation:'上 и 下 обозначают положения над и под.'}]}
  ,'starter-who-what-location': {construction:'場所に誰がいますか / 何がありますか',meaning:'Кто или что находится в месте',usage:'誰 с います спрашивает о человеке, 何 с あります — о вещи.',limitations:'Выбор вопросительного слова и глагола зависит от контекста.',comparisons:[{lessonId:'starter-ask-person-location',explanation:'どこにいますか спрашивает о месте известного человека.'}]}

};
const normalize = text => text.normalize('NFKC').toLocaleLowerCase('ru').trim();

export function searchGrammar(query = '') {
  if (typeof query !== 'string' || query.length > 200) throw new RangeError('Invalid grammar query');
  const course = getCurriculum();
  const byId = new Map(course.lessons.map(lesson => [lesson.id,lesson]));
  const entries = course.lessons.filter(lesson => Object.hasOwn(notes,lesson.id)).map(lesson => {
    const note = notes[lesson.id];
    return {id:`grammar-${lesson.id}`,lessonId:lesson.id,title:lesson.title,construction:note.construction,meaning:note.meaning,usage:note.usage,limitations:note.limitations,examples:lesson.examples,sources:lesson.sources,comparisons:note.comparisons.map(item => ({...item,title:byId.get(item.lessonId)?.title ?? item.lessonId}))};
  });
  const needle = normalize(query);
  const matches = needle ? entries.filter(entry => normalize(JSON.stringify(entry)).includes(needle)) : entries;
  return {version:course.version,status:course.status,coverage:course.coverage,query,total:matches.length,entries:matches};
}
