"""Проверенный вариант схемы Hanabira; остальные JSON не угадываем."""
import argparse
import hashlib
import json
import sqlite3
import zipfile
from contextlib import closing
from datetime import datetime, timezone
from .inventory import ROOT, archive_entries

VERSION = 'hanabira-json-1'
MEMBER = 'hanabira.org-japanese-content-main/grammar_json/grammar_ja_N5_full_alphabetical_0001.json'

def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError('Повторяющийся ключ JSON')
        result[key] = value
    return result

def parse(raw):
    rows = json.loads(raw.decode('utf-8-sig'), object_pairs_hook=unique_object,
                      parse_constant=lambda value: (_ for _ in ()).throw(ValueError('Нечисловая константа')))
    if not isinstance(rows, list) or len(rows) > 20000:
        raise ValueError('Ожидался ограниченный массив грамматики')
    records, issues = [], []
    for index, row in enumerate(rows):
        locator = f'$[{index}]'
        valid = isinstance(row, dict) and all(isinstance(row.get(k), str) and row[k].strip()
            for k in ('title','short_explanation','long_explanation','formation'))
        examples = row.get('examples') if isinstance(row, dict) else None
        valid = valid and isinstance(examples, list) and bool(examples) and all(
            isinstance(e, dict) and all(isinstance(e.get(k), str) and e[k].strip() for k in ('jp','en'))
            for e in examples)
        if not valid:
            issues.append(dict(locator=locator, reason='invalid_schema', raw=row))
        else:
            records.append(dict(locator=locator, raw=row, explanation_language='en',
                                translation_language='en', quality='review_needed'))
    return records, issues

def import_archive(path, db_path, dry_run=False, member=MEMBER):
    with zipfile.ZipFile(path) as archive:
        archive_entries(archive)
        raw = archive.read(member)
    checksum = hashlib.sha256(raw).hexdigest()
    source = 'Hanabira/Hanabira_content.zip!/' + member
    from .staging import run_import
    def load():
        try:
            return parse(raw)
        except (ValueError, UnicodeError, RecursionError):
            return [], [dict(locator='$', reason='invalid_document')]
    return run_import(db_path, source, checksum, VERSION, load, dry_run)

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--dry-run', action='store_true')
    args = parser.parse_args()
    root = next(p for p in ROOT.iterdir() if p.is_dir() and p.name.casefold() == 'материал')
    report = import_archive(root/'Hanabira/Hanabira_content.zip',ROOT/'data/content.sqlite',args.dry_run)
    if not args.dry_run:
        with (ROOT/'data/import-runs.jsonl').open('a',encoding='utf-8') as f:
            f.write(json.dumps(report,ensure_ascii=False)+'\n')
    print(json.dumps(report,ensure_ascii=False))
