import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from content_engine.staging import run_import

class StagingTests(unittest.TestCase):
    def test_dry_run_resume_and_rollback(self):
        with tempfile.TemporaryDirectory() as d:
            path=Path(d)/'content.sqlite'
            load=lambda: ([dict(locator='a',text='日本語')],[])
            self.assertEqual(run_import(path,'source','hash','v1',load,True)['status'],'dry_run')
            self.assertFalse(path.exists())
            first=run_import(path,'source','hash','v1',load)
            def forbidden(): raise AssertionError('Повторно вызван парсер')
            self.assertEqual(run_import(path,'source','hash','v1',forbidden)['status'],'skipped')
            with self.assertRaises(ValueError):
                run_import(path,'source','new','v1',lambda: (load()[0],[dict(locator='bad',value=float('nan'))]))
            with closing(sqlite3.connect(path)) as db:
                self.assertEqual(db.execute('SELECT count(*) FROM staged').fetchone()[0],1)
                self.assertEqual(db.execute('SELECT count(*) FROM runs').fetchone()[0],1)
            second=run_import(path,'source','new','v1',load)
            self.assertEqual(first['source_id'],second['source_id'])

    def test_schema_backup_and_rejection(self):
        with tempfile.TemporaryDirectory() as d:
            path=Path(d)/'legacy.sqlite'
            with closing(sqlite3.connect(path)) as db:
                db.execute('CREATE TABLE runs(source TEXT, hash TEXT, version TEXT, count INTEGER, PRIMARY KEY(source,hash,version))')
            run_import(path,'s','h','v',lambda:([],[]))
            backups=list(Path(d).glob('*.bak'));self.assertEqual(len(backups),1)
            with closing(sqlite3.connect(backups[0])) as db:
                self.assertEqual(db.execute('SELECT count(*) FROM runs').fetchone()[0],0)
            bad=Path(d)/'bad.sqlite'
            with closing(sqlite3.connect(bad)) as db: db.execute('CREATE TABLE runs(unexpected TEXT)')
            before=bad.read_bytes()
            with self.assertRaises(ValueError): run_import(bad,'s','h','v',lambda:([],[]))
            self.assertEqual(bad.read_bytes(),before)
