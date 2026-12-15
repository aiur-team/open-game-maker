"""Build and merge the descriptive fields supplied by collection tag rows."""
import copy

MERGE_TOOL = "merge_collection_tags@0.1"


def describe_from_row(row: dict) -> dict:
    fields = {"d": "description", "o": "objects", "e": "environments", "s": "settings", "r": "roles"}
    describe = {field: row[key] for key, field in fields.items()}
    for key, field in (("sf", "style_family"), ("pov", "pov_fit")):
        if row.get(key):
            describe[field] = row[key]
    return describe


def status_for(describe: dict) -> str:
    return "tagged" if all(describe.get(field) for field in ("description", "objects", "roles")) else "draft"


def merge_describe(card: dict, row: dict, now: str) -> dict:
    if card["status"] not in ("draft", "measured") or any(
        card["provenance"].get(field, {}).get("locked") for field in ("*", "describe")
    ):
        return card
    updated = copy.deepcopy(card)
    describe = updated.setdefault("describe", {})
    provenance = updated["provenance"]
    for field, value in describe_from_row(row).items():
        path = f"describe.{field}"
        if (not value or provenance.get(path, {}).get("locked") or describe.get(field) == value
                or (field != "description" and describe.get(field))):
            continue
        describe[field] = value
        provenance[path] = {
            "by": "model", "model": row.get("model", "claude-opus-5-5"), "confidence": 0.7,
            "tool": MERGE_TOOL, "at": now, "input": "pack titles and installed asset metadata",
        }
    if status_for(describe) == "tagged" and not provenance.get("status", {}).get("locked"):
        updated["status"] = "tagged"
    return updated
