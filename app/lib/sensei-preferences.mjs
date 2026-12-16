const focuses = new Set(['lesson', 'conversation', 'assessment', 'listening', 'pronunciation', 'review']);
const scenes = new Set(['any', 'cafe', 'meeting']);
const defaults = { focus: 'lesson', scene: 'any', revision: 0, updatedAt: null };
const listeningDefaults = { showJapanese: false, showRussian: false, revision: 0, updatedAt: null };
const defaultRates = { choice: 1, dictation: 1, comprehension: 1, retell: 1 };
const listeningModes = Object.keys(defaultRates);

function updatePreferences(database, get, save, settings, revision, now, unchanged, profileId) {
  if (!Number.isSafeInteger(revision) || revision < 0 ||
      !(now instanceof Date) || !Number.isFinite(now.getTime())) return { status: 'invalid' };

  database.exec('BEGIN IMMEDIATE');
  try {
    if (profileId !== undefined && database.prepare('SELECT id FROM profile_metadata WHERE singleton = 1').get()?.id !== profileId) {
      return { status: 'profile_changed' };
    }
    const current = get();
    if (unchanged(current) && (revision === current.revision || revision + 1 === current.revision)) {
      return { status: 'saved', preferences: current };
    }
    if (revision !== current.revision) return { status: 'conflict', preferences: current };
    if (revision === Number.MAX_SAFE_INTEGER) return { status: 'invalid' };

    const preferences = { ...settings, revision: revision + 1, updatedAt: now.toISOString() };
    save(preferences);
    database.exec('COMMIT');
    return { status: 'saved', preferences };
  } finally {
    if (database.isTransaction) database.exec('ROLLBACK');
  }
}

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
    const { focus, scene, revision, profileId } = input ?? {};
    if (!focuses.has(focus) || !scenes.has(scene)) return { status: 'invalid' };
    return updatePreferences(database, get, preferences => {
      write.run(focus, scene, preferences.revision, preferences.updatedAt);
    }, { focus, scene }, revision, now, current => current.focus === focus && current.scene === scene, profileId);
  }

  return { get, update };
}

export function openSenseiListeningPreferences(database) {
  const read = database.prepare(`SELECT show_japanese AS showJapanese, show_russian AS showRussian,
    choice_rate AS choice, dictation_rate AS dictation, comprehension_rate AS comprehension, retell_rate AS retell,
    revision, updated_at AS updatedAt FROM sensei_listening_preferences WHERE singleton = 1`);
  const write = database.prepare(`INSERT INTO sensei_listening_preferences (
    singleton, show_japanese, show_russian, choice_rate, dictation_rate, comprehension_rate, retell_rate, revision, updated_at
  ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (singleton) DO UPDATE SET
    show_japanese = excluded.show_japanese, show_russian = excluded.show_russian,
    choice_rate = excluded.choice_rate, dictation_rate = excluded.dictation_rate,
    comprehension_rate = excluded.comprehension_rate, retell_rate = excluded.retell_rate,
    revision = excluded.revision, updated_at = excluded.updated_at`);

  function get() {
    const row = read.get();
    if (!row) return { ...listeningDefaults, rates: { ...defaultRates } };
    const { showJapanese, showRussian, revision, updatedAt, ...rates } = row;
    return { showJapanese: Boolean(showJapanese), showRussian: Boolean(showRussian), rates, revision, updatedAt };
  }

  function update(input, now = new Date()) {
    const { showJapanese, showRussian, rates, revision, profileId } = input ?? {};
    if (typeof showJapanese !== 'boolean' || typeof showRussian !== 'boolean' ||
        !rates || typeof rates !== 'object' || Object.keys(rates).length !== listeningModes.length ||
        !listeningModes.every(mode => Object.hasOwn(rates, mode) && [0.8, 1].includes(rates[mode]))) {
      return { status: 'invalid' };
    }
    const settings = { showJapanese, showRussian, rates: { ...rates } };
    return updatePreferences(database, get, preferences => {
      write.run(Number(showJapanese), Number(showRussian), rates.choice, rates.dictation, rates.comprehension, rates.retell,
        preferences.revision, preferences.updatedAt);
    }, settings, revision, now, current => current.showJapanese === showJapanese && current.showRussian === showRussian &&
      listeningModes.every(mode => current.rates[mode] === rates[mode]), profileId);
  }

  return { get, update };
}
