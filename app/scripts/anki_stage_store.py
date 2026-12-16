"""Publish a verified, private Anki snapshot under its source digest."""

import ctypes
import errno
import hashlib
import json
import os
import re
import shutil
import stat
import sys
import tempfile
from contextlib import contextmanager
from pathlib import Path

from anki_archive import ApkgError, CHUNK_SIZE


_DIGEST = re.compile(r'[0-9a-f]{64}')
_ROOT_FILES = frozenset(('source.apkg', 'collection.sqlite'))
_REPARSE_POINT = getattr(stat, 'FILE_ATTRIBUTE_REPARSE_POINT', 0)


def normalize_source_sha256(value):
    if not isinstance(value, str) or not _DIGEST.fullmatch(value.lower()):
        raise ApkgError('invalid_expected_sha256')
    return value.lower()


def _is_reparse_point(info):
    return bool(getattr(info, 'st_file_attributes', 0) & _REPARSE_POINT)


def _directory_info(path, code, *, private=False):
    info = path.lstat()
    if not stat.S_ISDIR(info.st_mode) or _is_reparse_point(info):
        raise ApkgError(code)
    if private and os.name == 'posix' and (info.st_uid != os.geteuid() or info.st_mode & 0o077):
        raise ApkgError(code)
    return info


def _sync_directory(path):
    if os.name == 'posix':
        descriptor = os.open(path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            os.fsync(descriptor)
        finally:
            os.close(descriptor)


def _make_directory(path, *, private=False):
    try:
        path.mkdir(mode=0o700 if private else 0o777)
    except FileExistsError:
        if not private:
            return _directory_info(path, 'staging_conflict')
    info = _directory_info(path, 'staging_conflict', private=private)
    _sync_directory(path.parent)
    return info


def _profile_directory(path):
    try:
        profile = path.resolve()
    except RuntimeError:
        raise ApkgError('staging_conflict') from None
    for ancestor in reversed(profile.parents):
        try:
            _directory_info(ancestor, 'staging_conflict')
        except FileNotFoundError:
            _make_directory(ancestor)
    try:
        _directory_info(profile, 'staging_conflict')
    except FileNotFoundError:
        _make_directory(profile, private=True)
    return profile


@contextmanager
def pending_snapshot(profile_dir: Path, source_sha256: str):
    if not _DIGEST.fullmatch(source_sha256):
        raise ApkgError('invalid_expected_sha256')
    try:
        profile = _profile_directory(profile_dir)
        staging = profile / 'anki-staging'
        root = staging / 'v1'
        _make_directory(staging, private=True)
        root_info = _make_directory(root, private=True)
        pending = Path(tempfile.mkdtemp(prefix='.pending-', dir=root))
        pending_info = pending.lstat()
    except OSError:
        raise ApkgError('staging_io_error') from None
    try:
        yield pending
    finally:
        try:
            _directory_info(profile, 'staging_conflict')
            _directory_info(staging, 'staging_conflict', private=True)
            current_root = _directory_info(root, 'staging_conflict', private=True)
            if not os.path.samestat(root_info, current_root):
                raise ApkgError('staging_conflict')
            try:
                current = pending.lstat()
            except FileNotFoundError:
                pass
            else:
                if not os.path.samestat(pending_info, current):
                    raise ApkgError('staging_conflict')
                shutil.rmtree(pending)
        except OSError:
            raise ApkgError('staging_io_error') from None


def _open_regular(path, flags):
    if os.name != 'nt':
        return os.open(path, flags | os.O_NOFOLLOW | os.O_NONBLOCK)

    import msvcrt
    from ctypes import wintypes

    kernel = ctypes.WinDLL('kernel32', use_last_error=True)
    create_file = kernel.CreateFileW
    create_file.argtypes = (wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD,
                            wintypes.LPVOID, wintypes.DWORD, wintypes.DWORD, wintypes.HANDLE)
    create_file.restype = wintypes.HANDLE
    # Open the reparse point itself. The fstat check below rejects it before any read.
    handle = create_file(path, 0x80000000, 7, None, 3, 0x00200000, None)
    if handle == wintypes.HANDLE(-1).value:
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        return msvcrt.open_osfhandle(handle, flags)
    except OSError:
        kernel.CloseHandle.argtypes = (wintypes.HANDLE,)
        kernel.CloseHandle(handle)
        raise


def _regular(info):
    return stat.S_ISREG(info.st_mode) and not _is_reparse_point(info) and info.st_nlink == 1


def _file_signature(info):
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns


@contextmanager
def _bounded_file(path, code, *, size=None):
    if path.parent.resolve(strict=True) != path.parent:
        raise ApkgError(code)
    before = path.lstat()
    if not _regular(before) or (size is not None and before.st_size != size):
        raise ApkgError(code)
    with open(path, 'rb', buffering=0, opener=_open_regular) as source:
        opened = os.fstat(source.fileno())
        # Windows Python versions can expose different ctime fields for named
        # and open files. Compare identity and size across those interfaces.
        if not _regular(opened) or not os.path.samestat(before, opened) or before.st_size != opened.st_size:
            raise ApkgError(code)
        yield source, opened.st_size
        after = os.fstat(source.fileno())
        named = path.lstat()
        if (not _regular(after) or not _regular(named)
                or _file_signature(after) != _file_signature(opened)
                or _file_signature(named) != _file_signature(before)):
            raise ApkgError(code)


def _fingerprint(path, code, *, size=None, sync=False, maximum=None, destination=None):
    digest = hashlib.sha256()
    with _bounded_file(path, code, size=size) as (source, size):
        if maximum is not None and size > maximum:
            raise ApkgError(code)
        remaining = size
        while remaining:
            chunk = source.read(min(remaining, CHUNK_SIZE))
            if not chunk:
                raise ApkgError(code)
            digest.update(chunk)
            if destination is not None:
                destination.write(chunk)
            remaining -= len(chunk)
        if source.read(1):
            raise ApkgError(code)
        if sync and os.name == 'posix':
            os.fsync(source.fileno())
    return {'size': size, 'sha256': digest.hexdigest()}


def _entries(path, maximum, code):
    _directory_info(path, code)
    names = set()
    with os.scandir(path) as entries:
        for entry in entries:
            if len(names) == maximum:
                raise ApkgError(code)
            names.add(entry.name)
    return names


def _prepare_manifest(pending, source_sha256, report, *, sync=False):
    code = 'staging_io_error'
    if report['status'] != 'inspected' or report['package']['sha256'] != source_sha256:
        raise ApkgError(code)
    if _entries(pending, 3, code) != _ROOT_FILES | {'media'}:
        raise ApkgError(code)
    media = pending / 'media'
    media_report = report['media']
    has_index = media_report['indexStatus'] != 'index_missing'
    media_count = media_report['verifiedMembers']
    members = _entries(media, media_count + has_index, code)
    if ('index' in members) != has_index or len(members) != media_count + has_index:
        raise ApkgError(code)
    if any(not _DIGEST.fullmatch(name) for name in members - {'index'}):
        raise ApkgError(code)
    names = _ROOT_FILES | {f'media/{name}' for name in members}
    files = {name: _fingerprint(pending / name, code, sync=sync) for name in sorted(names)}
    if files['source.apkg']['sha256'] != source_sha256:
        raise ApkgError('source_hash_mismatch')
    return {'formatVersion': 1, 'adapterVersion': 1, 'report': report, 'files': files}


def _manifest_payload(manifest):
    return (json.dumps(manifest, ensure_ascii=True, indent=2, sort_keys=True) + '\n').encode('ascii')


def _verify_existing(final, manifest, payload):
    code = 'staging_conflict'
    try:
        _directory_info(final, code, private=True)
        if _entries(final, 4, code) != _ROOT_FILES | {'media', 'manifest.json'}:
            raise ApkgError(code)
        media_files = {name.removeprefix('media/') for name in manifest['files'] if name.startswith('media/')}
        if _entries(final / 'media', len(media_files), code) != media_files:
            raise ApkgError(code)
        with _bounded_file(final / 'manifest.json', code, size=len(payload)) as (source, size):
            if source.read(size + 1) != payload:
                raise ApkgError(code)
        for name, metadata in manifest['files'].items():
            if _fingerprint(final / name, code, size=metadata['size']) != metadata:
                raise ApkgError(code)
    except OSError:
        raise ApkgError(code) from None
    return 'already_staged'


def find_snapshot(profile_dir: Path, source_sha256: str) -> Path:
    if not _DIGEST.fullmatch(source_sha256):
        raise ApkgError('invalid_expected_sha256')
    try:
        profile = profile_dir.resolve(strict=True)
        _directory_info(profile, 'staging_conflict')
        path = profile
        for name in ('anki-staging', 'v1', source_sha256):
            path = path / name
            _directory_info(path, 'staging_conflict', private=True)
    except FileNotFoundError:
        raise ApkgError('staging_missing') from None
    except (OSError, RuntimeError):
        raise ApkgError('staging_conflict') from None
    return path


def copy_staged_source(final: Path, target: Path, source_sha256: str, max_bytes: int):
    code = 'staging_conflict'
    with target.open('xb') as destination:
        try:
            source = _fingerprint(final / 'source.apkg', code, maximum=max_bytes, destination=destination)
        except OSError:
            raise ApkgError(code) from None
        if source['sha256'] != source_sha256:
            raise ApkgError(code)


def verify_snapshot(final: Path, candidate: Path, source_sha256: str, report: dict) -> int:
    manifest = _prepare_manifest(candidate, source_sha256, report)
    _verify_existing(final, manifest, _manifest_payload(manifest))
    return manifest['adapterVersion']


def _rename_new_directory(pending, final):
    # POSIX rename() can replace an empty destination directory. Request an
    # exclusive rename so even a destination created after validation survives.
    if os.name == 'nt':
        pending.rename(final)
        return
    libc = ctypes.CDLL(None, use_errno=True)
    source, target = os.fsencode(pending), os.fsencode(final)
    if sys.platform.startswith('linux') and hasattr(libc, 'renameat2'):
        # AT_FDCWD, RENAME_NOREPLACE
        result = libc.renameat2(-100, source, -100, target, 1)
    elif sys.platform == 'darwin':
        result = libc.renamex_np(source, target, 4)  # RENAME_EXCL
    else:
        raise OSError(errno.ENOTSUP, 'exclusive directory rename is unavailable')
    if result:
        error = ctypes.get_errno()
        raise OSError(error, os.strerror(error))


def publish_snapshot(pending: Path, source_sha256: str, report: dict) -> str:
    if not _DIGEST.fullmatch(source_sha256):
        raise ApkgError('invalid_expected_sha256')
    try:
        _directory_info(pending.parent, 'staging_conflict', private=True)
        _directory_info(pending, 'staging_conflict', private=True)
        manifest = _prepare_manifest(pending, source_sha256, report, sync=True)
        payload = _manifest_payload(manifest)
        with (pending / 'manifest.json').open('xb') as output:
            output.write(payload)
            output.flush()
            os.fsync(output.fileno())
        _sync_directory(pending / 'media')
        _sync_directory(pending)
        final = pending.with_name(source_sha256)
        try:
            _rename_new_directory(pending, final)
        except OSError as error:
            # Windows can also surface an existing destination as PermissionError.
            if not isinstance(error, FileExistsError) and not os.path.lexists(final):
                raise
            status = _verify_existing(final, manifest, payload)
        else:
            status = 'staged'
        _sync_directory(final.parent)
        return status
    except OSError:
        raise ApkgError('staging_io_error') from None
