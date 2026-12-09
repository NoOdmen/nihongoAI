"""Conservative, plain-text projection of verified Anki template patterns."""
import argparse
import hashlib
import html
import json
import re
import sqlite3
import tempfile
from contextlib import closing
from html.parser import HTMLParser
from pathlib import Path
from .import_apkg import _fields
from .inventory import ROOT, atomic_json

class Text(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True); self.parts=[]; self.skip=0
    def handle_starttag(self, tag, attrs):
        if tag in ('script','style','iframe','object'): self.skip+=1
        elif not self.skip and tag in ('br','hr','p','div','li','tr'): self.parts.append('\n')
    def handle_endtag(self, tag):
        if tag in ('script','style','iframe','object') and self.skip: self.skip-=1
        elif not self.skip and tag in ('p','div','li','tr'): self.parts.append('\n')
    def handle_data(self, data):
        if not self.skip: self.parts.append(data)
    def result(self): return '\n'.join(line.strip() for line in ''.join(self.parts).splitlines() if line.strip())

def plain(value):
    parser=Text(); parser.feed(value); parser.close()
    return re.sub(r'\[sound:[^\]]*\]', '', parser.result()).strip()

def furigana(value):
    # Anki ruby syntax base[reading] is flattened without executing HTML.
    return re.sub(r'([^\s\[\]]+)\[([^\[\]]+)\]',r'\1 (\2)',value)

def template_parts(config):
    values={}
    for number,wire,value in _fields(config):
        if number in (1,2):
            if wire!=2 or number in values: raise ValueError('Некорректный шаблон')
            values[number]=value.decode('utf-8')
    if set(values)!={1,2}: raise ValueError('Неполный шаблон')
    return values[1],values[2]

def recognized(fields, question, answer):
    # Allow exact known template expressions, independent of local model IDs.
    if fields==['Expression','Meaning','Reading','Lesson Number']:
        q=question.strip(); a=answer.strip()
        if q=='{{furigana:Reading}}' and a=='{{FrontSide}}\n\n<hr id=answer>\n\n{{Meaning}}': return 'reading_meaning'
        if q=='{{Meaning}}' and a=='{{FrontSide}}\n\n<hr id=answer>\n\n{{furigana:Reading}}': return 'meaning_reading'
    if fields==['Expression','Reading','Meaning','Notes']:
        # Verify the exact templates by digest; no template code is executed.
        expected_q='5630693e69734e8b1e722ef10e7b2cafa407f04c446ac32d917fe479803e8e3f'
        expected_a='77b5f94f4093aa34b717a305190810ae6d8f983f2a207cfb494c26fb4624d88c'
        if hashlib.sha256(question.encode()).hexdigest()==expected_q and hashlib.sha256(answer.encode()).hexdigest()==expected_a: return 'expression_details'
    return None

def project(store_path, checksum=None):
    with closing(sqlite3.connect(Path(store_path).resolve().as_uri()+'?mode=ro',uri=True)) as store:
        store.execute('PRAGMA query_only=ON'); store.execute('PRAGMA trusted_schema=OFF')
        rows=store.execute('SELECT sha256,collection FROM apkg_imports WHERE (? IS NULL OR sha256=?)',(checksum,checksum)).fetchall()
    if len(rows)!=1: raise ValueError('Укажите ровно один импорт колоды')
    with tempfile.TemporaryDirectory(prefix='nihongo-projection-') as name:
        path=Path(name)/'collection'; path.write_bytes(rows[0][1])
        with closing(sqlite3.connect(path.as_uri()+'?mode=ro&immutable=1',uri=True)) as db:
            db.execute('PRAGMA trusted_schema=OFF'); db.execute('PRAGMA query_only=ON')
            fields={}; templates={}; decks={}
            for model,ordinal,field in db.execute('SELECT ntid,ord,name FROM fields NOT INDEXED ORDER BY ntid,ord'):
                group=fields.setdefault(model,[])
                if ordinal!=len(group): raise ValueError('Несогласованный порядок полей')
                group.append(field)
            for model,ordinal,config in db.execute('SELECT ntid,ord,config FROM templates NOT INDEXED'):
                try: templates[(model,ordinal)]=recognized(fields.get(model),*template_parts(config))
                except (ValueError,UnicodeError): templates[(model,ordinal)]=None
            for deck,name in db.execute('SELECT id,name FROM decks NOT INDEXED'):
                decks[deck]=plain(name.replace('\x1f',' › '))
            cards=[]; unsupported=empty=0
            for cid,did,ordinal,model,flds in db.execute('SELECT cards.id,cards.did,cards.ord,notes.mid,notes.flds FROM cards NOT INDEXED JOIN notes ON cards.nid=notes.id ORDER BY cards.id'):
                mode=templates.get((model,ordinal)); vals=flds.split('\x1f')
                if not mode or len(vals)!=len(fields.get(model,[])) or did not in decks: unsupported+=1; continue
                if mode=='reading_meaning': front,back=furigana(vals[2]),vals[1]
                elif mode=='meaning_reading': front,back=vals[1],furigana(vals[2])
                else: front,back=vals[0], '\n'.join(furigana(v) for v in vals[1:] if v.strip())
                front,back=plain(front),plain(back)
                if not front or not back: empty+=1; continue
                cards.append(dict(id=str(cid),deck=decks[did],front=front,back=back))
    return dict(cards=cards,report=dict(total=len(cards)+unsupported+empty,projected=len(cards),unsupported=unsupported,empty=empty,source_sha256=rows[0][0]))

if __name__=='__main__':
    parser=argparse.ArgumentParser(); parser.add_argument('--sha256'); args=parser.parse_args()
    result=project(ROOT/'data/apkg-staging.sqlite',args.sha256)
    atomic_json(ROOT/'data/anki-cards.json',{'cards':result['cards']})
    print(json.dumps(result['report'],ensure_ascii=False))
