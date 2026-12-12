import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { readF8Queue } from '../scripts/f8-queue.mjs';

test('очередь сохраняет порядок плана и учитывает только отмеченные задачи и их чекбоксы', () => {
  const plan = [
    '- [ ] **F8-UI-01. Карта.** <!-- f8-queue: F5-02e, F5-03 -->',
    '- [X] **F5-02e. Уроки.** <!-- f8-queue -->',
    '- [ ] **F9-01. Вне очереди.**',
    '- [ ] **F5-03. Маршрут.** <!-- f8-queue -->',
    '- [ ] **F6-10a. Измерения.** <!-- f8-queue -->',
  ].join('\r\n');
  assert.deepEqual(readF8Queue(plan), [
    { id: 'F8-UI-01', blockers: ['F5-03'] },
    { id: 'F5-03', blockers: [] },
    { id: 'F6-10a', blockers: [] },
  ]);
  assert.deepEqual(readF8Queue(plan.replace('- [ ] **F5-03.', '- [x] **F5-03.')), [
    { id: 'F8-UI-01', blockers: [] },
    { id: 'F6-10a', blockers: [] },
  ]);
});

test('пропуск метки зависимости, повтор ID и некорректный чекбокс дают понятную ошибку', () => {
  assert.throws(() => readF8Queue([
    '- [ ] **F8-UI-01. Карта.** <!-- f8-queue: F5-02e -->',
    '- [x] **F5-02e. Уроки без метки.**',
  ].join('\n')), /F8-UI-01 зависит от F5-02e/u);
  assert.throws(() => readF8Queue([
    '- [x] **F5-02e. Уроки.** <!-- f8-queue -->',
    '- [ ] **F5-02e. Другое место.** <!-- f8-queue -->',
  ].join('\n')), /Неоднозначный ID F5-02e/u);
  assert.throws(() => readF8Queue('- [?] **F5-02e. Уроки.** <!-- f8-queue -->'), /нужен чекбокс с ID/u);
  assert.throws(() => readF8Queue('- [ ] **Без ID.** <!-- f8-queue -->'), /нужен чекбокс с ID/u);
  assert.throws(() => readF8Queue('- [ ] **F5-02e. Уроки.** <!-- f8-queue: F5-03, -->'),
    /Некорректные или повторные зависимости/u);
});

test('действующий план блокирует игровую карту до приёмки полного курса и единого маршрута', () => {
  const plan = readFileSync(new URL('../TASKS.md', import.meta.url), 'utf8');
  const open = plan.replace(/^([-*] )\[[xX]\]/gmu, '$1[ ]');
  assert.deepEqual(readF8Queue(open).find(task => task.id === 'F8-UI-01'), {
    id: 'F8-UI-01', blockers: ['F5-02e', 'F5-03'],
  });
});
