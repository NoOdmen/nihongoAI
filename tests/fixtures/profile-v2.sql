CREATE TABLE attempts (
  sequence INTEGER PRIMARY KEY,
  request_id TEXT NOT NULL UNIQUE,
  exercise_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('lesson', 'diagnostic', 'review')),
  correct INTEGER NOT NULL CHECK (correct IN (0, 1)),
  created_at TEXT NOT NULL,
  content_version TEXT NOT NULL DEFAULT 'starter-v1',
  scope_id TEXT
) STRICT;
CREATE INDEX attempts_by_exercise ON attempts (exercise_id, sequence);
CREATE TABLE profile_metadata (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  id TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
) STRICT;
INSERT INTO profile_metadata VALUES (1, '0123456789abcdef0123456789abcdef', '2026-01-01T00:00:00.000Z');
PRAGMA user_version = 2;
