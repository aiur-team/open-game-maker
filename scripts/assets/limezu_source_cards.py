"""Index uncurated LimeZu image sources without guessing sheet geometry."""
import hashlib
import copy
import re
from pathlib import Path

from limezu_gif import metadata
from smallscaleint import NOW, png_info, source

TOOL = 'limezu-source-cards@0.1'


def build_cards(root: Path, collection: dict, compatibility: dict | None = None) -> list[dict]:
    cards = []
    pack, version = collection['id'].rsplit('@', 1)
    describe = collection.get('describe', {})
    compatibility = compatibility or {}
    inherited = {}
    if 'style_family' not in describe and compatibility.get('family'):
        inherited['style_family'] = compatibility['family']
    if 'set' not in describe and compatibility.get('set'):
        inherited['set'] = compatibility['set']
    if 'pov_fit' not in describe and compatibility.get('perspective') in ('topdown', 'iso', 'side'):
        inherited['pov_fit'] = [compatibility['perspective']]
    for path in sorted(root.rglob('*')):
        if path.is_symlink() or not path.is_file() or path.suffix.lower() not in ('.png', '.gif'):
            continue
        # Do not follow a symlinked directory out of the extracted tree.
        if any(parent.is_symlink() for parent in path.parents if parent != root and root in parent.parents):
            continue
        rel = path.relative_to(root).as_posix()
        words = re.sub(r'[^a-z0-9]+', ' ', rel.lower()).split()
        subkind = 'character' if any(word in ('character', 'characters') for word in words) else 'prop'
        file = source(root, path, True)
        if path.suffix.lower() == '.png':
            width, height, alpha = png_info(path)
        else:
            info = metadata(path)
            width, height, alpha = info['width'], info['height'], info['has_alpha']
        key = hashlib.sha256(rel.encode('utf-8')).hexdigest()[:24]
        cards.append({
            'schema': collection['schema'], 'vocab': collection['vocab'],
            'id': f'{pack}/file-{key}@{version}', 'card_type': 'asset', 'status': 'measured',
            'title': path.stem.replace('_', ' ').replace('-', ' '),
            'kind': 'sprite', 'subkind': subkind, 'collection': collection['id'],
            'source': {'files': [file], 'content_hash': file['sha256']},
            'image': {'width_px': width, 'height_px': height, 'has_alpha': alpha, 'pixel_art': True},
            'sprite': {'drawn_view': 'none'},
            **({'describe': copy.deepcopy(inherited)} if inherited else {}),
            'provenance': {'*': {'by': 'code', 'tool': TOOL, 'at': NOW, 'input': 'image source file'},
                           **{f'describe.{field}': {'by': 'code', 'tool': TOOL, 'at': NOW,
                                                     'input': 'style set fallback'} for field in inherited}},
        })
    return cards
