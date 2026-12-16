const normalize = text => text.normalize('NFKC').toLowerCase();

export function matchesCardFilter(row, filter) {
  if (!filter) return true;
  if ((filter.cardType && filter.cardType !== (row.card_type ?? 'text')) ||
      (filter.direction && filter.direction !== (row.direction ?? 'custom')) ||
      (filter.origin && filter.origin !== row.origin_kind) ||
      (filter.lessonId && filter.lessonId !== (row.linked_lesson_id ?? row.lesson_id))) return false;
  if (!filter.q && !filter.level && !filter.chapter) return true;
  const details = row.details_json === null || row.details_json === undefined ? {} : JSON.parse(row.details_json);
  if (filter.level && filter.level !== details.level) return false;
  if (filter.chapter && !normalize(details.chapter ?? '').includes(normalize(filter.chapter))) return false;
  if (!filter.q) return true;
  const fields = [row.prompt, row.answer, row.source_label ?? '', row.origin_kind, ...Object.values(details)].map(normalize);
  const terms = normalize(filter.q).trim().split(/\s+/u).filter(Boolean);
  return terms.every(term => fields.some(field => field.includes(term)));
}

function project(row) {
  return { id: row.id, name: row.name, filter: JSON.parse(row.filter_json), revision: row.revision };
}

export function openCardCollections(database) {
  const currentProfile = database.prepare('SELECT id FROM profile_metadata WHERE singleton = 1');
  const listRows = database.prepare('SELECT * FROM card_collections WHERE removed_at IS NULL ORDER BY created_at, id');
  const findRow = database.prepare('SELECT * FROM card_collections WHERE id = ?');
  const insertRow = database.prepare(`INSERT INTO card_collections
    (id, name, filter_json, created_at, updated_at, revision) VALUES (?, ?, ?, ?, ?, 1)
    ON CONFLICT(id) DO NOTHING`);
  const updateRow = database.prepare(`UPDATE card_collections
    SET name = ?, filter_json = ?, updated_at = ?, revision = revision + 1
    WHERE id = ? AND revision = ? AND removed_at IS NULL`);
  const deleteRow = database.prepare(`UPDATE card_collections
    SET removed_at = ?, name = '', filter_json = '{}'
    WHERE id = ? AND revision = ? AND removed_at IS NULL`);

  function save({ id, revision, name, filter, profileId }, now = new Date()) {
    const filterJson = JSON.stringify(filter);
    const time = now.toISOString();
    database.exec('BEGIN IMMEDIATE');
    try {
      if (profileId !== undefined && currentProfile.get().id !== profileId) return null;
      const current = findRow.get(id);
      if (current?.removed_at === null && current.name === name && current.filter_json === filterJson &&
          (current.revision === revision || current.revision === (revision ?? 0) + 1)) {
        return project(current);
      }
      const change = revision === undefined ? insertRow.run(id, name, filterJson, time, time)
        : updateRow.run(name, filterJson, time, id, revision);
      if (change.changes !== 1) return null;
      const saved = project(findRow.get(id));
      database.exec('COMMIT');
      return saved;
    } finally {
      if (database.isTransaction) database.exec('ROLLBACK');
    }
  }

  function remove(id, revision, now = new Date(), profileId) {
    database.exec('BEGIN IMMEDIATE');
    try {
      if (profileId !== undefined && currentProfile.get().id !== profileId) return false;
      if (deleteRow.run(now.toISOString(), id, revision).changes === 1) {
        database.exec('COMMIT');
        return true;
      }
      const row = findRow.get(id);
      return row !== undefined && row.removed_at !== null && row.revision === revision;
    } finally {
      if (database.isTransaction) database.exec('ROLLBACK');
    }
  }

  const list = () => listRows.all().map(project);
  function get(id) {
    const row = findRow.get(id);
    return row?.removed_at === null ? project(row) : undefined;
  }
  return { list, get, save, remove };
}
