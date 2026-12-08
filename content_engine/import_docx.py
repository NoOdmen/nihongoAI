import json
from contextlib import closing
import sqlite3
import zipfile
import xml.etree.ElementTree as ET
from .inventory import ROOT, archive_entries, digest

VERSION = 'docx-3'
NS = {'w': 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'}

def parse(path):
    with zipfile.ZipFile(path) as z:
        archive_entries(z)
        raw = z.read('word/document.xml')
        if b'<!DOCTYPE' in raw.replace(b'\x00',b'') or b'<!ENTITY' in raw.replace(b'\x00',b''):
            raise ValueError('DTD запрещён')
        tree = ET.fromstring(raw)
        result = []
        def inline(node, rubies, root=False):
            tag=node.tag.rsplit('}',1)[-1]
            if tag=='p' and not root: return ''
            if tag=='ruby':
                base=node.find('w:rubyBase',NS);reading=node.find('w:rt',NS)
                value=''.join(base.itertext()) if base is not None else ''
                pronunciation=''.join(reading.itertext()) if reading is not None else ''
                rubies.append(dict(base=value,reading=pronunciation))
                return value
            if tag=='t': return node.text or ''
            if tag=='tab': return '\t'
            if tag in ('br','cr'): return '\n'
            return ''.join(inline(child,rubies) for child in node)

        def walk(node,locator,cell=None):
            tag=node.tag.rsplit('}',1)[-1]
            if tag=='tc':
                span=node.find('w:tcPr/w:gridSpan',NS);merge=node.find('w:tcPr/w:vMerge',NS)
                cell=dict(locator=locator,grid_span=span.get('{'+NS['w']+'}val') if span is not None else '1',
                          vertical_merge=merge.get('{'+NS['w']+'}val','continue') if merge is not None else None)
            if tag=='p':
                rubies=[];text=inline(node,rubies,True).strip()
                if text:
                    style=node.find('w:pPr/w:pStyle',NS)
                    result.append(dict(locator=locator,text=text,ruby=rubies,cell=cell,
                        style=style.get('{'+NS['w']+'}val') if style is not None else None))
            counts={}
            for child in node:
                name=child.tag.rsplit('}',1)[-1];index=counts.get(name,0);counts[name]=index+1
                walk(child,locator+'/'+name+'/'+str(index),cell)
        walk(tree,'document')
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
