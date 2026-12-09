"""Back up learner SQLite databases and restore to a new directory."""
import argparse
import hashlib
import json
import os
import stat
import shutil
import sqlite3
import sys
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path

DATABASES = ('learner.sqlite', 'reviews.sqlite', 'diagnostics.sqlite', 'dialogue.sqlite', 'dictionary.sqlite', 'plan.sqlite', 'reading.sqlite', 'kana.sqlite', 'writing.sqlite', 'kanji.sqlite')
MANIFEST = 'manifest.json'
PROJECTION = 'anki-cards.json'
MAX_PROJECTION_BYTES = 64 * 1024 * 1024
MAX_CARDS = 100000
MAX_FIELD_LENGTH = 65536


def digest(path):
    hasher = hashlib.sha256()
    with path.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            hasher.update(chunk)
    return hasher.hexdigest()


def check_database(path):
    with closing(sqlite3.connect(path.resolve().as_uri() + '?mode=ro', uri=True)) as db:
        if db.execute('PRAGMA quick_check').fetchall() != [('ok',)]:
            raise ValueError(f'Повреждена база: {path.name}')


def read_projection(path):
    """Read a bounded stable file and validate the generated card projection."""
    path = Path(path)
    before = path.lstat()
    if not stat.S_ISREG(before.st_mode) or before.st_size > MAX_PROJECTION_BYTES:
        raise ValueError('Некорректный файл проекции карточек')
    flags = os.O_RDONLY | getattr(os, 'O_BINARY', 0) | getattr(os, 'O_NOFOLLOW', 0)
    fd = os.open(path, flags)
    def fingerprint(value): return (value.st_dev,value.st_ino,value.st_size,value.st_mtime_ns)
    try:
        with os.fdopen(fd, 'rb') as stream:
            if fingerprint(os.fstat(stream.fileno())) != fingerprint(before): raise ValueError('Проекция изменилась во время чтения')
            raw = stream.read(MAX_PROJECTION_BYTES + 1)
            if len(raw) != before.st_size or len(raw) > MAX_PROJECTION_BYTES or fingerprint(os.fstat(stream.fileno())) != fingerprint(before): raise ValueError('Проекция изменилась во время чтения')
        if fingerprint(path.lstat()) != fingerprint(before): raise ValueError('Проекция заменена во время чтения')
    except BaseException:
        raise
    def unique(pairs):
        result = {}
        for key,value in pairs:
            if key in result: raise ValueError('Повтор ключа в проекции')
            result[key] = value
        return result
    try: doc=json.loads(raw.decode('utf-8'),object_pairs_hook=unique,parse_constant=lambda _: (_ for _ in ()).throw(ValueError('Неверное значение')))
    except (UnicodeError,json.JSONDecodeError,RecursionError) as error: raise ValueError('Некорректная проекция карточек') from error
    if not isinstance(doc,dict) or set(doc)!={'cards'} or not isinstance(doc['cards'],list) or len(doc['cards'])>MAX_CARDS: raise ValueError('Неизвестная схема проекции')
    seen=set()
    for card in doc['cards']:
        if not isinstance(card,dict) or set(card)!={'id','deck','front','back'} or not all(isinstance(card[k],str) for k in ('id','deck','front','back')): raise ValueError('Некорректная карточка')
        identifier=card['id']
        if not identifier.strip() or len(identifier)>256 or any(ord(ch)<32 or 0xD800<=ord(ch)<=0xDFFF for ch in identifier) or identifier in seen: raise ValueError('Некорректный идентификатор карточки')
        if any(len(card[key])>MAX_FIELD_LENGTH or any(0xD800<=ord(ch)<=0xDFFF for ch in card[key]) for key in ('deck','front','back')): raise ValueError('Слишком большое или некорректное поле карточки')
        seen.add(identifier)
    return raw


def backup(data_dir, output):
    data_dir, output = Path(data_dir), Path(output)
    present = [name for name in DATABASES if (data_dir / name).is_file()]
    projection = data_dir / PROJECTION
    has_projection = projection.exists() or projection.is_symlink()
    if not present and not has_projection:
        raise ValueError('Данные прогресса не найдены')
    output.mkdir()  # Exclusive: never modify an existing directory.
    try:
        files = []
        for name in present:
            source, target = data_dir / name, output / name
            if source.is_symlink():
                raise ValueError('Символическая ссылка на базу недопустима')
            with closing(sqlite3.connect(source.resolve().as_uri() + '?mode=ro', uri=True)) as src:
                with closing(sqlite3.connect(target)) as dst:
                    src.backup(dst)
            check_database(target)
            files.append({'name': name, 'kind':'sqlite', 'sha256': digest(target), 'size': target.stat().st_size})
        if has_projection:
            raw = read_projection(projection)
            target = output / PROJECTION
            with target.open('xb') as stream: stream.write(raw)
            files.append({'name':PROJECTION,'kind':'anki_projection','sha256':hashlib.sha256(raw).hexdigest(),'size':len(raw)})
        manifest = {'version': 2, 'created_at': datetime.now(timezone.utc).isoformat(), 'files': files}
        with (output / MANIFEST).open('x', encoding='utf-8') as stream:
            json.dump(manifest, stream, ensure_ascii=False, indent=2)
    except Exception:
        shutil.rmtree(output)
        raise
    return manifest


def restore(backup_dir, output):
    backup_dir, output = Path(backup_dir), Path(output)
    manifest_path = backup_dir / MANIFEST
    if manifest_path.is_symlink():
        raise ValueError('Символическая ссылка на манифест недопустима')
    with manifest_path.open(encoding='utf-8') as stream:
        manifest = json.load(stream)
    if not isinstance(manifest, dict) or type(manifest.get('version')) is not int or manifest.get('version') not in (1, 2) or not isinstance(manifest.get('files'), list) or not manifest['files']:
        raise ValueError('Некорректный манифест')
    version = manifest['version']
    if len(manifest['files']) > len(DATABASES)+1: raise ValueError('Слишком много файлов')
    seen = set()
    for item in manifest['files']:
        allowed = DATABASES if version == 1 else (*DATABASES, PROJECTION)
        if not isinstance(item, dict) or item.get('name') not in allowed or item['name'] in seen:
            raise ValueError('Некорректный список файлов')
        if version == 2 and item.get('kind') != ('anki_projection' if item['name'] == PROJECTION else 'sqlite'): raise ValueError('Некорректный тип файла')
        seen.add(item['name'])
        path = backup_dir / item['name']
        if path.is_symlink() or not path.is_file() or path.stat().st_size != item.get('size'):
            raise ValueError(f'Ошибка целостности: {item["name"]}')
        if item['name'] == PROJECTION:
            raw=read_projection(path)
            if hashlib.sha256(raw).hexdigest()!=item.get('sha256'): raise ValueError('Ошибка целостности проекции')
        else:
            if digest(path)!=item.get('sha256'): raise ValueError(f'Ошибка целостности: {item["name"]}')
            check_database(path)
    output.mkdir()  # Existing target is always rejected, including an empty one.
    try:
        for item in manifest['files']:
            target = output / item['name']
            if item['name'] == PROJECTION:
                raw=read_projection(backup_dir / item['name'])
                with target.open('xb') as dst: dst.write(raw)
            else:
                with (backup_dir / item['name']).open('rb') as src, target.open('xb') as dst:
                    shutil.copyfileobj(src, dst)
            if digest(target) != item['sha256']:
                raise ValueError(f'Ошибка копирования: {item["name"]}')
            if item['name'] == PROJECTION: read_projection(target)
            else: check_database(target)
    except Exception:
        shutil.rmtree(output)
        raise
    return manifest


def main(argv=None):
    parser = argparse.ArgumentParser(description='Локальная резервная копия прогресса SQLite. Восстановление только в новую папку; существующие данные не перезаписываются.')
    sub = parser.add_subparsers(dest='command', required=True)
    save = sub.add_parser('backup', help='Создать согласованные копии имеющихся баз уроков, повторений, диагностики, диалогов, плана и словаря')
    save.add_argument('--data', required=True, help='Папка текущих баз')
    save.add_argument('--output', required=True, help='Новая папка резервной копии')
    load = sub.add_parser('restore', help='Проверить копию и восстановить базы в новую папку')
    load.add_argument('--backup', required=True, help='Папка резервной копии')
    load.add_argument('--output', required=True, help='Новая папка для восстановленных баз')
    args = parser.parse_args(argv)
    try:
        result = backup(args.data, args.output) if args.command == 'backup' else restore(args.backup, args.output)
    except (OSError, ValueError, sqlite3.Error) as exc:
        print(f'Ошибка: {exc}', file=sys.stderr)
        return 1
    print(f'Готово: {len(result["files"])} файл(ов). Храните резервную копию как личные данные.')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
