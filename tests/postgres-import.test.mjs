import assert from 'node:assert/strict';
import test from 'node:test';
import { loadCourse } from '../lib/course.mjs';
import { openProgress } from '../lib/progress.mjs';
import { normalizedHistory } from '../lib/postgres-progress.mjs';

function emptyExport() {
  const db = openProgress(':memory:', loadCourse('public/course.json'));
  try { return JSON.parse(JSON.stringify(db.exportHistory())); }
  finally { db.close(); }
}

test('Перенос принимает пустое расписание SQLite только с исходными настройками FSRS', () => {
  const { memory, ...base } = emptyExport();
  assert.deepEqual(normalizedHistory({ ...base, memory }), base);
  memory.configs[0].definition.options.desiredRetention = 0.8;
  assert.throws(() => normalizedHistory({ ...base, memory }), /FSRS/u);
});

test('До переноса перечислены все потери вместе, значения ответов в ошибку не попадают', () => {
  const data = emptyExport();
  data.preferences.learningEntry = { path: 'beginner' };
  data.foundations = { attempts: [{}] };
  data.transfers = { attempts: [{}] };
  data.recoveryTransfers = {};
  data.preferences.futureSetting = true;
  data.memory.cards.push({});
  data.memory.editor = {};
  data.memory.undos = [{}];
  data.profile.extra = 'private';
  data.attempts.push({ futureAnswer: 'private' });
  data.futureModule = {};
  assert.throws(() => normalizedHistory(data), error => {
    for (const field of ['маршрута', 'каны', 'отложенные проверки восстановления', 'preferences.futureSetting',
      'memory.cards', 'memory.editor', 'memory.undos', 'profile.extra', 'attempts.futureAnswer', 'export.futureModule']) {
      assert.ok(error.message.includes(field), field);
    }
    assert.ok(!error.message.includes('private'));
    return true;
  });
});
