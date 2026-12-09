// Explicit lemma and conjugation class: never infer a class from spelling alone.
// Dictionary records may display a polite or inflected form rather than the lemma.
const verbs = {
  tabemasu:['食べる','たべる','ichidan'], okimasu:['起きる','おきる','ichidan'],
  agemasu:['あげる','あげる','ichidan'], nomimasu:['飲む','のむ','mu'],
  yomimasu:['読む','よむ','mu'], yasumu:['休む','やすむ','mu'],
  ikimasu:['行く','いく','iku'], arukimasu:['歩く','あるく','ku'],
  kakimasu:['書く','かく','ku'], oyogu:['泳ぐ','およぐ','gu'],
  hanashimasu:['話す','はなす','su'], moraimasu:['もらう','もらう','u'],
  kaimasu:['買う','かう','u']
};
const adjectives = {
  takai:['高い','たかい'], isogashii:['忙しい','いそがしい'],
  hoshii:['欲しい','ほしい'], samuku:['寒い','さむい']
};
const godan = {
  mu:['み','ま','んで','んだ'], ku:['き','か','いて','いた'],
  iku:['き','か','って','った'], gu:['ぎ','が','いで','いだ'],
  su:['し','さ','して','した'], u:['い','わ','って','った']
};
function verbForms(lemma, kind) {
  const stem=lemma.slice(0,-1);
  if(kind==='ichidan') return [lemma,stem+'ます',stem+'ません',stem+'ました',stem+'ませんでした',stem+'ない',stem+'なかった',stem+'て',stem+'た'];
  const [i,a,te,ta]=godan[kind];
  return [lemma,stem+i+'ます',stem+i+'ません',stem+i+'ました',stem+i+'ませんでした',stem+a+'ない',stem+a+'なかった',stem+te,stem+ta];
}
function adjectiveForms(lemma) {
  const stem=lemma.slice(0,-1);
  return [lemma,stem+'く',stem+'くない',stem+'かった',stem+'くなかった',stem+'くて'];
}
export function inflectedForms(id) {
  if(verbs[id]) { const [written,reading,kind]=verbs[id]; return [...new Set([...verbForms(written,kind),...verbForms(reading,kind)])]; }
  if(adjectives[id]) return [...new Set(adjectives[id].flatMap(adjectiveForms))];
  return [];
}
