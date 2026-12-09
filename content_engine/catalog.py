"""Каталог версий из завершённого batch-отчёта, без изменения staging."""
import json
import sqlite3
from contextlib import closing
from .inventory import ROOT, atomic_json

def build(db_path,report):
    if report.get('dry_run') is not False or report.get('failures') or 'summary' not in report:
        raise ValueError('Нужен завершённый успешный apply-отчёт')
    sources=[];seen=set()
    with closing(sqlite3.connect(db_path.resolve().as_uri()+'?mode=ro',uri=True)) as db:
        for item in report['results']:
            source=item['source'];key=(source,item['hash'],item['version'])
            if source in seen: raise ValueError('Повтор источника в отчёте')
            seen.add(source)
            if item['status'] not in ('parsed','skipped'): raise ValueError('Незавершённый импорт')
            run=db.execute('SELECT count FROM runs WHERE source=? AND hash=? AND version=?',key).fetchone()
            rows=db.execute('SELECT quality,license,count(*) FROM staged WHERE source=? AND hash=? AND version=? GROUP BY quality,license',key).fetchall()
            count=sum(r[2] for r in rows)
            if run is None or run[0]!=count or count!=item['records']: raise ValueError('Количество записей не совпадает с отчётом')
            issues=db.execute('SELECT count(*) FROM import_issues WHERE source=? AND hash=? AND version=?',key).fetchone()[0]
            if issues!=item['quarantined']: raise ValueError('Карантин не совпадает с отчётом')
            # Язык объявляем только там, где он явно задан проверенной схемой.
            languages={}
            for (raw,) in db.execute('SELECT payload FROM staged WHERE source=? AND hash=? AND version=?',key):
                payload=json.loads(raw)
                lang=payload.get('translation_language','und')
                languages[lang]=languages.get(lang,0)+1
            sources.append(dict(source=source,source_id=item['source_id'],hash=item['hash'],version=item['version'],
                records=count,quarantined=issues,translation_languages=languages,
                quality=[dict(status=r[0],license=r[1],records=r[2]) for r in rows]))
    if len(sources)!=report['summary']['sources']: raise ValueError('Неполный отчёт')
    return dict(schema=1,batch_at=report['at'],sources=sources,count=len(sources),records=sum(s['records'] for s in sources),
                note='und — язык не размечен. Каталог промежуточных данных, не готовых уроков.')

def publish(db_path, report, path):
    catalog = build(db_path, report)
    atomic_json(path, catalog)
    return catalog

if __name__=='__main__':
    report=json.loads((ROOT/'data/batch-apply.json').read_text(encoding='utf-8'))
    catalog=publish(ROOT/'data/content.sqlite', report, ROOT/'data/catalog.json')
    print(json.dumps(dict(sources=catalog['count'],records=catalog['records']),ensure_ascii=False))
