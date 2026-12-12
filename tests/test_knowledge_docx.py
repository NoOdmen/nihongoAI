import io
import json
import subprocess
import sys
import unittest
import zipfile
from pathlib import Path


WORKER = Path(__file__).resolve().parents[1] / 'scripts' / 'knowledge_extract_docx.py'
WORD = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
WORD_STRICT = 'http://purl.oclc.org/ooxml/wordprocessingml/main'
REL = 'http://schemas.openxmlformats.org/package/2006/relationships'
OFFICE_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/'
OFFICE_REL_STRICT = 'http://purl.oclc.org/ooxml/officeDocument/relationships/'
TYPES = 'http://schemas.openxmlformats.org/package/2006/content-types'
MAIN_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml'


def xml_document(body, namespace=WORD):
    return f'<w:document xmlns:w="{namespace}"><w:body>{body}</w:body></w:document>'


def relationships(body):
    return f'<Relationships xmlns="{REL}">{body}</Relationships>'


def relation(kind='officeDocument', target='word/document.xml', *, mode='', ident='rId1', prefix=OFFICE_REL):
    return f'<Relationship Id="{ident}" Type="{prefix}{kind}" Target="{target}" {mode}/>'


def content_types(content_type=MAIN_TYPE, default=False):
    if default:
        main_type = f'<Default Extension="xml" ContentType="{content_type}"/>'
    else:
        main_type = f'<Override PartName="/word/document.xml" ContentType="{content_type}"/>'
    return (f'<Types xmlns="{TYPES}">'
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            f'{main_type}</Types>')


def package_entries(document, *, package_rels=None, types=None):
    return {
        '[Content_Types].xml': content_types() if types is None else types,
        '_rels/.rels': relationships(relation()) if package_rels is None else package_rels,
        'word/document.xml': document,
    }


def create_zip(entries, compression=zipfile.ZIP_DEFLATED):
    data = io.BytesIO()
    with zipfile.ZipFile(data, 'w', compression) as package:
        for path, content in entries.items():
            package.writestr(path, content)
    return data.getvalue()


def paragraph(text):
    return f'<w:p><w:r><w:t xml:space="preserve">{text}</w:t></w:r></w:p>'


def fragment(text, index):
    return {'text': text, 'position': {'kind': 'docx-paragraph', 'index': index}}


class WordExtractionTests(unittest.TestCase):
    def run_worker(self, data=b'', *args):
        result = subprocess.run([sys.executable, '-I', str(WORKER), *args], input=data,
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=15, check=True)
        self.assertEqual(result.stderr, b'')
        self.assertTrue(result.stdout.endswith(b'\n'))
        return json.loads(result.stdout.decode('utf-8'))

    def assert_rejected(self, data, code, status='failed', paragraph_index=None):
        expected = {'code': code}
        if paragraph_index is not None:
            expected['paragraph'] = paragraph_index
        self.assertEqual(self.run_worker(data), {
            'extractorVersion': 'knowledge-docx-v2', 'status': status, 'fragments': [], 'issues': [expected],
        })

    def test_probe_and_arguments(self):
        self.assertIs(self.run_worker(b'', '--probe'), sys.version_info >= (3, 11))
        self.assert_rejected(b'', 'docx_invalid_package')
        self.assertEqual(self.run_worker(b'', '--unexpected')['issues'], [{'code': 'invalid_arguments'}])
        self.assert_rejected(create_zip(package_entries(xml_document(paragraph(' \ufeff ')))),
                             'docx_paragraph_no_text', paragraph_index=1)

    def test_main_story_keeps_order_whitespace_and_indexes_in_tables(self):
        line = ('<w:p><w:r><w:t xml:space="preserve"> Начало </w:t></w:r><w:hyperlink>'
                '<w:r><w:t>日本語</w:t></w:r></w:hyperlink><w:r><w:tab/><w:t>&lt;буквально&gt;</w:t>'
                '<w:br/><w:t xml:space="preserve">Конец </w:t></w:r></w:p>')
        nested_table = f'<w:tbl><w:tr><w:tc>{paragraph("Вложенная ячейка")}</w:tc></w:tr></w:tbl>'
        table = (f'<w:tbl><w:tr><w:tc>{paragraph("Первый столбец")}</w:tc><w:tc>'
                 f'{paragraph("Второй столбец")}{nested_table}<w:p/></w:tc></w:tr></w:tbl>')
        document = xml_document(line + '<w:p/>' + table + paragraph('Последний абзац'))
        data = create_zip(package_entries(document))
        expected = {
            'extractorVersion': 'knowledge-docx-v2', 'status': 'extracted',
            'fragments': [fragment(' Начало 日本語\t<буквально>\nКонец ', 1), fragment('Первый столбец', 3),
                          fragment('Второй столбец', 4), fragment('Вложенная ячейка', 5), fragment('Последний абзац', 7)],
            'issues': [{'code': 'docx_paragraph_no_text', 'paragraph': 2}, {'code': 'docx_paragraph_no_text', 'paragraph': 6}],
        }
        self.assertEqual(self.run_worker(data), expected)
        self.assertEqual(self.run_worker(data), expected)

    def test_strict_ooxml_and_default_xml_content_type(self):
        document = xml_document(paragraph('日本語'), WORD_STRICT).encode('utf-16')
        data = create_zip(package_entries(document, types=content_types(default=True), package_rels=relationships(
            relation(target='/word/document.xml', mode='TargetMode="Internal"', prefix=OFFICE_REL_STRICT))))
        self.assertEqual(self.run_worker(data)['fragments'], [fragment('日本語', 1)])

    def test_secondary_stories_fields_and_revisions_report_partial_results(self):
        line = ('<w:p><w:r><w:t>Текст</w:t><w:drawing><w:txbxContent><w:p><w:r><w:t>Скрытая рамка</w:t>'
                '</w:r></w:p></w:txbxContent></w:drawing></w:r><w:del><w:r><w:delText>Старая правка</w:delText>'
                '</w:r></w:del><w:fldSimple w:instr="DO NOT RUN"><w:r><w:t> результат</w:t></w:r></w:fldSimple></w:p>')
        entries = package_entries(xml_document(line + f'<w:ins>{paragraph("Непринятая правка")}</w:ins>' + paragraph('Обычный')))
        entries['word/_rels/document.xml.rels'] = relationships(relation('header', 'header1.xml') + relation(
            'hyperlink', 'https://example.invalid/synthetic', mode='TargetMode="External"', ident='rId2'))
        entries['word/header1.xml'] = f'<w:hdr xmlns:w="{WORD}">{paragraph("Текст колонтитула")}</w:hdr>'
        entries['word/vbaProject.bin'] = b'opaque test bytes'
        self.assertEqual(self.run_worker(create_zip(entries)), {
            'extractorVersion': 'knowledge-docx-v2', 'status': 'extracted',
            'fragments': [fragment('Текст результат', 1), fragment('Обычный', 3)],
            'issues': [
                {'code': 'docx_header_footer_ignored'}, {'code': 'docx_external_relationship_ignored'},
                {'code': 'docx_macro_ignored'}, {'code': 'docx_embedded_content_ignored', 'paragraph': 1},
                {'code': 'docx_tracked_change_ignored', 'paragraph': 1}, {'code': 'docx_field_code_ignored', 'paragraph': 1},
                {'code': 'docx_tracked_change_ignored'}, {'code': 'docx_tracked_change_ignored', 'paragraph': 2},
            ],
        })

    def test_ruby_preserves_base_without_duplicating_japanese_reading(self):
        line = ('<w:p><w:pPr><w:numPr/></w:pPr><w:r><w:ruby><w:rubyPr/><w:rt><w:r><w:t>にほん</w:t></w:r></w:rt>'
                '<w:rubyBase><w:r><w:t>日本</w:t></w:r></w:rubyBase></w:ruby><w:t>語</w:t></w:r></w:p>')
        result = self.run_worker(create_zip(package_entries(xml_document(line + line))))
        self.assertEqual(result['fragments'], [fragment('日本語', 1), fragment('日本語', 2)])
        self.assertEqual(result['issues'], [{'code': 'docx_numbering_ignored'}, {'code': 'docx_ruby_reading_ignored'}])

    def test_text_boxes_use_one_visible_branch_and_keep_outer_paragraph_positions(self):
        ns = ('xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" '
              'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" '
              'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
              'xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape" '
              'xmlns:v="urn:schemas-microsoft-com:vml"')
        modern = ('<w:drawing><wp:anchor><a:graphic><a:graphicData><wps:wsp><wps:txbx><w:txbxContent>'
                  f'{paragraph("一行目")}{paragraph("二行目")}{paragraph("二行目")}'
                  '</w:txbxContent></wps:txbx></wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing>')
        legacy = ('<w:pict><v:group><v:shape><v:textbox><w:txbxContent>'
                  f'{paragraph("互換表示")}'
                  '</w:txbxContent></v:textbox></v:shape></v:group></w:pict>')

        def alternate(choice):
            return (f'<mc:AlternateContent {ns}><mc:Choice Requires="wps">{choice}</mc:Choice>'
                    f'<mc:Fallback>{legacy}</mc:Fallback></mc:AlternateContent>')

        document = xml_document(
            f'{paragraph("Обычный текст")}<w:p><w:r>{alternate(modern)}</w:r></w:p>'
            f'<w:p><w:r><w:t>Обычная опора</w:t>{alternate(modern)}</w:r></w:p>'
            f'<w:p><w:r>{alternate("<w:drawing/>")}</w:r></w:p>{paragraph("Последняя опора")}')
        result = self.run_worker(create_zip(package_entries(document)))
        self.assertEqual(result['fragments'], [fragment('Обычный текст', 1), fragment('一行目\n二行目\n二行目', 2),
                                              fragment('Обычная опора', 3), fragment('互換表示', 4),
                                              fragment('Последняя опора', 5)])
        self.assertEqual(result['issues'], [{'code': 'docx_text_box_text_extracted', 'paragraph': 2},
                                           {'code': 'docx_alternate_content_ignored', 'paragraph': 3},
                                           {'code': 'docx_text_box_text_extracted', 'paragraph': 4}])

    def test_package_identity_requires_internal_main_relationship_and_regular_docx_type(self):
        document = xml_document(paragraph('содержимое'))
        for invalid_relations in (
            relation(target='/word/document.xml', mode='TargetMode="External"'),
            relation(target='word/../word/document.xml'), relation(target='word/not-the-main.xml'),
            relation() + relation(ident='rId2'), relation('styles'),
        ):
            self.assert_rejected(create_zip(package_entries(document, package_rels=relationships(invalid_relations))),
                                 'docx_invalid_main_relationship')
        macro = 'application/vnd.ms-word.document.macroEnabled.main+xml'
        self.assert_rejected(create_zip(package_entries(document, types=content_types(macro))),
                             'docx_main_content_type_unsupported', status='unsupported')
        self.assert_rejected(create_zip(package_entries(document, types=f'<Types xmlns="{TYPES}"/>')),
                             'docx_invalid_content_types')

    def test_rejects_dtd_entity_declarations_and_malformed_xml(self):
        document = xml_document(paragraph('тест'))
        doctype = '<!DOCTYPE document [<!ENTITY synthetic "вставка">]>'
        for part in ('word/document.xml', '[Content_Types].xml', '_rels/.rels'):
            entries = package_entries(document)
            entries[part] = (doctype + entries[part]).encode('utf-16')
            self.assert_rejected(create_zip(entries), 'docx_forbidden_xml')
        self.assert_rejected(create_zip(package_entries(xml_document(paragraph('&unknown;')))), 'docx_invalid_xml')
        self.assert_rejected(create_zip(package_entries(document[:-4])), 'docx_invalid_xml')
        self.assert_rejected(create_zip(package_entries(f'<w:document xmlns:w="{WORD}"/>')), 'docx_invalid_document')

    def test_rejects_broken_zip_and_unsafe_entry_names(self):
        entries = package_entries(xml_document(paragraph('text')))
        data = create_zip(entries, zipfile.ZIP_STORED)
        self.assert_rejected(data[:-1], 'docx_invalid_package')
        self.assert_rejected(data.replace(b'>text<', b'>bits<'), 'docx_invalid_package')
        self.assert_rejected(create_zip({**entries, '../outside.xml': b'no'}), 'docx_invalid_package')
        self.assert_rejected(create_zip({**entries, 'WORD/DOCUMENT.XML': '<duplicate/>'}), 'docx_invalid_package')

    def test_limits_fail_without_partial_fragments_but_issue_detail_is_capped(self):
        document = lambda body: create_zip(package_entries(xml_document(body)))
        self.assert_rejected(b'x' * (16 * 1024 * 1024 + 1), 'source_size_limit')
        self.assert_rejected(document(paragraph('x' * (8 * 1024 * 1024))), 'docx_xml_limit')
        entries = package_entries(xml_document(paragraph('text')))
        entries['word/media/opaque.bin'] = b'\x00' * (16 * 1024 * 1024 + 1)
        self.assert_rejected(create_zip(entries), 'docx_archive_limit')
        self.assert_rejected(document(paragraph('x' * (2 * 1024 * 1024)) + paragraph('x')), 'docx_text_limit', paragraph_index=2)
        self.assert_rejected(document(paragraph('x') * 10_001), 'docx_paragraph_limit', paragraph_index=10_001)
        self.assert_rejected(document('<w:sdtContent>' * 150 + paragraph('deep') + '</w:sdtContent>' * 150), 'docx_xml_limit')
        result = self.run_worker(document('<w:p/>' * 1100 + paragraph('Остался текст')))
        self.assertEqual(result['status'], 'extracted')
        self.assertEqual(result['fragments'], [fragment('Остался текст', 1101)])
        self.assertLessEqual(len(result['issues']), 1000)
        self.assertIn({'code': 'docx_issue_detail_limit'}, result['issues'])
        self.assertIn({'code': 'docx_paragraph_no_text'}, result['issues'])


if __name__ == '__main__':
    unittest.main()
