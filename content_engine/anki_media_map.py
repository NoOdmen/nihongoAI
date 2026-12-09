"""Map Anki note sound references to staged media; no playback or file writes.

This records textual note associations only. It does not establish that a card's
specific template renders the field, nor does it decode or validate media bytes.
"""
import hashlib
import html
import re
import sqlite3
import tempfile
from contextlib import closing
from pathlib import Path
from .inventory import ROOT, atomic_json

MAX_COLLECTION=128*1024*1024
AUDIO_TYPES={'.mp3':'audio/mpeg','.wav':'audio/wav','.ogg':'audio/ogg'}
REFERENCE=re.compile(r'\[sound:([^\]\r\n]{1,512})\]',re.IGNORECASE)

def _allowed_name(name):
    return isinstance(name,str) and bool(name) and not any(ch in name for ch in ('/','\\','\x00')) and name not in ('.','..')

def map_note_audio(db_path,source_sha256):
    """Return deterministic note/member links and unmatched counts for one snapshot."""
    if not isinstance(source_sha256,str) or not re.fullmatch(r'[a-f0-9]{64}',source_sha256): raise ValueError('Некорректный SHA-256 импорта')
    with closing(sqlite3.connect(Path(db_path).resolve().as_uri()+'?mode=ro',uri=True)) as stage:
        stage.execute('PRAGMA trusted_schema=OFF');stage.execute('PRAGMA query_only=ON')
        rows=stage.execute('SELECT collection FROM apkg_imports WHERE sha256=?',(source_sha256,)).fetchall()
        if len(rows)!=1: raise ValueError('Импорт не найден')
        collection=rows[0][0]
        if not isinstance(collection,bytes) or len(collection)>MAX_COLLECTION or not collection.startswith(b'SQLite format 3\x00'): raise ValueError('Некорректный снимок коллекции')
        media={}
        for member,name,size,checksum in stage.execute('SELECT member,name,size,digest FROM apkg_media WHERE sha256=?',(source_sha256,)):
            if not isinstance(member,str) or not re.fullmatch(r'0|[1-9][0-9]*',member) or not isinstance(name,str) or name in media or not isinstance(size,int) or size<0 or not isinstance(checksum,str) or not re.fullmatch(r'[a-f0-9]{40}',checksum): raise ValueError('Некорректный индекс медиа')
            media[name]=dict(member=member,size=size,sha1=checksum)
    with tempfile.TemporaryDirectory(prefix='nihongo-anki-sound-') as name:
        path=Path(name)/'collection.sqlite';path.write_bytes(collection)
        with closing(sqlite3.connect(path.as_uri()+'?mode=ro&immutable=1',uri=True)) as db:
            db.execute('PRAGMA trusted_schema=OFF');db.execute('PRAGMA query_only=ON')
            budget=[0]
            def timeout():
                budget[0]+=1
                return budget[0]>10000
            db.set_progress_handler(timeout,1000)
            if not {'id','flds'} <= {r[1] for r in db.execute('PRAGMA table_info(notes)')}: raise ValueError('Неизвестная схема заметок')
            links=[];missing=unsupported=0
            for note_id,fields in db.execute('SELECT id,flds FROM notes NOT INDEXED ORDER BY id'):
                if not isinstance(note_id,int) or not isinstance(fields,str): raise ValueError('Некорректная заметка')
                seen=set()
                for match in REFERENCE.finditer(fields):
                    original=match.group(1);filename=html.unescape(original)
                    if filename in seen: continue
                    seen.add(filename)
                    mime=AUDIO_TYPES.get(Path(filename).suffix.lower()) if _allowed_name(filename) else None
                    if not mime: unsupported+=1;continue
                    asset=media.get(filename)
                    if asset is None: missing+=1;continue
                    # The tuple is reversible; no media filename is interpreted as a filesystem path.
                    links.append(dict(source_sha256=source_sha256,note_id=str(note_id),filename=filename,member=asset['member'],size=asset['size'],sha1=asset['sha1'],mime=mime))
    return dict(links=links,summary=dict(linked=len(links),missing=missing,unsupported=unsupported,
        referenced_notes=len({row['note_id'] for row in links}), media_entries=len(media),
        audio_entries=sum(_allowed_name(name) and Path(name).suffix.lower() in AUDIO_TYPES for name in media)),
        warning='Только ссылки [sound:...] в полях заметок. Шаблоны карточек, другие типы ссылок, воспроизведение и байты медиа не проверены.')


def main(argv=None, *, data_root=None):
    """Diagnose one modern staging snapshot; output aggregate counts by default."""
    import argparse
    import json
    import sys
    parser=argparse.ArgumentParser(description='Локально проверить ссылки на аудио в сохранённой современной колоде Anki.')
    parser.add_argument('--sha256',help='SHA-256 архива; необходим при нескольких импортированных колодах')
    parser.add_argument('--audit',action='store_true',help='Сохранить подробные личные связи в data/anki-media-map.json')
    args=parser.parse_args(argv); data_root=Path(data_root) if data_root is not None else ROOT/'data'
    db_path=data_root/'apkg-staging.sqlite'
    try:
        checksum=args.sha256
        if checksum is None:
            with closing(sqlite3.connect(db_path.resolve().as_uri()+'?mode=ro',uri=True)) as db:
                rows=db.execute('SELECT sha256 FROM apkg_imports LIMIT 2').fetchall()
            if len(rows)!=1: raise ValueError('Укажите --sha256: требуется ровно одна колода')
            checksum=rows[0][0]
        result=map_note_audio(db_path,checksum)
        if args.audit: atomic_json(data_root/'anki-media-map.json',result)
        print(json.dumps(result['summary'],ensure_ascii=False))
        return 0
    except (OSError,ValueError,sqlite3.Error) as error:
        print('Не удалось проверить ссылки медиа: '+type(error).__name__,file=sys.stderr)
        return 1

if __name__=='__main__':
    raise SystemExit(main())
