import json
import io
from contextlib import redirect_stdout
import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from content_engine.anki_media_map import map_note_audio, main

class AnkiMediaMapTests(unittest.TestCase):
    def test_exact_note_mapping_and_unmatched_references(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d);source=root/'source';stage=root/'stage';sha='a'*64
            with closing(sqlite3.connect(source)) as db:
                db.execute('CREATE TABLE notes(id INTEGER PRIMARY KEY,flds TEXT)')
                db.execute('INSERT INTO notes VALUES(?,?)',(9007199254740993,'[sound:cat.mp3] [sound:cat.mp3] [sound:missing.wav] [sound:../bad.mp3]'))
                db.execute('INSERT INTO notes VALUES(?,?)',(2,'[sound:cat.mp3] [sound:picture.svg]'));db.commit()
            with closing(sqlite3.connect(stage)) as db:
                db.executescript('CREATE TABLE apkg_imports(sha256 TEXT,collection BLOB);CREATE TABLE apkg_media(sha256 TEXT,member TEXT,name TEXT,size INTEGER,digest TEXT);')
                db.execute('INSERT INTO apkg_imports VALUES(?,?)',(sha,source.read_bytes()))
                db.execute('INSERT INTO apkg_media VALUES(?,?,?,?,?)',(sha,'7','cat.mp3',100,'b'*40));db.commit()
            result=map_note_audio(stage,sha)
            self.assertEqual(result['summary'],{'linked':2,'missing':1,'unsupported':2,'referenced_notes':2,'media_entries':1,'audio_entries':1})
            self.assertEqual([x['note_id'] for x in result['links']],['2','9007199254740993'])
            self.assertTrue(all(x['member']=='7' and x['filename']=='cat.mp3' and x['source_sha256']==sha for x in result['links']))
            with self.assertRaises(ValueError):map_note_audio(stage,'../bad')
            with closing(sqlite3.connect(stage)) as db:
                db.execute('INSERT INTO apkg_media VALUES(?,?,?,?,?)',(sha,'8','cat.mp3',1,'c'*40));db.commit()
            with self.assertRaises(ValueError):map_note_audio(stage,sha)

    def test_cli_counts_only_by_default_and_explicit_private_audit(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d); source=root/'source';stage=root/'apkg-staging.sqlite';sha='a'*64
            with closing(sqlite3.connect(source)) as db:
                db.execute('CREATE TABLE notes(id INTEGER PRIMARY KEY,flds TEXT)');db.execute('INSERT INTO notes VALUES(?,?)',(123456789,'[sound:private.mp3]'));db.commit()
            with closing(sqlite3.connect(stage)) as db:
                db.executescript('CREATE TABLE apkg_imports(sha256 TEXT,collection BLOB);CREATE TABLE apkg_media(sha256 TEXT,member TEXT,name TEXT,size INTEGER,digest TEXT);')
                db.execute('INSERT INTO apkg_imports VALUES(?,?)',(sha,source.read_bytes()));db.execute('INSERT INTO apkg_media VALUES(?,?,?,?,?)',(sha,'1','private.mp3',1,'b'*40));db.commit()
            before=stage.read_bytes();output=io.StringIO()
            with redirect_stdout(output):self.assertEqual(main([],data_root=root),0)
            self.assertNotIn('private.mp3',output.getvalue());self.assertNotIn('123456789',output.getvalue())
            self.assertFalse((root/'anki-media-map.json').exists())
            with redirect_stdout(io.StringIO()):self.assertEqual(main(['--audit'],data_root=root),0)
            self.assertEqual(json.loads((root/'anki-media-map.json').read_text(encoding='utf-8'))['summary']['linked'],1)
            self.assertEqual(stage.read_bytes(),before)

if __name__=='__main__':unittest.main()
