"""Compact vendor-library listings from validated sound-effect cards."""

from collections import defaultdict
from pathlib import PurePosixPath


def listing(pack_id, cards):
    libraries = defaultdict(list)
    for card in cards:
        if card.get("kind") != "audio" or card["status"] in {"quarantined", "rejected"}:
            continue
        files = card["source"]["files"]
        source = next((file for file in files if file["role"] == "primary"), files[0])
        parts = PurePosixPath(source["path"]).parts
        folder = parts[0] if len(parts) > 1 else "Unfiled"
        vendor = card["audio"].get("vendor") or {}
        library = " - ".join(filter(None, (vendor.get("composer"), vendor.get("album")))) or folder
        libraries[library].append(card)

    count = sum(map(len, libraries.values()))
    lines = [f"{pack_id}: {len(libraries)} libraries, {count} sounds"]
    for library, sounds in sorted(libraries.items(), key=lambda row: row[0].casefold()):
        details = [
            f"{card['title']} [{card['subkind']}, {card['audio']['duration_s']:.1f} s]"
            for card in sorted(sounds, key=lambda card: (card["title"].casefold(), card["id"]))
        ]
        lines.append(f"{library} ({len(sounds)}) · {' | '.join(details)}")
    return "\n".join(lines) + "\n"
