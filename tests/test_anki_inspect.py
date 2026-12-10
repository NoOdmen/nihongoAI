import hashlib
import json
import os
import sqlite3
import subprocess
import sys
import tempfile
import unittest
import zipfile
from contextlib import closing
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / 'scripts'
FRONT = 'synthetic-front-only'
BACK = 'synthetic-back-only'
MEDIA_NAME = 'synthetic-tone.ogg'
FRONT_TEMPLATE = '{{Front}}'
BACK_TEMPLATE = '{{FrontSide}}\n\n<hr id=answer>\n\n{{Back}}'


def varint(number):
    parts = bytearray()
    while number > 0x7f:
        parts.append((number & 0x7f) | 0x80)
        number >>= 7
    parts.append(number)
    return bytes(parts)


def blob_field(number, data):
    return varint((number << 3) | 2) + varint(len(data)) + data


def number_field(number, value):
    return varint(number << 3) + varint(value)


def zstd(data):
    expr = "import {zstdCompressSync} from 'node:zlib'; import {readFileSync} from 'node:fs';" + (
        "process.stdout.write(zstdCompressSync(readFileSync(0)));"
    )
    return subprocess.run(['node', '--input-type=module', '-e', expr], input=data, capture_output=True,
                          check=True, timeout=15).stdout


def build_collection(path, modern):
    with closing(sqlite3.connect(path)) as db:
        db.executescript('''
            CREATE TABLE col(id INTEGER PRIMARY KEY, ver INTEGER, decks TEXT, models TEXT);
            CREATE TABLE notes(id INTEGER PRIMARY KEY, guid TEXT NOT NULL, mid INTEGER, tags TEXT, flds TEXT);
            CREATE TABLE cards(id INTEGER PRIMARY KEY, nid INTEGER, did INTEGER, ord INTEGER);
            CREATE TABLE revlog(id INTEGER PRIMARY KEY, cid INTEGER, usn INTEGER, ease INTEGER, ivl INTEGER,
              lastIvl INTEGER, factor INTEGER, time INTEGER, type INTEGER);
            INSERT INTO cards VALUES (21, 11, 1, 0), (22, 12, 1, 1);
            INSERT INTO revlog VALUES (31, 21, 0, 3, 5, 1, 2500, 3000, 1);
            INSERT INTO revlog VALUES (32, 99, 0, 1, 2, 1, 2300, 1200, 1);
        ''')
        db.executemany('INSERT INTO notes VALUES (?, ?, ?, ?, ?)', [
            (11, 'synthetic-guid-1', 42, ' synthetic-tag warmup ', '\x1f'.join([FRONT, BACK])),
            (12, 'synthetic-guid-2', 43, ' warmup ', '{{c1::文}}\x1f[sound:absent.ogg]'),
        ])
        if modern:
            db.executescript('''
                CREATE TABLE decks(id INTEGER PRIMARY KEY, name TEXT);
                CREATE TABLE notetypes(id INTEGER PRIMARY KEY, name TEXT, config BLOB);
                CREATE TABLE fields(ntid INTEGER, ord INTEGER, name TEXT, config BLOB);
                CREATE TABLE templates(ntid INTEGER, ord INTEGER, name TEXT, config BLOB);
                INSERT INTO col VALUES(1, 18, '', '');
                INSERT INTO decks VALUES(1, 'synthetic-deck');
                INSERT INTO notetypes VALUES(42, 'Basic', x''), (43, 'Cloze', x'0801');
                INSERT INTO fields VALUES(42, 0, 'Front', x''), (42, 1, 'Back', x''),
                  (43, 0, 'Text', x''), (43, 1, 'Back Extra', x'');
            ''')
            db.executemany('INSERT INTO templates VALUES (?, 0, ?, ?)', [
                (42, 'Card 1', blob_field(1, FRONT_TEMPLATE.encode()) + blob_field(2, BACK_TEMPLATE.encode())),
                (43, 'Cloze', blob_field(1, b'{{cloze:Text}}') + blob_field(2, b'{{cloze:Text}}')),
            ])
        else:
            def note_type(ident, name, kind, names, front, back):
                return {'id': ident, 'name': name, 'type': kind,
                        'flds': [{'ord': i, 'name': label} for i, label in enumerate(names)],
                        'tmpls': [{'ord': 0, 'name': 'Card 1', 'qfmt': front, 'afmt': back}]}
            decks = {'1': {'id': 1, 'name': 'synthetic-deck'}}
            models = {
                '42': note_type(42, 'Basic', 0, ['Front', 'Back'], FRONT_TEMPLATE, BACK_TEMPLATE),
                '43': note_type(43, 'Cloze', 1, ['Text', 'Back Extra'], '{{cloze:Text}}', '{{cloze:Text}}'),
            }
            db.execute('INSERT INTO col VALUES(1, 11, ?, ?)', (json.dumps(decks), json.dumps(models)))
        db.commit()
    return path.read_bytes()


def make_package(directory, version, bad_media=False, include_meta=True):
    data = build_collection(directory / 'seed.sqlite', version == 3)
    archive_path = directory / 'synthetic-local-fixture.apkg'
    with zipfile.ZipFile(archive_path, 'w', compression=zipfile.ZIP_DEFLATED) as archive:
        if include_meta:
            archive.writestr('meta', number_field(1, version))
        if version == 3:
            archive.writestr('collection.anki2', b'compatibility placeholder')
            archive.writestr('collection.anki21b', zstd(data))
            sound = b''  # A zero-length protobuf field may be absent.
            digest = b'\x11' * 20 if bad_media else hashlib.sha1(sound, usedforsecurity=False).digest()
            entry = blob_field(1, MEDIA_NAME.encode()) + blob_field(3, digest)
            archive.writestr('media', zstd(blob_field(1, entry)))
            archive.writestr('0', zstd(sound))
        else:
            archive.writestr('collection.anki21' if version == 2 else 'collection.anki2', data)
            archive.writestr('media', json.dumps({'2': MEDIA_NAME}))
            archive.writestr('2', b'synthetic sound data')
    return archive_path


def run_inspection(*args, profile=None, app_root=ROOT):
    env = os.environ.copy()
    if profile is not None:
        env['NIHONGO_DATA_DIR'] = str(profile)
    return subprocess.run([sys.executable, str(app_root / 'scripts' / 'anki_inspect.py'), *[str(arg) for arg in args]],
                          cwd=app_root, env=env, capture_output=True, text=True, timeout=30)


class InspectApkgTests(unittest.TestCase):
    def test_all_layouts_report_only_aggregates_and_preserve_sources(self):
        for version in (1, 2, 3):
            with self.subTest(version=version), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                archive = make_package(root, version, include_meta=version != 1)
                original = archive.read_bytes()
                before = sorted(path.name for path in root.iterdir())
                result = run_inspection(archive)
                self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
                report = json.loads(result.stdout)
                self.assertEqual(report['package']['version'], version)
                self.assertEqual(report['package']['sha256'], hashlib.sha256(original).hexdigest())
                self.assertEqual(report['schemaVersion'], 18 if version == 3 else 11)
                counts = report['counts']
                for key, expected in {
                    'notes': 2, 'cards': 2, 'reviews': 2, 'decks': 1, 'noteTypes': 2, 'fields': 4,
                    'templates': 2, 'taggedNotes': 2, 'tagLinks': 3, 'uniqueTags': 2,
                }.items():
                    self.assertEqual(counts[key], expected, key)
                self.assertEqual(report['history']['orphanEvents'], 1)
                self.assertEqual(report['projection']['eligibleCards'], 1)
                self.assertEqual(report['projection']['skippedCards'], 1)
                self.assertEqual(report['media']['missingSoundNames'], 1)
                self.assertEqual(report['media']['verifiedMembers'], 1)
                self.assertNotIn(str(archive), result.stdout + result.stderr)
                for value in (FRONT, BACK, MEDIA_NAME, 'synthetic-tag', 'absent.ogg', 'synthetic-guid'):
                    self.assertNotIn(value, result.stdout + result.stderr)
                self.assertEqual(archive.read_bytes(), original)
                self.assertEqual(sorted(path.name for path in root.iterdir()), before)
                repeated = run_inspection(archive)
                self.assertEqual(repeated.returncode, 0, repeated.stderr)
                self.assertEqual(repeated.stdout, result.stdout)

    def test_modern_hash_mismatch_returns_a_redacted_error(self):
        with tempfile.TemporaryDirectory() as tmp:
            archive = make_package(Path(tmp), 3, bad_media=True)
            original = archive.read_bytes()
            result = run_inspection(archive)
            self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
            self.assertEqual(json.loads(result.stdout)['code'], 'media_integrity_mismatch')
            self.assertNotIn(MEDIA_NAME, result.stdout + result.stderr)
            self.assertEqual(archive.read_bytes(), original)

    def test_argument_errors_do_not_echo_the_supplied_path(self):
        result = run_inspection('hidden-path.apkg', '--unexpected')
        self.assertEqual(result.returncode, 2)
        self.assertEqual(json.loads(result.stdout)['code'], 'invalid_arguments')
        self.assertNotIn('hidden-path', result.stdout + result.stderr)

    def test_existing_synthetic_profile_and_source_remain_unchanged(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            archive = make_package(root, 3)
            profile = root / 'profile'
            profile.mkdir()
            progress = profile / 'progress.sqlite'
            with closing(sqlite3.connect(progress)) as db:
                db.executescript('CREATE TABLE learner(value INTEGER); INSERT INTO learner VALUES (123);')
                db.commit()
            before = progress.read_bytes(), archive.read_bytes()
            result = run_inspection(archive, profile=profile)
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
            self.assertEqual((progress.read_bytes(), archive.read_bytes()), before)
            self.assertEqual(list(profile.iterdir()), [progress])

    def test_reads_modern_package_from_clean_product_build(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            archive = make_package(root, 3)
            build = root / 'release'
            subprocess.run(['node', str(SCRIPTS / 'build.mjs'), str(build)], cwd=ROOT,
                           check=True, capture_output=True, timeout=30)
            scripts = build / 'scripts'
            before = sorted(path.name for path in scripts.iterdir())
            result = run_inspection(archive, app_root=build)
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
            report = json.loads(result.stdout)
            self.assertEqual(report['package']['version'], 3)
            self.assertEqual(report['media']['verifiedMembers'], 1)
            self.assertEqual(sorted(path.name for path in scripts.iterdir()), before)

    def test_legacy_without_media_index_is_reported_without_reading_missing_sound(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            archive = root / 'legacy-without-media.apkg'
            with zipfile.ZipFile(archive, 'w') as stream:
                stream.writestr('collection.anki2', build_collection(root / 'seed.sqlite', False))
            result = run_inspection(archive)
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
            report = json.loads(result.stdout)
            self.assertEqual(report['media']['indexStatus'], 'index_missing')
            self.assertEqual(report['media']['missingSoundNames'], 1)

    def test_legacy_index_rejects_duplicate_keys_and_directory_in_media_name(self):
        for manifest, code in (
            ('{"0":"test.ogg","0":"duplicate.ogg"}', 'duplicate_media_index'),
            ('{"0":"folder/test.ogg"}', 'invalid_media_name'),
        ):
            with self.subTest(code=code), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                archive = root / 'legacy-with-index.apkg'
                with zipfile.ZipFile(archive, 'w') as stream:
                    stream.writestr('collection.anki2', build_collection(root / 'seed.sqlite', False))
                    stream.writestr('media', manifest)
                    stream.writestr('0', b'synthetic media')
                result = run_inspection(archive)
                self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
                self.assertEqual(json.loads(result.stdout)['code'], code)
                self.assertNotIn('test.ogg', result.stdout + result.stderr)
