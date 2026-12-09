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
    comparisons:[{lessonId:'starter-topic-copula',explanation:'です само по себе оформляет утверждение, а ですか — вопрос.'}]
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
  }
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
