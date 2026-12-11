const focuses = new Set(['lesson', 'conversation', 'assessment', 'listening', 'pronunciation', 'review']);
const scenes = new Set(['any', 'cafe', 'meeting']);
const defaults = { focus: 'lesson', scene: 'any', revision: 0, updatedAt: null };

export function openSenseiPreferences(database) {
  const read = database.prepare(`SELECT focus, scene, revision, updated_at AS updatedAt
    FROM sensei_preferences WHERE singleton = 1`);
  const write = database.prepare(`INSERT INTO sensei_preferences (singleton, focus, scene, revision, updated_at)
    VALUES (1, ?, ?, ?, ?) ON CONFLICT (singleton) DO UPDATE SET
      focus = excluded.focus, scene = excluded.scene, revision = excluded.revision, updated_at = excluded.updated_at`);

  function get() {
    return { ...(read.get() ?? defaults) };
  }

  function update(input, now = new Date()) {
    const { focus, scene, revision } = input ?? {};
    if (!focuses.has(focus) || !scenes.has(scene) || !Number.isSafeInteger(revision) || revision < 0 ||
        !(now instanceof Date) || !Number.isFinite(now.getTime())) return { status: 'invalid' };

    database.exec('BEGIN IMMEDIATE');
    try {
      const current = get();
      const same = current.focus === focus && current.scene === scene;
      if (same && (revision === current.revision || revision + 1 === current.revision)) {
        return { status: 'saved', preferences: current };
      }
      if (revision !== current.revision) return { status: 'conflict', preferences: current };
      if (revision === Number.MAX_SAFE_INTEGER) return { status: 'invalid' };

      const preferences = { focus, scene, revision: revision + 1, updatedAt: now.toISOString() };
      write.run(focus, scene, preferences.revision, preferences.updatedAt);
      database.exec('COMMIT');
      return { status: 'saved', preferences };
    } finally {
      if (database.isTransaction) database.exec('ROLLBACK');
    }
  }

  return { get, update };
}
