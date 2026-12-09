import hashlib
import json
import os
import stat
import zipfile
from collections import Counter
from pathlib import Path, PurePosixPath
from tempfile import NamedTemporaryFile

ROOT = Path(__file__).resolve().parents[1]
MAX_ENTRY = 128 * 1024 * 1024
MAX_TOTAL = 2 * 1024 * 1024 * 1024

def archive_entries(z):
    entries = z.infolist()
    if len(entries) > 20000 or sum(i.file_size for i in entries) > MAX_TOTAL:
        raise ValueError('Превышен лимит архива')
    names = set()
    for i in entries:
        p = PurePosixPath(i.filename.replace('\\', '/'))
        if p.is_absolute() or '..' in p.parts or ':' in i.filename or stat.S_ISLNK(i.external_attr >> 16):
            raise ValueError('Небезопасный путь архива')
        if i.filename in names or i.flag_bits & 1:
            raise ValueError('Дубликат или зашифрованная запись')
        names.add(i.filename)
        if i.file_size > MAX_ENTRY or i.file_size > max(1, i.compress_size) * 1000:
            raise ValueError('Превышен лимит записи')
    return entries

def digest(path):
    h = hashlib.sha256()
    with path.open('rb') as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b''):
            h.update(chunk)
    return h.hexdigest()

def atomic_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(mode='w', encoding='utf-8', dir=path.parent, delete=False) as handle:
        temp = Path(handle.name)
        try:
            json.dump(value, handle, ensure_ascii=False, indent=2)
            handle.close()
            temp.replace(path)
        finally:
            handle.close()
            temp.unlink(missing_ok=True)

def inventory(root):
    records = []
    for parent, dirs, files in os.walk(root, followlinks=False):
        dirs[:] = sorted(d for d in dirs if not Path(parent, d).is_symlink() and not Path(parent, d).stat().st_file_attributes & 1024) if os.name == 'nt' else sorted(d for d in dirs if not Path(parent, d).is_symlink())
        for name in sorted(files):
            path = Path(parent, name)
            if path.is_symlink() or (os.name == 'nt' and path.stat().st_file_attributes & 1024):
                continue
            rel = path.relative_to(root).as_posix()
            r = dict(id=hashlib.sha256(rel.encode()).hexdigest(), path=rel, bytes=path.stat().st_size,
                     sha256=digest(path), extension=path.suffix.lower(), license='unverified', status='inventoried')
            with path.open('rb') as f:
                magic = f.read(16)
            r['signature'] = 'zip' if magic.startswith(b'PK\x03\x04') else 'pdf' if magic.startswith(b'%PDF') else 'other'
            if r['signature'] == 'pdf' or r['extension'] == '.pdf':
                r['status'] = 'excluded_pdf'
            elif r['extension'] in ('.zip', '.docx', '.xlsx', '.apkg'):
                try:
                    with zipfile.ZipFile(path) as z:
                        entries = archive_entries(z)
                        r['archive'] = dict(entries=len(entries), bytes=sum(i.file_size for i in entries),
                            formats=dict(Counter(PurePosixPath(i.filename).suffix.lower() or '[none]' for i in entries if not i.is_dir())))
                except (ValueError, zipfile.BadZipFile) as e:
                    r.update(status='quarantine', error=str(e))
            records.append(r)
    return dict(schema=1, files=records, count=len(records), bytes=sum(r['bytes'] for r in records))

def main():
    root = next(p for p in ROOT.iterdir() if p.is_dir() and p.name.casefold() == 'материал')
    report = inventory(root)
    atomic_json(ROOT / 'data/manifest.json', report)
    print(json.dumps({k:v for k,v in report.items() if k != 'files'}, ensure_ascii=False))
    print(json.dumps(dict(Counter(r['extension'] for r in report['files'])), ensure_ascii=False))

if __name__ == '__main__':
    main()
