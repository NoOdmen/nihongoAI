"""Извлечение HTML в staging без выполнения скриптов и без публикации текста."""
import hashlib
import json
import sqlite3
import zipfile
from contextlib import closing
from html.parser import HTMLParser
from .inventory import ROOT, archive_entries

VERSION = 'html-1'
ENCODING_OVERRIDES = {
    'e475d527542fd5d04c4e55bbca963b7f6683a4fa75de3f82218251495622bb4b': 'shift_jis',
}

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

def parse(raw, encoding='utf-8-sig'):
    parser = Parser()
    parser.feed(raw.decode(encoding,errors='strict'))
    parser.close()
    parser.flush()
    for row in parser.lines:
        row['encoding'] = encoding
    return parser.lines

def import_archive(path, db_path, limit=1, dry_run=False, source_prefix='TaeKim/TaeKim_RU.zip'):
    from .staging import run_import
    report=[]
    with zipfile.ZipFile(path) as z:
        entries=archive_entries(z)
        candidates=sorted((i for i in entries if i.filename.lower().endswith(('.html','.htm'))),key=lambda i:i.filename)
        for entry in candidates[:limit]:
            raw=z.read(entry)
            checksum=hashlib.sha256(raw).hexdigest()
            source=source_prefix+'!/'+entry.filename
            encoding=ENCODING_OVERRIDES.get(checksum,'utf-8-sig')
            version=VERSION if encoding=='utf-8-sig' else VERSION+'-shift-jis-1'
            def load():
                try:
                    return parse(raw,encoding), []
                except (UnicodeError, ValueError) as error:
                    return [], [dict(locator='$', reason='invalid_html',encoding=encoding,error=type(error).__name__)]
            report.append(run_import(db_path, source, checksum, version, load, dry_run))
    return report

if __name__ == '__main__':
    root=next(p for p in ROOT.iterdir() if p.is_dir() and p.name.casefold()=='материал')
    report=import_archive(root/'TaeKim/TaeKim_RU.zip',ROOT/'data/content.sqlite')
    with (ROOT/'data/import-runs.jsonl').open('a',encoding='utf-8') as f:
        for item in report: f.write(json.dumps(item,ensure_ascii=False)+'\n')
    print(json.dumps(report,ensure_ascii=False))
