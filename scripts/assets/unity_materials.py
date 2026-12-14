"""Resolve Unity material base-color textures without extracting Unity packages."""
from __future__ import annotations

import re
import tarfile
from pathlib import Path

SLOTS = ("_MainTex", "_BaseMap", "_BaseColorMap")
TEXTURES = {".png", ".jpg", ".jpeg", ".tga", ".tif", ".tiff"}


def core(name: str) -> str:
    return re.sub(r"^(?:mi|m)_", "", name, flags=re.I).lower()


def texture_slot(text: str, paths: dict[str, Path]) -> Path | None:
    slots = re.findall(r"-\s*([^:\s]+):\s*\n\s*m_Texture:\s*\{[^}]*fileID:\s*2800000\s*,\s*guid:\s*([0-9a-fA-F]+)[^}]*\}", text)
    resolved = [(name, paths[guid.lower()]) for name, guid in slots if guid.lower() in paths]
    for preferred in SLOTS:
        for name, path in resolved:
            if name.lower() == preferred.lower():
                return path
    for _, path in resolved:
        name = path.stem.lower()
        if not re.search(r"detail|variation|overlay", name) and re.search(r"color|colour|albedo|basecolor|(?:^|_)bc(?:_|$)", name):
            return path
    return None


def build_map(extracted: Path) -> dict[str, str]:
    """Map material core names to extracted texture paths, preferring explicit slots."""
    archives = sorted((extracted.parent / "originals").glob("*.unitypackage"))
    if not archives:
        return {}
    files = sorted(path for path in extracted.rglob("*") if path.is_file())
    textures = [path for path in files if path.suffix.lower() in TEXTURES]
    # Match full path suffixes; refuse ambiguous pathnames rather than bind the wrong image.
    paths: dict[str, Path] = {}
    by_relative: dict[str, list[Path]] = {}
    for path in textures:
        parts = path.relative_to(extracted).parts
        for index in range(len(parts)):
            by_relative.setdefault("/".join(parts[index:]), []).append(path)
    for archive in archives:
        with tarfile.open(archive, "r:*") as package:
            for member in package:
                parts = member.name.split("/")
                if len(parts) != 2 or parts[1] != "pathname" or not member.isfile():
                    continue
                entry = package.extractfile(member)
                if entry is None:
                    continue
                name = entry.read().decode("utf-8", errors="replace").strip().replace("\\", "/")
                relative = name.removeprefix("Assets/")
                matches = by_relative.get(relative, [])
                if len(matches) == 1:
                    paths[parts[0].lower()] = matches[0]
    result: dict[str, str] = {}
    for material in (path for path in files if path.suffix.lower() == ".mat"):
        text = material.read_text(encoding="utf-8", errors="replace")
        texture = texture_slot(text, paths)
        if not texture:
            continue
        names = re.findall(r"^\s*m_Name:\s*(.+?)\s*$", text, re.M)
        for name in [material.stem, *names]:
            result.setdefault(core(name.strip('"\'')), str(texture))
    # Resolve simple texture naming convention for material names without slots.
    by_name: dict[str, list[Path]] = {}
    for path in textures:
        by_name.setdefault(path.stem.lower(), []).append(path)
    for name, candidates in by_name.items():
        match = re.fullmatch(r"t_(.+)_color", name)
        if match and len(candidates) == 1:
            result.setdefault(match.group(1), str(candidates[0]))
    return result
