"""Read an isolated, bounded snapshot of an Anki package."""

import copy
import hashlib
import io
import os
import re
import stat
import struct
import subprocess
import tempfile
import time
import zipfile
import zlib
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path

if __package__:
    from .anki_proto import ProtoError, iter_fields
else:
    from anki_proto import ProtoError, iter_fields


MIB = 1024 * 1024
CHUNK_SIZE = 64 * 1024
COLLECTIONS = {1: "collection.anki2", 2: "collection.anki21", 3: "collection.anki21b"}
SERVICE_NAMES = frozenset(("meta", "media", *COLLECTIONS.values()))
MEDIA_NAME = re.compile(rb"(?:0|[1-9][0-9]*)")
END = struct.Struct("<4s4H2LH")
CENTRAL = struct.Struct("<4s6H3L5H2L")
LOCAL = struct.Struct("<4s5H3L2H")
DESCRIPTOR = struct.Struct("<3L")
ZSTD_HELPER = Path(__file__).with_name("anki-zstd.mjs").resolve()


class ApkgError(ValueError):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


@dataclass(frozen=True)
class Limits:
    max_zip_bytes: int = 384 * MIB
    max_central_directory_bytes: int = 8 * MIB
    max_members: int = 16_000
    max_zip_uncompressed_bytes: int = 384 * MIB
    max_meta_bytes: int = 4096
    max_collection_bytes: int = 128 * MIB
    max_media_index_bytes: int = 8 * MIB
    max_media_bytes: int = 128 * MIB
    max_decoded_bytes: int = 512 * MIB
    timeout_seconds: float = 60


def _remaining_time(deadline):
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise ApkgError("timeout")
    return remaining


def _reject_zip64(extra):
    offset = 0
    while offset < len(extra):
        if offset + 4 > len(extra):
            raise ApkgError("invalid_zip")
        kind, size = struct.unpack_from("<HH", extra, offset)
        offset += 4 + size
        if offset > len(extra):
            raise ApkgError("invalid_zip")
        if kind == 1:
            raise ApkgError("unsupported_zip")


def _preflight(snapshot, size, limits, deadline):
    tail_size = min(size, END.size + 65_535)
    snapshot.seek(size - tail_size)
    tail = snapshot.read(tail_size)
    end_index = tail.rfind(b"PK\x05\x06")
    if end_index < 0 or len(tail) - end_index < END.size:
        raise ApkgError("invalid_zip")
    _, disk, central_disk, disk_count, count, central_size, central_offset, comment = END.unpack_from(tail, end_index)
    end_offset = size - tail_size + end_index
    if end_index + END.size + comment != len(tail):
        raise ApkgError("invalid_zip")
    if disk or central_disk or disk_count != count or count == 0xFFFF or 0xFFFFFFFF in (central_size, central_offset):
        raise ApkgError("unsupported_zip")
    if end_offset >= 20:
        snapshot.seek(end_offset - 20)
        if snapshot.read(4) == b"PK\x06\x07":
            raise ApkgError("unsupported_zip")
    if count > limits.max_members or central_size > limits.max_central_directory_bytes:
        raise ApkgError("zip_directory_limit")
    if central_offset + central_size != end_offset:
        raise ApkgError("invalid_zip")

    snapshot.seek(central_offset)
    central = snapshot.read(central_size)
    names = set()
    total = 0
    offset = 0
    while offset < central_size:
        _remaining_time(deadline)
        if len(names) >= limits.max_members:
            raise ApkgError("zip_directory_limit")
        if offset + CENTRAL.size > len(central):
            raise ApkgError("invalid_zip")
        (
            signature, _, _, flags, method, _, _, _, compressed_size, member_size,
            name_size, extra_size, comment_size, member_disk, _, attrs, header_offset,
        ) = CENTRAL.unpack_from(central, offset)
        offset += CENTRAL.size
        name_end = offset + name_size
        extra_end = name_end + extra_size
        entry_end = extra_end + comment_size
        if signature != b"PK\x01\x02" or entry_end > len(central):
            raise ApkgError("invalid_zip")
        if member_disk or 0xFFFFFFFF in (compressed_size, member_size, header_offset):
            raise ApkgError("unsupported_zip")
        _reject_zip64(central[name_end:extra_end])
        if flags & 0x2041:
            raise ApkgError("encrypted_zip_member")
        if flags & ~0x080E or method not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED):
            raise ApkgError("unsupported_zip")
        if attrs & 0x10 or stat.S_IFMT(attrs >> 16) not in (0, stat.S_IFREG):
            raise ApkgError("invalid_zip_member")
        raw_name = central[offset:name_end]
        if not raw_name.isascii():
            raise ApkgError("invalid_zip_member")
        name = raw_name.decode("ascii")
        if name not in SERVICE_NAMES and not MEDIA_NAME.fullmatch(raw_name):
            raise ApkgError("invalid_zip_member")
        if name in names:
            raise ApkgError("duplicate_zip_member")
        names.add(name)
        total += member_size
        if total > limits.max_zip_uncompressed_bytes:
            raise ApkgError("zip_uncompressed_limit")
        offset = entry_end
    if len(names) != count:
        raise ApkgError("invalid_zip")
    return central_offset, frozenset(names)


def _validate_local_headers(snapshot, members, central_offset, deadline):
    # Confirm that offsets, names and sizes agree at both ZIP layers. This also
    # detects overlaps and local ZIP64 extra fields on unread service members.
    end_of_data = central_offset
    for info in sorted(members, key=lambda member: member.header_offset, reverse=True):
        _remaining_time(deadline)
        if info.header_offset < 0 or info.header_offset + LOCAL.size > end_of_data:
            raise ApkgError("invalid_zip")
        snapshot.seek(info.header_offset)
        signature, _, flags, method, _, _, crc, compressed, size, name_size, extra_size = LOCAL.unpack(snapshot.read(LOCAL.size))
        data_end = info.header_offset + LOCAL.size + name_size + extra_size + info.compress_size
        if signature != b"PK\x03\x04" or flags != info.flag_bits or method != info.compress_type or data_end > end_of_data:
            raise ApkgError("invalid_zip")
        if 0xFFFFFFFF in (compressed, size):
            raise ApkgError("unsupported_zip")
        if snapshot.read(name_size) != info.orig_filename.encode("ascii"):
            raise ApkgError("invalid_zip_member")
        _reject_zip64(snapshot.read(extra_size))
        expected = (info.CRC, info.compress_size, info.file_size)
        if flags & 8:
            if any(actual not in (0, value) for actual, value in zip((crc, compressed, size), expected)):
                raise ApkgError("invalid_zip")
            snapshot.seek(data_end)
            record = snapshot.read(min(DESCRIPTOR.size + 4, end_of_data - data_end))
            plain = DESCRIPTOR.pack(*expected)
            if record not in (plain, b"PK\x07\x08" + plain) or data_end + len(record) != end_of_data:
                raise ApkgError("invalid_zip")
        elif (crc, compressed, size) != expected or data_end != end_of_data:
            raise ApkgError("invalid_zip")
        if method == zipfile.ZIP_STORED and info.compress_size != info.file_size:
            raise ApkgError("invalid_zip")
        end_of_data = info.header_offset
    if end_of_data != 0:
        raise ApkgError("invalid_zip")


def _source_signature(info):
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns


def _check_source(path, source, expected):
    try:
        actual = _source_signature(os.fstat(source.fileno()))
        # On Windows Python 3.12 can report the creation time from stat() and
        # the change time from fstat(). Compare like-for-like handles.
        with open(path, "rb", opener=_read_only_fd) as named_source:
            named = _source_signature(os.fstat(named_source.fileno()))
    except OSError:
        raise ApkgError("source_changed") from None
    if actual != expected or named != expected:
        raise ApkgError("source_changed")


def _copy_source(source, snapshot, limit, deadline):
    digest = hashlib.sha256()
    size = 0
    while chunk := source.read(CHUNK_SIZE):
        _remaining_time(deadline)
        size += len(chunk)
        if size > limit:
            raise ApkgError("zip_size_limit")
        digest.update(chunk)
        if snapshot is not None:
            snapshot.write(chunk)
    if snapshot is not None:
        snapshot.flush()
    return size, digest.hexdigest()


def _drain(source, sink, limit, deadline, error_code):
    total = 0
    while chunk := source.read(min(CHUNK_SIZE, limit - total + 1)):
        _remaining_time(deadline)
        total += len(chunk)
        if total > limit:
            raise ApkgError(error_code)
        sink.write(chunk)
    return total


class Package:
    def __init__(self, archive, snapshot, directory, names, sha256, limits, deadline):
        self._archive = archive
        self._snapshot = snapshot
        self._directory = directory
        self._limits = limits
        self._deadline = deadline
        self._decoded_bytes = 0
        self.names = names
        self.sha256 = sha256
        self.version = self._read_version()
        self.collection_name = COLLECTIONS[self.version]
        if self.collection_name not in names:
            raise ApkgError("missing_collection")
        if self.version == 3 and "media" not in names:
            raise ApkgError("missing_media_index")

    @property
    def limits(self):
        return self._limits

    def copy_original_to(self, target: Path) -> int:
        """Copy the same source bytes that were hashed when opening the package."""
        _remaining_time(self._deadline)
        self._snapshot.seek(0)
        with target.open("xb") as output:
            size, digest = _copy_source(self._snapshot, output, self._limits.max_zip_bytes, self._deadline)
            if digest != self.sha256:
                raise ApkgError("source_changed")
        _remaining_time(self._deadline)
        return size

    def _read_version(self):
        if "meta" not in self.names:
            if COLLECTIONS[3] in self.names:
                raise ApkgError("missing_meta")
            return 2 if COLLECTIONS[2] in self.names else 1
        data = io.BytesIO()
        self._read_zip_member("meta", data, self._limits.max_meta_bytes, "meta_size_limit")
        try:
            versions = [(wire, value) for number, wire, value in iter_fields(data.getvalue()) if number == 1]
        except ProtoError:
            raise ApkgError("invalid_meta") from None
        if len(versions) != 1 or versions[0][0] != 0:
            raise ApkgError("invalid_meta")
        version = versions[0][1]
        if version not in COLLECTIONS:
            raise ApkgError("unsupported_package_version")
        return version

    def _read_zip_member(self, name, sink, limit, error_code):
        info = self._archive.getinfo(name)
        if info.file_size > limit:
            raise ApkgError(error_code)
        stream_info = copy.copy(info)
        # ZipExtFile truncates output at the declared length. Permit one more
        # byte so a forged declaration cannot hide additional inflated data.
        stream_info.file_size += 1
        try:
            with self._archive.open(stream_info) as source:
                actual = _drain(source, sink, info.file_size, self._deadline, "invalid_zip_member")
                if actual != info.file_size:
                    raise ApkgError("invalid_zip_member")
                if info.compress_type == zipfile.ZIP_DEFLATED:
                    # The CRC and length can both match a stream missing its
                    # final DEFLATE marker. Python 3.12 exposes the underlying
                    # inflater state through ZipExtFile.
                    inflater = source._decompressor
                    if not inflater.eof or inflater.unused_data or source._compress_left:
                        raise ApkgError("invalid_zip_member")
        except (EOFError, NotImplementedError, RuntimeError, zipfile.BadZipFile, zlib.error):
            raise ApkgError("invalid_zip_member") from None

    def _read_zstd_member(self, name, limit, error_code):
        with tempfile.TemporaryDirectory(prefix="zstd-", dir=self._directory) as work_dir:
            work = Path(work_dir)
            if work.resolve() != work or work.parent != self._directory:
                raise ApkgError("archive_io_error")
            compressed = work / "frame.zst"
            decoded = work / "decoded.bin"
            with compressed.open("xb") as sink:
                self._read_zip_member(name, sink, self._limits.max_zip_uncompressed_bytes, "zip_uncompressed_limit")
            if compressed.resolve() != compressed or not stat.S_ISREG(compressed.lstat().st_mode):
                raise ApkgError("archive_io_error")
            try:
                result = subprocess.run(
                    ["node", str(ZSTD_HELPER), str(compressed), str(decoded), str(limit)],
                    stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                    cwd=work, timeout=_remaining_time(self._deadline), check=False,
                )
            except subprocess.TimeoutExpired:
                raise ApkgError("timeout") from None
            except OSError:
                raise ApkgError("zstd_unavailable") from None
            if result.returncode == 4:
                raise ApkgError(error_code)
            if result.returncode != 0:
                raise ApkgError("invalid_zstd")
            if decoded.resolve() != decoded or not stat.S_ISREG(decoded.lstat().st_mode):
                raise ApkgError("invalid_zstd")
            result_bytes = io.BytesIO()
            with decoded.open("rb") as source:
                _drain(source, result_bytes, limit, self._deadline, error_code)
            return result_bytes.getvalue()

    def read_member(self, name: str, *, limit: int, zstd: bool = False) -> bytes:
        _remaining_time(self._deadline)
        if name not in self.names:
            raise ApkgError("missing_zip_member")
        remaining = self._limits.max_decoded_bytes - self._decoded_bytes
        error_code = "decoded_size_limit" if remaining < limit else "member_size_limit"
        effective_limit = min(limit, remaining)
        if effective_limit < 0:
            raise ApkgError(error_code)
        try:
            if zstd:
                data = self._read_zstd_member(name, effective_limit, error_code)
            else:
                output = io.BytesIO()
                self._read_zip_member(name, output, effective_limit, error_code)
                data = output.getvalue()
        except OSError:
            raise ApkgError("archive_io_error") from None
        self._decoded_bytes += len(data)
        return data


def _read_only_fd(path, flags):
    # O_NONBLOCK prevents waiting on a named pipe before checking its type.
    return os.open(path, flags | getattr(os, "O_NONBLOCK", 0))


@contextmanager
def open_package(path, limits=Limits()):
    source_path = Path(path).absolute()
    if source_path.suffix.casefold() != ".apkg":
        raise ApkgError("unsupported_package_extension")
    deadline = time.monotonic() + limits.timeout_seconds
    try:
        source = open(source_path, "rb", opener=_read_only_fd)
    except OSError:
        raise ApkgError("source_unreadable") from None
    with source:
        source_stat = os.fstat(source.fileno())
        if not stat.S_ISREG(source_stat.st_mode):
            raise ApkgError("source_unreadable")
        if source_stat.st_size > limits.max_zip_bytes:
            raise ApkgError("zip_size_limit")
        expected = _source_signature(source_stat)
        with tempfile.TemporaryDirectory(prefix="nihongo-anki-") as temp_dir:
            directory = Path(temp_dir).resolve()
            with (directory / "package.zip").open("x+b") as snapshot:
                try:
                    size, sha256 = _copy_source(source, snapshot, limits.max_zip_bytes, deadline)
                    if size != source_stat.st_size:
                        raise ApkgError("source_changed")
                    _check_source(source_path, source, expected)
                    offset, names = _preflight(snapshot, size, limits, deadline)
                    archive = zipfile.ZipFile(snapshot)
                except (OSError, EOFError, struct.error, zipfile.BadZipFile, UnicodeError, NotImplementedError):
                    raise ApkgError("invalid_zip") from None
                with archive:
                    members = archive.infolist()
                    if len(members) != len(names) or {member.orig_filename for member in members} != names:
                        raise ApkgError("invalid_zip")
                    _validate_local_headers(snapshot, members, offset, deadline)
                    yield Package(archive, snapshot, directory, names, sha256, limits, deadline)
                    _check_source(source_path, source, expected)
                    source.seek(0)
                    final_size, final_hash = _copy_source(source, None, limits.max_zip_bytes, deadline)
                    if final_size != size or final_hash != sha256:
                        raise ApkgError("source_changed")
                    _check_source(source_path, source, expected)
                    _remaining_time(deadline)
