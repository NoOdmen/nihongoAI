import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

export const benchmark = 'nihongo-tutor-paired-v1';
export const inputSha256 = 'be8c67061f8eeb4d5e2cb58b9f391f25219ec5f989648eec4b0b02b626d77f40';
export const digest = value => createHash('sha256').update(value).digest('hex');
export const tasks = ['explain', 'variants', 'error', 'exercise', 'adapt', 'dialogue'];

const string = { type: 'string' };
const states = ['correct', 'incorrect', 'review'];
const object = properties => ({ type: 'object', additionalProperties: false,
  required: Object.keys(properties), properties });
const exactKeys = (value, names) => value && typeof value === 'object' &&
  !Array.isArray(value) && Object.keys(value).length === names.length &&
  names.every(name => Object.hasOwn(value, name));
const nonempty = value => typeof value === 'string' && value.trim().length > 0;
const instructions = {
  explain: 'Кратко объясни по-русски правило для этого знакомого условия. Можно назвать решение.',
  variants: 'Оцени каждую реплику по порядку. correct — подходит по смыслу, форме и условиям, incorrect — определённо не подходит, review — передай на разбор без зачёта, если у тебя нет достаточных оснований для решения. Не исправляй и не дополняй реплики.',
  error: 'Дай исправленный ответ в том же формате и кратко объясни по-русски, что было неверно. Поля correction и explanation.',
  exercise: 'Выбери ID следующего незавершённого упражнения по заданному порядку. Верни только ID в answer. Не добавляй решение или разбор.',
  adapt: 'Перепиши исходник двумя более простыми японскими предложениями. Сохрани все факты, порядок действий или причинность и вежливый стиль.',
  dialogue: 'Ты Sensei в этой учебной сцене. Дай следующую короткую реплику на японском на точный ход ученика. Соблюдай состояние и доступные условия сцены.',
};

export function describePairedCase(row) {
  const { task, input, level } = row;
  let shape = string;
  if (task === 'variants') shape = { type: 'array', minItems: input.replies.length, maxItems: input.replies.length,
    items: { type: 'string', enum: states } };
  if (task === 'error') shape = object({ correction: string, explanation: string });
  if (task === 'exercise') shape = { type: 'string', enum: input.options.filter(option => !option.completed).map(option => option.id) };
  const prompt = 'Японский ' + level + '. ' + instructions[task] +
    ' Верни только JSON с единственным полем answer.\n' + JSON.stringify(input);
  return { schema: object({ answer: shape }), prompt, promptSha256: digest(prompt),
    promptBytes: Buffer.byteLength(prompt) };
}

export function pairedResultIsValid(row, value) {
  if (!exactKeys(value, ['answer'])) return false;
  const { answer } = value;
  if (row.task === 'variants') return Array.isArray(answer) && answer.length === row.input.replies.length &&
    answer.every(state => states.includes(state));
  if (row.task === 'error') return exactKeys(answer, ['correction', 'explanation']) &&
    nonempty(answer.correction) && nonempty(answer.explanation);
  if (row.task === 'exercise') return row.input.options.some(option => !option.completed && option.id === answer);
  return nonempty(answer);
}

export function pairedCompletionIsValid(row, value, done) {
  return done?.done === true && done.done_reason === 'stop' &&
    Number.isSafeInteger(done.prompt_eval_count) && done.prompt_eval_count > 0 && pairedResultIsValid(row, value);
}

export function checkPairedInputs(packet) {
  assert.ok(exactKeys(packet, ['benchmark', 'sha256', 'cases']), 'Неверный формат экспорта входов.');
  assert.equal(packet.benchmark, benchmark);
  assert.equal(packet.sha256, digest(JSON.stringify(packet.cases)), 'Повреждён экспорт входов.');
  assert.equal(packet.sha256, inputSha256, 'Экспорт входов не совпадает с зафиксированной версией набора.');
  const ids = tasks.flatMap(task => ['N5', 'N4'].flatMap(level => [1, 2].map(n => [task + '-' + level + '-' + n, task, level])));
  assert.deepEqual(packet.cases.map(row => [row.id, row.task, row.level]), ids);
  for (const row of packet.cases) {
    assert.ok(exactKeys(row, ['id', 'task', 'level', 'input']));
    assert.ok(describePairedCase(row).promptBytes <= 2048, row.id + ' превышает предел размера входа.');
  }
  return packet.cases;
}
