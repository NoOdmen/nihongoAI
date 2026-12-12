export function openAnswerAssessments(database) {
  const read = database.prepare(`SELECT mode, exercise_id AS exerciseId, content_version AS version,
    entered, status, issues_json AS issuesJson FROM answer_assessments WHERE request_id = ?`);
  const insert = database.prepare(`INSERT INTO answer_assessments
    (request_id, mode, exercise_id, content_version, entered, status, issues_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  const recent = database.prepare(`SELECT mode, exercise_id AS exerciseId, content_version AS version, entered, status,
    issues_json AS issuesJson, created_at AS createdAt FROM answer_assessments
    ORDER BY created_at DESC, rowid DESC LIMIT ?`);

  function record({ requestId, mode, exerciseId, version, assessment }, now, allowNew = true) {
    const previous = read.get(requestId);
    if (!assessment) return !previous;
    const { entered, status, issues } = assessment;
    if (previous) return previous.mode === mode && previous.exerciseId === exerciseId && previous.version === version &&
      previous.entered === entered && previous.status === status;
    if (!allowNew) return true;
    insert.run(requestId, mode, exerciseId, version, entered, status, JSON.stringify(issues), now.toISOString());
    return true;
  }

  function list() {
    return recent.all(12).map(({ issuesJson, ...entry }) => ({ ...entry, issues: JSON.parse(issuesJson) }));
  }

  function get(requestId) {
    const row = read.get(requestId);
    return row ? { entered: row.entered, status: row.status, issues: JSON.parse(row.issuesJson) } : null;
  }

  return { record, list, get };
}
