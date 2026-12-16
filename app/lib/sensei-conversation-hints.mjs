import { freeOrderVersion } from './sensei-free-order.mjs';
import { meetingVersion } from './sensei-meeting.mjs';

const hintSets = new Map([
  ['sensei-conversation-v1', {
    sceneId: 'tea-followup',
    steps: {
      'order-tea': '«冷たい» значит «холодный», «紅茶» — «чёрный чай». Поставь «を» после названия напитка.',
      takeaway: '«持ち帰り» (もちかえり) значит «с собой». Частица «で» после него вводит выбранный вариант. Закончи просьбу сам.',
      'no-sugar': '«砂糖» (さとう) — сахар. Слово «なし» после названия означает «без». Добавь вежливое окончание.',
    },
  }],
  [freeOrderVersion, {
    sceneId: 'tea-free-order',
    steps: {
      'order-tea': '«冷たい» описывает холодный напиток, «温かい» — горячий. Поставь выбранное слово перед «紅茶» (чёрный чай) или «コーヒー» (кофе). Для числа чашек после числительного ставят «杯».',
      takeaway: '«店内» (てんない) значит «в зале», «持ち帰り» (もちかえり) — «с собой». После выбранного слова можно поставить «で» и закончить вежливой просьбой.',
      'no-sugar': 'Поставь после «砂糖» (сахар) слово «あり», если сахар нужен, или «なし», если без него. Выбери вариант и закончи реплику сам.',
    },
  }],
  [meetingVersion, {
    sceneId: 'station-meeting',
    steps: {
      'meeting-place': '«駅» значит «станция», «前» — «перед», а «東» и «口» обозначают восток и выход. После выбранного места поставь «で», чтобы указать, где состоится встреча.',
      'meeting-time': 'Поставь «午後» (ごご, после полудня) перед выбранным часом. Частица «に» после времени указывает, когда встретиться.',
      'meeting-confirmation': '«大丈夫» (だいじょうぶ) передаёт, что всё подходит. Дополни его вежливым окончанием. Если меняешь время или место, сначала назови новую деталь.',
    },
  }],
]);

export function senseiConversationHint(scene, step, level) {
  const hints = hintSets.get(scene?.version);
  if (!hints || hints.sceneId !== scene.id || !Object.hasOwn(hints.steps, step?.id)) return null;
  if (level === 1) return typeof step.hint === 'string' && step.hint.trim() ? step.hint : null;
  if (level === 2) return hints.steps[step.id];
  return null;
}
