import assert from 'node:assert/strict';

export async function planChange(server, minutes) {
  const response = await fetch(server.url + '/api/study-plan');
  assert.equal(response.status, 200);
  const { minutes: previousMinutes, attemptContext } = await response.json();
  assert.ok(attemptContext);
  return { minutes, previousMinutes, attemptContext };
}

export async function entryGuard(server) {
  const response = await fetch(server.url + '/api/session');
  assert.equal(response.status, 200);
  const { attemptContext, learningEntry: previousEntry } = await response.json();
  return { attemptContext, previousEntry };
}
