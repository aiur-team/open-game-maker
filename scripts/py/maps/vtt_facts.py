"""What one downloaded map file says: walls, picture, palette, archive members. Nothing is unpacked."""
import hashlib
import io
import json
import stat
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path, PurePosixPath

sys.path.insert(0, str(Path(__file__).resolve().parent))
import vtt_maps as V

VIDEO_EXT = {".mp4", ".webm"}
EDGE_GRID = 24


def kind(path: PurePosixPath) -> str:
    ext = path.suffix.lower()
    if ext in V.VTT_EXT:
        return "vtt"
    if ext == ".zip":
        return "images" if V.parse_zip_name(path.stem) else "extras"
    if ext in V.IMAGE_EXT:
        return "image"
    if ext in VIDEO_EXT:
        return "video"
    return "metadata" if ext == ".json" else "other"


# ---------------------------------------------------------------- pictures

def edges(rgb) -> list[int]:
    """A small picture of where lines are drawn: it survives recolouring (night, snow) but not another floor plan."""
    import numpy as np
    from PIL import Image
    grey = np.asarray(rgb.convert("L").resize((EDGE_GRID * 8, EDGE_GRID * 8), Image.BILINEAR), dtype="float32")
    dy, dx = np.gradient(grey)
    cells = np.log1p(np.hypot(dx, dy)).reshape(EDGE_GRID, 8, EDGE_GRID, 8).mean(axis=(1, 3))
    span = float(cells.max() - cells.min()) or 1.0
    return ((cells - cells.min()) / span * 255).astype(int).ravel().tolist()


def measure(blob: bytes) -> dict:
    """Size, palette and edges of one image, and its private preview."""
    import numpy as np
    from PIL import Image
    Image.MAX_IMAGE_PIXELS = None  # map exports run to ~100 MP
    digest = hashlib.sha256(blob).hexdigest()
    with Image.open(io.BytesIO(blob)) as original:
        width, height = original.size
        ext = (original.format or "").lower()
        if original.format == "JPEG":
            original.draft("RGB", (V.PREVIEW_PX, V.PREVIEW_PX))
        original.thumbnail((V.PREVIEW_PX, V.PREVIEW_PX), Image.LANCZOS)
        im, mask = V.flatten(original)
    key = f"private/previews/{digest[:2]}/{digest[:16]}-{V.PREVIEW_PX}.jpg"
    dest = V.safe_preview(V.ASSETS, key, create=True)
    if not dest.exists():
        with tempfile.NamedTemporaryFile(dir=dest.parent, prefix=".", delete=False) as temp:
            im.save(temp, "JPEG", quality=85)
        Path(temp.name).chmod(0o644)
        Path(temp.name).replace(dest)
    return {"sha256": digest, "bytes": len(blob), "format": ext, "width_px": width, "height_px": height, "preview": key,
            "opaque_share": round(float((np.asarray(mask) > 127).mean()), 3) if mask else 1.0,
            "palette": V.palette(im, mask), "edges": edges(im)}


def still(path: Path) -> tuple[dict, dict]:
    """Length and size of an animated map, and one frame of it."""
    probe = json.loads(subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height:format=duration",
         "-of", "json", f"file:{path}"], capture_output=True, check=True, timeout=120).stdout)
    frame = subprocess.run(["ffmpeg", "-v", "error", "-threads", "1", "-i", f"file:{path}", "-frames:v", "1", "-f", "image2pipe",
                            "-c:v", "png", "-"], capture_output=True, check=True, timeout=300).stdout
    stream = probe["streams"][0]
    return {"width_px": stream["width"], "height_px": stream["height"],
            "seconds": round(float(probe["format"].get("duration", 0)), 1)}, measure(frame)


# ---------------------------------------------------------------- facts per file

def zip_images(archive: zipfile.ZipFile):
    for info in archive.infolist():
        name = Path(info.filename).name
        if info.is_dir() or name.startswith("._") or name == ".DS_Store" or name == "Thumbs.db":
            continue
        if not V.safe_member(info.filename) or stat.S_ISLNK(info.external_attr >> 16):
            raise ValueError(f"unsafe archive member: {info.filename!r}")
        yield info


def member_look(name: str) -> str:
    """`GL_Archon'sVilla_Second_Floor_Day.jpg` -> `Second Floor Day`."""
    stem = Path(name).stem
    if Path(stem).suffix.lower() in V.IMAGE_EXT:  # `Interior.png.png`
        stem = Path(stem).stem
    parsed = V.parse_member(stem)
    return parsed["variant"] if parsed else stem.replace("_", " ")


def zip_facts(source: Path, plain: bool) -> dict:
    """Map zips: every member with its variation words. Other zips (scene art, tiles): a listing and one picture."""
    with zipfile.ZipFile(source) as archive:
        members, first = [], None
        for info in zip_images(archive):
            entry = {"name": info.filename, "bytes": info.file_size}
            if Path(info.filename).suffix.lower() in V.IMAGE_EXT:
                entry["variant"] = member_look(info.filename)
                if first is None or ("original" in info.filename.lower() and "original" not in first.filename.lower()):
                    first = info
            members.append(entry)
        facts = {"members": members}
        if not plain and first:
            facts["picture"] = {"member": first.filename, **measure(archive.read(first))}
    return facts


def corners(data: dict) -> list[list[int]]:
    """Wall corners in tenths of a cell."""
    return sorted({(round(p["x"] * 10), round(p["y"] * 10)) for line in data.get("line_of_sight") or [] for p in line})


def file_facts(relative: str, source: Path) -> dict:
    what = kind(PurePosixPath(relative))
    if what == "vtt":
        data = json.loads(source.read_text())
        image = V.vtt_image(data)
        return {"vtt": V.parse_vtt(data), "corners": corners(data), "picture": measure(image[0]) if image else None}
    if what in ("images", "extras"):
        return zip_facts(source, plain=what == "images")
    if what == "image":
        return {"picture": measure(source.read_bytes())}
    if what == "video":
        video, picture = still(source)
        return {"video": video, "picture": picture}
    if what == "metadata":
        data = json.loads(source.read_text())
        return {"metadata": data if isinstance(data, dict) else {}}
    return {}
