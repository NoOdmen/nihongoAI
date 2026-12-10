"""Save a verified APKG snapshot without changing the learner database."""

import hashlib
import json
import os
import re
import sqlite3
import sys
import zipfile
from contextlib import ExitStack
from pathlib import Path

if __name__ == '__main__':
    sys.dont_write_bytecode = True

from anki_archive import ApkgError, Limits, open_package
from anki_inspect import inspect_package
from anki_stage_store import pending_snapshot, publish_snapshot


def stage_apkg(path, expected_sha256, profile_dir, limits=None):
    if not isinstance(expected_sha256, str) or not re.fullmatch(r'[0-9a-fA-F]{64}', expected_sha256):
        raise ApkgError('invalid_expected_sha256')
    expected_sha256 = expected_sha256.lower()

    with ExitStack() as workspace:
        with open_package(path, limits or Limits()) as package:
            if package.sha256 != expected_sha256:
                raise ApkgError('source_hash_mismatch')
            pending = workspace.enter_context(pending_snapshot(Path(profile_dir), expected_sha256))
            media_dir = pending / 'media'
            media_dir.mkdir(mode=0o700)

            def save_media(name, content):
                filename = 'index' if name == 'media' else hashlib.sha256(name.encode('ascii')).hexdigest()
                with (media_dir / filename).open('xb') as output:
                    output.write(content)

            report = inspect_package(package, pending / 'collection.sqlite', save_media=save_media)
            package.copy_original_to(pending / 'source.apkg')
        # open_package checks that the original still matches the isolated copy on exit.
        status = publish_snapshot(pending, expected_sha256, report)
    return {'formatVersion': 1, 'status': status, 'sourceSha256': expected_sha256}


def main(args):
    if args in (['--help'], ['-h']):
        print('python scripts/anki_stage.py <file.apkg> --expect-sha256 <sha256>')
        return 0
    if len(args) != 3 or args[0].startswith('-') or args[1] != '--expect-sha256':
        print(json.dumps({'formatVersion': 1, 'status': 'rejected', 'code': 'invalid_arguments'}))
        return 2
    try:
        profile_dir = os.environ.get('NIHONGO_DATA_DIR') or Path(__file__).resolve().parents[1] / '.local'
        report = stage_apkg(Path(args[0]), args[2], profile_dir)
    except ApkgError as error:
        report = {'formatVersion': 1, 'status': 'rejected', 'code': error.code}
    except (sqlite3.Error, zipfile.BadZipFile):
        report = {'formatVersion': 1, 'status': 'rejected', 'code': 'unreadable_package'}
    except OSError:
        report = {'formatVersion': 1, 'status': 'rejected', 'code': 'staging_io_error'}
    print(json.dumps(report, ensure_ascii=True, indent=2))
    return 0 if report['status'] in ('staged', 'already_staged') else 1


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
