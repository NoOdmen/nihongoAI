"""Извлечение HTML в staging без выполнения скриптов и без публикации текста."""
import hashlib
import json
import sqlite3
import zipfile
from contextlib import closing
from html.parser import HTMLParser
from .inventory import ROOT, archive_entries

VERSION = 'html-1'

class Parser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.skip = 0
        self.ruby = None
        self.reading = False
        self.lines = []
        self.text = []
        self.rubies = []
        self.links = []

    def flush(self):
        text = ' '.join(''.join(self.text).split())
        if text:
            self.lines.append(dict(locator=f'block/{len(self.lines)}',text=text,ruby=self.rubies,links=self.links))
        self.text, self.rubies, self.links = [], [], []

    def handle_starttag(self, tag, attrs):
        if tag in ('script','style','nav','noscript'):
            self.skip += 1
        if self.skip:
            return
        if tag in ('p','div','h1','h2','h3','h4','li','tr','section','br'):
            self.flush()
        if tag == 'ruby':
            self.ruby = dict(base='',reading='')
        if tag in ('rt','rp'):
            self.reading = tag
        if tag == 'a':
            href = dict(attrs).get('href','')
            # Только происхождение ссылки, никогда не HTML и не исполняемый URL.
            if href and not href.lower().startswith(('javascript:','data:','vbscript:')):
                self.links.append(href)

    def handle_endtag(self, tag):
        if tag in ('script','style','nav','noscript'):
            self.skip = max(0,self.skip-1)
            return
        if self.skip:
            return
        if tag in ('rt','rp'):
            self.reading = False
        if tag == 'ruby' and self.ruby is not None:
            self.text.append(self.ruby['base'])
            self.rubies.append(self.ruby)
            self.ruby = None
        if tag in ('p','div','h1','h2','h3','h4','li','tr','section'):
            self.flush()

    def handle_data(self, data):
        if self.skip:
            return
        if self.ruby is not None:
            if self.reading != 'rp':
                self.ruby['reading' if self.reading == 'rt' else 'base'] += data
        else:
            self.text.append(data)

def parse(raw):
    parser = Parser()
    parser.feed(raw.decode('utf-8-sig',errors='strict'))
    parser.close()
    parser.flush()
    return parser.lines

def import_archive(path, db_path, limit=1):
    db_path.parent.mkdir(parents=True,exist_ok=True)
    report=[]
    with zipfile.ZipFile(path) as z, closing(sqlite3.connect(db_path)) as db:
        entries=archive_entries(z)
        db.executescript('''CREATE TABLE IF NOT EXISTS runs(source TEXT, hash TEXT, version TEXT, count INTEGER,
            PRIMARY KEY(source,hash,version));
            CREATE TABLE IF NOT EXISTS staged(source TEXT, hash TEXT, version TEXT, locator TEXT, payload TEXT,
            quality TEXT DEFAULT 'review_needed', license TEXT DEFAULT 'unverified',
            PRIMARY KEY(source,hash,version,locator));''')
        candidates=sorted((i for i in entries if i.filename.lower().endswith(('.html','.htm'))),key=lambda i:i.filename)
        for entry in candidates[:limit]:
            raw=z.read(entry)
            checksum=hashlib.sha256(raw).hexdigest()
            source='TaeKim/TaeKim_RU.zip!/'+entry.filename
            old=db.execute('SELECT count FROM runs WHERE source=? AND hash=? AND version=?',(source,checksum,VERSION)).fetchone()
            if old:
                report.append(dict(source=source,status='skipped',records=old[0]))
                continue
            try:
                records=parse(raw)
                with db:
                    db.executemany('INSERT INTO staged(source,hash,version,locator,payload) VALUES(?,?,?,?,?)',
                        [(source,checksum,VERSION,r['locator'],json.dumps(r,ensure_ascii=False)) for r in records])
                    db.execute('INSERT INTO runs VALUES(?,?,?,?)',(source,checksum,VERSION,len(records)))
                report.append(dict(source=source,status='parsed',records=len(records)))
            except (UnicodeError, ValueError) as e:
                report.append(dict(source=source,status='quarantine',error=type(e).__name__))
    return report

if __name__ == '__main__':
    root=next(p for p in ROOT.iterdir() if p.is_dir() and p.name.casefold()=='материал')
    report=import_archive(root/'TaeKim/TaeKim_RU.zip',ROOT/'data/content.sqlite')
    with (ROOT/'data/import-runs.jsonl').open('a',encoding='utf-8') as f:
        for item in report: f.write(json.dumps(item,ensure_ascii=False)+'\n')
    print(json.dumps(report,ensure_ascii=False))
