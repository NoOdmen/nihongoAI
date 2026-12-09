import json, os, re, sqlite3, subprocess, sys, tempfile, unittest
from contextlib import closing
from pathlib import Path
from scripts.inventory_learner_data import inventory, LISTENING_KEYS, _dialogue_keys
from scripts.backup_progress import DATABASES

class InventoryLearnerTests(unittest.TestCase):
 def test_metadata_only_observes_wal_without_changing_or_reading_content(self):
  with tempfile.TemporaryDirectory() as name:
   root=Path(name);data=root/'private-name';data.mkdir();db=data/'learner.sqlite';db.write_bytes(b'PRIVATE USER ANSWER');(data/'learner.sqlite-wal').write_bytes(b'WAL');(data/'unknown-content').write_text('private',encoding='utf-8');before={p.name:p.read_bytes() for p in data.iterdir()}
   result=inventory(data);entries={item['id']:item for item in result['server_databases']};self.assertEqual(tuple(entries),DATABASES);self.assertEqual(entries['learner.sqlite']['file']['state'],'present');self.assertEqual(entries['learner.sqlite']['sidecars']['-wal']['state'],'present');self.assertEqual(entries['reviews.sqlite']['file']['state'],'absent')
   text=json.dumps(result,ensure_ascii=False);self.assertNotIn('private-name',text);self.assertNotIn('PRIVATE USER ANSWER',text);self.assertNotIn('unknown-content',text);self.assertEqual(result['browser']['availability'],'not_observed');self.assertEqual({p.name:p.read_bytes() for p in data.iterdir()},before)
 def test_empty_root_and_cli_never_create_files(self):
  with tempfile.TemporaryDirectory() as name:
   root=Path(name);completed=subprocess.run([sys.executable,'-m','scripts.inventory_learner_data','--data',str(root)],capture_output=True,text=True,encoding='utf-8');self.assertEqual(completed.returncode,0,completed.stderr);value=json.loads(completed.stdout);self.assertTrue(all(item['file']['state']=='absent' for item in value['server_databases']));self.assertEqual(list(root.iterdir()),[])
 def test_known_unexported_and_exported_storage_scopes_are_explicit(self):
  with tempfile.TemporaryDirectory() as name:
   value=inventory(name);layers={row['id']:row for row in value['browser']['layers']};self.assertEqual(layers['kana_kanji_pending']['recovery'],'settings_browser_transfer_v2');self.assertIn('localStorage:nihongo-dialogue-session-v1',layers['dialogue_pointers']['storage']);self.assertEqual(len(LISTENING_KEYS),15);self.assertEqual(len(_dialogue_keys()),18);self.assertEqual(layers['listening']['recovery'],'settings_listening_backup');self.assertIn('не проверяет',value['limitations'][0])
 def test_inventory_keys_and_recovery_ids_match_current_runtime(self):
  root=Path(__file__).resolve().parents[1]
  dialogue=(root/'web/dialogue-backup.js').read_text(encoding='utf-8').split('const scenarios={',1)[1].split('};',1)[0]
  scenarios=re.findall(r"^\s*'([^']+)':",dialogue,re.MULTILINE)
  expected=[]
  for scenario in scenarios:
   if scenario=='water-at-class':expected.extend(['nihongo-dialogue-session-v1','nihongo-dialogue-pending-v1'])
   else:expected.extend([f'nihongo-dialogue-session-{scenario}-v1',f'nihongo-dialogue-pending-{scenario}-v1'])
  self.assertEqual(_dialogue_keys(),expected)
  listening=(root/'web/listening-backup.js').read_text(encoding='utf-8').split('const specs = [',1)[1].split('];',1)[0]
  self.assertEqual(list(LISTENING_KEYS),re.findall(r"\['(nihongo-listening-[^']+)'",listening))
  with tempfile.TemporaryDirectory() as name:
   value=inventory(name);methods=value['recovery_methods'];rows=value['server_databases']+value['derived_files']+value['browser']['layers']
   for row in rows:self.assertIn(row['recovery'],methods,row['id'])
 def test_linked_or_invalid_root_is_refused_and_file_links_not_followed(self):
  with tempfile.TemporaryDirectory() as name:
   root=Path(name);data=root/'data';data.mkdir();outside=root/'secret';outside.write_bytes(b'x')
   try:(data/'reviews.sqlite').symlink_to(outside);(root/'link').symlink_to(data,target_is_directory=True)
   except (OSError,NotImplementedError):self.skipTest('symlinks unavailable')
   self.assertEqual(next(row for row in inventory(data)['server_databases'] if row['id']=='reviews.sqlite')['file']['state'],'link_or_reparse_point')
   with self.assertRaises(ValueError):inventory(root/'link')
   with self.assertRaises(ValueError):inventory(root/'missing')
if __name__=='__main__':unittest.main()
