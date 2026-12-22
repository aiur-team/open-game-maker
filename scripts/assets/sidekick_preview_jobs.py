"""Plan local catalogue previews for a SIDEKICK pack's modular FBX parts.

The FBX files can refer to stale or missing images. An assembled character's .sk
recipe names its parts and unity_materials resolves its corresponding material
to the actual PNG. Parts without a supplied colour recipe are shown in clay.
The same part can appear in several recipes; the first recipe in path order is
used as one vendor-authored example of its configurable colours.
"""
import argparse
import json
from pathlib import Path
import re
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from unity_materials import build_map, core  # noqa: E402


def preview_jobs(extracted: Path, materials: dict[str, str]) -> dict:
    recipes = {}
    for recipe in sorted(extracted.rglob('*.sk')):
        texture = materials.get(core(recipe.stem))
        if not texture:
            continue
        for part in re.findall(r'(?m)^- Name: (SK_\w+)\s*$', recipe.read_text(encoding='utf-8')):
            recipes.setdefault(part, texture)
    jobs = []
    names = set()
    for path in sorted(extracted.rglob('*.fbx')):
        name = path.stem.lower()
        if name in names:
            raise ValueError(f'duplicate preview name: {name}')
        names.add(name)
        jobs.append({'name': name, 'path': str(path.resolve()), 'texture': recipes.get(path.stem)})
    return {'models': jobs}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('extracted', type=Path, help='the installed SIDEKICK version extracted directory')
    args = parser.parse_args()
    extracted = args.extracted.resolve(strict=True)
    print(json.dumps(preview_jobs(extracted, build_map(extracted)), indent=2))


if __name__ == '__main__':
    main()
