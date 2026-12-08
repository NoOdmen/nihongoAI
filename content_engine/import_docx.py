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

def import_file(path, db_path, source, dry_run=False):
    from .staging import run_import
    return run_import(db_path, source, digest(path), VERSION, lambda: (parse(path), []), dry_run)

if __name__ == '__main__':
    root = next(p for p in ROOT.iterdir() if p.is_dir() and p.name.casefold() == 'материал')
    result = import_file(root / 'Konomi/Book_1.docx', ROOT / 'data/content.sqlite', 'Konomi/Book_1.docx')
    with (ROOT / 'data/import-runs.jsonl').open('a', encoding='utf-8') as f:
        f.write(json.dumps(result,ensure_ascii=False)+'\n')
    print(json.dumps(result,ensure_ascii=False))
