"""Shared exclusions for authoring-only 3D meshes."""
import re
from pathlib import Path


def is_helper(path: Path) -> bool:
    """Exclude authoring helpers and lower-detail variants from conversion and cards."""
    name = path.stem.lower()
    return bool(re.search(r"helper|collision|blockout|cobweb|skybox|camera", name)
                or re.search(r"(?:^|[_\- ])(?:cube|ucx_)", name)
                or re.search(r"(?:^|[_\- ])lod[1-9][0-9]*(?:$|[_\- ])", name))
