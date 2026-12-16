"""Revalidate a staged APKG and emit its internal card projection."""

import json
import shutil
import sqlite3
import sys
import tempfile
import zipfile
from pathlib import Path

if __name__ == '__main__':
    sys.dont_write_bytecode = True

from anki_archive import ApkgError, Limits, open_package
from anki_stage import inspect_snapshot
from anki_stage_store import copy_staged_source, find_snapshot, normalize_source_sha256, verify_snapshot


MAX_PROJECTION_BYTES = 64 * 1024 * 1024


def _json_bytes(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':')).encode('utf-8')


def _inspect_staged(profile_dir, sha256, project_card=None, *, visit_verified=None):
    final = find_snapshot(profile_dir, sha256)
    limits = Limits()
    with tempfile.TemporaryDirectory(prefix='nihongo-anki-project-') as tmp:
        candidate = Path(tmp).resolve()
        source = candidate / 'source.apkg'
        copy_staged_source(final, source, sha256, limits.max_zip_bytes)
        with open_package(source, limits) as package:
            if package.sha256 != sha256:
                raise ApkgError('staging_conflict')
            report = inspect_snapshot(package, candidate, project_card=project_card)
        adapter_version = verify_snapshot(final, candidate, sha256, report)
        summary = {'formatVersion': 1, 'sourceSha256': sha256, 'adapterVersion': adapter_version, 'report': report}
        if visit_verified is not None:
            visit_verified(candidate / 'collection.sqlite', summary)
    return summary


def project_staged(profile_dir, expected_sha256, output):
    sha256 = normalize_source_sha256(expected_sha256)
    with tempfile.TemporaryFile() as cards:
        card_bytes = 0
        over_limit = False

        def save_card(card):
            nonlocal card_bytes, over_limit
            if over_limit:
                return
            encoded = _json_bytes(card)
            size = len(encoded) + bool(card_bytes)
            if card_bytes + size > MAX_PROJECTION_BYTES:
                over_limit = True
                return
            if card_bytes:
                cards.write(b',')
            cards.write(encoded)
            card_bytes += size

        summary = _inspect_staged(profile_dir, sha256, save_card)
        prefix = _json_bytes(summary)[:-1] + b',"cards":['
        suffix = b']}\n'
        if over_limit or len(prefix) + card_bytes + len(suffix) > MAX_PROJECTION_BYTES:
            raise ApkgError('projection_size_limit')
        cards.seek(0)
        output.write(prefix)
        shutil.copyfileobj(cards, output)
        output.write(suffix)


def _reject(code, exit_code):
    sys.stdout.buffer.write(_json_bytes({'formatVersion': 1, 'status': 'rejected', 'code': code}) + b'\n')
    return exit_code


def main(args):
    if len(args) != 2 or not args[0]:
        return _reject('invalid_arguments', 2)
    try:
        project_staged(Path(args[0]), args[1], sys.stdout.buffer)
    except ApkgError as error:
        return _reject(error.code, 1)
    except (OSError, sqlite3.Error, zipfile.BadZipFile):
        return _reject('projection_io_error', 1)
    except MemoryError:
        return _reject('projection_size_limit', 1)
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
