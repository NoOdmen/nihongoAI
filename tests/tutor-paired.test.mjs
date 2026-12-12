import assert from 'node:assert/strict';
import test from 'node:test';
import { runPairedBaseline } from '../scripts/tutor-paired-baseline.mjs';
import { checkPairedInputs, describePairedCase, digest, pairedCompletionIsValid, pairedResultIsValid, tasks } from '../scripts/tutor-paired-protocol.mjs';

test('Для 24 пар зафиксированы одни входы, штатный HTTP-результат и только разрешённые записи', async () => {
  const { packet, report } = await runPairedBaseline();
  const cases = checkPairedInputs(packet);
  assert.equal(cases.length, 24);
  for (const task of tasks) {
    for (const level of ['N5', 'N4']) assert.equal(cases.filter(row => row.task === task && row.level === level).length, 2);
  }
  assert.deepEqual(report.syntheticProgress, { lessonAttempts: 2, practiceAttempts: 20, senseiAttempts: 4, otherChanges: 0 });
  assert.equal(report.results.length, 24);
  for (const [index, row] of cases.entries()) {
    const { id, answer, httpMs } = report.results[index];
    const { schema, prompt, promptSha256 } = describePairedCase(row);
    assert.deepEqual(schema.required, ['answer']);
    assert.equal(schema.additionalProperties, false);
    assert.equal(promptSha256, digest(prompt));
    assert.equal(id, row.id);
    assert.ok(httpMs >= 0);
    assert.ok(pairedResultIsValid(row, { answer }), id);
    const completion = { done: true, done_reason: 'stop', prompt_eval_count: 77 };
    assert.ok(pairedCompletionIsValid(row, { answer }, completion), id);
    assert.equal(pairedCompletionIsValid(row, { answer }, { ...completion, done_reason: 'length' }), false);
    assert.equal(pairedCompletionIsValid(row, { answer }, { ...completion, prompt_eval_count: 0 }), false);
    assert.equal(pairedResultIsValid(row, { answer, key: 'secret' }), false);
    assert.doesNotMatch(JSON.stringify(row.input), /"(?:answers|expected|explanation|key|feedback|adaptation|attemptContext)"\s*:/u);
    switch (row.task) {
      case 'exercise': {
        const eligible = row.input.options.filter(option => !option.completed).map(option => option.id);
        assert.equal(answer, eligible[0]);
        assert.equal(eligible.length, id.endsWith('-1') ? 2 : 1);
        assert.deepEqual(schema.properties.answer.enum, eligible);
        assert.equal(pairedResultIsValid(row, { answer: row.input.previous.id }), false);
        break;
      }
      case 'variants':
        assert.equal(answer.filter(status => status === 'correct').length, 2);
        assert.equal(answer.filter(status => status === 'review').length, 1);
        assert.equal(pairedResultIsValid(row, { answer: ['correct'] }), false);
        break;
      case 'error':
        assert.equal(prompt.includes(answer.explanation), false, id);
        assert.equal(pairedResultIsValid(row, { answer: { correction: answer.correction } }), false);
        break;
      default:
        assert.equal(prompt.includes(answer), false, id);
    }
  }

  const tampered = structuredClone(packet);
  tampered.cases[0].input.condition.prompt += ' Лишние данные.';
  assert.throws(() => checkPairedInputs(tampered), /Повреждён экспорт/u);
  tampered.sha256 = digest(JSON.stringify(tampered.cases));
  assert.throws(() => checkPairedInputs(tampered), /зафиксированной версией/u);
  assert.throws(() => checkPairedInputs({ ...packet, results: report.results }), /Неверный формат/u);
});
