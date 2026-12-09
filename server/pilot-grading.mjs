// Rule-based feedback for the two fixed pilot exercises; unknown constructions
// remain disputed rather than being judged by substring matching.
const exercises = {
  open: {noun:['本','ほん'], example:'これは本ですか。'},
  review: {noun:['猫','ねこ'], example:'これは猫ですか。'},
};
const normalize = value => value.normalize('NFKC').replace(/\s/gu,'').replace(/[。？?！!]+$/u,'');

export function gradePilotOpen(exerciseId, answer) {
  const exercise = exercises[exerciseId];
  if (!exercise || typeof answer !== 'string') throw new RangeError('Invalid pilot exercise or answer');
  const original=answer.normalize('NFKC').replace(/\s/gu,'');
  const nounPattern=exercise.noun.join('|');
  if (new RegExp(`^これ[,、]?(?:${nounPattern})[?]$`,'u').test(original)) return {verdict:'disputed',feedback:`Разговорный вопрос может опускать は и ですか. Здесь требуется полное вежливое предложение. Например: ${exercise.example}`};
  const value = normalize(answer);
  const noun = exercise.noun.find(word => value.startsWith('これは'+word) || value.startsWith('これ'+word));
  const example = ` Например: ${exercise.example}`;
  if (noun) {
    const topic = value.startsWith('これは'+noun);
    const suffix = value.slice(('これ'+(topic?'は':'')+noun).length);
    if (topic && suffix === 'ですか') return {verdict:'correct',feedback:'Верно: は обозначает тему, а ですか оформляет вежливый вопрос.'};
    if (topic && (suffix === 'です' || suffix === '') && /[?？]\s*$/u.test(answer)) return {verdict:'disputed',feedback:'Вопрос с такой интонацией возможен. В этом задании требуется конструкция は…ですか.'+example};
    if (topic && suffix === 'です') return {verdict:'incorrect',feedback:'Здесь получилось утверждение. Добавьте か после です, чтобы задать вопрос.'+example};
    if (topic && suffix === '') return {verdict:'incorrect',feedback:'После существительного добавьте ですか, чтобы составить вежливый вопрос.'+example};
    if (!topic && suffix === '' && /[?？]\s*$/u.test(answer)) return {verdict:'disputed',feedback:'Разговорный вопрос может опускать は и ですか. Здесь требуется полное вежливое предложение.'+example};
    if (!topic && suffix === '') return {verdict:'incorrect',feedback:'Для конструкции этого урока добавьте частицу は после これ и ですか после существительного.'+example};
    if (!topic && suffix === 'です') return {verdict:'incorrect',feedback:'Для конструкции этого урока добавьте は после これ и か после です.'+example};
    // Omitting the topic particle or using a plain question can be natural in
    // context, so suggest the exercise pattern without marking it wrong.
    if ((!topic && suffix === 'ですか') || suffix === 'か') return {verdict:'disputed',feedback:'В разговорной речи возможны сокращённые варианты. В этом уроке потренируйте вежливую конструкцию с は и ですか.'+example};
  }
  return {verdict:'disputed',feedback:'Автоматическая проверка не может определить правильность этого варианта. Сверьте его с конструкцией урока.'+example};
}
