import hashlib
import json
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

from content_engine.hanabira_metadata import PREFIX, read_metadata, coverage_report


class HanabiraMetadataTests(unittest.TestCase):
    def test_hash_gate_pagination_and_quality(self):
        item = {'title':'例', 'short_explanation':'example', 'long_explanation':'example',
                'formation':'pattern', 'examples':[{'jp':'例です。','en':'Example.'}]}
        raw = json.dumps([item,item],ensure_ascii=False).encode()
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp)/'fixture.zip'
            with zipfile.ZipFile(path,'w') as archive:
                archive.writestr(PREFIX+'grammar_ja_N5_full_alphabetical_0001.json',raw)
            with patch.dict('content_engine.hanabira_metadata.HASHES', {'N5':hashlib.sha256(raw).hexdigest()}):
                result = read_metadata(path,'N5',offset=1,limit=1)
                self.assertEqual(result['total'],2)
                self.assertEqual(result['entries'][0]['locator'],'$[1]')
                self.assertEqual(result['entries'][0]['translation_language'],'en')
                self.assertEqual(result['quality'],'review_needed')
                self.assertEqual(result['coverage'],'source_label_only')
                self.assertEqual(result['license'],'CC BY 4.0')
                self.assertNotIn('long_explanation',result['entries'][0])
            with self.assertRaises(ValueError):
                read_metadata(path,'N5')
            with self.assertRaises(ValueError):
                read_metadata(path,'N5',limit=101)

    def test_aggregate_distinguishes_valid_changed_missing_and_license(self):
        item = {'title':'例','short_explanation':'e','long_explanation':'e','formation':'p','examples':[{'jp':'例','en':'example'}]}
        raw=json.dumps([item,{'title':''}],ensure_ascii=False).encode()
        with tempfile.TemporaryDirectory() as temp:
            path=Path(temp)/'fixture.zip'
            with zipfile.ZipFile(path,'w') as archive:
                archive.writestr('hanabira.org-japanese-content-main/LICENSE',b'license')
                archive.writestr('hanabira.org-japanese-content-main/README.md',b'readme')
                archive.writestr(PREFIX+'grammar_ja_N5_full_alphabetical_0001.json',raw)
                archive.writestr(PREFIX+'grammar_ja_N4_full_alphabetical_0001.json',b'changed')
            with patch('content_engine.hanabira_metadata.LICENSE_HASH',hashlib.sha256(b'license').hexdigest()), patch('content_engine.hanabira_metadata.README_HASH',hashlib.sha256(b'readme').hexdigest()), patch.dict('content_engine.hanabira_metadata.HASHES',{'N5':hashlib.sha256(raw).hexdigest()}):
                result=coverage_report(path)
            self.assertEqual(result['license_status'],'matched')
            n5,n4,n3=result['levels'][:3]
            self.assertEqual((n5['valid'],n5['quarantined'],n5['total']),(1,1,2))
            self.assertEqual(n4['status'],'changed_or_invalid')
            self.assertEqual(n3['status'],'missing')
            self.assertEqual(coverage_report(path)['license_status'],'changed')
            self.assertEqual(coverage_report(Path(temp)/'absent.zip')['license_status'],'unavailable')


if __name__ == '__main__':
    unittest.main()
