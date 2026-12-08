import unittest
from content_engine.import_html import parse

class EncodingTests(unittest.TestCase):
    def test_explicit_shift_jis_and_strict_default(self):
        raw='<li>人 - person</li>'.encode('shift_jis')
        with self.assertRaises(UnicodeDecodeError): parse(raw)
        rows=parse(raw,'shift_jis')
        self.assertEqual(rows[0]['text'],'人 - person')
        self.assertEqual(rows[0]['encoding'],'shift_jis')
        with self.assertRaises(UnicodeDecodeError): parse(b'\x81','shift_jis')
