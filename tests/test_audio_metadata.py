import io
import tempfile
import unittest
import wave
import zipfile
from pathlib import Path
from content_engine.audio_metadata import wav_metadata, mp3_metadata, inspect_archive

def wav():
    stream=io.BytesIO()
    with wave.open(stream,'wb') as w:
        w.setnchannels(1);w.setsampwidth(2);w.setframerate(8000);w.writeframes(b'\x00'*16000)
    return stream.getvalue()

def mp3():
    return (bytes.fromhex('fffb9000')+b'\x00'*413)*3

class AudioTests(unittest.TestCase):
    def test_duration_and_truncation(self):
        self.assertEqual(wav_metadata(wav())['duration_seconds'],1)
        self.assertAlmostEqual(mp3_metadata(mp3())['duration_seconds'],3*1152/44100)
        for parser,raw in [(wav_metadata,wav()),(mp3_metadata,mp3())]:
            with self.assertRaises(ValueError): parser(raw[:-1])
        with self.assertRaises(ValueError): mp3_metadata(b'ID3\x04\x00\x00\x7f\x7f\x7f\x7f')

    def test_archive_cache_and_quarantine(self):
        with tempfile.TemporaryDirectory() as d:
            path=Path(d)/'audio.zip';cache=Path(d)/'report.json'
            with zipfile.ZipFile(path,'w') as z:
                z.writestr('a.wav',wav());z.writestr('__MACOSX/._a.wav',b'bad');z.writestr('b.mp3',b'bad')
            report=inspect_archive(path,'audio.zip',cache,2)
            self.assertEqual(report['candidates'],2)
            self.assertEqual([r['status'] for r in report['files']],['validated_structural','quarantine'])
            self.assertEqual(inspect_archive(path,'audio.zip',cache,2)['status'],'skipped')
            with zipfile.ZipFile(path,'w') as z: z.writestr('a.wav',wav())
            self.assertEqual(inspect_archive(path,'audio.zip',cache,2)['status'],'inspected')
