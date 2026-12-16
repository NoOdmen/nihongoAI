"""Read-only inspection of the SQLite member selected from an Anki package."""

import json
import re
import sqlite3
import time
from collections import Counter
from contextlib import closing
from dataclasses import dataclass, field
from pathlib import Path

from anki_archive import ApkgError
from anki_proto import ProtoError, iter_fields


SQLITE_SECONDS = 5
SQLITE_STEPS = 10_000_000
SQLITE_VALUE_BYTES = 8 * 1024 * 1024
COLLECTION_DATA_BYTES = 128 * 1024 * 1024
PROGRESS_INTERVAL = 1000

BASE_TABLES = {
    "col": ("id", "ver"),
    "notes": ("id", "guid", "mid", "tags", "flds"),
    "cards": ("id", "nid", "did", "ord"),
    "revlog": ("id", "cid", "usn", "ease", "ivl", "lastIvl", "factor", "time", "type"),
}
MODERN_TABLES = {
    "decks": ("id", "name"),
    "notetypes": ("id", "name", "config"),
    "fields": ("ntid", "ord", "name", "config"),
    "templates": ("ntid", "ord", "name", "config"),
}
LEGACY_TYPE_KEYS = {
    "id", "name", "type", "mod", "usn", "sortf", "did", "tmpls", "flds",
    "css", "latexPre", "latexPost", "latexsvg", "req", "originalStockKind", "originalId",
}
LEGACY_FIELD_KEYS = {
    "name", "ord", "sticky", "rtl", "font", "size", "description", "plainText",
    "collapsed", "excludeFromSearch", "id", "tag", "preventDeletion",
}
LEGACY_TEMPLATE_KEYS = {
    "name", "ord", "qfmt", "afmt", "bqfmt", "bafmt", "did", "bfont", "bsize", "id",
}

# End-of-input is accepted by the regex so a malformed marker with no closing
# bracket cannot repeatedly rescan the remaining field.
SOUND = re.compile(r"\[sound:([^\]\x1f\r\n]*)(\]|(?=[\x1f\r\n]|\Z))")
TAG_SEPARATOR = re.compile("[ \u3000]+")
NONPLAIN = re.compile(r"[<>\x00-\x08\x0b\x0c\x0e-\x1f\x7f]|&(?:#|[A-Za-z]+;)|"
                      r"\[sound:|\[\[(?:type:|anki:)|\[/?latex\]|\[/?\$\$?\]|"
                      r"\\\(|\\\[|\{\{c\d+::",
                      re.IGNORECASE)
SPECIAL_FIELD_NAMES = {"FrontSide", "Tags", "Type", "Deck", "Subdeck", "Card", "CardFlag"}
TEMPLATE_SYNTAX = re.compile(r"[{}:#/^!\x00-\x1f\x7f]|^c\d+$")


@dataclass
class Limits:
    deadline: float = field(default_factory=lambda: time.monotonic() + SQLITE_SECONDS)
    remaining_steps: int = field(default_factory=lambda: SQLITE_STEPS)
    remaining_bytes: int = field(default_factory=lambda: COLLECTION_DATA_BYTES)

    def progress(self):
        self.remaining_steps -= PROGRESS_INTERVAL
        return self.remaining_steps <= 0 or time.monotonic() >= self.deadline

    def check_time(self):
        if time.monotonic() >= self.deadline:
            raise ApkgError("collection_limit")

    def charge(self, values):
        for value in values:
            if isinstance(value, str):
                self.remaining_bytes -= len(value.encode("utf-8"))
            elif isinstance(value, bytes):
                self.remaining_bytes -= len(value)
        if self.remaining_bytes < 0:
            raise ApkgError("collection_limit")


@dataclass
class NoteType:
    kind: int
    fields: dict[int, str] = field(default_factory=dict)
    templates: dict[int, tuple[str, str]] = field(default_factory=dict)

    def is_basic(self):
        if self.fields.keys() != {0, 1} or self.templates.keys() != {0}:
            return False
        front, back = self.fields[0], self.fields[1]
        for name in (front, back):
            if not name or name.strip() != name or name in SPECIAL_FIELD_NAMES:
                return False
            if TEMPLATE_SYNTAX.search(name):
                return False
        if front == back:
            return False
        question = "{{" + front + "}}"
        answer = "{{FrontSide}}\n\n<hr id=answer>\n\n{{" + back + "}}"
        return self.templates[0] == (question, answer)


def _read_rows(db, limits, table, columns, types, *, single=False):
    # Table/column names come exclusively from the constants and calls below.
    # NOT INDEXED avoids Anki's application-defined unicase indexes.
    columns_sql = ", ".join(columns)
    limit_sql = " LIMIT 2" if single else ""
    for row in db.execute(f"SELECT {columns_sql} FROM main.{table} NOT INDEXED{limit_sql}"):
        limits.check_time()
        if any(type(value) is not expected for value, expected in zip(row, types, strict=True)):
            raise ApkgError("invalid_collection_data")
        limits.charge(row)
        yield row


def _require_tables(db, tables, available):
    for table, columns in tables.items():
        if available.get(table) != "table":
            raise ApkgError("invalid_collection_schema")
        visible = {row[1].lower() for row in db.execute(f"PRAGMA main.table_xinfo({table})")
                   if row[6] == 0}
        if any(column.lower() not in visible for column in columns):
            raise ApkgError("invalid_collection_schema")


def _record(key, value, group):
    if key in group:
        raise ApkgError("invalid_collection_data")
    group[key] = value


def _json_object(pairs):
    result = {}
    for key, value in pairs:
        _record(key, value, result)
    return result


def _invalid_constant(_):
    raise ApkgError("invalid_collection_data")


def _legacy_items(text):
    try:
        data = json.loads(text, object_pairs_hook=_json_object, parse_constant=_invalid_constant)
    except (ValueError, RecursionError):
        raise ApkgError("invalid_collection_data") from None
    if type(data) is not dict:
        raise ApkgError("invalid_collection_data")
    for key, item in data.items():
        if type(item) is not dict:
            raise ApkgError("invalid_collection_data")
        ident = item.get("id")
        if type(ident) is str and len(ident) <= 20 and re.fullmatch(r"-?[0-9]+", ident):
            ident = int(ident)
        if (type(ident) is not int or not -(2**63) <= ident < 2**63
                or str(ident) != key or type(item.get("name")) is not str):
            raise ApkgError("invalid_collection_data")
        yield ident, item


def _legacy_definitions(model, key):
    definitions = model.get(key)
    if type(definitions) is not list:
        raise ApkgError("invalid_collection_data")
    for index, value in enumerate(definitions):
        if type(value) is not dict or type(value.get("name")) is not str:
            raise ApkgError("invalid_collection_data")
        ordinal = value.get("ord")
        if ordinal is None:
            ordinal = index
        if type(ordinal) is not int or not 0 <= ordinal <= 65535:
            raise ApkgError("invalid_collection_data")
        yield ordinal, value


def _legacy_text(value, key):
    text = value.get(key, "")
    if type(text) is not str:
        raise ApkgError("invalid_collection_data")
    return text


def _legacy_metadata(db, limits, metadata):
    [(models_json, decks_json)] = _read_rows(
        db, limits, "col", ("models", "decks"), (str, str), single=True
    )
    decks = {ident for ident, _ in _legacy_items(decks_json)}
    models = {}
    for ident, value in _legacy_items(models_json):
        limits.check_time()
        kind = value.get("type")
        if type(kind) is not int:
            raise ApkgError("invalid_collection_data")
        model = NoteType(kind)
        models[ident] = model
        metadata["noteTypesWithStyle"] += bool(_legacy_text(value, "css"))
        metadata["noteTypesWithExtraConfig"] += bool(value.keys() - LEGACY_TYPE_KEYS)
        for ordinal, definition in _legacy_definitions(value, "flds"):
            _record(ordinal, definition["name"], model.fields)
            metadata["fieldsWithExtraConfig"] += bool(definition.keys() - LEGACY_FIELD_KEYS)
        for ordinal, definition in _legacy_definitions(value, "tmpls"):
            if "qfmt" not in definition:
                raise ApkgError("invalid_collection_data")
            question = _legacy_text(definition, "qfmt")
            answer = _legacy_text(definition, "afmt")
            _record(ordinal, (question, answer), model.templates)
            browser_question = _legacy_text(definition, "bqfmt")
            browser_answer = _legacy_text(definition, "bafmt")
            metadata["templatesWithBrowserOverrides"] += bool(browser_question or browser_answer)
            metadata["templatesWithExtraConfig"] += bool(definition.keys() - LEGACY_TEMPLATE_KEYS)
    return decks, models


def _proto_config(data, numbers, known, limits):
    values = {}
    extra = False
    for number, wire, value in iter_fields(data):
        limits.check_time()
        if number in numbers:
            if wire != numbers[number]:
                raise ApkgError("invalid_collection_data")
            _record(number, value.decode("utf-8") if wire == 2 else value, values)
        elif number not in known and (number != 255 or value):
            extra = True
    return values, extra


def _modern_metadata(db, limits, metadata, relations):
    decks = {}
    models = {}
    columns = MODERN_TABLES
    for ident, _ in _read_rows(db, limits, "decks", columns["decks"], (int, str)):
        _record(ident, None, decks)
    for ident, _, config in _read_rows(
            db, limits, "notetypes", columns["notetypes"], (int, str, bytes)):
        values, extra = _proto_config(config, {1: 0, 3: 2}, range(1, 11), limits)
        _record(ident, NoteType(values.get(1, 0)), models)
        metadata["noteTypesWithStyle"] += bool(values.get(3))
        metadata["noteTypesWithExtraConfig"] += extra

    # Orphan definitions still count as source rows. Their keys are checked for duplicates.
    orphans = {"fields": {}, "templates": {}}
    for ident, ordinal, name, config in _read_rows(
            db, limits, "fields", columns["fields"], (int, int, str, bytes)):
        _, extra = _proto_config(config, {}, range(1, 12), limits)
        metadata["fieldsWithExtraConfig"] += extra
        if ident in models:
            _record(ordinal, name, models[ident].fields)
        else:
            _record((ident, ordinal), None, orphans["fields"])
    for ident, ordinal, _, config in _read_rows(
            db, limits, "templates", columns["templates"], (int, int, str, bytes)):
        values, extra = _proto_config(config, {1: 2, 2: 2, 3: 2, 4: 2}, range(1, 9), limits)
        metadata["templatesWithBrowserOverrides"] += bool(values.get(3) or values.get(4))
        metadata["templatesWithExtraConfig"] += extra
        if ident in models:
            template = values.get(1, ""), values.get(2, "")
            _record(ordinal, template, models[ident].templates)
        else:
            _record((ident, ordinal), None, orphans["templates"])
    relations["fieldsWithoutTypes"] = len(orphans["fields"])
    relations["templatesWithoutTypes"] = len(orphans["templates"])
    return decks, models


def _notes(db, limits, models, counts, relations, sound_names, projection_notes):
    notes = {}
    all_tags = set()
    guids = set()
    columns = BASE_TABLES["notes"]
    for ident, guid, model_id, tags, value in _read_rows(
            db, limits, "notes", columns, (int, str, int, str, str)):
        links = set(TAG_SEPARATOR.split(tags)) - {""}
        all_tags.update(links)
        counts["taggedNotes"] += bool(links)
        counts["tagLinks"] += len(links)
        counts["duplicateGuids"] += guid in guids
        guids.add(guid)
        for match in SOUND.finditer(value):
            if match[2] and match[1]:
                sound_names.add(match[1])

        model = models.get(model_id)
        field_mismatch = model is not None and value.count("\x1f") + 1 != len(model.fields)
        relations["notesWithoutTypes"] += model is None
        relations["fieldCountMismatches"] += field_mismatch
        value_reason = None
        front = back = None
        if model is not None and not field_mismatch and len(model.fields) == 2:
            front, _, back = value.partition("\x1f")
            if not (front.strip() and back.strip()):
                value_reason = "empty_projection_field"
            elif NONPLAIN.search(front) or NONPLAIN.search(back):
                value_reason = "unsupported_field_content"
        _record(ident, (model_id, field_mismatch, value_reason), notes)
        if projection_notes is not None:
            projection_notes[ident] = (guid, front, back) if value_reason is None else (guid, None, None)
    counts["uniqueTags"] = len(all_tags)
    return notes


def _cards(db, limits, decks, models, notes, relations, reasons, projection_notes, project_card):
    cards = {}
    basic = {ident for ident, model in models.items() if model.kind == 0 and model.is_basic()}
    for ident, note_id, deck_id, ordinal in _read_rows(
            db, limits, "cards", BASE_TABLES["cards"], (int, int, int, int)):
        _record(ident, None, cards)
        note = notes.get(note_id)
        deck_missing = deck_id not in decks
        relations["cardsWithoutNotes"] += note is None
        relations["cardsWithoutDecks"] += deck_missing
        if note is None:
            reason = "card_without_note"
        else:
            model_id, field_mismatch, value_reason = note
            model = models.get(model_id)
            # A Cloze ordinal identifies the deletion, while the card uses the
            # first template. A missing note/type prevents checking the relation.
            missing_template = model is not None and (
                (not model.templates or not 0 <= ordinal <= 65535)
                if model.kind == 1 else ordinal not in model.templates
            )
            relations["cardsWithoutTemplates"] += missing_template
            if deck_missing:
                reason = "card_without_deck"
            elif model is None:
                reason = "note_without_type"
            elif missing_template:
                reason = "card_without_template"
            elif field_mismatch:
                reason = "field_count_mismatch"
            elif model.kind == 1:
                reason = "unsupported_cloze"
            elif model.kind != 0:
                reason = "unsupported_note_type"
            elif model_id not in basic:
                reason = "unsupported_template"
            else:
                reason = value_reason
        if reason is not None:
            reasons[reason] += 1
        if project_card is not None:
            guid, front, back = projection_notes.get(note_id, (None, None, None))
            entry = {"cardId": str(ident), "noteId": str(note_id), "deckId": str(deck_id),
                     "guid": guid, "reason": reason}
            if reason is None:
                entry.update(prompt=front, answer=back)
            project_card(entry)
    return cards


def _history(db, limits, cards, relations):
    review_ids = {}
    cards_with_history = set()
    orphan_events = 0
    columns = BASE_TABLES["revlog"]
    for review_id, card_id, *_ in _read_rows(db, limits, "revlog", columns, (int,) * len(columns)):
        _record(review_id, None, review_ids)
        if card_id in cards:
            cards_with_history.add(card_id)
        else:
            orphan_events += 1
    relations["cardsWithHistory"] = len(cards_with_history)
    relations["reviewsWithoutCards"] = orphan_events
    events = len(review_ids)
    return {"presence": "present" if events else "empty", "events": events,
            "orphanEvents": orphan_events}


def _inspect(db, package_version, limits, project_card):
    available = {name: kind for schema, name, kind, *_ in db.execute("PRAGMA main.table_list")
                 if schema == "main"}
    _require_tables(db, {"col": BASE_TABLES["col"]}, available)
    col = list(_read_rows(db, limits, "col", BASE_TABLES["col"], (int, int), single=True))
    if len(col) != 1 or col[0][0] != 1:
        raise ApkgError("invalid_collection_schema")
    version = col[0][1]
    if version != {1: 11, 2: 11, 3: 18}.get(package_version):
        raise ApkgError("unsupported_collection_schema")
    _require_tables(db, BASE_TABLES, available)
    expected_metadata = {"col": ("models", "decks")} if version == 11 else MODERN_TABLES
    _require_tables(db, expected_metadata, available)
    # Anki has an application-defined collation on metadata indexes. Check
    # core tables individually and scan the remaining tables without indexes.
    for table in ("notes", "cards", "revlog"):
        if db.execute(f"PRAGMA main.quick_check({table})").fetchmany(2) != [("ok",)]:
            raise ApkgError("invalid_collection")

    relations = dict.fromkeys((
        "cardsWithoutNotes", "cardsWithoutDecks", "notesWithoutTypes", "cardsWithoutTemplates",
        "fieldCountMismatches", "reviewsWithoutCards", "cardsWithHistory", "fieldsWithoutTypes",
        "templatesWithoutTypes",
    ), 0)
    metadata = dict.fromkeys((
        "noteTypesWithStyle", "noteTypesWithExtraConfig", "fieldsWithExtraConfig",
        "templatesWithBrowserOverrides", "templatesWithExtraConfig",
    ), 0)
    if version == 11:
        decks, models = _legacy_metadata(db, limits, metadata)
    else:
        decks, models = _modern_metadata(db, limits, metadata, relations)
    counts = {
        "decks": len(decks),
        "noteTypes": len(models),
        "fields": sum(len(model.fields) for model in models.values()) + relations["fieldsWithoutTypes"],
        "templates": sum(len(model.templates) for model in models.values()) + relations["templatesWithoutTypes"],
        "taggedNotes": 0,
        "tagLinks": 0,
        "duplicateGuids": 0,
    }
    sounds = set()
    reasons = Counter()
    projection_notes = {} if project_card is not None else None
    notes = _notes(db, limits, models, counts, relations, sounds, projection_notes)
    cards = _cards(db, limits, decks, models, notes, relations, reasons, projection_notes, project_card)
    del projection_notes
    history = _history(db, limits, cards, relations)
    counts.update(notes=len(notes), cards=len(cards), reviews=history["events"])
    skipped = sum(reasons.values())
    report = {
        "schemaVersion": version,
        "counts": counts,
        "relations": relations,
        "projection": {"eligibleCards": len(cards) - skipped, "skippedCards": skipped,
                       "reasons": dict(sorted(reasons.items()))},
        "metadata": metadata,
        "history": history,
    }
    return report, sounds


def inspect_collection(db_file: Path, package_version: int, *, project_card=None) -> tuple[dict, set[str]]:
    limits = Limits()
    try:
        with db_file.open("rb") as source:
            if source.read(16) != b"SQLite format 3\x00":
                raise ApkgError("invalid_collection")
        uri = db_file.resolve().as_uri() + "?mode=ro&immutable=1"
        with closing(sqlite3.connect(uri, uri=True)) as db:
            db.set_progress_handler(limits.progress, PROGRESS_INTERVAL)
            db.setlimit(sqlite3.SQLITE_LIMIT_LENGTH, SQLITE_VALUE_BYTES)
            db.execute("PRAGMA query_only=ON")
            db.execute("PRAGMA trusted_schema=OFF")
            db.execute("PRAGMA cell_size_check=ON")
            report = _inspect(db, package_version, limits, project_card)
            limits.check_time()
            return report
    except sqlite3.Error as error:
        if getattr(error, "sqlite_errorcode", None) in (sqlite3.SQLITE_INTERRUPT, sqlite3.SQLITE_TOOBIG):
            raise ApkgError("collection_limit") from None
        raise ApkgError("invalid_collection") from None
    except (ProtoError, UnicodeError):
        raise ApkgError("invalid_collection_data") from None
    except OSError:
        raise ApkgError("invalid_collection") from None
