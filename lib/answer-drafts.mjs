export function openAnswerDrafts(database) {
  const read = database.prepare(`SELECT content_version AS version, revision, generation, answer AS text,
    previous_answer AS previousText, writer FROM answer_drafts WHERE mode = ? AND exercise_id = ?`);
  const write = database.prepare(`INSERT INTO answer_drafts
    (mode, exercise_id, content_version, revision, generation, answer, previous_answer, writer) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(mode, exercise_id) DO UPDATE SET content_version = excluded.content_version,
      revision = excluded.revision, generation = excluded.generation,
      answer = excluded.answer, previous_answer = excluded.previous_answer, writer = excluded.writer`);

  function project(current, version) {
    if (!current) return { revision: 0, generation: 0, text: null, previousText: null };
    const sameVersion = current.version === version;
    return { revision: current.revision, generation: current.generation, text: sameVersion ? current.text : null,
      previousText: (!sameVersion && current.text) || current.previousText };
  }

  function get({ mode, exerciseId, version }) {
    return project(read.get(mode, exerciseId), version);
  }

  function save({ mode, exerciseId, version, revision, text, writer }, available) {
    database.exec('BEGIN IMMEDIATE');
    try {
      const current = read.get(mode, exerciseId);
      if (!available()) return { conflict: true, draft: project(current, version) };
      if (current?.version === version && current.text === text) return { draft: project(current, version) };
      if ((current?.revision ?? 0) !== revision) return { conflict: true, draft: project(current, version) };
      if (!current && text === null) return { draft: project(current, version) };
      const previousText = (current?.version !== version && current?.text) || current?.previousText || null;
      write.run(mode, exerciseId, version, revision + 1, current?.generation ?? 0, text, previousText, writer);
      const draft = get({ mode, exerciseId, version });
      database.exec('COMMIT');
      return { draft };
    } finally {
      if (database.isTransaction) database.exec('ROLLBACK');
    }
  }

  // This runs in the same transaction as the first successful delivery of an answer.
  function consume({ mode, exerciseId, version, answer, draft }) {
    const current = read.get(mode, exerciseId);
    const handled = current?.version === version && (current.text === answer ||
      (draft && (current.revision === draft.revision || current.writer === draft.writer)));
    const previousText = (!handled && current?.text) || current?.previousText || null;
    write.run(mode, exerciseId, version, (current?.revision ?? 0) + 1, (current?.generation ?? 0) + 1, null, previousText, null);
  }

  return { get, save, consume };
}
