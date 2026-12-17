"""Index uncurated LimeZu image sources without guessing sheet geometry."""
import hashlib
import copy
import json
import re
from pathlib import Path

from limezu_gif import metadata
from collection_views import LIMEZU_TOPDOWN, MIXED_SOURCE
from smallscaleint import NOW, card_path, png_info, source

TOOL = 'limezu-source-cards@0.1'
VIEW_INPUT = 'collection drawn view and source subset'


def preserve_views(pack: Path, cards: list[dict]) -> list[dict]:
    """Retain explicit per-item views; replace only the old unprovenanced default."""
    for card in cards:
        path = card_path(pack, card)
        if not path.is_file():
            continue
        old = json.loads(path.read_text())
        view = old.get('sprite', {}).get('drawn_view')
        provenance = old.get('provenance', {}).get('sprite.drawn_view') or old.get('provenance', {}).get('sprite')
        root = old.get('provenance', {}).get('*', {})
        if (provenance and provenance.get('by') == 'code' and provenance.get('tool') == TOOL
                and provenance.get('input') == VIEW_INPUT and not provenance.get('locked')):
            continue
        if view is not None and (view != 'none' or provenance or root.get('by') not in (None, 'code') or root.get('locked')):
            card['sprite']['drawn_view'] = view
            if provenance:
                card['provenance']['sprite.drawn_view'] = copy.deepcopy(provenance)
            elif root:
                card['provenance']['sprite.drawn_view'] = copy.deepcopy(root)
    return cards


def build_cards(root: Path, collection: dict, compatibility: dict | None = None) -> list[dict]:
    cards = []
    pack, version = collection['id'].rsplit('@', 1)
    pack_id = pack.removeprefix('t1:')
    view = collection.get('collection_info', {}).get('drawn_view')
    if view is None:
        view = 'topdown' if pack_id in LIMEZU_TOPDOWN else 'none'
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
            'sprite': {'drawn_view': 'none' if view == 'topdown' and MIXED_SOURCE.search(rel) else view},
            **({'describe': copy.deepcopy(inherited)} if inherited else {}),
            'provenance': {'*': {'by': 'code', 'tool': TOOL, 'at': NOW, 'input': 'image source file'},
                           'sprite.drawn_view': {'by': 'code', 'tool': TOOL, 'at': NOW, 'input': VIEW_INPUT},
                           **{f'describe.{field}': {'by': 'code', 'tool': TOOL, 'at': NOW,
                                                     'input': 'style set fallback'} for field in inherited}},
        })
    return cards
