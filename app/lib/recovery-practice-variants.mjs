import { createHash } from 'node:crypto';
import { validateExercise } from './course.mjs';
import { recoveryScreen } from './recovery-bank.mjs';
import { recoveryPracticeKey } from './recovery-practice.mjs';
import repair15 from './recovery-repair15.mjs';
import repair16 from './recovery-repair16.mjs';
import repair17 from './recovery-repair17.mjs';

const edition = 'recovery-practice-variants-v1';

// Each recipe changes the task the learner must solve. Rows are compatible
// alternatives for the same task and yield only one exercise per edition.
const pilots = [
  repair15, repair16, repair17,
  {
    topicId: 'meeting-plans', level: 'N5', skillId: 'grammar',
    recipes: [
      {
        id: 'repair-meeting-reply', objective: 'repair-location-without-changing-agreement',
        rows: [
          { hour: '二時', meetingPoint: '店の前' },
          { hour: '四時', meetingPoint: '学校の前' },
        ],
        render: ({ hour, meetingPoint }) => ({
          prompt: 'Исправь ответ B, сохранив предложенное время и место встречи.',
          ja: `A：${hour}に${meetingPoint}でどうですか。\nB：${hour}に${meetingPoint}に会いましょう。`,
          answer: `${hour}に${meetingPoint}で会いましょう。`,
          distractors: [`${hour}で${meetingPoint}に会いましょう。`, `${hour}に${meetingPoint}に行きましょう。`],
          explanation: `${hour}に — точное время. ${meetingPoint}で — место, где люди встретятся.`,
        }),
      },
      {
        id: 'ask-location', objective: 'ask-for-missing-meeting-point',
        rows: [
          { meetingPoint: '図書館の前' },
          { meetingPoint: '公園の入口' },
        ],
        render: ({ meetingPoint }) => ({
          prompt: 'Выбери вопрос, на который отвечает последняя реплика.',
          ja: `A：あした会いませんか。\nB：いいですね。＿＿会いますか。\nA：${meetingPoint}で会いましょう。`,
          answer: 'どこで',
          distractors: ['いつ', 'だれと'],
          explanation: `${meetingPoint}で отвечает на вопрос о месте встречи. いつ спрашивает о времени, だれと — о человеке.`,
        }),
      },
    ],
  },
  {
    topicId: 'meeting-plans', level: 'N5', skillId: 'reading',
    recipes: [
      {
        id: 'missing-detail', objective: 'identify-an-unanswered-detail',
        rows: [
          { day: '日曜日', point: '公園の入口', unanswered: '何時に会いますか', agreed: 'день и место',
            answer: 'Во сколько встретятся?', distractors: ['В какой день встретятся?', 'Где встретятся?'] },
          { day: '土曜日', hour: '二時', unanswered: 'どこで会いますか', agreed: 'день и время',
            answer: 'Где встретятся?', distractors: ['В какой день встретятся?', 'Во сколько встретятся?'] },
        ],
        render: ({ day, point, hour, unanswered, agreed, answer, distractors }) => ({
          prompt: 'Какой вопрос остался открытым к концу переписки?',
          ja: `A：${hour ? day + 'の' + hour + 'に' : day + 'に' + point + 'で'}会いましょう。\nB：いいですね。${unanswered}？`,
          answer,
          distractors,
          explanation: `Собеседники согласовали ${agreed}. В последнем сообщении остаётся вопрос ${unanswered}。`,
        }),
      },
    ],
  },
  {
    topicId: 'n4-plain-forms-and-plans', level: 'N4', skillId: 'grammar',
    recipes: [
      {
        id: 'negative-decision', objective: 'repair-polite-negative-before-own-decision',
        // The affirmative and negative are paired by verb, including its object.
        rows: [
          { actionRu: 'не пользоваться кондиционером в комнате', action: '部屋ではエアコンを', dictionary: '使う',
            negative: '使わない', politeNegative: '使いません', pastNegative: '使わなかった' },
          { actionRu: 'не смотреть телевизор по вечерам', action: '夜はテレビを', dictionary: '見る',
            negative: '見ない', politeNegative: '見ません', pastNegative: '見なかった' },
        ],
        render: ({ actionRu, action, dictionary, negative, politeNegative, pastNegative }) => ({
          prompt: `Говорящий решил ${actionRu}. Чем нужно заменить выделенный глагол?`,
          ja: `${action}［${politeNegative}］ことにしました。`,
          answer: negative,
          distractors: [dictionary, pastNegative],
          explanation: `Говорящий решил отказаться от действия. Перед ことにしました нужна простая отрицательная форма ${negative}.`,
        }),
      },
      {
        id: 'past-plan', objective: 'mark-abandoned-plan-as-past',
        rows: [
          { action: '自転車で行く', replacement: '雨でバスに乗った' },
          { action: '外で食べる', replacement: '風が強くて家で食べた' },
        ],
        render: ({ action, replacement }) => ({
          prompt: 'Выбери форму, которая передаёт прежний план, изменившийся к моменту рассказа.',
          ja: `${action}＿＿けど、${replacement}。`,
          answer: '予定だった',
          distractors: ['予定だ', '予定じゃなかった'],
          explanation: '予定だった обозначает план, который был. После けど говорящий сообщает, что сделал вместо этого.',
        }),
      },
    ],
  },
  {
    topicId: 'n4-plain-forms-and-plans', level: 'N4', skillId: 'reading',
    recipes: [
      {
        id: 'own-decision', objective: 'attribute-personal-decision-separately-from-group-plan',
        rows: [
          { group: 'みんなで土曜日に集まる', decision: '早く行って、部屋のかぎを開ける',
            decisionRu: 'Прийти пораньше и открыть комнату', groupRu: 'Собраться в субботу' },
          { group: '来週、教室で練習する', decision: 'うちで歌を覚える',
            decisionRu: 'Выучить песню дома', groupRu: 'Репетировать в классе на следующей неделе' },
        ],
        render: ({ group, decision, decisionRu, groupRu }) => ({
          prompt: 'Какое решение автор принял лично для себя?',
          ja: `${group}ことになった。わたしは、${decision}ことにした。`,
          answer: decisionRu,
          distractors: [groupRu, 'Оставить всё без изменений'],
          explanation: `わたしは…ことにした вводит личное решение автора: ${decision}。 В первой фразе ことになった сообщает об общем плане.`,
        }),
      },
    ],
  },
  {
    topicId: 'n4-requests-help-and-actions', level: 'N4', skillId: 'grammar',
    recipes: [
      {
        id: 'repair-request', objective: 'request-an-action-from-the-listener',
        repairProbeIds: ['recovery-n4-minna-14-grammar-01'],
        lesson: {
          title: 'Попросить собеседника о действии',
          explanation: 'Просьба с てください обращена к собеседнику. Он выполняет действие. Форма ましょうか предлагает, чтобы действие выполнил сам говорящий.',
          example: { ja: 'この紙を切ってください。', ru: 'Разрежьте, пожалуйста, этот лист бумаги.' },
        },
        rows: [{
          prompt: 'Участники экскурсии уже у автобуса, а водитель ещё в здании. Вежливо попроси коллегу позвать водителя.',
          ja: 'バスの運転手さんを＿＿。',
          answer: '呼んでください', distractors: ['呼びましょうか', '呼んでいます'],
          explanation: 'Позвать водителя должен коллега, поэтому нужна просьба 呼んでください. С 呼びましょうか ты предложил бы позвать водителя сам.',
        }],
      },
      {
        id: 'repair-offer', objective: 'offer-to-do-the-action-oneself',
        repairProbeIds: ['recovery-n4-minna-14-grammar-02', 'recovery-n4-minna-14-grammar-04'],
        lesson: {
          title: 'Предложить свою помощь',
          explanation: 'С ましょうか говорящий предлагает выполнить действие сам. Просьба с てください, напротив, адресует действие собеседнику.',
          example: { ja: '荷物を持ちましょうか。', ru: 'Мне понести багаж?' },
        },
        rows: [{
          prompt: 'В приюте напарник занят кормлением животных. Предложи взять на себя уборку комнаты с кошками.',
          ja: '猫の部屋を＿＿。',
          answer: '掃除しましょうか', distractors: ['掃除しています', '掃除してください'],
          explanation: 'Убрать комнату предлагаешь ты сам, поэтому подходит 掃除しましょうか. С 掃除してください ты попросил бы убрать её напарника.',
        }],
      },
    ],
  },
  {
    topicId: 'n5-wishes-and-purpose', level: 'N5', skillId: 'grammar',
    recipes: [
      {
        id: 'repair-item-action', objective: 'distinguish-wanted-item-and-action',
        repairProbeIds: ['recovery-n5-wishes-grammar-item-and-action'],
        lesson: {
          title: 'Отличить желание получить вещь от желания действовать',
          explanation: 'Когда говоришь о своём желании получить вещь, назови её перед がほしいです. Когда хочешь что-то сделать, возьми глагол без ます и добавь たいです. Из вопроса или разговора обычно ясно, о чьём желании речь.',
          example: { ja: '大きい消しゴムがほしいです。鉛筆の線を消したいです。', ru: 'Хочу большой ластик. Хочу стереть карандашные линии.' },
        },
        rows: [{
          prompt: 'Ты готовишь подарочную коробку. Скажи, что хочешь красную ленту и хочешь прикрепить ленту к коробке. Вырази оба желания. Способ получить ленту не уточняй.',
          ja: '',
          answer: '赤いリボンがほしいです。箱にリボンをつけたいです。',
          distractors: [
            '赤いリボンがほしいです。箱にリボンをつけます。',
            '赤いリボンを買いたいです。箱にリボンをつけたいです。',
          ],
          explanation: '赤いリボンがほしいです передаёт желание получить вещь. リボンをつけたいです передаёт желание действовать. リボンを買いたいです дополнительно обозначает покупку.',
        }],
      },
      {
        id: 'repair-purpose', objective: 'express-destination-and-travel-purpose',
        repairProbeIds: ['recovery-n5-wishes-grammar-trip-for-lunch', 'recovery-n5-wishes-grammar-trip-for-a-friend'],
        lesson: {
          title: 'Указать, зачем идёшь',
          explanation: 'Укажи место назначения частицей へ или に. Чтобы добавить цель, убери ます у глагола нужного действия и поставь に перед 行きます. Например, 買います даёт 買いに行きます.',
          example: { ja: '駅前の店へ牛乳を買いに行きます。', ru: 'Пойду в магазин у станции купить молоко.' },
        },
        rows: [{
          prompt: 'После обеда ты идёшь в магазин музыкальных инструментов (楽器店, がっきてん) посмотреть пианино. Дополни сообщение так, чтобы собеседник понял, зачем ты туда идёшь.',
          ja: '午後は楽器店へ＿＿。',
          answer: 'ピアノを見に行きます', distractors: ['バスで行きます', '友だちと行きます'],
          explanation: 'ピアノを見に обозначает цель похода. バスで называет транспорт, а 友だちと сообщает, с кем ты идёшь.',
        }],
      },
      {
        id: 'repair-question-negative', objective: 'ask-and-decline-a-wanted-action',
        repairProbeIds: ['recovery-n5-wishes-grammar-question-and-negative'],
        lesson: {
          title: 'Спросить о желании и ответить отказом',
          explanation: 'Чтобы вежливо спросить собеседника о его желании, добавь か после です. У ほしい отрицательная форма ほしくないです. У глагольной формы たい поменяй い на くない и добавь です. Так получится, например, 行きたくないです.',
          example: { ja: 'A：新しい水筒がほしいですか。\nB：いいえ、今はほしくないです。', ru: 'А. Хочешь новую бутылку для воды? Б. Нет, сейчас не хочу.' },
        },
        rows: [{
          prompt: 'В меню есть пудинг. Выбери обе реплики. B вежливо спрашивает друга, хочет ли он съесть пудинг. A отвечает, что сейчас не хочет.',
          ja: 'A：メニューにプリンがあります。\nB：＿＿\nA：いいえ、＿＿。',
          answer: 'プリンを食べたいですか。／今は食べたくないです',
          distractors: [
            'プリンは好きですか。／今は食べたくないです',
            'プリンを食べたいですか。／今は食べたいです',
          ],
          explanation: '食べたいですか спрашивает о желании попробовать пудинг. 食べたくないです передаёт отказ. 好きですか спрашивает о вкусе в целом.',
        }],
      },
    ],
  },
];

function seedOf(value) {
  return createHash('sha256').update(value).digest('hex').slice(0, 12);
}

function textFingerprint(exercise) {
  return recoveryScreen(exercise).normalize('NFKC').replace(/[\p{P}\p{Z}\s＿]/gu, '');
}

export function loadRecoveryPracticeVariants(practice) {
  const byId = new Map();
  const byBase = new Map();
  const byRepairProbe = new Map();
  const seenText = new Set([...practice.blocks.values()].map(({ exercise }) => textFingerprint(exercise)));
  const objectives = new Set();
  for (const { topicId, level, skillId, recipes } of pilots) {
    const base = practice.byTopicSkill.get(recoveryPracticeKey(topicId, skillId));
    if (base?.level !== level) throw new Error('Нет базового блока для вариантов: ' + topicId + '/' + skillId);
    const deck = [];
    for (const { id, objective, rows, render = row => row, repairProbeIds, lesson } of recipes) {
      const variantId = `practice-variant-${topicId}-${id}`;
      if (practice.blocks.has(variantId) || byId.has(variantId) || objectives.has(objective)) {
        throw new Error('Повтор варианта или его цели: ' + variantId);
      }
      const seed = seedOf(`${edition}/${variantId}`);
      // Check every authored row, including those outside the current selection.
      const exercises = rows.map(row => {
        const { answer, distractors, ...content } = render(row);
        const options = [answer, ...distractors]
          .sort((left, right) => seedOf(seed + '/' + left).localeCompare(seedOf(seed + '/' + right), 'en'));
        const exercise = { id: variantId + '-exercise', kind: 'choice', ...content, options, answers: [answer] };
        validateExercise(exercise);
        const fingerprint = textFingerprint(exercise);
        if (seenText.has(fingerprint)) throw new Error('Повтор условия практики: ' + variantId);
        seenText.add(fingerprint);
        return exercise;
      });
      objectives.add(objective);
      const exercise = exercises[Number.parseInt(seed, 16) % exercises.length];
      const { source, ...baseContent } = base;
      const block = { ...baseContent, ...lesson, id: variantId, version: edition, exercise };
      const variant = { block, base, seed, ...(repairProbeIds && { repair: true }) };
      byId.set(block.id, variant);
      if (repairProbeIds) {
        for (const probeId of repairProbeIds) {
          if (byRepairProbe.has(probeId)) throw new Error('Для пробы уже задана целевая практика: ' + probeId);
          byRepairProbe.set(probeId, variant);
        }
      } else {
        deck.push(block);
      }
    }
    if (deck.length) byBase.set(base.id, deck);
  }
  return { byId, byBase, byRepairProbe };
}

export function recoveryPracticeForError(catalog, base, answer) {
  const repair = answer?.status === 'incorrect' && catalog.byRepairProbe.get(answer.exerciseId);
  return repair && repair.base === base ? repair.block : base;
}

export function nextRecoveryPracticeVariant(catalog, base, latest) {
  return latest(base) ? catalog.byBase.get(base.id)?.find(block => !latest(block)) : undefined;
}
