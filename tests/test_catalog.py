import tempfile
import unittest
from pathlib import Path
from content_engine.staging import run_import
from content_engine.catalog import build

class CatalogTests(unittest.TestCase):
    def test_selects_report_version_and_rejects_stale_counts(self):
        with tempfile.TemporaryDirectory() as d:
            db=Path(d)/'db.sqlite'
            run_import(db,'s','old','v1',lambda:([dict(locator='a')],[]))
            current=run_import(db,'s','new','v2',lambda:([dict(locator='b',translation_language='en')],[]))
            report=dict(dry_run=False,failures=[],summary=dict(sources=1),results=[current],at='test')
            catalog=build(db,report)
            self.assertEqual(catalog['records'],1)
            self.assertEqual(catalog['sources'][0]['translation_languages'],{'en':1})
            self.assertEqual(catalog['sources'][0]['version'],'v2')
            report['dry_run']=True
            with self.assertRaises(ValueError): build(db,report)
            report['dry_run']=False;current['records']=2
            with self.assertRaises(ValueError): build(db,report)
