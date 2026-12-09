import hashlib, json, sqlite3, subprocess, tempfile, unittest, zipfile
from contextlib import closing
from pathlib import Path
from scripts.backup_anki_portable import create_bundle,verify_bundle,restore_bundle
from content_engine.import_apkg import import_collection
from content_engine.inventory import digest

def compress(data):
 return subprocess.run(['node','--input-type=module','-e',"import { zstdCompressSync } from 'node:zlib'; const a=[]; for await (const c of process.stdin) a.push(c); process.stdout.write(zstdCompressSync(Buffer.concat(a)));"],input=data,stdout=subprocess.PIPE,check=True).stdout

def varint(n):
 out=bytearray()
 while n>127:out.append((n&127)|128);n>>=7
 out.append(n);return bytes(out)
def field(n,data):return varint(n*8+2)+varint(len(data))+data

def fixture(root):
 source=root/'collection.sqlite';stage=root/'stage.sqlite';archive=root/'source.apkg';data=root/'data';data.mkdir()
 with closing(sqlite3.connect(source)) as db:
  db.executescript("""CREATE TABLE notes(id INTEGER PRIMARY KEY,mid INTEGER,flds TEXT,tags TEXT); CREATE TABLE cards(id INTEGER PRIMARY KEY,nid INTEGER,did INTEGER,ord INTEGER); CREATE TABLE revlog(id INTEGER PRIMARY KEY,cid INTEGER); CREATE TABLE decks(id INTEGER PRIMARY KEY,name TEXT); CREATE TABLE notetypes(id INTEGER PRIMARY KEY); CREATE TABLE fields(ntid INTEGER,ord INTEGER,name TEXT); CREATE TABLE templates(ntid INTEGER,ord INTEGER,name TEXT,config BLOB); INSERT INTO notes VALUES(1,2,'front','personal-tag'); INSERT INTO cards VALUES(3,1,4,0); INSERT INTO revlog VALUES(5,3); INSERT INTO decks VALUES(4,'private deck');""");db.commit()
 media=b'synthetic audio';entry=field(1,b'sound.mp3')+bytes([16])+varint(len(media))+field(3,hashlib.sha1(media).digest())
 with zipfile.ZipFile(archive,'w') as z:z.writestr('media',compress(field(1,entry)));z.writestr('0',compress(media));z.writestr('collection.anki21b',compress(source.read_bytes()))
 import_collection(archive,stage,False)
 with closing(sqlite3.connect(data/'reviews.sqlite')) as db:db.execute('CREATE TABLE fsrs_cards(id TEXT,state_json TEXT)');db.execute('INSERT INTO fsrs_cards VALUES (?,?)',('3','{"reps":2}'));db.commit()
 return archive,stage,data

class PortableAnkiTests(unittest.TestCase):
 def test_backup_verify_restore_original_and_separate_fsrs(self):
  with tempfile.TemporaryDirectory() as name:
   root=Path(name);archive,stage,data=fixture(root);before=digest(archive);db_before=digest(data/'reviews.sqlite')
   manifest=create_bundle(archive,stage,data,root/'bundle');self.assertEqual(manifest['source_sha256'],before);self.assertEqual(digest(root/'bundle/original.apkg'),before);self.assertEqual((root/'bundle/original.apkg').read_bytes(),archive.read_bytes());self.assertEqual(manifest['source_counts']['revlog'],1);self.assertEqual(verify_bundle(root/'bundle')['source_sha256'],before)
   restore_bundle(root/'bundle',root/'restored');self.assertEqual(digest(root/'restored/original.apkg'),before);self.assertEqual(digest(archive),before);self.assertEqual(digest(data/'reviews.sqlite'),db_before)
   with closing(sqlite3.connect(root/'restored/reviews.sqlite')) as db:self.assertEqual(db.execute('SELECT id,state_json FROM fsrs_cards').fetchall(),[('3','{"reps":2}')])
   with self.assertRaises(FileExistsError):restore_bundle(root/'bundle',root/'restored')
 def test_exact_projection_is_copied_and_corruption_is_detected(self):
  with tempfile.TemporaryDirectory() as name:
   root=Path(name);archive,stage,data=fixture(root);(data/'anki-cards.json').write_text(json.dumps({'cards':[]}),encoding='utf-8')
   manifest=create_bundle(archive,stage,data,root/'bundle');self.assertIn('verified_projection',{item['kind'] for item in manifest['files']});self.assertEqual((root/'bundle/anki-cards.json').read_bytes(),(data/'anki-cards.json').read_bytes());verify_bundle(root/'bundle')
   (root/'bundle/anki-cards.json').write_text('{"cards":[] }',encoding='utf-8')
   with self.assertRaises(ValueError):restore_bundle(root/'bundle',root/'target')
   self.assertFalse((root/'target').exists())
 def test_verify_rejects_replaced_projection_even_with_updated_manifest_hash(self):
  with tempfile.TemporaryDirectory() as name:
   root=Path(name);archive,stage,data=fixture(root);(data/'anki-cards.json').write_text(json.dumps({'cards':[]}),encoding='utf-8');create_bundle(archive,stage,data,root/'bundle')
   projection=root/'bundle/anki-cards.json';raw=json.dumps({'cards':[{'id':'other','deck':'d','front':'f','back':'b'}]}).encode();projection.write_bytes(raw)
   path=root/'bundle/manifest.json';manifest=json.loads(path.read_text(encoding='utf-8'));item=next(entry for entry in manifest['files'] if entry['name']=='anki-cards.json');item['sha256']=hashlib.sha256(raw).hexdigest();item['size']=len(raw);path.write_text(json.dumps(manifest),encoding='utf-8')
   with self.assertRaisesRegex(ValueError,'Проекция не совпадает'):verify_bundle(root/'bundle')
   with self.assertRaisesRegex(ValueError,'Проекция не совпадает'):restore_bundle(root/'bundle',root/'target')
   self.assertFalse((root/'target').exists())
 def test_source_mismatch_tamper_and_unknown_manifest_rejected(self):
  with tempfile.TemporaryDirectory() as name:
   root=Path(name);archive,stage,data=fixture(root);other=root/'other.apkg';other.write_bytes(archive.read_bytes()+b'extra')
   with self.assertRaises(ValueError):create_bundle(other,stage,data,root/'bad')
   self.assertFalse((root/'bad').exists());create_bundle(archive,stage,data,root/'bundle')
   manifest=root/'bundle/manifest.json';value=json.loads(manifest.read_text(encoding='utf-8'));value['files'][0]['name']='../escape';manifest.write_text(json.dumps(value),encoding='utf-8')
   with self.assertRaises(ValueError):verify_bundle(root/'bundle')
   self.assertFalse((root/'target').exists())
 def test_projection_mismatch_and_dangerous_archive_are_rejected(self):
  with tempfile.TemporaryDirectory() as name:
   root=Path(name);archive,stage,data=fixture(root);(data/'anki-cards.json').write_text(json.dumps({'cards':[{'id':'3','deck':'x','front':'x','back':'x'}]}),encoding='utf-8')
   with self.assertRaises(ValueError):create_bundle(archive,stage,data,root/'bad')
   self.assertFalse((root/'bad').exists());evil=root/'evil.apkg'
   with zipfile.ZipFile(evil,'w') as z:z.writestr('../outside','bad')
   with self.assertRaises(ValueError):create_bundle(evil,stage,data,root/'evil-out')
   self.assertFalse((root/'evil-out').exists())
if __name__=='__main__':unittest.main()
