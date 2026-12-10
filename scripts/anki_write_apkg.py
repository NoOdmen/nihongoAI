"""Write a text-only APKG using the optional, pinned Anki runtime."""

import html
import json
import re
import sys
import tempfile
import unicodedata
from contextlib import closing
from pathlib import Path


ANKI_VERSION = '26.11'
MAX_PAYLOAD_BYTES = 64 * 1024 * 1024
NOTETYPE_ID = 3987108147126020
CARD_ID = re.compile(r'[0-9a-f]{64}')
NON_ASCII = re.compile(r'[^\x00-\x7f]')
LITERAL_CHARACTERS = {
    ord(character): f'&#{ord(character)};'
    for character in '[]\\{}' + ''.join(chr(code) for code in range(32)) + '\x7f'
}
LITERAL_CHARACTERS[ord('\n')] = '<br>'


class ExportError(Exception):
    pass


def read_cards(source):
    data = source.read(MAX_PAYLOAD_BYTES + 1)
    if len(data) > MAX_PAYLOAD_BYTES:
        raise ExportError('payload_size_limit')
    try:
        payload = json.loads(data.decode('utf-8'))
    except (ValueError, RecursionError):
        raise ExportError('invalid_payload') from None

    if (type(payload) is not dict or payload.keys() != {'formatVersion', 'cards'}
            or type(payload['formatVersion']) is not int or payload['formatVersion'] != 1
            or type(payload['cards']) is not list or not payload['cards']):
        raise ExportError('invalid_payload')
    ids = set()
    for card in payload['cards']:
        if (type(card) is not dict or card.keys() != {'id', 'front', 'back'}
                or not all(type(value) is str for value in card.values())
                or not CARD_ID.fullmatch(card['id']) or card['id'] in ids):
            raise ExportError('invalid_payload')
        try:
            card['front'].encode('utf-8')
            card['back'].encode('utf-8')
        except UnicodeEncodeError:
            raise ExportError('invalid_payload') from None
        ids.add(card['id'])
    return payload['cards']


def literal_html(text):
    # Anki scans raw field HTML for its own markup in addition to HTML tags.
    escaped = html.escape(text).translate(LITERAL_CHARACTERS)
    if not unicodedata.is_normalized('NFC', text):
        # Preserve equivalent Unicode spellings through Anki's NFC normalization.
        escaped = NON_ASCII.sub(lambda match: f'&#{ord(match[0])};', escaped)
    return escaped


def add_notetype(models):
    notetype = models.new('NihongoAI Text')
    # Import checks this ID for type compatibility before updating matching GUIDs.
    notetype.update(id=NOTETYPE_ID, mod=1, sortf=0)
    notetype['css'] += '\n.card { white-space: pre-wrap; }'
    for index, name in enumerate(('ID', 'Front', 'Back'), start=1):
        field = models.new_field(name)
        field['id'] = index
        models.add_field(notetype, field)
    template = models.new_template('Card 1')
    template.update(id=1, qfmt='{{Front}}', afmt='{{FrontSide}}\n\n<hr id=answer>\n\n{{Back}}')
    models.add_template(notetype, template)
    models.update(notetype)
    return notetype


def write_package(cards, destination):
    if destination.exists() or destination.is_symlink():
        raise ExportError('output_exists')
    try:
        from anki import buildinfo
    except ImportError:
        raise ExportError('anki_unavailable') from None
    if buildinfo.version != ANKI_VERSION:
        raise ExportError('anki_unsupported_version')
    try:
        from anki.collection import Collection, DeckIdLimit
        from anki.import_export_pb2 import ExportAnkiPackageOptions
        from anki.utils import base91
    except (ImportError, OSError):
        raise ExportError('anki_unavailable') from None

    # Stage beside the caller's private destination so publish can use an exclusive link.
    with tempfile.TemporaryDirectory(prefix='nihongo-anki-', dir=destination.parent) as tmp:
        scratch = Path(tmp)
        package = scratch / 'cards.apkg'
        with closing(Collection(str(scratch / 'collection.anki2'))) as collection:
            deck_id = collection.decks.id('NihongoAI')
            notetype = add_notetype(collection.models)
            for card in cards:
                note = collection.new_note(notetype)
                # The leading bit keeps the full ID in a range disjoint from native Anki GUIDs.
                note.guid = base91((1 << 256) | int(card['id'], 16))
                note['ID'] = card['id']
                note['Front'] = literal_html(card['front'])
                note['Back'] = literal_html(card['back'])
                collection.add_note(note, deck_id)
            count = collection.export_anki_package(
                out_path=str(package),
                options=ExportAnkiPackageOptions(
                    with_scheduling=False, with_deck_configs=False, with_media=False, legacy=False,
                ),
                limit=DeckIdLimit(deck_id),
            )
            if count != len(cards):
                raise ExportError('apkg_write_failed')
        try:
            destination.hardlink_to(package)
        except FileExistsError:
            raise ExportError('output_exists') from None


def main(args):
    status = {'formatVersion': 1, 'status': 'rejected'}
    exit_code = 1
    if len(args) != 1 or not args[0] or args[0].startswith('-'):
        status['code'] = 'invalid_arguments'
        exit_code = 2
    else:
        try:
            cards = read_cards(sys.stdin.buffer)
            write_package(cards, Path(args[0]).absolute())
        except ExportError as error:
            status['code'] = str(error)
        except MemoryError:
            status['code'] = 'payload_size_limit'
        except Exception:
            status['code'] = 'apkg_write_failed'
        else:
            status.update(status='written', cards=len(cards))
            exit_code = 0
    print(json.dumps(status))
    return exit_code


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
