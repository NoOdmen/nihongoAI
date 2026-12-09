"""Back up learner SQLite databases and restore to a new directory."""
import argparse
import hashlib
import json
import shutil
import sqlite3
import sys
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path

DATABASES = ('learner.sqlite', 'reviews.sqlite', 'diagnostics.sqlite', 'dialogue.sqlite', 'dictionary.sqlite', 'plan.sqlite', 'reading.sqlite', 'kana.sqlite', 'writing.sqlite')
MANIFEST = 'manifest.json'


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


def backup(data_dir, output):
    data_dir, output = Path(data_dir), Path(output)
    present = [name for name in DATABASES if (data_dir / name).is_file()]
    if not present:
        raise ValueError('Базы прогресса не найдены')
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
            files.append({'name': name, 'sha256': digest(target), 'size': target.stat().st_size})
        manifest = {'version': 1, 'created_at': datetime.now(timezone.utc).isoformat(), 'files': files}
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
    if not isinstance(manifest, dict) or manifest.get('version') != 1 or not isinstance(manifest.get('files'), list) or not manifest['files']:
        raise ValueError('Некорректный манифест')
    seen = set()
    for item in manifest['files']:
        if not isinstance(item, dict) or item.get('name') not in DATABASES or item['name'] in seen:
            raise ValueError('Некорректный список баз')
        seen.add(item['name'])
        path = backup_dir / item['name']
        if path.is_symlink() or not path.is_file() or path.stat().st_size != item.get('size') or digest(path) != item.get('sha256'):
            raise ValueError(f'Ошибка целостности: {item["name"]}')
        check_database(path)
    output.mkdir()  # Existing target is always rejected, including an empty one.
    try:
        for item in manifest['files']:
            target = output / item['name']
            with (backup_dir / item['name']).open('rb') as src, target.open('xb') as dst:
                shutil.copyfileobj(src, dst)
            if digest(target) != item['sha256']:
                raise ValueError(f'Ошибка копирования: {item["name"]}')
            check_database(target)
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
    print(f'Готово: {len(result["files"])} баз(ы). Храните резервную копию как личные данные.')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
