"""Совместимый слой staging; checkpoint — завершённый источник/хэш/адаптер."""
import hashlib
import json
import sqlite3
from contextlib import closing
from datetime import datetime, timezone

SCHEMA={
    'runs': ('source','hash','version','count'),
    'staged': ('source','hash','version','locator','payload','quality','license'),
    'import_issues': ('source','hash','version','locator','payload'),
}
DDL='''CREATE TABLE IF NOT EXISTS runs(source TEXT, hash TEXT, version TEXT, count INTEGER,
PRIMARY KEY(source,hash,version));
CREATE TABLE IF NOT EXISTS staged(source TEXT, hash TEXT, version TEXT, locator TEXT, payload TEXT,
quality TEXT DEFAULT 'review_needed', license TEXT DEFAULT 'unverified', PRIMARY KEY(source,hash,version,locator));
CREATE TABLE IF NOT EXISTS import_issues(source TEXT, hash TEXT, version TEXT, locator TEXT, payload TEXT,
PRIMARY KEY(source,hash,version,locator));'''

def check_schema(db):
    tables={r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    for name,columns in SCHEMA.items():
        if name in tables and tuple(r[1] for r in db.execute('PRAGMA table_info('+name+')'))!=columns:
            raise ValueError('Несовместимая схема '+name)
    return tables

def run_import(db_path,source,checksum,version,loader,dry_run=False):
    report=dict(source=source,source_id=hashlib.sha256(source.encode()).hexdigest(),hash=checksum,
                version=version,at=datetime.now(timezone.utc).isoformat())
    key=(source,checksum,version)
    if db_path.exists():
        with closing(sqlite3.connect(db_path.resolve().as_uri()+'?mode=ro',uri=True)) as db:
            tables=check_schema(db)
            prior=db.execute('SELECT count FROM runs WHERE source=? AND hash=? AND version=?',key).fetchone() if 'runs' in tables else None
            if prior and not dry_run:
                issues=db.execute('SELECT count(*) FROM import_issues WHERE source=? AND hash=? AND version=?',key).fetchone()[0] if 'import_issues' in tables else 0
                return dict(report,status='skipped',records=prior[0],accepted=prior[0],quarantined=issues)
    records,issues=loader()
    # Validate locators before any write, including dry-run.
    for group in (records,issues):
        locators=[r['locator'] for r in group]
        if any(not isinstance(s,str) or not s for s in locators) or len(set(locators))!=len(locators):
            raise ValueError('Неверные или повторные локаторы')
    report.update(records=len(records),accepted=len(records),quarantined=len(issues))
    if dry_run: return dict(report,status='dry_run')
    db_path.parent.mkdir(parents=True,exist_ok=True)
    with closing(sqlite3.connect(db_path)) as db:
        tables=check_schema(db)
        if tables and not set(SCHEMA)<=tables:
            backup=db_path.with_name(db_path.name+'.before-staging-'+datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%f')+'.bak')
            with closing(sqlite3.connect(backup)) as target: db.backup(target)
        db.executescript(DDL)
        with db:
            db.execute('BEGIN IMMEDIATE')
            # A second writer may have completed while this source was parsed.
            prior=db.execute('SELECT count FROM runs WHERE source=? AND hash=? AND version=?',key).fetchone()
            if prior:
                count=db.execute('SELECT count(*) FROM import_issues WHERE source=? AND hash=? AND version=?',key).fetchone()[0]
                return dict(report,status='skipped',records=prior[0],accepted=prior[0],quarantined=count)
            for table,rows in [('staged',records),('import_issues',issues)]:
                db.executemany('INSERT INTO '+table+'(source,hash,version,locator,payload) VALUES(?,?,?,?,?)',
                    [(*key,r['locator'],json.dumps(r,ensure_ascii=False,allow_nan=False)) for r in rows])
            db.execute('INSERT INTO runs VALUES(?,?,?,?)',(*key,len(records)))
    return dict(report,status='parsed')
