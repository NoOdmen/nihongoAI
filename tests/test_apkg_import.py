import hashlib
import json
import tempfile
import subprocess
import unittest
import zipfile
from pathlib import Path
from content_engine.import_apkg import inspect_media, parse_modern_index
from content_engine.inventory import digest

def varint(n):
    out=bytearray()
    while n>127: out.append((n&127)|128); n>>=7
    out.append(n); return bytes(out)
def field(n,data): return varint(n*8+2)+varint(len(data))+data

class ApkgMediaTests(unittest.TestCase):
    def test_modern_index_and_truncation(self):
        blob=field(1,b'example.png')+bytes([16])+varint(5)+field(3,hashlib.sha1(b'hello').digest())
        result=parse_modern_index(field(1,blob))
        self.assertEqual(result[0]['size'],5); self.assertEqual(result[0]['member'],'0')
        with self.assertRaises(ValueError): parse_modern_index(field(1,blob)[:-1])
        with self.assertRaises(ValueError): parse_modern_index(field(1,blob+field(1,b'duplicate')))
    def test_modern_compressed_media_integrity(self):
        with tempfile.TemporaryDirectory() as d:
            path=Path(d)/'deck.apkg'; media=b'hello'
            entry=field(1,b'sample.png')+bytes([16])+varint(len(media))+field(3,hashlib.sha1(media).digest())
            index=field(1,entry)
            def compress(data):
                return subprocess.run(['node','--input-type=module','-e',"import { zstdCompressSync } from 'node:zlib'; const a=[]; for await (const c of process.stdin) a.push(c); process.stdout.write(zstdCompressSync(Buffer.concat(a)));"],input=data,stdout=subprocess.PIPE,check=True).stdout
            with zipfile.ZipFile(path,'w') as z: z.writestr('media',compress(index)); z.writestr('0',compress(media))
            self.assertEqual(inspect_media(path)['format'],'modern')
            with zipfile.ZipFile(path,'w') as z: z.writestr('media',compress(index)); z.writestr('0',compress(b'wrong'))
            with self.assertRaises(ValueError): inspect_media(path)
    def test_legacy_mapping_and_no_mutation(self):
        with tempfile.TemporaryDirectory() as d:
            path=Path(d)/'deck.apkg'
            with zipfile.ZipFile(path,'w') as z:
                z.writestr('media',json.dumps({'0':'sample.png'})); z.writestr('0',b'hello')
            before=digest(path); result=inspect_media(path)
            self.assertEqual(result,{'format':'legacy','media':[{'member':'0','name':'sample.png'}]})
            self.assertEqual(digest(path),before)
            with zipfile.ZipFile(path,'a') as z: z.writestr('1',b'extra')
            with self.assertRaises(ValueError): inspect_media(path)
    def test_unsafe_archives_and_duplicate_json(self):
        with tempfile.TemporaryDirectory() as d:
            path=Path(d)/'deck.apkg'
            with zipfile.ZipFile(path,'w') as z: z.writestr('../outside','x'); z.writestr('media','{}')
            with self.assertRaises(ValueError): inspect_media(path)
            with zipfile.ZipFile(path,'w') as z: z.writestr('media','{"0":"a","0":"b"}'); z.writestr('0','x')
            with self.assertRaises(ValueError): inspect_media(path)

if __name__=='__main__': unittest.main()
