import json
from contextlib import closing
import sqlite3
import zipfile
import xml.etree.ElementTree as ET
from .inventory import ROOT, archive_entries, digest

VERSION = 'docx-1'
NS = {'w': 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'}

def parse(path):
    with zipfile.ZipFile(path) as z:
        archive_entries(z)
        raw = z.read('word/document.xml')
        if b'<!DOCTYPE' in raw or b'<!ENTITY' in raw:
            raise ValueError('DTD запрещён')
        tree = ET.fromstring(raw)
        result = []
        for index, p in enumerate(tree.findall('.//w:p', NS)):
            text = ''.join(t.text or '' for t in p.findall('.//w:t', NS)).strip()
            if text:
                style = p.find('w:pPr/w:pStyle', NS)
                result.append(dict(locator=f'paragraph/{index}', text=text,
                    style=style.get('{'+NS['w']+'}val') if style is not None else None))
        return result

def import_file(path, db_path, source):
    checksum = digest(path)
    db_path.parent.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(db_path)) as db:
        db.executescript('''CREATE TABLE IF NOT EXISTS runs(source TEXT, hash TEXT, version TEXT, count INTEGER,
            PRIMARY KEY(source,hash,version));
            CREATE TABLE IF NOT EXISTS staged(source TEXT, hash TEXT, version TEXT, locator TEXT, payload TEXT,
            quality TEXT DEFAULT 'review_needed', license TEXT DEFAULT 'unverified',
            PRIMARY KEY(source,hash,version,locator));''')
        prior = db.execute('SELECT count FROM runs WHERE source=? AND hash=? AND version=?', (source,checksum,VERSION)).fetchone()
        if prior:
            return dict(source=source, status='skipped', records=prior[0])
        records = parse(path)
        with db:
            db.executemany('INSERT INTO staged(source,hash,version,locator,payload) VALUES(?,?,?,?,?)',
                [(source,checksum,VERSION,r['locator'],json.dumps(r,ensure_ascii=False)) for r in records])
            db.execute('INSERT INTO runs VALUES(?,?,?,?)',(source,checksum,VERSION,len(records)))
        return dict(source=source, status='parsed', records=len(records))

if __name__ == '__main__':
    root = next(p for p in ROOT.iterdir() if p.is_dir() and p.name.casefold() == 'материал')
    result = import_file(root / 'Konomi/Book_1.docx', ROOT / 'data/content.sqlite', 'Konomi/Book_1.docx')
    with (ROOT / 'data/import-runs.jsonl').open('a', encoding='utf-8') as f:
        f.write(json.dumps(result,ensure_ascii=False)+'\n')
    print(json.dumps(result,ensure_ascii=False))
