import { join, resolve } from 'node:path';
import { loadLearningContent } from '../lib/learning-content.mjs';

try {
  const [directory, ...extra] = process.argv.slice(2);
  if (extra.length) throw new Error('Укажите не более одного каталога учебного контента.');
  const {
    sourceRegistry, coverage, recoveryBank, recoveryEditions, recoveryPractice, recoveryTransfers, lessonRoutes,
  } = loadLearningContent(resolve(directory ?? join(import.meta.dirname, '..')));
  console.log('Учебный контент проверен.');
  console.log('Источников: ' + sourceRegistry.sources.length + '. Уровней покрытия: ' + coverage.levels.length + '.');
  console.log('Редакций восстановления: ' + recoveryEditions.size + ' (текущая ' + recoveryBank.version +
    '). Блоков практики: ' + recoveryPractice.blocks.size + '.');
  console.log('Пошаговых маршрутов: ' + lessonRoutes.size +
    '. Отложенных проверок восстановления: ' + recoveryTransfers.byTopic.size + '.');
} catch (error) {
  console.error('Ошибка проверки учебного контента. ' + error.message);
  process.exitCode = 1;
}
