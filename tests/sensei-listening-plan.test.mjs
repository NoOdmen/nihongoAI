import assert from 'node:assert/strict';
import test from 'node:test';
import { recommendSenseiListening } from '../lib/sensei-listening-plan.mjs';

const modes = ['choice', 'comprehension', 'retell', 'noise', 'colloquial', 'dictation'];
const itemId = (mode, number) => mode + '-' + number;
const version = mode => mode + '-v2';

function makeBanks(sizes = {}, ratios = [14, 11, 17, 15, 13]) {
  const built = Object.fromEntries(modes.map(mode => [mode, {
    version: version(mode),
    items: Array.from({ length: sizes[mode] ?? 4 }, (_, index) => ({
      id: itemId(mode, index + 1),
      answerId: 'private-key',
      translation: 'Закрытый перевод',
      explanation: 'Закрытый разбор',
      ...(mode === 'noise' ? { noise: { snrDb: ratios[index] } } : {}),
    })),
  }]));
  return built;
}

function attempts(...entries) {
  return entries.map(([mode, number, correct, sequence, oldVersion], index) => ({
    sceneId: itemId(mode, number), contentVersion: oldVersion ?? version(mode),
    correct, sequence: sequence ?? index + 1, answer: 'Закрытый текст ответа',
  }));
}

function expectPlan(plan, mode, number, reason) {
  assert.deepEqual(Object.keys(plan).sort(), ['itemId', 'mode', 'reason', 'version']);
  assert.equal(plan.mode, mode);
  assert.equal(plan.version, version(mode));
  assert.equal(plan.itemId, itemId(mode, number));
  assert.match(plan.reason, reason);
  assert.doesNotMatch(JSON.stringify(plan), /private-key|Закрытый|JLPT/i);
}

test('начинает с выбора ответа и публикует только идентификатор и причину', () => {
  expectPlan(recommendSenseiListening(makeBanks(), []), 'choice', 1, /выберите ответ по смыслу/i);
  expectPlan(recommendSenseiListening(makeBanks({ choice: 0 }), []), 'comprehension', 1, /нет новых.+понимание смысла/i);
  expectPlan(recommendSenseiListening(makeBanks({ choice: 0, comprehension: 0, retell: 0, noise: 3 }), []),
    'noise', 3, /нет новых.+с фоном/i);
});

test('идёт по ступеням смысла по самой свежей последовательности и возвращается после двух ошибок', () => {
  const banks = makeBanks();
  const choice = [['choice', 1, true], ['choice', 2, true]];
  const comprehension = [...choice, ['comprehension', 1, null], ['comprehension', 2, true], ['comprehension', 3, true]];
  const retell = [...comprehension, ['retell', 1, false], ['retell', 2, false]];
  expectPlan(recommendSenseiListening(banks, attempts(...choice)), 'comprehension', 1, /два верных/i);
  expectPlan(recommendSenseiListening(banks, attempts(...comprehension)), 'retell', 1, /два верных/i);
  expectPlan(recommendSenseiListening(banks, attempts(...retell)), 'comprehension', 4, /два неверных/i);
});

test('использует максимум три оценённые первые попытки, пропуская ответы без оценки', () => {
  const banks = makeBanks({ choice: 7 });
  const evidence = attempts(['choice', 1, true], ['choice', 2, true], ['choice', 3, false],
    ['choice', 4, null], ['choice', 5, false], ['choice', 6, null]);
  expectPlan(recommendSenseiListening(banks, evidence), 'choice', 7, /два неверных/i);
  const sparse = attempts(['choice', 1, false], ['choice', 2, null], ['choice', 3, null], ['choice', 4, false]);
  expectPlan(recommendSenseiListening(banks, sparse), 'choice', 5, /два неверных/i);
});

test('сохраняет хронологически первую попытку, игнорирует старый выпуск и отсутствующие ID', () => {
  const banks = makeBanks();
  const evidence = attempts(['choice', 1, true, 6], ['choice', 1, null, 2], ['choice', 2, true, 5],
    ['choice', 3, true, 1, 'choice-v1'], ['choice', 99, true, 3], ['choice', 4, 'true', 4]);
  expectPlan(recommendSenseiListening(banks, evidence), 'choice', 3, /начните/i);
  const repeated = attempts(['choice', 1, true, 6], ['choice', 1, false, 1], ['choice', 2, false, 2]);
  expectPlan(recommendSenseiListening(banks, repeated), 'choice', 3, /два неверных/i);
});

test('ошибки выбора с исчерпанным банком сохраняют формат с вариантами, если он ещё доступен', () => {
  const banks = makeBanks({ choice: 2 });
  const evidence = attempts(['choice', 1, false], ['choice', 2, false]);
  expectPlan(recommendSenseiListening(banks, evidence), 'colloquial', 1, /тоже есть варианты ответа/i);
  expectPlan(recommendSenseiListening(makeBanks({ choice: 2, colloquial: 0 }), evidence),
    'comprehension', 1, /ближайшее доступное/i);
});

test('сначала даёт самый мягкий фон, затем самый заметный из новых при двух успехах', () => {
  const banks = makeBanks({ noise: 5 });
  const ready = [['retell', 1, true], ['retell', 2, true]];
  expectPlan(recommendSenseiListening(banks, attempts(...ready)), 'noise', 3, /самым мягким/i);
  expectPlan(recommendSenseiListening(banks, attempts(...ready, ['noise', 3, true], ['noise', 4, true])),
    'noise', 2, /более заметным/i);
});

test('при успехе на сложном фоне честно описывает более мягкую оставшуюся запись', () => {
  const banks = makeBanks({ noise: 5 });
  const evidence = attempts(['noise', 5, null], ['noise', 2, true], ['noise', 4, null], ['noise', 1, true]);
  expectPlan(recommendSenseiListening(banks, evidence), 'noise', 3, /более мягким/i);
});

test('при двух ошибках в шуме возвращается к ближайшей подтверждённой чистой ступени с новыми заданиями', () => {
  const banks = makeBanks({ retell: 2 });
  const noiseTrouble = [['noise', 1, false], ['noise', 2, false]];
  const comprehensionDone = [['comprehension', 1, true], ['comprehension', 2, true]];
  const retellSpent = [['retell', 1, true], ['retell', 2, true]];
  expectPlan(recommendSenseiListening(banks, attempts(...comprehensionDone, ...retellSpent, ...noiseTrouble)),
    'comprehension', 3, /вернитесь к чистой речи/i);
  expectPlan(recommendSenseiListening(makeBanks(), attempts(...comprehensionDone, ...retellSpent, ...noiseTrouble)),
    'retell', 3, /вернитесь к чистой речи/i);
  expectPlan(recommendSenseiListening(makeBanks(), attempts(...noiseTrouble)), 'choice', 1, /без фона/i);
});

test('при исчерпании целевой ступени выбирает ближайшую доступную, при равенстве более простую', () => {
  const banks = makeBanks({ comprehension: 2 });
  expectPlan(recommendSenseiListening(banks, attempts(['comprehension', 1, true], ['comprehension', 2, true])),
    'retell', 1, /следующий режим/i);
  const noComprehension = makeBanks({ comprehension: 1 });
  expectPlan(recommendSenseiListening(noComprehension,
    attempts(['choice', 1, true], ['choice', 2, true], ['comprehension', 1, null])),
    'choice', 3, /ближайшее доступное/i);
});

test('дополнительные режимы дают практику после ступеней и не меняют направление', () => {
  const banks = makeBanks({ choice: 1, comprehension: 1, retell: 1, noise: 1, colloquial: 2, dictation: 2 });
  const supplemental = [['colloquial', 1, true], ['dictation', 1, true], ['dictation', 2, true]];
  expectPlan(recommendSenseiListening(banks, attempts(...supplemental)), 'choice', 1, /начните/i);
  const coreDone = [['choice', 1, null], ['comprehension', 1, null], ['retell', 1, null], ['noise', 1, null]];
  expectPlan(recommendSenseiListening(banks, attempts(...coreDone)), 'colloquial', 1, /можно продолжить/i);
  expectPlan(recommendSenseiListening(banks, attempts(...coreDone, ['colloquial', 1, null], ['colloquial', 2, false])),
    'dictation', 1, /диктант/i);
  assert.equal(recommendSenseiListening(banks,
    attempts(...coreDone, ...supplemental, ['colloquial', 2, null])), null);
  assert.equal(recommendSenseiListening({}, []), null);
});
