"""Validate APKG media and stage supported modern collections locally."""
import argparse
import hashlib
import json
import re
import subprocess
import tempfile
import zipfile
from pathlib import Path
from .inventory import ROOT, archive_entries

MAX_INDEX = 8 * 1024 * 1024
MAX_MEDIA = 128 * 1024 * 1024

def _varint(data, pos):
    value = 0
    for shift in range(0, 70, 7):
        if pos >= len(data): raise ValueError('Оборванный protobuf')
        byte = data[pos]; pos += 1
        if shift == 63 and byte > 1: raise ValueError('Переполнение protobuf')
        value |= (byte & 127) << shift
        if byte < 128: return value, pos
    raise ValueError('Переполнение protobuf')

def _fields(data):
    pos = 0
    while pos < len(data):
        tag, pos = _varint(data, pos); number, wire = tag >> 3, tag & 7
        if not number: raise ValueError('Неверное поле protobuf')
        if wire == 0: value, pos = _varint(data, pos)
        elif wire == 2:
            length, pos = _varint(data, pos)
            if length > len(data)-pos: raise ValueError('Оборванное поле protobuf')
            value = data[pos:pos+length]; pos += length
        else: raise ValueError('Неподдерживаемое поле protobuf')
        yield number, wire, value

def parse_modern_index(data):
    if len(data) > MAX_INDEX: raise ValueError('Слишком большой медиа-индекс')
    result=[]
    for number, wire, entry in _fields(data):
        if (number,wire)!=(1,2): raise ValueError('Неизвестная схема медиа-индекса')
        values={}
        for field, kind, value in _fields(entry):
            if field in values or (field,kind) not in ((1,2),(2,0),(3,2)): raise ValueError('Неизвестная схема медиа-записи')
            values[field]=value
        if set(values)!={1,2,3} or len(values[3])!=20 or values[2]>MAX_MEDIA: raise ValueError('Неверная медиа-запись')
        result.append(dict(member=str(len(result)),name=values[1].decode('utf-8'),size=values[2],sha1=values[3].hex()))
    return result

def parse_legacy_index(data):
    if len(data)>MAX_INDEX: raise ValueError('Слишком большой медиа-индекс')
    def pairs(items):
        result={}
        for key,value in items:
            if key in result: raise ValueError('Повтор медиа-индекса')
            result[key]=value
        return result
    mapping=json.loads(data.decode('utf-8'),object_pairs_hook=pairs)
    if not isinstance(mapping,dict): raise ValueError('Неверный медиа-индекс')
    if any(not re.fullmatch(r'0|[1-9][0-9]*',k) or not isinstance(v,str) for k,v in mapping.items()): raise ValueError('Неверная медиа-запись')
    return [dict(member=k,name=v) for k,v in sorted(mapping.items(),key=lambda x:int(x[0]))]

def _decompress(data, tmp):
    source=tmp/'compressed'; output=tmp/'decoded'
    source.write_bytes(data)
    subprocess.run(['node',str(ROOT/'scripts/decompress-zstd.mjs'),str(source),str(output)],check=True,capture_output=True,timeout=30)
    return output.read_bytes()

def inspect_media(path):
    """Return validated mapping; never write into or modify the original archive."""
    with zipfile.ZipFile(path) as archive, tempfile.TemporaryDirectory(prefix='nihongo-media-') as name:
        entries=archive_entries(archive); names={i.filename for i in entries}; tmp=Path(name)
        if 'media' not in names: raise ValueError('Нет медиа-индекса')
        index=archive.read('media'); modern=index.startswith(bytes.fromhex('28b52ffd'))
        mapping=parse_modern_index(_decompress(index,tmp)) if modern else parse_legacy_index(index)
        actual={n for n in names if re.fullmatch(r'0|[1-9][0-9]*',n)}
        expected={row['member'] for row in mapping}
        if actual!=expected: raise ValueError('Медиа-индекс не совпадает с архивом')
        for row in mapping:
            raw=archive.read(row['member'])
            data=_decompress(raw,tmp) if modern else raw
            if len(data)>MAX_MEDIA: raise ValueError('Слишком большой медиафайл')
            if modern and (len(data)!=row['size'] or hashlib.sha1(data).hexdigest()!=row['sha1']): raise ValueError('Медиафайл не совпадает с индексом')
        return dict(format='modern' if modern else 'legacy',media=mapping)

# This private staging store preserves the collection byte-for-byte, including
# Anki's schema, IDs, history and opaque protobuf columns. It is not FSRS state.
IMPORT_VERSION = 1
MAX_COLLECTION = 128 * 1024 * 1024

def import_collection(path, db_path, dry_run=True):
    """Store a validated modern APKG snapshot transactionally; never alter Anki data."""
    import sqlite3
    from contextlib import closing
    from .inventory import digest
    path, db_path = Path(path), Path(db_path)
    checksum = digest(path)
    media = inspect_media(path)
    if media['format'] != 'modern': raise ValueError('Поддерживается только современный APKG')
    with zipfile.ZipFile(path) as archive, tempfile.TemporaryDirectory(prefix='nihongo-collection-') as name:
        names={i.filename for i in archive_entries(archive)}
        if 'collection.anki21b' not in names: raise ValueError('Нет современной коллекции')
        tmp=Path(name); collection=_decompress(archive.read('collection.anki21b'),tmp)
        if len(collection)>MAX_COLLECTION or not collection.startswith(b'SQLite format 3\x00'): raise ValueError('Неверная коллекция')
        source=tmp/'collection.sqlite'; source.write_bytes(collection)
        with closing(sqlite3.connect(source.as_uri()+'?mode=ro&immutable=1',uri=True)) as db:
            db.execute('PRAGMA trusted_schema=OFF'); db.execute('PRAGMA query_only=ON')
            budget=[0]
            def timeout():
                budget[0]+=1
                return budget[0]>10000
            db.set_progress_handler(timeout,1000)
            tables={r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            required={'notes':{'id','mid','flds','tags'},'cards':{'id','nid','did'},'revlog':{'id','cid'},'decks':{'id','name'},'notetypes':{'id'},'fields':{'ntid','ord','name'},'templates':{'ntid','ord','name'}}
            counts={}
            for table,columns in required.items():
                if table not in tables or not columns <= {r[1] for r in db.execute('PRAGMA table_info('+table+')')}: raise ValueError('Неизвестная схема коллекции: '+table)
                counts[table]=db.execute('SELECT count(*) FROM '+table+' NOT INDEXED').fetchone()[0]
            orphan_cards=db.execute('SELECT count(*) FROM cards NOT INDEXED LEFT JOIN notes ON cards.nid=notes.id WHERE notes.id IS NULL').fetchone()[0]
            orphan_reviews=db.execute('SELECT count(*) FROM revlog NOT INDEXED LEFT JOIN cards ON revlog.cid=cards.id WHERE cards.id IS NULL').fetchone()[0]
            if orphan_cards or orphan_reviews: raise ValueError('Нарушена целостность коллекции')
        # Save original compressed members alongside their verified index. File names
        # are metadata only and are never interpreted as filesystem paths.
        media_rows=[(row['member'],row['name'],row['size'],row['sha1'],archive.read(row['member'])) for row in media['media']]
    if digest(path)!=checksum: raise ValueError('Архив изменился во время чтения')
    report=dict(status='dry_run' if dry_run else 'imported',sha256=checksum,counts=counts,media=len(media_rows),
        warnings=['Коллекция и медиа сохранены как исходный снимок; подключение к занятиям и FSRS не выполнено.'])
    if dry_run: return report
    db_path.parent.mkdir(parents=True,exist_ok=True)
    with closing(sqlite3.connect(db_path)) as db:
        existing={r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")}
        if existing and existing!={'apkg_imports','apkg_media'}: raise ValueError('Несовместимая база импорта')
        if existing:
            expected={'apkg_imports':('sha256','version','collection','counts'),'apkg_media':('sha256','member','name','size','digest','compressed')}
            for table,columns in expected.items():
                if tuple(r[1] for r in db.execute('PRAGMA table_info('+table+')'))!=columns: raise ValueError('Несовместимая схема импорта')
        db.execute('PRAGMA foreign_keys=ON')
        db.execute('BEGIN IMMEDIATE')
        db.execute('CREATE TABLE IF NOT EXISTS apkg_imports(sha256 TEXT PRIMARY KEY, version INTEGER NOT NULL, collection BLOB NOT NULL, counts TEXT NOT NULL)')
        db.execute('CREATE TABLE IF NOT EXISTS apkg_media(sha256 TEXT NOT NULL REFERENCES apkg_imports(sha256), member TEXT NOT NULL, name TEXT NOT NULL, size INTEGER NOT NULL, digest TEXT NOT NULL, compressed BLOB NOT NULL, PRIMARY KEY(sha256,member))')
        prior=db.execute('SELECT version FROM apkg_imports WHERE sha256=?',(checksum,)).fetchone()
        if prior:
            if prior[0]!=IMPORT_VERSION: raise ValueError('Неизвестная версия импорта')
            report['status']='skipped'
        else:
            db.execute('INSERT INTO apkg_imports VALUES(?,?,?,?)',(checksum,IMPORT_VERSION,collection,json.dumps(counts)))
            db.executemany('INSERT INTO apkg_media VALUES(?,?,?,?,?,?)',[(checksum,*r) for r in media_rows])
        db.commit()
    return report


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description='Локальный импорт современной колоды Anki')
    parser.add_argument('--apply', action='store_true')
    materials = next((path for path in ROOT.iterdir() if path.is_dir() and path.name.casefold() == 'материал'), None)
    args = parser.parse_args()
    archives = sorted(materials.glob('*.apkg')) if materials else []
    if len(archives) != 1:
        parser.exit(1, 'Для этой команды нужна одна колода APKG в корне папки материалов.\n')
    result = import_collection(archives[0], ROOT / 'data/apkg-staging.sqlite', dry_run=not args.apply)
    print(json.dumps(result, ensure_ascii=False))
