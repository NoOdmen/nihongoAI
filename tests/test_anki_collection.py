import json
import sqlite3
import sys
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

import anki_collection
from anki_archive import ApkgError
from anki_collection import inspect_collection


FRONT_NAME = "表"
BACK_NAME = "裏"
QUESTION = "{{表}}"
ANSWER = "{{FrontSide}}\n\n<hr id=answer>\n\n{{裏}}"
LARGE_ID = 2**53 + 1
BASE_SCHEMA = """
CREATE TABLE col (id INTEGER PRIMARY KEY, ver INTEGER NOT NULL, models TEXT, decks TEXT);
CREATE TABLE notes (
    id INTEGER PRIMARY KEY, guid TEXT NOT NULL, mid INTEGER NOT NULL,
    tags TEXT NOT NULL, flds TEXT NOT NULL
);
CREATE TABLE cards (
    id INTEGER PRIMARY KEY, nid INTEGER NOT NULL, did INTEGER NOT NULL, ord INTEGER NOT NULL
);
CREATE TABLE revlog (
    id INTEGER PRIMARY KEY, cid INTEGER NOT NULL, usn INTEGER NOT NULL, ease INTEGER NOT NULL,
    ivl INTEGER NOT NULL, lastIvl INTEGER NOT NULL, factor INTEGER NOT NULL,
    time INTEGER NOT NULL, type INTEGER NOT NULL
);
CREATE INDEX ix_revlog_cid ON revlog (cid);
"""
MODERN_SCHEMA = """
CREATE TABLE decks (id INTEGER PRIMARY KEY, name TEXT NOT NULL COLLATE unicase);
CREATE TABLE notetypes (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL COLLATE unicase, config BLOB NOT NULL
);
CREATE TABLE fields (
    ntid INTEGER NOT NULL, ord INTEGER NOT NULL, name TEXT NOT NULL COLLATE unicase,
    config BLOB NOT NULL, PRIMARY KEY (ntid, ord)
) WITHOUT ROWID;
CREATE TABLE templates (
    ntid INTEGER NOT NULL, ord INTEGER NOT NULL, name TEXT NOT NULL COLLATE unicase,
    config BLOB NOT NULL, PRIMARY KEY (ntid, ord)
) WITHOUT ROWID;
CREATE UNIQUE INDEX idx_decks_name ON decks (name);
CREATE UNIQUE INDEX idx_notetypes_name ON notetypes (name);
CREATE UNIQUE INDEX idx_fields_name_ntid ON fields (name, ntid);
CREATE UNIQUE INDEX idx_templates_name_ntid ON templates (name, ntid);
"""


def template_config(question, answer):
    question, answer = question.encode(), answer.encode()
    return bytes((10, len(question))) + question + bytes((18, len(answer))) + answer


def create_collection(path, version, *, populate=True):
    with closing(sqlite3.connect(path)) as db, db:
        db.executescript(BASE_SCHEMA)
        db.execute("INSERT INTO col VALUES (1, ?, '{}', '{}')", (version,))
        if version == 18:
            db.create_collation("unicase", lambda a, b: (a.casefold() > b.casefold())
                                - (a.casefold() < b.casefold()))
            db.executescript(MODERN_SCHEMA)
        if not populate:
            return

        deck_names = {10: "synthetic deck one", 11: "synthetic deck two"}
        formats = {2: [(QUESTION, ANSWER)], 3: [
            (" " + QUESTION, ANSWER), ("{{type:裏}}", ANSWER)
        ]}
        if version == 11:
            models = {
                str(ident): {"id": ident, "type": 0, "name": f"synthetic type {ident}",
                             "flds": [{"name": FRONT_NAME, "ord": 0}, {"name": BACK_NAME, "ord": 1}],
                             "tmpls": [
                                 {"name": f"synthetic template {ordinal}", "ord": ordinal,
                                  "qfmt": question, "afmt": answer}
                                 for ordinal, (question, answer) in enumerate(templates)
                             ]}
                for ident, templates in formats.items()
            }
            models["2"]["css"] = ".card {color: navy}"
            models["2"]["flds"][0]["syntheticAddition"] = True
            decks = {str(ident): {"id": str(ident), "name": name}
                     for ident, name in deck_names.items()}
            db.execute("UPDATE col SET models = ?, decks = ?", (json.dumps(models), json.dumps(decks)))
        else:
            db.executemany("INSERT INTO decks VALUES (?, ?)", deck_names.items())
            for ident, templates in formats.items():
                note_config = b"\x1a\x03css" if ident == 2 else b""
                db.execute("INSERT INTO notetypes VALUES (?, ?, ?)",
                           (ident, f"synthetic type {ident}", note_config))
                db.executemany("INSERT INTO fields VALUES (?, ?, ?, ?)", [
                    (ident, 0, FRONT_NAME, b"\xfa\x0f\x02{}" if ident == 2 else b""),
                    (ident, 1, BACK_NAME, b""),
                ])
                for ordinal, (question, answer) in enumerate(templates):
                    db.execute("INSERT INTO templates VALUES (?, ?, ?, ?)",
                               (ident, ordinal, f"synthetic template {ordinal}",
                                template_config(question, answer)))

        db.executemany("INSERT INTO notes VALUES (?, ?, ?, ?, ?)", [
            (100, "synthetic duplicate", 2, " vocab\u3000kana  vocab ", "かな\x1f仮名"),
            (LARGE_ID, "synthetic duplicate", 2, " kana ", "質問\x1f答え"),
            (102, "synthetic mismatch", 2, "", "one field"),
            (103, "synthetic custom", 3, "", "X\x1fY"),
            (104, "synthetic audio", 2, "", "with [sound:sample.ogg]\x1fanswer"),
            (105, "synthetic empty", 2, "", "X\x1f"),
            (106, "synthetic orphan", 4, "", "[sound:sample.ogg] [sound:broken\x1fY"),
        ])
        db.executemany("INSERT INTO cards VALUES (?, ?, ?, ?)", [
            (200, 100, 10, 0),
            (LARGE_ID + 2, LARGE_ID, 11, 0),
            (202, 102, 10, 0),
            (203, 103, 10, 0),
            (204, 103, 10, 1),
            (205, 104, 10, 0),
            (206, 105, 10, 0),
            (207, 106, 10, 0),
            (208, 100, 10, 3),
            (209, 100, 12, 0),
            (210, 999, 13, 0),
        ])
        db.executemany("INSERT INTO revlog VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", [
            (300, 200, -1, 1, -60, 0, 0, 123, 0),
            (301, 200, -1, 3, 1, -60, 2500, 234, 1),
            (302, LARGE_ID + 2, -1, 4, 4, 1, 2500, 345, 1),
            (303, 998, -1, 3, 1, -60, 2500, 456, 1),
        ])


class CollectionTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.directory = Path(temporary.name)

    def test_versions_preserve_counts_and_scope(self):
        for package_version, schema_version in ((1, 11), (2, 11), (3, 18)):
            with self.subTest(package_version=package_version):
                path = self.directory / f"synthetic {package_version}.sqlite"
                create_collection(path, schema_version)
                original = path.read_bytes()
                before = set(self.directory.iterdir())
                report, sounds = inspect_collection(path, package_version)

                self.assertEqual(inspect_collection(path, package_version), (report, sounds))
                self.assertEqual(path.read_bytes(), original)
                self.assertEqual(set(self.directory.iterdir()), before)
                self.assertEqual(report["schemaVersion"], schema_version)
                self.assertEqual(report["counts"], {
                    "notes": 7, "cards": 11, "reviews": 4, "decks": 2, "noteTypes": 2,
                    "fields": 4, "templates": 3, "taggedNotes": 2, "tagLinks": 3,
                    "uniqueTags": 2, "duplicateGuids": 1,
                })
                self.assertEqual(report["relations"], {
                    "cardsWithoutNotes": 1, "cardsWithoutDecks": 2, "notesWithoutTypes": 1,
                    "cardsWithoutTemplates": 1, "fieldCountMismatches": 1, "reviewsWithoutCards": 1,
                    "cardsWithHistory": 2, "fieldsWithoutTypes": 0, "templatesWithoutTypes": 0,
                })
                self.assertEqual(report["projection"], {
                    "eligibleCards": 2, "skippedCards": 9,
                    "reasons": {
                        "card_without_deck": 1, "card_without_note": 1, "card_without_template": 1,
                        "empty_projection_field": 1, "field_count_mismatch": 1, "note_without_type": 1,
                        "unsupported_field_content": 1, "unsupported_template": 2,
                    },
                })
                self.assertEqual(report["history"], {"presence": "present", "events": 4, "orphanEvents": 1})
                self.assertEqual(report["metadata"]["noteTypesWithStyle"], 1)
                self.assertEqual(report["metadata"]["fieldsWithExtraConfig"], 1)
                self.assertEqual(sounds, {"sample.ogg"})
                encoded = json.dumps(report, ensure_ascii=False)
                for hidden in ("synthetic", "かな", str(LARGE_ID), QUESTION, "sample.ogg"):
                    self.assertNotIn(hidden, encoded)

    def test_cloze_uses_first_template_and_orphan_definitions_are_counted(self):
        path = self.directory / "cloze.sqlite"
        create_collection(path, 18, populate=False)
        with closing(sqlite3.connect(path)) as db, db:
            db.create_collation("unicase", lambda a, b: (a > b) - (a < b))
            db.execute("INSERT INTO decks VALUES (1, 'synthetic deck')")
            db.execute("INSERT INTO notetypes VALUES (2, 'synthetic type', X'0801')")
            db.execute("INSERT INTO fields VALUES (2, 0, 'synthetic field', X'')")
            db.execute("INSERT INTO fields VALUES (8, 0, 'orphan field', X'')")
            db.execute("INSERT INTO templates VALUES (8, 0, 'orphan template', X'')")
            db.execute("INSERT INTO templates VALUES (2, 0, 'synthetic template', X'')")
            db.execute("INSERT INTO notes VALUES (3, 'synthetic guid', 2, '', '{{c5::phrase}}')")
            db.execute("INSERT INTO cards VALUES (4, 3, 1, 4)")

        report, _ = inspect_collection(path, 3)
        self.assertEqual(report["relations"]["cardsWithoutTemplates"], 0)
        self.assertEqual(report["relations"]["fieldsWithoutTypes"], 1)
        self.assertEqual(report["relations"]["templatesWithoutTypes"], 1)
        self.assertEqual(report["counts"]["fields"], 2)
        self.assertEqual(report["counts"]["templates"], 2)
        self.assertEqual(report["projection"]["reasons"], {"unsupported_cloze": 1})
        self.assertEqual(report["history"], {"presence": "empty", "events": 0, "orphanEvents": 0})

    def test_rejects_an_incompatible_version_or_replaced_table(self):
        path = self.directory / "schema.sqlite"
        create_collection(path, 11, populate=False)
        with self.assertRaisesRegex(ApkgError, "unsupported_collection_schema"):
            inspect_collection(path, 3)
        with closing(sqlite3.connect(path)) as db, db:
            db.executescript("""
                ALTER TABLE notes RENAME TO original_notes;
                CREATE VIEW notes AS SELECT * FROM original_notes;
            """)
        with self.assertRaisesRegex(ApkgError, "invalid_collection_schema"):
            inspect_collection(path, 2)

    def test_rejects_dynamic_value_type_and_duplicate_metadata_key(self):
        path = self.directory / "bad-data.sqlite"
        create_collection(path, 11, populate=False)
        with closing(sqlite3.connect(path)) as db, db:
            db.execute("INSERT INTO notes VALUES (1, 'synthetic guid', 'corrupt', '', 'test')")
        with self.assertRaisesRegex(ApkgError, "invalid_collection_data"):
            inspect_collection(path, 1)
        with closing(sqlite3.connect(path)) as db, db:
            db.execute("DELETE FROM notes")
            db.execute("UPDATE col SET models = ?", ('{"2": {}, "2": {}}',))
        with self.assertRaisesRegex(ApkgError, "invalid_collection_data"):
            inspect_collection(path, 1)

    def test_rejects_invalid_protobuf_and_sqlite(self):
        path = self.directory / "bad-proto.sqlite"
        create_collection(path, 18, populate=False)
        with closing(sqlite3.connect(path)) as db, db:
            db.create_collation("unicase", lambda a, b: (a > b) - (a < b))
            db.execute("INSERT INTO notetypes VALUES (1, 'synthetic type', X'08')")
        with self.assertRaisesRegex(ApkgError, "invalid_collection_data"):
            inspect_collection(path, 3)
        path.write_bytes(b"SQLite format 3\x00")
        with self.assertRaisesRegex(ApkgError, "invalid_collection"):
            inspect_collection(path, 3)

    def test_limits_bound_work_and_read_bytes(self):
        path = self.directory / "limits.sqlite"
        create_collection(path, 11, populate=False)
        with patch.object(anki_collection, "COLLECTION_DATA_BYTES", 4):
            self.assertEqual(inspect_collection(path, 1)[0]["counts"]["notes"], 0)
        for name, value in (("COLLECTION_DATA_BYTES", 3), ("SQLITE_SECONDS", 0)):
            with patch.object(anki_collection, name, value):
                with self.assertRaisesRegex(ApkgError, "collection_limit"):
                    inspect_collection(path, 1)
        with patch.object(anki_collection, "SQLITE_STEPS", 1), patch.object(
                anki_collection, "PROGRESS_INTERVAL", 1):
            with self.assertRaisesRegex(ApkgError, "collection_limit"):
                inspect_collection(path, 1)


if __name__ == "__main__":
    unittest.main()
