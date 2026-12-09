"""Структурные метаданные PCM WAV и MPEG Layer III; не оценка звучания."""
import hashlib
import io
import json
import struct
import wave
import zipfile
from datetime import datetime, timezone
from pathlib import Path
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

# Bound the complete scan independently from each ZIP's own security limits.
MAX_AUDIO_ARCHIVES = 200
MAX_AUDIO_FILES = 20000
MAX_AUDIO_BYTES = 4 * 1024 * 1024 * 1024
AUDIO_EXTENSIONS = {'.wav', '.mp3', '.ogg', '.opus', '.m4a', '.flac', '.aac', '.wma'}

def inventory_audio(root):
    """Inventory known audio ZIP folders; retain archive/member locators only."""
    root = root.resolve()
    archives=[]
    for folder in ('Konomi/audio', 'Irodori/audio'):
        directory=root/folder
        if directory.is_symlink() or not directory.is_dir(): continue
        for path in directory.glob('*.zip'):
            if path.is_file() and not path.is_symlink(): archives.append(path)
    archives.sort(key=lambda p:p.relative_to(root).as_posix())
    if len(archives)>MAX_AUDIO_ARCHIVES: raise ValueError('Превышен лимит архивов аудио')
    plans=[]; total_files=0; total_bytes=0; failures=[]
    for path in archives:
        source=path.relative_to(root).as_posix()
        try:
            with zipfile.ZipFile(path) as archive:
                entries=archive_entries(archive)
                valid=[i for i in entries if not i.is_dir() and '__MACOSX' not in i.filename.split('/') and not i.filename.split('/')[-1].startswith('._')]
                supported=[i for i in valid if i.filename.lower().endswith(('.wav','.mp3'))]
                unsupported=[i.filename for i in valid if Path(i.filename).suffix.lower() in AUDIO_EXTENSIONS- {'.wav','.mp3'}]
                total_files+=len(supported); total_bytes+=sum(i.file_size for i in supported)
                plans.append((path,source,len(supported),unsupported))
        except (ValueError,zipfile.BadZipFile,OSError) as error:
            failures.append(dict(source=source,error=type(error).__name__,reason=str(error)))
    if total_files>MAX_AUDIO_FILES or total_bytes>MAX_AUDIO_BYTES: raise ValueError('Превышен общий лимит аудио')
    reports=[]
    for path,source,count,unsupported in plans:
        try:
            report=inspect_archive(path,source,limit=count)
            if report['candidates']!=count or report['sha256']!=digest(path): raise ValueError('Архив изменился во время проверки')
            report['unsupported_members']=unsupported
            reports.append(report)
        except (ValueError,zipfile.BadZipFile,OSError,RuntimeError) as error:
            failures.append(dict(source=source,error=type(error).__name__,reason=str(error)))
    files=[f for report in reports for f in report['files']]
    return dict(schema=1,version=VERSION,at=datetime.now(timezone.utc).isoformat(),archives=reports,failures=failures,
        summary=dict(archives_found=len(archives),archives_inspected=len(reports),archive_failures=len(failures),
            planned_files=total_files,planned_bytes=total_bytes,inspected_files=len(files),
            validated=sum(f['status']=='validated_structural' for f in files),quarantined=sum(f['status']=='quarantine' for f in files),
            unsupported=sum(len(r['unsupported_members']) for r in reports)),
        note='Структурные метаданные; права не проверены, расшифровка и привязка к урокам не выполнялись.')

if __name__=='__main__':
    import argparse
    parser=argparse.ArgumentParser(); parser.add_argument('--all',action='store_true',help='Полная ограниченная инвентаризация архивов аудио')
    args=parser.parse_args()
    root=next(p for p in ROOT.iterdir() if p.is_dir() and p.name.casefold()=='материал')
    if args.all:
        report=inventory_audio(root)
        atomic_json(ROOT/'data/audio-inventory.json',report)
        print(json.dumps(report['summary'],ensure_ascii=False))
        if report['failures']: raise SystemExit(1)
    else:
        for kind,source in [('wav','Konomi/audio/Lesson_00.zip'),('mp3','Irodori/audio/GWS_X.zip')]:
            report=inspect_archive(root/source,source,ROOT/f'data/audio-{kind}.json')
            with (ROOT/'data/import-runs.jsonl').open('a',encoding='utf-8') as f: f.write(json.dumps(report,ensure_ascii=False)+'\n')
            print(json.dumps(report,ensure_ascii=False))
