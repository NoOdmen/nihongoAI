"""Verify the APKG media index and compare it with static sound references."""

import hashlib
import json
import re
import unicodedata
from collections import Counter

from anki_archive import ApkgError
from anki_proto import ProtoError, iter_fields

_MEDIA_ID = re.compile(r'0|[1-9][0-9]*', re.ASCII)


def _is_media_id(value):
    return isinstance(value, str) and _MEDIA_ID.fullmatch(value) is not None


def _valid_name(name):
    if not isinstance(name, str) or name in ('', '.', '..'):
        raise ApkgError('invalid_media_name')
    if any(char in '/\\:' or unicodedata.category(char) in ('Cc', 'Cs') for char in name):
        raise ApkgError('invalid_media_name')
    if len(name.encode('utf-8')) > 255:
        raise ApkgError('invalid_media_name')
    return name


def _distinct_pairs(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ApkgError('duplicate_media_index')
        result[key] = value
    return result


def _legacy_manifest(data):
    try:
        decoded = json.loads(data.decode('utf-8'), object_pairs_hook=_distinct_pairs)
    except ApkgError:
        raise
    except (UnicodeError, ValueError, RecursionError):
        raise ApkgError('invalid_media_index') from None
    if not isinstance(decoded, dict) or not all(_is_media_id(key) for key in decoded):
        raise ApkgError('invalid_media_index')
    return {key: (_valid_name(name), None, None) for key, name in decoded.items()}


def _modern_manifest(data, maximum):
    manifest = {}
    try:
        for field, wire, entry in iter_fields(data):
            if field != 1 or wire != 2 or len(manifest) >= maximum:
                raise ApkgError('invalid_media_index')
            parts = {}
            for number, field_wire, value in iter_fields(entry):
                if number == 255:
                    raise ApkgError('unsupported_media_index')
                if number in parts or field_wire != {1: 2, 2: 0, 3: 2}.get(number):
                    raise ApkgError('invalid_media_index')
                parts[number] = value
            if 1 not in parts or 3 not in parts or len(parts[3]) != 20 or parts.get(2, 0) > 0xffffffff:
                raise ApkgError('invalid_media_index')
            name = _valid_name(parts[1].decode('utf-8'))
            manifest[str(len(manifest))] = (name, parts.get(2, 0), parts[3])
    except (UnicodeError, ProtoError):
        raise ApkgError('invalid_media_index') from None
    return manifest


def _fold(name):
    return unicodedata.normalize('NFC', name).casefold()


def inspect_media(package, sound_names, limits, save_media=None):
    modern = package.version == 3
    members = {name for name in package.names if _is_media_id(name)}
    manifest = {}
    index = None
    if 'media' not in package.names:
        if modern or members:
            raise ApkgError('missing_media_index')
        index_status = 'index_missing'
    else:
        index = package.read_member('media', limit=limits.max_media_index_bytes, zstd=modern)
        manifest = _modern_manifest(index, limits.max_members) if modern else _legacy_manifest(index)
        index_status = 'present' if manifest else 'empty'
    if members != manifest.keys():
        raise ApkgError('media_members_mismatch')
    if save_media is not None and index is not None:
        save_media('media', index)
    del index

    media_bytes = 0
    for member, (_, expected_size, expected_hash) in manifest.items():
        if modern and expected_size > limits.max_media_bytes:
            raise ApkgError('media_size_limit')
        content = package.read_member(member, limit=limits.max_media_bytes, zstd=modern)
        if modern and (
            len(content) != expected_size or hashlib.sha1(content, usedforsecurity=False).digest() != expected_hash
        ):
            raise ApkgError('media_integrity_mismatch')
        media_bytes += len(content)
        if save_media is not None:
            save_media(member, content)
        del content

    names = Counter(_fold(name) for name, _, _ in manifest.values())
    return {
        'indexStatus': index_status,
        'expectedMembers': len(manifest),
        'foundMembers': len(members),
        'verifiedMembers': len(manifest),
        'verifiedBytes': media_bytes,
        'ambiguousNames': sum(count > 1 for count in names.values()),
        'uniqueSoundNames': len(sound_names),
        'missingSoundNames': sum(_fold(name) not in names for name in sound_names),
        'ambiguousSoundNames': sum(names[_fold(name)] > 1 for name in sound_names),
        'referenceScope': 'notes_sound_tags',
    }
