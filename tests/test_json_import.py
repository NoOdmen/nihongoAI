import json
import sqlite3
import tempfile
import unittest
import zipfile
from contextlib import closing
from pathlib import Path
from content_engine.import_json import MEMBER, import_archive, parse

class JsonTests(unittest.TestCase):
    def test_strict_schema(self):
        for raw in (b'{"a":1,"a":2}', b'[NaN]', b'{}', b'broken'):
            with self.assertRaises(ValueError): parse(raw)

    def test_dry_run_quarantine_repeat_and_version(self):
        with tempfile.TemporaryDirectory() as folder:
            path=Path(folder)/'sample.zip';db=Path(folder)/'content.sqlite'
            row=dict(title='日本語',short_explanation='English',long_explanation='English explanation',
                     formation='Noun',examples=[dict(jp='日本語です。',en='It is Japanese.')])
            def write(rows):
                with zipfile.ZipFile(path,'w') as z: z.writestr(MEMBER,json.dumps(rows))
            write([row,{'title':'invalid'}])
            self.assertEqual(import_archive(path,db,True)['quarantined'],1)
            self.assertFalse(db.exists())
            self.assertEqual(import_archive(path,db)['accepted'],1)
            self.assertEqual(import_archive(path,db)['status'],'skipped')
            write([row])
            self.assertEqual(import_archive(path,db)['accepted'],1)
            with closing(sqlite3.connect(db)) as c:
                self.assertEqual(c.execute('SELECT count(*) FROM staged').fetchone()[0],2)
                self.assertEqual(c.execute('SELECT count(*) FROM import_issues').fetchone()[0],1)
                payload=json.loads(c.execute('SELECT payload FROM staged LIMIT 1').fetchone()[0])
                self.assertEqual(payload['translation_language'],'en')
