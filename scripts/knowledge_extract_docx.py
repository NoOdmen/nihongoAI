"""Read the main story of a bounded DOCX package from stdin."""

import io
import json
import struct
import sys
import zipfile
import zlib
from xml.etree.ElementTree import TreeBuilder
from xml.parsers import expat


EXTRACTOR_VERSION = 'knowledge-docx-v2'
MAX_SOURCE_BYTES = 16 * 1024 * 1024
MAX_PACKAGE_BYTES = 64 * 1024 * 1024
MAX_ARCHIVE_ENTRIES = 2048
MAX_DIRECTORY_BYTES = 2 * 1024 * 1024
MAX_METADATA_BYTES = 256 * 1024
MAX_DOCUMENT_BYTES = 8 * 1024 * 1024
MAX_XML_DEPTH = 128
MAX_XML_ELEMENTS = 250_000
MAX_PARAGRAPHS = 10_000
MAX_TEXT_BYTES = 2 * 1024 * 1024
MAX_ISSUES = 1000
# Preserve room for one document-level issue per omission kind after the
# numbered detail budget is exhausted.
MAX_DETAILED_ISSUES = MAX_ISSUES - 32

MAIN_PART = 'word/document.xml'
CONTENT_TYPES = '{http://schemas.openxmlformats.org/package/2006/content-types}'
RELATIONSHIPS = '{http://schemas.openxmlformats.org/package/2006/relationships}'
OFFICE_RELATIONSHIPS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/'
STRICT_OFFICE_RELATIONSHIPS = 'http://purl.oclc.org/ooxml/officeDocument/relationships/'
DOCUMENT_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml'
WORD_NAMESPACES = (
    '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}',
    '{http://purl.oclc.org/ooxml/wordprocessingml/main}',
)
MATH_NAMESPACES = (
    '{http://schemas.openxmlformats.org/officeDocument/2006/math}',
    '{http://purl.oclc.org/ooxml/officeDocument/math}',
)
COMPATIBILITY = '{http://schemas.openxmlformats.org/markup-compatibility/2006}'
ALTERNATE_CONTENT = COMPATIBILITY + 'AlternateContent'
DRAWING = '{http://schemas.openxmlformats.org/drawingml/2006/main}'
WORD_DRAWING = '{http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing}'
WORD_SHAPE = '{http://schemas.microsoft.com/office/word/2010/wordprocessingShape}'
WORD_GROUP = '{http://schemas.microsoft.com/office/word/2010/wordprocessingGroup}'
VML = '{urn:schemas-microsoft-com:vml}'
TEXT_BOX_CONTAINERS = frozenset({WORD_SHAPE + 'txbx', VML + 'textbox'})
SHAPE_CONTAINERS = TEXT_BOX_CONTAINERS | frozenset({
    WORD_DRAWING + 'anchor', WORD_DRAWING + 'inline', DRAWING + 'graphic', DRAWING + 'graphicData',
    WORD_GROUP + 'wgp', WORD_SHAPE + 'wsp', VML + 'group', VML + 'shape', VML + 'rect',
})
ZIP_END = struct.Struct('<4s4H2LH')
XML_NAME_SEPARATOR = '\x1f'

BLOCK_CONTAINERS = frozenset({'body', 'tbl', 'tr', 'tc', 'sdt', 'sdtContent', 'customXml', 'smartTag'})
INLINE_CONTAINERS = frozenset({'p', 'r', 'hyperlink', 'sdt', 'sdtContent', 'customXml', 'smartTag', 'fldSimple', 'rubyBase'})
TRACKED_CHANGES = frozenset({'ins', 'del', 'moveFrom', 'moveTo', 'delText', 'delInstrText'})
EMBEDDED_CONTENT = frozenset({'drawing', 'pict', 'object', 'txbxContent', 'altChunk', 'subDoc', 'contentPart'})
STORY_MARKERS = {
    'headerReference': 'docx_header_footer_ignored', 'footerReference': 'docx_header_footer_ignored',
    'footnoteReference': 'docx_notes_ignored', 'endnoteReference': 'docx_notes_ignored',
    'commentReference': 'docx_comments_ignored', 'commentRangeStart': 'docx_comments_ignored',
}
STORY_RELATIONSHIPS = {
    'header': 'docx_header_footer_ignored', 'footer': 'docx_header_footer_ignored',
    'footnotes': 'docx_notes_ignored', 'endnotes': 'docx_notes_ignored',
    'comments': 'docx_comments_ignored', 'glossaryDocument': 'docx_embedded_content_ignored',
}
TEXT_CONTROLS = {'tab': '\t', 'ptab': '\t', 'br': '\n', 'cr': '\n', 'noBreakHyphen': '\u2011', 'softHyphen': '\u00ad'}


def issue(code, paragraph=None):
    return {'code': code} if paragraph is None else {'code': code, 'paragraph': paragraph}


def has_text(value):
    return bool(value.replace('\ufeff', '').strip())


class RejectedDocument(Exception):
    def __init__(self, code, paragraph=None, *, status='failed'):
        super().__init__(code)
        self.issue = issue(code, paragraph)
        self.status = status


def report(status, fragments, issues):
    return {'extractorVersion': EXTRACTOR_VERSION, 'status': status, 'fragments': fragments, 'issues': issues}


def archive_entry_count(data):
    # Bound central directory allocation before ZipFile builds its index.
    end = data.rfind(b'PK\x05\x06', max(0, len(data) - ZIP_END.size - 0xffff))
    if not data.startswith(b'PK\x03\x04') or end < 0 or end + ZIP_END.size > len(data):
        raise RejectedDocument('docx_invalid_package')
    _, disk, directory_disk, disk_count, count, size, offset, comment_size = ZIP_END.unpack_from(data, end)
    if disk or directory_disk or disk_count != count or end + ZIP_END.size + comment_size != len(data):
        raise RejectedDocument('docx_invalid_package')
    if count > MAX_ARCHIVE_ENTRIES or size > MAX_DIRECTORY_BYTES:
        raise RejectedDocument('docx_archive_limit')
    if not count or offset + size != end:
        raise RejectedDocument('docx_invalid_package')
    return count


def validate_entries(package, count):
    entries = package.infolist()
    if len(entries) != count:
        raise RejectedDocument('docx_invalid_package')
    names = set()
    package_size = 0
    for entry in entries:
        name = entry.filename[:-1] if entry.is_dir() else entry.filename
        key = name.casefold()
        if (entry.filename != entry.orig_filename or key in names or '\\' in name or ':' in name or
                any(part in ('', '.', '..') for part in name.split('/')) or
                any(ord(character) < 32 or ord(character) == 127 for character in name)):
            raise RejectedDocument('docx_invalid_package')
        if entry.flag_bits & 1:
            raise RejectedDocument('docx_encrypted_package')
        if entry.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED):
            raise RejectedDocument('docx_unsupported_zip_compression')
        names.add(key)
        package_size += entry.file_size
        if entry.file_size > MAX_SOURCE_BYTES or package_size > MAX_PACKAGE_BYTES:
            raise RejectedDocument('docx_archive_limit')


def expanded_name(name):
    namespace, separator, local_name = name.partition(XML_NAME_SEPARATOR)
    return f'{{{namespace}}}{local_name}' if separator else name


def read_xml(package, path, limit):
    entry = package.getinfo(path)
    if entry.file_size > limit:
        raise RejectedDocument('docx_xml_limit')
    with package.open(entry) as stream:
        data = stream.read(limit + 1)
    if len(data) > limit:
        raise RejectedDocument('docx_xml_limit')
    if len(data) != entry.file_size:
        raise RejectedDocument('docx_invalid_package')

    tree = TreeBuilder()
    parser = expat.ParserCreate(namespace_separator=XML_NAME_SEPARATOR)
    depth = 0
    elements = 0

    def start(name, attrs):
        nonlocal depth, elements
        depth += 1
        elements += 1
        if depth > MAX_XML_DEPTH or elements > MAX_XML_ELEMENTS or len(attrs) > 64:
            raise RejectedDocument('docx_xml_limit')
        tree.start(expanded_name(name), {expanded_name(key): value for key, value in attrs.items()})

    def end(name):
        nonlocal depth
        tree.end(expanded_name(name))
        depth -= 1

    def forbidden(*_args):
        raise RejectedDocument('docx_forbidden_xml')

    parser.StartElementHandler = start
    parser.EndElementHandler = end
    parser.CharacterDataHandler = tree.data
    parser.StartDoctypeDeclHandler = forbidden
    parser.EntityDeclHandler = forbidden
    parser.ExternalEntityRefHandler = forbidden
    parser.SetParamEntityParsing(expat.XML_PARAM_ENTITY_PARSING_NEVER)
    parser.Parse(data, True)
    return tree.close()


def read_relationships(package, path):
    root = read_xml(package, path, MAX_METADATA_BYTES)
    if root.tag != RELATIONSHIPS + 'Relationships':
        raise RejectedDocument('docx_invalid_relationships')
    ids = set()
    for relation in root:
        ident, kind, target = (relation.get(key) for key in ('Id', 'Type', 'Target'))
        mode = relation.get('TargetMode', 'Internal')
        if (relation.tag != RELATIONSHIPS + 'Relationship' or not ident or not kind or not target or
                ident in ids or mode not in ('Internal', 'External')):
            raise RejectedDocument('docx_invalid_relationships')
        ids.add(ident)
        yield kind, target, mode


def main_part_type(package):
    relations = list(read_relationships(package, '_rels/.rels'))
    main = [(target, mode) for kind, target, mode in relations if kind in (
        OFFICE_RELATIONSHIPS + 'officeDocument', STRICT_OFFICE_RELATIONSHIPS + 'officeDocument',
    )]
    if len(main) != 1 or main[0][1] != 'Internal' or main[0][0] not in (MAIN_PART, '/' + MAIN_PART):
        raise RejectedDocument('docx_invalid_main_relationship')

    types = read_xml(package, '[Content_Types].xml', MAX_METADATA_BYTES)
    if types.tag != CONTENT_TYPES + 'Types':
        raise RejectedDocument('docx_invalid_content_types')
    defaults = {}
    overrides = {}
    for item in types:
        if item.tag == CONTENT_TYPES + 'Default':
            values, key = defaults, item.get('Extension', '').casefold()
        elif item.tag == CONTENT_TYPES + 'Override':
            values, key = overrides, item.get('PartName', '').casefold()
        else:
            raise RejectedDocument('docx_invalid_content_types')
        value = item.get('ContentType')
        if not key or not value or key in values:
            raise RejectedDocument('docx_invalid_content_types')
        values[key] = value
    content_type = overrides.get('/' + MAIN_PART, defaults.get('xml'))
    if not content_type:
        raise RejectedDocument('docx_invalid_content_types')
    if content_type != DOCUMENT_CONTENT_TYPE:
        raise RejectedDocument('docx_main_content_type_unsupported', status='unsupported')
    return any(mode == 'External' for _, _, mode in relations)


class DocumentText:
    def __init__(self, namespace):
        self.namespace = namespace
        self.paragraph = 0
        self.text_bytes = 0
        self.fragments = []
        self.issues = []
        self.issue_keys = set()

    def note(self, code, paragraph=None):
        if paragraph is not None and len(self.issues) >= MAX_DETAILED_ISSUES:
            self.note('docx_issue_detail_limit')
            paragraph = None
        key = (code, paragraph)
        if key in self.issue_keys:
            return
        if len(self.issues) == MAX_ISSUES:
            raise RejectedDocument('docx_issue_limit', paragraph)
        self.issue_keys.add(key)
        self.issues.append(issue(code, paragraph))

    def word_name(self, element):
        return element.tag.removeprefix(self.namespace)

    def omitted(self, element, name):
        if element.tag == ALTERNATE_CONTENT:
            return 'docx_alternate_content_ignored'
        if element.tag.startswith(MATH_NAMESPACES):
            return 'docx_math_ignored'
        if name in EMBEDDED_CONTENT:
            return 'docx_embedded_content_ignored'
        if name in TRACKED_CHANGES:
            return 'docx_tracked_change_ignored'
        if name in ('instrText', 'fldChar'):
            return 'docx_field_code_ignored'
        if name == 'sym':
            return 'docx_unsupported_inline_content'
        return STORY_MARKERS.get(name)

    def shape_text_boxes(self, element):
        for child in element:
            if child.tag in SHAPE_CONTAINERS:
                yield from self.shape_text_boxes(child)
            elif element.tag in TEXT_BOX_CONTAINERS and child.tag == self.namespace + 'txbxContent':
                yield child

    def text_boxes(self, element):
        if self.word_name(element) in ('drawing', 'pict'):
            return list(self.shape_text_boxes(element))
        if element.tag == ALTERNATE_CONTENT:
            branches = element.findall(COMPATIBILITY + 'Choice') + element.findall(COMPATIBILITY + 'Fallback')
            for branch in branches:
                boxes = [box for child in branch if self.word_name(child) in ('drawing', 'pict')
                         for box in self.shape_text_boxes(child)]
                if boxes:
                    return boxes
        return []

    def boxed_paragraphs(self, element, note):
        for child in element:
            name = self.word_name(child)
            if name == 'p':
                text = ''.join(self.inline_text(child, note))
                if has_text(text):
                    yield text
            elif name in BLOCK_CONTAINERS:
                yield from self.boxed_paragraphs(child, note)
            elif reason := self.omitted(child, name):
                note(reason, self.paragraph)

    def inline_text(self, element, note, read_boxes=False):
        name = self.word_name(element)
        reason = self.omitted(element, name)
        if reason:
            boxes = self.text_boxes(element) if read_boxes else []
            boxed = '\n'.join(text for box in boxes for text in self.boxed_paragraphs(box, note))
            if boxed:
                note('docx_text_box_text_extracted', self.paragraph)
                yield boxed
            else:
                note(reason, self.paragraph)
        elif name == 't':
            if len(element):
                raise RejectedDocument('docx_invalid_document', self.paragraph)
            yield element.text or ''
        elif name in TEXT_CONTROLS:
            yield TEXT_CONTROLS[name]
        elif name == 'ruby':
            bases = element.findall(self.namespace + 'rubyBase')
            if len(bases) != 1:
                raise RejectedDocument('docx_invalid_document', self.paragraph)
            note('docx_ruby_reading_ignored')
            yield from self.inline_text(bases[0], note, read_boxes)
        elif name in INLINE_CONTAINERS:
            if name == 'fldSimple':
                note('docx_field_code_ignored', self.paragraph)
            for child in element:
                yield from self.inline_text(child, note, read_boxes)
        elif name == 'pPr' and element.find(self.namespace + 'numPr') is not None:
            note('docx_numbering_ignored')

    def collect(self, element, skip_revision=False):
        name = self.word_name(element)
        if name == 'p':
            self.paragraph += 1
            if self.paragraph > MAX_PARAGRAPHS:
                raise RejectedDocument('docx_paragraph_limit', self.paragraph)
            if skip_revision:
                self.note('docx_tracked_change_ignored', self.paragraph)
                return
            before = len(self.issues)
            notes = {}

            def pending_note(*entry):
                notes[entry] = None

            text = ''.join(self.inline_text(element, pending_note))
            if not has_text(text) and any(entry[0] in (
                    'docx_embedded_content_ignored', 'docx_alternate_content_ignored') for entry in notes):
                # Use the enclosing paragraph's position without changing the text of existing anchors.
                text = '\n'.join(filter(has_text, self.inline_text(element, self.note, read_boxes=True)))
            else:
                for entry in notes:
                    self.note(*entry)
            if not has_text(text):
                if len(self.issues) == before:
                    self.note('docx_paragraph_no_text', self.paragraph)
                return
            self.text_bytes += len(text.encode('utf-8'))
            if self.text_bytes > MAX_TEXT_BYTES:
                raise RejectedDocument('docx_text_limit', self.paragraph)
            self.fragments.append({'text': text, 'position': {'kind': 'docx-paragraph', 'index': self.paragraph}})
        elif name in BLOCK_CONTAINERS or name in TRACKED_CHANGES:
            if name in TRACKED_CHANGES:
                self.note('docx_tracked_change_ignored')
                skip_revision = True
            for child in element:
                self.collect(child, skip_revision)
        elif reason := self.omitted(element, name):
            self.note(reason)
        elif name == 'sectPr':
            for child in element:
                if reason := STORY_MARKERS.get(self.word_name(child)):
                    self.note(reason)


def extract_main_story(package):
    root_external = main_part_type(package)
    document = read_xml(package, MAIN_PART, MAX_DOCUMENT_BYTES)
    namespace = next((name for name in WORD_NAMESPACES if document.tag == name + 'document'), None)
    if namespace is None:
        raise RejectedDocument('docx_invalid_document')
    bodies = document.findall(namespace + 'body')
    if len(bodies) != 1:
        raise RejectedDocument('docx_invalid_document')

    content = DocumentText(namespace)
    if root_external:
        content.note('docx_external_relationship_ignored')
    if 'word/_rels/document.xml.rels' in package.NameToInfo:
        for kind, _, mode in read_relationships(package, 'word/_rels/document.xml.rels'):
            if mode == 'External':
                content.note('docx_external_relationship_ignored')
            if kind.startswith((OFFICE_RELATIONSHIPS, STRICT_OFFICE_RELATIONSHIPS)):
                if reason := STORY_RELATIONSHIPS.get(kind.rsplit('/', 1)[-1]):
                    content.note(reason)
    if any(entry.filename.casefold() == 'word/vbaproject.bin' for entry in package.infolist()):
        content.note('docx_macro_ignored')
    content.collect(bodies[0])
    if content.fragments:
        return report('extracted', content.fragments, content.issues)
    return report('failed', [], content.issues or [issue('docx_no_text')])


def extract_docx(data):
    if len(data) > MAX_SOURCE_BYTES:
        return report('failed', [], [issue('source_size_limit')])
    try:
        count = archive_entry_count(data)
        with zipfile.ZipFile(io.BytesIO(data)) as package:
            validate_entries(package, count)
            return extract_main_story(package)
    except RejectedDocument as error:
        return report(error.status, [], [error.issue])
    except (expat.ExpatError, LookupError) as error:
        code = 'docx_invalid_package' if isinstance(error, KeyError) else 'docx_invalid_xml'
        return report('failed', [], [issue(code)])
    except MemoryError:
        return report('failed', [], [issue('docx_processing_limit')])
    except RecursionError:
        return report('failed', [], [issue('docx_processing_limit')])
    except (zipfile.BadZipFile, EOFError, OSError, RuntimeError, UnicodeError, ValueError, struct.error, zlib.error):
        return report('failed', [], [issue('docx_invalid_package')])


def main(args):
    supported = sys.version_info >= (3, 11)
    if args == ['--probe']:
        output = supported
    elif args:
        output = report('failed', [], [issue('invalid_arguments')])
    elif not supported:
        output = report('unsupported', [], [issue('docx_python_version_unsupported')])
    else:
        try:
            output = extract_docx(sys.stdin.buffer.read(MAX_SOURCE_BYTES + 1))
        except (OSError, ValueError):
            output = report('failed', [], [issue('docx_input_error')])
        except Exception:
            output = report('failed', [], [issue('docx_processing_error')])
    sys.stdout.buffer.write((json.dumps(output, ensure_ascii=False, separators=(',', ':')) + '\n').encode('utf-8'))


if __name__ == '__main__':
    main(sys.argv[1:])
