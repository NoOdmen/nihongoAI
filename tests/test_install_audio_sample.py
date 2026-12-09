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

if __name__=='__main__': unittest.main()
