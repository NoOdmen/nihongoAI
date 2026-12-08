import tempfile
import unittest
import zipfile
from pathlib import Path
from content_engine.import_xlsx import parse, import_file

class XlsxTests(unittest.TestCase):
    def make(self,path,target='worksheets/sheet1.xml',extra=''):
        ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main'
        with zipfile.ZipFile(path,'w') as z:
            z.writestr('xl/workbook.xml',f'<workbook xmlns="{ns}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="日本語" sheetId="1" r:id="r1"/></sheets></workbook>')
            z.writestr('xl/_rels/workbook.xml.rels',f'<Relationships><Relationship Id="r1" Target="{target}" {extra}/></Relationships>')
            z.writestr('xl/sharedStrings.xml',f'<sst xmlns="{ns}"><si><t>日本</t></si></sst>')
            z.writestr('xl/worksheets/sheet1.xml',f'<worksheet xmlns="{ns}"><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="b"><v>1</v></c><c r="C1"><f>1+1</f><v>2</v></c><c r="D1"/><c r="E1" t="inlineStr"><is><t>語</t></is></c></row></sheetData><mergeCells><mergeCell ref="A2:B2"/></mergeCells></worksheet>')

    def test_types_formulas_and_repeat(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)/'sample.xlsx';db=Path(d)/'db.sqlite';self.make(p)
            records=parse(p);cells=records[2]['cells']
            self.assertEqual([c['value'] for c in cells],['日本',True,'2',None,'語'])
            self.assertEqual(cells[2]['formula']['text'],'1+1')
            self.assertEqual(records[1]['merges'],['A2:B2'])
            self.assertEqual(import_file(p,db,True)['records'],3);self.assertFalse(db.exists())
            self.assertEqual(import_file(p,db)['status'],'parsed')
            self.assertEqual(import_file(p,db)['status'],'skipped')

    def test_unsafe_relationships(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)/'bad.xlsx'
            for target,extra in [('../../evil.xml',''),('https://example.com/x','TargetMode="External"')]:
                self.make(p,target,extra)
                with self.assertRaises(ValueError): parse(p)
