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
    }
  ]
};

export function getCurriculum() { return structuredClone(curriculum); }
