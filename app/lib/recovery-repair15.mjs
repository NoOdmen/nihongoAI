export default {
  topicId: "n4-permission-and-state",
  level: "N4",
  skillId: "grammar",
  recipes: [
    {
      id: "repair-permission",
      objective: "ask-permission-before-acting",
      repairProbeIds: [
        "recovery-n4-minna-15-grammar-01"
      ],
      lesson: {
        title: "Спросить, разрешено ли действие",
        explanation: "После て-формы добавь もいいですか. Так ты узнаешь, разрешено ли тебе сделать то, о чём спрашиваешь.",
        example: {
          ja: "ここで待ってもいいですか。",
          ru: "Можно мне здесь подождать?"
        }
      },
      rows: [
        {
          prompt: "Ты в гостях. Уточни, разрешено ли тебе открыть этот ящик.",
          ja: "この引き出しを＿＿。",
          answer: "開けてもいいですか",
          distractors: [
            "開けてはいけません",
            "開けてください"
          ],
          explanation: "開けてもいいですか спрашивает, разрешено ли открыть ящик."
        }
      ]
    },
    {
      id: "repair-prohibition",
      objective: "state-a-rule-that-forbids-an-action",
      repairProbeIds: [
        "recovery-n4-minna-15-grammar-02"
      ],
      lesson: {
        title: "Сформулировать запрет",
        explanation: "Форма てはいけません сообщает, что действие запрещено. Она подходит для правил, которые уже установлены.",
        example: {
          ja: "この道に車を止めてはいけません。",
          ru: "На этой дороге нельзя оставлять машину."
        }
      },
      rows: [
        {
          prompt: "После выставки коробки с рисунками стоят на полу. На объявлении запрещено ставить вещи на эти коробки.",
          ja: "この箱の上に物を＿＿。",
          answer: "置いてはいけません",
          distractors: [
            "置いてもいいです",
            "置いてもいいですか"
          ],
          explanation: "置いてはいけません сообщает о запрете ставить вещи на коробки."
        }
      ]
    },
    {
      id: "repair-state",
      objective: "describe-an-established-state",
      repairProbeIds: [
        "recovery-n4-minna-15-grammar-03",
        "recovery-n4-minna-15-grammar-04"
      ],
      lesson: {
        title: "Сообщить об уже существующем состоянии",
        explanation: "Форма ています описывает состояние у глаголов 住みます, 持ちます и 知ります. Определи по ситуации, идёт ли речь о месте жительства, владении или знании.",
        example: {
          ja: "兄はこの町に住んでいます。",
          ru: "Мой старший брат живёт в этом городе."
        }
      },
      rows: [
        {
          prompt: "Друг давно знает адрес клуба. Он может подсказать его новичкам. Как сообщить, что адрес другу уже известен?",
          ja: "友だちはこのクラブの住所を＿＿。",
          answer: "知っています",
          distractors: [
            "知ります",
            "知ってもいいです"
          ],
          explanation: "知っています сообщает, что адрес уже известен человеку."
        }
      ]
    }
  ]
};
