"""Ограниченный read-only OOXML reader: исходные типы, адреса и формулы."""
import argparse
import json
import posixpath
import re
import sqlite3
import zipfile
import xml.etree.ElementTree as ET
from contextlib import closing
from datetime import datetime, timezone
from .inventory import ROOT, archive_entries, digest

NS = {'s':'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
RID = '{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id'
VERSION = 'xlsx-1'

def xml(z, name):
    raw = z.read(name)
    # Reject DTD even when the XML is UTF-16 encoded.
    if b'<!DOCTYPE' in raw.replace(b'\x00',b'') or b'<!ENTITY' in raw.replace(b'\x00',b''):
        raise ValueError('DTD запрещён')
    return ET.fromstring(raw)

def parse(path):
    records=[]
    with zipfile.ZipFile(path) as z:
        archive_entries(z)
        workbook=xml(z,'xl/workbook.xml')
        rels={r.get('Id'):r for r in xml(z,'xl/_rels/workbook.xml.rels')}
        shared=[]
        if 'xl/sharedStrings.xml' in z.namelist():
            shared=[''.join(t.text or '' for t in si.findall('.//s:t',NS)) for si in xml(z,'xl/sharedStrings.xml')]
        styles=ET.tostring(xml(z,'xl/styles.xml'),encoding='unicode') if 'xl/styles.xml' in z.namelist() else None
        records.append(dict(locator='workbook',date_system=workbook.find('s:workbookPr',NS).get('date1904','0')
            if workbook.find('s:workbookPr',NS) is not None else '0',styles_xml=styles))
        for sheet in workbook.findall('s:sheets/s:sheet',NS):
            rel=rels[sheet.get(RID)]
            target=rel.get('Target','')
            if rel.get('TargetMode')=='External' or '\\' in target or ':' in target:
                raise ValueError('Внешний или небезопасный лист')
            part=posixpath.normpath(target.lstrip('/') if target.startswith('/') else 'xl/'+target)
            if not part.startswith('xl/worksheets/'):
                raise ValueError('Лист вне каталога worksheets')
            tree=xml(z,part)
            prefix='sheet/'+sheet.get('sheetId')
            records.append(dict(locator=prefix,sheet=sheet.get('name'),state=sheet.get('state','visible'),
                merges=[m.get('ref') for m in tree.findall('s:mergeCells/s:mergeCell',NS)]))
            seen=set()
            for row in tree.findall('s:sheetData/s:row',NS):
                cells=[]
                for c in row.findall('s:c',NS):
                    address=c.get('r','')
                    if not re.fullmatch(r'[A-Z]{1,3}[1-9][0-9]{0,6}',address) or address in seen:
                        raise ValueError('Неверный или повторный адрес ячейки')
                    seen.add(address)
                    kind=c.get('t','n');raw=c.findtext('s:v',None,NS)
                    value=raw
                    if kind=='s':
                        index=int(raw)
                        if index<0 or index>=len(shared): raise ValueError('Неверный shared string')
                        value=shared[index]
                    elif kind=='inlineStr': value=''.join(t.text or '' for t in c.findall('.//s:t',NS))
                    elif kind=='b':
                        if raw not in ('0','1'): raise ValueError('Неверный boolean')
                        value=raw=='1'
                    elif kind not in ('n','str','e','d'): raise ValueError('Неизвестный тип ячейки')
                    formula=c.find('s:f',NS)
                    cells.append(dict(address=address,type=kind,value=value,raw=raw,style=c.get('s'),
                        formula=None if formula is None else dict(text=formula.text,attributes=formula.attrib)))
                if cells:
                    records.append(dict(locator=prefix+'/row/'+row.get('r',''),cells=cells))
    return records

def import_file(path, db_path, dry_run=False):
    checksum=digest(path);source='Irodori/kanji_list.xlsx'
    report=dict(source=source,hash=checksum,version=VERSION,at=datetime.now(timezone.utc).isoformat())
    if not dry_run and db_path.exists():
        with closing(sqlite3.connect(db_path)) as db:
            if db.execute("SELECT 1 FROM sqlite_master WHERE name='runs'").fetchone():
                prior=db.execute('SELECT count FROM runs WHERE source=? AND hash=? AND version=?',(source,checksum,VERSION)).fetchone()
                if prior: return dict(report,status='skipped',records=prior[0])
    records=parse(path)
    if dry_run: return dict(report,status='dry_run',records=len(records))
    db_path.parent.mkdir(parents=True,exist_ok=True)
    with closing(sqlite3.connect(db_path)) as db:
        db.executescript('''CREATE TABLE IF NOT EXISTS runs(source TEXT, hash TEXT, version TEXT, count INTEGER,
            PRIMARY KEY(source,hash,version));
            CREATE TABLE IF NOT EXISTS staged(source TEXT, hash TEXT, version TEXT, locator TEXT, payload TEXT,
            quality TEXT DEFAULT 'review_needed', license TEXT DEFAULT 'unverified',
            PRIMARY KEY(source,hash,version,locator));''')
        with db:
            db.executemany('INSERT INTO staged(source,hash,version,locator,payload) VALUES(?,?,?,?,?)',
                [(source,checksum,VERSION,r['locator'],json.dumps(r,ensure_ascii=False)) for r in records])
            db.execute('INSERT INTO runs VALUES(?,?,?,?)',(source,checksum,VERSION,len(records)))
    return dict(report,status='parsed',records=len(records))

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--dry-run',action='store_true');args=parser.parse_args()
    root=next(p for p in ROOT.iterdir() if p.is_dir() and p.name.casefold()=='материал')
    report=import_file(root/'Irodori/kanji_list.xlsx',ROOT/'data/content.sqlite',args.dry_run)
    if not args.dry_run:
        with (ROOT/'data/import-runs.jsonl').open('a',encoding='utf-8') as f: f.write(json.dumps(report,ensure_ascii=False)+'\n')
    print(json.dumps(report,ensure_ascii=False))
