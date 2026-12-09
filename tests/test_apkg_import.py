import hashlib
import json
import sqlite3
import tempfile
import subprocess
import unittest
import zipfile
from pathlib import Path
from content_engine.import_apkg import inspect_media, parse_modern_index, import_collection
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
    def test_collection_dry_run_atomic_and_idempotent(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d); source=root/'source.sqlite'; target=root/'private.sqlite'; archive=root/'deck.apkg'
            db=sqlite3.connect(source)
            db.executescript("""CREATE TABLE notes(id INTEGER PRIMARY KEY,mid INTEGER,flds TEXT,tags TEXT);
            CREATE TABLE cards(id INTEGER PRIMARY KEY,nid INTEGER,did INTEGER);
            CREATE TABLE revlog(id INTEGER PRIMARY KEY,cid INTEGER);
            CREATE TABLE decks(id INTEGER PRIMARY KEY,name TEXT);
            CREATE TABLE notetypes(id INTEGER PRIMARY KEY);
            CREATE TABLE fields(ntid INTEGER,ord INTEGER,name TEXT);
            CREATE TABLE templates(ntid INTEGER,ord INTEGER,name TEXT);
            INSERT INTO notes VALUES(1,2,'front','tag'); INSERT INTO cards VALUES(3,1,4);
            INSERT INTO revlog VALUES(5,3); INSERT INTO decks VALUES(4,'deck');"""); db.commit(); db.close()
            def compress(data):
                return subprocess.run(['node','--input-type=module','-e',"import { zstdCompressSync } from 'node:zlib'; const a=[]; for await (const c of process.stdin) a.push(c); process.stdout.write(zstdCompressSync(Buffer.concat(a)));"],input=data,stdout=subprocess.PIPE,check=True).stdout
            with zipfile.ZipFile(archive,'w') as z: z.writestr('media',compress(b'')); z.writestr('collection.anki21b',compress(source.read_bytes()))
            before=digest(archive); self.assertEqual(import_collection(archive,target)['status'],'dry_run'); self.assertFalse(target.exists())
            self.assertEqual(import_collection(archive,target,False)['status'],'imported')
            self.assertEqual(import_collection(archive,target,False)['status'],'skipped'); self.assertEqual(before,digest(archive))
            db=sqlite3.connect(target); rows=db.execute('SELECT collection FROM apkg_imports').fetchall(); db.close()
            self.assertEqual(len(rows),1); recovered=root/'recovered.sqlite'; recovered.write_bytes(rows[0][0])
            db=sqlite3.connect(recovered); self.assertEqual(db.execute('SELECT id,cid FROM revlog').fetchall(),[(5,3)]); db.close()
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
