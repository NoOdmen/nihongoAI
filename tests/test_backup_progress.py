import json
import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path

from scripts.backup_progress import backup, restore


class BackupProgressTests(unittest.TestCase):
    def test_snapshot_restore_and_reject_corruption_without_touching_target(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            data = root / 'data'
            data.mkdir()
            for name in ('learner.sqlite', 'reviews.sqlite', 'diagnostics.sqlite', 'dialogue.sqlite', 'dictionary.sqlite', 'plan.sqlite', 'reading.sqlite', 'kana.sqlite', 'writing.sqlite'):
                with closing(sqlite3.connect(data / name)) as db:
                    db.execute('CREATE TABLE records (value TEXT)')
                    db.execute('INSERT INTO records VALUES (?)', (name,))
                    db.commit()
            backup(data, root / 'backup')
            restore(root / 'backup', root / 'restored')
            for name in ('learner.sqlite', 'reviews.sqlite', 'diagnostics.sqlite', 'dialogue.sqlite', 'dictionary.sqlite', 'plan.sqlite', 'reading.sqlite', 'kana.sqlite', 'writing.sqlite'):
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
            restore(root / 'backup', root / 'restored')
            self.assertTrue((root / 'restored' / 'learner.sqlite').exists())
            self.assertFalse((root / 'restored' / 'diagnostics.sqlite').exists())
            self.assertFalse((root / 'restored' / 'kana.sqlite').exists())
            self.assertFalse((root / 'restored' / 'dialogue.sqlite').exists())


if __name__ == '__main__':
    unittest.main()
