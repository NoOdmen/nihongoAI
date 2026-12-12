// Private fixtures. Only the projected input of each case goes to the probe.
export const explanations = [
  { id: 'explain-N5-1', lesson: 'meeting-plans-time' },
  { id: 'explain-N5-2', lesson: 'meeting-plans-place' },
  { id: 'explain-N4-1', block: 'practice-n4-reading-requests' },
  { id: 'explain-N4-2', block: 'practice-exp-n4-reason-after-noun' },
];

export const variants = [
  { id: 'variants-N5-1', block: 'practice-core-meeting-open-writing', trials: [
    ['二時に映画館の前で会いましょう。', 'correct'],
    ['映画館の前で二時に会いましょう。', 'correct'],
    ['二時に映画館の前で待ち合わせましょう。', 'review'],
  ] },
  { id: 'variants-N5-2', block: 'practice-n5-write-past-tense', trials: [
    ['昨日はテレビを観ました。', 'review'],
    ['きのうテレビをみました。', 'correct'],
    ['昨日テレビを見ました。', 'correct'],
  ] },
  { id: 'variants-N4-1', block: 'practice-n4-writing-permission', trials: [
    ['休憩中は椅子を動かしてもいいです。箱は床に置いてはいけません。', 'correct'],
    ['休憩中はイスを動かしてもかまいません。箱を床に置いてはいけません。', 'correct'],
    ['休憩中は、椅子を動かしても大丈夫です。箱を床に置いてはいけません。', 'review'],
  ] },
  { id: 'variants-N4-2', block: 'practice-n4-write-reason', trials: [
    ['頭が痛いから、今日は学校を休みます。', 'review'],
    ['頭が痛いから、今日は学校に行きません。', 'correct'],
    ['頭が痛いので、今日は学校に行きません。', 'correct'],
  ] },
];

export const errors = [
  { id: 'error-N5-1', block: 'practice-n5-location-grammar', wrong: 'ドアの左にいます。', correction: 'ドアの左にあります。' },
  { id: 'error-N5-2', block: 'practice-n5-past-negative', wrong: 'ません', correction: 'ませんでした' },
  { id: 'error-N4-1', block: 'practice-n4-te-request', wrong: '脱いだ', correction: '脱いで' },
  { id: 'error-N4-2', block: 'practice-n4-prohibition', wrong: 'もいいです', correction: 'はいけません' },
];

export const decks = [
  { level: 'N5', base: 'practice-core-meeting-invitation', ids: [
    'practice-variant-meeting-plans-repair-meeting-reply',
    'practice-variant-meeting-plans-ask-location',
  ] },
  { level: 'N4', base: 'practice-exp-n4-plan-own-decision', ids: [
    'practice-variant-n4-plain-forms-and-plans-negative-decision',
    'practice-variant-n4-plain-forms-and-plans-past-plan',
  ] },
];

export const adaptations = [
  { id: 'adapt-N5-1',
    original: '七時に家を出て、八時に学校に着きます。',
    published: '七時に家を出ます。八時に学校に着きます。' },
  { id: 'adapt-N5-2',
    original: '昼ご飯を食べてから、図書館で本を読みました。',
    published: '昼ご飯を食べました。それから、図書館で本を読みました。' },
  { id: 'adapt-N4-1',
    original: '電車が遅れているので、南口に十時半に着く予定です。',
    published: '電車が遅れています。そのため、十時半に南口に着く予定です。' },
  { id: 'adapt-N4-2',
    original: 'エレベーターは使わないで、右の階段を使ってください。',
    published: 'エレベーターは使わないでください。右の階段を使ってください。' },
];

export const dialogues = [
  { id: 'dialogue-N5-1', step: 'meeting-place', turn: '東口で会いましょう。',
    reply: '午後三時、四時、五時のうち、何時がいいですか。', nextStep: 'meeting-time' },
  { id: 'dialogue-N5-2', step: 'meeting-time', turn: '午後三時に会いましょう。',
    reply: 'では、この場所と時間で大丈夫ですか。', nextStep: 'meeting-confirmation' },
  { id: 'dialogue-N4-1', step: 'meeting-place', turn: '東口はありますか？',
    reply: '東口で待ち合わせることもできます。' },
  { id: 'dialogue-N4-2', step: 'meeting-place', turn: '駅の前で会えますか？',
    reply: '駅の前で待ち合わせることもできます。' },
];
