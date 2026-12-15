"""Vendor-agnostic 3D pack planning: style families, FBX sources, conversion targets, and card facts.

Pure planning only: no Blender, no network, no subprocess. `preprocess_3d.py` runs the plans this
module builds, so every rule here is unit-testable without a host library or a GPU.

The card shape, model discovery helpers and renderer protocol are shared with
`preprocess_kaykit.py`; this module adds what a mixed-vendor 3D library needs on top: which style
family and set a pack belongs to, which source file a pack's model comes from, where its glTF lands,
and the four-to-six numbers a 3D card carries.
"""
from __future__ import annotations

import json
import hashlib
import math
import sys
from dataclasses import dataclass
from pathlib import Path

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

import preprocess_kaykit as kaykit  # noqa: E402  (shared card shape and source helpers)
from model_filter import is_helper  # noqa: E402

MODEL_EXTS = kaykit.MODEL_EXTS
# Blender opens these headlessly; `.mtl` and texture companions travel with them.
SOURCE_EXTS = frozenset(kaykit.COMPANION_EXTS - {".mtl"})
SOURCE_PREFERENCE = (".fbx", ".obj", ".dae", ".blend")
# Relative to a pack's extracted root. Converting a source never overwrites vendor bytes, and the
# glTF lands next to the vendor's own format folders so one canonical-key walk finds both.
GLB_DIR = "glb"
UNITY_GLB_DIR = Path(".ogm-unity-glb")
# C4 §5.5 mobile budget is 300 k visible triangles per scene; one model over it cannot ship on a
# phone tier, which is what KayKit's own card flag already means. Tier *files* are made later by
# `gm build assets` (OGM-063): import never makes variants (D-TIERS), so preprocessing records the
# polycount a tier judgement reads and nothing else.
MOBILE_TRIANGLES = 300_000
# B11 §2 world grid. Footprint in cells is how "something to block a corridor, 2×2 cells" filters.
CELL_M = 1.0


@dataclass(frozen=True)
class StyleEntry:
    """Where a pack sits in the creation-choice order, from `style-families.json`."""

    pack_id: str
    style_family: str
    set_id: str | None = None
    compat: tuple[str, ...] = ()


@dataclass(frozen=True)
class SourcePlan:
    """One canonical model key in one pack, and the file that represents it."""

    pack_id: str
    version: str
    key: str
    source: Path | None
    target: Path | None
    alternates: tuple[Path, ...] = ()
    error: str | None = None

    @property
    def uid(self) -> str:
        return f"{self.pack_id}/{self.key}"

    @property
    def needs_conversion(self) -> bool:
        return self.source is not None and self.target is not None


def style_index(families: list[dict]) -> dict[str, StyleEntry]:
    """Pack id -> style family, set and cross-set compatibility, for the 3D families only.

    A family lists most packs at family level (`packs.primary` / `packs.extras`) and groups the
    curated ones into sets; a pack in a set keeps the set id and any `compatible_with` it declares.
    The returned order is the creation-choice order the style picker shows, so a finished family can
    be processed first without touching this function.
    """
    index: dict[str, StyleEntry] = {}
    for family in families:
        if family.get("dimension") != "3d":
            continue
        listed = family.get("packs", {})
        for pack_id in [*listed.get("primary", []), *listed.get("extras", [])]:
            index.setdefault(pack_id, StyleEntry(pack_id, family["id"]))
        for style_set in family.get("sets", []):
            for pack in style_set.get("packs", []):
                pack_id = pack["id"] if isinstance(pack, dict) else pack
                compat = tuple(sorted(pack.get("compatible_with", []))) if isinstance(pack, dict) else ()
                index[pack_id] = StyleEntry(pack_id, family["id"], style_set["id"], compat)
    return index


def pack_order(families: list[dict]) -> list[str]:
    """Every 3D pack id in creation-choice order: family order, then set order, then pack order."""
    return list(style_index(families))


def families_from_file(path: Path) -> list[dict]:
    document = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(document, list):
        raise ValueError(f"{path} is not a style-family list")
    return document


def unity_fingerprint(extracted: Path) -> str:
    """Fingerprint source and material inputs without reading large texture payloads."""
    digest = hashlib.sha256(b"ogm-unity-binding-v1")
    for path in sorted(extracted.rglob("*")):
        if not path.is_file():
            continue
        relative = path.relative_to(extracted)
        if relative.parts[0] == UNITY_GLB_DIR.name:
            continue
        if path.suffix.lower() not in SOURCE_EXTS | {".mat", ".png", ".jpg", ".jpeg", ".tga", ".tif", ".tiff"}:
            continue
        stat = path.stat()
        digest.update(f"{relative.as_posix()}\0{stat.st_size}\0{stat.st_mtime_ns}\n".encode())
    for archive in sorted((extracted.parent / "originals").glob("*.unitypackage")):
        stat = archive.stat()
        digest.update(f"{archive.name}\0{stat.st_size}\0{stat.st_mtime_ns}\n".encode())
    return digest.hexdigest()


def binding_current(target: Path, fingerprint: str) -> bool:
    marker = target.with_suffix(".glb.bound")
    return target.is_file() and marker.is_file() and marker.read_text(encoding="utf-8") == fingerprint


def model_key(path: Path, pack_id: str) -> str:
    """Ignore engine export folders without changing established KayKit card IDs."""
    if pack_id.startswith("kaykit-"):
        return kaykit.canonical_key(path)
    engines = {"unity", "unreal", "godot", "ue"}
    formats = {"fbx", "glb", "gltf", "obj", "dae", "blend", "blender"}
    parts = []
    for part in path.parts[:-1]:
        words = [word for word in kaykit.slug(part).split("-") if word]
        if (len(words) > 1 and words[0] in formats) or set(words) <= engines:
            continue
        parts.append(part)
    return kaykit.canonical_key(Path(*parts, path.name))


def plan_pack(manifest: dict, extracted: Path, glb_dir: str = GLB_DIR) -> list[SourcePlan]:
    """Group a pack's extracted tree by canonical key and pick the file that represents each key.

    A glTF or GLB already present is canonical and needs no conversion. A key with only vendor
    sources gets a conversion target under `<extracted>/<glb_dir>/`, which the next walk finds as
    the canonical model. Two candidates in the winning class are an error, as KayKit's own
    discovery treats them: silently picking one loses a model.
    """
    pack_id, version = manifest["id"], manifest["current"]
    is_unity = any((extracted.parent / "originals").glob("*.unitypackage"))
    fingerprint = unity_fingerprint(extracted) if is_unity else ""
    candidates: dict[str, list[Path]] = {}
    for path in extracted.rglob("*"):
        if not path.is_file() or path.suffix.lower() not in MODEL_EXTS | SOURCE_EXTS or is_helper(path):
            continue
        relative = path.relative_to(extracted)
        key_path = Path(*relative.parts[1:]) if relative.parts[0] == UNITY_GLB_DIR.name else relative
        candidates.setdefault(model_key(key_path, pack_id), []).append(path)
    plans: list[SourcePlan] = []
    for key, paths in sorted(candidates.items()):
        paths.sort(key=lambda item: item.as_posix().lower())
        # Unity output has a dedicated directory so neither vendor GLBs nor older
        # output of uncertain origin is overwritten.
        if is_unity:
            sources = _preferred_sources([path for path in paths if path.suffix.lower() in SOURCE_EXTS])
            managed = extracted / UNITY_GLB_DIR / Path(key).with_suffix(".glb")
            if len(sources) == 1:
                if binding_current(managed, fingerprint):
                    plans.append(SourcePlan(pack_id, version, key, managed.relative_to(extracted), None,
                                            tuple(path.relative_to(extracted) for path in paths if path != managed)))
                else:
                    plans.append(SourcePlan(pack_id, version, key, sources[0].relative_to(extracted),
                                            managed.relative_to(extracted)))
                continue
        models = [path for path in paths if path.suffix.lower() in MODEL_EXTS]
        # Old conversions under glb/ can have the former engine-folder key. Prefer
        # a vendor model when that generated file's original source is present.
        vendor_models = [path for path in models if path.relative_to(extracted).parts[0] != glb_dir]
        if vendor_models and not pack_id.startswith("kaykit-"):
            source_keys = {kaykit.canonical_key(path.relative_to(extracted)) for path in paths
                           if path.suffix.lower() in SOURCE_EXTS}
            models = [path for path in models if path in vendor_models or
                      kaykit.canonical_key(path.relative_to(extracted)) not in source_keys]
        # glTF is canonical when a pack ships both: it carries external resources the card records.
        canonical_models = [path for path in models if path.suffix.lower() == ".gltf"] or models
        chosen = _single(canonical_models) if canonical_models else None
        if chosen is None and canonical_models:
            plans.extend(_ambiguous(canonical_models, key, pack_id, version))
            continue
        if chosen is not None:
            plans.append(SourcePlan(pack_id, version, key, chosen.relative_to(extracted),
                                    None, tuple(path.relative_to(extracted) for path in paths
                                                if path != chosen)))
            continue
        sources = _preferred_sources(paths)
        chosen = _single(sources)
        if chosen is None:
            plans.extend(_ambiguous(sources, key, pack_id, version))
            continue
        target = Path(glb_dir) / key
        plans.append(SourcePlan(pack_id, version, key, chosen.relative_to(extracted),
                                target.with_suffix(".glb"),
                                tuple(path.relative_to(extracted) for path in paths if path != chosen)))
    return plans


def _single(paths: list[Path]) -> Path | None:
    return paths[0] if len(paths) == 1 else None


def _ambiguous(paths: list[Path], key: str, pack_id: str, version: str) -> list[SourcePlan]:
    names = " and ".join(sorted(path.name for path in paths))
    return [SourcePlan(pack_id, version, key, None, None, (),
                       f"canonical model key {pack_id}/{key!r} is shared by {names}")]


def _source_identity(path: Path) -> tuple[str, ...]:
    """Keep the original logical path apart from known export and authoring folders."""
    suffix = path.suffix.lower().lstrip(".")
    export_dirs = {suffix, f"{suffix} format"}
    if suffix == "blend":
        export_dirs.update({"blender", "blender format", "source", "sources"})
    return tuple(part for part in path.parent.parts if part.casefold() not in export_dirs) + (path.stem,)


def _preferred_sources(paths: list[Path]) -> list[Path]:
    """Choose one of a model's named format exports; leave collisions visible."""
    by_format = {path.suffix.lower(): path for path in paths}
    if len(by_format) != len(paths) or len({_source_identity(path) for path in paths}) != 1:
        return paths
    for suffix in SOURCE_PREFERENCE:
        path = by_format.get(suffix)
        if path is not None:
            return [path]
    return paths


def conversion_argv(script: Path, source: Path, target: Path, *, scale: float = 1.0,
                    normalize: bool = True, report: Path | None = None,
                    blender: str = "blender") -> list[str]:
    """Blender argv for one conversion. `--python-exit-code 1` must precede `--python`."""
    argv = [blender, "--background", "--factory-startup", "--python-exit-code", "1",
            "--python-use-system-env", "--python", str(script), "--",
            "--input", str(source), "--output", str(target), "--scale", f"{scale:g}"]
    if normalize:
        argv.append("--normalize")
    if report:
        argv.extend(["--report", str(report)])
    return argv


def footprint_cells(bounds: dict, cell_m: float = CELL_M) -> dict:
    """Width and depth in world cells, rounded up so a 1.2-cell wall still blocks a 2-cell corridor."""
    if cell_m <= 0:
        raise ValueError("cell_m must be positive")
    minimum, maximum = bounds["min"], bounds["max"]
    return {"w": round(math.ceil((maximum[0] - minimum[0]) / cell_m - 1e-9), 2),
            "d": round(math.ceil((maximum[2] - minimum[2]) / cell_m - 1e-9), 2),
            "cell_m": cell_m}


def fits_mobile(triangles: int, budget: int = MOBILE_TRIANGLES) -> bool:
    return triangles <= budget


def geometry_facts(analysis: dict, texture_keys: list[str] | None = None,
                   cell_m: float = CELL_M) -> dict:
    """The card's measured 3D facts. Numbers only; prose belongs in `describe`."""
    geometry = {
        "bounds_m": analysis["bounds"],
        "triangles": analysis["triangles"],
        "vertices": analysis.get("vertices", 0),
        "materials": list(analysis.get("materials", [])),
        "footprint_cells": footprint_cells(analysis["bounds"], cell_m),
        "normalized": analysis.get("pivot") == "base-center",
    }
    if texture_keys:
        geometry["texture_keys"] = list(texture_keys)
    if analysis.get("pivot"):
        geometry["pivot"] = analysis["pivot"]
    return geometry


def conversion_summary(plans: list[SourcePlan]) -> dict:
    """Counts a dry run prints, so an operator can price a run before starting Blender."""
    pending = [plan for plan in plans if plan.needs_conversion]
    return {"models": len(plans), "to_convert": len(pending),
            "already_gltf": len(plans) - len(pending) - len([plan for plan in plans if plan.error]),
            "errors": [{"uid": plan.uid, "error": plan.error} for plan in plans if plan.error],
            "formats": _count(plan.source.suffix.lower().lstrip(".") for plan in pending)}


def _count(values) -> dict:
    counts: dict[str, int] = {}
    for value in values:
        counts[value] = counts.get(value, 0) + 1
    return dict(sorted(counts.items()))
