import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { activateAnki } from '../lib/anki-activation.mjs';
import { openAnkiGlossary } from '../lib/anki-glossary.mjs';
import { openCardEditor } from '../lib/card-editor.mjs';
import { openCards } from '../lib/cards.mjs';
import { migrateProgress } from '../lib/schema.mjs';

const now = new Date('2026-03-01T10:00:00.000Z');
const shaA = 'a'.repeat(64);
const shaB = 'b'.repeat(64);

function activate(database, sourceSha256, entries) {
  const cards = openCards(database, {});
  activateAnki(database, cards.introduceAnki, {
    adapterVersion: 1,
    sourceSha256,
    cards: entries.map(({ cardId, term, meaning, guid = `guid-${sourceSha256[0]}-${cardId}`, reason = null }) => ({
      cardId, noteId: cardId, deckId: '1', guid, prompt: term, answer: meaning, reason,
    })),
  }, now);
}

test('поиск Anki точен в обе стороны, сохраняет пару и дедуплицирует её после нормализации', () => {
  using database = new DatabaseSync(':memory:');
  migrateProgress(database);
  const lookup = openAnkiGlossary(database);
  assert.deepEqual(lookup('КОШКА [буквальный]'), []);

  const term = 'ｶﾀｶﾅ　の\t言葉';
  const meaning = 'КОШКА [буквальный]';
  activate(database, shaB, [{ cardId: '2', term: 'カタカナ の 言葉', meaning: 'кошка [буквальный]' }]);
  activate(database, shaA, [{ cardId: '1', term, meaning }]);
  const row = database.prepare('SELECT card_id FROM anki_import_cards WHERE source_sha256 = ?').get(shaA);
  const entry = {
    term, meaning, source: { kind: 'anki', sourceSha256: shaA, sourceCardId: '1', cardId: row.card_id },
  };
  assert.deepEqual(lookup(' カタカナ   の 言葉 '), [entry]);
  assert.deepEqual(lookup('кошка　[БУКВАЛЬНЫЙ]'), [{ ...entry, matchedForm: meaning }]);
  assert.deepEqual(lookup('言葉'), []);
  assert.deepEqual(lookup('кошка'), []);
  assert.deepEqual(lookup('カタカナ の 言葉', 0), []);
  assert.deepEqual(lookup('カタカナ の 言葉', 1.5), []);
  for (const invalid of ['', ' \t ', null, '\uD800', '\u0000']) assert.deepEqual(lookup(invalid), []);
});

test('Anki-справка сохраняет исходную версию после правки и исключает пропуски и локальные карточки', () => {
  using database = new DatabaseSync(':memory:');
  migrateProgress(database);
  activate(database, shaA, [{ cardId: '1', term: '猫', meaning: 'кошка', guid: 'same-note' }]);
  activate(database, shaB, [
    { cardId: '2', term: '別名', meaning: 'чужой текст', guid: 'same-note' },
    { cardId: '3', term: '非対応', meaning: 'пропуск', reason: 'unsupported_template' },
  ]);
  const outcome = database.prepare('SELECT card_id, matched_card_id, skip_reason FROM anki_import_cards WHERE source_sha256 = ? AND source_card_id = ?')
    .get(shaB, '2');
  assert.equal(outcome.skip_reason, 'candidate_guid_match');
  assert.equal(outcome.card_id, null);
  assert.ok(outcome.matched_card_id);

  const editor = openCardEditor(database);
  const cardId = outcome.matched_card_id;
  const changed = editor.mutate('edit', {
    requestId: 'anki-local-edit', cardId, revision: 0, contentVersion: `anki-v1-${shaA}`,
    prompt: '編集', answer: 'локальная правка',
  }, now);
  assert.equal(changed.card.prompt, '編集');
  editor.mutate('create', { requestId: 'manual-word', prompt: '手動', answer: 'ручной словарь' }, now);
  const lookup = openAnkiGlossary(database);
  assert.deepEqual(lookup('猫'), [{
    term: '猫', meaning: 'кошка', source: { kind: 'anki', sourceSha256: shaA, sourceCardId: '1', cardId },
  }]);
  for (const excluded of ['別名', 'чужой текст', '非対応', 'пропуск', '編集', 'локальная правка', '手動']) {
    assert.deepEqual(lookup(excluded), []);
  }
  database.prepare('DELETE FROM flashcard_content_versions WHERE card_id = ? AND content_version = ?').run(cardId, `anki-v1-${shaA}`);
  assert.deepEqual(lookup('猫'), []);
  assert.deepEqual(lookup('編集'), []);
});

test('справка читает файл в режиме read-only, ограничивает выдачу и пропускает строки с NUL', t => {
  const workspace = mkdtempSync(join(tmpdir(), 'nihongo-anki-glossary-'));
  t.after(() => rmSync(workspace, { recursive: true, force: true, maxRetries: 3 }));
  const path = join(workspace, 'progress.sqlite');
  {
    using writer = new DatabaseSync(path);
    migrateProgress(writer);
    activate(writer, shaA, [
      { cardId: '0', term: '猫\u0000別', meaning: 'отсечённый текст' },
      ...Array.from({ length: 10 }, (_, index) => ({
        cardId: String(21 + index), term: '猫', meaning: `значение ${index}`,
      })),
    ]);
  }

  using reader = new DatabaseSync(path, { readOnly: true });
  const lookup = openAnkiGlossary(reader);
  assert.equal(reader.isTransaction, false);
  const max = lookup('猫', 100);
  assert.deepEqual(max.map(({ meaning }) => meaning), Array.from({ length: 8 }, (_, index) => `значение ${index}`));
  assert.deepEqual(lookup('猫', 2), max.slice(0, 2));
  assert.deepEqual(lookup('отсечённый текст'), []);
  assert.equal(reader.isTransaction, false);
});
