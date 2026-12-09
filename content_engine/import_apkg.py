"""Validate APKG media indexes and payloads; this is not a collection import."""
import hashlib
import json
import re
import subprocess
import tempfile
import zipfile
from pathlib import Path
from .inventory import ROOT, archive_entries

MAX_INDEX = 8 * 1024 * 1024
MAX_MEDIA = 128 * 1024 * 1024

def _varint(data, pos):
    value = 0
    for shift in range(0, 70, 7):
        if pos >= len(data): raise ValueError('Оборванный protobuf')
        byte = data[pos]; pos += 1
        if shift == 63 and byte > 1: raise ValueError('Переполнение protobuf')
        value |= (byte & 127) << shift
        if byte < 128: return value, pos
    raise ValueError('Переполнение protobuf')

def _fields(data):
    pos = 0
    while pos < len(data):
        tag, pos = _varint(data, pos); number, wire = tag >> 3, tag & 7
        if not number: raise ValueError('Неверное поле protobuf')
        if wire == 0: value, pos = _varint(data, pos)
        elif wire == 2:
            length, pos = _varint(data, pos)
            if length > len(data)-pos: raise ValueError('Оборванное поле protobuf')
            value = data[pos:pos+length]; pos += length
        else: raise ValueError('Неподдерживаемое поле protobuf')
        yield number, wire, value

def parse_modern_index(data):
    if len(data) > MAX_INDEX: raise ValueError('Слишком большой медиа-индекс')
    result=[]
    for number, wire, entry in _fields(data):
        if (number,wire)!=(1,2): raise ValueError('Неизвестная схема медиа-индекса')
        values={}
        for field, kind, value in _fields(entry):
            if field in values or (field,kind) not in ((1,2),(2,0),(3,2)): raise ValueError('Неизвестная схема медиа-записи')
            values[field]=value
        if set(values)!={1,2,3} or len(values[3])!=20 or values[2]>MAX_MEDIA: raise ValueError('Неверная медиа-запись')
        result.append(dict(member=str(len(result)),name=values[1].decode('utf-8'),size=values[2],sha1=values[3].hex()))
    return result

def parse_legacy_index(data):
    if len(data)>MAX_INDEX: raise ValueError('Слишком большой медиа-индекс')
    def pairs(items):
        result={}
        for key,value in items:
            if key in result: raise ValueError('Повтор медиа-индекса')
            result[key]=value
        return result
    mapping=json.loads(data.decode('utf-8'),object_pairs_hook=pairs)
    if not isinstance(mapping,dict): raise ValueError('Неверный медиа-индекс')
    if any(not re.fullmatch(r'0|[1-9][0-9]*',k) or not isinstance(v,str) for k,v in mapping.items()): raise ValueError('Неверная медиа-запись')
    return [dict(member=k,name=v) for k,v in sorted(mapping.items(),key=lambda x:int(x[0]))]

def _decompress(data, tmp):
    source=tmp/'compressed'; output=tmp/'decoded'
    source.write_bytes(data)
    subprocess.run(['node',str(ROOT/'scripts/decompress-zstd.mjs'),str(source),str(output)],check=True,capture_output=True,timeout=30)
    return output.read_bytes()

def inspect_media(path):
    """Return validated mapping; never write into or modify the original archive."""
    with zipfile.ZipFile(path) as archive, tempfile.TemporaryDirectory(prefix='nihongo-media-') as name:
        entries=archive_entries(archive); names={i.filename for i in entries}; tmp=Path(name)
        if 'media' not in names: raise ValueError('Нет медиа-индекса')
        index=archive.read('media'); modern=index.startswith(bytes.fromhex('28b52ffd'))
        mapping=parse_modern_index(_decompress(index,tmp)) if modern else parse_legacy_index(index)
        actual={n for n in names if re.fullmatch(r'0|[1-9][0-9]*',n)}
        expected={row['member'] for row in mapping}
        if actual!=expected: raise ValueError('Медиа-индекс не совпадает с архивом')
        for row in mapping:
            raw=archive.read(row['member'])
            data=_decompress(raw,tmp) if modern else raw
            if len(data)>MAX_MEDIA: raise ValueError('Слишком большой медиафайл')
            if modern and (len(data)!=row['size'] or hashlib.sha1(data).hexdigest()!=row['sha1']): raise ValueError('Медиафайл не совпадает с индексом')
        return dict(format='modern' if modern else 'legacy',media=mapping)
