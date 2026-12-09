"""Bounded, read-only Hanabira metadata; source labels are not JLPT certification."""
import hashlib
import argparse
import json
import os
import tempfile
import zipfile
from pathlib import Path
from .import_json import parse
from .inventory import archive_entries

VERSION = 'hanabira-metadata-1'
REPO = 'https://github.com/tristcoil/hanabira.org-japanese-content'
LICENSE = 'https://creativecommons.org/licenses/by/4.0/'
ATTRIBUTION = 'hanabira.org — https://hanabira.org'
HASHES = {
    'N1':'09c60b090bbf265830f82569d538621c7a7c6d3a10fc178727ca606b4e8a590a',
    'N2':'55a4f7ea6ca172f35a4f5894b6c6b21182522818f5c728fcbd27b428b5a150cb',
    'N3':'0a3b606050f9b9f9c945dec80e1ca8a2da1777addcfb2506483df98338b07487',
    'N4':'550eb4a2e33d0327d33314d0fb125d381c11707768e51169d56f7affa8474625',
    'N5':'ea9d6d8821d615b9f49b0695987a433da0d61cb7fded2c03f6b965e37179c84b',
}
PREFIX = 'hanabira.org-japanese-content-main/grammar_json/'
LICENSE_HASH = 'f2328e6117d53ef0d6df841b905852826ce733f8e6d9e422c64f375d18cfe63d'
README_HASH = '2b84ee9bc660b7a243b9083f9ca5fd86fef5ee8acce661235804fc781c4eafec'


def read_metadata(archive_path, level, offset=0, limit=20):
    if level not in HASHES or type(offset) is not int or offset < 0 or type(limit) is not int or not 1 <= limit <= 100:
        raise ValueError('Некорректный диапазон или уровень источника')
    member = f'{PREFIX}grammar_ja_{level}_full_alphabetical_0001.json'
    with zipfile.ZipFile(archive_path) as archive:
        archive_entries(archive)
        info = archive.getinfo(member)
        if info.file_size > 2_000_000:
            raise ValueError('Источник слишком велик')
        raw = archive.read(info)
    checksum = hashlib.sha256(raw).hexdigest()
    if checksum != HASHES[level]:
        raise ValueError('Версия источника не совпадает с проверенным хэшем')
    records, issues = parse(raw)
    entries = [{'id':f'{checksum}:{record["locator"]}', 'locator':record['locator'],
                'title':record['raw']['title'], 'source_level_label':level,
                'quality':'review_needed', 'explanation_language':'en',
                'translation_language':'en'} for record in records[offset:offset+limit]]
    return {'version':VERSION, 'source':REPO, 'member':member, 'sha256':checksum,
            'license':'CC BY 4.0', 'license_url':LICENSE, 'attribution':ATTRIBUTION,
            'source_level_label':level, 'coverage':'source_label_only',
            'quality':'review_needed', 'total':len(records), 'quarantined':len(issues),
            'offset':offset, 'limit':limit, 'entries':entries}


def coverage_report(archive_path):
    result = {'schema':1, 'version':VERSION, 'source':REPO, 'license':'CC BY 4.0',
              'license_url':LICENSE, 'attribution':ATTRIBUTION, 'quality':'review_needed',
              'language':'en', 'coverage':'source_label_only', 'license_status':'unavailable', 'levels':[]}
    try:
        with zipfile.ZipFile(archive_path) as archive:
            archive_entries(archive)
            def matches(name, expected):
                info = archive.getinfo('hanabira.org-japanese-content-main/' + name)
                return info.file_size <= 10000 and hashlib.sha256(archive.read(info)).hexdigest() == expected
            if not matches('LICENSE',LICENSE_HASH) or not matches('README.md',README_HASH):
                result['license_status'] = 'changed'
            else:
                result['license_status'] = 'matched'
    except (OSError, KeyError, zipfile.BadZipFile, ValueError):
        pass
    for level in ('N5','N4','N3','N2','N1'):
        item = {'source_level_label':level, 'status':'unavailable', 'valid':None, 'quarantined':None, 'total':None, 'sha256':None}
        if result['license_status'] == 'matched':
            try:
                metadata = read_metadata(archive_path,level,0,1)
                item.update(status='matched',valid=metadata['total'],quarantined=metadata['quarantined'],
                            total=metadata['total']+metadata['quarantined'],sha256=metadata['sha256'])
            except KeyError:
                item['status'] = 'missing'
            except ValueError:
                item['status'] = 'changed_or_invalid'
            except (OSError, zipfile.BadZipFile):
                pass
        result['levels'].append(item)
    return result


def main(argv=None):
    parser = argparse.ArgumentParser(description='Создать локальный отчёт метаданных Hanabira без импорта контента.')
    parser.add_argument('--archive',type=Path,default=Path('МАТЕРИАЛ/Hanabira/Hanabira_content.zip'))
    parser.add_argument('--output',type=Path,default=Path('data/hanabira-coverage.json'))
    args = parser.parse_args(argv)
    report = coverage_report(args.archive)
    args.output.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.NamedTemporaryFile('w',encoding='utf-8',dir=args.output.parent,delete=False) as stream:
        temp = Path(stream.name)
        try:
            json.dump(report,stream,ensure_ascii=False,indent=2)
        except Exception:
            temp.unlink(missing_ok=True)
            raise
    try:
        os.replace(temp,args.output)
    finally:
        temp.unlink(missing_ok=True)
    print(json.dumps({'output':str(args.output),'license_status':report['license_status'],'levels':report['levels']},ensure_ascii=False))
    return 0 if all(item['status']=='matched' for item in report['levels']) else 1


if __name__ == '__main__':
    raise SystemExit(main())
