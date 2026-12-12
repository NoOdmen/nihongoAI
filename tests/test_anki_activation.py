import json
import os
import sqlite3
import subprocess
import sys
import tempfile
import unittest
import urllib.request
import uuid
import zipfile
from contextlib import closing
from pathlib import Path

from test_anki_inspect import BACK, FRONT, make_package
from test_anki_stage import digest, report, rows, run_stage, snapshot, tree_bytes

ROOT = Path(__file__).resolve().parents[1]
ACTIVATE = ROOT / 'scripts' / 'anki-activate.mjs'


def environment(profile):
    env = {**os.environ, 'NIHONGO_DATA_DIR': str(profile), 'NIHONGO_PYTHON': sys.executable,
           'PYTHONDONTWRITEBYTECODE': '1'}
    for key in ('DATABASE_URL', 'NIHONGO_PUBLIC_ORIGIN', 'NIHONGO_PASSWORD', 'NIHONGO_BIND'):
        env.pop(key, None)
    return env


def activate(profile, sha):
    return subprocess.run(['node', str(ACTIVATE), sha], cwd=ROOT, env=environment(profile),
                          capture_output=True, encoding='utf-8', timeout=60)


def db_rows(profile, table):
    with closing(sqlite3.connect(profile / 'progress.sqlite')) as db:
        db.row_factory = sqlite3.Row
        return [dict(row) for row in db.execute('SELECT * FROM ' + table + ' ORDER BY rowid')]


def replace_legacy_collection(archive, seed):
    with zipfile.ZipFile(archive) as package:
        entries = {item.filename: package.read(item) for item in package.infolist()}
    entries['collection.anki2'] = seed.read_bytes()
    with zipfile.ZipFile(archive, 'w', compression=zipfile.ZIP_DEFLATED) as package:
        for name, value in entries.items():
            package.writestr(name, value)


class ActivationTests(unittest.TestCase):
    def stage(self, root, profile, version=1):
        archive = make_package(root, version, include_meta=version != 1)
        source = archive.read_bytes()
        sha = digest(source)
        report(self, run_stage(archive, sha, profile), 'staged')
        return archive, source, sha

    def test_versions_preserve_originals_and_project_basic_only(self):
        for version in (1, 2, 3):
            with self.subTest(version=version), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                profile = root / 'profile'
                archive, source, sha = self.stage(root, profile, version)
                staged = snapshot(profile, sha)
                original_tree = tree_bytes(staged)
                original_reviews = rows(root / 'seed.sqlite')
                result = report(self, activate(profile, sha.upper()), 'activated')
                self.assertEqual(result['formatVersion'], 1)
                self.assertEqual(result['adapterVersion'], 1)
                self.assertEqual(result['sourceSha256'], sha)
                self.assertEqual((result['activatedCards'], result['skippedCards']), (1, 1))
                self.assertEqual(result['matchCandidates'], 0)
                self.assertEqual(result['skipReasons'], {'unsupported_cloze': 1})
                links = {int(row['source_card_id']): row for row in db_rows(profile, 'anki_import_cards')}
                self.assertEqual(set(links), {21, 22})
                self.assertEqual(str(links[21]['source_note_id']), '11')
                self.assertEqual(str(links[21]['source_deck_id']), '1')
                self.assertEqual(links[21]['source_guid'], 'synthetic-guid-1')
                self.assertIsNotNone(links[21]['card_id'])
                self.assertIsNone(links[21]['skip_reason'])
                self.assertIsNone(links[22]['card_id'])
                self.assertEqual(links[22]['skip_reason'], 'unsupported_cloze')
                cards = db_rows(profile, 'flashcards')
                self.assertEqual(len(cards), 1)
                self.assertEqual((cards[0]['id'], cards[0]['prompt'], cards[0]['answer'], cards[0]['revision']),
                                 (links[21]['card_id'], FRONT, BACK, 0))
                self.assertEqual(db_rows(profile, 'attempts'), [])
                self.assertEqual(db_rows(profile, 'flashcard_reviews'), [])
                self.assertEqual(len(db_rows(profile, 'anki_imports')), 1)
                before = {table: db_rows(profile, table) for table in
                          ('anki_imports', 'anki_import_cards', 'flashcards', 'flashcard_reviews')}
                report(self, activate(profile, sha), 'already_activated')
                self.assertEqual(before, {table: db_rows(profile, table) for table in before})
                self.assertEqual(archive.read_bytes(), source)
                self.assertEqual(tree_bytes(staged), original_tree)
                self.assertEqual(rows(staged / 'collection.sqlite'), original_reviews)

    def test_concurrent_activation_has_one_winner(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            profile = root / 'profile'
            _, _, sha = self.stage(root, profile)
            processes = [subprocess.Popen(['node', str(ACTIVATE), sha], cwd=ROOT, env=environment(profile),
                                          stdout=subprocess.PIPE, stderr=subprocess.PIPE, encoding='utf-8') for _ in range(2)]
            outcomes = []
            for process in processes:
                stdout, stderr = process.communicate(timeout=60)
                self.assertEqual(process.returncode, 0, stdout + stderr)
                outcomes.append(json.loads(stdout)['status'])
            self.assertCountEqual(outcomes, ['activated', 'already_activated'])
            self.assertEqual(len(db_rows(profile, 'flashcards')), 1)
            self.assertEqual(len(db_rows(profile, 'anki_imports')), 1)
            self.assertEqual(len(db_rows(profile, 'anki_import_cards')), 2)

    def test_changed_source_reports_guid_candidate_without_duplicate(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            profile = root / 'profile'
            archive, _, sha = self.stage(root, profile)
            report(self, activate(profile, sha), 'activated')
            first = db_rows(profile, 'flashcards')[0]
            with zipfile.ZipFile(archive, 'a') as package:
                package.comment = b'different synthetic export'
            second_sha = digest(archive.read_bytes())
            report(self, run_stage(archive, second_sha, profile), 'staged')
            result = report(self, activate(profile, second_sha), 'activated')
            self.assertEqual(result['activatedCards'], 0)
            self.assertEqual(result['skippedCards'], 2)
            self.assertEqual(result['matchCandidates'], 1)
            self.assertEqual(result['skipReasons'], {'candidate_guid_match': 1, 'unsupported_cloze': 1})
            links = db_rows(profile, 'anki_import_cards')
            candidates = [row for row in links if row['skip_reason'] == 'candidate_guid_match']
            self.assertEqual(len(candidates), 1)
            self.assertEqual(candidates[0]['matched_card_id'], first['id'])
            self.assertIsNone(candidates[0]['card_id'])
            self.assertEqual(db_rows(profile, 'flashcards'), [first])

    def test_duplicate_guid_inside_source_is_not_automatically_selected(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            archive = make_package(root, 1, include_meta=False)
            seed = root / 'seed.sqlite'
            with closing(sqlite3.connect(seed)) as db:
                db.execute("INSERT INTO notes VALUES (13, 'synthetic-guid-1', 42, '', ?)",
                           (FRONT + '\x1f' + BACK,))
                db.execute('INSERT INTO cards VALUES (23, 13, 1, 0)')
                db.commit()
            replace_legacy_collection(archive, seed)
            profile = root / 'profile'
            sha = digest(archive.read_bytes())
            report(self, run_stage(archive, sha, profile), 'staged')
            result = report(self, activate(profile, sha), 'activated')
            self.assertEqual((result['activatedCards'], result['skippedCards']), (0, 3))
            links = {int(row['source_card_id']): row for row in db_rows(profile, 'anki_import_cards')}
            for card_id in (21, 23):
                self.assertEqual(links[card_id]['skip_reason'], 'ambiguous_source_guid')
                self.assertIsNone(links[card_id]['card_id'])
                self.assertIsNone(links[card_id]['matched_card_id'])
            self.assertEqual(db_rows(profile, 'flashcards'), [])

    def test_missing_or_damaged_snapshot_never_writes_cards(self):
        for relative in (None, 'source.apkg', 'collection.sqlite', 'manifest.json', 'media/index'):
            with self.subTest(file=relative), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                profile = root / 'profile'
                _, _, sha = self.stage(root, profile)
                if relative is None:
                    import shutil
                    shutil.rmtree(snapshot(profile, sha))
                else:
                    (snapshot(profile, sha) / relative).write_bytes(b'corrupted')
                result = activate(profile, sha)
                self.assertNotEqual(result.returncode, 0, result.stdout + result.stderr)
                rejected = json.loads(result.stdout)
                self.assertEqual(rejected['status'], 'rejected')
                self.assertEqual(rejected['code'], 'staging_missing' if relative is None else 'staging_conflict')
                if (profile / 'progress.sqlite').exists():
                    with closing(sqlite3.connect(profile / 'progress.sqlite')) as db:
                        tables = {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
                        for table in ('anki_imports', 'anki_import_cards', 'flashcards'):
                            if table in tables:
                                self.assertEqual(db.execute('SELECT count(*) FROM ' + table).fetchone()[0], 0)

    def test_insert_conflict_rolls_back_whole_activation(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            profile = root / 'profile'
            archive, _, sha = self.stage(root, profile)
            report(self, activate(profile, sha), 'activated')
            seed = root / 'seed.sqlite'
            with closing(sqlite3.connect(seed)) as db:
                db.execute("UPDATE notes SET guid = 'new-synthetic-guid' WHERE id = 11")
                db.commit()
            replace_legacy_collection(archive, seed)
            new_sha = digest(archive.read_bytes())
            report(self, run_stage(archive, new_sha, profile), 'staged')
            with closing(sqlite3.connect(profile / 'progress.sqlite')) as db:
                db.execute('''CREATE TRIGGER synthetic_abort BEFORE INSERT ON anki_import_cards
                    WHEN NEW.source_card_id = '22' AND EXISTS (
                        SELECT 1 FROM flashcards WHERE anki_source_sha256 = NEW.source_sha256
                    ) BEGIN SELECT RAISE(ABORT, 'synthetic conflict'); END''')
                db.commit()
            tables = ('anki_imports', 'anki_import_cards', 'flashcards', 'flashcard_reviews', 'attempts')
            before = {table: db_rows(profile, table) for table in tables}
            result = activate(profile, new_sha)
            self.assertNotEqual(result.returncode, 0, result.stdout + result.stderr)
            rejected = json.loads(result.stdout)
            self.assertEqual((rejected['status'], rejected['code']), ('rejected', 'activation_failed'))
            self.assertEqual(before, {table: db_rows(profile, table) for table in tables})
            with closing(sqlite3.connect(profile / 'progress.sqlite')) as db:
                db.execute('DROP TRIGGER synthetic_abort')
                db.commit()
            self.assertEqual(report(self, activate(profile, new_sha), 'activated')['activatedCards'], 1)

    def test_http_review_correction_backup_and_guid_match_preserve_history(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            profile = root / 'profile'
            archive, _, sha = self.stage(root, profile)
            report(self, activate(profile, sha), 'activated')
            server_env = environment(profile)
            server_env['NIHONGO_PORT'] = '0'
            server = subprocess.Popen(['node', 'server.mjs'], cwd=ROOT, env=server_env,
                                      stdout=subprocess.PIPE, stderr=subprocess.PIPE, encoding='utf-8')
            try:
                import re
                first_line = server.stdout.readline()
                match = re.search(r'http://127\.0\.0\.1:\d+', first_line)
                self.assertIsNotNone(match, first_line)
                url = match.group()

                def request(path, body=None):
                    payload = None if body is None else json.dumps(body).encode()
                    req = urllib.request.Request(url + path, data=payload,
                                                 headers={'Content-Type': 'application/json'})
                    with urllib.request.urlopen(req, timeout=10) as response:
                        self.assertEqual(response.status, 200)
                        return json.load(response)

                queue = request('/api/cards')
                cards = queue['cards']
                self.assertEqual(len(cards), 1)
                card = cards[0]
                proof = {'cardId': card['id'], 'revision': card['revision'], 'contentVersion': card['contentVersion'],
                         'profileId': queue['profileId'], 'attemptContext': queue['attemptContext']}
                reveal = request('/api/cards/reveal', proof)
                self.assertIn(BACK, json.dumps(reveal, ensure_ascii=False))
                review_id = str(uuid.uuid4())
                rated = request('/api/cards/review', {
                    **proof, 'requestId': review_id, 'rating': 'good'})
                corrected = request('/api/cards/correct', {
                    **proof, 'requestId': str(uuid.uuid4()), 'revision': rated['card']['revision'],
                    'reviewRequestId': review_id, 'rating': 'easy'})
                self.assertEqual(corrected['card']['revision'], 2)
                tables = ('flashcards', 'flashcard_reviews', 'flashcard_review_corrections')
                before = {table: db_rows(profile, table) for table in tables}
                with zipfile.ZipFile(archive, 'a') as package:
                    package.comment = b'changed source after review'
                changed_sha = digest(archive.read_bytes())
                report(self, run_stage(archive, changed_sha, profile), 'staged')
                report(self, activate(profile, changed_sha), 'activated')
                self.assertEqual(before, {table: db_rows(profile, table) for table in tables})
                exported = request('/api/progress/export')['memory']['anki']
                self.assertEqual(set(exported), {'imports', 'cards'})
                self.assertEqual(len(exported['imports']), 2)
                self.assertEqual(len(exported['cards']), 4)
                self.assertEqual(set(exported['cards'][0]), {
                    'sourceSha256', 'sourceCardId', 'sourceNoteId', 'sourceDeckId',
                    'cardId', 'skipReason', 'matchedCardId'})
                serialized = json.dumps(exported, ensure_ascii=False)
                for private_value in ('synthetic-guid', FRONT, BACK, str(root)):
                    self.assertNotIn(private_value, serialized)
                backup = root / 'backup'
                restored = root / 'restored'
                for args in (['backup', str(backup)], ['restore', str(backup), str(restored)]):
                    result = subprocess.run(['node', str(ROOT / 'scripts' / 'progress.mjs'), *args],
                                            cwd=ROOT, env=environment(profile), capture_output=True,
                                            encoding='utf-8', timeout=60)
                    self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
                self.assertEqual(before, {table: db_rows(restored, table) for table in tables})
                self.assertEqual(db_rows(profile, 'anki_imports'), db_rows(restored, 'anki_imports'))
                self.assertEqual(db_rows(profile, 'anki_import_cards'), db_rows(restored, 'anki_import_cards'))
                restored_env = environment(restored)
                restored_env['NIHONGO_PORT'] = '0'
                restored_server = subprocess.Popen(['node', 'server.mjs'], cwd=ROOT, env=restored_env,
                                                   stdout=subprocess.PIPE, stderr=subprocess.PIPE, encoding='utf-8')
                try:
                    restored_line = restored_server.stdout.readline()
                    restored_match = re.search(r'http://127\.0\.0\.1:\d+', restored_line)
                    self.assertIsNotNone(restored_match, restored_line)
                    url = restored_match.group()
                    self.assertEqual(request('/api/progress/export')['memory']['anki'], exported)
                finally:
                    restored_server.terminate()
                    restored_server.communicate(timeout=10)
            finally:
                server.terminate()
                server.communicate(timeout=10)


if __name__ == '__main__':
    unittest.main()
