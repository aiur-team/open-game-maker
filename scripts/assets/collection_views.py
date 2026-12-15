"""Drawn-view evidence for collection cards and their generated source cards."""
import re
import json
from pathlib import Path

DATA = json.loads((Path(__file__).resolve().parents[2] / 'packages/asset-cards/data/limezu-modern-views.v1.json').read_text())
LIMEZU_TOPDOWN = set(DATA['packs'])
MIXED_SOURCE = re.compile(DATA['ambiguousPattern'], re.IGNORECASE)


def collection_view(out, pack, tags, legacy_iso, intake_credit_confirmed, old, now, tool):
    old_info = (old or {}).get('collection_info', {})
    if pack in LIMEZU_TOPDOWN and 'drawn_view' in old_info:
        out['collection_info']['drawn_view'] = old_info['drawn_view']
        provenance = (old or {}).get('provenance', {}).get('collection_info.drawn_view')
        if provenance:
            out['provenance']['collection_info.drawn_view'] = provenance.copy()
        return
    view = (tags or {}).get('view')
    if not view and pack in LIMEZU_TOPDOWN:
        view = 'topdown'
    views = out['describe'].get('pov_fit', [])
    if not view and legacy_iso and all(item == 'iso' for item in views) and 'top-down' not in pack and 'topdown' not in pack:
        view = 'iso'
    if view:
        out['collection_info']['drawn_view'] = view
        out['provenance']['collection_info.drawn_view'] = {
            'by': 'code', 'tool': tool, 'at': now,
            'input': 'LimeZu Modern conventions' if pack in LIMEZU_TOPDOWN else 'unambiguous legacy drawn view',
        }
    elif tags is None and intake_credit_confirmed and 'drawn_view' in old_info:
        out['collection_info']['drawn_view'] = old_info['drawn_view']
        if 'collection_info.drawn_view' in old['provenance']:
            out['provenance']['collection_info.drawn_view'] = old['provenance']['collection_info.drawn_view']
