"""Consume one verified Drive Maps revision and resume its private, local tag pipeline.

The originals stay where the listener checked them. Only facts, previews, records and tags are written.
"""

import argparse
import fcntl
import json
import os
import subprocess
import sys
import tempfile
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import vtt_library as L
import vtt_maps as V


def confined(root, relative):
    """Reject aliases, traversal and links anywhere beneath the trusted library root."""
    if not relative or "\\" in relative or any(p in ("", ".", "..") for p in relative.split("/")):
        raise ValueError(f"unsafe relative path: {relative}")
    root = root.resolve()
    path = root / relative
    if path.resolve() != path or not path.is_relative_to(root):
        raise ValueError(f"unsafe library path: {relative}")
    return path


def atomic_json(path, payload):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as temp:
        try:
            json.dump(payload, temp, indent=1)
            temp.flush()
            os.replace(temp.name, path)
        finally:
            Path(temp.name).unlink(missing_ok=True)


def validate_manifest(manifest):
    if (manifest.get("schema") != "ogm-drive-drop/1" or manifest.get("name") != "Maps"
            or manifest.get("kind") != "folder" or not manifest.get("integrity_ok")):
        raise ValueError("not a verified Drive Maps folder revision")
    rights = manifest.get("usage_rights", {})
    if not private_vision(rights):
        raise ValueError("Maps revision does not allow private local vision processing")
    if manifest.get("license_files"):
        raise ValueError("Maps revision contains new licence evidence; review its restrictions before tagging")


def load_manifest(inbox, path):
    """The drop's own folder may be a link to a larger drive; nothing inside it may be."""
    manifest_path = Path(os.path.abspath(path))
    if manifest_path.name != "manifest.json" or manifest_path.parent.parent != inbox.resolve() / "quarantine":
        raise ValueError("manifest must be in a Drive quarantine directory")
    if manifest_path.is_symlink():
        raise ValueError(f"unsafe manifest path: {manifest_path.name}")
    manifest = json.loads(manifest_path.read_text())
    validate_manifest(manifest)
    return manifest


def private_vision(rights):
    if not isinstance(rights, dict):
        return False
    basis = rights.get("basis", [])
    return ("vision-input" in rights.get("uses", []) and rights.get("audience") == "private"
            and rights.get("redistribution") == "none" and rights.get("processing", "local-only") in ("local-only", "any")
            and (not isinstance(basis, list) or all("vision-input" in grant.get("uses", []) for grant in basis)))


def check_collection_rights():
    card_path = confined(V.COLL.parent, "collection.card.json")
    if card_path.exists():
        card = json.loads(card_path.read_text())
        if card.get("status") in ("rejected", "quarantined") or not private_vision(card.get("rights", {})):
            raise ValueError("collection rights do not allow private local vision processing")


def ingest(manifest_path, workers=2):
    """Measure the drop's files in place and rebuild the records over every revision kept in the quarantine."""
    inbox = (V.ASSETS / "inbox").resolve()
    manifest_path = Path(os.path.abspath(manifest_path))
    if manifest_path.is_relative_to((V.ASSETS / "inbox").absolute()):
        manifest_path = inbox / manifest_path.relative_to((V.ASSETS / "inbox").absolute())
    manifest = load_manifest(inbox, manifest_path)
    check_collection_rights()
    pack_path = confined(V.COLL, "pack.json")
    pack = json.loads(pack_path.read_text()) if pack_path.exists() else {
        "id": V.COLL_SLUG, "version": V.VERSION, "kind": "inspiration", "format": "vtt-maps",
        "added": date.today().isoformat(), "source": [], "license": "unknown", "license_source": None,
        "usage_rights": {**V.DEFAULT_RIGHTS, "basis": "unknown: Kevin to confirm"}, "flags": ["awaiting-license"],
    }
    if not private_vision(pack.get("usage_rights", {})):
        raise ValueError("pack rights do not allow private local vision processing")
    files = L.newest_files(inbox)
    kept = {entry["drive_id"] for entry in files}
    lost = [entry["path"] for entry in manifest["files"] if entry["drive_id"] not in kept]
    if lost:
        raise ValueError(f"{len(lost)} map files have no verified copy here: {lost[:3]}")
    problems = L.scan(files, workers)
    result = L.build(files)
    for problem in [*problems, *result["problems"]]:
        print(problem, file=sys.stderr, flush=True)
    source = {"type": "google-drive", "drive_id": manifest["drop_id"], "quarantine": manifest_path.parent.name,
              "revision": manifest["revision"]}
    if source not in pack["source"]:
        pack["source"].append(source)
    atomic_json(pack_path, pack)
    if not (V.COLL.parent / "collection.card.json").exists():
        V.write_collection_card()
    return problems


def verify_index():
    """`gm maps index` can skip invalid cards. Only current searchable VTT rows count as indexed."""
    path = confined(V.ASSETS, "index/maps.index.json")
    rows = {row["id"]: row for row in json.loads(path.read_text())["rows"]}
    missing = []
    for record in V.load_records().values():
        for variation in record["variations"]:
            key = f"t1:{V.COLL_SLUG}/{record['id']}/{variation['id']}@{V.VERSION}"
            row = rows.get(key, {})
            if (row.get("resource") != "map" or row.get("collection") != V.COLL_ID
                    or row.get("content_hash") != f"sha256:{variation['sha256']}"
                    or row.get("thumbnail") != variation["preview"]):
                missing.append(key)
    if missing:
        raise ValueError(f"{len(missing)} current map variations missing from index: {', '.join(missing[:5])}")


def process_revision(manifest, gm_bin, run=subprocess.run):
    V.COLL = confined(V.ASSETS, "inspiration/vtt-maps/v1")
    V.COLL.mkdir(parents=True, exist_ok=True)
    with confined(V.COLL, ".intake.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        # A manual batch may use the same library. Don't alter its input during inference.
        with confined(V.COLL, ".tag-batch.lock").open("a") as inputs:
            fcntl.flock(inputs, fcntl.LOCK_EX)
            problems = ingest(manifest)
        env = {**os.environ, "HF_HUB_OFFLINE": "1", "TRANSFORMERS_OFFLINE": "1", "OGM_ASSETS_ROOT": str(V.ASSETS)}
        result = run([sys.executable, "-I", str(Path(__file__).with_name("vtt_tag_batch.py"))], env=env, check=False)
        # Publish validated and explicitly labelled fallback cards, even when Qwen needs another attempt.
        run([gm_bin, "maps", "index", "--json"], env=env, check=True)
        result.check_returncode()
        verify_index()
    if problems:
        raise ValueError(f"{len(problems)} map files could not be read: {problems[0]}")
    return {"collection": V.COLL_ID, "status": "awaiting-license", "license": None, "rights": V.DEFAULT_RIGHTS}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--gm-bin", default="gm")
    args = parser.parse_args()
    print(json.dumps(process_revision(args.manifest, args.gm_bin)), flush=True)


if __name__ == "__main__":
    main()
