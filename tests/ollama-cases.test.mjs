import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';

const bank = JSON.parse(readFileSync(new URL('../scripts/ollama-cases.json', import.meta.url), 'utf8'));
const categories = ['explain','variants','error','exercise','adapt','dialogue'];
const normalize = value => value.normalize('NFKC').replace(/[\p{P}\s]/gu, '').toLowerCase();

test('пилот преподавателя содержит по две разные задачи каждого вида на каждом уровне', () => {
  assert.equal(bank.length, 24);
  assert.equal(new Set(bank.map(item => item.id)).size, 24);
  assert.equal(new Set(bank.map(item => normalize(item.prompt))).size, 24);
  for (const task of categories) {
    for (const level of ['N5','N4']) {
      const group = bank.filter(item => item.level === level && item.task === task);
      assert.equal(group.length, 2);
      assert.ok(group.every(item => item.rubric.trim() && item.prompt.trim()));
    }
  }
});

test('условия оценки модели не воспроизводят целые условия банка восстановления', () => {
  const folder = new URL('../knowledge/', import.meta.url);
  const prompts = new Set();
  for (const file of readdirSync(folder).filter(name => /^recovery-.*\.json$/u.test(name))) {
    const data = JSON.parse(readFileSync(new URL(file, folder), 'utf8'));
    for (const question of data.questions ?? []) {
      if (question.prompt) prompts.add(normalize(question.prompt));
    }
  }
  assert.ok(prompts.size > 0);
  for (const item of bank) assert.ok(!prompts.has(normalize(item.prompt)), item.id);
});
