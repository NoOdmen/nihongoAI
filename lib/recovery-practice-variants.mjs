import { createHash } from 'node:crypto';
import { validateExercise } from './course.mjs';
import { recoveryScreen } from './recovery-bank.mjs';
import { recoveryPracticeKey } from './recovery-practice.mjs';

const edition = 'recovery-practice-variants-v1';

// Each recipe changes the task the learner must solve. Rows are compatible
// alternatives for the same task and yield only one exercise per edition.
const pilots = [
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
  const seenText = new Set([...practice.blocks.values()].map(({ exercise }) => textFingerprint(exercise)));
  const objectives = new Set();
  for (const { topicId, level, skillId, recipes } of pilots) {
    const base = practice.byTopicSkill.get(recoveryPracticeKey(topicId, skillId));
    if (base?.level !== level) throw new Error('Нет базового блока для вариантов: ' + topicId + '/' + skillId);
    const deck = [];
    for (const { id, objective, rows, render } of recipes) {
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
      const block = { ...baseContent, id: variantId, version: edition, exercise };
      byId.set(block.id, { block, base, seed });
      deck.push(block);
    }
    byBase.set(base.id, deck);
  }
  return { byId, byBase };
}

export function nextRecoveryPracticeVariant(catalog, base, latest) {
  return latest(base) ? catalog.byBase.get(base.id)?.find(block => !latest(block)) : undefined;
}
