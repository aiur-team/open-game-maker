"""Consume one verified Drive Maps revision and resume its private, local tag pipeline."""

import argparse
import fcntl
import hashlib
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import zipfile
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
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
    manifest_path = confined(inbox, path.relative_to(inbox.resolve()).as_posix())
    if manifest_path.name != "manifest.json" or manifest_path.parent.parent != inbox.resolve() / "quarantine":
        raise ValueError("manifest must be in a Drive quarantine directory")
    manifest = json.loads(manifest_path.read_text())
    validate_manifest(manifest)
    return manifest


def downloaded_file(inbox, manifest_path, entry, previous, drop_id):
    """Unchanged Drive files may have moved. Locate the actual checked download by its ID and MD5."""
    directory = manifest_path.parent
    if not entry.get("downloaded"):
        name = entry.get("previous_quarantine")
        if not isinstance(name, str) or "/" in name:
            raise ValueError("missing previous quarantine for unchanged file")
        directory = confined(inbox, f"quarantine/{name}")
        if name not in previous:
            previous[name] = load_manifest(inbox, directory / "manifest.json")
        if previous[name]["drop_id"] != drop_id:
            raise ValueError("previous download belongs to a different drop")
        file = next((f for f in previous[name]["files"] if f.get("drive_id") == entry.get("drive_id")
                     and f.get("md5") == entry.get("md5") and f.get("downloaded")), None)
        if file is None:
            raise ValueError("unchanged map has no matching verified download")
        entry = file
    source = confined(inbox, (directory / "files" / entry["path"]).relative_to(inbox).as_posix())
    return source, entry["path"]


def verify_bytes(source, entry):
    if not source.is_file() or source.stat().st_size != entry.get("size"):
        raise ValueError(f"map size mismatch: {source.name}")
    digest = hashlib.md5(usedforsecurity=False)
    with source.open("rb") as stream:
        for block in iter(lambda: stream.read(1 << 20), b""):
            digest.update(block)
    if digest.hexdigest() != entry.get("md5"):
        raise ValueError(f"map checksum mismatch: {source.name}")


def copy_atomic(stream, destination):
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=destination.parent, delete=False) as temp:
        try:
            shutil.copyfileobj(stream, temp, 1 << 20)
            temp.flush()
            os.chmod(temp.name, 0o444)
            os.replace(temp.name, destination)
        finally:
            Path(temp.name).unlink(missing_ok=True)


def relevant(path):
    return (path.suffix.lower() in V.IMAGE_EXT | V.VTT_EXT
            or (path.suffix.lower() == ".zip" and V.parse_zip_name(path.stem)))


def extract_map(source, relative, extracted):
    if source.suffix.lower() != ".zip":
        destination = confined(extracted, relative)
        if not destination.is_file() or V.sha256(source) != V.sha256(destination):
            with source.open("rb") as stream:
                copy_atomic(stream, destination)
        return [relative]
    outputs = []
    with zipfile.ZipFile(source) as archive:
        for info in archive.infolist():
            if not V.safe_member(info.filename) or stat.S_ISLNK(info.external_attr >> 16):
                raise ValueError(f"unsafe archive member in {source.name}")
            member = Path(info.filename)
            if info.is_dir() or member.suffix.lower() not in V.IMAGE_EXT or member.name.startswith("._"):
                continue
            if not V.parse_member(member.stem):
                raise ValueError(f"unrecognized map variation name in {source.name}: {member.name}")
            target = (Path(relative).with_suffix("") / member.name).as_posix()
            if target in outputs:
                raise ValueError(f"duplicate map variation in {source.name}: {member.name}")
            destination = confined(extracted, target)
            with archive.open(info) as stream:
                copy_atomic(stream, destination)
            outputs.append(target)
    if not outputs:
        raise ValueError(f"no map images in {source.name}")
    return outputs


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


def ingest(manifest_path):
    inbox_path = (V.ASSETS / "inbox").absolute()
    inbox = inbox_path.resolve()
    manifest_path = Path(os.path.abspath(manifest_path))
    if manifest_path.is_relative_to(inbox_path):
        manifest_path = confined(inbox, manifest_path.relative_to(inbox_path).as_posix())
    manifest = load_manifest(inbox, manifest_path)
    check_collection_rights()
    extracted = confined(V.COLL, "extracted")
    extracted.mkdir(parents=True, exist_ok=True)
    pack_path = confined(V.COLL, "pack.json")
    pack = json.loads(pack_path.read_text()) if pack_path.exists() else {
        "id": V.COLL_SLUG, "version": V.VERSION, "kind": "inspiration", "format": "vtt-maps",
        "added": date.today().isoformat(), "source": [], "license": "unknown", "license_source": None,
        "usage_rights": {**V.DEFAULT_RIGHTS, "basis": "unknown: Kevin to confirm"}, "flags": ["awaiting-license"],
    }
    if not private_vision(pack.get("usage_rights", {})):
        raise ValueError("pack rights do not allow private local vision processing")
    receipts = pack.setdefault("intake_files", {})
    previous = {}
    for entry in manifest["files"]:
        if not relevant(Path(entry["path"])):
            continue
        if not isinstance(entry.get("drive_id"), str) or not re.fullmatch(r"[0-9a-f]{32}", entry.get("md5") or ""):
            raise ValueError("map file has no verified identity or checksum")
        receipt = receipts.get(entry["drive_id"], {})
        if receipt.get("revision", -1) > manifest["revision"]:
            continue
        outputs = receipt.get("outputs", [])
        if receipt.get("md5") == entry["md5"] and outputs and all(confined(extracted, name).is_file() for name in outputs):
            continue
        source, relative = downloaded_file(inbox, manifest_path, entry, previous, manifest["drop_id"])
        verify_bytes(source, entry)
        receipts[entry["drive_id"]] = {"revision": manifest["revision"], "md5": entry["md5"],
                                       "outputs": extract_map(source, relative, extracted)}
        atomic_json(pack_path, pack)
    source = {"type": "google-drive", "drive_id": manifest["drop_id"], "quarantine": manifest_path.parent.name,
              "revision": manifest["revision"]}
    if source not in pack["source"]:
        pack["source"].append(source)
    atomic_json(pack_path, pack)
    if not (V.COLL.parent / "collection.card.json").exists():
        V.write_collection_card()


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
            ingest(manifest)
            for directory in ("extracted", "records", "derived"):
                root = confined(V.COLL, directory)
                if any(path.is_symlink() for path in root.rglob("*")):
                    raise ValueError(f"symlinked map data in {directory}")
            V.records()
            V.previews()
        env = {**os.environ, "HF_HUB_OFFLINE": "1", "TRANSFORMERS_OFFLINE": "1", "OGM_ASSETS_ROOT": str(V.ASSETS)}
        result = run([sys.executable, "-I", str(Path(__file__).with_name("vtt_tag_batch.py"))], env=env, check=False)
        # Publish validated and explicitly labelled fallback cards, even when Qwen needs another attempt.
        run([gm_bin, "maps", "index", "--json"], env=env, check=True)
        result.check_returncode()
        verify_index()
    return {"collection": V.COLL_ID, "status": "awaiting-license", "license": None, "rights": V.DEFAULT_RIGHTS}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--gm-bin", default="gm")
    args = parser.parse_args()
    print(json.dumps(process_revision(args.manifest, args.gm_bin)), flush=True)


if __name__ == "__main__":
    main()
