"""Portable original APKG and separate Nihongo FSRS snapshot, never an Anki re-export."""
import argparse
import hashlib
import json
import os
import shutil
import sqlite3
import stat
import subprocess
import sys
import tempfile
import zipfile
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path

from content_engine.import_apkg import import_collection
from content_engine.export_anki_cards import project
from content_engine.inventory import archive_entries
from scripts.backup_progress import check_database, read_projection, digest

MAX_APKG = 2 * 1024 * 1024 * 1024
MAX_MANIFEST = 16384
SOURCE = 'original.apkg'
FSRS = 'reviews.sqlite'
PROJECTION = 'anki-cards.json'
MANIFEST = 'manifest.json'


def _regular(path, limit=None):
    info=path.lstat()
    if not stat.S_ISREG(info.st_mode) or (limit is not None and info.st_size>limit):
        raise ValueError('Недопустимый файл или размер')
    return info


def _snapshot_db(source, target):
    _regular(source)
    with closing(sqlite3.connect(source.resolve().as_uri()+'?mode=ro',uri=True)) as src:
        src.execute('PRAGMA trusted_schema=OFF')
        with closing(sqlite3.connect(target)) as dst: src.backup(dst)
    check_database(target)


def _copy_stable(source, target):
    before=_regular(source,MAX_APKG)
    fp=lambda item:(item.st_dev,item.st_ino,item.st_size,item.st_mtime_ns)
    flags=os.O_RDONLY | getattr(os,'O_BINARY',0) | getattr(os,'O_NOFOLLOW',0)
    fd=os.open(source,flags)
    with os.fdopen(fd,'rb') as inp, target.open('xb') as out:
        if fp(os.fstat(inp.fileno()))!=fp(before): raise ValueError('Источник изменился')
        shutil.copyfileobj(inp,out,1024*1024)
        if fp(os.fstat(inp.fileno()))!=fp(before): raise ValueError('Источник изменился')
    if fp(source.lstat())!=fp(before) or target.stat().st_size!=before.st_size: raise ValueError('Источник заменён')


def _validated_source(path, projection_raw=None):
    _regular(path,MAX_APKG)
    with zipfile.ZipFile(path) as archive: archive_entries(archive)
    if projection_raw is None:
        report=import_collection(path,Path('unused.sqlite'),dry_run=True)
        if report['status']!='dry_run': raise ValueError('Не удалось проверить источник')
    else:
        with tempfile.TemporaryDirectory(prefix='nihongo-anki-verify-') as name:
            stage=Path(name)/'stage.sqlite'
            report=import_collection(path,stage,dry_run=False)
            if report['status']!='imported': raise ValueError('Не удалось проверить источник')
            if json.loads(projection_raw.decode('utf-8'))!={'cards':project(stage,report['sha256'])['cards']}:
                raise ValueError('Проекция не совпадает с исходным APKG')
    return report


def create_bundle(source,staging,data,output):
    source,staging,data,output=map(Path,(source,staging,data,output))
    _regular(source,MAX_APKG);_regular(staging)
    output.mkdir()
    try:
        with tempfile.TemporaryDirectory(prefix='nihongo-anki-export-') as name:
            stage=Path(name)/'stage.sqlite';_snapshot_db(staging,stage)
            target=output/SOURCE;_copy_stable(source,target);report=_validated_source(target);checksum=digest(target)
            if checksum!=report['sha256']: raise ValueError('Копия архива изменилась')
            with closing(sqlite3.connect(stage.as_uri()+'?mode=ro',uri=True)) as db:
                db.execute('PRAGMA trusted_schema=OFF');db.execute('PRAGMA query_only=ON')
                rows=db.execute('SELECT version FROM apkg_imports WHERE sha256=?',(checksum,)).fetchall()
            if rows!=[(1,)]:raise ValueError('Архив не совпадает с проверенным импортом')
            files=[{'name':SOURCE,'kind':'original_apkg','sha256':checksum,'size':target.stat().st_size}]
            projection=data/PROJECTION
            if projection.exists() or projection.is_symlink():
                raw=read_projection(projection);expected=project(stage,checksum)
                if json.loads(raw.decode('utf-8'))!={'cards':expected['cards']}: raise ValueError('Проекция не совпадает с импортом')
                with (output/PROJECTION).open('xb') as stream:stream.write(raw)
                files.append({'name':PROJECTION,'kind':'verified_projection','sha256':hashlib.sha256(raw).hexdigest(),'size':len(raw)})
            reviews=data/FSRS
            if reviews.exists() or reviews.is_symlink():
                _snapshot_db(reviews,output/FSRS);files.append({'name':FSRS,'kind':'nihongo_reviews_database','sha256':digest(output/FSRS),'size':(output/FSRS).stat().st_size})
            manifest={'format':'nihongo-anki-portable','version':1,'created_at':datetime.now(timezone.utc).isoformat(),'source_sha256':checksum,'source_counts':report['counts'],'files':files,
                'scope':'original APKG unchanged; separate Nihongo reviews database is not merged into Anki; projection is a limited text subset, not an Anki deck'}
            with (output/MANIFEST).open('x',encoding='utf-8') as stream:json.dump(manifest,stream,ensure_ascii=False,indent=2)
        return manifest
    except BaseException:
        shutil.rmtree(output);raise


def verify_bundle(folder):
    folder=Path(folder);manifest_path=folder/MANIFEST;_regular(manifest_path,MAX_MANIFEST)
    def unique(pairs):
        obj={}
        for key,value in pairs:
            if key in obj:raise ValueError('Повтор ключа')
            obj[key]=value
        return obj
    with manifest_path.open(encoding='utf-8') as stream: manifest=json.load(stream,object_pairs_hook=unique)
    if not isinstance(manifest,dict) or set(manifest)!={'format','version','created_at','source_sha256','source_counts','files','scope'} or manifest['format']!='nihongo-anki-portable' or type(manifest['version']) is not int or manifest['version']!=1: raise ValueError('Некорректный манифест')
    if not isinstance(manifest['files'],list) or not 1<=len(manifest['files'])<=3:raise ValueError('Некорректный список')
    kinds={SOURCE:'original_apkg',FSRS:'nihongo_reviews_database',PROJECTION:'verified_projection'};seen=set();projection_raw=None
    for item in manifest['files']:
        if not isinstance(item,dict) or set(item)!={'name','kind','sha256','size'} or item['name'] not in kinds or item['name'] in seen or item['kind']!=kinds[item['name']] or type(item['size']) is not int or item['size']<0 or not isinstance(item['sha256'],str) or len(item['sha256'])!=64 or any(c not in '0123456789abcdef' for c in item['sha256']):raise ValueError('Некорректный файл манифеста')
        seen.add(item['name']);path=folder/item['name'];info=_regular(path,MAX_APKG if item['name']==SOURCE else None)
        if info.st_size!=item['size'] or digest(path)!=item['sha256']:raise ValueError('Ошибка целостности')
        if item['name']==FSRS:check_database(path)
        if item['name']==PROJECTION:projection_raw=read_projection(path)
    if SOURCE not in seen or manifest['source_sha256']!=next(i['sha256'] for i in manifest['files'] if i['name']==SOURCE):raise ValueError('Неверный источник')
    result=_validated_source(folder/SOURCE,projection_raw)
    if result['sha256']!=manifest['source_sha256'] or result['counts']!=manifest['source_counts']:raise ValueError('Несовпадение источника')
    return manifest


def restore_bundle(folder,output):
    folder,output=Path(folder),Path(output);manifest=verify_bundle(folder);output.mkdir()
    try:
        for item in manifest['files']:
            src=folder/item['name'];dst=output/item['name'];_regular(src)
            with src.open('rb') as source,dst.open('xb') as target:shutil.copyfileobj(source,target,1024*1024)
            if digest(dst)!=item['sha256']:raise ValueError('Ошибка копирования')
        with (folder/MANIFEST).open('rb') as source,(output/MANIFEST).open('xb') as target:shutil.copyfileobj(source,target)
        verify_bundle(output)
    except BaseException:
        shutil.rmtree(output);raise
    return manifest


def main(argv=None):
    parser=argparse.ArgumentParser(description='Оригинальная колода APKG и отдельная локальная база повторений Nihongo. Копия не объединяет расписания.')
    sub=parser.add_subparsers(dest='command',required=True)
    create=sub.add_parser('backup');create.add_argument('--apkg',required=True);create.add_argument('--staging',required=True);create.add_argument('--data',required=True);create.add_argument('--output',required=True)
    check=sub.add_parser('verify');check.add_argument('--bundle',required=True)
    restore=sub.add_parser('restore');restore.add_argument('--bundle',required=True);restore.add_argument('--output',required=True)
    args=parser.parse_args(argv)
    try:
        result=create_bundle(args.apkg,args.staging,args.data,args.output) if args.command=='backup' else verify_bundle(args.bundle) if args.command=='verify' else restore_bundle(args.bundle,args.output)
    except (OSError,ValueError,sqlite3.Error,zipfile.BadZipFile,subprocess.SubprocessError,UnicodeError) as error:print(f'Ошибка: {error}',file=sys.stderr);return 1
    print(json.dumps({'status':'ok','source_sha256':result['source_sha256'],'files':[item['name'] for item in result['files']],'scope':result['scope']},ensure_ascii=False));return 0

if __name__=='__main__':raise SystemExit(main())
