import sqlite3
import tempfile
import unittest
import zipfile
from contextlib import closing
from pathlib import Path
from content_engine.preview_apkg import preview
from content_engine.inventory import digest

class ApkgTests(unittest.TestCase):
    def test_readonly_counts_and_missing_history(self):
        with tempfile.TemporaryDirectory() as d:
            dbpath=Path(d)/'source.sqlite';archive=Path(d)/'test.apkg'
            with closing(sqlite3.connect(dbpath)) as db:
                db.executescript('''CREATE TABLE notes(id INTEGER,mid INTEGER,flds TEXT,tags TEXT);
                CREATE TABLE cards(id INTEGER,nid INTEGER,did INTEGER);
                CREATE TABLE revlog(id INTEGER,cid INTEGER);
                INSERT INTO notes VALUES(1,2,'front'||char(31)||'back','');
                INSERT INTO cards VALUES(3,1,4); INSERT INTO cards VALUES(5,99,4);''')
                db.commit()
            with zipfile.ZipFile(archive,'w') as z: z.write(dbpath,'collection.anki2')
            original=digest(archive);r=preview(archive)
            self.assertEqual(r['counts'],dict(notes=1,cards=2,revlog=0))
            self.assertEqual(r['orphan_cards'],1)
            self.assertEqual(r['note_field_counts'],[dict(fields=2,notes=1)])
            self.assertEqual(digest(archive),original)

    def test_unsafe_archive_and_unknown_schema(self):
        with tempfile.TemporaryDirectory() as d:
            path=Path(d)/'bad.apkg'
            with zipfile.ZipFile(path,'w') as z: z.writestr('../collection.anki2',b'bad')
            with self.assertRaises(ValueError): preview(path)
            with zipfile.ZipFile(path,'w') as z: z.writestr('collection.anki2',b'not sqlite')
            with self.assertRaises(ValueError): preview(path)

    def test_modern_does_not_fall_back_to_legacy(self):
        with tempfile.TemporaryDirectory() as d:
            path=Path(d)/'modern.apkg'
            with zipfile.ZipFile(path,'w') as z:
                z.writestr('collection.anki21b',b'broken zstd')
                z.writestr('collection.anki2',b'legacy')
            import subprocess
            with self.assertRaises(subprocess.CalledProcessError): preview(path)
