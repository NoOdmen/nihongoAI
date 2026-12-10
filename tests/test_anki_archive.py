import hashlib
import io
import stat
import struct
import subprocess
import tempfile
import unittest
import warnings
import zipfile
import zlib
from dataclasses import replace
from pathlib import Path
from unittest.mock import patch

from scripts.anki_archive import ApkgError, Limits, open_package


class PipeZip(io.BytesIO):
    def seek(self, *_):
        raise OSError("streaming write")


def zstd_frame(data):
    """One single-segment Zstandard frame containing a raw block."""
    return b"\x28\xb5\x2f\xfd\x20" + bytes([len(data)]) + ((len(data) << 3) | 1).to_bytes(3, "little") + data


class AnkiArchiveTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.directory = Path(self.temp.name)
        self.path = self.directory / "synthetic.apkg"

    def write_zip(self, *entries, compression=zipfile.ZIP_STORED):
        with zipfile.ZipFile(self.path, "w", compression=compression) as archive:
            for name, data in entries:
                archive.writestr(name, data)

    def assert_rejection(self, code, limits=Limits()):
        original = self.path.read_bytes()
        with self.assertRaises(ApkgError) as error:
            with open_package(self.path, limits):
                self.fail("invalid archive was opened")
        self.assertEqual(error.exception.code, code)
        self.assertEqual(self.path.read_bytes(), original)
        self.assertEqual(set(self.directory.iterdir()), {self.path})

    def test_selects_legacy_and_explicit_versions_and_hashes_source(self):
        for metadata, expected_version, collection in (
            (None, 2, "collection.anki21"),
            (b"\x08\x01", 1, "collection.anki2"),
            (b"\x08\x02", 2, "collection.anki21"),
        ):
            with self.subTest(metadata=metadata):
                entries = [("collection.anki2", b"anki2"), ("collection.anki21", b"anki21")]
                if metadata is not None:
                    entries.append(("meta", metadata))
                self.write_zip(*entries, compression=zipfile.ZIP_DEFLATED)
                original = self.path.read_bytes()
                with open_package(self.path) as package:
                    working = package._directory
                    self.assertTrue(working.is_dir())
                    self.assertEqual(package.version, expected_version)
                    self.assertEqual(package.collection_name, collection)
                    self.assertEqual(package.names, frozenset(name for name, _ in entries))
                    self.assertEqual(package.sha256, hashlib.sha256(original).hexdigest())
                    self.assertEqual(package.read_member(collection, limit=6), dict(entries)[collection])
                self.assertFalse(working.exists())
                self.assertEqual(self.path.read_bytes(), original)
                self.assertEqual(set(self.directory.iterdir()), {self.path})
        self.write_zip(("collection.anki2", b"legacy"))
        with open_package(self.path) as package:
            self.assertEqual(package.version, 1)

    def test_metadata_rejects_malformed_or_conflicting_selection(self):
        for metadata, code in (
            (b"", "invalid_meta"),
            (b"\x0a\x01\x01", "invalid_meta"),
            (b"\x08\x80", "invalid_meta"),
            (b"\x08\x01\x08\x02", "invalid_meta"),
            (b"\x08\x04", "unsupported_package_version"),
            (b"\x08\x02", "missing_collection"),
        ):
            with self.subTest(metadata=metadata):
                self.write_zip(("meta", metadata), ("collection.anki2", b"stub"))
                self.assert_rejection(code)
        self.write_zip(("collection.anki21b", b"unused"), ("collection.anki2", b"stub"))
        self.assert_rejection("missing_meta")
        self.write_zip(("meta", b"\x08\x03"), ("collection.anki21b", b"unused"))
        self.assert_rejection("missing_media_index")

    def test_limits_at_boundary_and_before_zipfile_opens(self):
        self.write_zip(("meta", b"\x08\x01"), ("collection.anki2", b"1234"), ("0", b"123"))
        raw = self.path.read_bytes()
        directory_size = struct.unpack_from("<L", raw, len(raw) - 10)[0]
        limits = Limits(
            max_zip_bytes=len(raw), max_members=3, max_central_directory_bytes=directory_size,
            max_zip_uncompressed_bytes=9, max_meta_bytes=2, max_decoded_bytes=7,
        )
        with open_package(self.path, limits) as package:
            self.assertEqual(package.read_member("collection.anki2", limit=4), b"1234")
            with self.assertRaisesRegex(ApkgError, "member_size_limit"):
                package.read_member("0", limit=2)
            self.assertEqual(package.read_member("0", limit=3), b"123")
            with self.assertRaisesRegex(ApkgError, "decoded_size_limit"):
                package.read_member("0", limit=3)
        with patch("scripts.anki_archive.zipfile.ZipFile", side_effect=AssertionError("preflight bypassed")):
            for options, code in (
                ({"max_zip_bytes": len(raw) - 1}, "zip_size_limit"),
                ({"max_members": 2}, "zip_directory_limit"),
                ({"max_central_directory_bytes": directory_size - 1}, "zip_directory_limit"),
                ({"max_zip_uncompressed_bytes": 8}, "zip_uncompressed_limit"),
            ):
                with self.subTest(options=options):
                    self.assert_rejection(code, replace(limits, **options))
            forged = bytearray(raw)
            struct.pack_into("<HH", forged, len(forged) - 14, 2, 2)
            self.path.write_bytes(forged)
            self.assert_rejection("zip_directory_limit", replace(limits, max_members=2))
            self.assert_rejection("invalid_zip", limits)
        self.path.write_bytes(raw)
        self.assert_rejection("meta_size_limit", replace(limits, max_meta_bytes=1))
        self.assert_rejection("timeout", replace(limits, timeout_seconds=0))

    def test_rejects_unsafe_zip_names_and_member_types(self):
        for name in ("../0", "C:0", "/0", "nested/0", "nested\\0", "00", "٠", "directory/"):
            with self.subTest(name=name):
                self.write_zip(("collection.anki2", b""), (name, b""))
                self.assert_rejection("invalid_zip_member")
        self.write_zip(("collection.anki2", b""), ("000", b"secret"))
        self.path.write_bytes(self.path.read_bytes().replace(b"000", b"0\x00x"))
        self.assert_rejection("invalid_zip_member")
        link = zipfile.ZipInfo("0")
        link.create_system = 3
        link.external_attr = (stat.S_IFLNK | 0o777) << 16
        self.write_zip(("collection.anki2", b""), (link, b"unused"))
        self.assert_rejection("invalid_zip_member")
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", UserWarning)
            self.write_zip(("collection.anki2", b""), ("0", b"one"), ("0", b"two"))
        self.assert_rejection("duplicate_zip_member")

    def test_rejects_encryption_unsupported_compression_and_zip64(self):
        self.write_zip(("collection.anki2", b""))
        raw = bytearray(self.path.read_bytes())
        start = raw.index(b"PK\x01\x02")
        raw[start + 8] |= 1
        self.path.write_bytes(raw)
        self.assert_rejection("encrypted_zip_member")
        self.write_zip(("collection.anki2", b""), compression=zipfile.ZIP_BZIP2)
        self.assert_rejection("unsupported_zip")
        with zipfile.ZipFile(self.path, "w") as archive:
            with archive.open("collection.anki2", "w", force_zip64=True) as member:
                member.write(b"synthetic")
        self.assert_rejection("unsupported_zip")

    def test_supports_descriptor_and_rejects_corruption_in_selected_member(self):
        pipe = PipeZip()
        with zipfile.ZipFile(pipe, "w", compression=zipfile.ZIP_DEFLATED) as archive:
            archive.writestr("collection.anki2", b"data descriptor")
        self.path.write_bytes(pipe.getvalue())
        with open_package(self.path) as package:
            self.assertEqual(package.read_member(package.collection_name, limit=32), b"data descriptor")

        self.write_zip(("collection.anki2", b"stub"), ("collection.anki21", b"some data"))
        raw = self.path.read_bytes().replace(b"some data", b"SOME DATA")
        self.path.write_bytes(raw)
        with self.assertRaisesRegex(ApkgError, "invalid_zip_member"):
            with open_package(self.path) as package:
                working = package._directory
                self.assertEqual(package.collection_name, "collection.anki21")
                package.read_member(package.collection_name, limit=9)
        self.assertFalse(working.exists())
        self.assertEqual(self.path.read_bytes(), raw)

    def test_rejects_deflate_truncation_and_tail_even_with_valid_crc(self):
        data = b"synthetic" * 32
        valid = zlib.compress(data, wbits=-15)
        for corrupted in (valid[:-1], valid + b"tail"):
            with self.subTest(corrupted=corrupted):
                class Compressor:
                    def compress(self, _):
                        return corrupted

                    def flush(self):
                        return b""

                with patch("zipfile._get_compressor", return_value=Compressor()):
                    self.write_zip(("collection.anki2", data), compression=zipfile.ZIP_DEFLATED)
                with open_package(self.path) as package:
                    with self.assertRaisesRegex(ApkgError, "invalid_zip_member"):
                        package.read_member(package.collection_name, limit=len(data))

    def test_deflate_rejects_bytes_hidden_past_declared_length(self):
        data = bytes(range(256)) * 300
        self.write_zip(("collection.anki2", data + b"hidden"), compression=zipfile.ZIP_DEFLATED)
        with open_package(self.path) as package:
            self.assertEqual(package.read_member(package.collection_name, limit=len(data) + 6), data + b"hidden")

        raw = bytearray(self.path.read_bytes())
        central_offset = raw.index(b"PK\x01\x02")
        for crc_offset, size_offset in ((14, 22), (central_offset + 16, central_offset + 24)):
            struct.pack_into("<L", raw, crc_offset, zlib.crc32(data))
            struct.pack_into("<L", raw, size_offset, len(data))
        self.path.write_bytes(raw)
        with open_package(self.path) as package:
            with self.assertRaisesRegex(ApkgError, "invalid_zip_member"):
                package.read_member(package.collection_name, limit=len(data))

    def test_reads_modern_and_empty_zstd_members_and_rejects_limit(self):
        self.write_zip(
            ("meta", b"\x08\x03"), ("collection.anki2", b"stub"), ("collection.anki21b", zstd_frame(b"four")),
            ("media", zstd_frame(b"")), ("0", zstd_frame(b"a")),
        )
        with open_package(self.path, Limits(max_decoded_bytes=4)) as package:
            self.assertEqual(package.version, 3)
            self.assertEqual(package.collection_name, "collection.anki21b")
            with self.assertRaisesRegex(ApkgError, "member_size_limit"):
                package.read_member(package.collection_name, limit=3, zstd=True)
            self.assertEqual(package.read_member(package.collection_name, limit=4, zstd=True), b"four")
            self.assertEqual(package.read_member("media", limit=1, zstd=True), b"")
            with self.assertRaisesRegex(ApkgError, "decoded_size_limit"):
                package.read_member("0", limit=1, zstd=True)
            self.assertEqual([path.name for path in package._directory.iterdir()], ["package.zip"])

    def test_zstd_process_timeout_cleans_both_temporary_directories(self):
        self.write_zip(("meta", b"\x08\x03"), ("collection.anki21b", b"frame"), ("media", b""))
        original = self.path.read_bytes()
        working = None

        def fake_process(arguments, **settings):
            nonlocal working
            working = settings["cwd"]
            compressed, decoded = map(Path, arguments[2:4])
            self.assertEqual(compressed.parent, working)
            self.assertEqual(decoded.parent, working)
            self.assertEqual(compressed.read_bytes(), b"frame")
            self.assertFalse(decoded.exists())
            self.assertEqual(settings["stderr"], subprocess.DEVNULL)
            self.assertGreater(settings["timeout"], 0)
            decoded.write_bytes(b"partial")
            raise subprocess.TimeoutExpired(arguments, settings["timeout"], stderr="private arguments")

        with patch("scripts.anki_archive.subprocess.run", side_effect=fake_process):
            with self.assertRaisesRegex(ApkgError, "^timeout$"):
                with open_package(self.path) as package:
                    package.read_member(package.collection_name, limit=8, zstd=True)
        self.assertFalse(working.exists())
        self.assertFalse(working.parent.exists())
        self.assertEqual(self.path.read_bytes(), original)

    def test_rejects_source_modified_during_usage_and_colpkg(self):
        self.write_zip(("collection.anki2", b""))
        with self.assertRaisesRegex(ApkgError, "source_changed"):
            with open_package(self.path) as package:
                working = package._directory
                self.path.write_bytes(b"changed")
        self.assertFalse(working.exists())
        with self.assertRaisesRegex(ApkgError, "unsupported_package_extension"):
            with open_package(self.path.with_suffix(".colpkg")):
                self.fail("wrong package extension was accepted")
