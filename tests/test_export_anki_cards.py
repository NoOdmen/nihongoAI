import json
import sqlite3
import tempfile
import unittest
from pathlib import Path
from content_engine.export_anki_cards import project, plain, furigana

def varint(n):
    out=bytearray()
    while n>127: out.append((n&127)|128); n>>=7
    out.append(n); return bytes(out)
def field(n,data):
    b=data.encode();return varint(n*8+2)+varint(len(b))+b

class ProjectionTests(unittest.TestCase):
    def test_sanitization_and_furigana(self):
        self.assertEqual(plain('<div>猫<script>secret</script><img src=x onerror=alert(1)> &amp; dog<br>[sound:a.mp3]</div>'),'猫 & dog')
        self.assertEqual(furigana('猫[ねこ]'), '猫 (ねこ)')
    def test_verified_template_and_unsupported(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d); source=root/'source'; store=root/'store'
            db=sqlite3.connect(source)
            db.executescript('''CREATE TABLE notes(id INTEGER PRIMARY KEY,mid INTEGER,flds TEXT);
            CREATE TABLE cards(id INTEGER PRIMARY KEY,nid INTEGER,did INTEGER,ord INTEGER);
            CREATE TABLE fields(ntid INTEGER,ord INTEGER,name TEXT);
            CREATE TABLE templates(ntid INTEGER,ord INTEGER,config BLOB);
            CREATE TABLE decks(id INTEGER,name TEXT);
            INSERT INTO notes VALUES(1,2,'猫'||char(31)||'<b>кот</b>'||char(31)||'猫[ねこ]'||char(31)||'1');
            INSERT INTO cards VALUES(9007199254740993,1,3,0); INSERT INTO cards VALUES(7,1,3,1);
            INSERT INTO decks VALUES(3,'a'||char(31)||'b');''')
            db.executemany('INSERT INTO fields VALUES(2,?,?)',enumerate(['Expression','Meaning','Reading','Lesson Number']))
            q='{{furigana:Reading}}'; a='{{FrontSide}}\n\n<hr id=answer>\n\n{{Meaning}}'
            db.execute('INSERT INTO templates VALUES(2,0,?)',(field(1,q)+field(2,a),))
            db.execute('INSERT INTO templates VALUES(2,1,?)',(field(1,'{{unknown}}')+field(2,'{{Meaning}}'),));db.commit();db.close()
            db=sqlite3.connect(store);db.execute('CREATE TABLE apkg_imports(sha256 TEXT,collection BLOB)');db.execute('INSERT INTO apkg_imports VALUES(?,?)',('hash',source.read_bytes()));db.commit();db.close()
            result=project(store)
            self.assertEqual(result['report']['unsupported'],1)
            self.assertEqual(result['cards'],[{'id':'9007199254740993','deck':'a › b','front':'猫 (ねこ)','back':'кот'}])
            db=sqlite3.connect(store);db.execute('INSERT INTO apkg_imports VALUES(?,?)',('other',source.read_bytes()));db.commit();db.close()
            with self.assertRaises(ValueError):project(store)
            self.assertEqual(project(store,'hash')['report']['projected'],1)

if __name__=='__main__': unittest.main()
