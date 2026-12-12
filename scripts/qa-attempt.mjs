import assert from 'node:assert/strict';

export async function submitAttempt(serverUrl, body) {
  const sessionResponse = await fetch(serverUrl + '/api/session');
  assert.equal(sessionResponse.status, 200, 'GET /api/session');
  const session = await sessionResponse.json();
  const attemptContext = session.attemptContext;
  const attemptRevision = session.attemptRevisions[body.exerciseId] ?? 0;
  assert.ok(typeof attemptContext === 'string' && attemptContext.length > 0);
  assert.ok(Number.isInteger(attemptRevision) && attemptRevision >= 0);
  const response = await fetch(serverUrl + '/api/attempts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...body, attemptContext, attemptRevision }),
  });
  assert.equal(response.status, 200, 'POST /api/attempts');
  return response.json();
}
