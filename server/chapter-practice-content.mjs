// Author-written transfer exercises. References identify grammar background.
const source = name => ({kind:'local',locator:`МАТЕРИАЛ/TaeKim/TaeKim_RU.zip!TaeKimJapaneseGuideRu-master/${name}`,status:'license_unverified'});
const items = [
  {
    id:'chapter-sentences-transfer-1',chapterId:'sentences',lessonIds:['starter-question-ka'],status:'review_needed',
    prompt:'Вы показываете на предмет на полке. Спросите вежливо: «То — книга?». Используйте それ и 本.',
    hint:'После темы назовите предмет и оформите вежливый вопрос частицей か.',
    accepted:['それは本ですか','それはほんですか'],
    errors:[{answers:['それは本です','それはほんです'],feedback:'Для вопроса добавьте か после вежливой формы.'}],
    sources:[source('question.html')]
  },
  {
    id:'chapter-actions-transfer-1',chapterId:'actions',lessonIds:['starter-object-wo','starter-time-ni'],status:'review_needed',
    prompt:'Расскажите о своей утренней привычке: «В восемь часов пью воду». Используйте 八時、水 и 飲みます.',
    hint:'Отметьте время на часах частицей に, а объект питья — частицей を.',
    accepted:['八時に水を飲みます','はちじにみずをのみます','八時に水をのみます','はちじに水を飲みます','八時にみずを飲みます'],
    errors:[{answers:['八時で水を飲みます','はちじでみずをのみます'],feedback:'В этом задании конкретное время на часах отмечается частицей に.'},{answers:['八時に水が飲みます','はちじにみずがのみます'],feedback:'Объект действия 飲みます в этой фразе отметьте частицей を.'}],
    sources:[source('particles2.html')]
  },
  {
    id:'chapter-past-transfer-1',chapterId:'past',lessonIds:['starter-past-negative'],status:'review_needed',
    prompt:'Расскажите о вчерашнем дне: «Вчера я не пил воду». Используйте 昨日、水 и 飲む.',
    hint:'Отметьте объект частицей を и используйте вежливое отрицание прошедшего времени.',
    accepted:['昨日水を飲みませんでした','きのうみずをのみませんでした','昨日水をのみませんでした','きのう水を飲みませんでした','昨日みずを飲みませんでした'],
    errors:[{answers:['昨日水を飲みました','きのうみずをのみました'],feedback:'ました утверждает действие; здесь требуется прошедшее отрицание.'},{answers:['昨日水を飲みません','きのうみずをのみません'],feedback:'ません — непрошедшее отрицание; для «вчера не пил» нужна прошедшая форма.'}],
    sources:[source('polite.html')]
  },
  {
    id:'chapter-requests-transfer-1',version:'2',chapterId:'requests',lessonIds:['starter-permission'],status:'review_needed',
    prompt:'В кафе спросите сотрудника: «Можно мне воспользоваться розеткой?». Используйте コンセント и форму 使って.',
    hint:'Поставьте после формы глагола на て/で выражение вопроса о разрешении.',
    accepted:['コンセントを使ってもいいですか','コンセントをつかってもいいですか'],
    errors:[{answers:['コンセントを使ってください','コンセントをつかってください'],feedback:'Это просьба к собеседнику; в задании нужно спросить разрешения.'},{answers:['コンセントを使ってもいいです','コンセントをつかってもいいです'],feedback:'Для вопроса о разрешении добавьте вопросительную частицу か.'}],
    sources:[source('haveto.html'),source('question.html')]
  },
  {
    id:'chapter-places-transfer-1',chapterId:'places',lessonIds:['starter-from-to'],status:'review_needed',
    prompt:'Объясните свой маршрут после уроков: «Иду пешком от школы до станции». Используйте 学校、駅 и 歩きます.',
    hint:'После начального места поставьте から, после конечного — まで.',
    accepted:['学校から駅まで歩きます','がっこうからえきまであるきます','学校から駅まであるきます','がっこうから駅まで歩きます','学校からえきまで歩きます'],
    errors:[{answers:['駅から学校まで歩きます','えきからがっこうまであるきます'],feedback:'Здесь начальная и конечная точки переставлены: начните со школы.'},{answers:['学校まで駅から歩きます','がっこうまでえきからあるきます'],feedback:'В этом варианте маршрут направлен от станции к школе; проверьте, после какого места стоят から и まで.'}],
    sources:[{kind:'local',locator:'МАТЕРИАЛ/Irodori/Grammar_Worksheets_X.docx',status:'license_unverified'}]
  },
  {
    id:'chapter-description-transfer-1',chapterId:'description',lessonIds:['starter-i-adjective','starter-reason-kara'],status:'review_needed',
    prompt:'В магазине объясните: «Эта книга дорогая, поэтому я её не покупаю». Используйте この本、高い и 買いません.',
    hint:'Назовите причину с вежливой формой признака, затем присоедините から и результат.',
    accepted:['この本は高いですから買いません','このほんはたかいですからかいません','この本はたかいですから買いません','このほんは高いですから買いません'],
    errors:[{answers:['この本は高くないですから買いません','このほんはたかくないですからかいません'],feedback:'Здесь отрицается дороговизна, а по условию книга дорогая.'}],
    sources:[source('adjectives.html'),source('compound.html')]
  },
  {
    id:'chapter-quantity-transfer-1',chapterId:'quantity',lessonIds:['starter-frequency','starter-counter-people'],status:'review_needed',
    prompt:'Расскажите о встречах: «Вижусь с двумя друзьями раз в неделю». Используйте 友達二人、会います и 週に一回.',
    hint:'Частица に после названия друга может отмечать человека, с которым встречаются; укажите частоту перед действием.',
    accepted:['週に一回友達二人に会います','しゅうにいっかいともだちふたりにあいます','週に一回友達二人にあいます','しゅうにいっかい友達二人に会います'],
    errors:[{answers:['週に二回友達二人に会います','しゅうににかいともだちふたりにあいます'],feedback:'二回 означает дважды, а по условию — один раз.'}],
    sources:[source('numbers.html'),source('particles2.html')]
  },
  {
    id:'chapter-intentions-transfer-1',chapterId:'intentions',lessonIds:['starter-te-form','starter-prohibition','starter-permission'],status:'review_needed',
    prompt:'В музее спросите: «Можно здесь фотографировать?». Используйте ここで、写真 и форму 撮って.',
    hint:'После формы на て/で используйте вежливый вопрос о разрешении; не путайте его с запретом или просьбой к собеседнику.',
    accepted:['ここで写真を撮ってもいいですか','ここでしゃしんをとってもいいですか','ここで写真をとってもいいですか','ここでしゃしんを撮ってもいいですか'],
    errors:[{answers:['ここで写真を撮ってはいけません','ここでしゃしんをとってはいけません'],feedback:'〜てはいけません выражает запрет, а нужно спросить разрешение.'},{answers:['ここで写真を撮ってください','ここでしゃしんをとってください'],feedback:'〜てください просит собеседника выполнить действие; здесь нужен вопрос о разрешении.'}],
    sources:[source('haveto.html'),source('requests.html')]
  },
  {
    id:'chapter-sequence-transfer-1',chapterId:'sequence',lessonIds:['starter-before-maeni','starter-obligation'],status:'review_needed',
    prompt:'В учебной ситуации скажите: «Перед тем как читать книгу, нужно выпить воду». Используйте 本を読む前に и 水を飲む.',
    hint:'После формы со значением «перед тем как» используйте вежливую форму необходимости.',
    accepted:['本を読む前に水を飲まなければなりません','ほんをよむまえにみずをのまなければなりません','本をよむ前に水をのまなければなりません','ほんを読む前に水を飲まなければなりません'],
    errors:[{answers:['本を読む前に水を飲まなくてもいいです','ほんをよむまえにみずをのまなくてもいいです'],feedback:'〜なくてもいいです означает отсутствие необходимости; в условии необходимость есть.'}],
    sources:[source('haveto.html'),{kind:'local',locator:'МАТЕРИАЛ/Hanabira/Hanabira_content.zip!/hanabira.org-japanese-content-main/grammar_json/grammar_ja_N5_full_alphabetical_0001.json#$[60]',status:'license_unverified'}]
  },
  {id:'chapter-experience-transfer-1',chapterId:'experience',lessonIds:['starter-experience','starter-opinion'],status:'review_needed',prompt:'В беседе расскажите: «Думаю, мой друг бывал в Японии». Используйте 友達は日本へ行ったことがある и と思います.',hint:'Для мнения после простой формы опыта добавьте と思います.',accepted:['友達は日本へ行ったことがあると思います','ともだちはにほんへいったことがあるとおもいます','友達は日本に行ったことがあると思います','ともだちはにほんにいったことがあるとおもいます'],errors:[{answers:['友達は日本へ行くと思います','ともだちはにほんへいくとおもいます'],feedback:'行くと思います выражает предположение о поездке, но не прошлый опыт.'}],sources:[source('genericnoun.html'),source('quotation.html')]}
,
  {id:'chapter-conditions-transfer-1',chapterId:'conditions',lessonIds:['starter-condition-tara','starter-even-if'],status:'review_needed',prompt:'Скажите: «Даже если будет дождь, завтра прочитаю эту книгу». Используйте 降っても и この本を読みます.',hint:'Для «даже если» добавьте も к форме 降って; завтра — 明日.',accepted:['雨が降っても明日この本を読みます','あめがふってもあしたこのほんをよみます'],errors:[{answers:['雨が降ったら明日この本を読みます','あめがふったらあしたこのほんをよみます'],feedback:'降ったら выражает условие; для «даже если» используйте 降っても.'}],sources:[{kind:'local',locator:'МАТЕРИАЛ/Hanabira/Hanabira_content.zip!/hanabira.org-japanese-content-main/grammar_json/grammar_ja_N4_full_alphabetical_0001.json#$[96]',status:'license_unverified'}]}

  ,{id:'chapter-communication-transfer-1',chapterId:'communication',lessonIds:['next-simultaneous','next-intention'],status:'review_needed',prompt:'Скажите: «Завтра собираюсь учиться, слушая музыку». Используйте 聞きながら и 勉強するつもりです.',hint:'Сначала назовите сопутствующее действие с ながら, затем намерение с つもりです.',accepted:['明日音楽を聞きながら勉強するつもりです','あしたおんがくをききながらべんきょうするつもりです'],errors:[{answers:['明日音楽を聞いてから勉強するつもりです','あしたおんがくをきいてからべんきょうするつもりです'],feedback:'てから выражает последовательность; ながら — одновременность.'}],sources:[{kind:'local',locator:'МАТЕРИАЛ/Hanabira/Hanabira_content.zip!/hanabira.org-japanese-content-main/grammar_json/grammar_ja_N4_full_alphabetical_0001.json#$[53]',status:'license_unverified'},{kind:'local',locator:'МАТЕРИАЛ/Hanabira/Hanabira_content.zip!/hanabira.org-japanese-content-main/grammar_json/grammar_ja_N4_full_alphabetical_0001.json#$[26]',status:'license_unverified'}]}

  ,{id:'chapter-discourse-transfer-1',chapterId:'discourse',lessonIds:['continuation-reason-node'],status:'review_needed',prompt:'Скажите: «Поскольку идёт дождь, я не пойду в библиотеку». Используйте 雨が降っているので и 図書館へ行きません.',hint:'Сначала назовите причину с ので, затем действие в отрицательной форме.',accepted:['雨が降っているので図書館へ行きません','あめがふっているのでとしょかんへいきません','雨が降っているので図書館に行きません'],errors:[{answers:['雨が降っているのに図書館へ行きません','あめがふっているのにとしょかんへいきません'],feedback:'のに выражает неожиданный контраст, а в задании требуется причина.'}],sources:[{kind:'local',locator:'МАТЕРИАЛ/Hanabira/Hanabira_content.zip!/hanabira.org-japanese-content-main/grammar_json/grammar_ja_N4_full_alphabetical_0001.json#$[109]',status:'license_unverified'}]}
,
  {id:'chapter-context-transfer-1',chapterId:'context',lessonIds:['continuation-prepare-oku','continuation-report-instruction'],status:'review_needed',prompt:'Передайте: «Преподаватель сказал мне заранее проверить время собрания». Используйте 先生は私に、会議の時間 и 調べておくように言いました.',hint:'Форма 調べておく обозначает предварительную подготовку; ように言いました передаёт указание.',accepted:['先生は私に会議の時間を調べておくように言いました','せんせいはわたしにかいぎのじかんをしらべておくようにいいました'],errors:[{answers:['先生は私に会議の時間を調べないように言いました','せんせいはわたしにかいぎのじかんをしらべないようにいいました'],feedback:'調べないように означает указание не проверять время.'}],sources:[{kind:'local',locator:'МАТЕРИАЛ/Hanabira/Hanabira_content.zip!/hanabira.org-japanese-content-main/grammar_json/grammar_ja_N4_full_alphabetical_0001.json#$[36]',status:'license_unverified'},{kind:'local',locator:'МАТЕРИАЛ/Hanabira/Hanabira_content.zip!/hanabira.org-japanese-content-main/grammar_json/grammar_ja_N4_full_alphabetical_0001.json#$[61]',status:'license_unverified'}]}
,
  {id:'chapter-nuance-transfer-1',chapterId:'nuance',lessonIds:['continuation-while-uchi','continuation-purpose-tame'],status:'review_needed',prompt:'Скажите: «Пока библиотека открыта, пойду туда, чтобы взять книгу». Используйте 開いているうちに、本を借りるために и 図書館へ行きます.',hint:'Сначала назовите сохраняющееся состояние с うちに, затем цель с ために.',accepted:['図書館が開いているうちに本を借りるために図書館へ行きます','としょかんがあいているうちにほんをかりるためにとしょかんへいきます','図書館が開いているうちに本を借りるために図書館に行きます','としょかんがあいているうちにほんをかりるためにとしょかんにいきます'],errors:[{answers:['図書館が閉まっているうちに本を借りるために図書館へ行きます','としょかんがしまっているうちにほんをかりるためにとしょかんへいきます'],feedback:'閉まっている означает, что библиотека закрыта; по условию она открыта.'}],sources:[{kind:'local',locator:'МАТЕРИАЛ/Hanabira/Hanabira_content.zip!/hanabira.org-japanese-content-main/grammar_json/grammar_ja_N3_full_alphabetical_0001.json#$[1]',status:'license_unverified'},{kind:'local',locator:'МАТЕРИАЛ/Hanabira/Hanabira_content.zip!/hanabira.org-japanese-content-main/grammar_json/grammar_ja_N4_full_alphabetical_0001.json#$[25]',status:'license_unverified'}]}
,
  {id:'chapter-argument-transfer-1',chapterId:'argument',lessonIds:['continuation-depending-oujite','continuation-even-assuming'],status:'review_needed',prompt:'Скажите: «Даже если собрание перенесут, мы подготовим материалы с учётом пожеланий участников». Используйте 延期されるとしても и 希望に応じて.',hint:'Сначала назовите допущение с としても, затем условие выбора с に応じて.',accepted:['会議が延期されるとしても参加者の希望に応じて資料を用意します','かいぎがえんきされるとしてもさんかしゃのきぼうにおうじてしりょうをよういします','会議が延期されるとしても参加者の希望に応じて資料を準備します','かいぎがえんきされるとしてもさんかしゃのきぼうにおうじてしりょうをじゅんびします'],errors:[{answers:['会議が延期されるとしても参加者の希望に応じて資料を用意しません','かいぎがえんきされるとしてもさんかしゃのきぼうにおうじてしりょうをよういしません'],feedback:'用意しません означает, что материалы не подготовят; по условию их подготовят.'}],sources:[{kind:'local',locator:'МАТЕРИАЛ/Hanabira/Hanabira_content.zip!/hanabira.org-japanese-content-main/grammar_json/grammar_ja_N2_full_alphabetical_0001.json#$[98]',status:'license_unverified'},{kind:'local',locator:'МАТЕРИАЛ/Hanabira/Hanabira_content.zip!/hanabira.org-japanese-content-main/grammar_json/grammar_ja_N2_full_alphabetical_0001.json#$[124]',status:'license_unverified'}]}
,
  {id:'chapter-reading-discourse-transfer-1',chapterId:'reading-discourse',lessonIds:['continuation-topic-tsuite','continuation-after-consideration'],status:'review_needed',prompt:'Скажите: «Проверив информацию о занятиях, решу, участвовать ли». Используйте 授業についての案内 и 確認した上で.',hint:'Сначала назовите информацию о занятиях и её проверку; затем решение об участии.',accepted:['授業についての案内を確認した上で参加するか決めます','じゅぎょうについてのあんないをかくにんしたうえでさんかするかきめます'],errors:[{answers:['授業についての案内を確認しないで参加するか決めます','じゅぎょうについてのあんないをかくにんしないでさんかするかきめます'],feedback:'確認しないで означает, что информацию не проверили.'}],sources:[{kind:'local',locator:'МАТЕРИАЛ/Hanabira/Hanabira_content.zip!/hanabira.org-japanese-content-main/grammar_json/grammar_ja_N3_full_alphabetical_0001.json#$[78]',status:'license_unverified'},{kind:'local',locator:'МАТЕРИАЛ/Hanabira/Hanabira_content.zip!/hanabira.org-japanese-content-main/grammar_json/grammar_ja_N2_full_alphabetical_0001.json#$[174]',status:'license_unverified'}]}
,
  {id:'chapter-inference-transfer-1',chapterId:'inference',lessonIds:['continuation-possibility-kamo','continuation-expectation-hazu'],status:'review_needed',prompt:'В расписании написано, что библиотека открыта. Скажите: «Библиотека должна быть открыта, но поезд может задержаться». Используйте 開いているはずです и 遅れるかもしれません, связав части с が.',hint:'Сначала выразите обоснованное ожидание с はずです, затем возможность с かもしれません.',accepted:['図書館は開いているはずですが電車が遅れるかもしれません','としょかんはあいているはずですがでんしゃがおくれるかもしれません'],errors:[{answers:['図書館は閉まっているはずですが電車が遅れるかもしれません','としょかんはしまっているはずですがでんしゃがおくれるかもしれません'],feedback:'閉まっている означает, что библиотека закрыта; по условию она должна быть открыта.'}],sources:[{kind:'local',locator:'МАТЕРИАЛ/Hanabira/Hanabira_content.zip!/hanabira.org-japanese-content-main/grammar_json/grammar_ja_N3_full_alphabetical_0001.json#$[88]',status:'license_unverified'},{kind:'local',locator:'МАТЕРИАЛ/Hanabira/Hanabira_content.zip!/hanabira.org-japanese-content-main/grammar_json/grammar_ja_N4_full_alphabetical_0001.json#$[76]',status:'license_unverified'}]}
,
  {id:'chapter-register-transfer-1',chapterId:'register',lessonIds:['continuation-formal-basis','continuation-formal-medium'],status:'review_needed',prompt:'Составьте официальное сообщение: «На основании результатов исследования мы сообщим о плане через официальный сайт». Используйте 調査結果に基づいて и 公式サイトを通じて.',hint:'Сначала назовите основание с に基づいて, затем канал передачи с を通じて.',accepted:['調査結果に基づいて公式サイトを通じて計画を伝えます','ちょうさけっかにもとづいてこうしきサイトをつうじてけいかくをつたえます','ちょうさけっかにもとづいてこうしきさいとをつうじてけいかくをつたえます'],errors:[{answers:['調査結果に基づいて公式サイトを通じて計画を伝えません','ちょうさけっかにもとづいてこうしきさいとをつうじてけいかくをつたえません'],feedback:'伝えません означает, что план не сообщат; в условии сообщение будет.'}],sources:[{kind:'local',locator:'МАТЕРИАЛ/Hanabira/Hanabira_content.zip!/hanabira.org-japanese-content-main/grammar_json/grammar_ja_N2_full_alphabetical_0001.json#$[121]',status:'license_unverified'},{kind:'local',locator:'МАТЕРИАЛ/Hanabira/Hanabira_content.zip!/hanabira.org-japanese-content-main/grammar_json/grammar_ja_N2_full_alphabetical_0001.json#$[170]',status:'license_unverified'}]}
,
  {id:'chapter-experience-transfer-2',chapterId:'experience',lessonIds:['starter-plain-adjectives','starter-plain-noun'],status:'review_needed',prompt:'В неформальной записи напишите: «Этот студент не преподаватель, а комната тихая». Используйте 学生、先生じゃない и 静かだ, соедините фразы с そして.',hint:'Отрицайте именное сказуемое с じゃない и используйте простую форму 静かだ.',accepted:['この学生は先生じゃないそして部屋は静かだ','このがくせいはせんせいじゃないそしてへやはしずかだ','この学生は先生じゃない。そして部屋は静かだ','このがくせいはせんせいじゃない。そしてへやはしずかだ','この学生は先生ではないそして部屋は静かだ','このがくせいはせんせいではないそしてへやはしずかだ'],errors:[{answers:['この学生は先生だそして部屋は静かだ','このがくせいはせんせいだそしてへやはしずかだ'],feedback:'先生だ утверждает, что студент — преподаватель; по условию это отрицается.'}],sources:[source('copula.html'),source('adjectives.html')]},
  {id:'chapter-conditions-transfer-2',chapterId:'conditions',lessonIds:['starter-favor-ageru','starter-favor-kureru'],status:'review_needed',prompt:'Расскажите: «Я прочитал младшему брату книгу». Используйте 私は、弟に、本 и 読んであげました.',hint:'Получателя действия обозначьте に, используйте 読んであげました.',accepted:['私は弟に本を読んであげました','わたしはおとうとにほんをよんであげました'],errors:[{answers:['弟が私に本を読んでくれました','おとうとがわたしにほんをよんでくれました'],feedback:'Здесь младший брат прочитал книгу говорящему; направление помощи изменилось.'}],sources:[source('favor.html')]}
,
  {id:'chapter-experience-transfer-3',chapterId:'experience',lessonIds:['starter-deshou-confirm'],status:'review_needed',prompt:'В расписании вы оба видели, что библиотека завтра закрыта. Попросите собеседника подтвердить: «Библиотека завтра ведь закрыта?». Используйте 図書館、明日、休み и でしょう.',hint:'Спросите с восходящей интонацией и でしょう, называя библиотеку и завтрашний день.',accepted:['図書館は明日休みでしょう','としょかんはあしたやすみでしょう','明日は図書館が休みでしょう','あしたはとしょかんがやすみでしょう'],errors:[{answers:['図書館は明日休みではありません','としょかんはあしたやすみではありません'],feedback:'休みではありません утверждает, что библиотека не закрыта; по условию нужно попросить подтверждение.'}],sources:[source('certainty.html')]}
,
  {id:'chapter-te-conjugation-transfer-1',chapterId:'te-conjugation',lessonIds:['starter-te-mu-bu-nu','starter-te-ku-gu'],status:'review_needed',prompt:'Письмо осталось на станции. Попросите друга: «Пожалуйста, сходите на станцию и прочитайте письмо». Используйте 駅、手紙、行く、読む и ください.',hint:'Для 行く используйте исключение 行って; 読む образует 読んで.',accepted:['駅へ行って手紙を読んでください','えきへいっててがみをよんでください','駅に行って手紙を読んでください','えきにいっててがみをよんでください','駅へ行って、手紙を読んでください','えきへいって、てがみをよんでください','駅に行って、手紙を読んでください','えきにいって、てがみをよんでください'],errors:[{answers:['駅へ行いて手紙を読ってください','えきへいいててがみをよってください'],feedback:'行く → 行って, 読む → 読んで.'},{answers:['駅へ行いて手紙を読んでください','えきへいいててがみをよんでください','駅へ行いて、手紙を読んでください','えきへいいて、てがみをよんでください'],feedback:'行く — исключение: 行って.'},{answers:['駅へ行って手紙を読ってください','えきへいっててがみをよってください'],feedback:'読む оканчивается на む и образует 読んで.'}],sources:[source('pastverb.html'),source('compound.html')]}
,
  {id:'chapter-travel-meeting-transfer-1',chapterId:'travel-meeting',lessonIds:['starter-transport-de','starter-invite-masenka','starter-weekday-range'],status:'review_needed',prompt:'Вы договариваетесь о поездке. Пригласите собеседника: «Не поедем вместе на автобусе до станции в понедельник?». Используйте 月曜日、駅、バス、一緒に и 行く; образуйте приглашение с ませんか.',hint:'Отметьте день частицей に, транспорт — で, пункт назначения — に или へ; закончите приглашением с ませんか.',accepted:['月曜日に一緒にバスで駅へ行きませんか','月曜日に一緒にバスで駅に行きませんか','げつようびにいっしょにばすでえきへいきませんか','げつようびにいっしょにばすでえきにいきませんか','月曜日にバスで一緒に駅へ行きませんか','月曜日にバスで一緒に駅に行きませんか','げつようびにばすでいっしょにえきへいきませんか','げつようびにばすでいっしょにえきにいきませんか','月曜日に、 一緒にバスで駅へ行きませんか','月曜日に、一緒にバスで駅に行きませんか','げつようびに、いっしょにばすでえきへいきませんか','げつようびに、いっしょにばすでえきにいきませんか'],errors:[{answers:['月曜日に一緒にバスに駅へ行きませんか','げつようびにいっしょにばすにえきへいきませんか'],feedback:'Для средства передвижения используйте バスで.'},{answers:['月曜日に一緒にバスで駅へ行きません','げつようびにいっしょにばすでえきへいきません'],feedback:'Для приглашения в этом задании добавьте вопросительную частицу か.'}],sources:[{kind:'local',locator:'МАТЕРИАЛ/Hanabira/Hanabira_content.zip!/hanabira.org-japanese-content-main/grammar_json/grammar_ja_N5_full_alphabetical_0001.json#$[29]',status:'license_unverified'},{kind:'local',locator:'МАТЕРИАЛ/Hanabira/Hanabira_content.zip!/hanabira.org-japanese-content-main/grammar_json/grammar_ja_N5_full_alphabetical_0001.json#$[55]',status:'license_unverified'},{kind:'local',locator:'МАТЕРИАЛ/Hanabira/Hanabira_content.zip!/hanabira.org-japanese-content-main/grammar_json/grammar_ja_N5_full_alphabetical_0001.json#$[24]',status:'license_unverified'}]}
,
  {id:'chapter-travel-meeting-transfer-2',chapterId:'travel-meeting',lessonIds:['starter-companion-to','starter-weekday-range','starter-transport-de'],status:'review_needed',prompt:'Расскажите о расписании: «С понедельника по пятницу я езжу с другом в университет на поезде». Используйте 月曜日、金曜日、友達、大学、電車 и 行きます.',hint:'Отметьте границы периода с から и まで, спутника — с と, транспорт — с で.',accepted:['月曜日から金曜日まで友達と電車で大学へ行きます','月曜日から金曜日まで友達と電車で大学に行きます','げつようびからきんようびまでともだちとでんしゃでだいがくへいきます','げつようびからきんようびまでともだちとでんしゃでだいがくにいきます','月曜日から金曜日まで、友達と電車で大学へ行きます','月曜日から金曜日まで、友達と電車で大学に行きます','げつようびからきんようびまで、ともだちとでんしゃでだいがくへいきます','げつようびからきんようびまで、ともだちとでんしゃでだいがくにいきます'],errors:[{answers:['月曜日から金曜日まで友達に電車で大学へ行きます','げつようびからきんようびまでともだちにでんしゃでだいがくへいきます'],feedback:'Для спутника в этой модели используйте 友達と.'},{answers:['金曜日から月曜日まで友達と電車で大学へ行きます','きんようびからげつようびまでともだちとでんしゃでだいがくへいきます'],feedback:'Границы переставлены: в условии начало в понедельник, конец в пятницу.'}],sources:[{kind:'local',locator:'МАТЕРИАЛ/Hanabira/Hanabira_content.zip!/hanabira.org-japanese-content-main/grammar_json/grammar_ja_N5_full_alphabetical_0001.json#$[30]',status:'license_unverified'},{kind:'local',locator:'МАТЕРИАЛ/Hanabira/Hanabira_content.zip!/hanabira.org-japanese-content-main/grammar_json/grammar_ja_N5_full_alphabetical_0001.json#$[24]',status:'license_unverified'},{kind:'local',locator:'МАТЕРИАЛ/Hanabira/Hanabira_content.zip!/hanabira.org-japanese-content-main/grammar_json/grammar_ja_N5_full_alphabetical_0001.json#$[29]',status:'license_unverified'}]}

];

export function getChapterPracticeContent() {return structuredClone(items.map(item => ({version:'1',...item})));}
