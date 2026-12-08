import json
from contextlib import closing
import sqlite3
import tempfile
import unittest
import zipfile
from pathlib import Path
from content_engine.inventory import inventory, archive_entries
from content_engine.import_docx import import_file
from content_engine.import_html import parse as parse_html, import_archive

class ContentTests(unittest.TestCase):
    def test_html_ruby_scripts_and_repeat(self):
        raw='<nav>Меню</nav><script>bad()</script><p><ruby>日本<rp>(</rp><rt>にほん</rt><rp>)</rp></ruby> — Япония <a href="next.html">далее</a></p>'.encode()
        records=parse_html(raw)
        self.assertEqual(len(records),1)
        self.assertEqual(records[0]['text'],'日本 — Япония далее')
        self.assertEqual(records[0]['ruby'],[{'base':'日本','reading':'にほん'}])
        self.assertEqual(records[0]['links'],['next.html'])
        with tempfile.TemporaryDirectory() as d:
            path=Path(d)/'pages.zip';db=Path(d)/'content.sqlite'
            with zipfile.ZipFile(path,'w') as z: z.writestr('page.html',raw)
            self.assertEqual(import_archive(path,db)[0]['records'],1)
            self.assertEqual(import_archive(path,db)[0]['status'],'skipped')

    def test_inventory_and_traversal(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            (root/'日本語.json').write_text('{}',encoding='utf-8')
            (root/'new.pdf').write_bytes(b'%PDF-test')
            with zipfile.ZipFile(root/'bad.zip','w') as z: z.writestr('../outside','bad')
            a = inventory(root)
            self.assertEqual(a, inventory(root))
            self.assertEqual(a['count'],3)
            self.assertEqual(next(r for r in a['files'] if r['path']=='bad.zip')['status'],'quarantine')
            self.assertEqual(next(r for r in a['files'] if r['path']=='new.pdf')['status'],'excluded_pdf')

    def test_docx_transaction_and_repeat(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)/'本.docx'; db=Path(d)/'data/content.sqlite'
            with zipfile.ZipFile(p,'w') as z:
                z.writestr('word/document.xml','<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>日本語</w:t></w:r></w:p></w:body></w:document>')
            self.assertEqual(import_file(p,db,'本')['records'],1)
            self.assertEqual(import_file(p,db,'本')['status'],'skipped')
            with closing(sqlite3.connect(db)) as c:
                self.assertEqual(c.execute('SELECT count(*) FROM staged').fetchone()[0],1)
                self.assertEqual(json.loads(c.execute('SELECT payload FROM staged').fetchone()[0])['text'],'日本語')
            with zipfile.ZipFile(p,'w') as z: z.writestr('word/document.xml','broken')
            with self.assertRaises(Exception): import_file(p,db,'本')
            with closing(sqlite3.connect(db)) as c: self.assertEqual(c.execute('SELECT count(*) FROM runs').fetchone()[0],1)

    def test_archive_symlink(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)/'link.zip'
            with zipfile.ZipFile(p,'w') as z:
                i=zipfile.ZipInfo('link'); i.create_system=3; i.external_attr=0o120777 << 16; z.writestr(i,'/etc')
            with zipfile.ZipFile(p) as z:
                with self.assertRaises(ValueError): archive_entries(z)

if __name__ == '__main__': unittest.main()
