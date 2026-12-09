"""Пакетная загрузка поддерживаемых текстовых источников в staging."""
import argparse
import json
import sqlite3
import zipfile
from contextlib import closing
from datetime import datetime, timezone
from .inventory import ROOT, archive_entries, atomic_json
from .catalog import publish
from . import import_docx, import_html, import_json, import_xlsx

def jobs(root,db,dry):
    # Только фактически проверенные источники/семейства; PDF и OLD не обходятся.
    for folder in ('Konomi','Irodori'):
        for path in sorted((root/folder).glob('*.docx')):
            source=path.relative_to(root).as_posix()
            yield source,lambda p=path,s=source: [import_docx.import_file(p,db,s,dry)]
    for path in sorted((root/'Irodori').glob('*.xlsx')):
        source=path.relative_to(root).as_posix()
        yield source,lambda p=path,s=source: [import_xlsx.import_file(p,db,dry,s)]
    path=root/'TaeKim/TaeKim_RU.zip'
    yield 'TaeKim/TaeKim_RU.zip',lambda: import_html.import_archive(path,db,limit=20000,dry_run=dry)
    path_json=root/'Hanabira/Hanabira_content.zip'
    with zipfile.ZipFile(path_json) as z:
        entries=archive_entries(z)
        members=sorted(i.filename for i in entries if '/grammar_json/' in i.filename and i.filename.endswith('.json'))
    for member in members:
        yield member,lambda m=member: [import_json.import_archive(path_json,db,dry,m)]

def run(root,db,report_path,dry=True, *, catalog_path=None):
    report=dict(at=datetime.now(timezone.utc).isoformat(),dry_run=dry,results=[],failures=[],
                excluded=['APKG: только preview','Аудио: отдельные отчёты','Markdown и другие JSON: схема не проверена','PDF/OLD'])
    if not dry and db.exists():
        backup=db.with_name(db.name+'.before-batch-'+datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%f')+'.bak')
        with closing(sqlite3.connect(db)) as source,closing(sqlite3.connect(backup)) as target: source.backup(target)
        report['backup']=backup.name
    for source,execute in jobs(root,db,dry):
        try: report['results'].extend(execute())
        except (ValueError,KeyError,UnicodeError,zipfile.BadZipFile,sqlite3.Error) as error:
            report['failures'].append(dict(source=source,error=type(error).__name__,reason=str(error)))
        atomic_json(report_path,report)
    report['summary']=dict(sources=len(report['results']),records=sum(r['records'] for r in report['results']),
        quarantined=sum(r['quarantined'] for r in report['results']),failures=len(report['failures']),
        parsed=sum(r['status']=='parsed' for r in report['results']),skipped=sum(r['status']=='skipped' for r in report['results']))
    atomic_json(report_path,report)
    if not dry and not report['failures'] and catalog_path is not None:
        publish(db, report, catalog_path)
    return report

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--apply',action='store_true');args=parser.parse_args()
    root=next((p for p in ROOT.iterdir() if p.is_dir() and p.name.casefold()=='материал'), None)
    if root is None:
        parser.exit(1, 'Папка материалов не найдена. Ожидается «материал» в корне проекта.\n')
    report=run(root,ROOT/'data/content.sqlite',ROOT/('data/batch-apply.json' if args.apply else 'data/batch-dry-run.json'),
               not args.apply, catalog_path=ROOT/'data/catalog.json')
    print(json.dumps(report['summary'],ensure_ascii=False))
    if report['failures']:
        raise SystemExit(1)
