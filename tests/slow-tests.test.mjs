import assert from 'node:assert/strict';
import test from 'node:test';
import slow from '../scripts/slow-tests.mjs';

test('В отчёте остаются двадцать долгих проверок и все сбои без текста ошибки', async () => {
  const row = (ms, failed = false, file = 'tests/backup.test.mjs') => ({
    type: failed ? 'test:fail' : 'test:pass',
    data: { file, line: ms + 1, name: 'private', details: { type: 'test', duration_ms: ms, error: new Error('private') } },
  });
  const events = [
    ...Array.from({ length: 22 }, (_, i) => row(30 + i, i === 17)),
    row(1, true), row(2, true, '../private.test.mjs'), row(3, true, 'tests/../private.test.mjs'),
    { type: 'test:fail', data: { file: 'tests/voice.test.mjs', line: 'private', details: { type: 'test' } } },
  ];
  const result = JSON.parse((await slow(events).next()).value);
  assert.equal(result.length, 22);
  assert.deepEqual(result.slice(0, 20).map(item => item.ms), Array.from({ length: 20 }, (_, i) => 51 - i));
  assert.deepEqual(result.filter(item => item.failed), [
    { file: 'tests/backup.test.mjs', line: 48, ms: 47, failed: true },
    { file: 'tests/backup.test.mjs', line: 2, ms: 1, failed: true },
    { file: 'tests/voice.test.mjs', line: null, ms: null, failed: true },
  ]);
  assert.equal(JSON.stringify(result).includes('private'), false);
});
