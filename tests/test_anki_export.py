import csv
import hashlib
import html
import importlib.metadata
import io
import json
import os
import sqlite3
import subprocess
import sys
import tempfile
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
EXPORT = ROOT / 'scripts' / 'anki-export.mjs'
FRONT = '日本語, "привет"\nвторая строка'
CARDS = {'synthetic-card-1': (FRONT, '答え, "ответ"\n次'),
         'synthetic-card-2': (FRONT, 'другой ответ 日本')}

try:
    ANKI_2611 = importlib.metadata.version('anki') == '26.11'
except importlib.metadata.PackageNotFoundError:
    ANKI_2611 = False


def environment(profile):
    env = {**os.environ, 'NIHONGO_DATA_DIR': str(profile), 'NIHONGO_PYTHON': sys.executable,
           'PYTHONDONTWRITEBYTECODE': '1'}
    for key in ('DATABASE_URL', 'NIHONGO_PUBLIC_ORIGIN', 'NIHONGO_PASSWORD', 'NIHONGO_BIND'):
        env.pop(key, None)
    return env


def fixture(profile, *, with_cards=True):
    profile.mkdir()
    js = """
      import {openProgress} from './lib/progress.mjs';
      import {loadCourse} from './lib/course.mjs';
      const p = openProgress(process.argv[1], loadCourse('./public/course.json'));
      p.close();
    """
    subprocess.run(['node', '--input-type=module', '-e', js, str(profile / 'progress.sqlite')],
                   cwd=ROOT, env=environment(profile), check=True, capture_output=True)
    if not with_cards:
        return
    with closing(sqlite3.connect(profile / 'progress.sqlite')) as db:
        db.execute('PRAGMA foreign_keys=ON')
        config = db.execute('SELECT id FROM fsrs_configs LIMIT 1').fetchone()[0]
        db.execute("INSERT INTO attempts (request_id, exercise_id, mode, correct, created_at, content_version) VALUES ('attempt', 'test', 'lesson', 1, '2026-01-01', 'test')")
        for card_id, (front, back) in CARDS.items():
            db.execute("INSERT INTO flashcards (id, lesson_id, exercise_id, content_version, prompt, answer, introduced_by_attempt, config_id, revision, due_at, state_json) VALUES (?, 'test', 'test', 'test', ?, ?, 'attempt', ?, 1, '2026-01-01', '{}')", (card_id, front, back, config))
        db.execute("INSERT INTO flashcard_reviews (request_id, card_id, content_version, prior_revision, config_id, rating, reviewed_at, log_json, result_json, state_before_json) VALUES ('review', 'synthetic-card-1', 'test', 0, ?, 'good', '2026-01-01', '{}', '{}', '{}')", (config,))
        db.execute("INSERT INTO flashcard_review_corrections (request_id, review_sequence, prior_revision, previous_rating, rating, corrected_at, log_json, result_json) VALUES ('correction', 1, 1, 'good', 'again', '2026-01-01', '{}', '{}')")
        sha = 'a' * 64
        db.execute("INSERT INTO anki_imports (source_sha256, adapter_version, activated_at, receipt_json) VALUES (?, 1, '2026-01-01', '{}')", (sha,))
        db.execute("INSERT INTO anki_import_cards (source_sha256, source_card_id, source_note_id, source_deck_id, card_id) VALUES (?, '1', '2', '3', 'synthetic-card-1')", (sha,))
        db.commit()


def run_export(profile, kind, output):
    result = subprocess.run(['node', str(EXPORT), kind, str(output)], cwd=ROOT,
                            env=environment(profile), capture_output=True, encoding='utf-8', timeout=120)
    try:
        report = json.loads(result.stdout)
    except ValueError as exc:
        raise AssertionError(f'Invalid JSON: {result.stdout!r}; stderr: {result.stderr!r}') from exc
    return result, report


def snapshot(db):
    return list(db.iterdump())


def export_id(profile_id, native_id):
    key = json.dumps([profile_id, native_id], ensure_ascii=False, separators=(',', ':'))
    return hashlib.sha256(key.encode()).hexdigest()


def csv_cards(path):
    with path.open(encoding='utf-8-sig', newline='') as source:
        for _ in range(4):
            assert source.readline().startswith('#')
        return {row[0]: tuple(row[1:]) for row in csv.reader(source)}


def add_typed_cards(profile):
    details = [
        ('reading', 'Чтение', 'なんじ'),
        ('example', 'Примеры', '何時ですか。\nКоторый час?'),
        ('pitchAccent', 'Тональный акцент', '0'),
        ('level', 'Ориентир JLPT', 'N5'),
        ('partOfSpeech', 'Часть речи', 'Вопросительное слово'),
        ('forms', 'Формы', '何時に'),
        ('synonyms', 'Синонимы', '何時ごろ'),
        ('antonyms', 'Антонимы', 'Синтетическое противопоставление'),
        ('nuance', 'Оттенки значения', 'Вопрос о точном времени'),
        ('frequency', 'Частотность', 'Частотное'),
        ('register', 'Регистр', 'Нейтральный'),
        ('mnemonic', 'Мнемоника', 'Час 時 и вопрос 何'),
        ('chapter', 'Глава источника', 'Учебный пример, "глава 4"'),
    ]
    cards = {
        'typed-text': ('text', 'custom', '何時', 'Который час', {key: value for key, _, value in details}),
        'typed-kanji-reading': ('kanji-reading', 'custom', '山', 'やま', None),
        'typed-kanji-meaning': ('kanji-meaning', 'custom', '川', 'Река', {'reading': '   '}),
        'typed-kanji-writing': ('kanji-writing', 'custom', 'Река', '川', {}),
        'typed-cloze': ('cloze', 'custom', '十時＿行きます。', 'に', None),
        'typed-grammar': ('grammar', 'custom', '〜から〜まで', 'Начало и конец интервала', None),
        'typed-sentence-ja-ru': ('sentence-translation', 'ja-ru', '公園で会います。', 'Встретимся в парке.', None),
        'typed-sentence-ru-ja': ('sentence-translation', 'ru-ja', 'Встретимся в парке.', '公園で会います。', None),
        'typed-error': ('error', 'custom', '× 私を学生です', '○ 私は学生です', None),
        'typed-similar-words': ('similar-words', 'custom', '聞く ／ 聴く', 'Различие в способе слушать', None),
        'typed-naturalness': ('naturalness', 'custom', 'Нейтральная просьба подождать', '少し待ってください。', None),
    }
    augmented = cards['typed-text'][3] + '\n\n' + '\n'.join(label + ' — ' + value for _, label, value in details)
    with closing(sqlite3.connect(profile / 'progress.sqlite')) as db:
        db.execute('PRAGMA foreign_keys=ON')
        profile_id = db.execute('SELECT id FROM profile_metadata').fetchone()[0]
        config = db.execute('SELECT id FROM fsrs_configs LIMIT 1').fetchone()[0]
        db.executemany("""
            INSERT INTO flashcards
              (id, origin_kind, content_version, prompt, answer, config_id, revision, due_at, state_json,
               card_type, direction, details_json)
            VALUES (?, 'manual', 'typed-v1', ?, ?, ?, 0, '2026-01-01T00:00:00.000Z', '{}', ?, ?, ?)
        """, [
            (native_id, front, back, config, card_type, direction,
             None if optional is None else json.dumps(optional, ensure_ascii=False))
            for native_id, (card_type, direction, front, back, optional) in cards.items()
        ])
        db.commit()
    return {
        export_id(profile_id, native_id): (front, augmented if native_id == 'typed-text' else back)
        for native_id, (_, _, front, back, _) in cards.items()
    }


class ExportTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.profile = self.root / 'profile'
        fixture(self.profile)
        with closing(sqlite3.connect(self.profile / 'progress.sqlite')) as db:
            profile_id = db.execute('SELECT id FROM profile_metadata').fetchone()[0]
        self.expected = {export_id(profile_id, key): value for key, value in CARDS.items()}

    def assert_exported(self, kind, output):
        result, report = run_export(self.profile, kind, output)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual((report['formatVersion'], report['status'], report['format'], report['exportedCards']),
                         (1, 'exported', kind, 2))
        self.assertEqual(report['omitted']['fsrsSchedules'], 2)
        self.assertEqual(report['omitted']['reviewEvents'], 1)
        self.assertEqual(report['omitted']['reviewCorrections'], 1)
        self.assertEqual(report['omitted']['ankiSourceLinks'], 1)
        self.assertTrue(report['omittedFields'])
        return report

    def test_csv_contents_read_only_and_refuses_existing_file(self):
        output = self.root / 'cards.csv'
        database = self.profile / 'progress.sqlite'
        with closing(sqlite3.connect(database.as_uri() + '?mode=ro', uri=True)) as db:
            db.execute('BEGIN')
            before = snapshot(db)
            self.assert_exported('csv', output)
            self.assertEqual(snapshot(db), before)
        with closing(sqlite3.connect(database.as_uri() + '?mode=ro', uri=True)) as db:
            self.assertEqual(snapshot(db), before)
        content = output.read_bytes().decode('utf-8-sig')
        lines = content.splitlines(keepends=True)
        headers = [line.strip() for line in lines if line.startswith('#')]
        self.assertTrue(any('NihongoAI Text' in line for line in headers), headers)
        data = ''.join(line for line in lines if not line.startswith('#'))
        rows = list(csv.reader(io.StringIO(data, newline='')))
        if rows and rows[0] == ['ID', 'Front', 'Back']:
            rows.pop(0)
        self.assertEqual({row[0]: tuple(row[1:]) for row in rows}, self.expected)
        self.assertEqual(len(rows), 2)
        second = self.root / 'second.csv'
        self.assert_exported('csv', second)
        self.assertEqual(second.read_bytes(), output.read_bytes())
        original = output.read_bytes()
        result, report = run_export(self.profile, 'csv', output)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual((report['formatVersion'], report['status']), (1, 'rejected'))
        self.assertEqual(report['code'], 'output_exists')
        self.assertEqual(output.read_bytes(), original)

    def test_csv_concurrent_export_and_empty_profile(self):
        output = self.root / 'cards.csv'
        with ThreadPoolExecutor(max_workers=2) as workers:
            exports = [workers.submit(run_export, self.profile, 'csv', output) for _ in range(2)]
            outcomes = [(result.returncode, report.get('code')) for result, report in
                        (worker.result(timeout=130) for worker in exports)]
        self.assertCountEqual(outcomes, [(0, None), (1, 'output_exists')])
        second = self.root / 'comparison.csv'
        self.assert_exported('csv', second)
        self.assertEqual(output.read_bytes(), second.read_bytes())
        self.assertEqual(list(self.root.glob('.nihongo-anki-export-*')), [])

        empty = self.root / 'empty'
        fixture(empty, with_cards=False)
        missing = self.root / 'empty.csv'
        result, rejected = run_export(empty, 'csv', missing)
        self.assertEqual((result.returncode, rejected['code']), (1, 'no_cards'))
        self.assertFalse(missing.exists())

    def test_csv_typed_cards_preserve_directions_and_append_only_filled_details(self):
        expected = {**self.expected, **add_typed_cards(self.profile)}
        output = self.root / 'typed.csv'
        database = self.profile / 'progress.sqlite'
        with closing(sqlite3.connect(database.as_uri() + '?mode=ro', uri=True)) as db:
            before = snapshot(db)
        result, report = run_export(self.profile, 'csv', output)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(report['exportedCards'], len(expected))
        self.assertEqual(csv_cards(output), expected)
        with closing(sqlite3.connect(database.as_uri() + '?mode=ro', uri=True)) as db:
            self.assertEqual(snapshot(db), before)

    def test_csv_reads_old_schema_without_upgrading_it(self):
        database = self.profile / 'progress.sqlite'
        downgrade = ROOT / 'tests' / 'fixtures' / 'profile-flashcards-v6.sql'
        with closing(sqlite3.connect(database)) as db:
            db.executescript(downgrade.read_text(encoding='utf-8-sig'))
            self.assertEqual(db.execute('PRAGMA user_version').fetchone()[0], 6)
            self.assertNotIn('details_json', [column[1] for column in db.execute('PRAGMA table_info(flashcards)')])
            before = snapshot(db)
        output = self.root / 'legacy.csv'
        result, report = run_export(self.profile, 'csv', output)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(report['exportedCards'], len(self.expected))
        self.assertEqual(csv_cards(output), self.expected)
        with closing(sqlite3.connect(database.as_uri() + '?mode=ro', uri=True)) as db:
            self.assertEqual(snapshot(db), before)

    @unittest.skipUnless(ANKI_2611, 'Anki 26.11 is not installed in this Python environment')
    def test_apkg_preserves_flattened_details_and_independent_directions(self):
        from anki.collection import Collection
        from anki.import_export_pb2 import ImportAnkiPackageRequest

        expected = {**self.expected, **add_typed_cards(self.profile)}
        packages = [self.root / 'typed.apkg', self.root / 'typed-again.apkg']
        collection = Collection(str(self.root / 'typed-collection.anki2'))
        try:
            identities = None
            for package in packages:
                result, report = run_export(self.profile, 'apkg', package)
                self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
                self.assertEqual(report['exportedCards'], len(expected))
                request = ImportAnkiPackageRequest(package_path=str(package))
                request.options.with_scheduling = False
                collection.import_anki_package(request)
                notes = [collection.get_note(note_id) for note_id in collection.find_notes('')]
                self.assertEqual(len(notes), len(expected))
                self.assertTrue(all(note.note_type()['name'] == 'NihongoAI Text' for note in notes))
                content = {
                    note['ID']: tuple(html.unescape(note[field].replace('<br>', '\n')) for field in ('Front', 'Back'))
                    for note in notes
                }
                self.assertEqual(content, expected)
                imported = {note['ID']: (note.id, note.guid) for note in notes}
                if identities is not None:
                    self.assertEqual(imported, identities)
                identities = imported
        finally:
            collection.close()

    @unittest.skipUnless(ANKI_2611, 'Anki 26.11 is not installed in this Python environment')
    def test_csv_import_to_anki(self):
        from anki.collection import Collection
        from anki.import_export_pb2 import ImportCsvRequest

        expected = {**self.expected, **add_typed_cards(self.profile)}
        path = self.root / 'cards.csv'
        result, report = run_export(self.profile, 'csv', path)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(report['exportedCards'], len(expected))
        collection = Collection(str(self.root / 'csv-collection.anki2'))
        try:
            models = collection.models
            model = models.new('NihongoAI Text')
            for name in ('ID', 'Front', 'Back'):
                models.add_field(model, models.new_field(name))
            template = models.new_template('Card 1')
            template['qfmt'], template['afmt'] = '{{Front}}', '{{FrontSide}}<hr>{{Back}}'
            models.add_template(model, template)
            models.add(model)
            metadata = collection.get_csv_metadata(str(path), None)
            request = ImportCsvRequest(path=str(path), metadata=metadata)
            collection.import_csv(request)
            notes = [collection.get_note(note_id) for note_id in collection.find_notes('')]
            self.assertEqual(len(notes), len(expected))
            self.assertEqual({note['ID']: tuple(html.unescape(note[field].replace('<br>', '\n')) for field in ('Front', 'Back')) for note in notes}, expected)
            identities = {note['ID']: (note.id, note.guid) for note in notes}
            collection.import_csv(request)
            notes = [collection.get_note(note_id) for note_id in collection.find_notes('')]
            self.assertEqual(len(notes), len(expected))
            self.assertEqual({note['ID']: (note.id, note.guid) for note in notes}, identities)
        finally:
            collection.close()

    @unittest.skipUnless(ANKI_2611, 'Anki 26.11 is not installed in this Python environment')
    def test_apkg_roundtrip_preserves_ids_and_avoids_duplicates(self):
        from anki.collection import Collection
        from anki.import_export_pb2 import ImportAnkiPackageRequest

        packages = [self.root / 'first.apkg', self.root / 'second.apkg']
        for package in packages:
            self.assert_exported('apkg', package)
        original = packages[0].read_bytes()
        result, rejected = run_export(self.profile, 'apkg', packages[0])
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual((rejected['status'], rejected['code']), ('rejected', 'output_exists'))
        self.assertEqual(packages[0].read_bytes(), original)
        collection = Collection(str(self.root / 'collection.anki2'))
        try:
            def import_package(package):
                request = ImportAnkiPackageRequest(package_path=str(package))
                request.options.with_scheduling = False
                collection.import_anki_package(request)

            import_package(packages[0])
            note_ids = collection.find_notes('')
            self.assertEqual(len(note_ids), 2)
            notes = [collection.get_note(note_id) for note_id in note_ids]
            self.assertTrue(all(note.note_type()['name'] == 'NihongoAI Text' for note in notes))
            self.assertEqual({note['ID']: tuple(html.unescape(note[field].replace('<br>', '\n')) for field in ('Front', 'Back')) for note in notes}, self.expected)
            identities = {note['ID']: (note.id, note.guid) for note in notes}
            import_package(packages[1])
            notes = [collection.get_note(note_id) for note_id in collection.find_notes('')]
            self.assertEqual(len(notes), 2)
            self.assertEqual({note['ID']: (note.id, note.guid) for note in notes}, identities)
            with closing(sqlite3.connect(self.profile / 'progress.sqlite')) as db:
                db.execute("UPDATE flashcards SET answer = 'Изменённый ответ' WHERE id = 'synthetic-card-1'")
                db.commit()
            time.sleep(1.05)  # Anki compares note modification times at one-second resolution.
            changed = self.root / 'changed.apkg'
            self.assert_exported('apkg', changed)
            import_package(changed)
            notes = [collection.get_note(note_id) for note_id in collection.find_notes('')]
            self.assertEqual(len(notes), 2)
            self.assertEqual({note['ID']: (note.id, note.guid) for note in notes}, identities)
            self.assertCountEqual([note['Back'] for note in notes], ['Изменённый ответ', CARDS['synthetic-card-2'][1]])
            self.assertEqual(collection.db.scalar('SELECT count(*) FROM revlog'), 0)
            self.assertEqual(collection.db.scalar('SELECT count(*) FROM cards WHERE type != 0 OR queue != 0'), 0)
        finally:
            collection.close()


if __name__ == '__main__':
    unittest.main()
