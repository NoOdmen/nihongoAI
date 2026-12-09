import hashlib
import json
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch
from content_engine import install_audio_sample as sample

class InstallAudioTests(unittest.TestCase):
    def test_idempotent_and_preserves_existing_registry(self):
        with tempfile.TemporaryDirectory() as name:
            base=Path(name); root=base/'materials'; folder=root/'Irodori/audio'; folder.mkdir(parents=True)
            archive=folder/'GWS_X.zip'; worksheet=root/'Irodori/Grammar_Worksheets_X.docx'; worksheet.write_bytes(b'worksheet')
            raw=b'fake-test-audio'
            with zipfile.ZipFile(archive,'w') as z: z.writestr(sample.MEMBER,raw)
            data=base/'data'; data.mkdir(); existing={'id':'unrelated','note':'preserve'}
            (data/'audio-playback.json').write_text(json.dumps({'schema':1,'items':[existing],'extra':'preserve'}),encoding='utf-8')
            sha=lambda path:hashlib.sha256(path.read_bytes()).hexdigest()
            with patch.multiple(sample,ARCHIVE_SHA256=sha(archive),WORKSHEET_SHA256=sha(worksheet),AUDIO_SHA256=hashlib.sha256(raw).hexdigest(),AUDIO_SIZE=len(raw)):
                before=sha(archive)
                self.assertEqual(sample.install(root,data)['status'],'installed')
                value=json.loads((data/'audio-playback.json').read_text(encoding='utf-8'))
                self.assertEqual(value['items'][0],existing);self.assertEqual(value['extra'],'preserve')
                registry=(data/'audio-playback.json').read_bytes()
                self.assertEqual(sample.install(root,data)['status'],'skipped')
                self.assertEqual((data/'audio-playback.json').read_bytes(),registry)
                self.assertEqual(sha(archive),before)
                worksheet.write_bytes(b'changed')
                with self.assertRaises(ValueError): sample.install(root,data)
                self.assertEqual((data/'audio-playback.json').read_bytes(),registry)
    def test_unsafe_archive_rejected_before_output(self):
        with tempfile.TemporaryDirectory() as name:
            base=Path(name);root=base/'materials';folder=root/'Irodori/audio';folder.mkdir(parents=True)
            archive=folder/'GWS_X.zip';worksheet=root/'Irodori/Grammar_Worksheets_X.docx';worksheet.write_bytes(b'worksheet')
            with zipfile.ZipFile(archive,'w') as z: z.writestr('../outside',b'bad');z.writestr(sample.MEMBER,b'x')
            sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
            with patch.multiple(sample,ARCHIVE_SHA256=sha(archive),WORKSHEET_SHA256=sha(worksheet),AUDIO_SHA256=hashlib.sha256(b'x').hexdigest(),AUDIO_SIZE=1):
                with self.assertRaises(ValueError):sample.install(root,base/'data')
                self.assertFalse((base/'data').exists())

    def test_second_track_preserves_first_and_checks_key(self):
        with tempfile.TemporaryDirectory() as name:
            base=Path(name);root=base/'materials';folder=root/'Irodori/audio';folder.mkdir(parents=True)
            archive=folder/'GWS_X.zip';worksheet=root/'Irodori/Grammar_Worksheets_X.docx';answer=root/'Irodori/Grammar_Worksheets_Answer.docx'
            worksheet.write_bytes(b'worksheet');answer.write_bytes(b'key');raw=b'second audio'
            with zipfile.ZipFile(archive,'w') as z:z.writestr(sample.SECOND_MEMBER,raw)
            data=base/'data';data.mkdir();first={'id':'first-track','title':'keep'}
            (data/'audio-playback.json').write_text(json.dumps({'schema':1,'items':[first]}),encoding='utf-8')
            sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
            with patch.multiple(sample,ARCHIVE_SHA256=sha(archive),WORKSHEET_SHA256=sha(worksheet),ANSWER_SHA256=sha(answer),SECOND_AUDIO_SHA256=hashlib.sha256(raw).hexdigest(),SECOND_AUDIO_SIZE=len(raw)):
                before=sha(archive);self.assertEqual(sample.install(root,data,'2')['status'],'installed')
                manifest=json.loads((data/'audio-playback.json').read_text(encoding='utf-8'));self.assertEqual(manifest['items'][0],first);self.assertEqual(len(manifest['items']),2)
                self.assertEqual(sample.install(root,data,'2')['status'],'skipped');self.assertEqual(sha(archive),before)
                answer.write_bytes(b'changed')
                with self.assertRaises(ValueError):sample.install(root,data,'2')
                self.assertEqual(json.loads((data/'audio-playback.json').read_text(encoding='utf-8')),manifest)

if __name__=='__main__': unittest.main()

class RouteInstallTests(unittest.TestCase):
 def test_new_route_track_checks_key_and_preserves_prior_registry(self):
  with tempfile.TemporaryDirectory() as name:
   root=Path(name)/'materials';folder=root/'Irodori/audio';folder.mkdir(parents=True);archive=folder/'GWS_X.zip';worksheet=root/'Irodori/Grammar_Worksheets_X.docx';answer=root/'Irodori/Grammar_Worksheets_Answer.docx';worksheet.write_bytes(b'worksheet');answer.write_bytes(b'answer');raw=b'route audio'
   with zipfile.ZipFile(archive,'w') as z:z.writestr(sample.ROUTE_MEMBER,raw)
   sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest();data=Path(name)/'data';data.mkdir();(data/'audio-playback.json').write_text(json.dumps({'schema':1,'items':[{'id':'prior'}]}),encoding='utf-8')
   with patch.multiple(sample,ARCHIVE_SHA256=sha(archive),WORKSHEET_SHA256=sha(worksheet),ANSWER_SHA256=sha(answer),ROUTE_AUDIO_SHA256=hashlib.sha256(raw).hexdigest(),ROUTE_AUDIO_SIZE=len(raw)):
    self.assertEqual(sample.install(root,data,'13-2')['status'],'installed');value=json.loads((data/'audio-playback.json').read_text(encoding='utf-8'));self.assertEqual(value['items'][0]['id'],'prior');self.assertEqual(value['items'][1]['sourceUrl'],sample.ROUTE_SOURCE_URL);self.assertEqual(sample.install(root,data,'13-2')['status'],'skipped');answer.write_bytes(b'changed')
    with self.assertRaises(ValueError):sample.install(root,data,'13-2')

class OrderInstallTests(unittest.TestCase):
 def test_order_track_requires_verified_archive_and_key(self):
  with tempfile.TemporaryDirectory() as name:
   root=Path(name)/'materials';folder=root/'Irodori/audio';folder.mkdir(parents=True);archive=folder/'GWS_X.zip';worksheet=root/'Irodori/Grammar_Worksheets_X.docx';answer=root/'Irodori/Grammar_Worksheets_Answer.docx';worksheet.write_bytes(b'worksheet');answer.write_bytes(b'answer');raw=b'order audio'
   with zipfile.ZipFile(archive,'w') as z:z.writestr(sample.ORDER_MEMBER,raw)
   sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest();data=Path(name)/'data'
   with patch.multiple(sample,ARCHIVE_SHA256=sha(archive),WORKSHEET_SHA256=sha(worksheet),ANSWER_SHA256=sha(answer),ORDER_AUDIO_SHA256=hashlib.sha256(raw).hexdigest(),ORDER_AUDIO_SIZE=len(raw)):
    self.assertEqual(sample.install(root,data,'6-1')['status'],'installed')
    value=json.loads((data/'audio-playback.json').read_text(encoding='utf-8'));self.assertEqual(value['items'][0]['lessonId'],'irodori-starter-06')
    self.assertEqual(sample.install(root,data,'6-1')['status'],'skipped');answer.write_bytes(b'changed')
    with self.assertRaises(ValueError):sample.install(root,data,'6-1')
