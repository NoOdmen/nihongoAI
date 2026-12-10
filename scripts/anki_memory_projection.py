"""Emit private, raw scheduling data from a reverified Anki snapshot."""

import json
import shutil
import sqlite3
import sys
import tempfile
import zipfile
from contextlib import closing
from pathlib import Path

if __name__ == '__main__':
    sys.dont_write_bytecode = True

from anki_archive import ApkgError
from anki_collection import PROGRESS_INTERVAL, SQLITE_VALUE_BYTES, Limits
from anki_project import MAX_PROJECTION_BYTES, _inspect_staged, _json_bytes, _reject
from anki_stage_store import normalize_source_sha256


CARD_COLUMNS = ('id', 'type', 'queue', 'due', 'reps', 'ivl', 'odue', 'odid')
REVIEW_COLUMNS = ('cid', 'id', 'ease', 'type', 'factor', 'ivl', 'lastIvl')
CONFIG_KEYS = ('creationOffset', 'rollover', 'schedVer')
MAX_SAFE_INTEGER = 2**53 - 1


def _integer(value, minimum, maximum):
    if type(value) is not int or not minimum <= value <= maximum:
        raise ApkgError('invalid_collection_data')
    return value


def _i32(value):
    return _integer(value, -(2**31), 2**31 - 1)


def _i64(value):
    return _integer(value, -(2**63), 2**63 - 1)


def _require_scheduling_schema(db, version):
    columns = {'cards': CARD_COLUMNS, 'revlog': REVIEW_COLUMNS, 'col': ('crt',)}
    if version == 11:
        columns['col'] += ('conf',)
    elif version == 18:
        columns['config'] = ('key', 'val')
    else:
        raise ApkgError('unsupported_scheduling_schema')
    tables = {name for schema, name, kind, *_ in db.execute('PRAGMA main.table_list')
              if schema == 'main' and kind == 'table'}
    for table, required in columns.items():
        if table not in tables:
            raise ApkgError('unsupported_scheduling_schema')
        visible = {row[1].lower() for row in db.execute(f'PRAGMA main.table_xinfo({table})')
                   if row[6] == 0}
        if any(name.lower() not in visible for name in required):
            raise ApkgError('unsupported_scheduling_schema')


def _unique_json_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ApkgError('invalid_collection_data')
        result[key] = value
    return result


def _read_json(value):
    try:
        return json.loads(value, object_pairs_hook=_unique_json_object)
    except (ValueError, RecursionError):
        raise ApkgError('invalid_collection_data') from None


def _scheduling_config(db, version):
    if version == 11:
        value, = db.execute('SELECT conf FROM main.col NOT INDEXED').fetchone()
        if type(value) is not str:
            raise ApkgError('invalid_collection_data')
        config = _read_json(value)
        if type(config) is not dict:
            raise ApkgError('invalid_collection_data')
        return config
    config = {}
    for key, value in db.execute(
        'SELECT key, val FROM main.config NOT INDEXED WHERE key COLLATE BINARY IN (?, ?, ?)',
        CONFIG_KEYS,
    ):
        if key in config or type(value) is not bytes:
            raise ApkgError('invalid_collection_data')
        config[key] = _read_json(value)
    return config


def _collection(db, version):
    creation, = db.execute('SELECT crt FROM main.col NOT INDEXED').fetchone()
    if creation is not None:
        creation = _integer(creation, -MAX_SAFE_INTEGER, MAX_SAFE_INTEGER)
    config = _scheduling_config(db, version)
    offset, rollover, scheduler = (config.get(key) for key in CONFIG_KEYS)
    return {
        'creationSeconds': creation,
        'creationOffsetMinutesWest': None if offset is None else _i32(offset),
        'rolloverHour': None if rollover is None else _i32(rollover),
        'schedulerVersion': None if scheduler is None else _i32(scheduler),
    }


def _write_projection(db, limits, summary, spool):
    size = 0

    def write(payload):
        nonlocal size
        limits.check_time()
        size += len(payload)
        if size > MAX_PROJECTION_BYTES:
            raise ApkgError('projection_size_limit')
        spool.write(payload)

    version = summary['report']['schemaVersion']
    _require_scheduling_schema(db, version)
    header = {key: summary[key] for key in ('formatVersion', 'sourceSha256', 'adapterVersion')}
    header['collection'] = _collection(db, version)
    write(_json_bytes(header)[:-1] + b',"cards":[')

    card_sql = f'SELECT {", ".join(CARD_COLUMNS)} FROM main.cards NOT INDEXED ORDER BY id'
    review_sql = f'SELECT {", ".join(REVIEW_COLUMNS)} FROM main.revlog NOT INDEXED ORDER BY cid, id'
    with closing(db.execute(card_sql)) as cards, closing(db.execute(review_sql)) as reviews:
        _write_cards(cards, reviews, write, limits)
    write(b']}\n')


def _write_cards(cards, reviews, write, limits):
    review = next(reviews, None)
    # Merge the numeric orderings without retaining the cards or a card's reviews.
    for index, (card_id, kind, queue, due, reps, interval, original_due, original_deck) in enumerate(cards):
        card = {
            'cardId': str(_i64(card_id)),
            'type': _i32(kind),
            'queue': _i32(queue),
            'due': _i32(due),
            'reps': _i32(reps),
            'interval': _i32(interval),
            'originalDue': _i32(original_due),
            'originalDeckId': str(_i64(original_deck)),
        }
        write((b',' if index else b'') + _json_bytes(card)[:-1] + b',"reviews":[')
        while review is not None and review[0] < card_id:
            limits.check_time()
            review = next(reviews, None)
        separator = b''
        while review is not None and review[0] == card_id:
            _, review_id, ease, review_kind, factor, interval, last_interval = review
            write(separator + _json_bytes({
                'id': str(_i64(review_id)),
                'ease': _i32(ease),
                'kind': _i32(review_kind),
                'factor': _i32(factor),
                'interval': _i32(interval),
                'lastInterval': _i32(last_interval),
            }))
            separator = b','
            review = next(reviews, None)
        write(b']}')


def _project_collection(collection, summary, spool):
    limits = Limits()
    uri = collection.as_uri() + '?mode=ro&immutable=1'
    try:
        with closing(sqlite3.connect(uri, uri=True)) as db:
            db.set_progress_handler(limits.progress, PROGRESS_INTERVAL)
            db.setlimit(sqlite3.SQLITE_LIMIT_LENGTH, SQLITE_VALUE_BYTES)
            db.execute('PRAGMA query_only=ON')
            db.execute('PRAGMA trusted_schema=OFF')
            db.execute('PRAGMA cell_size_check=ON')
            db.execute('PRAGMA temp_store=FILE')
            _write_projection(db, limits, summary, spool)
    except sqlite3.Error as error:
        if getattr(error, 'sqlite_errorcode', None) in (sqlite3.SQLITE_INTERRUPT, sqlite3.SQLITE_TOOBIG):
            raise ApkgError('collection_limit') from None
        raise


def project_staged(profile_dir, expected_sha256, output):
    sha256 = normalize_source_sha256(expected_sha256)
    with tempfile.TemporaryFile() as spool:
        def visit(collection, summary):
            if summary['report']['package']['version'] not in (2, 3):
                raise ApkgError('unsupported_source_package')
            _project_collection(collection, summary, spool)

        _inspect_staged(profile_dir, sha256, visit_verified=visit)
        spool.seek(0)
        shutil.copyfileobj(spool, output)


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
