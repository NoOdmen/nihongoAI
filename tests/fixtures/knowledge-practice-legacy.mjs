import { legacyPracticeSchema } from '../../lib/knowledge-store.mjs';

export function recreateLegacyPractice(database) {
  database.exec(`
    BEGIN;
    ALTER TABLE knowledge_practice_attempts RENAME TO next_attempts;
    ALTER TABLE knowledge_practice_exercises RENAME TO next_exercises;
    DROP INDEX knowledge_practice_exercises_by_source;

    ${legacyPracticeSchema}

    INSERT INTO knowledge_practice_exercises
      (id, source_id, fragment_sha256, position_json, question, options_json, expected, explanation, created_at)
    SELECT id, source_id, fragment_sha256, position_json, question, options_json, expected, explanation, created_at
    FROM next_exercises ORDER BY rowid;
    INSERT INTO knowledge_practice_attempts
      (request_id, exercise_id, version, answer, answered_at, result_json)
    SELECT request_id, exercise_id, version, answer, answered_at, result_json FROM next_attempts ORDER BY rowid;

    DROP TABLE next_attempts;
    DROP TABLE next_exercises;
    COMMIT;
  `);
}
