import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from content_engine.batch import run
from content_engine.staging import run_import


class BatchCatalogTests(unittest.TestCase):
    def test_only_successful_apply_replaces_catalog(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            db = root / 'content.sqlite'
            catalog = root / 'catalog.json'
            report = root / 'batch.json'

            def fixture(digest, *, fail=False):
                def jobs(_root, db_path, dry):
                    yield 'source', lambda: [run_import(
                        db_path, 'source', digest, 'v1',
                        lambda: ([{'locator': digest}], []), dry,
                    )]
                    if fail:
                        def invalid():
                            raise ValueError('invalid fixture')
                        yield 'broken', invalid
                return jobs

            with patch('content_engine.batch.jobs', fixture('old')):
                run(root, db, report, False, catalog_path=catalog)
            previous = catalog.read_bytes()

            with patch('content_engine.batch.jobs', fixture('new')):
                run(root, db, report, catalog_path=catalog)
            self.assertEqual(catalog.read_bytes(), previous)

            with patch('content_engine.batch.jobs', fixture('new', fail=True)):
                failed = run(root, db, report, False, catalog_path=catalog)
            self.assertEqual(len(failed['failures']), 1)
            self.assertEqual(catalog.read_bytes(), previous)

            with patch('content_engine.batch.jobs', fixture('new')):
                run(root, db, report, False, catalog_path=catalog)
            published = json.loads(catalog.read_bytes())
            self.assertEqual(published['records'], 1)
            self.assertEqual(published['sources'][0]['hash'], 'new')
