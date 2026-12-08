"""APKG preview: изолированная копия, только чтение, без импорта прогресса."""
import json
import sqlite3
import subprocess
import tempfile
import zipfile
from contextlib import closing
from pathlib import Path
from .inventory import ROOT, archive_entries, digest, atomic_json

def preview(path):
    report=dict(source=path.name,sha256=digest(path),schema=1,status='preview',warnings=[])
    with zipfile.ZipFile(path) as z, tempfile.TemporaryDirectory(prefix='nihongo-apkg-') as tmp:
        entries=archive_entries(z)
        names={i.filename for i in entries}
        member=next((n for n in ('collection.anki21b','collection.anki21','collection.anki2') if n in names),None)
        if member is None: raise ValueError('Нет поддерживаемой коллекции')
        report['collection']=member
        db_path=Path(tmp)/'collection.sqlite'
        raw=z.read(member)
        if member.endswith('21b'):
            compressed=Path(tmp)/'collection.zst';compressed.write_bytes(raw)
            subprocess.run(['node',str(ROOT/'scripts/decompress-zstd.mjs'),str(compressed),str(db_path)],
                check=True,capture_output=True,timeout=30)
        else: db_path.write_bytes(raw)
        with db_path.open('rb') as f:
            if f.read(16)!=b'SQLite format 3\x00': raise ValueError('Коллекция не SQLite')
        with closing(sqlite3.connect(db_path.as_uri()+'?mode=ro&immutable=1',uri=True)) as db:
            db.execute('PRAGMA trusted_schema=OFF');db.execute('PRAGMA query_only=ON')
            budget=[0]
            def timeout():
                budget[0]+=1
                return budget[0]>10000
            db.set_progress_handler(timeout,1000)
            tables={r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            required={'notes':{'id','mid','flds','tags'},'cards':{'id','nid','did'},'revlog':{'id','cid'}}
            report['tables']=sorted(tables)
            report['counts']={}
            for table, columns in required.items():
                if table not in tables: raise ValueError('Отсутствует обязательная таблица '+table)
                actual={r[1] for r in db.execute('PRAGMA table_info('+table+')')}
                if not columns<=actual: raise ValueError('Неизвестная схема '+table)
                report['counts'][table]=db.execute('SELECT count(*) FROM '+table).fetchone()[0]
            report['orphan_cards']=db.execute('SELECT count(*) FROM cards LEFT JOIN notes ON cards.nid=notes.id WHERE notes.id IS NULL').fetchone()[0]
            report['orphan_reviews']=db.execute('SELECT count(*) FROM revlog LEFT JOIN cards ON revlog.cid=cards.id WHERE cards.id IS NULL').fetchone()[0]
            report['decks_with_cards']=[dict(id=r[0],cards=r[1]) for r in db.execute('SELECT did,count(*) FROM cards GROUP BY did')]
            report['note_field_counts']=[dict(fields=r[0],notes=r[1]) for r in db.execute("SELECT length(flds)-length(replace(flds,char(31),''))+1,count(*) FROM notes GROUP BY 1")]
            if 'decks' in tables:
                cols={r[1] for r in db.execute('PRAGMA table_info(decks)')}
                if {'id','name'}<=cols:
                    report['decks']=[dict(id=r[0],name=r[1]) for r in db.execute('SELECT id,name FROM decks')]
            if 'fields' in tables:
                cols={r[1] for r in db.execute('PRAGMA table_info(fields)')}
                if {'ntid','ord','name'}<=cols:
                    report['fields']=[dict(model=r[0],ordinal=r[1],name=r[2]) for r in db.execute('SELECT ntid,ord,name FROM fields ORDER BY ntid,ord')]
        report['media_members']=len([n for n in names if n.isdecimal()])
        report['warnings'].append('Медиа-индекс и шаблоны ещё не разобраны; это предварительный отчёт, не импорт.')
        if report['counts']['revlog']==0: report['warnings'].append('История повторений отсутствует; восстанавливать её по предположениям нельзя.')
    return report

if __name__=='__main__':
    root=next(p for p in ROOT.iterdir() if p.is_dir() and p.name.casefold()=='материал')
    report=preview(root/'Все колоды.apkg')
    atomic_json(ROOT/'data/apkg-preview.json',report)
    print(json.dumps({k:v for k,v in report.items() if k not in ('fields','decks','decks_with_cards','tables')},ensure_ascii=False))
