"""Install the single verified IRODORI worksheet audio from local originals."""
import argparse
import hashlib
import json
import os
import tempfile
import zipfile
from pathlib import Path
from .inventory import ROOT, archive_entries, atomic_json, digest

ARCHIVE_SHA256='a0fc260ffdc59a82e09ff2a748af42e922fa4546411aca509e6ba18d91f033fe'
WORKSHEET_SHA256='371d2683145148744c274b875e7bea43c150285c2754af408893c487997f5128'
AUDIO_SHA256='1415ddbcadb6996d232ebf025628149d8476ac6f9708c8eef564bb6703c9ebeb'
AUDIO_SIZE=670119
MEMBER='GWS_X_L03_1.mp3'
SOURCE_URL='https://www.irodori.jpf.go.jp/en/worksheet/audio/starter_01.html'
TERMS_URL='https://www.irodori.jpf.go.jp/en/privacy.html'

def install(root, data_root):
    """Verify exact originals, install idempotently and preserve other registry entries."""
    root=Path(root); data_root=Path(data_root)
    archive=root/'Irodori/audio/GWS_X.zip'; worksheet=root/'Irodori/Grammar_Worksheets_X.docx'
    if digest(archive)!=ARCHIVE_SHA256 or digest(worksheet)!=WORKSHEET_SHA256: raise ValueError('Оригиналы отличаются от проверенной версии')
    with zipfile.ZipFile(archive) as z:
        entries=archive_entries(z)
        candidates=[entry for entry in entries if entry.filename==MEMBER and not entry.is_dir()]
        if len(candidates)!=1 or candidates[0].file_size!=AUDIO_SIZE: raise ValueError('Проверенная аудиозапись отсутствует')
        data=z.read(candidates[0])
    if len(data)!=AUDIO_SIZE or hashlib.sha256(data).hexdigest()!=AUDIO_SHA256: raise ValueError('Контрольная сумма аудиозаписи не совпадает')
    if digest(archive)!=ARCHIVE_SHA256 or digest(worksheet)!=WORKSHEET_SHA256: raise ValueError('Оригиналы изменились во время проверки')
    entry=dict(id=AUDIO_SHA256,title='IRODORI Starter — грамматический лист, урок 3, запись ❶',lessonId='irodori-starter-03',mime='audio/mpeg',bytes=AUDIO_SIZE,attribution='© The Japan Foundation Japanese-Language Institute, Urawa. Только для личного изучения.',sourceUrl=SOURCE_URL,rights=dict(status='verified_local',evidence=TERMS_URL+' — личное изучение; без публикации'),worksheetEvidence='Локальный Grammar_Worksheets_X.docx и аудио ❶ побайтно совпадают с официальными файлами; лист урок 3, раздел ❶. Точная расшифровка аудио не проверена.')
    data_root.mkdir(parents=True,exist_ok=True)
    lock=data_root/'.audio-playback.lock'
    descriptor=os.open(lock,os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o600)
    try:
        os.close(descriptor)
        registry=data_root/'audio-playback.json'
        if registry.exists():
            value=json.loads(registry.read_text(encoding='utf-8'))
            if not isinstance(value,dict) or value.get('schema')!=1 or not isinstance(value.get('items'),list): raise ValueError('Некорректный реестр аудио')
            ids=[item.get('id') for item in value['items'] if isinstance(item,dict)]
            if len(ids)!=len(value['items']) or any(not isinstance(item,str) or not item for item in ids) or len(ids)!=len(set(ids)): raise ValueError('Некорректные записи реестра')
        else: value={'schema':1,'items':[]}
        prior=next((item for item in value['items'] if item['id']==AUDIO_SHA256),None)
        if prior and any(prior.get(key)!=expected for key,expected in entry.items()): raise ValueError('Запись образца отличается от проверенной')
        folder=data_root/'audio-assets'; folder.mkdir(exist_ok=True)
        target=folder/(AUDIO_SHA256+'.mp3')
        if target.is_symlink(): raise ValueError('Недопустимая ссылка на аудиофайл')
        had_asset=target.exists()
        if had_asset:
            if digest(target)!=AUDIO_SHA256: raise ValueError('Существующий аудиофайл повреждён')
        else:
            with tempfile.NamedTemporaryFile(dir=folder,delete=False) as handle:
                temporary=Path(handle.name)
                try:
                    handle.write(data); handle.close(); os.replace(temporary,target)
                finally:
                    handle.close(); temporary.unlink(missing_ok=True)
        if prior is None:
            value['items'].append(entry); atomic_json(registry,value)
        return {'status':'skipped' if prior and had_asset else 'installed','id':AUDIO_SHA256,'bytes':AUDIO_SIZE}
    finally:
        lock.unlink(missing_ok=True)

if __name__=='__main__':
    argparse.ArgumentParser(description='Установить проверенный локальный аудиообразец IRODORI').parse_args()
    root=next((p for p in ROOT.iterdir() if p.is_dir() and p.name.casefold()=='материал'),None)
    if root is None: raise SystemExit('Папка материалов не найдена')
    print(json.dumps(install(root,ROOT/'data'),ensure_ascii=False))
