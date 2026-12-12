import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const queueMarker = '<!-- f8-queue';
const taskId = /^F\d+-[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/u;

export function readF8Queue(markdown) {
  const tasks = new Map();
  for (const [index, line] of markdown.split(/\r?\n/u).entries()) {
    if (!line.includes(queueMarker)) continue;
    const marker = /<!-- f8-queue(?:: ([^<>]+))? -->[ \t]*$/u.exec(line);
    if (!marker || line.slice(0, marker.index).includes(queueMarker)) {
      throw new Error('TASKS.md, строка ' + (index + 1) + '. Некорректная или повторная метка f8-queue.');
    }

    const task = /^\s*[-*] \[([ xX])\] \*\*([^*]+)\*\*/u.exec(line);
    const id = task?.[2].match(/^[^\s.(·]+/u)?.[0];
    if (!id || !taskId.test(id)) {
      throw new Error('TASKS.md, строка ' + (index + 1) + '. Для метки f8-queue нужен чекбокс с ID задачи.');
    }
    if (tasks.has(id)) throw new Error('Неоднозначный ID ' + id + ' в TASKS.md, строка ' + (index + 1) + '.');

    const dependencies = marker[1]?.split(',').map(value => value.trim()) ?? [];
    if (!dependencies.every(value => taskId.test(value)) || new Set(dependencies).size !== dependencies.length) {
      throw new Error('Некорректные или повторные зависимости у ' + id + ' в TASKS.md.');
    }
    tasks.set(id, { id, complete: task[1] !== ' ', dependencies });
  }
  if (!tasks.size) throw new Error('В TASKS.md нет задач с меткой f8-queue.');

  const queue = [];
  for (const { id, complete, dependencies } of tasks.values()) {
    const blockers = dependencies.filter(dependency => {
      const prerequisite = tasks.get(dependency);
      if (!prerequisite) throw new Error(id + ' зависит от ' + dependency + ', но этот ID не отмечен в TASKS.md.');
      return !prerequisite.complete;
    });
    if (!complete) queue.push({ id, blockers });
  }
  return queue;
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 2) throw new Error('Использование: node scripts/f8-queue.mjs');
    const queue = readF8Queue(readFileSync(new URL('../TASKS.md', import.meta.url), 'utf8'));
    for (const { id, blockers } of queue) {
      console.log(blockers.length ? 'Заблокирована · ' + id + ' · ожидает ' + blockers.join(', ') : 'Готова · ' + id);
    }
    if (!queue.length) console.log('В отмеченной очереди F8 открытых задач нет.');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
