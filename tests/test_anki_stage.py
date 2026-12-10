import hashlib
import json
import os
import sqlite3
import subprocess
import sys
import tempfile
import time
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

from test_anki_inspect import make_package

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / 'scripts' / 'anki_stage.py'
sys.path.insert(0, str(ROOT / 'scripts'))
sys.dont_write_bytecode = True


def digest(data):
    return hashlib.sha256(data).hexdigest()


def run_stage(archive, expected, profile):
    env = os.environ.copy()
    env['NIHONGO_DATA_DIR'] = str(profile)
    env['PYTHONDONTWRITEBYTECODE'] = '1'
    return subprocess.run([sys.executable, str(SCRIPT), str(archive), '--expect-sha256', expected],
                          cwd=ROOT, env=env, capture_output=True, text=True, timeout=60)


def report(test, result, status, code=None):
    test.assertEqual(result.returncode, 0 if code is None else 1, result.stdout + result.stderr)
    payload = json.loads(result.stdout)
    test.assertEqual(payload['status'], status)
    if code is not None:
        test.assertEqual(payload['code'], code)
    return payload


def snapshot(profile, sha):
    return profile / 'anki-staging' / 'v1' / sha


def tree_bytes(root):
    return {str(p.relative_to(root)): p.read_bytes() for p in root.rglob('*') if p.is_file()}


def rows(path):
    with closing(sqlite3.connect(f'{path.as_uri()}?mode=ro&immutable=1', uri=True)) as db:
        return db.execute('SELECT * FROM revlog ORDER BY id').fetchall()


class StageApkgTests(unittest.TestCase):
    def test_exact_snapshot_repeat_and_separate_profile(self):
        for version in (1, 2, 3):
            with self.subTest(version=version), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                archive = make_package(root, version, include_meta=version != 1)
                source = archive.read_bytes()
                sha = digest(source)
                profile = root / 'profile'
                profile.mkdir()
                progress = profile / 'progress.sqlite'
                with closing(sqlite3.connect(progress)) as db:
                    db.executescript('CREATE TABLE learner(value INTEGER); INSERT INTO learner VALUES (123);')
                    db.commit()
                progress_before = progress.read_bytes()
                report(self, run_stage(archive, sha, profile), 'staged')
                self.assertEqual(progress.read_bytes(), progress_before)
                self.assertEqual({p.name for p in profile.iterdir()}, {'progress.sqlite', 'anki-staging'})
                target = snapshot(profile, sha)
                self.assertEqual((target / 'source.apkg').read_bytes(), source)
                self.assertEqual((target / 'collection.sqlite').read_bytes(), (root / 'seed.sqlite').read_bytes())
                self.assertEqual(rows(target / 'collection.sqlite'), rows(root / 'seed.sqlite'))
                self.assertTrue((target / 'manifest.json').is_file())
                manifest = json.loads((target / 'manifest.json').read_text(encoding='utf-8'))
                self.assertEqual(manifest['formatVersion'], 1)
                self.assertEqual(manifest['adapterVersion'], 1)
                self.assertEqual(manifest['report']['status'], 'inspected')
                for name, metadata in manifest['files'].items():
                    data = (target / name).read_bytes()
                    self.assertEqual(metadata['size'], len(data), name)
                    self.assertEqual(metadata['sha256'], digest(data), name)
                self.assertTrue((target / 'media' / 'index').is_file())
                member_id = '0' if version == 3 else '2'
                media = target / 'media' / digest(member_id.encode('ascii'))
                self.assertEqual(media.read_bytes(), b'' if version == 3 else b'synthetic sound data')
                original = tree_bytes(target)
                report(self, run_stage(archive, sha, profile), 'already_staged')
                self.assertEqual(tree_bytes(target), original)
                other = root / 'other-profile'
                report(self, run_stage(archive, sha, other), 'staged')
                self.assertEqual((snapshot(other, sha) / 'source.apkg').read_bytes(), source)
                self.assertEqual(tree_bytes(target), original)
                self.assertEqual(archive.read_bytes(), source)

    def test_hash_mismatch_and_changed_source_have_separate_snapshots(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            archive = make_package(root, 1)
            profile = root / 'profile'
            old = archive.read_bytes()
            old_sha = digest(old)
            report(self, run_stage(archive, '0' * 64, profile), 'rejected', 'source_hash_mismatch')
            self.assertFalse(snapshot(profile, '0' * 64).exists())
            report(self, run_stage(archive, old_sha, profile), 'staged')
            old_snapshot = tree_bytes(snapshot(profile, old_sha))
            # ZIP comments change the exact source bytes without changing its collection.
            import zipfile
            with zipfile.ZipFile(archive, 'a') as package:
                package.comment = b'synthetic new export'
            new = archive.read_bytes()
            new_sha = digest(new)
            self.assertNotEqual(old_sha, new_sha)
            report(self, run_stage(archive, old_sha, profile), 'rejected', 'source_hash_mismatch')
            self.assertEqual(tree_bytes(snapshot(profile, old_sha)), old_snapshot)
            report(self, run_stage(archive, new_sha, profile), 'staged')
            self.assertEqual((snapshot(profile, new_sha) / 'source.apkg').read_bytes(), new)
            self.assertEqual(tree_bytes(snapshot(profile, old_sha)), old_snapshot)

    def test_two_processes_publish_only_one_complete_snapshot(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            archive = make_package(root, 2)
            sha = digest(archive.read_bytes())
            profile = root / 'profile'
            env = os.environ.copy()
            env['NIHONGO_DATA_DIR'] = str(profile)
            env['PYTHONDONTWRITEBYTECODE'] = '1'
            command = [sys.executable, str(SCRIPT), str(archive), '--expect-sha256', sha]
            processes = [subprocess.Popen(command, cwd=ROOT, env=env, stdout=subprocess.PIPE,
                                          stderr=subprocess.PIPE, text=True) for _ in range(2)]
            results = [(process, *process.communicate(timeout=60)) for process in processes]
            outcomes = []
            for process, stdout, stderr in results:
                self.assertEqual(process.returncode, 0, stdout + stderr)
                outcomes.append(json.loads(stdout)['status'])
            self.assertCountEqual(outcomes, ['staged', 'already_staged'])
            self.assertEqual((snapshot(profile, sha) / 'source.apkg').read_bytes(), archive.read_bytes())
            self.assertEqual(rows(snapshot(profile, sha) / 'collection.sqlite'), rows(root / 'seed.sqlite'))
            report(self, run_stage(archive, sha, profile), 'already_staged')

    def test_corrupted_snapshot_is_conflict_and_not_overwritten(self):
        for relative in ('source.apkg', 'collection.sqlite', 'manifest.json', 'media/index',
                         'media/' + digest(b'2')):
            with self.subTest(file=relative), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                archive = make_package(root, 1)
                sha = digest(archive.read_bytes())
                profile = root / 'profile'
                report(self, run_stage(archive, sha, profile), 'staged')
                target = snapshot(profile, sha)
                (target / relative).write_bytes(b'corrupted synthetic data')
                damaged = tree_bytes(target)
                report(self, run_stage(archive, sha, profile), 'rejected', 'staging_conflict')
                self.assertEqual(tree_bytes(target), damaged)

    def test_invalid_packages_never_publish(self):
        for kind in ('invalid_zip', 'bad_media'):
            with self.subTest(kind=kind), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                if kind == 'bad_media':
                    archive = make_package(root, 3, bad_media=True)
                else:
                    archive = root / 'broken.apkg'
                    archive.write_bytes(b'not a zip file')
                sha = digest(archive.read_bytes())
                profile = root / 'profile'
                result = run_stage(archive, sha, profile)
                self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
                self.assertEqual(json.loads(result.stdout)['status'], 'rejected')
                self.assertFalse(snapshot(profile, sha).exists())

    def test_source_changed_during_inspection_never_publishes(self):
        import anki_stage
        from anki_archive import ApkgError
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            archive = make_package(root, 2)
            sha = digest(archive.read_bytes())
            inspect = anki_stage.inspect_package

            def change_source(*args, **kwargs):
                result = inspect(*args, **kwargs)
                with archive.open('ab') as stream:
                    stream.write(b'synthetic concurrent change')
                return result

            with patch.object(anki_stage, 'inspect_package', side_effect=change_source):
                with self.assertRaises(ApkgError) as error:
                    anki_stage.stage_apkg(archive, sha, root / 'profile')
            self.assertEqual(error.exception.code, 'source_changed')
            self.assertFalse(snapshot(root / 'profile', sha).exists())

    def test_killed_before_publish_leaves_pending_and_retry_succeeds(self):
        child = r"""
import sys
from pathlib import Path
sys.path.insert(0, sys.argv[1])
import anki_stage

def block_before_publish(*args, **kwargs):
    Path(sys.argv[5]).write_text('ready', encoding='ascii')
    sys.stdin.read(1)
    raise RuntimeError('unexpected release')

anki_stage.publish_snapshot = block_before_publish
anki_stage.stage_apkg(Path(sys.argv[2]), sys.argv[3], Path(sys.argv[4]))
"""
        for version in (1, 3):
            with self.subTest(version=version), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                archive = make_package(root, version, include_meta=version != 1)
                sha = digest(archive.read_bytes())
                profile = root / 'profile'
                marker_path = root / 'publish-ready'
                env = os.environ.copy()
                env['PYTHONDONTWRITEBYTECODE'] = '1'
                process = subprocess.Popen(
                    [sys.executable, '-c', child, str(ROOT / 'scripts'), str(archive),
                     sha, str(profile), str(marker_path)], cwd=ROOT, env=env,
                    stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
                try:
                    deadline = time.monotonic() + 30
                    while not marker_path.exists() and process.poll() is None and time.monotonic() < deadline:
                        time.sleep(0.05)
                    ready = marker_path.exists()
                finally:
                    if process.poll() is None:
                        process.kill()
                    stdout, stderr = process.communicate(timeout=10)
                self.assertTrue(ready, stdout + stderr)
                self.assertNotEqual(process.returncode, 0)
                staging = profile / 'anki-staging' / 'v1'
                pending = list(staging.glob('.pending-*'))
                self.assertEqual(len(pending), 1)
                self.assertFalse(snapshot(profile, sha).exists())
                self.assertEqual((pending[0] / 'source.apkg').read_bytes(), archive.read_bytes())
                self.assertEqual(rows(pending[0] / 'collection.sqlite'), rows(root / 'seed.sqlite'))
                report(self, run_stage(archive, sha, profile), 'staged')
                final = snapshot(profile, sha)
                self.assertEqual((final / 'source.apkg').read_bytes(), archive.read_bytes())
                self.assertEqual(rows(final / 'collection.sqlite'), rows(root / 'seed.sqlite'))
                self.assertTrue((final / 'manifest.json').is_file())
                media_id = b'0' if version == 3 else b'2'
                self.assertEqual((final / 'media' / digest(media_id)).read_bytes(),
                                 b'' if version == 3 else b'synthetic sound data')
                report(self, run_stage(archive, sha, profile), 'already_staged')

    def test_failure_before_publish_retry_and_restore_from_staged_source(self):
        import anki_stage
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            archive = make_package(root, 2)
            sha = digest(archive.read_bytes())
            profile = root / 'profile'
            with patch.object(anki_stage, 'publish_snapshot', side_effect=OSError('synthetic failure')):
                try:
                    result = anki_stage.stage_apkg(archive, sha, profile)
                except OSError:
                    pass
                else:
                    self.assertNotIn(result.get('status'), ('staged', 'already_staged'))
            self.assertFalse(snapshot(profile, sha).exists())
            report(self, run_stage(archive, sha, profile), 'staged')
            target = snapshot(profile, sha)
            backup_dir = root / 'separate-backup'
            backup_dir.mkdir()
            backup_source = backup_dir / 'source.apkg'
            backup_source.write_bytes((target / 'source.apkg').read_bytes())
            expected_tree = tree_bytes(target)
            restored_profile = root / 'restored'
            report(self, run_stage(backup_source, sha, restored_profile), 'staged')
            restored = snapshot(restored_profile, sha)
            self.assertEqual(tree_bytes(restored), expected_tree)
            self.assertEqual((restored / 'source.apkg').read_bytes(), archive.read_bytes())
            self.assertEqual(rows(restored / 'collection.sqlite'), rows(root / 'seed.sqlite'))
            self.assertEqual((restored / 'media' / digest(b'2')).read_bytes(), b'synthetic sound data')


if __name__ == '__main__':
    unittest.main()
