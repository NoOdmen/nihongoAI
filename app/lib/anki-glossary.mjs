import { isAnkiSourceId } from './anki-activation.mjs';
import { normalizeGlossaryQuery } from './course-glossary.mjs';

const sourceDigest = /^[0-9a-f]{64}$/u;
const maxEntries = 8;

export function openAnkiGlossary(database) {
  const { encoding } = database.prepare('PRAGMA encoding').get();
  const decoder = new TextDecoder(encoding.toLowerCase(), { fatal: true, ignoreBOM: true });
  const originalPairs = database.prepare(`
    SELECT CAST(content.prompt AS BLOB) AS front, CAST(content.answer AS BLOB) AS back,
      outcome.source_sha256 AS sourceSha256, outcome.source_card_id AS sourceCardId, outcome.card_id AS cardId
    FROM anki_import_cards outcome
    JOIN anki_imports source ON source.source_sha256 = outcome.source_sha256
    JOIN flashcards card ON card.id = outcome.card_id AND card.origin_kind = 'anki'
      AND card.anki_source_sha256 = source.source_sha256
    JOIN flashcard_content_versions content ON content.card_id = outcome.card_id
      AND content.content_version = ('anki-v' || source.adapter_version || '-' || source.source_sha256)
    WHERE outcome.skip_reason IS NULL AND source.adapter_version > 0
      AND instr(outcome.source_sha256, char(0)) = 0 AND instr(outcome.source_card_id, char(0)) = 0
      AND instr(outcome.card_id, char(0)) = 0
    ORDER BY outcome.source_sha256, outcome.source_card_id
  `);

  return function lookup(query, limit = maxEntries) {
    const key = normalizeGlossaryQuery(query);
    if (!key || key.includes('\u0000') || !Number.isSafeInteger(limit) || limit < 1) return [];
    const count = Math.min(maxEntries, limit);
    const seen = new Set();
    const entries = [];
    for (const { front, back, sourceSha256, sourceCardId, cardId } of originalPairs.iterate()) {
      let term;
      let meaning;
      try {
        term = decoder.decode(front);
        meaning = decoder.decode(back);
      } catch (error) {
        if (error instanceof TypeError) continue;
        throw error;
      }
      if (term.includes('\u0000') || meaning.includes('\u0000')) continue;
      const frontKey = normalizeGlossaryQuery(term);
      const backKey = normalizeGlossaryQuery(meaning);
      if (!frontKey || !backKey || (frontKey !== key && backKey !== key)) continue;
      if (sourceSha256.length !== 64 || !sourceDigest.test(sourceSha256) || !isAnkiSourceId(sourceCardId)) continue;
      const pair = JSON.stringify([frontKey, backKey]);
      if (seen.has(pair)) continue;
      seen.add(pair);
      entries.push({
        term, meaning,
        ...(frontKey === key ? {} : { matchedForm: meaning }),
        source: { kind: 'anki', sourceSha256, sourceCardId, cardId },
      });
      if (entries.length === count) break;
    }
    return entries;
  };
}
