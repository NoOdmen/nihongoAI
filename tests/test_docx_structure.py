import tempfile
import unittest
import zipfile
from pathlib import Path
from content_engine.import_docx import parse

class DocxStructureTests(unittest.TestCase):
    def test_nested_textbox_is_not_duplicated(self):
        xml='<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>outer</w:t><w:drawing><w:txbxContent><w:p><w:r><w:t>inner</w:t></w:r></w:p></w:txbxContent></w:drawing></w:r></w:p></w:body></w:document>'
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)/'sample.docx'
            with zipfile.ZipFile(p,'w') as z: z.writestr('word/document.xml',xml)
            self.assertEqual([r['text'] for r in parse(p)],['outer','inner'])

    def test_table_ruby_and_break(self):
        xml='''<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:tbl><w:tr><w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr><w:p><w:r><w:ruby><w:rt><w:r><w:t>にほん</w:t></w:r></w:rt><w:rubyBase><w:r><w:t>日本</w:t></w:r></w:rubyBase></w:ruby><w:br/><w:t>страна</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>'''
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)/'sample.docx'
            with zipfile.ZipFile(p,'w') as z: z.writestr('word/document.xml',xml)
            rows=parse(p)
            self.assertEqual(len(rows),1)
            self.assertEqual(rows[0]['text'],'日本\nстрана')
            self.assertEqual(rows[0]['ruby'],[dict(base='日本',reading='にほん')])
            self.assertEqual(rows[0]['cell']['grid_span'],'2')
            self.assertIn('/tbl/0/tr/0/tc/0/p/0',rows[0]['locator'])
