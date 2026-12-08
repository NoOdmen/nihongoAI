"""Структурные метаданные PCM WAV и MPEG Layer III; не оценка звучания."""
import hashlib
import io
import json
import struct
import wave
import zipfile
from datetime import datetime, timezone
from .inventory import ROOT, archive_entries, atomic_json, digest

VERSION='audio-1'

def wav_metadata(raw):
    if len(raw)<12 or raw[:4]!=b'RIFF' or raw[8:12]!=b'WAVE':
        raise ValueError('Не RIFF/WAVE')
    end=struct.unpack_from('<I',raw,4)[0]+8
    if end!=len(raw): raise ValueError('Размер RIFF не совпадает с файлом')
    offset=12
    while offset<end:
        if offset+8>end: raise ValueError('Оборванный заголовок WAV')
        size=struct.unpack_from('<I',raw,offset+4)[0]
        offset+=8+size+(size%2)
        if offset>end: raise ValueError('Оборванный блок WAV')
    with wave.open(io.BytesIO(raw),'rb') as audio:
        frames=audio.getnframes();rate=audio.getframerate()
        if not rate or not frames: raise ValueError('Пустой WAV')
        return dict(format='wav',codec='pcm',sample_rate=rate,channels=audio.getnchannels(),
                    bits_per_sample=audio.getsampwidth()*8,frames=frames,duration_seconds=frames/rate)

def mp3_metadata(raw):
    offset=0;end=len(raw)
    if raw.startswith(b'ID3'):
        if len(raw)<10 or raw[3] not in (2,3,4) or any(b&128 for b in raw[6:10]):
            raise ValueError('Некорректный ID3')
        size=0
        for b in raw[6:10]: size=(size<<7)|b
        offset=10+size+(10 if raw[3]==4 and raw[5]&16 else 0)
        if offset>end: raise ValueError('Оборванный ID3')
    if end>=128 and raw[end-128:end-125]==b'TAG': end-=128
    frames=0;duration=0;rates=set();channels=set();bitrates=set()
    while offset<end:
        if offset+4>end: raise ValueError('Оборванный MP3 frame')
        h=int.from_bytes(raw[offset:offset+4],'big')
        version=(h>>19)&3;layer=(h>>17)&3;bi=(h>>12)&15;si=(h>>10)&3
        if h>>21!=2047 or version==1 or layer!=1 or bi in (0,15) or si==3:
            raise ValueError('Неподдерживаемый или повреждённый MP3 frame')
        rate=[44100,48000,32000][si]//(1 if version==3 else 2 if version==2 else 4)
        table=[0,32,40,48,56,64,80,96,112,128,160,192,224,256,320] if version==3 else [0,8,16,24,32,40,48,56,64,80,96,112,128,144,160]
        bitrate=table[bi];samples=1152 if version==3 else 576
        length=(144000 if version==3 else 72000)*bitrate//rate+((h>>9)&1)
        if offset+length>end: raise ValueError('Оборванный MP3 payload')
        offset+=length;frames+=1;duration+=samples/rate
        rates.add(rate);channels.add(1 if (h>>6)&3==3 else 2);bitrates.add(bitrate)
    if frames<2: raise ValueError('Недостаточно кадров MP3')
    return dict(format='mp3',codec='mpeg_layer_3',sample_rates=sorted(rates),channels=sorted(channels),
                bitrates_kbps=sorted(bitrates),frames=frames,duration_seconds=duration,
                duration_basis='Сумма длительностей кадров, без поправки на encoder delay/padding')

def inspect_archive(path,source,cache=None,limit=1):
    checksum=digest(path)
    if cache and cache.exists():
        prior=json.loads(cache.read_text(encoding='utf-8'))
        if (prior.get('sha256'),prior.get('version'),prior.get('limit'),prior.get('source'))==(checksum,VERSION,limit,source):
            return dict(prior,status='skipped')
    report=dict(source=source,sha256=checksum,version=VERSION,limit=limit,status='inspected',
                at=datetime.now(timezone.utc).isoformat(),files=[])
    with zipfile.ZipFile(path) as z:
        entries=archive_entries(z)
        candidates=sorted((i for i in entries if not i.is_dir() and '__MACOSX' not in i.filename.split('/')
            and not i.filename.split('/')[-1].startswith('._') and i.filename.lower().endswith(('.wav','.mp3'))),key=lambda i:i.filename)
        report['candidates']=len(candidates)
        for entry in candidates[:limit]:
            raw=z.read(entry)
            item=dict(member=entry.filename,bytes=len(raw),sha256=hashlib.sha256(raw).hexdigest(),license='unverified')
            try:
                item.update(metadata=wav_metadata(raw) if entry.filename.lower().endswith('.wav') else mp3_metadata(raw),status='validated_structural')
            except (ValueError,wave.Error,EOFError) as error:
                item.update(status='quarantine',error=str(error))
            report['files'].append(item)
    if cache: atomic_json(cache,report)
    return report

if __name__=='__main__':
    root=next(p for p in ROOT.iterdir() if p.is_dir() and p.name.casefold()=='материал')
    for kind,source in [('wav','Konomi/audio/Lesson_00.zip'),('mp3','Irodori/audio/GWS_X.zip')]:
        report=inspect_archive(root/source,source,ROOT/f'data/audio-{kind}.json')
        with (ROOT/'data/import-runs.jsonl').open('a',encoding='utf-8') as f: f.write(json.dumps(report,ensure_ascii=False)+'\n')
        print(json.dumps(report,ensure_ascii=False))
