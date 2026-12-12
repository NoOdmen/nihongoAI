import assert from 'node:assert/strict';

export function practiceBinding({ attemptContext, attemptRevision }) {
  assert.ok(typeof attemptContext === 'string' && attemptContext.length > 0);
  assert.ok(Number.isSafeInteger(attemptRevision) && attemptRevision >= 0);
  return { attemptContext, attemptRevision };
}
