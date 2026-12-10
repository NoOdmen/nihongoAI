import json
import importlib.metadata
import os
import sqlite3
import subprocess
import sys
import tempfile
import unittest
import zipfile
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path

from test_anki_inspect import make_package
from test_anki_stage import digest, report, rows, run_stage, snapshot, tree_bytes
from test_anki_activation import activate, environment

ROOT = Path(__file__).resolve().parents[1]
MEMORY = ROOT / 'scripts' / 'anki-memory.mjs'

try:
    ANKI_2611 = importlib.metadata.version('anki') == '26.11'
except importlib.metadata.PackageNotFoundError:
    ANKI_2611 = False


def create_source(root, mode='scheduled'):
    archive = make_package(root, 2)
    seed = root / 'seed.sqlite'
    with closing(sqlite3.connect(seed)) as db:
        db.executescript('''
            ALTER TABLE col ADD COLUMN conf TEXT NOT NULL DEFAULT '{}';
            ALTER TABLE col ADD COLUMN crt INTEGER;
            UPDATE col SET crt = 1704067200, conf = '{"creationOffset":0,"rollover":4,"schedVer":2}';
            ALTER TABLE cards ADD COLUMN type INTEGER NOT NULL DEFAULT 0;
            ALTER TABLE cards ADD COLUMN queue INTEGER NOT NULL DEFAULT 0;
            ALTER TABLE cards ADD COLUMN due INTEGER NOT NULL DEFAULT 0;
            ALTER TABLE cards ADD COLUMN reps INTEGER NOT NULL DEFAULT 0;
            ALTER TABLE cards ADD COLUMN ivl INTEGER NOT NULL DEFAULT 0;
            ALTER TABLE cards ADD COLUMN factor INTEGER NOT NULL DEFAULT 0;
            ALTER TABLE cards ADD COLUMN lapses INTEGER NOT NULL DEFAULT 0;
            ALTER TABLE cards ADD COLUMN left INTEGER NOT NULL DEFAULT 0;
            ALTER TABLE cards ADD COLUMN odue INTEGER NOT NULL DEFAULT 0;
            ALTER TABLE cards ADD COLUMN odid INTEGER NOT NULL DEFAULT 0;
            ALTER TABLE cards ADD COLUMN data TEXT NOT NULL DEFAULT '';
            INSERT INTO notes VALUES (13, 'synthetic-guid-3', 42, '', 'second front' || char(31) || 'second back');
            INSERT INTO cards (id, nid, did, ord) VALUES (23, 13, 1, 0);
            DELETE FROM revlog;
        ''')
        if mode in ('scheduled', 'truncated', 'future'):
            db.executescript('''
                UPDATE cards SET type=2, queue=2, due=40, reps=2, ivl=10, factor=2500 WHERE id IN (21,23);
                INSERT INTO revlog VALUES (1704153600000,21,0,3,-60,0,0,1000,0);
                INSERT INTO revlog VALUES (1704240000000,21,0,4,10,-60,2500,1000,0);
                INSERT INTO revlog VALUES (1704153600001,23,0,3,-60,0,0,1000,0);
                INSERT INTO revlog VALUES (1704240000001,23,0,4,10,-60,2500,1000,0);
            ''')
        if mode == 'truncated':
            db.execute('DELETE FROM revlog WHERE cid=21 AND id=1704153600000')
        if mode == 'future':
            db.execute('UPDATE revlog SET id=4102444800000 WHERE cid=21 AND id=1704240000000')
        db.commit()
    with zipfile.ZipFile(archive) as package:
        entries = {item.filename: package.read(item) for item in package.infolist()}
    entries['collection.anki21'] = seed.read_bytes()
    with zipfile.ZipFile(archive, 'w', compression=zipfile.ZIP_DEFLATED) as package:
        for name, value in entries.items():
            package.writestr(name, value)
    return archive


def run_memory(profile, sha, *args):
    return subprocess.run(['node', str(MEMORY), sha, '--anki-version', '26.11', *args],
                          cwd=ROOT, env=environment(profile), capture_output=True,
                          encoding='utf-8', timeout=120)


def read_payload(test, result, status, exit_code=0):
    test.assertEqual(result.returncode, exit_code, result.stdout + result.stderr)
    payload = json.loads(result.stdout)
    test.assertEqual(payload['formatVersion'], 1)
    test.assertEqual(payload['status'], status)
    return payload


def dump(path):
    with closing(sqlite3.connect(path.as_uri() + '?mode=ro', uri=True)) as db:
        return list(db.iterdump())


def get_card_rows(profile):
    with closing(sqlite3.connect(profile / 'progress.sqlite')) as db:
        db.row_factory = sqlite3.Row
        return {r['id']: dict(r) for r in db.execute('SELECT * FROM flashcards')}


def exercise_runtime(profile, card, revision):
    js = """
      import {openProgress} from './lib/progress.mjs';
      import {loadCourse} from './lib/course.mjs';
      const p = openProgress(process.argv[1], loadCourse('./public/course.json'));
      try {
        const result = p.reviewCard({requestId: 'local-synthetic-review', cardId: process.argv[2],
          rating: 'good', revision: Number(process.argv[3]), contentVersion: process.argv[4]},
          new Date(Date.now() + 120000));
        console.log(JSON.stringify({result, history: p.exportHistory()}));
      } finally { p.close(); }
    """
    result = subprocess.run(['node', '--input-type=module', '-e', js, str(profile / 'progress.sqlite'),
                             card['id'], str(revision), card['content_version']], cwd=ROOT,
                            env=environment(profile), capture_output=True, encoding='utf-8', timeout=60)
    if result.returncode:
        raise AssertionError(result.stdout + result.stderr)
    return json.loads(result.stdout)


def stage_activate(test, root, mode='scheduled'):
    archive = create_source(root, mode)
    original = archive.read_bytes()
    sha = digest(original)
    profile = root / 'profile'
    report(test, run_stage(archive, sha, profile), 'staged')
    report(test, activate(profile, sha), 'activated')
    return profile, sha, archive, original


class AnkiMemoryTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)

    def test_preview_apply_repeat_preserves_source_and_does_not_forge_reviews(self):
        profile, sha, archive, original = stage_activate(self, self.root)
        staged = tree_bytes(snapshot(profile, sha))
        raw_reviews = rows(snapshot(profile, sha) / 'collection.sqlite')
        with closing(sqlite3.connect(profile / 'progress.sqlite')) as db:
            latest_version = db.execute('PRAGMA user_version').fetchone()[0]
            db.executescript((ROOT / 'tests' / 'fixtures' / 'profile-flashcards-v8.sql').read_text(encoding='utf-8'))
            db.execute('DROP TABLE IF EXISTS anki_memory_restorations')
            db.execute('PRAGMA user_version=7')
            db.commit()
        before = dump(profile / 'progress.sqlite')
        old_cards = get_card_rows(profile)
        options = ('--timezone', 'UTC', '--rollover-hour', '4')
        preview = read_payload(self, run_memory(profile, sha, *options), 'preview')
        self.assertEqual(preview['sourceSha256'], sha)
        self.assertEqual(preview['restorableCards'], 2)
        self.assertEqual(preview['restoredCards'], 0)
        self.assertEqual({x['sourceCardId'] for x in preview['outcomes'] if x['status'] == 'restorable'}, {'21', '23'})
        self.assertEqual(dump(profile / 'progress.sqlite'), before)
        with closing(sqlite3.connect(profile / 'progress.sqlite')) as db:
            self.assertEqual(db.execute('PRAGMA user_version').fetchone()[0], 7)
        result = read_payload(self, run_memory(profile, sha, *options, '--apply'), 'applied')
        self.assertEqual(result['restoredCards'], 2)
        self.assertEqual({x['sourceCardId'] for x in result['outcomes'] if x['status'] == 'restored'}, {'21', '23'})
        new_cards = get_card_rows(profile)
        for outcome in result['outcomes']:
            if outcome['status'] != 'restored':
                continue
            card = new_cards[outcome['cardId']]
            self.assertEqual(card['revision'], 1)
            self.assertEqual(outcome['sourceDueAt'], '2024-02-10T04:00:00.000Z')
            self.assertEqual(card['due_at'], outcome['sourceDueAt'])
            self.assertEqual(outcome['replayedReviews'], 2)
            self.assertEqual(json.loads(card['state_json'])['reps'], 2)
            self.assertNotEqual(card['state_json'], old_cards[outcome['cardId']]['state_json'])
        with closing(sqlite3.connect(profile / 'progress.sqlite')) as db:
            self.assertEqual(db.execute('PRAGMA user_version').fetchone()[0], latest_version)
            self.assertEqual(db.execute('SELECT count(*) FROM flashcard_reviews').fetchone()[0], 0)
            self.assertEqual(db.execute('SELECT count(*) FROM anki_memory_restorations').fetchone()[0], 2)
        backup = self.root / 'backup'
        recovered = self.root / 'recovered'
        for args in (['backup', str(backup)], ['restore', str(backup), str(recovered)]):
            operation = subprocess.run(['node', 'scripts/progress.mjs', *args], cwd=ROOT, env=environment(profile),
                                       capture_output=True, encoding='utf-8', timeout=60)
            self.assertEqual(operation.returncode, 0, operation.stdout + operation.stderr)
        self.assertEqual(dump(recovered / 'progress.sqlite'), dump(profile / 'progress.sqlite'))
        after = dump(profile / 'progress.sqlite')
        repeat = read_payload(self, run_memory(profile, sha, *options, '--apply'), 'applied')
        self.assertEqual(repeat['restoredCards'], 0)
        self.assertEqual(sum(x['status'] == 'already_restored' for x in repeat['outcomes']), 2)
        self.assertEqual(dump(profile / 'progress.sqlite'), after)
        self.assertEqual(tree_bytes(snapshot(profile, sha)), staged)
        self.assertEqual(rows(snapshot(profile, sha) / 'collection.sqlite'), raw_reviews)
        self.assertEqual(archive.read_bytes(), original)

    def test_concurrent_apply_restores_each_card_once(self):
        profile, sha, _, _ = stage_activate(self, self.root)
        options = ('--timezone', 'UTC', '--rollover-hour', '4', '--apply')
        with ThreadPoolExecutor(max_workers=2) as workers:
            requests = [workers.submit(run_memory, profile, sha, *options) for _ in range(2)]
            outcomes = [read_payload(self, request.result(timeout=130), 'applied') for request in requests]
        self.assertCountEqual([receipt['restoredCards'] for receipt in outcomes], [2, 0])
        self.assertEqual({card['revision'] for card in get_card_rows(profile).values()}, {1})
        with closing(sqlite3.connect(profile / 'progress.sqlite')) as db:
            self.assertEqual(db.execute('SELECT count(*) FROM anki_memory_restorations').fetchone()[0], 2)
            self.assertEqual(db.execute('SELECT count(*) FROM flashcard_reviews').fetchone()[0], 0)

    def test_local_review_blocks_restore_of_only_that_card(self):
        profile, sha, _, _ = stage_activate(self, self.root)
        preview = read_payload(self, run_memory(profile, sha, '--timezone', 'UTC', '--rollover-hour', '4'), 'preview')
        target = next(x for x in preview['outcomes'] if x['sourceCardId'] == '21')
        card = get_card_rows(profile)[target['cardId']]
        local = exercise_runtime(profile, card, 0)
        self.assertIsNotNone(local['result'])
        local_card = get_card_rows(profile)[card['id']]
        applied = read_payload(self, run_memory(profile, sha, '--timezone', 'UTC', '--rollover-hour', '4', '--apply'), 'applied')
        changed = next(x for x in applied['outcomes'] if x['sourceCardId'] == '21')
        self.assertEqual((changed['status'], changed['reason']), ('ineligible', 'local_activity'))
        self.assertEqual(get_card_rows(profile)[card['id']], local_card)
        with closing(sqlite3.connect(profile / 'progress.sqlite')) as db:
            self.assertEqual(db.execute('SELECT count(*) FROM flashcard_reviews').fetchone()[0], 1)
            self.assertEqual(db.execute('SELECT count(*) FROM anki_memory_restorations WHERE card_id=?', (card['id'],)).fetchone()[0], 0)

    def test_runtime_accepts_first_review_and_rejects_stale_revision(self):
        profile, sha, _, _ = stage_activate(self, self.root)
        applied = read_payload(self, run_memory(profile, sha, '--timezone', 'UTC', '--rollover-hour', '4', '--apply'), 'applied')
        restored = next(x for x in applied['outcomes'] if x['status'] == 'restored')
        card = get_card_rows(profile)[restored['cardId']]
        stale = exercise_runtime(profile, card, 0)
        self.assertIsNone(stale['result'])
        fresh = exercise_runtime(profile, card, 1)
        self.assertIsNotNone(fresh['result'])
        self.assertEqual(fresh['result']['card']['revision'], 2)
        self.assertEqual(len(fresh['history']['memory']['reviews']), 1)
        self.assertEqual(len(fresh['history']['memory']['cards']), 2)
        self.assertEqual(len(fresh['history']['memory']['anki']['restorations']), 2)

    def test_incomplete_or_future_history_is_ineligible(self):
        for mode in ('truncated', 'future'):
            with self.subTest(mode=mode), tempfile.TemporaryDirectory() as temp:
                root = Path(temp)
                profile, sha, _, _ = stage_activate(self, root, mode)
                before = get_card_rows(profile)
                result = read_payload(self, run_memory(profile, sha, '--timezone', 'UTC', '--rollover-hour', '4', '--apply'), 'applied')
                affected = next(x for x in result['outcomes'] if x['sourceCardId'] == '21')
                self.assertEqual(affected['status'], 'ineligible')
                self.assertEqual(affected['reason'], {'truncated': 'incomplete-review-history', 'future': 'invalid-review-chronology'}[mode])
                self.assertEqual(get_card_rows(profile)[affected['cardId']], before[affected['cardId']])
                with closing(sqlite3.connect(profile / 'progress.sqlite')) as db:
                    self.assertEqual(db.execute('SELECT count(*) FROM anki_memory_restorations WHERE card_id=?', (affected['cardId'],)).fetchone()[0], 0)

    def test_missing_calendar_does_not_restore_day_based_due(self):
        profile, sha, _, _ = stage_activate(self, self.root)
        before = get_card_rows(profile)
        preview = read_payload(self, run_memory(profile, sha), 'preview')
        affected = next(x for x in preview['outcomes'] if x['sourceCardId'] == '21')
        self.assertEqual(affected['status'], 'ineligible')
        self.assertEqual(affected['reason'], 'missing-source-calendar')
        self.assertEqual(get_card_rows(profile), before)

    def test_failed_apply_rolls_back_all_cards(self):
        profile, sha, _, _ = stage_activate(self, self.root)
        database = profile / 'progress.sqlite'
        with closing(sqlite3.connect(database)) as db:
            db.execute("CREATE TRIGGER reject_restore BEFORE UPDATE ON flashcards WHEN OLD.id = (SELECT card_id FROM anki_import_cards WHERE source_card_id='23') BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END")
            db.commit()
        before = dump(database)
        result = run_memory(profile, sha, '--timezone', 'UTC', '--rollover-hour', '4', '--apply')
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual((json.loads(result.stdout)['status'], json.loads(result.stdout)['code']), ('rejected', 'restoration_failed'))
        self.assertEqual(dump(database), before)

    @unittest.skipUnless(ANKI_2611, 'Anki 26.11 is not installed in this Python environment')
    def test_real_anki_package_with_and_without_scheduling(self):
        from anki.collection import Collection
        from anki.import_export_pb2 import ExportAnkiPackageOptions

        collection = Collection(str(self.root / 'source.anki2'))
        try:
            note = collection.new_note(collection.models.by_name('Basic'))
            note['Front'], note['Back'] = 'synthetic real front', 'synthetic real back'
            collection.add_note(note, 1)
            card = note.cards()[0]
            card.start_timer()
            collection.sched.answerCard(card, 4)
            self.assertEqual(collection.db.scalar('SELECT count(*) FROM revlog'), 1)
            packages = []
            for legacy in (True, False):
                for scheduling in (True, False):
                    archive = self.root / f'control-{legacy}-{scheduling}.apkg'
                    collection.export_anki_package(out_path=str(archive), options=ExportAnkiPackageOptions(
                        with_scheduling=scheduling, with_deck_configs=True, with_media=False, legacy=legacy), limit=None)
                    packages.append((legacy, scheduling, archive))
        finally:
            collection.close()
        for legacy, scheduling, archive in packages:
            with self.subTest(legacy=legacy, scheduling=scheduling):
                source_bytes = archive.read_bytes()
                sha = digest(source_bytes)
                profile = self.root / f'profile-{legacy}-{scheduling}'
                report(self, run_stage(archive, sha, profile), 'staged')
                report(self, activate(profile, sha), 'activated')
                raw = rows(snapshot(profile, sha) / 'collection.sqlite')
                self.assertEqual(len(raw), int(scheduling))
                before = dump(profile / 'progress.sqlite')
                result = read_payload(self, run_memory(profile, sha, '--timezone', 'UTC', '--rollover-hour', '4'), 'preview')
                self.assertEqual(result['restorableCards'], int(scheduling))
                self.assertEqual(dump(profile / 'progress.sqlite'), before)
                self.assertEqual(archive.read_bytes(), source_bytes)

    def test_unscheduled_and_bad_snapshot_do_not_change_cards(self):
        profile, sha, archive, original = stage_activate(self, self.root, 'new')
        before = dump(profile / 'progress.sqlite')
        result = read_payload(self, run_memory(profile, sha, '--timezone', 'UTC', '--rollover-hour', '4', '--apply'), 'applied')
        self.assertEqual(result['restoredCards'], 0)
        self.assertTrue(all(x['status'] != 'restored' for x in result['outcomes']))
        self.assertEqual({x['reason'] for x in result['outcomes'] if x['sourceCardId'] in ('21', '23')}, {'new-source-card'})
        self.assertEqual(dump(profile / 'progress.sqlite'), before)
        target = snapshot(profile, sha) / 'collection.sqlite'
        target.write_bytes(b'corrupted')
        process = run_memory(profile, sha, '--timezone', 'UTC', '--rollover-hour', '4', '--apply')
        self.assertNotEqual(process.returncode, 0)
        self.assertEqual(json.loads(process.stdout)['status'], 'rejected')
        self.assertEqual(dump(profile / 'progress.sqlite'), before)
        self.assertEqual(archive.read_bytes(), original)

        legacy = self.root / 'legacy'
        legacy.mkdir()
        package = make_package(legacy, 1, include_meta=False)
        old_sha = digest(package.read_bytes())
        legacy_profile = legacy / 'profile'
        report(self, run_stage(package, old_sha, legacy_profile), 'staged')
        report(self, activate(legacy_profile, old_sha), 'activated')
        old_before = dump(legacy_profile / 'progress.sqlite')
        result = read_payload(self, run_memory(legacy_profile, old_sha, '--apply'), 'rejected', exit_code=1)
        self.assertEqual(result['code'], 'unsupported_source_package')
        self.assertEqual(dump(legacy_profile / 'progress.sqlite'), old_before)


if __name__ == '__main__':
    unittest.main()
