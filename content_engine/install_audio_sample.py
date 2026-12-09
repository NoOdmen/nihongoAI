"""Install verified IRODORI worksheet audio from unchanged local originals."""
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
SECOND_MEMBER='GWS_X_L03_2.mp3'
SECOND_AUDIO_SHA256='104ecd5d9fc1a7ab36033b187f2242ce4177c052dd29fd4f9fe4ddcd7bad0b09'
SECOND_AUDIO_SIZE=635925
ANSWER_SHA256='229741f3b62b49dedba757ce958dd288df3ea70ad38c4e4f02a459bc0bf4f18d'
SOURCE_URL='https://www.irodori.jpf.go.jp/en/worksheet/audio/starter_01.html'
TERMS_URL='https://www.irodori.jpf.go.jp/en/privacy.html'
ROUTE_MEMBER='GWS_X_L13_2.mp3'
ROUTE_AUDIO_SHA256='6262b03f9a1fc4518889096db9471efa37a0d69999c70ecbda5f822c9362e453'
ROUTE_AUDIO_SIZE=1152588
ROUTE_SOURCE_URL='https://www.irodori.jpf.go.jp/en/worksheet/audio/starter_03.html'
ORDER_MEMBER='GWS_X_L06_1.mp3'
ORDER_AUDIO_SHA256='e66cc470123455beb29fcd127e368c8ef0bfa1ad1045e61fab59c611a670628d'
ORDER_AUDIO_SIZE=1795602

def install(root, data_root, track='1'):
    """Verify exact originals, install idempotently and preserve other registry entries."""
    if track not in ('1','2','13-2','6-1'): raise ValueError('Неизвестная запись')
    root=Path(root); data_root=Path(data_root)
    member,checksum,size=(MEMBER,AUDIO_SHA256,AUDIO_SIZE) if track=='1' else (SECOND_MEMBER,SECOND_AUDIO_SHA256,SECOND_AUDIO_SIZE) if track=='2' else (ROUTE_MEMBER,ROUTE_AUDIO_SHA256,ROUTE_AUDIO_SIZE) if track=='13-2' else (ORDER_MEMBER,ORDER_AUDIO_SHA256,ORDER_AUDIO_SIZE)
    archive=root/'Irodori/audio/GWS_X.zip'; worksheet=root/'Irodori/Grammar_Worksheets_X.docx'
    answer=root/'Irodori/Grammar_Worksheets_Answer.docx'
    if track in ('2','13-2','6-1') and digest(answer)!=ANSWER_SHA256: raise ValueError('Ключ отличается от проверенной версии')
    if digest(archive)!=ARCHIVE_SHA256 or digest(worksheet)!=WORKSHEET_SHA256: raise ValueError('Оригиналы отличаются от проверенной версии')
    with zipfile.ZipFile(archive) as z:
        entries=archive_entries(z)
        candidates=[entry for entry in entries if entry.filename==member and not entry.is_dir()]
        if len(candidates)!=1 or candidates[0].file_size!=size: raise ValueError('Проверенная аудиозапись отсутствует')
        data=z.read(candidates[0])
    if len(data)!=size or hashlib.sha256(data).hexdigest()!=checksum: raise ValueError('Контрольная сумма аудиозаписи не совпадает')
    if digest(archive)!=ARCHIVE_SHA256 or digest(worksheet)!=WORKSHEET_SHA256: raise ValueError('Оригиналы изменились во время проверки')
    if track in ('2','13-2','6-1') and digest(answer)!=ANSWER_SHA256: raise ValueError('Ключ изменился во время проверки')
    label='❶' if track=='1' else '❷'
    evidence=('Локальный Grammar_Worksheets_X.docx и аудио ❶ побайтно совпадают с официальными файлами; лист урок 3, раздел ❶. Точная расшифровка аудио не проверена.' if track=='1' else 'Аудио ❷, рабочий лист и ключ побайтно совпадают с официальными файлами; урок 3, раздел ❷. Точная расшифровка аудио не проверена.')
    if track=='13-2':
        label='❷';evidence='Локальный аудиофайл совпадает с опубликованным MP3; лист и ключ урока 13, раздел ❷. Независимое прослушивание и пометка временных границ не проводились.'
    if track=='6-1':
        label='❶';evidence='Локальный аудиофайл совпадает с опубликованным MP3; лист и ключ урока 6, раздел ❶, пункт 2; независимое прослушивание человеком не выполнялось.'
    entry=dict(id=checksum,title='IRODORI Starter — грамматический лист, урок '+('13' if track=='13-2' else '6' if track=='6-1' else '3')+', запись '+label,lessonId='irodori-starter-'+('13' if track=='13-2' else '06' if track=='6-1' else '03'),mime='audio/mpeg',bytes=size,attribution='© The Japan Foundation Japanese-Language Institute, Urawa. Только для личного изучения.',sourceUrl=ROUTE_SOURCE_URL if track=='13-2' else SOURCE_URL,rights=dict(status='verified_local',evidence=TERMS_URL+' — личное изучение; без публикации'),worksheetEvidence=evidence)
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
        prior=next((item for item in value['items'] if item['id']==checksum),None)
        if prior and any(prior.get(key)!=expected for key,expected in entry.items()): raise ValueError('Запись образца отличается от проверенной')
        folder=data_root/'audio-assets'; folder.mkdir(exist_ok=True)
        target=folder/(checksum+'.mp3')
        if target.is_symlink(): raise ValueError('Недопустимая ссылка на аудиофайл')
        had_asset=target.exists()
        if had_asset:
            if digest(target)!=checksum: raise ValueError('Существующий аудиофайл повреждён')
        else:
            with tempfile.NamedTemporaryFile(dir=folder,delete=False) as handle:
                temporary=Path(handle.name)
                try:
                    handle.write(data); handle.close(); os.replace(temporary,target)
                finally:
                    handle.close(); temporary.unlink(missing_ok=True)
        if prior is None:
            value['items'].append(entry); atomic_json(registry,value)
        return {'status':'skipped' if prior and had_asset else 'installed','id':checksum,'bytes':size}
    finally:
        lock.unlink(missing_ok=True)

if __name__=='__main__':
    parser=argparse.ArgumentParser(description='Установить проверенный локальный аудиообразец IRODORI')
    parser.add_argument('--track',choices=('1','2','13-2','6-1'),default='1',help='Номер записи: 1 (по умолчанию) или 2')
    parser.add_argument('--data-root',type=Path,default=ROOT/'data',help='Папка локального реестра (по умолчанию data/)')
    args=parser.parse_args()
    root=next((p for p in ROOT.iterdir() if p.is_dir() and p.name.casefold()=='материал'),None)
    if root is None: raise SystemExit('Папка материалов не найдена')
    print(json.dumps(install(root,args.data_root,args.track),ensure_ascii=False))
