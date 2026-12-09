import json
import hashlib
import os
from types import SimpleNamespace
from unittest.mock import patch
import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path

from scripts.backup_progress import backup, restore, read_projection


class BackupProgressTests(unittest.TestCase):
    def test_snapshot_restore_and_reject_corruption_without_touching_target(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            data = root / 'data'
            data.mkdir()
            for name in ('learner.sqlite', 'reviews.sqlite', 'diagnostics.sqlite', 'dialogue.sqlite', 'dictionary.sqlite', 'plan.sqlite', 'reading.sqlite', 'kana.sqlite', 'writing.sqlite', 'kanji.sqlite'):
                with closing(sqlite3.connect(data / name)) as db:
                    db.execute('CREATE TABLE records (value TEXT)')
                    db.execute('INSERT INTO records VALUES (?)', (name,))
                    db.commit()
            backup(data, root / 'backup')
            restore(root / 'backup', root / 'restored')
            for name in ('learner.sqlite', 'reviews.sqlite', 'diagnostics.sqlite', 'dialogue.sqlite', 'dictionary.sqlite', 'plan.sqlite', 'reading.sqlite', 'kana.sqlite', 'writing.sqlite', 'kanji.sqlite'):
                with closing(sqlite3.connect(root / 'restored' / name)) as db:
                    self.assertEqual(db.execute('SELECT value FROM records').fetchone(), (name,))
            with self.assertRaises(FileExistsError):
                restore(root / 'backup', root / 'restored')
            (root / 'backup' / 'learner.sqlite').write_bytes(b'corrupted')
            with self.assertRaises(ValueError):
                restore(root / 'backup', root / 'new-restore')
            self.assertFalse((root / 'new-restore').exists())
            with closing(sqlite3.connect(root / 'restored' / 'learner.sqlite')) as db:
                self.assertEqual(db.execute('SELECT value FROM records').fetchone(), ('learner.sqlite',))

    def test_reject_manifest_path_injection(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / 'manifest.json').write_text(json.dumps({'version': 1, 'files': [{'name': '../outside'}]}))
            with self.assertRaises(ValueError):
                restore(root, root / 'target')
            self.assertFalse((root / 'target').exists())

    def test_existing_two_database_backup_remains_restorable(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            data = root / 'data'
            data.mkdir()
            for name in ('learner.sqlite', 'reviews.sqlite'):
                with closing(sqlite3.connect(data / name)) as db:
                    db.execute('CREATE TABLE records (value TEXT)')
                    db.commit()
            backup(data, root / 'backup')
            manifest_path = root / 'backup' / 'manifest.json'
            legacy = json.loads(manifest_path.read_text(encoding='utf-8'))
            legacy['version']=1
            for item in legacy['files']: item.pop('kind')
            manifest_path.write_text(json.dumps(legacy),encoding='utf-8')
            restore(root / 'backup', root / 'restored')
            self.assertTrue((root / 'restored' / 'learner.sqlite').exists())
            self.assertFalse((root / 'restored' / 'diagnostics.sqlite').exists())
            self.assertFalse((root / 'restored' / 'kana.sqlite').exists())
            self.assertFalse((root / 'restored' / 'dialogue.sqlite').exists())

    def test_projection_and_fsrs_backup_restore_reject_corruption(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp);data=root/'data';data.mkdir()
            with closing(sqlite3.connect(data/'reviews.sqlite')) as db:
                db.execute('CREATE TABLE review_state (card_id TEXT, due TEXT)');db.execute('INSERT INTO review_state VALUES (?,?)',('123','2026-01-01'));db.commit()
            projection={'cards':[{'id':'123','deck':'private deck','front':'front','back':'back'}]}
            raw=json.dumps(projection,ensure_ascii=False).encode();(data/'anki-cards.json').write_bytes(raw)
            before=(data/'reviews.sqlite').read_bytes();manifest=backup(data,root/'backup')
            self.assertEqual(manifest['version'],2);self.assertEqual({x['kind'] for x in manifest['files']},{'sqlite','anki_projection'})
            restore(root/'backup',root/'restored')
            self.assertEqual((root/'restored'/'anki-cards.json').read_bytes(),raw)
            with closing(sqlite3.connect(root/'restored'/'reviews.sqlite')) as db:self.assertEqual(db.execute('SELECT card_id FROM review_state').fetchone(),('123',))
            self.assertEqual((data/'reviews.sqlite').read_bytes(),before)
            (root/'backup'/'anki-cards.json').write_bytes(b'corrupt')
            with self.assertRaises(ValueError):restore(root/'backup',root/'bad')
            self.assertFalse((root/'bad').exists())
    def test_projection_rejects_bad_shapes_duplicate_ids_and_changed_source(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp);data=root/'data';data.mkdir();path=data/'anki-cards.json'
            for value in [b'not json',b'{"cards":[{"id":"1","id":"2","deck":"d","front":"f","back":"b"}]}',json.dumps({'cards':[{'id':'1','deck':'d','front':'f','back':'b'}]*2}).encode(),json.dumps({'cards':[{'id':'1','deck':'d','front':'f','back':'b','extra':'x'}]}).encode()]:
                path.write_bytes(value)
                with self.assertRaises(ValueError):backup(data,root/'out')
                self.assertFalse((root/'out').exists())
            path.write_text(json.dumps({'cards':[]}),encoding='utf-8')
            real_fstat=os.fstat;count=[0]
            def replaced(fd):
                value=real_fstat(fd);count[0]+=1
                if count[0]==2:return SimpleNamespace(st_dev=value.st_dev,st_ino=value.st_ino+1,st_size=value.st_size,st_mtime_ns=value.st_mtime_ns)
                return value
            with patch('scripts.backup_progress.os.fstat',side_effect=replaced):
                with self.assertRaises(ValueError):read_projection(path)
    def test_v1_rejects_projection_and_v2_rejects_unknown_file(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp)
            for version,name in [(1,'anki-cards.json'),(2,'../outside')]:
                (root/'manifest.json').write_text(json.dumps({'version':version,'files':[{'name':name,'kind':'anki_projection'}]}),encoding='utf-8')
                with self.assertRaises(ValueError):restore(root,root/'target')
                self.assertFalse((root/'target').exists())


if __name__ == '__main__':
    unittest.main()
