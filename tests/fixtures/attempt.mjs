import assert from 'node:assert/strict';

export async function bindAttempt(url, attempt) {
  const response = await fetch(url + '/api/session');
  assert.equal(response.status, 200);
  const { attemptContext, attemptRevisions } = await response.json();
  assert.ok(typeof attemptContext === 'string' && attemptContext.length > 0);
  return {
    ...attempt,
    attemptContext,
    attemptRevision: attemptRevisions[attempt.exerciseId] ?? 0,
  };
}
