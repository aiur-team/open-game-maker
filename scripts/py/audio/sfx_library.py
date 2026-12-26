"""Prepare private Sonniss SFX item cards and listings without model processing.

Run on the asset host after collection cards are present:
    python3 -I sfx_library.py --packs <library>/packs [--only 'sonniss-*'] [--write]

The default reports the missing item cards. With --write, local ffmpeg tools
measure basic audio facts and the existing card validator checks new metadata.
"""

import argparse
import fnmatch
import json
import os
import re
import subprocess
import sys
import xml.etree.ElementTree as ET
import zipfile
from collections import Counter
from datetime import datetime
from pathlib import Path
from tempfile import TemporaryDirectory

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import audio_rights
import name_tags
from pixabay_cards import ROOT, VALIDATOR, VOCAB, kebab, measure, sha256, tracks
from sfx_listing import listing

TOOL = "sfx_library@0.1"
LICENCES = {"LicenseRef-Sonniss-GDC", "sonniss-gdc"}
MAX_XML_BYTES = 32 * 1024 * 1024
SHEET = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
VENDOR_CATEGORY = re.compile(r"([A-Z]{2,5})([A-Z][a-z]+)")
EXTRA_CATEGORIES = {
    "AMB": ("ambience", "ambience"),
    "ANML": ("animal", "sfx/creature"),
    "CLOCK": ("clock", "sfx/foley"),
    "CRWD": ("crowd", "sfx/other"),
    "FEET": ("footstep", "sfx/footstep"),
    "FOOD": ("food", "sfx/foley"),
    "FOLY": ("foley", "sfx/foley"),
    "GLAS": ("glass", "sfx/foley"),
    "MAGC": ("magic", "sfx/magic"),
    "METL": ("metal", "sfx/foley"),
    "UI": ("interface", "sfx/ui"),
    "WATR": ("water", "sfx/foley"),
    "WOOD": ("wood", "sfx/foley"),
}
SUBCATEGORIES = {"Expl": "sfx/explosion", "Feet": "sfx/footstep", "Impt": "sfx/impact"}
ROLES = {"ambience": ["ambience-bed"], "voice": ["voice-line"], "sfx/ui": ["feedback"]}


def xml_member(archive, member):
    if archive.getinfo(member).file_size > MAX_XML_BYTES:
        raise ValueError(f"Filelist XML exceeds the size limit: {member}")
    return ET.fromstring(archive.read(member))


def xml_text(node):
    return "".join(part.text or "" for part in node.iter(f"{SHEET}t")).strip()


def read_filelist(path):
    """Read only the filename, supplier and library columns of a vendor file list."""
    with zipfile.ZipFile(path) as archive:
        shared = (
            [xml_text(item) for item in xml_member(archive, "xl/sharedStrings.xml")]
            if "xl/sharedStrings.xml" in archive.namelist()
            else []
        )
        sheet = xml_member(archive, "xl/worksheets/sheet1.xml")

    rows = []
    for row in sheet.iter(f"{SHEET}row"):
        columns = {}
        for cell in row.findall(f"{SHEET}c"):
            match = re.match(r"[A-Z]+", cell.get("r", ""))
            if not match or cell.find(f"{SHEET}f") is not None:
                continue
            value = cell.findtext(f"{SHEET}v", default="").strip()
            if cell.get("t") == "inlineStr":
                value = xml_text(cell)
            elif cell.get("t") == "s" and value:
                index = int(value)
                if not 0 <= index < len(shared):
                    raise ValueError(f"Filelist shared string is missing: {index}")
                value = shared[index]
            columns[match[0]] = value
        rows.append(columns)

    if not rows:
        return {}
    headers = {name.upper(): column for column, name in rows[0].items()}
    file_column = headers.get("FILENAME")
    records = {}
    for row in rows[1:]:
        if file_column not in row or not row[file_column]:
            continue
        key = row[file_column].casefold()
        record = (row.get(headers.get("SUPPLIER"), ""), row.get(headers.get("LIBRARY NAME"), ""))
        if key in records and records[key] != record:
            records[key] = ("", "")
        else:
            records[key] = record
    return records


def names_for(path, records):
    vendor, _, library = (path.parts[0] if len(path.parts) > 1 else "").partition(" - ")
    supplier, credited_library = records.get(path.name.casefold(), ("", ""))
    vendor, library = supplier or vendor.strip(), credited_library or library.strip()
    cat, separator, suffix = path.stem.partition("_")
    category = VENDOR_CATEGORY.fullmatch(cat) if separator else None
    ucs = name_tags.parse_ucs(path.stem)
    title = path.stem
    if category:
        main, sub = category.groups()
        known = name_tags.UCS_CATEGORIES.get(main) or EXTRA_CATEGORIES.get(main)
        if known:
            ucs = {"ucs_cat_id": cat if len(main) >= 3 else None, "category": known[0], "subcategory": sub.lower(),
                   "subkind": SUBCATEGORIES.get(sub, known[1])}
    if ucs:
        title = suffix.split("_", 1)[0] if suffix.count("_") >= 2 and category else suffix.replace("_", " ")
    title = " ".join(title.replace("_", " ").split())[:120] or path.stem[:120]
    return title, vendor, library, ucs


def item_card(card_id, collection, source, extracted, records, now):
    relative = source.relative_to(extracted)
    title, vendor, library, ucs = names_for(relative, records)
    subkind = name_tags.subkind_of(ucs, library or relative.parent.as_posix(), title) or "sfx/other"
    before = source.stat()
    audio = measure(source, local_only=True)
    digest = "sha256:" + sha256(source)
    after = source.stat()
    if (before.st_ino, before.st_size, before.st_mtime_ns) != (after.st_ino, after.st_size, after.st_mtime_ns):
        raise ValueError(f"audio changed during measurement: {relative}")
    by_name = {"by": "filename", "tool": TOOL, "at": now, "input": "Sonniss filename and library folder"}
    provenance = {
        "*": by_name,
        "audio": {"by": "code", "tool": TOOL, "at": now, "input": "ffprobe stream facts and ffmpeg peak"},
    }
    if ucs.get("ucs_cat_id"):
        audio["ucs_cat_id"] = ucs["ucs_cat_id"]
        provenance["audio.ucs_cat_id"] = by_name
    credited = {key: value[:120] for key, value in (("composer", vendor), ("album", library)) if value}
    if credited:
        audio["vendor"] = credited
        provenance["audio.vendor"] = {"by": "vendor-metadata", "tool": TOOL, "at": now,
                                       "input": "Sonniss Filelist or library folder name"}
    kind = subkind.split("/")[-1]
    audio["search_notes"] = f"{title} · {kind} · {audio['duration_s']:.1f} s"[:120]
    source_words = name_tags.split_words(" ".join((title, vendor, library)))
    words = name_tags.search_terms(ucs, source_words)
    return {
        "schema": "ogm.asset-card/1.0", "vocab": VOCAB, "id": card_id,
        "card_type": "asset", "status": "tagged", "title": title, "kind": "audio",
        "subkind": subkind, "collection": collection,
        "source": {"files": [{"path": relative.as_posix(), "sha256": digest, "bytes": after.st_size,
                              "format": source.suffix[1:].lower(), "role": "primary"}], "content_hash": digest},
        "previews": {},
        "describe": {"description": f"{title} · {kind}. {library}".strip()[:300], "objects": [],
                     "roles": ROLES.get(subkind, ["effect"]), "keywords": words},
        "audio": audio, "provenance": provenance,
    }


def source_stem(relative: Path) -> str:
    return kebab(relative.with_suffix("").as_posix())


def missing_sources(sources, extracted, existing):
    grouped = {}
    for source in sources:
        relative = source.relative_to(extracted)
        cards = audio_rights.cards_for_stem(existing, relative.as_posix())
        grouped.setdefault(source_stem(relative), []).append((source, cards))

    for group in grouped.values():
        missing = [source for source, cards in group if not cards]
        if not missing or len(group) == 1:
            yield from missing
            continue
        digests = {"sha256:" + sha256(source) for source, _ in group}
        if len(digests) > 1:
            yield from missing  # the normal ID guard rejects a distinct source
            continue
        # Keep the established card and source path when punctuation aliases name the same bytes.
        if not any(card.get("source", {}).get("content_hash") in digests for _, cards in group for card in cards):
            yield missing[0]


def audio_sources(extracted):
    """The pack's sounds, without the vendor's preview and demo files."""
    sources = []
    for source in tracks(extracted):
        relative = source.relative_to(extracted)
        if source.resolve() != source:
            raise ValueError(f"audio aliases are not allowed: {relative}")
        if {"preview", "previews", "demo", "demos", "watermarked"} & {
            part.casefold() for part in relative.parent.parts
        }:
            continue
        sources.append(source)
    return sources


def record_copies(pack, extracted):
    """List a byte-identical copy as a companion on its sound's card; unlisted, the catalogue shows it as a silent extra."""
    groups = {}
    for source in audio_sources(extracted):
        groups.setdefault(source_stem(source.relative_to(extracted)), []).append(source)
    groups = [group for group in groups.values() if len(group) > 1]
    if not groups:
        return 0
    owners = {}
    for path in sorted((pack / "cards").rglob("*.card.json")):
        card = json.loads(path.read_text())
        for file in card.get("source", {}).get("files", []):
            owners[file["path"]] = (path, card, file["sha256"])
    changed, copies = {}, 0
    for group in groups:
        names = [source.relative_to(extracted).as_posix() for source in group]
        carded = {owners[name][2]: owners[name] for name in names if name in owners}
        for source, name in zip(group, names, strict=True):
            if name in owners or not carded:
                continue
            digest = "sha256:" + sha256(source)
            path, card, _ = carded.get(digest, (None, None, None))
            if card is None or any(card["provenance"].get(field, {}).get("locked") for field in ("*", "source")):
                continue
            card["source"]["files"].append({"path": name, "sha256": digest, "bytes": source.stat().st_size,
                                            "format": source.suffix[1:].lower(), "role": "companion"})
            changed[path] = card
            copies += 1
    if changed:
        with TemporaryDirectory(prefix=".sfx-cards-", dir=pack) as temporary:
            staged = []
            for row, (path, card) in enumerate(changed.items()):
                candidate = Path(temporary) / f"{row}.card.json"
                candidate.write_text(json.dumps(card, indent=2) + "\n")
                staged.append((candidate, path))
            validate_cards(pack, [candidate for candidate, _ in staged])
            for candidate, path in staged:
                candidate.replace(path)
    return copies


def validate_cards(pack, paths):
    validation = subprocess.run(
        ["node", str(VALIDATOR), "--no-fixtures", "--paths-stdin"], text=True, capture_output=True,
        input=json.dumps([str(pack / "collection.card.json"), *map(str, paths)]),
    )
    if validation.returncode:
        problems = [line for line in validation.stdout.splitlines() if line.startswith("FAIL")]
        message = "\n".join(problems) or validation.stderr
        raise ValueError(f"{pack.name}: card validation failed\n{message[-3000:]}")


def discover(pack):
    if pack.is_symlink() or (pack / "pack.json").is_symlink() or (pack / "collection.card.json").is_symlink():
        raise ValueError(f"pack metadata aliases are not allowed: {pack.name}")
    manifest = json.loads((pack / "pack.json").read_text())
    collection = json.loads((pack / "collection.card.json").read_text())
    rights = collection.get("rights") or {}
    licenses = (manifest.get("license"), *(basis.get("license") for basis in rights.get("basis", [])))
    if not any(isinstance(name, str) and name in LICENCES for name in licenses) or collection["status"] in {
        "quarantined", "rejected",
    }:
        raise ValueError(f"select an installed Sonniss collection with its recorded licence: {pack.name}")
    if not collection["id"].startswith(f"t1:{pack.name}@"):
        raise ValueError(f"collection ID does not match its pack: {pack.name}")
    version = manifest["current"]
    extracted = audio_rights.extracted_root(pack, version)
    if extracted != pack / version / "extracted":
        raise ValueError(f"current extracted audio aliases another directory: {pack.name}")
    if not extracted.is_dir():
        raise ValueError(f"extracted audio is missing: {pack.name}")
    existing = audio_rights.source_cards(pack, extracted)
    sources = audio_sources(extracted)
    existing_ids = {card["id"] for cards in existing.values() for card in cards}
    return collection["id"], extracted, list(missing_sources(sources, extracted, existing)), existing_ids


def new_cards(pack, collection, extracted, sources, existing_ids):
    if not sources:
        return []
    tables = sorted(path for path in extracted.iterdir()
                    if path.suffix.casefold() == ".xlsx" and "filelist" in path.stem.casefold())
    if any(path.resolve() != path or not path.is_file() for path in tables):
        raise ValueError(f"Filelist aliases are not allowed: {pack.name}")
    records = read_filelist(tables[0]) if tables else {}
    now = datetime.now().astimezone().isoformat(timespec="seconds")
    stems = [source_stem(source.relative_to(extracted)) for source in sources]
    collection_prefix, version = collection.rsplit("@", 1)
    new_ids = [f"{collection_prefix}/{stem}@{version}" for stem in stems]
    collisions = sorted(stem for stem, count in Counter(stems).items()
                        if not stem or count > 1 or f"{collection_prefix}/{stem}@{version}" in existing_ids)
    if collisions:
        raise ValueError(f"audio filenames collide as card IDs in {pack.name}: {', '.join(collisions)}")
    return [(pack / "cards" / f"{stem}.card.json", item_card(card_id, collection, source, extracted, records, now))
            for stem, card_id, source in zip(stems, new_ids, sources, strict=True)]


def publish(pack, entries):
    listing_path = pack / "listing.txt"
    if listing_path.is_symlink():
        raise ValueError(f"listing aliases are not allowed: {pack.name}")
    previous_listing = listing_path.read_text() if listing_path.exists() else None
    if previous_listing is not None and not re.fullmatch(
        rf"{re.escape(pack.name)}: \d+ libraries, \d+ sounds", previous_listing.split("\n", 1)[0]
    ):
        raise ValueError(f"existing listing does not belong to the Sonniss card tool: {pack.name}")

    with TemporaryDirectory(prefix=".sfx-cards-", dir=pack) as temporary:
        directory = Path(temporary)
        staged = []
        for row, (target, card) in enumerate(entries):
            if target.exists() or target.resolve() != target:
                raise ValueError(f"card destination already exists or aliases another file: {target}")
            candidate = directory / f"{row}.card.json"
            candidate.write_text(json.dumps(card, indent=2) + "\n")
            staged.append((candidate, target))
        if staged:
            validate_cards(pack, [path for path, _ in staged])
        for candidate, target in staged:
            target.parent.mkdir(parents=True, exist_ok=True)
            os.link(candidate, target)
        cards = [json.loads(path.read_text()) for path in sorted((pack / "cards").rglob("*.card.json"))]
        if cards:
            content = listing(pack.name, cards)
            if previous_listing != content:
                candidate = directory / "listing.txt"
                candidate.write_text(content)
                candidate.replace(listing_path)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--packs", type=Path, default=ROOT / "packs")
    parser.add_argument("--only", default="sonniss-*", help="Sonniss pack ID glob")
    parser.add_argument("--write", action="store_true", help="measure audio and write cards and listings")
    args = parser.parse_args(argv)
    try:
        if args.packs.is_symlink():
            raise ValueError("pack directory aliases are not allowed")
        packs = args.packs.resolve(strict=True)
        selected = [pack for pack in sorted(packs.iterdir()) if name_tags.is_metadata_only(pack.name)
                    and fnmatch.fnmatchcase(pack.name, args.only) and pack.is_dir()]
        if not selected:
            raise ValueError(f"no Sonniss packs match {args.only!r} in {packs}")
        audio_rights.validate_inputs(packs, [pack.name for pack in selected])
        for pack in selected:
            collection, extracted, sources, existing_ids = discover(pack)
            if args.write:
                publish(pack, new_cards(pack, collection, extracted, sources, existing_ids))
            copies = record_copies(pack, extracted) if args.write else 0
            print(json.dumps({"pack": pack.name, "missing": len(sources), "written": len(sources) if args.write else 0,
                              "copies": copies}))
    except (KeyError, OSError, ValueError, subprocess.SubprocessError, zipfile.BadZipFile, ET.ParseError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
