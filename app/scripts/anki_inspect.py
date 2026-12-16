"""Report what can be carried forward from an APKG, without importing it."""

import json
import sqlite3
import sys
import tempfile
import zipfile
from pathlib import Path

if __name__ == '__main__':
    sys.dont_write_bytecode = True

from anki_archive import ApkgError, Limits, open_package
from anki_collection import inspect_collection
from anki_media import inspect_media


def inspect_apkg(path, limits=None):
    limits = limits or Limits()
    with open_package(path, limits) as package, tempfile.TemporaryDirectory(prefix='nihongo-anki-db-') as tmp:
        return inspect_package(package, Path(tmp) / 'collection.sqlite')


def inspect_package(package, target, save_media=None, *, project_card=None):
    """Inspect an open snapshot, with optional delivery of verified media."""
    limits = package.limits
    content = package.read_member(package.collection_name, limit=limits.max_collection_bytes,
                                  zstd=package.version == 3)
    if not content.startswith(b'SQLite format 3\0'):
        raise ApkgError('invalid_collection_header')
    with target.open('xb') as output:
        output.write(content)
    del content
    collection, sound_names = inspect_collection(target, package.version, project_card=project_card)
    media = inspect_media(package, sound_names, limits, save_media)
    issues = dict(collection['projection']['reasons'])
    for key in ('missingSoundNames', 'ambiguousNames', 'ambiguousSoundNames'):
        if media[key]:
            issues[key] = media[key]
    if media['indexStatus'] == 'index_missing':
        issues['mediaIndexMissing'] = 1
    return {
        'formatVersion': 1,
        'status': 'inspected',
        'package': {'version': package.version, 'collectionMember': package.collection_name, 'sha256': package.sha256},
        **collection,
        'media': media,
        'issues': [{'code': code, 'count': count} for code, count in sorted(issues.items())],
    }


def main(args):
    if args in (['--help'], ['-h']):
        print('python scripts/anki_inspect.py <file.apkg>')
        return 0
    if len(args) != 1 or args[0].startswith('-'):
        print(json.dumps({'formatVersion': 1, 'status': 'rejected', 'code': 'invalid_arguments'}))
        return 2
    try:
        report = inspect_apkg(Path(args[0]))
    except ApkgError as error:
        report = {'formatVersion': 1, 'status': 'rejected', 'code': error.code}
    except (OSError, sqlite3.Error, zipfile.BadZipFile):
        report = {'formatVersion': 1, 'status': 'rejected', 'code': 'unreadable_package'}
    print(json.dumps(report, ensure_ascii=True, indent=2))
    return 0 if report['status'] == 'inspected' else 1


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
